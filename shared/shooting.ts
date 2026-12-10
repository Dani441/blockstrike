// Shared, deterministic shot computation (spread/recoil) and hitbox tests.
import { dirFromAngles, hashInts, mulberry32, type Vec3 } from './math';
import { rayBox } from './collision';
import type { WeaponDef } from './weapons';
import { RUN_SPEED } from './constants';

export interface GunState {
  shots: number;        // consecutive shots in current spray
  recoilP: number;      // accumulated pitch kick (rad)
  recoilY: number;      // accumulated yaw kick (rad)
  lastShot: number;     // time (s)
}

export interface ShotContext {
  speed: number;        // horizontal speed m/s
  onGround: boolean;
  crouch: number;
  ads: boolean;
  concussed: boolean;
}

export function currentSpread(w: WeaponDef, g: GunState, c: ShotContext): number {
  let s = w.spreadBase;
  if (c.crouch > 0.5) s *= w.crouchMult;
  const moveFrac = Math.min(1, Math.max(0, (c.speed - 0.6) / (RUN_SPEED * 0.9)));
  s += w.spreadMove * moveFrac * moveFrac;
  if (!c.onGround) s += w.spreadAir;
  s += Math.min(w.spreadBloomMax, g.shots * w.spreadBloom);
  if (c.ads && w.ads) {
    s *= w.ads.spreadMult;
    if (w.ads.scope && w.ads.spreadMult === 0) s = moveFrac > 0.15 || !c.onGround ? w.spreadMove * moveFrac + (c.onGround ? 0 : w.spreadAir) : 0.0004;
  } else if (w.ads?.scope) {
    s += 0.035; // unscoped snipers are inaccurate
  }
  if (c.concussed) s += 0.07;
  return s;
}

/** Recover recoil toward zero. */
export function recoverRecoil(w: WeaponDef, g: GunState, now: number, dt: number) {
  const since = now - g.lastShot;
  if (since > 1 / w.fireRate + 0.05) {
    const r = w.recoilRecover * dt;
    g.recoilP = Math.max(0, g.recoilP - r);
    g.recoilY = g.recoilY > 0 ? Math.max(0, g.recoilY - r) : Math.min(0, g.recoilY + r);
    if (since > 0.35) g.shots = Math.max(0, g.shots - Math.floor(dt * 30 + 0.5));
    if (since > 0.6) g.shots = 0;
  }
}

/**
 * Compute pellet directions for a shot and advance recoil. Deterministic for a given seed,
 * so client tracers match server hits.
 */
export function computeShot(w: WeaponDef, g: GunState, c: ShotContext, yaw: number, pitch: number, seed: number, now: number): Vec3[] {
  const rng = mulberry32(seed);
  const spread = currentSpread(w, g, c);
  const baseYaw = yaw + g.recoilY;
  const basePitch = pitch + g.recoilP;
  const out: Vec3[] = [];
  const n = w.pellets ?? 1;
  for (let i = 0; i < n; i++) {
    const r = spread * Math.sqrt(rng());
    const a = rng() * Math.PI * 2;
    const d = dirFromAngles(baseYaw + Math.cos(a) * r, basePitch + Math.sin(a) * r);
    out.push(d);
  }
  // advance recoil
  g.shots++;
  g.lastShot = now;
  if (g.recoilP < w.recoilMaxV) g.recoilP = Math.min(w.recoilMaxV, g.recoilP + w.recoilV * (c.crouch > 0.5 ? 0.85 : 1));
  if (g.shots > w.recoilHStart) g.recoilY += (rng() - 0.5) * 2 * w.recoilH;
  g.recoilY = Math.max(-0.08, Math.min(0.08, g.recoilY));
  return out;
}

export const shotSeed = (playerNum: number, seq: number, n: number) => hashInts(playerNum, seq, n);

// ---- Hitboxes (blocky characters are roughly square, so AABBs work well)
export interface HitTarget { id: number; x: number; y: number; z: number; h: number }
export type HitZone = 'head' | 'body' | 'leg';

export function hitboxes(t: HitTarget) {
  const head = 0.48, legH = t.h * 0.42;
  return [
    { zone: 'head' as HitZone, minX: t.x - 0.25, maxX: t.x + 0.25, minY: t.y + t.h - head, maxY: t.y + t.h + 0.02, minZ: t.z - 0.25, maxZ: t.z + 0.25 },
    { zone: 'body' as HitZone, minX: t.x - 0.36, maxX: t.x + 0.36, minY: t.y + legH, maxY: t.y + t.h - head, minZ: t.z - 0.36, maxZ: t.z + 0.36 },
    { zone: 'leg' as HitZone, minX: t.x - 0.3, maxX: t.x + 0.3, minY: t.y, maxY: t.y + legH, minZ: t.z - 0.3, maxZ: t.z + 0.3 },
  ];
}

export function rayHitPlayers(o: Vec3, d: Vec3, maxT: number, targets: HitTarget[], exclude: number) {
  let best: { id: number; zone: HitZone; t: number } | null = null;
  for (const tg of targets) {
    if (tg.id === exclude) continue;
    // broad phase
    const dx = tg.x - o.x, dz = tg.z - o.z;
    const along = dx * d.x + dz * d.z;
    if (along < -1) continue;
    for (const hb of hitboxes(tg)) {
      const r = rayBox(o, d, hb, best ? best.t : maxT);
      if (r && (!best || r.t < best.t)) best = { id: tg.id, zone: hb.zone, t: r.t };
    }
  }
  return best;
}

export function applyDamage(p: { hp: number; shield: number; tempShield: number }, dmg: number) {
  let left = dmg;
  const ts = Math.min(p.tempShield, left); p.tempShield -= ts; left -= ts;
  const s = Math.min(p.shield, left); p.shield -= s; left -= s;
  p.hp -= left;
  return dmg;
}
