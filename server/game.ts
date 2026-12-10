// Authoritative match simulation.
import { CollisionWorld, type Box } from '../shared/collision';
import {
  BUY_TIME, DEFUSE_HALF, DEFUSE_TIME, DEFUSE_REWARD, EYE_CROUCH, EYE_HEIGHT, HEAVY_SHIELD, INPUT_DT, KILL_REWARD, LAG_COMP_MAX_MS,
  LIGHT_SHIELD, LOSS_REWARDS, MATCH_END_TIME, MAX_CREDITS, MAX_HP, OT_CREDITS, PLANT_REWARD, PLANT_TIME, ROUND_END_TIME, SPIKE_TIME,
  START_CREDITS, Team, WIN_REWARD, otherTeam, rulesForMode, type GameMode, type MatchRules,
} from '../shared/constants';
import { buildMap, SITES, SPAWN_POINTS, SPAWN_RECTS, TELEPORTERS, calloutAt } from '../shared/map';
import { BTN, stepMove, playerHeight, applyMoveAbility, type InputFrame } from '../shared/movement';
import { WEAPONS, damageAt, PEN_DEPTH, type WeaponDef } from '../shared/weapons';
import { computeShot, recoverRecoil, rayHitPlayers, shotSeed, applyDamage, type HitTarget } from '../shared/shooting';
import { AGENT_MAP, ABILITY_SLOTS, type AbilitySlot } from '../shared/agents';
import { clamp, dist, distXZ, dirFromAngles, type Vec3 } from '../shared/math';
import type { EntSnap, GameEvent, LobbySettings, MatchStats, PlayerSnap, RoundSnap, SelfSnap } from '../shared/protocol';
import { PF } from '../shared/protocol';
import { SPlayer, type HeldSlot } from './player';
import { castAbility, updateEntities } from './abilities';
import { BotController } from './bots/bot';
import { TeamBrain } from './bots/brain';
import { NavGrid } from './bots/nav';

export interface GEnt {
  id: number; k: EntSnap['k'];
  x: number; y: number; z: number;
  r?: number; start: number; end: number;
  team?: Team; owner?: number; w?: string; hp?: number; yaw?: number;
  sx?: number; sy?: number; sz?: number;
  box?: Box;
  ammo?: { mag: number; res: number };
  data?: any;
}

const PENETRABLE = new Set(['crate', 'crate_tall', 'box', 'barrel', 'divider', 'stall', 'couch', 'table', 'planter', 'rail', 'barrier']);

let navSingleton: NavGrid | null = null;

export type Phase = RoundSnap['phase'];

export class Game {
  mode: GameMode;
  rules: MatchRules;
  settings: LobbySettings;
  practice: boolean;
  players: SPlayer[] = [];
  world: CollisionWorld;
  nav: NavGrid;
  time = 0;            // seconds since game start
  tickNum = 0;
  phase: Phase = 'buy';
  phaseEnd = 0;
  round = 0;
  score: [number, number] = [0, 0];   // by squad
  lossStreak: [number, number] = [0, 0];
  swapped = false;
  ents: GEnt[] = [];
  nextEnt = 1;
  timers: { at: number; fn: () => void }[] = [];
  evAll: GameEvent[] = [];
  spike = { state: 'none' as RoundSnap['spike']['state'], carrier: -1, x: 0, y: 0, z: 0, site: '', plantedAt: 0, detonateAt: 0, entId: 0, planted: false };
  bots = new Map<number, BotController>();
  brains: Record<Team, TeamBrain>;
  firstBlood = false;
  startedAt = Date.now();
  roundWinner: Team | null = null;
  onEnd: ((winnerSquad: number) => void) | null = null;
  ended = false;
  roundLog: { winner: 0 | 1; reason: string }[] = [];

  constructor(mode: GameMode, settings: LobbySettings) {
    this.mode = mode;
    this.settings = settings;
    this.practice = mode === 'practice';
    this.rules = rulesForMode(mode, mode === 'custom' ? { roundsToWin: settings.roundsToWin, halfLength: Math.max(1, settings.roundsToWin - 1) } : undefined);
    const map = buildMap();
    this.world = new CollisionWorld(map.boxes);
    if (!navSingleton) navSingleton = new NavGrid(this.world);
    this.nav = navSingleton;
    this.brains = { [Team.Attack]: new TeamBrain(this, Team.Attack), [Team.Defend]: new TeamBrain(this, Team.Defend) } as Record<Team, TeamBrain>;
  }

  // ------------------------------------------------------------------ helpers
  side(p: SPlayer): Team { return ((p.squad ^ (this.swapped ? 1 : 0)) as Team); }
  squadOfSide(t: Team): 0 | 1 { return ((t ^ (this.swapped ? 1 : 0)) as 0 | 1); }
  byId(id: number) { return this.players.find(p => p.id === id); }
  alivePlayers(t?: Team) { return this.players.filter(p => p.alive && (t === undefined || this.side(p) === t)); }
  emit(ev: GameEvent) { this.evAll.push(ev); }
  emitTo(p: SPlayer, ev: GameEvent) { if (p.conn) p.conn.send({ t: 'ev', list: [ev] }); }
  later(delay: number, fn: () => void) { this.timers.push({ at: this.time + delay, fn }); }
  eye(p: SPlayer): Vec3 { return { x: p.ms.x, y: p.ms.y + (p.ms.crouch > 0.5 ? EYE_CROUCH : EYE_HEIGHT), z: p.ms.z }; }
  isBuyPhase() { return this.phase === 'buy' || this.practice; }
  addEnt(e: Omit<GEnt, 'id'>): GEnt { const ent = { ...e, id: this.nextEnt++ } as GEnt; this.ents.push(ent); return ent; }
  removeEnt(e: GEnt) { const i = this.ents.indexOf(e); if (i >= 0) this.ents.splice(i, 1); if (e.box) this.syncDynamic(); }
  syncDynamic() { this.world.setDynamic(this.ents.filter(e => e.box).map(e => e.box!)); }

  /** LOS that also respects smokes. */
  canSee(a: Vec3, b: Vec3, ignoreSmoke = false): boolean {
    if (!ignoreSmoke && this.smokeBlocks(a, b)) return false;
    return this.world.lineOfSight(a, b);
  }
  smokeBlocks(a: Vec3, b: Vec3): boolean {
    for (const e of this.ents) {
      if ((e.k !== 'smoke' && e.k !== 'toxic') || this.time < e.start) continue;
      const r = e.r ?? 4;
      // segment-sphere test
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const L2 = dx * dx + dy * dy + dz * dz || 1;
      let t = ((e.x - a.x) * dx + (e.y - a.y) * dy + (e.z - a.z) * dz) / L2;
      t = clamp(t, 0, 1);
      const px = a.x + dx * t - e.x, py = a.y + dy * t - e.y, pz = a.z + dz * t - e.z;
      if (px * px + py * py + pz * pz < r * r * 0.92) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ setup
  addPlayer(p: SPlayer) {
    this.players.push(p);
    if (p.isBot) this.bots.set(p.id, new BotController(this, p));
  }
  removePlayer(id: number) {
    const p = this.byId(id);
    if (!p) return;
    if (p.alive) this.killPlayer(p, null, 'leave', false, false);
    this.players = this.players.filter(x => x !== p);
    this.bots.delete(id);
  }
  /** Convert a bot slot into a human (bot replacement) keeping state. */
  humanize(p: SPlayer) { p.isBot = false; this.bots.delete(p.id); }
  botify(p: SPlayer) { p.isBot = true; this.bots.set(p.id, new BotController(this, p)); }

  start() {
    for (const p of this.players) { p.credits = this.practice ? MAX_CREDITS : START_CREDITS; this.resetAbilitiesForHalf(p); }
    this.startRound();
  }

  resetAbilitiesForHalf(p: SPlayer) {
    const ag = AGENT_MAP[p.agent];
    for (const s of ABILITY_SLOTS) { p.charges[s] = s === 'X' ? 0 : ag.abilities[s].freeCharges; p.cd[s] = 0; }
    p.ult = 0;
    if (this.practice) { p.ult = 99; for (const s of ABILITY_SLOTS) p.charges[s] = ag.abilities[s].maxCharges || 1; }
  }

  // ------------------------------------------------------------------ rounds
  startRound() {
    this.round++;
    const half = this.rules.halfLength;
    const regEnd = half * 2;
    // side swap logic
    if (!this.practice) {
      if (this.round === half + 1) this.doSwap(false);
      else if (this.round > regEnd && this.rules.overtime && (this.round - regEnd) % 1 === 0 && this.round > regEnd) this.doSwap(true);
    }
    this.phase = 'buy';
    this.phaseEnd = this.time + (this.practice ? 99999 : (this.round === 1 ? this.rules.buyTime + 5 : this.rules.buyTime));
    this.ents = [];
    this.syncDynamic();
    this.timers = [];
    this.firstBlood = false;
    this.roundWinner = null;
    this.spike = { state: 'none', carrier: -1, x: 0, y: 0, z: 0, site: '', plantedAt: 0, detonateAt: 0, entId: 0, planted: false };
    const counters: Record<Team, number> = { [Team.Attack]: 0, [Team.Defend]: 0 } as Record<Team, number>;
    for (const p of this.players) {
      const t = this.side(p);
      const sp = SPAWN_POINTS[t][counters[t]++ % 5];
      const survived = p.alive;
      if (!survived) {
        p.primary = ''; p.secondary = 'classic'; p.shield = 0; p.shieldType = 0;
        p.ammo = {};
      }
      if (this.practice) { p.credits = MAX_CREDITS; }
      p.alive = true; p.hp = MAX_HP; p.tempShield = 0;
      if (p.shieldType === 0) p.shield = 0;
      p.ms.x = sp.x + (counters[t] > 5 ? 1.2 : 0); p.ms.y = 0; p.ms.z = sp.z; p.ms.vx = p.ms.vy = p.ms.vz = 0; p.ms.onGround = true; p.ms.crouch = 0; p.ms.dashT = 0;
      p.yaw = sp.yaw; p.pitch = 0;
      this.ensureAmmo(p);
      p.cur = p.primary ? 'primary' : 'secondary';
      p.reloading = false; p.equipEnd = 0; p.nextFire = 0; p.darts = 0;
      p.slowEnd = p.blindEnd = p.concussEnd = p.detainEnd = p.stimEnd = p.overdriveEnd = p.healEnd = p.revealUntil = 0;
      p.plantP = p.defuseP = 0; p.planting = p.defusing = false;
      p.boughtItems = [];
      p.boughtRound = { C: 0, Q: 0, E: 0, X: 0 };
      p.dmgFrom.clear();
      const ag = AGENT_MAP[p.agent];
      for (const s of ['C', 'Q', 'E'] as AbilitySlot[]) {
        const a = ag.abilities[s];
        if (a.freeCharges > 0) p.charges[s] = Math.max(p.charges[s], a.freeCharges);
        p.cd[s] = 0;
      }
      if (this.practice) for (const s of ABILITY_SLOTS) p.charges[s] = Math.max(p.charges[s], ag.abilities[s].maxCharges || 1);
      p.inputQ.length = 0;
      p.tpCd = 0;
    }
    // give spike
    const atk = this.players.filter(p => this.side(p) === Team.Attack);
    if (atk.length) {
      const humans = atk.filter(p => !p.isBot);
      const pool = this.practice && humans.length ? humans : atk;
      const c = pool[Math.floor(Math.random() * pool.length)];
      this.spike.state = 'carried'; this.spike.carrier = c.id;
    }
    for (const b of this.bots.values()) b.onRoundStart();
    this.brains[Team.Attack].onRoundStart();
    this.brains[Team.Defend].onRoundStart();
    this.emit({ e: 'round', phase: 'buy', num: this.round });
  }

  doSwap(ot: boolean) {
    this.swapped = !this.swapped;
    for (const p of this.players) {
      p.primary = ''; p.secondary = 'classic'; p.shield = 0; p.shieldType = 0; p.ammo = {}; p.alive = false;
      p.credits = ot ? OT_CREDITS : START_CREDITS;
      if (!ot) this.resetAbilitiesForHalf(p);
      else {
        const ag = AGENT_MAP[p.agent];
        for (const s of ['C', 'Q', 'E'] as AbilitySlot[]) p.charges[s] = ag.abilities[s].freeCharges;
      }
    }
    this.lossStreak = [0, 0];
    this.emit({ e: 'sideSwap', ot });
  }

  ensureAmmo(p: SPlayer) {
    for (const slot of ['primary', 'secondary'] as const) {
      const id = p[slot];
      if (!id) { delete p.ammo[slot]; continue; }
      if (!p.ammo[slot] || (p.ammo[slot] as any).id !== id) {
        const w = WEAPONS[id];
        p.ammo[slot] = { mag: w.mag, res: w.reserve, id } as any;
      }
    }
  }

  endRound(winner: Team, reason: string) {
    if (this.phase === 'end' || this.phase === 'matchEnd') return;
    const wSquad = this.squadOfSide(winner);
    this.score[wSquad]++;
    this.roundWinner = winner;
    this.roundLog.push({ winner: wSquad, reason });
    this.phase = 'end';
    this.phaseEnd = this.time + ROUND_END_TIME;
    for (const p of this.players) { p.planting = p.defusing = false; p.plantP = 0; p.defuseP = 0; }
    // economy
    const lSquad = (1 - wSquad) as 0 | 1;
    this.lossStreak[wSquad] = 0;
    const lossReward = LOSS_REWARDS[Math.min(LOSS_REWARDS.length - 1, this.lossStreak[lSquad])];
    this.lossStreak[lSquad] = Math.min(LOSS_REWARDS.length - 1, this.lossStreak[lSquad] + 1);
    for (const p of this.players) {
      if (this.practice) continue;
      let amt = p.squad === wSquad ? WIN_REWARD : lossReward;
      // attackers who lost but survived the time-out get nothing (save penalty, like the reference game)
      if (p.squad !== wSquad && this.side(p) === Team.Attack && reason === 'time' && p.alive) amt = 1000;
      if (this.spike.planted && this.side(p) === Team.Attack) amt += PLANT_REWARD;
      p.credits = Math.min(MAX_CREDITS, p.credits + amt);
    }
    this.emit({ e: 'round', phase: 'end', winner, reason, num: this.round, score: this.sideScore() });
    this.emit({ e: 'announce', text: winner === Team.Attack ? 'ATTACKERS WIN' : 'DEFENDERS WIN', winner, reason, sound: 'roundEnd' });
    this.brains[Team.Attack].onRoundEnd(winner);
    // match end?
    const need = this.rules.roundsToWin;
    const [a, b] = this.score;
    let done = false;
    if (this.rules.overtime && a >= need - 1 && b >= need - 1) done = Math.abs(a - b) >= 2;
    else done = a >= need || b >= need;
    if (done && !this.practice) {
      this.later(ROUND_END_TIME - 1, () => this.endMatch(a > b ? 0 : 1));
    }
  }

  sideScore(): [number, number] {
    const atkSquad = this.squadOfSide(Team.Attack);
    return [this.score[atkSquad], this.score[1 - atkSquad]];
  }

  endMatch(winnerSquad: 0 | 1) {
    if (this.ended) return;
    this.ended = true;
    this.phase = 'matchEnd';
    this.phaseEnd = this.time + MATCH_END_TIME;
    const stats = this.matchStats();
    let mvp = stats[0]?.id ?? -1, best = -1;
    for (const s of stats) if (s.acs > best) { best = s.acs; mvp = s.id; }
    const duration = Math.round((Date.now() - this.startedAt) / 1000);
    for (const p of this.players) p.conn?.send({ t: 'end', winner: winnerSquad, stats, duration, mvp, score: [this.score[0], this.score[1]] });
    this.later(MATCH_END_TIME, () => this.onEnd?.(winnerSquad));
  }

  matchStats(): MatchStats[] {
    const rounds = Math.max(1, this.round);
    return this.players.map(p => ({
      id: p.id, name: p.name, team: p.squad as Team, agent: p.agent, k: p.kills, d: p.deaths, a: p.assists, dmg: Math.round(p.stats.dmg),
      hs: p.stats.hits ? Math.round((p.stats.hs / p.stats.hits) * 100) : 0, shots: p.stats.shots, hits: p.stats.hits,
      plants: p.stats.plants, defuses: p.stats.defuses, acs: Math.round(p.stats.score / rounds), fb: p.stats.fb, isBot: p.isBot,
    }));
  }

  // ------------------------------------------------------------------ economy
  buy(p: SPlayer, item: string): string | null {
    if (!this.isBuyPhase()) return 'Buy phase is over';
    if (!this.practice && !this.inRect(p, SPAWN_RECTS[this.side(p)])) return 'Return to spawn to buy';
    if (!p.alive) return 'You are dead';
    const ag = AGENT_MAP[p.agent];
    if (item === 'light' || item === 'heavy') {
      const def = item === 'light' ? LIGHT_SHIELD : HEAVY_SHIELD;
      const type = item === 'light' ? 1 : 2;
      if (p.shieldType >= type && p.shield >= def.amount) return 'Already equipped';
      // refund previously bought shield this round
      const prev = p.boughtItems.find(i => i === 'light' || i === 'heavy');
      let refund = 0;
      if (prev) refund = prev === 'light' ? LIGHT_SHIELD.cost : HEAVY_SHIELD.cost;
      if (p.credits + refund < def.cost) return 'Not enough credits';
      p.credits += refund - def.cost;
      p.boughtItems = p.boughtItems.filter(i => i !== prev);
      p.boughtItems.push(item);
      p.shield = def.amount; p.shieldType = type as 1 | 2;
      this.emitTo(p, { e: 'buy', item });
      return null;
    }
    if (item.startsWith('ab:')) {
      const slot = item.slice(3) as AbilitySlot;
      const a = ag.abilities[slot];
      if (!a || a.cost <= 0) return 'Not purchasable';
      if (p.charges[slot] >= a.maxCharges) return 'Max charges';
      if (p.credits < a.cost) return 'Not enough credits';
      p.credits -= a.cost; p.charges[slot]++; p.boughtRound[slot]++;
      this.emitTo(p, { e: 'buy', item });
      return null;
    }
    const w = WEAPONS[item];
    if (!w || w.category === 'Melee' || w.category === 'Ability') return 'Unknown item';
    const slot = w.slot as 'primary' | 'secondary';
    if (p[slot] === item && !p.boughtItems.includes(item)) {
      // already own it from previous round — allow rebuy only if different
      return 'Already equipped';
    }
    if (p[slot] === item) return 'Already equipped';
    const prev = p[slot];
    let refund = 0;
    if (prev && p.boughtItems.includes(prev)) refund = WEAPONS[prev].cost;
    if (p.credits + refund < w.cost) return 'Not enough credits';
    p.credits += refund - w.cost;
    if (prev && !p.boughtItems.includes(prev) && prev !== 'classic') this.dropWeapon(p, slot, true);
    if (prev) p.boughtItems = p.boughtItems.filter(i => i !== prev);
    p[slot] = item;
    p.boughtItems.push(item);
    delete p.ammo[slot];
    this.ensureAmmo(p);
    this.switchTo(p, slot);
    this.emitTo(p, { e: 'buy', item });
    return null;
  }

  sell(p: SPlayer, item: string): string | null {
    if (!this.isBuyPhase()) return 'Buy phase is over';
    if (item.startsWith('ab:')) {
      const slot = item.slice(3) as AbilitySlot;
      if (p.boughtRound[slot] <= 0) return 'Nothing to sell';
      p.boughtRound[slot]--; p.charges[slot]--; p.credits += AGENT_MAP[p.agent].abilities[slot].cost;
      return null;
    }
    if (!p.boughtItems.includes(item)) return 'Nothing to sell';
    p.boughtItems = p.boughtItems.filter(i => i !== item);
    if (item === 'light' || item === 'heavy') {
      p.credits += item === 'light' ? LIGHT_SHIELD.cost : HEAVY_SHIELD.cost; p.shield = 0; p.shieldType = 0; return null;
    }
    const w = WEAPONS[item];
    p.credits += w.cost;
    if (w.slot === 'primary') { p.primary = ''; if (p.cur === 'primary') p.cur = 'secondary'; }
    else { p.secondary = 'classic'; delete p.ammo.secondary; this.ensureAmmo(p); }
    return null;
  }

  inRect(p: SPlayer, r: { minX: number; minZ: number; maxX: number; maxZ: number }) {
    return p.ms.x >= r.minX && p.ms.x <= r.maxX && p.ms.z >= r.minZ && p.ms.z <= r.maxZ;
  }

  // ------------------------------------------------------------------ weapons
  switchTo(p: SPlayer, slot: HeldSlot) {
    if (slot === 'primary' && !p.primary) return;
    if (slot === 'secondary' && !p.secondary) return;
    if (slot === 'ult' && p.darts <= 0) return;
    if (p.cur === slot) return;
    p.cur = slot;
    p.reloading = false;
    const w = WEAPONS[p.heldWeapon()];
    p.equipEnd = p.ptime + w.equip;
    p.gun.shots = 0; p.gun.recoilP = 0; p.gun.recoilY = 0;
    p.spin = 0;
    this.emit({ e: 'sound', s: 'equip', id: p.id, x: p.ms.x, y: p.ms.y + 1, z: p.ms.z });
  }

  dropWeapon(p: SPlayer, slot: 'primary' | 'secondary', silent = false) {
    const id = p[slot];
    if (!id) return;
    const am = p.ammo[slot];
    const d = dirFromAngles(p.yaw, 0);
    const fx = p.ms.x + d.x * 1.2, fz = p.ms.z + d.z * 1.2;
    const fy = Math.max(0, this.world.floorAt(fx, fz, p.ms.y + 1.5));
    this.addEnt({ k: 'weapon', x: fx, y: fy, z: fz, start: this.time, end: 1e9, w: id, ammo: am ? { mag: am.mag, res: am.res } : undefined, yaw: p.yaw });
    p[slot] = slot === 'secondary' ? '' : '';
    delete p.ammo[slot];
    if (p.cur === slot) p.cur = p.primary ? 'primary' : p.secondary ? 'secondary' : 'melee';
    if (!silent) this.emit({ e: 'drop', id: p.id, w: id });
  }

  dropSpike(p: SPlayer) {
    if (this.spike.carrier !== p.id || this.spike.state !== 'carried') return;
    const fy = Math.max(0, this.world.floorAt(p.ms.x, p.ms.z, p.ms.y + 1.2));
    this.spike.state = 'dropped'; this.spike.carrier = -1;
    this.spike.x = p.ms.x; this.spike.y = fy; this.spike.z = p.ms.z;
    this.emit({ e: 'announce', team: Team.Attack, text: 'SPIKE DROPPED', sound: 'spikeDrop' });
  }

  private tryPickups(p: SPlayer, useHeld: boolean) {
    const t = this.side(p);
    if (t === Team.Attack && this.spike.state === 'dropped' && dist(p.ms, this.spike) < 1.6) {
      this.spike.state = 'carried'; this.spike.carrier = p.id;
      this.emit({ e: 'announce', team: Team.Attack, text: 'SPIKE PICKED UP', sound: 'pickup' });
    }
    for (const e of this.ents) {
      if (e.k !== 'weapon') continue;
      if (distXZ(p.ms, e) > 1.6 || Math.abs(p.ms.y - e.y) > 1.6) continue;
      const w = WEAPONS[e.w!];
      const slot = w.slot as 'primary' | 'secondary';
      const empty = !p[slot] || (slot === 'secondary' && p[slot] === '');
      if (empty || (useHeld && !p.useLatch)) {
        if (!empty) this.dropWeapon(p, slot, true);
        p[slot] = e.w!;
        p.ammo[slot] = e.ammo ? { ...e.ammo, id: e.w } as any : undefined as any;
        if (!p.ammo[slot]) { delete p.ammo[slot]; this.ensureAmmo(p); }
        this.removeEnt(e);
        this.switchTo(p, slot);
        this.emitTo(p, { e: 'pickup', w: w.id });
        if (useHeld) p.useLatch = true;
        break;
      }
    }
  }

  private fire(p: SPlayer, f: InputFrame) {
    const wid = p.heldWeapon();
    const w = WEAPONS[wid];
    const isMelee = w.category === 'Melee';
    if (p.ptime < p.equipEnd || p.ptime < p.nextFire || p.reloading) return;
    if (p.detainEnd > this.time) return;
    if (this.phase === 'buy' && !this.practice) return;
    if (!w.auto && p.fireLatch && !isMelee) return;
    const slot = p.cur;
    const am = isMelee ? null : (slot === 'ult' ? { mag: p.darts, res: 0 } : p.ammo[slot]);
    if (!isMelee && (!am || am.mag <= 0)) {
      if (am && am.res > 0) this.startReload(p);
      else if (!p.fireLatch) this.emitTo(p, { e: 'sound', s: 'dry' });
      p.fireLatch = true;
      return;
    }
    p.fireLatch = true;
    let rate = w.fireRate;
    if (p.ads && w.ads?.fireRateMult) rate *= 1 - w.ads.fireRateMult;
    if (w.spinUp) { p.spin = Math.min(1, p.spin + INPUT_DT / w.spinUp); rate *= 0.6 + 0.4 * p.spin; }
    if (p.stimEnd > this.time) rate *= 1.15;
    if (p.overdriveEnd > this.time) rate *= 1.25;
    p.nextFire = p.ptime + 1 / rate;
    if (!isMelee) {
      if (slot === 'ult') { p.darts--; if (p.darts <= 0) this.later(0.3, () => { if (p.cur === 'ult') this.switchTo(p, p.primary ? 'primary' : 'secondary'); }); }
      else am!.mag--;
    }
    p.stats.shots++;
    const eye = this.eye(p);
    const ctx = { speed: Math.hypot(p.ms.vx, p.ms.vz), onGround: p.ms.onGround, crouch: p.ms.crouch, ads: p.ads, concussed: p.concussEnd > this.time };
    const dirs = isMelee ? [dirFromAngles(p.yaw, p.pitch)] : computeShot(w, p.gun, ctx, p.yaw, p.pitch, shotSeed(p.id, f.seq, 0), p.ptime);
    const rt = f.rt !== undefined && !p.isBot ? clamp(f.rt, this.time * 1000 - LAG_COMP_MAX_MS, this.time * 1000) : this.time * 1000;
    const targets = this.rewoundTargets(rt, p);
    const ends: number[][] = [];
    const dmgMult = isMelee && p.ads ? 1.5 : 1;
    // aggregate damage per victim per shot (for shotguns)
    const agg = new Map<number, { dmg: number; hs: boolean; zone: string; wb: boolean }>();
    for (const d of dirs) {
      const range = isMelee ? w.meleeRange! : w.range;
      const res = this.traceBullet(eye, d, range, targets, p, w);
      ends.push([+res.end.x.toFixed(2), +res.end.y.toFixed(2), +res.end.z.toFixed(2), res.hitPlayer ? 1 : 0]);
      if (res.hitPlayer !== null) {
        const v = this.byId(res.hitPlayer)!;
        const dd = dist(eye, res.end);
        let dmg = damageAt(w, dd, res.zone!) * res.mult * dmgMult;
        const a = agg.get(v.id) ?? { dmg: 0, hs: false, zone: res.zone!, wb: false };
        a.dmg += dmg; if (res.zone === 'head') a.hs = true; if (res.mult < 1) a.wb = true;
        a.zone = a.hs ? 'head' : res.zone!;
        agg.set(v.id, a);
        p.stats.hits++;
        if (res.zone === 'head') p.stats.hs++; else if (res.zone === 'body') p.stats.bodyHits++; else p.stats.legHits++;
      }
    }
    for (const [vid, a] of agg) {
      const v = this.byId(vid)!;
      this.damage(v, a.dmg, p, wid, a.hs, a.wb);
      this.emitTo(p, { e: 'hit', zone: a.zone, dmg: Math.round(a.dmg), kill: !v.alive });
    }
    this.emit({ e: 'shot', id: p.id, w: wid, o: [+eye.x.toFixed(2), +eye.y.toFixed(2), +eye.z.toFixed(2)], ends });
    if (am && am.mag <= 0 && am.res > 0 && slot !== 'ult') this.later(0.25, () => { if (p.alive && p.ammo[slot] === am && am.mag === 0) this.startReload(p); });
  }

  traceBullet(eye: Vec3, d: Vec3, range: number, targets: HitTarget[], shooter: SPlayer, w: WeaponDef) {
    let o = { ...eye };
    let mult = 1;
    let traveled = 0;
    let penLeft = PEN_DEPTH[w.pen];
    for (let pass = 0; pass < 3; pass++) {
      const remain = range - traveled;
      const wh = this.world.raycast(o, d, remain);
      const wt = wh ? wh.t : remain;
      const ph = rayHitPlayers(o, d, wt, targets, shooter.id);
      if (ph) {
        const end = { x: o.x + d.x * ph.t, y: o.y + d.y * ph.t, z: o.z + d.z * ph.t };
        return { end, hitPlayer: ph.id, zone: ph.zone, mult };
      }
      const end = { x: o.x + d.x * wt, y: o.y + d.y * wt, z: o.z + d.z * wt };
      if (!wh) return { end, hitPlayer: null, zone: null, mult };
      // barrier damage
      const ent = wh.box.dyn ? this.ents.find(e => e.id === wh.box.dyn) : null;
      if (ent && ent.hp !== undefined) {
        const dmg = damageAt(w, traveled + wt, 'body') * mult;
        ent.hp -= dmg;
        if (ent.hp <= 0) { this.removeEnt(ent); this.emit({ e: 'sound', s: 'barrierBreak', x: ent.x, y: ent.y + 1, z: ent.z }); }
      }
      this.emit({ e: 'impact', id: shooter.id, x: +end.x.toFixed(2), y: +end.y.toFixed(2), z: +end.z.toFixed(2), n: [wh.nx, wh.ny, wh.nz], m: wh.box.mat });
      // penetration
      if (!PENETRABLE.has(wh.box.mat) || penLeft <= 0) return { end, hitPlayer: null, zone: null, mult };
      const b = wh.box;
      // exit distance through box from entry point
      const inside = { x: end.x + d.x * 0.01, y: end.y + d.y * 0.01, z: end.z + d.z * 0.01 };
      const tx = d.x > 0 ? (b.maxX - inside.x) / d.x : d.x < 0 ? (b.minX - inside.x) / d.x : Infinity;
      const ty = d.y > 0 ? (b.maxY - inside.y) / d.y : d.y < 0 ? (b.minY - inside.y) / d.y : Infinity;
      const tz = d.z > 0 ? (b.maxZ - inside.z) / d.z : d.z < 0 ? (b.minZ - inside.z) / d.z : Infinity;
      const thick = Math.min(tx, ty, tz) + 0.02;
      if (thick > penLeft) return { end, hitPlayer: null, zone: null, mult };
      penLeft -= thick;
      mult *= 0.5;
      traveled += wt + thick;
      o = { x: inside.x + d.x * thick, y: inside.y + d.y * thick, z: inside.z + d.z * thick };
    }
    return { end: o, hitPlayer: null, zone: null, mult };
  }

  rewoundTargets(rtMs: number, shooter: SPlayer): HitTarget[] {
    const out: HitTarget[] = [];
    const ff = this.settings.friendlyFire;
    const st = this.side(shooter);
    for (const q of this.players) {
      if (q === shooter || !q.alive) continue;
      if (!ff && this.side(q) === st && !this.practice) continue;
      let pos = { x: q.ms.x, y: q.ms.y, z: q.ms.z, h: playerHeight(q.ms.crouch) };
      if (rtMs < this.time * 1000 - 5 && q.hist.length > 1) {
        const h = q.hist;
        for (let i = h.length - 1; i > 0; i--) {
          if (h[i - 1].t <= rtMs) {
            const a = h[i - 1], b = h[i];
            const t = b.t === a.t ? 0 : clamp((rtMs - a.t) / (b.t - a.t), 0, 1);
            pos = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, h: a.h + (b.h - a.h) * t };
            break;
          }
        }
      }
      out.push({ id: q.id, ...pos });
    }
    return out;
  }

  startReload(p: SPlayer) {
    if (p.cur !== 'primary' && p.cur !== 'secondary') return;
    const am = p.ammo[p.cur];
    const w = WEAPONS[p.heldWeapon()];
    if (!am || am.res <= 0 || am.mag >= w.mag || p.reloading) return;
    p.reloading = true;
    p.reloadEnd = p.ptime + w.reload;
    p.ads = false;
    this.emit({ e: 'sound', s: 'reload', id: p.id, w: w.id, x: p.ms.x, y: p.ms.y + 1, z: p.ms.z });
  }

  damage(v: SPlayer, dmg: number, attacker: SPlayer | null, wid: string, hs = false, wb = false) {
    if (!v.alive || dmg <= 0) return;
    if (this.phase === 'buy' && !this.practice) return;
    const before = v.hp + v.shield + v.tempShield;
    applyDamage(v, dmg);
    const dealt = before - Math.max(0, v.hp) - v.shield - v.tempShield;
    if (attacker && attacker !== v) {
      attacker.stats.dmg += Math.max(0, Math.min(dealt, before));
      attacker.stats.score += Math.max(0, Math.min(dealt, before));
      v.dmgFrom.set(attacker.id, this.time);
    }
    if (v.isBot) this.bots.get(v.id)?.onDamaged(attacker);
    this.emitTo(v, { e: 'damage', from: attacker ? [attacker.ms.x, attacker.ms.z] : null, dmg: Math.round(dmg) });
    if (v.hp <= 0) this.killPlayer(v, attacker, wid, hs, wb);
  }

  killPlayer(v: SPlayer, k: SPlayer | null, wid: string, hs: boolean, wb: boolean) {
    if (!v.alive) return;
    v.alive = false; v.hp = 0; v.deaths++;
    v.deathTime = this.time; v.deathX = v.ms.x; v.deathY = v.ms.y; v.deathZ = v.ms.z;
    v.planting = v.defusing = false;
    v.ult = Math.min(this.ultMax(v), v.ult + 1);
    if (k && k !== v) {
      k.kills++;
      if (!this.practice) k.credits = Math.min(MAX_CREDITS, k.credits + KILL_REWARD);
      k.ult = Math.min(this.ultMax(k), k.ult + 1);
      k.stats.score += 150;
      if (!this.firstBlood) { this.firstBlood = true; k.stats.fb++; }
      if (k.overdriveEnd > this.time) { k.hp = MAX_HP; }
    }
    // assists
    const assisters: number[] = [];
    for (const [aid, t] of v.dmgFrom) {
      if (k && aid === k.id) continue;
      if (this.time - t < 10) { const a = this.byId(aid); if (a && this.side(a) !== this.side(v)) { a.assists++; a.stats.score += 25; assisters.push(aid); } }
    }
    // drops
    if (v.primary) this.dropWeapon(v, 'primary', true);
    else if (v.secondary && v.secondary !== 'classic') this.dropWeapon(v, 'secondary', true);
    v.darts = 0;
    if (this.spike.carrier === v.id) this.dropSpike(v);
    this.addEnt({ k: 'corpse', x: v.ms.x, y: v.ms.y, z: v.ms.z, start: this.time, end: 1e9, owner: v.id, team: this.side(v), yaw: v.yaw });
    this.emit({ e: 'kill', k: k ? k.id : -1, v: v.id, w: wid, hs, wb, a: assisters });
    for (const b of this.bots.values()) b.onKill(v, k);
    if (this.practice) {
      this.later(3, () => this.respawnPractice(v));
    }
  }

  respawnPractice(p: SPlayer) {
    if (p.alive || !this.players.includes(p)) return;
    const t = this.side(p);
    const sp = SPAWN_POINTS[t][Math.floor(Math.random() * 5)];
    p.alive = true; p.hp = MAX_HP; p.shield = 50; p.shieldType = 2;
    Object.assign(p.ms, { x: sp.x, y: 0, z: sp.z, vx: 0, vy: 0, vz: 0, onGround: true, dashT: 0 });
    p.yaw = sp.yaw;
    if (!p.primary && !p.isBot) p.primary = 'vandal';
    if (p.isBot && !p.primary) p.primary = ['vandal', 'phantom', 'spectre', 'bulldog'][Math.floor(Math.random() * 4)];
    p.ammo = {}; this.ensureAmmo(p);
    p.cur = 'primary';
    this.corpseRemove(p.id);
  }

  corpseRemove(id: number) { const c = this.ents.find(e => e.k === 'corpse' && e.owner === id); if (c) this.removeEnt(c); }

  ultMax(p: SPlayer) { return AGENT_MAP[p.agent].abilities.X.ultPoints ?? 7; }

  effectSpeedMult(p: SPlayer) {
    const now = this.time;
    let m = 1;
    if (p.slowEnd > now) m *= 1 - p.slowAmt;
    if (p.concussEnd > now) m *= 0.75;
    if (p.detainEnd > now) m *= 0.35;
    if (p.stimEnd > now) m *= 1.12;
    if (p.overdriveEnd > now) m *= 1.2;
    return m;
  }

  // ------------------------------------------------------------------ per-frame simulation
  simFrame(p: SPlayer, f: InputFrame) {
    p.lastSeq = f.seq;
    p.lastFrame = f;
    p.ptime += INPUT_DT;
    if (!p.alive) return;
    p.yaw = f.yaw; p.pitch = clamp(f.pitch, -1.5, 1.5);
    p.btn = f.btn;
    const now = this.time;
    // one-shot actions
    if (f.slot) {
      const slot: HeldSlot = f.slot === 1 ? 'primary' : f.slot === 2 ? 'secondary' : 'melee';
      this.switchTo(p, slot);
    }
    if (f.drop) {
      if (p.cur === 'primary' || (p.cur === 'secondary' && p.secondary)) this.dropWeapon(p, p.cur as 'primary' | 'secondary');
      else if (this.spike.carrier === p.id) this.dropSpike(p);
    }
    if (f.ab) {
      const slot = ABILITY_SLOTS[f.ab - 1];
      if (slot) castAbility(this, p, slot, f);
    }
    const w = WEAPONS[p.heldWeapon()];
    // ADS
    p.ads = (f.btn & BTN.ADS) !== 0 && !!w.ads && !p.reloading && p.ptime >= p.equipEnd;
    // movement
    let speedMult = w.moveMult * this.effectSpeedMult(p);
    if (p.ads && w.ads) speedMult *= w.ads.moveMult;
    const frozen = p.planting || p.defusing;
    const clampR = this.phase === 'buy' && !this.practice ? SPAWN_RECTS[this.side(p)] : null;
    const wasGround = p.ms.onGround;
    const vyBefore = p.ms.vy;
    stepMove(this.world, p.ms, f, INPUT_DT, { speedMult, clamp: clampR, frozen });
    // sounds: footsteps, jump, land
    const sp = Math.hypot(p.ms.vx, p.ms.vz);
    if (wasGround && !p.ms.onGround && p.ms.vy > 3) this.emit({ e: 'sound', s: 'jump', id: p.id, x: p.ms.x, y: p.ms.y, z: p.ms.z });
    if (!wasGround && p.ms.onGround && vyBefore < -4) this.emit({ e: 'sound', s: 'land', id: p.id, x: p.ms.x, y: p.ms.y, z: p.ms.z });
    if (p.ms.onGround && sp > 4.2 && !(f.btn & BTN.WALK) && p.ms.crouch < 0.5 && p.ptime - p.lastFoot > 0.36) {
      p.lastFoot = p.ptime;
      this.emit({ e: 'sound', s: 'step', id: p.id, x: +p.ms.x.toFixed(1), y: +p.ms.y.toFixed(1), z: +p.ms.z.toFixed(1) });
    }
    // teleporters
    if (p.tpCd <= now) {
      for (const tp of TELEPORTERS) {
        if (p.ms.x > tp.minX - 0.35 && p.ms.x < tp.maxX + 0.35 && p.ms.z > tp.minZ && p.ms.z < tp.maxZ && p.ms.y < 1.5) {
          this.emit({ e: 'sound', s: 'teleport', x: p.ms.x, y: p.ms.y + 1, z: p.ms.z });
          p.ms.x = tp.exit.x; p.ms.y = tp.exit.y; p.ms.z = tp.exit.z;
          const spd = Math.hypot(p.ms.vx, p.ms.vz);
          p.yaw = tp.exit.yaw;
          p.ms.vx = -Math.sin(tp.exit.yaw) * spd * 0.5; p.ms.vz = -Math.cos(tp.exit.yaw) * spd * 0.5;
          p.tpCd = now + 1.0;
          this.emit({ e: 'teleport', id: p.id, tp: tp.id, yaw: tp.exit.yaw, x: tp.exit.x, y: tp.exit.y, z: tp.exit.z });
          this.emit({ e: 'sound', s: 'teleport', x: tp.exit.x, y: 1, z: tp.exit.z });
          break;
        }
      }
    }
    // reload
    if (p.reloading && p.ptime >= p.reloadEnd) {
      p.reloading = false;
      const am = p.ammo[p.cur];
      if (am) { const need = w.mag - am.mag; const take = Math.min(need, am.res); am.mag += take; am.res -= take; }
    }
    if (f.btn & BTN.RELOAD) this.startReload(p);
    // use: plant / defuse / pickup
    const use = (f.btn & BTN.USE) !== 0;
    this.handleObjective(p, use);
    this.tryPickups(p, use);
    if (!use) p.useLatch = false;
    // fire
    if (f.btn & BTN.FIRE) this.fire(p, f);
    else { p.fireLatch = false; if (w.spinUp) p.spin = Math.max(0, p.spin - INPUT_DT * 2); }
    recoverRecoil(w, p.gun, p.ptime, INPUT_DT);
  }

  handleObjective(p: SPlayer, use: boolean) {
    const t = this.side(p);
    const live = this.phase === 'live' || (this.practice && this.phase !== 'planted');
    if (t === Team.Attack && this.spike.carrier === p.id && live) {
      const site = SITES.find(s => p.ms.x >= s.minX && p.ms.x <= s.maxX && p.ms.z >= s.minZ && p.ms.z <= s.maxZ);
      if (use && site && p.ms.onGround) {
        if (!p.planting) { p.planting = true; p.plantP = 0; this.emit({ e: 'sound', s: 'plantStart', x: p.ms.x, y: p.ms.y + 0.5, z: p.ms.z }); }
        p.plantP += INPUT_DT;
        if (p.plantP >= PLANT_TIME) this.plantSpike(p, site.name);
      } else { p.planting = false; p.plantP = 0; }
    } else { p.planting = false; p.plantP = 0; }

    if (t === Team.Defend && this.spike.state === 'planted' && this.phase === 'planted') {
      const near = dist(p.ms, this.spike) < 1.9;
      if (use && near && p.ms.onGround) {
        if (!p.defusing) {
          p.defusing = true;
          p.defuseP = p.defuseHalf ? DEFUSE_HALF : 0;
          this.emit({ e: 'sound', s: 'defuseStart', x: this.spike.x, y: this.spike.y + 0.5, z: this.spike.z });
          this.emit({ e: 'announce', team: Team.Attack, text: 'SPIKE BEING DEFUSED', sound: 'alert' });
        }
        p.defuseP += INPUT_DT;
        if (p.defuseP >= DEFUSE_HALF && !p.defuseHalf) { p.defuseHalf = true; this.emit({ e: 'sound', s: 'defuseHalf', x: this.spike.x, y: this.spike.y, z: this.spike.z }); }
        if (p.defuseP >= DEFUSE_TIME) this.defuseSpike(p);
      } else {
        if (p.defusing) { p.defusing = false; p.defuseP = p.defuseHalf ? DEFUSE_HALF : 0; }
      }
    } else p.defusing = false;
  }

  plantSpike(p: SPlayer, site: string) {
    p.planting = false; p.plantP = 0;
    p.stats.plants++; p.stats.score += 50;
    p.ult = Math.min(this.ultMax(p), p.ult + 1);
    const y = Math.max(0, this.world.floorAt(p.ms.x, p.ms.z, p.ms.y + 0.5));
    Object.assign(this.spike, { state: 'planted', carrier: -1, x: p.ms.x, y, z: p.ms.z, site, plantedAt: this.time, detonateAt: this.time + SPIKE_TIME, planted: true });
    for (const q of this.players) q.defuseHalf = false;
    this.phase = 'planted';
    this.phaseEnd = this.time + SPIKE_TIME;
    this.emit({ e: 'plant', id: p.id, site, x: p.ms.x, y, z: p.ms.z });
    this.emit({ e: 'announce', text: `SPIKE PLANTED — ${site}`, sound: 'planted' });
  }

  defuseSpike(p: SPlayer) {
    p.defusing = false;
    p.stats.defuses++; p.stats.score += 50;
    p.ult = Math.min(this.ultMax(p), p.ult + 1);
    if (!this.practice) p.credits = Math.min(MAX_CREDITS, p.credits + DEFUSE_REWARD);
    this.spike.state = 'defused';
    this.emit({ e: 'defuse', id: p.id });
    this.emit({ e: 'announce', text: 'SPIKE DEFUSED', sound: 'defused' });
    if (this.practice) { this.phase = 'live'; this.later(3, () => this.practiceResetSpike()); }
    else this.endRound(Team.Defend, 'defuse');
  }

  practiceResetSpike() {
    const humans = this.players.filter(p => !p.isBot && this.side(p) === Team.Attack && p.alive);
    if (humans.length) { this.spike = { ...this.spike, state: 'carried', carrier: humans[0].id, planted: false }; }
    else this.spike.state = 'none';
  }

  // ------------------------------------------------------------------ main tick
  tick(dt: number) {
    this.time += dt;
    this.tickNum++;
    const now = this.time;
    // timers
    if (this.timers.length) {
      const due = this.timers.filter(t => t.at <= now);
      this.timers = this.timers.filter(t => t.at > now);
      for (const t of due) t.fn();
    }
    // humans: process queued inputs (bounded per tick to resist speed hacks)
    const framesPerTick = Math.round(dt / INPUT_DT);
    for (const p of this.players) {
      if (p.isBot) continue;
      let budget = framesPerTick + 2;
      if (p.inputQ.length > 20) p.inputQ.splice(0, p.inputQ.length - 6);
      while (budget-- > 0 && p.inputQ.length) this.simFrame(p, p.inputQ.shift()!);
      if (!p.connected && p.alive) {
        // idle when disconnected: keep physics settling
        this.simFrame(p, { ...p.lastFrame, seq: p.lastSeq, mx: 0, mz: 0, btn: 0, ab: 0, slot: 0, drop: false });
      }
    }
    // shared visibility (used by bots and snapshots)
    this.computeSpotting();
    // bots
    this.brains[Team.Attack].update(dt);
    this.brains[Team.Defend].update(dt);
    for (const [id, b] of this.bots) {
      const p = this.byId(id);
      if (!p) continue;
      const frames = b.think(dt, framesPerTick);
      for (const f of frames) this.simFrame(p, f);
    }
    // entities & status
    updateEntities(this, dt);
    for (const p of this.players) {
      if (p.tempShield > 0 && p.tempShieldEnd < now) p.tempShield = 0;
      if (p.healEnd > now && p.alive) p.hp = Math.min(MAX_HP, p.hp + p.healRate * dt);
    }
    // round state machine
    this.updateRound();
    // history for lag compensation
    const tms = now * 1000;
    for (const p of this.players) {
      p.hist.push({ t: tms, x: p.ms.x, y: p.ms.y, z: p.ms.z, h: playerHeight(p.ms.crouch), a: p.alive });
      if (p.hist.length > 40) p.hist.shift();
    }
  }

  updateRound() {
    const now = this.time;
    if (this.phase === 'buy' && now >= this.phaseEnd) {
      this.phase = 'live';
      this.phaseEnd = now + this.rules.roundTime;
      this.emit({ e: 'round', phase: 'live', num: this.round });
      this.emit({ e: 'announce', text: 'ROUND START', sound: 'roundStart' });
      for (const p of this.players) p.boughtItems = [];
    }
    if (this.practice) {
      if (this.phase === 'planted' && now >= this.phaseEnd) this.detonate();
      return;
    }
    if (this.phase === 'live') {
      const atk = this.alivePlayers(Team.Attack).length, def = this.alivePlayers(Team.Defend).length;
      const anyAtk = this.players.some(p => this.side(p) === Team.Attack);
      const anyDef = this.players.some(p => this.side(p) === Team.Defend);
      if (anyAtk && atk === 0) this.endRound(Team.Defend, 'elim');
      else if (anyDef && def === 0) this.endRound(Team.Attack, 'elim');
      else if (now >= this.phaseEnd) this.endRound(Team.Defend, 'time');
    } else if (this.phase === 'planted') {
      const def = this.alivePlayers(Team.Defend).length;
      if (def === 0 && this.players.some(p => this.side(p) === Team.Defend)) this.endRound(Team.Attack, 'elim');
      else if (now >= this.phaseEnd) this.detonate();
    } else if (this.phase === 'end' && now >= this.phaseEnd) {
      if (!this.ended) this.startRound();
    }
  }

  detonate() {
    this.spike.state = 'detonated';
    this.emit({ e: 'detonate', x: this.spike.x, y: this.spike.y, z: this.spike.z });
    for (const p of this.players) if (p.alive && dist(p.ms, this.spike) < 13) this.killPlayer(p, null, 'spike', false, false);
    if (this.practice) { this.phase = 'live'; this.later(3, () => this.practiceResetSpike()); return; }
    this.endRound(Team.Attack, 'detonate');
  }

  // ------------------------------------------------------------------ visibility
  /** Which enemies each team currently sees (LOS from any alive teammate, or ability reveals). */
  spottedBy: Record<Team, Set<number>> = { [Team.Attack]: new Set(), [Team.Defend]: new Set() } as Record<Team, Set<number>>;
  computeSpotting() {
    for (const t of [Team.Attack, Team.Defend]) {
      const set = new Set<number>();
      const mine = this.alivePlayers(t);
      for (const e of this.alivePlayers(otherTeam(t))) {
        if (e.revealUntil > this.time) { set.add(e.id); continue; }
        const ee = this.eye(e);
        for (const m of mine) {
          if (m.blindEnd > this.time + 0.3) continue;
          const me = this.eye(m);
          const dx = ee.x - me.x, dz = ee.z - me.z;
          const d = Math.hypot(dx, dz);
          if (d > 90) continue;
          const fwd = dirFromAngles(m.yaw, 0);
          if (d > 3 && (fwd.x * dx + fwd.z * dz) / d < Math.cos((70 * Math.PI) / 180)) continue;
          if (this.canSee(me, ee) || this.canSee(me, { x: e.ms.x, y: e.ms.y + 0.9, z: e.ms.z })) { set.add(e.id); break; }
        }
      }
      this.spottedBy[t] = set;
    }
  }

  // ------------------------------------------------------------------ snapshots
  buildSnapshot(viewer: SPlayer, st: number, ents: EntSnap[], round: RoundSnap): any {
    const vt = this.side(viewer);
    const spotted = this.spottedBy[vt];
    const players: PlayerSnap[] = this.players.map(p => {
      const same = this.side(p) === vt;
      let f = 0;
      if (p.planting) f |= PF.PLANTING;
      if (p.defusing) f |= PF.DEFUSING;
      if (this.spike.carrier === p.id && (same || spotted.has(p.id))) f |= PF.SPIKE;
      if (p.reloading) f |= PF.RELOADING;
      if (p.ads) f |= PF.ADS;
      if (p.btn & BTN.WALK) f |= PF.WALK;
      if (p.ms.onGround) f |= PF.ONGROUND;
      if (p.detainEnd > this.time) f |= PF.DETAINED;
      if (p.overdriveEnd > this.time) f |= PF.OVERDRIVE;
      if (p.isBot) f |= PF.BOT;
      return {
        id: p.id, x: +p.ms.x.toFixed(3), y: +p.ms.y.toFixed(3), z: +p.ms.z.toFixed(3), yaw: +p.yaw.toFixed(3), pitch: +p.pitch.toFixed(3),
        c: +p.ms.crouch.toFixed(2), hp: Math.ceil(p.hp), sh: Math.ceil(p.shield + p.tempShield), a: p.alive, w: p.heldWeapon(), tm: this.side(p), ag: p.agent,
        f, vis: same || spotted.has(p.id), k: p.kills, d: p.deaths, as: p.assists, cr: same ? p.credits : -1, pw: p.primary || p.secondary, ping: p.ping,
        ult: same ? p.ult : -1,
      };
    });
    let you: SelfSnap | null = null;
    if (viewer.conn) {
      const ag = AGENT_MAP[viewer.agent];
      you = {
        seq: viewer.lastSeq, x: viewer.ms.x, y: viewer.ms.y, z: viewer.ms.z, vx: viewer.ms.vx, vy: viewer.ms.vy, vz: viewer.ms.vz, og: viewer.ms.onGround,
        c: viewer.ms.crouch, jh: viewer.ms.jumpHeld,
        credits: viewer.credits, slots: { primary: viewer.primary, secondary: viewer.secondary },
        ammo: Object.fromEntries(Object.entries(viewer.ammo).map(([k, v]) => [k, { mag: v.mag, res: v.res }])),
        cur: viewer.cur === 'ult' ? 'melee' : viewer.cur, reloadEnd: viewer.reloading ? viewer.reloadEnd - viewer.ptime : 0, equipEnd: Math.max(0, viewer.equipEnd - viewer.ptime),
        charges: { ...viewer.charges }, bought: { ...viewer.boughtRound }, cd: Object.fromEntries(ABILITY_SLOTS.map(s => [s, Math.max(0, viewer.cd[s] - this.time)])) as any,
        ult: viewer.ult, ultMax: ag.abilities.X.ultPoints ?? 7, shieldType: viewer.shieldType,
        slow: Math.max(0, viewer.slowEnd - this.time), blind: Math.max(0, viewer.blindEnd - this.time), blindMax: viewer.blindMax,
        concuss: Math.max(0, viewer.concussEnd - this.time), detain: Math.max(0, viewer.detainEnd - this.time), stim: Math.max(0, viewer.stimEnd - this.time),
        overdrive: Math.max(0, viewer.overdriveEnd - this.time), speedMult: this.effectSpeedMult(viewer), boughtItems: viewer.boughtItems, canBuy: this.isBuyPhase() && (this.practice || this.inRect(viewer, SPAWN_RECTS[vt])),
        darts: viewer.darts, recoilP: viewer.gun.recoilP, recoilY: viewer.gun.recoilY, shots: viewer.gun.shots,
      };
      (you as any).jb = viewer.ms.jumpBuf ?? 0; (you as any).cy = viewer.ms.coyote ?? 0; (you as any).lt = viewer.ms.landT ?? 0;
      (you as any).dashT = viewer.ms.dashT; (you as any).dashX = viewer.ms.dashX; (you as any).dashZ = viewer.ms.dashZ;
      (you as any).heldUlt = viewer.cur === 'ult';
    }
    // hide enemy-only entity info (traps of enemies are hidden unless close)
    const visEnts = ents.filter(e => {
      if ((e.k === 'trap' || e.k === 'alarm') && e.tm !== vt) {
        return dist(viewer.ms, e) < 9;
      }
      return true;
    });
    return { t: 'snap', st, you, players, ents: visEnts, round };
  }

  roundSnap(): RoundSnap {
    const s = this.spike;
    let carrier = s.carrier;
    const c = carrier >= 0 ? this.byId(carrier) : null;
    const planter = this.players.find(p => p.planting);
    const defuser = this.players.find(p => p.defusing);
    return {
      phase: this.phase, t: Math.max(0, this.phaseEnd - this.time), num: this.round, score: this.sideScore(), teamScore: [this.score[0], this.score[1]], half: this.swapped ? 2 : 1,
      spike: {
        state: s.state, x: c ? c.ms.x : s.x, y: c ? c.ms.y : s.y, z: c ? c.ms.z : s.z, carrier, site: s.site,
        plantT: s.state === 'planted' ? Math.max(0, s.detonateAt - this.time) : 0,
        defuseP: defuser ? defuser.defuseP / DEFUSE_TIME : 0, plantP: planter ? planter.plantP / PLANT_TIME : 0,
      },
    };
  }

  entSnaps(): EntSnap[] {
    const out: EntSnap[] = [];
    for (const e of this.ents) {
      out.push({ id: e.id, k: e.k, x: +e.x.toFixed(2), y: +e.y.toFixed(2), z: +e.z.toFixed(2), r: e.r, e: e.end < 1e8 ? e.end : undefined, s: e.start, tm: e.team, o: e.owner, w: e.w, hp: e.hp !== undefined ? Math.round(e.hp) : undefined, yaw: e.yaw, sx: e.sx, sy: e.sy, sz: e.sz });
    }
    if (this.spike.state === 'dropped' || this.spike.state === 'planted' || this.spike.state === 'defused') {
      out.push({ id: -1, k: 'spike', x: this.spike.x, y: this.spike.y, z: this.spike.z, w: this.spike.state });
    }
    return out;
  }

  callout(p: SPlayer) { return calloutAt(p.ms.x, p.ms.z); }
}
