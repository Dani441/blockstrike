// Private lobbies with room codes, bot filling/replacement, rejoin, and the game loop per room.
import { randomBytes } from 'node:crypto';
import { Team, TICK_RATE, type BotDifficulty } from '../shared/constants';
import { AGENTS, AGENT_MAP } from '../shared/agents';
import type { C2S, LobbyPlayer, LobbySettings, S2C } from '../shared/protocol';
import { Game } from './game';
import { calloutAt } from '../shared/map';
import { SPlayer, type Conn } from './player';

const BOT_NAMES = ['Rook', 'Pixel', 'Brick', 'Nugget', 'Cobalt', 'Mango', 'Sprocket', 'Biscuit', 'Gizmo', 'Turbo', 'Waffle', 'Comet', 'Noodle', 'Bolt', 'Pebble', 'Static'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface Client {
  id: number;
  name: string;
  token: string;
  conn: Conn;
  room: Room | null;
  alive: boolean;
}

interface Slot { id: number; name: string; team: Team; agent: string; isBot: boolean; client: Client | null; difficulty: BotDifficulty; disconnectedAt: number }

let nextId = 1;
export const newId = () => nextId++;

export class Room {
  code: string;
  hostId: number;
  slots: Slot[] = [];
  settings: LobbySettings;
  game: Game | null = null;
  loop: NodeJS.Timeout | null = null;
  lastTick = 0;
  practice: boolean;
  snapCounter = 0;

  constructor(code: string, host: Client, settings: Partial<LobbySettings>, practice: boolean) {
    this.code = code;
    this.hostId = host.id;
    this.practice = practice;
    this.settings = { mode: practice ? 'practice' : 'competitive', botFill: !practice, botReplace: true, botDifficulty: 'normal', maxBots: 10, roundsToWin: 13, friendlyFire: false, ...settings };
    if (practice) this.settings.mode = 'practice';
  }

  humans() { return this.slots.filter(s => !s.isBot); }
  teamCount(t: Team) { return this.slots.filter(s => s.team === t).length; }

  addHuman(c: Client): string | null {
    if (this.slots.some(s => s.client === c)) return null;
    const humans = this.humans().length;
    if (humans >= 10) return 'Lobby is full';
    // pick the smaller team
    let team = this.teamCount(Team.Attack) <= this.teamCount(Team.Defend) ? Team.Attack : Team.Defend;
    if (this.slots.length >= 10 || this.teamCount(team) >= 5) {
      // replace a bot if allowed
      if (!this.settings.botReplace && this.slots.length >= 10) return 'Lobby is full (bot replacement is off)';
      const bots = this.slots.filter(s => s.isBot);
      const bot = bots.find(b => b.team === team) ?? bots[0];
      if (!bot) return 'Lobby is full';
      team = bot.team;
      if (this.game) {
        // take over the bot in the running match
        const sp = this.game.byId(bot.id);
        if (sp) { this.game.humanize(sp); sp.conn = c.conn; sp.name = c.name; sp.token = c.token; sp.connected = true; }
        bot.isBot = false; bot.client = c; bot.name = c.name;
        c.room = this;
        // re-key the slot id to the client id mapping
        (c as any).playerId = bot.id;
        this.broadcastLobby();
        this.sendStart(c, bot.id);
        return null;
      }
      this.slots = this.slots.filter(s => s !== bot);
    }
    const used = new Set(this.slots.filter(s => s.team === team).map(s => s.agent));
    const agent = AGENTS.find(a => !used.has(a.id))?.id ?? AGENTS[0].id;
    const slot: Slot = { id: c.id, name: c.name, team, agent, isBot: false, client: c, difficulty: 'normal', disconnectedAt: 0 };
    this.slots.push(slot);
    (c as any).playerId = c.id;
    c.room = this;
    if (this.game) {
      const sp = new SPlayer(slot.id, this.game.players.length, c.name, false);
      sp.squad = this.game.squadOfSide(team) as 0 | 1;
      sp.squad = (team === Team.Attack ? (this.game.swapped ? 1 : 0) : (this.game.swapped ? 0 : 1)) as 0 | 1;
      sp.agent = agent; sp.conn = c.conn; sp.token = c.token;
      this.game.addPlayer(sp);
      this.game.resetAbilitiesForHalf(sp);
      sp.credits = this.game.practice ? 9000 : 800;
      if (this.game.practice) this.game.respawnPractice(sp);
      this.sendStart(c, sp.id);
    }
    this.fillBots();
    this.broadcastLobby();
    return null;
  }

  removeClient(c: Client, permanent: boolean) {
    const slot = this.slots.find(s => s.client === c);
    if (!slot) return;
    if (this.game && !permanent) {
      // keep the slot for rejoin; the player idles (or a bot covers if enabled)
      slot.disconnectedAt = Date.now();
      const sp = this.game.byId(slot.id);
      if (sp) { sp.connected = false; sp.conn = null; }
    } else {
      if (this.game) {
        const sp = this.game.byId(slot.id);
        if (sp && this.settings.botFill && !this.practice) {
          // hand the player over to a bot
          sp.name = 'Bot ' + this.pickBotName(); sp.conn = null; sp.connected = true; sp.difficulty = this.settings.botDifficulty;
          this.game.botify(sp);
          slot.isBot = true; slot.client = null; slot.name = sp.name;
        } else {
          this.game.removePlayer(slot.id);
          this.slots = this.slots.filter(s => s !== slot);
        }
      } else this.slots = this.slots.filter(s => s !== slot);
    }
    if (permanent) c.room = null;
    if (this.hostId === c.id && permanent) {
      const next = this.humans().find(s => s.client && s.client !== c);
      if (next) this.hostId = next.id;
    }
    if (!this.game) this.fillBots();
    this.broadcastLobby();
  }

  rejoin(c: Client): boolean {
    const slot = this.slots.find(s => !s.isBot && s.client && s.client.token === c.token);
    if (!slot) return false;
    slot.client = c; slot.disconnectedAt = 0;
    c.room = this;
    (c as any).playerId = slot.id;
    if (this.game) {
      const sp = this.game.byId(slot.id);
      if (sp) { sp.conn = c.conn; sp.connected = true; if (sp.isBot) this.game.humanize(sp); }
      this.sendStart(c, slot.id);
    }
    this.broadcastLobby();
    return true;
  }

  pickBotName() {
    const used = new Set(this.slots.map(s => s.name));
    const n = BOT_NAMES.find(b => !used.has('Bot ' + b)) ?? 'Unit' + Math.floor(Math.random() * 99);
    return n;
  }

  fillBots() {
    if (this.game) return;
    // remove bots if disabled
    if (!this.settings.botFill) { this.slots = this.slots.filter(s => !s.isBot); return; }
    // trim excess bots
    const cap = Math.max(0, Math.min(10, this.settings.maxBots));
    let bots = this.slots.filter(s => s.isBot);
    while (bots.length > cap || this.slots.length > 10) {
      // remove from the larger team first
      const big = this.teamCount(Team.Attack) >= this.teamCount(Team.Defend) ? Team.Attack : Team.Defend;
      const victim = bots.find(b => b.team === big) ?? bots[0];
      if (!victim) break;
      this.slots = this.slots.filter(s => s !== victim);
      bots = this.slots.filter(s => s.isBot);
    }
    while (this.slots.length < 10 && bots.length < cap) {
      const team = this.teamCount(Team.Attack) <= this.teamCount(Team.Defend) ? Team.Attack : Team.Defend;
      if (this.teamCount(team) >= 5) break;
      const used = new Set(this.slots.filter(s => s.team === team).map(s => s.agent));
      const free = AGENTS.filter(a => !used.has(a.id));
      const agent = free[Math.floor(Math.random() * free.length)]?.id ?? AGENTS[0].id;
      const slot: Slot = { id: newId(), name: 'Bot ' + this.pickBotName(), team, agent, isBot: true, client: null, difficulty: this.settings.botDifficulty, disconnectedAt: 0 };
      this.slots.push(slot);
      bots = this.slots.filter(s => s.isBot);
    }
    for (const b of this.slots) if (b.isBot) b.difficulty = this.settings.botDifficulty;
  }

  lobbyMsg(): S2C {
    const players: LobbyPlayer[] = this.slots.map(s => ({
      id: s.id, name: s.name, team: s.team, agent: s.agent, isBot: s.isBot, connected: s.isBot || (!!s.client && !s.disconnectedAt), isHost: s.id === this.hostId, difficulty: s.isBot ? s.difficulty : undefined,
    }));
    return { t: 'lobby', code: this.code, hostId: this.hostId, players, settings: this.settings, inGame: !!this.game };
  }

  broadcastLobby() {
    const m = this.lobbyMsg();
    for (const s of this.slots) if (s.client && !s.disconnectedAt) s.client.conn.send(m);
  }

  handle(c: Client, msg: C2S) {
    const slot = this.slots.find(s => s.client === c);
    if (!slot) return;
    const isHost = c.id === this.hostId;
    switch (msg.t) {
      case 'setTeam': {
        if (this.game) return;
        const t = msg.team === Team.Defend ? Team.Defend : Team.Attack;
        if (slot.team === t) return;
        if (this.teamCount(t) >= 5) {
          // swap with a bot on that team if possible
          const bot = this.slots.find(s => s.isBot && s.team === t);
          if (!bot) return c.conn.send({ t: 'error', msg: 'That team is full' });
          bot.team = slot.team;
        }
        slot.team = t;
        const clash = this.slots.find(s => s !== slot && s.team === t && s.agent === slot.agent);
        if (clash) {
          const used = new Set(this.slots.filter(s => s.team === t).map(s => s.agent));
          const free = AGENTS.find(a => !used.has(a.id))?.id;
          if (clash.isBot && free) clash.agent = free;          // bots give way to humans
          else if (free) slot.agent = free;
        }
        this.broadcastLobby();
        return;
      }
      case 'setAgent': {
        if (!AGENT_MAP[msg.agent]) return;
        if (this.game && !this.game.practice) return;
        const taken = this.slots.find(s => s !== slot && s.team === slot.team && s.agent === msg.agent);
        if (taken && !taken.isBot) return c.conn.send({ t: 'error', msg: 'Agent already locked by a teammate' });
        if (taken) taken.agent = slot.agent;
        slot.agent = msg.agent;
        if (this.game) { const sp = this.game.byId(slot.id); if (sp) { sp.agent = msg.agent; this.game.resetAbilitiesForHalf(sp); } }
        this.broadcastLobby();
        return;
      }
      case 'settings': {
        if (!isHost || this.game) return;
        const s = msg.settings;
        if (s.mode && ['competitive', 'unrated', 'swift', 'custom'].includes(s.mode)) this.settings.mode = s.mode;
        if (typeof s.botFill === 'boolean') this.settings.botFill = s.botFill;
        if (typeof s.botReplace === 'boolean') this.settings.botReplace = s.botReplace;
        if (s.botDifficulty && ['easy', 'normal', 'hard', 'expert'].includes(s.botDifficulty)) this.settings.botDifficulty = s.botDifficulty;
        if (typeof s.maxBots === 'number') this.settings.maxBots = Math.max(0, Math.min(10, Math.round(s.maxBots)));
        if (typeof s.roundsToWin === 'number') this.settings.roundsToWin = Math.max(1, Math.min(13, Math.round(s.roundsToWin)));
        if (typeof s.friendlyFire === 'boolean') this.settings.friendlyFire = s.friendlyFire;
        this.fillBots();
        this.broadcastLobby();
        return;
      }
      case 'start': {
        if (!isHost || this.game) return;
        this.startGame();
        return;
      }
      case 'returnLobby': {
        if (!isHost || !this.game) return;
        this.endGame();
        return;
      }
    }
    if (!this.game) return;
    const sp = this.game.byId(slot.id);
    if (!sp) return;
    switch (msg.t) {
      case 'input': {
        if (!Array.isArray(msg.frames)) return;
        for (const f of msg.frames.slice(0, 12)) {
          if (typeof f.seq !== 'number' || f.seq <= sp.lastSeq) continue;
          if (sp.inputQ.length && f.seq <= sp.inputQ[sp.inputQ.length - 1].seq) continue;
          f.mx = Math.max(-1, Math.min(1, +f.mx || 0)); f.mz = Math.max(-1, Math.min(1, +f.mz || 0));
          f.yaw = +f.yaw || 0; f.pitch = +f.pitch || 0; f.btn = (f.btn | 0) & 0xff;
          sp.inputQ.push(f);
        }
        return;
      }
      case 'buy': { const err = this.game.buy(sp, String(msg.item)); if (err) c.conn.send({ t: 'error', msg: err }); return; }
      case 'sell': { const err = this.game.sell(sp, String(msg.item)); if (err) c.conn.send({ t: 'error', msg: err }); return; }
      case 'chat': {
        const text = String(msg.text).slice(0, 140);
        this.game.emit({ e: 'chat', id: sp.id, name: sp.name, text, team: this.game.side(sp) });
        return;
      }
      case 'mark': {
        const now = Date.now();
        if (now - ((sp as any).lastMark ?? 0) < 600 || !sp.alive) return;
        (sp as any).lastMark = now;
        const x = +msg.x, y = +msg.y, z = +msg.z;
        if (![x, y, z].every(Number.isFinite)) return;
        const kind = ['go', 'enemy', 'help'].includes(msg.k) ? msg.k : 'go';
        this.game.emit({ e: 'ping', id: sp.id, name: sp.name, x, y, z, kind, where: calloutAt(x, z), team: this.game.side(sp) });
        return;
      }
      case 'practice': {
        if (!this.game.practice) return;
        this.practiceCmd(sp, msg.cmd);
        return;
      }
    }
  }

  practiceCmd(p: SPlayer, cmd: string) {
    const g = this.game!;
    switch (cmd) {
      case 'bots': case 'dummy': {
        const enemyTeam = g.side(p) === Team.Attack ? Team.Defend : Team.Attack;
        const count = g.players.filter(q => q.isBot).length;
        if (count >= 9) return;
        for (let i = 0; i < (cmd === 'bots' ? 3 : 1); i++) {
          const sp = new SPlayer(newId(), g.players.length, (cmd === 'dummy' ? 'Dummy ' : 'Bot ') + this.pickBotName(), true);
          sp.squad = (enemyTeam === Team.Attack ? (g.swapped ? 1 : 0) : (g.swapped ? 0 : 1)) as 0 | 1;
          sp.agent = AGENTS[Math.floor(Math.random() * AGENTS.length)].id;
          sp.difficulty = cmd === 'dummy' ? 'easy' : this.settings.botDifficulty;
          g.addPlayer(sp);
          if (cmd === 'dummy') { g.bots.delete(sp.id); sp.isBot = true; (sp as any).dummy = true; }
          g.resetAbilitiesForHalf(sp);
          g.respawnPractice(sp);
          if (cmd === 'dummy') { const d = (p.ms); sp.ms.x = d.x + Math.sin(-p.yaw) * 8; sp.ms.z = d.z - Math.cos(p.yaw) * 8; sp.ms.y = Math.max(0, g.world.floorAt(sp.ms.x, sp.ms.z, d.y + 1)); const nv = g.nav.nearestWalkable(sp.ms.x, sp.ms.z); if (nv >= 0) { const c = g.nav.center(nv); sp.ms.x = c.x; sp.ms.z = c.z; sp.ms.y = c.y; } }
          this.slots.push({ id: sp.id, name: sp.name, team: enemyTeam, agent: sp.agent, isBot: true, client: null, difficulty: sp.difficulty, disconnectedAt: 0 });
        }
        break;
      }
      case 'clearBots': {
        for (const q of g.players.filter(q => q.isBot)) { g.removePlayer(q.id); g.corpseRemove(q.id); }
        this.slots = this.slots.filter(s => !s.isBot);
        break;
      }
      case 'credits': p.credits = 9000; break;
      case 'heal': p.hp = 100; p.shield = 50; p.shieldType = 2; break;
      case 'abilities': { g.resetAbilitiesForHalf(p); break; }
      case 'reset': {
        if (!p.alive) g.respawnPractice(p);
        else { const sp = { x: 24 * 2, z: 38 * 2 }; Object.assign(p.ms, { x: sp.x, y: 0, z: sp.z, vx: 0, vy: 0, vz: 0 }); }
        g.practiceResetSpike();
        break;
      }
    }
    this.broadcastLobby();
  }

  startGame() {
    this.fillBots();
    const g = new Game(this.settings.mode, this.settings);
    // squads: lobby team = starting side
    for (const s of this.slots) {
      const p = new SPlayer(s.id, g.players.length, s.name, s.isBot);
      p.squad = s.team === Team.Attack ? 0 : 1;
      p.agent = s.agent;
      p.difficulty = s.difficulty;
      if (s.client) { p.conn = s.client.conn; p.token = s.client.token; }
      p.connected = s.isBot || (!!s.client && !s.disconnectedAt);
      g.addPlayer(p);
    }
    g.onEnd = () => this.endGame();
    this.game = g;
    g.start();
    for (const s of this.slots) if (s.client) this.sendStart(s.client, s.id);
    this.broadcastLobby();
    this.lastTick = performance.now();
    const dt = 1 / TICK_RATE;
    const scale = Math.max(1, Number(process.env.BS_TIMESCALE) || 1); // test-only fast-forward
    let acc = 0;
    this.loop = setInterval(() => {
      const now = performance.now();
      acc += Math.min(0.25, (now - this.lastTick) / 1000) * scale;
      this.lastTick = now;
      let steps = 0;
      const maxSteps = 4 * scale;
      while (acc >= dt && steps < maxSteps) { this.step(dt); acc -= dt; steps++; }
      if (steps === maxSteps) acc = 0;
    }, 1000 / TICK_RATE / 2);
  }

  sendStart(c: Client, playerId: number) {
    if (!this.game) return;
    c.conn.send({ t: 'start', mode: this.game.mode, you: playerId, mapSeed: 1, serverTime: this.game.time * 1000, practice: this.game.practice });
  }

  step(dt: number) {
    const g = this.game!;
    // practice dummies stand still but still need physics settling
    g.tick(dt);
    // snapshots every tick (30 Hz)
    const st = Math.round(g.time * 1000);
    const ents = g.entSnaps();
    const round = g.roundSnap();
    const events = g.evAll;
    g.evAll = [];
    for (const p of g.players) {
      if (!p.conn) continue;
      if (events.length) {
        const side = g.side(p);
        const mine = events.filter(ev => ev.team === undefined || ev.team === side);
        if (mine.length) p.conn.send({ t: 'ev', list: mine });
      }
      p.conn.send(g.buildSnapshot(p, st, ents, round));
    }
    // drop long-disconnected humans
    for (const s of this.slots) {
      if (!s.isBot && s.disconnectedAt && Date.now() - s.disconnectedAt > 120000 && s.client) this.removeClient(s.client, true);
    }
  }

  endGame() {
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
    this.game = null;
    // remove practice-added bots, refresh fill
    if (this.practice) this.slots = this.slots.filter(s => !s.isBot);
    this.slots = this.slots.filter(s => s.isBot || (s.client && !s.disconnectedAt));
    this.fillBots();
    for (const s of this.slots) if (s.client) s.client.conn.send(this.lobbyMsg());
  }

  destroy() { if (this.loop) clearInterval(this.loop); this.loop = null; }
}

export class RoomManager {
  rooms = new Map<string, Room>();

  genCode() {
    for (;;) {
      const b = randomBytes(5);
      let code = '';
      for (let i = 0; i < 5; i++) code += CODE_CHARS[b[i] % CODE_CHARS.length];
      if (!this.rooms.has(code)) return code;
    }
  }

  create(c: Client, settings: Partial<LobbySettings> | undefined, practice: boolean) {
    if (c.room) c.room.removeClient(c, true);
    const room = new Room(this.genCode(), c, settings ?? {}, practice);
    this.rooms.set(room.code, room);
    room.addHuman(c);
    if (practice) room.startGame();
    return room;
  }

  join(c: Client, code: string): string | null {
    const room = this.rooms.get(code.toUpperCase().trim());
    if (!room) return 'No lobby with that code';
    if (room.practice) return 'That is a private practice session';
    if (c.room === room) return null;
    if (c.room) c.room.removeClient(c, true);
    return room.addHuman(c);
  }

  findByToken(token: string): Room | null {
    for (const r of this.rooms.values()) if (r.slots.some(s => !s.isBot && s.client?.token === token)) return r;
    return null;
  }

  cleanup() {
    for (const [code, r] of this.rooms) {
      const live = r.slots.filter(s => !s.isBot && s.client && (!s.disconnectedAt || Date.now() - s.disconnectedAt < 120000));
      if (!live.length) { r.destroy(); this.rooms.delete(code); }
    }
  }
}

export const newToken = () => randomBytes(12).toString('hex');
