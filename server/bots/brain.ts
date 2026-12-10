// Team-level tactics for bots: site selection, executes, holds, rotations, retakes, saves.
import { Team, RUN_SPEED } from '../../shared/constants';
import { ATK_STAGING, DEF_HOLDS, EXEC_SMOKES, RETAKE_STAGING, SITES, SITE_ENTRIES, SPAWN_RECTS, type HoldSpot } from '../../shared/map';
import { distXZ } from '../../shared/math';
import type { Game } from '../game';
import type { SPlayer } from '../player';
import type { BotController, BotGoal } from './bot';

type SiteName = 'A' | 'B';

interface Assignment { stage?: HoldSpot; hold?: HoldSpot; lurk?: boolean; postSpot?: { x: number; z: number; lookX: number; lookZ: number }; plantSpot?: { x: number; z: number } }

export class TeamBrain {
  site: SiteName = 'A';
  style: 'exec' | 'rush' | 'split' | 'fake' = 'exec';
  execAt = 0;
  executing = false;
  assign = new Map<number, Assignment>();
  threat: SiteName | null = null;
  threatAt = 0;
  smoked = new Set<string>();
  retakeGo = false;
  retakeGatherUntil = 0;
  saving = false;
  nextUpdate = 0;
  lastSiteResult: Record<SiteName, number> = { A: 0, B: 0 };
  fakeSwitched = false;
  private calledOut = new Set<number>();
  private lastCallout = 0;

  constructor(private g: Game, public team: Team) {}

  private botsOnTeam() { return this.g.players.filter(p => this.g.side(p) === this.team); }

  onRoundStart() {
    const g = this.g;
    this.assign.clear();
    this.smoked.clear();
    this.calledOut.clear();
    this.executing = false; this.threat = null; this.retakeGo = false; this.saving = false; this.fakeSwitched = false;
    const r = Math.random();
    this.site = r < 0.5 ? 'A' : 'B';
    // adapt: prefer the site that worked last time
    if (this.lastSiteResult.A > this.lastSiteResult.B + 1) this.site = Math.random() < 0.7 ? 'A' : 'B';
    if (this.lastSiteResult.B > this.lastSiteResult.A + 1) this.site = Math.random() < 0.7 ? 'B' : 'A';
    const r2 = Math.random();
    this.style = r2 < 0.15 ? 'rush' : r2 < 0.4 ? 'split' : r2 < 0.5 ? 'fake' : 'exec';
    const live = g.time + (g.phaseEnd - g.time);
    this.execAt = live + (this.style === 'rush' ? 3 : 18 + Math.random() * 25);
    const members = this.botsOnTeam();
    if (this.team === Team.Attack) {
      const stages = ATK_STAGING[this.site];
      members.forEach((p, i) => {
        let stage = stages[i % 2 === 0 ? 0 : 1];
        if (this.style === 'exec' && i === 4) stage = stages[2];
        const a: Assignment = { stage };
        if (this.style === 'split' && i === members.length - 1 && members.length >= 4) { a.lurk = true; a.stage = ATK_STAGING[this.site === 'A' ? 'B' : 'A'][0]; }
        if (this.style === 'fake') a.stage = ATK_STAGING[this.site === 'A' ? 'B' : 'A'][i % 2];
        this.assign.set(p.id, a);
      });
    } else {
      const bHolds = DEF_HOLDS.filter(h => h.site === 'B');
      const aHolds = DEF_HOLDS.filter(h => h.site === 'A');
      shuffle(bHolds); shuffle(aHolds);
      const plan: HoldSpot[] = [bHolds[0], aHolds[0], bHolds[1], aHolds[1], Math.random() < 0.5 ? bHolds[2] : aHolds[2]];
      members.forEach((p, i) => this.assign.set(p.id, { hold: plan[i % plan.length] }));
    }
  }

  /** Called every tick. */
  update(_dt: number) {
    const g = this.g;
    if (g.time < this.nextUpdate) return;
    this.nextUpdate = g.time + 0.4;
    if (g.phase === 'buy') return;
    const me = this.team;
    const spotted = [...g.spottedBy[me]].map(id => g.byId(id)!).filter(Boolean);
    this.radio(spotted);
    if (me === Team.Attack) {
      const alive = g.alivePlayers(me);
      if (!this.executing) {
        const atStage = alive.filter(p => { const a = this.assign.get(p.id); return a?.stage && distXZ(p.ms, a.stage) < 6; }).length;
        if (g.time >= this.execAt || (atStage >= Math.max(1, alive.length - 1) && g.time > this.execAt - 12) || (g.phase === 'live' && g.phaseEnd - g.time < 45)) {
          this.executing = true;
          if (this.style === 'fake' && !this.fakeSwitched) { this.fakeSwitched = true; }
          for (const p of alive) {
            const a = this.assign.get(p.id) ?? {};
            if (!a.lurk) a.stage = undefined;
            const s = SITES.find(s => s.name === this.site)!;
            a.plantSpot = { x: s.center.x + (Math.random() - 0.5) * 5, z: s.center.z + (Math.random() - 0.5) * 4 };
            this.assign.set(p.id, a);
          }
        }
        // heavy defence seen at target before exec: switch site
        const nearTarget = spotted.filter(e => this.nearSite(e, this.site, 22)).length;
        if (nearTarget >= 3 && g.phaseEnd - g.time > 40) {
          this.site = this.site === 'A' ? 'B' : 'A';
          for (const p of alive) { const a = this.assign.get(p.id); if (a && !a.lurk) a.stage = ATK_STAGING[this.site][Math.floor(Math.random() * 2)]; }
          this.execAt = g.time + 10;
        }
      }
      if (g.spike.state === 'planted') {
        const site = g.spike.site as SiteName;
        const holds = DEF_HOLDS.filter(h => h.site === site);
        const ret = RETAKE_STAGING[site];
        alive.forEach((p, i) => {
          const a = this.assign.get(p.id) ?? {};
          if (!a.postSpot) {
            const h = holds[i % holds.length];
            const look = ret[i % ret.length];
            a.postSpot = { x: h.x, z: h.z, lookX: look.x, lookZ: look.z };
          }
          this.assign.set(p.id, a);
        });
      }
    } else {
      // defence: detect threats
      for (const s of ['A', 'B'] as SiteName[]) {
        const n = spotted.filter(e => this.nearSite(e, s, 26)).length;
        const carrier = g.spike.carrier >= 0 ? g.byId(g.spike.carrier) : null;
        const carrierHere = carrier && g.spottedBy[me].has(carrier.id) && this.nearSite(carrier, s, 26);
        if (n >= 2 || carrierHere) { if (this.threat !== s) { this.threat = s; this.threatAt = g.time; } }
      }
      if (g.spike.state === 'planted') {
        if (!this.retakeGatherUntil) this.retakeGatherUntil = g.time + 9;
        const site = g.spike.site as SiteName;
        const alive = g.alivePlayers(me);
        const ret = RETAKE_STAGING[site];
        const gathered = alive.filter(p => ret.some(r => distXZ(p.ms, r) < 7)).length;
        if (gathered >= Math.min(3, alive.length) || g.time > this.retakeGatherUntil || g.phaseEnd - g.time < 22) this.retakeGo = true;
        // save if impossible
        const closest = Math.min(...alive.map(p => distXZ(p.ms, g.spike)));
        const tNeed = closest / RUN_SPEED + 7.2;
        const atkAlive = g.alivePlayers(Team.Attack).length;
        this.saving = g.phaseEnd - g.time < tNeed && atkAlive > 0;
      } else this.retakeGatherUntil = 0;
    }
  }

  /** Bots call out newly spotted enemies to their team (chat line + map ping) so humans get the info too. */
  private radio(spotted: SPlayer[]) {
    const g = this.g;
    const fresh = spotted.filter(e => e.alive && !this.calledOut.has(e.id));
    if (!fresh.length || g.time - this.lastCallout < 3.5) return;
    const caller = g.alivePlayers(this.team).filter(p => p.isBot).find(p => fresh.some(e => g.world.lineOfSight(g.eye(p), g.eye(e))));
    if (!caller) return;
    for (const e of fresh) this.calledOut.add(e.id);
    this.lastCallout = g.time;
    const e = fresh[0];
    const where = g.callout(e) || 'nearby';
    const n = fresh.length;
    const text = n > 1 ? `${n} enemies at ${where}!` : `Enemy at ${where}${e.hp < 50 ? ' — he\'s weak!' : ''}`;
    g.emit({ e: 'chat', id: caller.id, name: caller.name, text, team: this.team, radio: true });
    g.emit({ e: 'ping', id: caller.id, name: caller.name, x: e.ms.x, y: e.ms.y + 1, z: e.ms.z, kind: 'enemy', where, team: this.team, radio: true });
  }

  private nearSite(p: SPlayer, s: SiteName, r: number) {
    const site = SITES.find(x => x.name === s)!;
    if (distXZ(p.ms, site.center) < r) return true;
    return SITE_ENTRIES[s].some(e => distXZ(p.ms, e) < r * 0.5);
  }

  goalFor(p: SPlayer, bot: BotController): BotGoal | null {
    const g = this.g;
    if (g.phase === 'buy') {
      // wait near spawn exit facing the plan
      const sr = SPAWN_RECTS[this.team];
      const a = this.assign.get(p.id);
      const tgt = a?.stage ?? a?.hold;
      if (!tgt) return null;
      const x = Math.max(sr.minX + 1, Math.min(sr.maxX - 1, tgt.x));
      const z = Math.max(sr.minZ + 1, Math.min(sr.maxZ - 1, tgt.z));
      return { x, z, lookX: tgt.x, lookZ: tgt.z, mode: 'move' };
    }
    const a = this.assign.get(p.id) ?? {};
    const sp = g.spike;
    if (this.team === Team.Attack) {
      // spike dropped: closest alive attacker picks it up
      if (sp.state === 'dropped') {
        const alive = g.alivePlayers(Team.Attack);
        let best = alive[0]; let bd = 1e9;
        for (const q of alive) { const d = distXZ(q.ms, sp); if (d < bd) { bd = d; best = q; } }
        if (best === p) return { x: sp.x, z: sp.z, mode: 'pickup' };
      }
      if (sp.state === 'planted' && a.postSpot) {
        return { x: a.postSpot.x, z: a.postSpot.z, lookX: a.postSpot.lookX, lookZ: a.postSpot.lookZ, mode: 'hold' };
      }
      if (!this.executing && a.stage) {
        return { x: a.stage.x, z: a.stage.z, lookX: a.stage.lookX, lookZ: a.stage.lookZ, mode: 'hold', tag: 'stage', smokeTargets: undefined };
      }
      if (a.lurk && a.stage) {
        // lurker pushes late
        if (g.phaseEnd - g.time > 25) return { x: a.stage.x, z: a.stage.z, lookX: a.stage.lookX, lookZ: a.stage.lookZ, mode: 'hold', walk: true };
      }
      const site = SITES.find(s => s.name === this.site)!;
      if (sp.carrier === p.id && a.plantSpot) {
        // wait for entry of teammates unless rushing / time is short
        return { x: a.plantSpot.x, z: a.plantSpot.z, mode: 'plant', smokeTargets: EXEC_SMOKES[this.site] };
      }
      const carrier = sp.carrier >= 0 ? g.byId(sp.carrier) : null;
      const target = a.plantSpot ?? site.center;
      // escort a human carrier if they are elsewhere
      if (carrier && !carrier.isBot && distXZ(carrier.ms, site.center) > 30 && !this.executing) {
        return { x: carrier.ms.x + 2, z: carrier.ms.z + 2, mode: 'move' };
      }
      return { x: target.x, z: target.z, lookX: site.center.x, lookZ: site.center.z - 10, mode: 'move', tag: 'exec', smokeTargets: EXEC_SMOKES[this.site] };
    }
    // ----- defence
    if (sp.state === 'planted') {
      if (this.saving) return { x: (SPAWN_RECTS[Team.Defend].minX + SPAWN_RECTS[Team.Defend].maxX) / 2, z: SPAWN_RECTS[Team.Defend].minZ + 3, mode: 'save' };
      const site = sp.site as SiteName;
      if (!this.retakeGo) {
        const ret = RETAKE_STAGING[site];
        let best = ret[0]; let bd = 1e9;
        for (const r of ret) { const d = distXZ(p.ms, r); if (d < bd) { bd = d; best = r; } }
        return { x: best.x, z: best.z, lookX: sp.x, lookZ: sp.z, mode: 'hold' };
      }
      // closest defender defuses, others clear around
      const alive = g.alivePlayers(Team.Defend);
      let best = alive[0]; let bd = 1e9;
      for (const q of alive) { const d = distXZ(q.ms, sp); if (d < bd) { bd = d; best = q; } }
      const enemiesKnown = [...bot.lastSeen.values()].some(ls => g.time - ls.t < 2 && distXZ(ls, sp) < 15);
      const timeCritical = g.phaseEnd - g.time < 10;
      if (best === p && (!enemiesKnown || timeCritical || bot.visible.length === 0)) return { x: sp.x, z: sp.z, mode: 'defuse' };
      const off = p.num % 3 - 1;
      return { x: sp.x + off * 3, z: sp.z + 3, lookX: sp.x, lookZ: sp.z, mode: 'move' };
    }
    let hold = a.hold;
    // outnumbered at a hit site: fall back towards the retake staging and wait for rotations
    if (this.threat && hold && hold.site === this.threat) {
      const known = [...g.spottedBy[this.team]].map(id => g.byId(id)!).filter(e => e && e.alive && this.nearSite(e, this.threat!, 20)).length;
      const friends = g.alivePlayers(Team.Defend).filter(q => this.nearSite(q, this.threat!, 20)).length;
      if (known >= 3 && friends <= 1 && g.time - this.threatAt < 12) {
        const ret = RETAKE_STAGING[this.threat];
        let best = ret[0]; let bd = 1e9;
        for (const r of ret) { const d = distXZ(p.ms, r); if (d < bd) { bd = d; best = r; } }
        const site = SITES.find(s => s.name === this.threat)!;
        return { x: best.x, z: best.z, lookX: site.center.x, lookZ: site.center.z, mode: 'hold' };
      }
    }
    if (this.threat && hold && hold.site !== this.threat && g.time - this.threatAt < 25) {
      // rotate everyone except one anchor per site
      const anchors = g.alivePlayers(Team.Defend).filter(q => this.assign.get(q.id)?.hold?.site === hold!.site);
      if (anchors.length > 1 && anchors[0] !== p) {
        const tgt = DEF_HOLDS.filter(h => h.site === this.threat);
        hold = tgt[p.num % tgt.length];
      }
    }
    if (!hold) return null;
    return { x: hold.x, z: hold.z, lookX: hold.lookX, lookZ: hold.lookZ, mode: 'hold', walk: false };
  }

  onRoundEnd(winner: Team) {
    if (this.team === Team.Attack) this.lastSiteResult[this.site] += winner === Team.Attack ? 1 : -1;
  }
}

function shuffle<T>(a: T[]) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } }
