// Bot controller: perception, aiming, shooting, movement, utility usage, buying.
import { Team, type BotDifficulty } from '../../shared/constants';
import { BTN, type InputFrame } from '../../shared/movement';
import { WEAPONS } from '../../shared/weapons';
import { AGENT_MAP, ABILITY_SLOTS, type AbilitySlot, type AbilityDef } from '../../shared/agents';
import { anglesFromDir, dirFromAngles, dist, distXZ, wrapAngle, type Vec3 } from '../../shared/math';
import { SPAWN_RECTS } from '../../shared/map';
import type { Game } from '../game';
import type { SPlayer } from '../player';
import type { NavPoint } from './nav';

export interface BotGoal {
  x: number; z: number;
  lookX?: number; lookZ?: number;
  mode: 'move' | 'hold' | 'plant' | 'defuse' | 'pickup' | 'save';
  tag?: string;
  smokeTargets?: { x: number; z: number }[];
  walk?: boolean;
}

interface Skill { reaction: number; turn: number; err: number; decay: number; jitter: number; head: number; burst: number; stop: boolean; strafe: boolean; util: number; crouch: number }
export const SKILLS: Record<BotDifficulty, Skill> = {
  easy:   { reaction: 0.7,  turn: 3.5, err: 0.13,  decay: 1.4, jitter: 0.032, head: 0.12, burst: 0.3, stop: false, strafe: false, util: 0.3, crouch: 0 },
  normal: { reaction: 0.42, turn: 6.5, err: 0.085, decay: 2.6, jitter: 0.016, head: 0.35, burst: 0.6, stop: true,  strafe: false, util: 0.6, crouch: 0.15 },
  hard:   { reaction: 0.28, turn: 10,  err: 0.055, decay: 4.0, jitter: 0.009, head: 0.6,  burst: 0.85, stop: true, strafe: true,  util: 0.85, crouch: 0.25 },
  expert: { reaction: 0.19, turn: 15,  err: 0.035, decay: 6.0, jitter: 0.005, head: 0.8,  burst: 1.0, stop: true,  strafe: true,  util: 1.0, crouch: 0.3 },
};

const BOT_EYE = 1.62;

export class BotController {
  goal: BotGoal | null = null;
  path: NavPoint[] = [];
  pathIdx = 0;
  pathGoalKey = '';
  repathAt = 0;
  target: number | null = null;
  reactAt = 0;
  engageStart = 0;
  lastSeen = new Map<number, { x: number; y: number; z: number; t: number }>();
  suspect: { x: number; z: number; t: number } | null = null;
  aimYaw = 0; aimPitch = 0;
  errYaw = 0; errPitch = 0;
  burstShots = 0; pauseUntil = 0;
  strafe = 1; strafeUntil = 0;
  crouchSpray = false;
  lastPos = { x: 0, z: 0 }; stuckT = 0; stuckCount = 0; unstickUntil = 0; unstickDir = 1;
  jumpPulse = 0;
  seq = 0;
  boughtThisRound = false; buyAt = 0;
  nextPerceive = 0;
  visible: { p: SPlayer; d: number }[] = [];
  pendingAb: { slot: AbilitySlot; yaw: number; pitch: number; at: number } | null = null;
  utilCd = 0;
  placedTrap = false;
  usedSmokes = new Set<string>();
  retreatUntil = 0; retreatTo: NavPoint | null = null;
  lastDamagedBy: { id: number; t: number } | null = null;
  skill: Skill;
  holdSince = 0;
  peekDir = 0;

  constructor(private g: Game, private p: SPlayer) {
    this.skill = SKILLS[p.difficulty];
    this.aimYaw = p.yaw;
  }

  setDifficulty(d: BotDifficulty) { this.p.difficulty = d; this.skill = SKILLS[d]; }

  onRoundStart() {
    this.goal = null; this.path = []; this.pathIdx = 0; this.pathGoalKey = '';
    this.target = null; this.lastSeen.clear(); this.suspect = null;
    this.boughtThisRound = false; this.buyAt = this.g.time + 0.6 + Math.random() * 2.5;
    this.aimYaw = this.p.yaw; this.aimPitch = 0;
    this.placedTrap = false; this.usedSmokes.clear(); this.utilCd = 0; this.retreatUntil = 0;
    this.pendingAb = null;
    this.skill = SKILLS[this.p.difficulty];
  }

  onDamaged(by: SPlayer | null) {
    if (!by) return;
    this.lastDamagedBy = { id: by.id, t: this.g.time };
    // turn toward attacker even if not visible
    this.lastSeen.set(by.id, { x: by.ms.x, y: by.ms.y, z: by.ms.z, t: this.g.time });
    this.suspect = { x: by.ms.x, z: by.ms.z, t: this.g.time };
  }

  onKill(v: SPlayer, _k: SPlayer | null) {
    this.lastSeen.delete(v.id);
    if (this.target === v.id) { this.target = null; this.burstShots = 0; }
  }

  // ---------------------------------------------------------------- main
  think(dt: number, frames: number): InputFrame[] {
    const g = this.g, p = this.p;
    if (!p.alive) return [];
    const now = g.time;
    if (!this.boughtThisRound && g.isBuyPhase() && now >= this.buyAt) { this.doBuy(); this.boughtThisRound = true; }

    if (now >= this.nextPerceive) { this.perceive(); this.nextPerceive = now + 0.1; }
    const brain = g.brains[g.side(p)];
    this.goal = brain.goalFor(p, this);

    let mx = 0, mz = 0, btn = 0, slot = 0, ab = 0;
    let wantYaw = this.aimYaw, wantPitch = this.aimPitch;
    const eye = g.eye(p);
    const held = WEAPONS[p.heldWeapon()];
    const blind = p.blindEnd > now + 0.15;

    // weapon management
    if (p.cur === 'melee' || (p.cur === 'secondary' && p.primary)) {
      if (p.primary && (p.ammo.primary?.mag ?? 0) + (p.ammo.primary?.res ?? 0) > 0) slot = 1;
      else if (p.cur === 'melee' && p.secondary) slot = 2;
    }
    if (p.cur === 'primary' && p.ammo.primary && p.ammo.primary.mag === 0 && p.ammo.primary.res === 0 && p.secondary) slot = 2;

    let tgt = this.target !== null ? g.byId(this.target) : null;
    if (tgt && !tgt.alive) { tgt = null; this.target = null; }
    const tgtVisible = !!tgt && this.visible.some(v => v.p === tgt);
    let moveTarget: Vec3 | null = null;
    let fighting = false;

    if (tgt && tgtVisible && !blind && now >= this.reactAt && g.phase !== 'buy') {
      fighting = true;
      const d = dist(p.ms, tgt.ms);
      // aim point
      const head = this.engageHead;
      const th = tgt.ms.crouch > 0.5 ? 1.25 : 1.8;
      const aimY = tgt.ms.y + (head ? th - 0.22 : th * 0.62);
      // lead slightly by target velocity
      const lead = d / 400;
      const ap = { x: tgt.ms.x + tgt.ms.vx * lead, y: aimY, z: tgt.ms.z + tgt.ms.vz * lead };
      const dir = { x: ap.x - eye.x, y: ap.y - eye.y, z: ap.z - eye.z };
      const ang = anglesFromDir(dir);
      const t = now - this.engageStart;
      const errScale = Math.exp(-t * this.skill.decay);
      const conc = p.concussEnd > now ? 2.5 : 1;
      wantYaw = ang.yaw + (this.errYaw * errScale + (Math.random() - 0.5) * this.skill.jitter) * conc;
      wantPitch = ang.pitch + (this.errPitch * errScale + (Math.random() - 0.5) * this.skill.jitter) * conc;
      // compensate recoil (better bots pull down more)
      wantPitch -= p.gun.recoilP * (0.3 + this.skill.burst * 0.6);
      wantYaw -= p.gun.recoilY * this.skill.burst * 0.6;
      // fire decision
      const angErr = Math.hypot(wrapAngle(this.aimYaw - wantYaw), this.aimPitch - wantPitch);
      const tol = Math.max(0.012, Math.atan2(head ? 0.22 : 0.4, d)) * 1.6 + 0.01;
      const am = p.cur === 'ult' ? { mag: p.darts, res: 0 } : p.ammo[p.cur];
      const burstMax = this.burstLen(held.id, d);
      if (now >= this.pauseUntil && angErr < tol && (held.category === 'Melee' ? d < 2.3 : true)) {
        if (am && am.mag > 0 || held.category === 'Melee') {
          btn |= BTN.FIRE;
          if (!held.auto) { if (this.burstShots % 2 === 1) btn &= ~BTN.FIRE; }
          this.burstShots++;
          if (held.auto && this.burstShots >= burstMax) { this.burstShots = 0; this.pauseUntil = now + 0.18 + (1 - this.skill.burst) * 0.15 + d / 200; }
        } else if (am && am.res > 0) btn |= BTN.RELOAD;
      }
      // ADS for snipers/at range
      if (held.ads && (held.ads.scope || (d > 25 && this.skill.burst > 0.5))) btn |= BTN.ADS;
      if (held.category === 'Melee' && p.primary === '' && p.secondary) slot = 2;
      // movement while fighting
      const lowHp = p.hp + p.shield < 35;
      if (lowHp && this.skill.util > 0.5 && d > 8 && now > this.retreatUntil) this.beginRetreat(tgt);
      if (now < this.retreatUntil && this.retreatTo) moveTarget = this.retreatTo;
      else if (this.skill.stop && held.category !== 'Melee' && held.category !== 'Shotgun' && held.category !== 'SMG') {
        // counter-strafe: stand still while shooting, strafe between bursts
        if (this.skill.strafe && (btn & BTN.FIRE) === 0) {
          if (now > this.strafeUntil) { this.strafe = -this.strafe; this.strafeUntil = now + 0.25 + Math.random() * 0.35; }
          mx = this.strafe;
        }
        if (this.crouchSpray && this.burstShots > 2) btn |= BTN.CROUCH;
      } else {
        moveTarget = tgt.ms; // close the distance with SMG/shotgun/knife
        if (d < 4) moveTarget = null;
      }
      this.lastSeen.set(tgt.id, { x: tgt.ms.x, y: tgt.ms.y, z: tgt.ms.z, t: now });
      this.considerCombatUtility(tgt, d);
    } else {
      // not fighting: path toward goal
      this.burstShots = 0;
      const goal = this.goal;
      let lookAt: { x: number; y: number; z: number } | null = null;
      if (tgt && !tgtVisible) {
        const ls = this.lastSeen.get(tgt.id);
        if (ls && now - ls.t < 2.5) lookAt = { x: ls.x, y: ls.y + 1.4, z: ls.z };
        else this.target = null;
      }
      if (!lookAt) {
        // pre-aim the most relevant enemy position the team knows about
        let bestT = -1;
        for (const ls of this.lastSeen.values()) {
          if (now - ls.t > 3 || dist(ls, p.ms) > 45) continue;
          if (ls.t > bestT && g.world.lineOfSight(eye, { x: ls.x, y: ls.y + 1.4, z: ls.z })) { bestT = ls.t; lookAt = { x: ls.x, y: ls.y + 1.4, z: ls.z }; }
        }
      }
      if (!lookAt && this.suspect && now - this.suspect.t < 3) lookAt = { x: this.suspect.x, y: 1.5, z: this.suspect.z };
      if (goal) {
        const atGoal = distXZ(p.ms, goal) < (goal.mode === 'defuse' ? 1.2 : goal.mode === 'plant' ? 1.0 : 1.4);
        if (!atGoal) moveTarget = { x: goal.x, y: 0, z: goal.z };
        if (atGoal || distXZ(p.ms, goal) < 4) {
          if (!lookAt && goal.lookX !== undefined) lookAt = { x: goal.lookX, y: 1.5, z: goal.lookZ! };
        }
        if (atGoal && goal.mode === 'plant' && g.spike.carrier === p.id) { btn |= BTN.USE; moveTarget = null; lookAt = lookAt ?? { x: goal.x, y: 0, z: goal.z + 3 }; }
        if (goal.mode === 'defuse' && dist(p.ms, g.spike) < 1.6) { btn |= BTN.USE; moveTarget = null; }
        if (goal.mode === 'pickup' && atGoal) btn |= BTN.USE;
        if (goal.mode === 'hold' && atGoal) {
          if (!this.holdSince) this.holdSince = now;
          this.placeHoldUtility(goal);
        } else this.holdSince = 0;
      }
      if (lookAt) {
        const a = anglesFromDir({ x: lookAt.x - eye.x, y: lookAt.y - eye.y, z: lookAt.z - eye.z });
        wantYaw = a.yaw; wantPitch = a.pitch * 0.8;
      } else if (moveTarget) {
        const next = this.path[this.pathIdx];
        if (next) { const a = anglesFromDir({ x: next.x - p.ms.x, y: 0, z: next.z - p.ms.z }); wantYaw = a.yaw; wantPitch = 0; }
      }
      // reload when safe
      const am = p.ammo[p.cur];
      if (am && am.res > 0 && am.mag < WEAPONS[p.heldWeapon()].mag * 0.4 && !this.visible.length) btn |= BTN.RELOAD;
      this.considerUtility();
    }

    // pending ability: aim first, then cast
    if (this.pendingAb) {
      wantYaw = this.pendingAb.yaw; wantPitch = this.pendingAb.pitch;
      const e = Math.hypot(wrapAngle(this.aimYaw - wantYaw), this.aimPitch - wantPitch);
      if (e < 0.06 || now > this.pendingAb.at + 1.2) { ab = ABILITY_SLOTS.indexOf(this.pendingAb.slot) + 1; this.pendingAb = null; this.utilCd = now + 1.5; }
    }

    // smooth aim with turn-speed limit
    const turn = this.skill.turn * dt * (blind ? 0.3 : 1);
    const dy = wrapAngle(wantYaw - this.aimYaw);
    this.aimYaw = wrapAngle(this.aimYaw + Math.max(-turn, Math.min(turn, dy)));
    const dp = wantPitch - this.aimPitch;
    this.aimPitch += Math.max(-turn, Math.min(turn, dp));
    this.aimPitch = Math.max(-1.3, Math.min(1.3, this.aimPitch));

    // path following → local move input
    if (moveTarget && (!fighting || !this.skill.stop || moveTarget !== tgt?.ms || true)) {
      const dir = this.steer(moveTarget);
      if (dir) {
        const sy = Math.sin(this.aimYaw), cy = Math.cos(this.aimYaw);
        const fz = dir.x * -sy + dir.z * -cy;   // forward component
        const fx = dir.x * cy + dir.z * -sy;    // right component
        if (!(fighting && this.skill.stop && (btn & BTN.FIRE) && held.category !== 'SMG' && held.category !== 'Shotgun' && held.category !== 'Melee')) { mz = fz; mx = fx; }
      }
    }
    if (this.goal?.walk && !fighting) btn |= BTN.WALK;

    // stuck detection
    const moved = Math.hypot(p.ms.x - this.lastPos.x, p.ms.z - this.lastPos.z);
    if ((mx || mz) && moved < 0.5 * dt) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt * 2);
    this.lastPos = { x: p.ms.x, z: p.ms.z };
    if (this.stuckT > 0.8) {
      this.stuckT = 0; this.stuckCount++;
      btn |= BTN.JUMP;
      this.path = []; this.pathGoalKey = '';
      this.unstickUntil = now + 0.5; this.unstickDir = Math.random() < 0.5 ? -1 : 1;
    }
    if (now < this.unstickUntil) { mx = this.unstickDir; mz = mz * 0.5; }

    const f: InputFrame = { seq: 0, mx, mz, yaw: this.aimYaw, pitch: this.aimPitch, btn, slot: slot || undefined, ab: ab || undefined };
    const out: InputFrame[] = [];
    for (let i = 0; i < frames; i++) {
      const fi = { ...f, seq: ++this.seq };
      if (i > 0) { fi.slot = undefined; fi.ab = undefined; if (!held.auto) fi.btn &= ~BTN.FIRE; }
      out.push(fi);
    }
    return out;
  }

  engageHead = false;

  private burstLen(wid: string, d: number) {
    const w = WEAPONS[wid];
    if (!w.auto) return 1;
    if (w.category === 'SMG' || w.category === 'Heavy' || w.category === 'Shotgun') return d < 12 ? 30 : 8;
    const b = this.skill.burst;
    if (d < 8) return 30;
    if (d < 18) return Math.round(3 + (1 - b) * 6);
    return Math.round(1 + (1 - b) * 3 + (Math.random() < 0.4 ? 1 : 0));
  }

  private beginRetreat(from: SPlayer) {
    const g = this.g, p = this.p;
    // sample nearby cells hidden from the threat
    let best: NavPoint | null = null; let bd = 1e9;
    const te = g.eye(from);
    for (let k = 0; k < 14; k++) {
      const c = g.nav.randomNear(p.ms.x, p.ms.z, 7);
      if (!c) continue;
      if (g.world.lineOfSight(te, { x: c.x, y: c.y + 1.5, z: c.z })) continue;
      const d = distXZ(c, p.ms);
      if (d < bd) { bd = d; best = c; }
    }
    if (best) { this.retreatTo = best; this.retreatUntil = g.time + 2.2; this.path = []; this.pathGoalKey = ''; }
  }

  // ---------------------------------------------------------------- perception
  private perceive() {
    const g = this.g, p = this.p;
    const now = g.time;
    const eye = g.eye(p);
    const fwd = dirFromAngles(this.aimYaw, 0);
    this.visible = [];
    if (p.blindEnd > now + 0.15) return;
    for (const q of g.players) {
      if (!q.alive || g.side(q) === g.side(p)) continue;
      const qe = g.eye(q);
      const dx = qe.x - eye.x, dz = qe.z - eye.z;
      const d = Math.hypot(dx, dz);
      if (d > 85) continue;
      const fov = d < 4 ? -0.2 : Math.cos((75 * Math.PI) / 180);
      if ((fwd.x * dx + fwd.z * dz) / (d || 1) < fov && !(this.lastDamagedBy && this.lastDamagedBy.id === q.id && now - this.lastDamagedBy.t < 0.6)) continue;
      const body = { x: q.ms.x, y: q.ms.y + 1.0, z: q.ms.z };
      if (g.canSee(eye, qe) || g.canSee(eye, body)) this.visible.push({ p: q, d });
    }
    // team-revealed enemies count as known positions
    for (const id of g.spottedBy[g.side(p)]) {
      const q = g.byId(id);
      if (q && q.alive) this.lastSeen.set(id, { x: q.ms.x, y: q.ms.y, z: q.ms.z, t: now - 0.5 });
    }
    // hearing
    for (const ev of g.evAll) {
      if (ev.e === 'shot' || ev.e === 'sound') {
        const src = ev.id !== undefined ? g.byId(ev.id) : null;
        if (!src || g.side(src) === g.side(p)) continue;
        const x = ev.e === 'shot' ? ev.o[0] : ev.x, z = ev.e === 'shot' ? ev.o[2] : ev.z;
        const range = ev.e === 'shot' ? (src.heldWeapon() === 'spectre' || src.heldWeapon() === 'phantom' || src.heldWeapon() === 'ghost' ? 25 : 50) : ev.s === 'step' ? 16 : 0;
        if (range && Math.hypot(x - p.ms.x, z - p.ms.z) < range) this.suspect = { x, z, t: now };
      }
    }
    // choose target
    if (this.visible.length) {
      this.visible.sort((a, b) => a.d - b.d);
      const cur = this.target !== null ? this.visible.find(v => v.p.id === this.target) : undefined;
      const pick = cur ?? this.visible[0];
      if (!cur) {
        this.target = pick.p.id;
        let surprise = this.lastSeen.has(pick.p.id) && now - (this.lastSeen.get(pick.p.id)!.t) < 1.5 ? 0.6 : 1;
        // already looking at them (holding an angle) → faster reaction
        const a = anglesFromDir({ x: pick.p.ms.x - p.ms.x, y: 0, z: pick.p.ms.z - p.ms.z });
        if (Math.abs(wrapAngle(a.yaw - this.aimYaw)) < 0.25) surprise *= 0.65;
        // moving targets are harder to react to than a holder is
        if (Math.hypot(p.ms.vx, p.ms.vz) > 3) surprise *= 1.3;
        // holding an angle: anchored and ready
        if (this.holdSince && now - this.holdSince > 1) surprise *= 0.75;
        // already mid-fight: switching targets is quicker than the first reaction
        if (this.target !== null && now - this.engageStart < 2) surprise *= 0.45;
        this.reactAt = now + this.skill.reaction * surprise * (0.75 + Math.random() * 0.5);
        this.engageStart = this.reactAt;
        this.errYaw = (Math.random() - 0.5) * 2 * this.skill.err * (1 + pick.d / 40);
        this.errPitch = (Math.random() - 0.3) * this.skill.err;
        this.engageHead = Math.random() < this.skill.head;
        this.crouchSpray = Math.random() < this.skill.crouch;
        this.burstShots = 0;
      }
    }
  }

  // ---------------------------------------------------------------- movement
  private steer(target: Vec3): { x: number; z: number } | null {
    const g = this.g, p = this.p;
    const key = `${Math.round(target.x)}:${Math.round(target.z)}`;
    if (key !== this.pathGoalKey || g.time > this.repathAt || !this.path.length) {
      const path = g.nav.findPath(p.ms.x, p.ms.z, target.x, target.z);
      this.path = path ?? [];
      this.pathIdx = 0;
      this.pathGoalKey = key;
      this.repathAt = g.time + 2.5 + Math.random();
    }
    while (this.pathIdx < this.path.length) {
      const wp = this.path[this.pathIdx];
      const d = distXZ(p.ms, wp);
      const last = this.pathIdx === this.path.length - 1;
      if (d < (last ? 0.5 : 0.7) && !wp.tp) { this.pathIdx++; continue; }
      // teleported: we're now far from tp waypoint, near the next one
      if (wp.tp && this.pathIdx + 1 < this.path.length && distXZ(p.ms, this.path[this.pathIdx + 1]) < 3) { this.pathIdx += 2; continue; }
      break;
    }
    const wp = this.path[this.pathIdx];
    if (!wp) {
      const d = distXZ(p.ms, target);
      if (d < 0.4) return null;
      return { x: (target.x - p.ms.x) / d, z: (target.z - p.ms.z) / d };
    }
    let dx = wp.x - p.ms.x, dz = wp.z - p.ms.z;
    if (wp.tp) dx -= 0.6; // walk into the alcove
    const L = Math.hypot(dx, dz) || 1;
    return { x: dx / L, z: dz / L };
  }

  // ---------------------------------------------------------------- utility
  private ability(kind: string[]): { slot: AbilitySlot; a: AbilityDef } | null {
    const ag = AGENT_MAP[this.p.agent];
    for (const s of ABILITY_SLOTS) {
      const a = ag.abilities[s];
      if (!kind.includes(a.kind)) continue;
      if (s === 'X') { if (this.p.ult >= (a.ultPoints ?? 7) || this.g.practice) return { slot: s, a }; continue; }
      if (this.p.charges[s] > 0) return { slot: s, a };
    }
    return null;
  }

  private queueCast(slot: AbilitySlot, at: { x: number; y: number; z: number } | null, pitchOverride?: number) {
    const now = this.g.time;
    if (this.pendingAb || now < this.utilCd) return;
    if (Math.random() > this.skill.util) { this.utilCd = now + 2; return; }
    const eye = this.g.eye(this.p);
    let yaw = this.aimYaw, pitch = this.aimPitch;
    if (at) { const a = anglesFromDir({ x: at.x - eye.x, y: at.y - eye.y, z: at.z - eye.z }); yaw = a.yaw; pitch = a.pitch; }
    if (pitchOverride !== undefined) pitch = pitchOverride;
    this.pendingAb = { slot, yaw, pitch, at: now };
  }

  private considerCombatUtility(tgt: SPlayer, d: number) {
    const now = this.g.time;
    if (now < this.utilCd || this.pendingAb) return;
    const p = this.p;
    if (d > 9 && d < 24) {
      const c = this.ability(['concuss', 'concussLine', 'shockwave', 'slow']);
      if (c && (c.a.kind !== 'shockwave' || this.visible.length >= 2)) { this.queueCast(c.slot, { x: tgt.ms.x, y: tgt.ms.y, z: tgt.ms.z }); return; }
    }
    if (d > 10) { const v = this.ability(['voltdarts']); if (v && p.cur !== 'ult') { this.queueCast(v.slot, null); return; } }
    if (d > 8 && p.hp > 70) { const dsh = this.ability(['dash']); if (dsh && Math.random() < 0.02) { this.queueCast(dsh.slot, null); return; } }
    if (this.visible.length >= 2) { const o = this.ability(['overdrive', 'stim']); if (o) { this.queueCast(o.slot, null); return; } }
    if (p.hp < 40) {
      const b = this.ability(['barrier']);
      if (b && d > 6) { const dir = dirFromAngles(this.aimYaw, 0); this.queueCast(b.slot, { x: p.ms.x + dir.x * 3, y: 0, z: p.ms.z + dir.z * 3 }); return; }
    }
  }

  private considerUtility() {
    const g = this.g, p = this.p, now = g.time;
    if (now < this.utilCd || this.pendingAb || g.phase === 'buy') return;
    const goal = this.goal;
    const eye = g.eye(p);
    // execute smokes
    if (goal?.smokeTargets) {
      const sm = this.ability(['smoke', 'toxic', 'blackout']);
      if (sm) {
        for (const t of goal.smokeTargets) {
          const key = `${Math.round(t.x)}:${Math.round(t.z)}`;
          if (this.usedSmokes.has(key) || g.brains[g.side(p)].smoked.has(key)) continue;
          const pt = { x: t.x, y: 0.2, z: t.z };
          const dd = dist(eye, pt);
          if (dd > (sm.a.range ?? 40) || dd < 6) continue;
          if (!g.world.lineOfSight(eye, { x: t.x, y: 0.6, z: t.z })) continue;
          this.usedSmokes.add(key); g.brains[g.side(p)].smoked.add(key);
          this.queueCast(sm.slot, pt);
          return;
        }
      }
    }
    // heals / revive
    if (!this.visible.length) {
      const h = this.ability(['heal']);
      if (h && p.hp < 60) { this.queueCast(h.slot, null); return; }
      const rv = this.ability(['revive']);
      if (rv && g.ents.some(e => e.k === 'corpse' && e.team === g.side(p) && dist(e, p.ms) < 5)) { this.queueCast(rv.slot, null); return; }
    }
    // post-plant / retake utility
    const sp = g.spike;
    if (sp.state === 'planted') {
      const atk = g.side(p) === Team.Attack;
      const defusing = g.players.some(q => q.defusing);
      const spPt = { x: sp.x, y: sp.y, z: sp.z };
      const dd = dist(p.ms, spPt);
      if (atk && defusing && dd < 22 && g.world.lineOfSight(eye, { x: sp.x, y: sp.y + 0.5, z: sp.z })) {
        const m = this.ability(['molly', 'blast', 'fireline']);
        if (m) { this.queueCast(m.slot, spPt); return; }
      }
      if (!atk && dd < 30 && dd > 8) {
        const r = this.ability(['recon', 'sonar', 'revealAll', 'flash']);
        if (r && g.world.lineOfSight(eye, { x: sp.x, y: sp.y + 1, z: sp.z })) { this.queueCast(r.slot, { x: sp.x, y: sp.y + 1.5, z: sp.z }); return; }
        const ld = this.ability(['lockdown']);
        if (ld && dd < 14) { this.queueCast(ld.slot, null); return; }
      }
    }
    // entering a site on attack: recon / flash ahead
    if (goal && g.side(p) === Team.Attack && goal.tag === 'exec') {
      const d = distXZ(p.ms, goal);
      if (d < 22 && d > 7) {
        const r = this.ability(['recon', 'flash', 'sonar', 'stim', 'shieldAura', 'revealAll', 'overdrive']);
        if (r && g.world.lineOfSight(eye, { x: goal.x, y: 1.5, z: goal.z })) { this.queueCast(r.slot, { x: goal.x, y: 2, z: goal.z }); return; }
      }
    }
    // known enemy behind corner: flash it
    for (const [id, ls] of this.lastSeen) {
      if (now - ls.t > 2 || this.visible.some(v => v.p.id === id)) continue;
      const d = dist(p.ms, ls);
      if (d < 18 && d > 5) {
        const f = this.ability(['flash', 'concuss', 'molly', 'blast']);
        if (f) { this.queueCast(f.slot, { x: ls.x, y: ls.y + 1.8, z: ls.z }); return; }
      }
    }
    // defenders: slow/smoke pushes when several enemies are known nearby
    if (g.side(p) === Team.Defend) {
      const near = [...this.lastSeen.values()].filter(ls => now - ls.t < 2.5 && dist(ls, p.ms) < 25);
      if (near.length >= 2) {
        const c = this.ability(['slow', 'molly', 'smoke', 'toxic', 'concuss', 'fireline', 'lockdown', 'shockwave']);
        if (c) { const t = near[0]; this.queueCast(c.slot, { x: t.x, y: t.y + 0.5, z: t.z }); return; }
      }
    }
  }

  private placeHoldUtility(goal: BotGoal) {
    const g = this.g, p = this.p;
    if (this.placedTrap || g.side(p) !== Team.Defend || goal.lookX === undefined) return;
    const t = this.ability(['trap', 'alarm']);
    if (!t) { this.placedTrap = true; return; }
    const eye = g.eye(p);
    const dir = { x: goal.lookX - p.ms.x, z: goal.lookZ! - p.ms.z };
    const L = Math.hypot(dir.x, dir.z) || 1;
    const pt = { x: p.ms.x + (dir.x / L) * 6, y: 0, z: p.ms.z + (dir.z / L) * 6 };
    if (!g.world.lineOfSight(eye, { x: pt.x, y: 0.3, z: pt.z })) { this.placedTrap = true; return; }
    this.placedTrap = true;
    this.pendingAb = null; this.utilCd = 0;
    const a = anglesFromDir({ x: pt.x - eye.x, y: pt.y - eye.y, z: pt.z - eye.z });
    this.pendingAb = { slot: t.slot, yaw: a.yaw, pitch: a.pitch, at: g.time };
  }

  // ---------------------------------------------------------------- economy
  doBuy() {
    const g = this.g, p = this.p;
    const ag = AGENT_MAP[p.agent];
    const tryBuy = (item: string) => g.buy(p, item) === null;
    const half = g.rules.halfLength;
    const pistol = !g.practice && (g.round === 1 || g.round === half + 1);
    const team = g.players.filter(q => g.side(q) === g.side(p));
    const teamAvg = team.reduce((s, q) => s + q.credits, 0) / Math.max(1, team.length);
    const r = Math.random();
    if (g.practice) {
      if (!p.primary) tryBuy(['vandal', 'phantom', 'spectre', 'bulldog'][Math.floor(r * 4)]);
      tryBuy('heavy');
      return;
    }
    if (pistol) {
      if (r < 0.4) tryBuy('ghost');
      else if (r < 0.55) tryBuy('frenzy');
      else if (r < 0.7) tryBuy('sheriff');
      else tryBuy('light');
      this.buyAbilities(ag, 200);
      if (p.credits >= 400) tryBuy('light');
      return;
    }
    const hasPrimary = !!p.primary;
    if (hasPrimary) {
      if (p.credits >= 1000 && p.shield < 50) tryBuy('heavy'); else if (p.credits >= 400 && p.shield < 25) tryBuy('light');
      this.buyAbilities(ag, 0);
      return;
    }
    const fullBuy = p.credits >= 3900;
    const eco = teamAvg < 3000 && p.credits < 3900;
    if (fullBuy) {
      const sniperPick = (p.difficulty === 'hard' || p.difficulty === 'expert') && p.credits >= 5700 && !team.some(q => q.primary === 'operator') && r < 0.35;
      if (sniperPick) tryBuy('operator');
      else tryBuy(r < 0.5 ? 'vandal' : r < 0.92 ? 'phantom' : 'guardian');
      if (!tryBuy('heavy')) tryBuy('light');
      this.buyAbilities(ag, 0);
    } else if (eco && p.credits < 2400) {
      // save, maybe a pistol
      if (p.credits >= 1800 && r < 0.4) tryBuy('sheriff');
      else if (r < 0.3) tryBuy('ghost');
      this.buyAbilities(ag, Math.max(0, p.credits - 300));
    } else {
      // force / half buy
      if (p.credits >= 2900 + 400) { tryBuy(r < 0.5 ? 'vandal' : 'phantom'); tryBuy('light'); }
      else if (p.credits >= 2050) { tryBuy(r < 0.5 ? 'bulldog' : 'spectre'); tryBuy('light'); }
      else if (p.credits >= 1600) { tryBuy(r < 0.6 ? 'spectre' : 'marshal'); }
      else if (p.credits >= 1100) tryBuy(r < 0.5 ? 'stinger' : 'bucky');
      this.buyAbilities(ag, 0);
    }
  }

  private buyAbilities(ag: typeof AGENT_MAP[string], keep: number) {
    for (const s of ['C', 'Q'] as AbilitySlot[]) {
      const a = ag.abilities[s];
      while (a.cost > 0 && this.p.charges[s] < a.maxCharges && this.p.credits - a.cost >= keep) {
        if (this.g.buy(this.p, 'ab:' + s) !== null) break;
      }
    }
  }

  inSpawn() { return this.g.inRect(this.p, SPAWN_RECTS[this.g.side(this.p)]); }
}
