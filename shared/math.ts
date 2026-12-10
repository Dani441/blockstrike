// Small math helpers shared by client and server (no three.js dependency).

export interface Vec3 { x: number; y: number; z: number }

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const dist2 = (a: Vec3, b: Vec3) => {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
};
export const dist = (a: Vec3, b: Vec3) => Math.sqrt(dist2(a, b));
export const distXZ = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

export function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

/** Forward direction from yaw/pitch. yaw=0 looks toward -Z, positive yaw turns left (three.js convention). */
export function dirFromAngles(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}

export function anglesFromDir(d: Vec3): { yaw: number; pitch: number } {
  const yaw = Math.atan2(-d.x, -d.z);
  const pitch = Math.asin(clamp(d.y / (Math.hypot(d.x, d.y, d.z) || 1), -1, 1));
  return { yaw, pitch };
}

export function wrapAngle(a: number) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Deterministic RNG (mulberry32). Used so client & server compute identical spread. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashInts(...n: number[]) {
  let h = 2166136261 >>> 0;
  for (const v of n) {
    h ^= v & 0xffffffff;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
