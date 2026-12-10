// Server-side ability logic: every ability is a real gameplay effect.
import { AGENT_MAP, type AbilitySlot } from '../shared/agents';
import { Team, otherTeam, MAX_HP } from '../shared/constants';
import { applyMoveAbility, type InputFrame } from '../shared/movement';
import { dirFromAngles, dist, distXZ, type Vec3 } from '../shared/math';
import type { Game, GEnt } from './game';
import type { SPlayer } from './player';

/** Find the placement point along the player's view (ground/wall hit within range). */
export function aimPoint(g: Game, p: SPlayer, range: number, groundSnap = true): Vec3 {
  const eye = g.eye(p);
  const d = dirFromAngles(p.yaw, p.pitch);
  const hit = g.world.raycast(eye, d, range, false);
  const t = hit ? Math.max(0, hit.t - 0.3) : range;
  const pt = { x: eye.x + d.x * t, y: eye.y + d.y * t, z: eye.z + d.z * t };
  if (groundSnap) pt.y = Math.max(0, g.world.floorAt(pt.x, pt.z, pt.y + 0.5));
  return pt;
}

function enemiesOf(g: Game, p: SPlayer) { return g.players.filter(q => q.alive && g.side(q) !== g.side(p)); }
function alliesOf(g: Game, p: SPlayer) { return g.players.filter(q => q.alive && g.side(q) === g.side(p)); }

function flashAt(g: Game, pt: Vec3, dur: number, owner: SPlayer) {
  g.emit({ e: 'ability', kind: 'flashPop', x: pt.x, y: pt.y, z: pt.z, o: owner.id });
  for (const q of g.players) {
    if (!q.alive) continue;
    const eye = g.eye(q);
    const dd = dist(eye, pt);
    if (dd > 45) continue;
    if (!g.world.lineOfSight(eye, pt)) continue;
    const f = dirFromAngles(q.yaw, q.pitch);
    const dot = (f.x * (pt.x - eye.x) + f.y * (pt.y - eye.y) + f.z * (pt.z - eye.z)) / (dd || 1);
    let factor = dot > 0.55 ? 1 : dot > 0 ? 0.55 : 0.18;
    if (q === owner) factor *= 0.4;
    if (g.side(q) === g.side(owner) && q !== owner) factor *= 0.8;
    const d2 = dur * factor;
    if (d2 < 0.15) continue;
    q.blindEnd = Math.max(q.blindEnd, g.time + d2);
    q.blindMax = d2;
    g.emitTo(q, { e: 'flash', d: d2 });
  }
}

function concussArea(g: Game, p: SPlayer, pt: Vec3, r: number, dur: number) {
  for (const q of enemiesOf(g, p)) {
    if (dist(q.ms, pt) > r) continue;
    if (!g.world.lineOfSight({ x: pt.x, y: pt.y + 0.6, z: pt.z }, g.eye(q))) continue;
    q.concussEnd = Math.max(q.concussEnd, g.time + dur);
    g.emitTo(q, { e: 'ability', kind: 'concussed', d: dur });
  }
}

function reveal(g: Game, q: SPlayer, dur: number, by: Team) {
  q.revealUntil = Math.max(q.revealUntil, g.time + dur);
  g.emit({ e: 'reveal', id: q.id, team: by, x: q.ms.x, z: q.ms.z, d: dur });
}

export function castAbility(g: Game, p: SPlayer, slot: AbilitySlot, f: InputFrame): boolean {
  const ag = AGENT_MAP[p.agent];
  const a = ag.abilities[slot];
  if (!a || !p.alive) return false;
  if (p.detainEnd > g.time) return false;
  if (g.phase === 'buy' && !g.practice && !['smoke', 'barrier', 'trap', 'alarm', 'toxic', 'slow'].includes(a.kind)) return false;
  if (slot === 'X') {
    // re-equip darts if active
    if (a.kind === 'voltdarts' && p.darts > 0) { g.switchTo(p, 'ult'); return true; }
    const max = a.ultPoints ?? 7;
    if (p.ult < max && !g.practice) return false;
    if (g.phase === 'buy' && !g.practice) return false;
  } else {
    if (p.charges[slot] <= 0) return false;
  }
  const ok = doCast(g, p, a.kind, a, f);
  if (!ok) return false;
  if (slot === 'X') { if (!g.practice) p.ult = 0; }
  else {
    p.charges[slot]--;
    if (p.boughtRound[slot] > 0 && p.charges[slot] < p.boughtRound[slot]) p.boughtRound[slot] = p.charges[slot];
    if (a.cooldown && a.freeCharges > 0) {
      const s = slot;
      p.cd[s] = g.time + a.cooldown;
      g.later(a.cooldown, () => { if (p.charges[s] < a.freeCharges) p.charges[s]++; });
    }
  }
  g.emit({ e: 'ability', kind: 'cast', id: p.id, ab: a.kind, slot, name: a.name, x: p.ms.x, y: p.ms.y + 1.2, z: p.ms.z });
  return true;
}

function doCast(g: Game, p: SPlayer, kind: string, a: any, f: InputFrame): boolean {
  const now = g.time;
  const eye = g.eye(p);
  const throwTo = (range: number) => {
    const pt = aimPoint(g, p, range);
    const travel = Math.min(1.2, dist(eye, pt) / 22);
    g.emit({ e: 'ability', kind: 'throw', from: [eye.x, eye.y - 0.2, eye.z], to: [pt.x, pt.y + 0.3, pt.z], t: travel, ab: kind, o: p.id });
    return { pt, travel };
  };
  switch (kind) {
    case 'flash': {
      const { pt, travel } = throwTo(a.range ?? 18);
      const pop = { x: pt.x, y: pt.y + 1.6, z: pt.z };
      g.later(travel + 0.25, () => flashAt(g, pop, a.duration ?? 1.8, p));
      return true;
    }
    case 'smoke': case 'blackout': case 'toxic': {
      const pt = aimPoint(g, p, a.range ?? 40);
      const travel = Math.min(1.0, dist(eye, pt) / 40);
      g.emit({ e: 'ability', kind: 'throw', from: [eye.x, eye.y + 0.4, eye.z], to: [pt.x, pt.y + 1.5, pt.z], t: travel, ab: kind, o: p.id });
      g.addEnt({ k: kind === 'toxic' ? 'toxic' : 'smoke', x: pt.x, y: pt.y + 1.5, z: pt.z, r: a.radius ?? 4, start: now + travel, end: now + travel + (a.duration ?? 15), team: g.side(p), owner: p.id });
      return true;
    }
    case 'molly': {
      const { pt, travel } = throwTo(a.range ?? 22);
      g.later(travel, () => g.addEnt({ k: 'molly', x: pt.x, y: pt.y, z: pt.z, r: a.radius ?? 4, start: g.time, end: g.time + (a.duration ?? 7), team: g.side(p), owner: p.id, data: { dps: (a.power ?? 60) * 0.55 } }));
      return true;
    }
    case 'fireline': {
      const d = dirFromAngles(p.yaw, 0);
      for (let i = 1; i <= 6; i++) {
        const dd = i * 3.4;
        const pt = { x: p.ms.x + d.x * dd, y: 0, z: p.ms.z + d.z * dd };
        if (!g.world.lineOfSight({ x: p.ms.x, y: p.ms.y + 0.5, z: p.ms.z }, { x: pt.x, y: p.ms.y + 0.5, z: pt.z })) break;
        pt.y = Math.max(0, g.world.floorAt(pt.x, pt.z, p.ms.y + 1));
        g.later(i * 0.08, () => g.addEnt({ k: 'fire', x: pt.x, y: pt.y, z: pt.z, r: 2.2, start: g.time, end: g.time + (a.duration ?? 8), team: g.side(p), owner: p.id, data: { dps: 45 } }));
      }
      return true;
    }
    case 'slow': {
      const { pt, travel } = throwTo(a.range ?? 25);
      g.later(travel, () => g.addEnt({ k: 'slow', x: pt.x, y: pt.y, z: pt.z, r: a.radius ?? 4, start: g.time, end: g.time + (a.duration ?? 6), team: g.side(p), owner: p.id }));
      return true;
    }
    case 'concuss': {
      const { pt, travel } = throwTo(a.range ?? 25);
      g.later(travel + 0.5, () => { g.emit({ e: 'ability', kind: 'boom', x: pt.x, y: pt.y + 0.5, z: pt.z, c: 0xf4d03f }); concussArea(g, p, pt, a.radius ?? 4.5, a.duration ?? 3); });
      return true;
    }
    case 'concussLine': {
      const d = dirFromAngles(p.yaw, 0);
      const len = a.range ?? 18;
      g.emit({ e: 'ability', kind: 'line', x: p.ms.x, z: p.ms.z, dx: d.x, dz: d.z, len, c: 0xf4d03f });
      g.later(0.9, () => {
        for (const q of enemiesOf(g, p)) {
          const rx = q.ms.x - p.ms.x, rz = q.ms.z - p.ms.z;
          const along = rx * d.x + rz * d.z;
          if (along < 0 || along > len) continue;
          const perp = Math.abs(rx * d.z - rz * d.x);
          if (perp > 2.2) continue;
          q.concussEnd = Math.max(q.concussEnd, g.time + (a.duration ?? 3));
          g.emitTo(q, { e: 'ability', kind: 'concussed', d: a.duration ?? 3 });
        }
      });
      return true;
    }
    case 'shockwave': {
      const d = dirFromAngles(p.yaw, 0);
      g.emit({ e: 'ability', kind: 'cone', x: p.ms.x, y: p.ms.y + 1, z: p.ms.z, dx: d.x, dz: d.z, len: a.range ?? 26, c: 0xff6fd8 });
      g.later(1.0, () => {
        for (const q of enemiesOf(g, p)) {
          const rx = q.ms.x - p.ms.x, rz = q.ms.z - p.ms.z;
          const L = Math.hypot(rx, rz);
          if (L > (a.range ?? 26) || L < 0.1) continue;
          if ((rx * d.x + rz * d.z) / L < Math.cos(0.5)) continue;
          if (!g.world.lineOfSight(g.eye(p), g.eye(q))) continue;
          q.concussEnd = Math.max(q.concussEnd, g.time + (a.duration ?? 3.5));
          q.blindEnd = Math.max(q.blindEnd, g.time + 1.6); q.blindMax = 1.6;
          g.emitTo(q, { e: 'flash', d: 1.6 });
          g.emitTo(q, { e: 'ability', kind: 'concussed', d: a.duration ?? 3.5 });
        }
      });
      return true;
    }
    case 'blast': {
      const { pt, travel } = throwTo(a.range ?? 30);
      g.addEnt({ k: 'blast', x: pt.x, y: pt.y + 0.2, z: pt.z, r: a.radius ?? 4, start: g.time, end: g.time + travel + 1.0, team: g.side(p), owner: p.id });
      g.later(travel + 1.0, () => {
        g.emit({ e: 'ability', kind: 'boom', x: pt.x, y: pt.y + 0.5, z: pt.z, c: 0x5dade2, big: true });
        for (const q of g.players) {
          if (!q.alive) continue;
          const dd = dist(q.ms, pt);
          if (dd > (a.radius ?? 4)) continue;
          if (!g.world.lineOfSight({ x: pt.x, y: pt.y + 0.5, z: pt.z }, { x: q.ms.x, y: q.ms.y + 0.9, z: q.ms.z })) continue;
          const self = q === p;
          if (g.side(q) === g.side(p) && !self && !g.settings.friendlyFire) continue;
          g.damage(q, (a.power ?? 70) * (1 - dd / ((a.radius ?? 4) * 1.4)) * (self ? 0.5 : 1), p, 'ability');
        }
      });
      return true;
    }
    case 'recon': {
      const { pt, travel } = throwTo(a.range ?? 40);
      const dart = g.addEnt({ k: 'dart', x: pt.x, y: pt.y + 0.8, z: pt.z, r: a.radius ?? 24, start: g.time + travel, end: g.time + travel + 3.2, team: g.side(p), owner: p.id });
      for (let i = 0; i < 3; i++) {
        g.later(travel + 0.4 + i * 1.1, () => {
          g.emit({ e: 'ability', kind: 'pulse', x: dart.x, y: dart.y, z: dart.z, r: dart.r, c: 0x48c9b0 });
          for (const q of enemiesOf(g, p)) if (dist(q.ms, dart) < dart.r! && g.world.lineOfSight(dart, g.eye(q))) reveal(g, q, 1.6, g.side(p));
        });
      }
      return true;
    }
    case 'sonar': {
      g.emit({ e: 'ability', kind: 'pulse', x: p.ms.x, y: p.ms.y + 1, z: p.ms.z, r: a.radius ?? 18, c: 0x48c9b0 });
      for (const q of enemiesOf(g, p)) if (dist(q.ms, p.ms) < (a.radius ?? 18)) reveal(g, q, a.duration ?? 3, g.side(p));
      return true;
    }
    case 'revealAll': {
      for (let i = 0; i < 3; i++) g.later(0.5 + i * 2.5, () => {
        if (!p.alive && i > 0) return;
        g.emit({ e: 'ability', kind: 'sweep', team: g.side(p) });
        for (const q of enemiesOf(g, p)) reveal(g, q, 1.6, g.side(p));
      });
      return true;
    }
    case 'heal': {
      // aim at ally within range, else self
      const eyeP = g.eye(p);
      const d = dirFromAngles(p.yaw, p.pitch);
      let target: SPlayer = p;
      let best = 0.97;
      for (const q of alliesOf(g, p)) {
        if (q === p) continue;
        const e2 = g.eye(q);
        const v = { x: e2.x - eyeP.x, y: e2.y - 0.4 - eyeP.y, z: e2.z - eyeP.z };
        const L = Math.hypot(v.x, v.y, v.z);
        if (L > (a.range ?? 15)) continue;
        const dot = (v.x * d.x + v.y * d.y + v.z * d.z) / L;
        if (dot > best && g.world.lineOfSight(eyeP, e2)) { best = dot; target = q; }
      }
      if (target.hp >= MAX_HP) { if (target === p) return false; }
      const dur = a.duration ?? 4;
      target.healEnd = g.time + dur; target.healRate = (a.power ?? 60) / dur;
      g.emit({ e: 'heal', id: target.id, by: p.id });
      return true;
    }
    case 'shieldAura': {
      for (const q of alliesOf(g, p)) if (dist(q.ms, p.ms) < (a.radius ?? 8)) {
        q.tempShield = a.power ?? 25; q.tempShieldEnd = g.time + (a.duration ?? 12);
        g.emit({ e: 'ability', kind: 'shielded', id: q.id });
      }
      g.emit({ e: 'ability', kind: 'pulse', x: p.ms.x, y: p.ms.y + 1, z: p.ms.z, r: a.radius ?? 8, c: 0x16a085 });
      return true;
    }
    case 'trap': case 'alarm': {
      const pt = aimPoint(g, p, a.range ?? 8);
      if (distXZ(pt, p.ms) < 0.5) { pt.x = p.ms.x; pt.z = p.ms.z; }
      g.addEnt({ k: kind as 'trap' | 'alarm', x: pt.x, y: pt.y, z: pt.z, r: a.radius ?? 2.2, start: g.time + 1.0, end: 1e9, team: g.side(p), owner: p.id, data: { dur: a.duration ?? 3, cd: 0 } });
      return true;
    }
    case 'barrier': {
      const pt = aimPoint(g, p, a.range ?? 14);
      // orient perpendicular to view (axis aligned)
      const d = dirFromAngles(p.yaw, 0);
      const alongX = Math.abs(d.z) > Math.abs(d.x);
      const len = 6, thick = 0.6, h = 3.2;
      const sx = alongX ? len : thick, sz = alongX ? thick : len;
      const minX = pt.x - sx / 2, minZ = pt.z - sz / 2;
      // don't trap players inside
      for (const q of g.players) if (q.alive && q.ms.x > minX - 0.4 && q.ms.x < minX + sx + 0.4 && q.ms.z > minZ - 0.4 && q.ms.z < minZ + sz + 0.4) {
        // push wall forward a bit instead
      }
      const ent = g.addEnt({ k: 'barrier', x: pt.x, y: pt.y, z: pt.z, start: g.time, end: g.time + (a.duration ?? 25), team: g.side(p), owner: p.id, hp: a.power ?? 600, sx, sy: h, sz });
      ent.box = { minX, minY: pt.y, minZ, maxX: minX + sx, maxY: pt.y + h, maxZ: minZ + sz, mat: 'barrier', dyn: ent.id };
      // nudge players out of the wall
      for (const q of g.players) {
        if (!q.alive) continue;
        if (q.ms.x > minX - 0.36 && q.ms.x < minX + sx + 0.36 && q.ms.z > minZ - 0.36 && q.ms.z < minZ + sz + 0.36 && q.ms.y < pt.y + h) {
          if (alongX) q.ms.z = q.ms.z < pt.z ? minZ - 0.37 : minZ + sz + 0.37;
          else q.ms.x = q.ms.x < pt.x ? minX - 0.37 : minX + sx + 0.37;
        }
      }
      g.syncDynamic();
      g.emit({ e: 'sound', s: 'barrier', x: pt.x, y: pt.y + 1, z: pt.z });
      return true;
    }
    case 'dash': case 'updraft': {
      applyMoveAbility(p.ms, kind, f);
      g.emit({ e: 'sound', s: kind, x: p.ms.x, y: p.ms.y + 1, z: p.ms.z });
      return true;
    }
    case 'stim': {
      for (const q of alliesOf(g, p)) if (dist(q.ms, p.ms) < (a.radius ?? 8)) { q.stimEnd = g.time + (a.duration ?? 8); g.emitTo(q, { e: 'ability', kind: 'stimmed' }); }
      g.emit({ e: 'ability', kind: 'pulse', x: p.ms.x, y: p.ms.y + 1, z: p.ms.z, r: a.radius ?? 8, c: 0xf1c40f });
      return true;
    }
    case 'overdrive': {
      p.overdriveEnd = g.time + (a.duration ?? 12);
      p.tempShield = 20; p.tempShieldEnd = p.overdriveEnd;
      return true;
    }
    case 'voltdarts': {
      p.darts = 5;
      p.cur = 'ult' as any;
      p.equipEnd = p.ptime + 0.6;
      p.gun.shots = 0; p.gun.recoilP = 0; p.gun.recoilY = 0;
      return true;
    }
    case 'lockdown': {
      const ent = g.addEnt({ k: 'lockdown', x: p.ms.x, y: p.ms.y, z: p.ms.z, r: a.radius ?? 14, start: g.time + 4, end: g.time + 4.2, team: g.side(p), owner: p.id });
      g.emit({ e: 'announce', text: 'LOCKDOWN INCOMING', team: otherTeam(g.side(p)), sound: 'alert' });
      g.later(4, () => {
        g.emit({ e: 'ability', kind: 'pulse', x: ent.x, y: ent.y + 1, z: ent.z, r: ent.r, c: 0x48c9b0 });
        for (const q of enemiesOf(g, p)) if (dist(q.ms, ent) < ent.r!) {
          q.detainEnd = g.time + (a.duration ?? 6);
          g.emitTo(q, { e: 'ability', kind: 'detained', d: a.duration ?? 6 });
        }
      });
      return true;
    }
    case 'revive': {
      let best: GEnt | null = null; let bd = a.range ?? 6;
      for (const e of g.ents) {
        if (e.k !== 'corpse' || e.team !== g.side(p)) continue;
        const dd = dist(e, p.ms);
        if (dd < bd) { bd = dd; best = e; }
      }
      if (!best) return false;
      const q = g.byId(best.owner!);
      if (!q || q.alive) return false;
      q.alive = true; q.hp = MAX_HP; q.shield = 0; q.shieldType = 0;
      Object.assign(q.ms, { x: best.x, y: best.y + 0.05, z: best.z, vx: 0, vy: 0, vz: 0, onGround: true, dashT: 0 });
      if (!q.secondary) q.secondary = 'classic';
      g.ensureAmmo(q);
      q.cur = q.primary ? 'primary' : 'secondary';
      g.removeEnt(best);
      g.emit({ e: 'revive', id: q.id, by: p.id, x: q.ms.x, y: q.ms.y, z: q.ms.z });
      return true;
    }
  }
  return false;
}

/** Per-tick ongoing effects: damage zones, slows, traps, expiry. */
export function updateEntities(g: Game, dt: number) {
  const now = g.time;
  let removed = false;
  for (let i = g.ents.length - 1; i >= 0; i--) {
    const e = g.ents[i];
    if (e.end < now) { g.ents.splice(i, 1); if (e.box) removed = true; continue; }
    if (now < e.start) continue;
    switch (e.k) {
      case 'molly': case 'fire': {
        for (const q of g.players) {
          if (!q.alive || g.side(q) === e.team) continue;
          if (distXZ(q.ms, e) < e.r! && Math.abs(q.ms.y - e.y) < 2) {
            const owner = e.owner !== undefined ? g.byId(e.owner) ?? null : null;
            g.damage(q, e.data.dps * dt, owner, 'ability');
          }
        }
        break;
      }
      case 'slow': case 'toxic': {
        for (const q of g.players) {
          if (!q.alive || g.side(q) === e.team) continue;
          if (dist(q.ms, { x: e.x, y: e.k === 'toxic' ? e.y - 1.5 : e.y, z: e.z }) < e.r!) { q.slowEnd = now + 0.25; q.slowAmt = e.k === 'toxic' ? 0.3 : 0.5; }
        }
        break;
      }
      case 'trap': case 'alarm': {
        if (e.data.cd > now) break;
        for (const q of g.players) {
          if (!q.alive || g.side(q) === e.team) continue;
          if (dist(q.ms, e) < e.r! && g.world.lineOfSight({ x: e.x, y: e.y + 0.4, z: e.z }, { x: q.ms.x, y: q.ms.y + 0.8, z: q.ms.z })) {
            reveal(g, q, e.k === 'trap' ? 4 : e.data.dur, e.team!);
            g.emit({ e: 'sound', s: 'trap', x: e.x, y: e.y + 0.4, z: e.z });
            if (e.k === 'trap') { q.slowEnd = now + e.data.dur; q.slowAmt = 0.7; g.emitTo(q, { e: 'ability', kind: 'tethered', d: e.data.dur }); e.end = now + 0.1; }
            else e.data.cd = now + 8;
            break;
          }
        }
        break;
      }
    }
  }
  if (removed) g.syncDynamic();
}
