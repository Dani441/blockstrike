// Axis-aligned box world: spatial hash, swept movement with step-up, ray casts.
import type { Vec3 } from './math';

export interface Box {
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
  /** material key for rendering / impact sounds */
  mat: string;
  /** if true bullets pass through (e.g. glass-less window frames are separate boxes) */
  noBullet?: boolean;
  /** dynamic id (ability walls) */
  dyn?: number;
}

const CELL = 4;

export class CollisionWorld {
  boxes: Box[] = [];
  private grid = new Map<number, number[]>();
  dynamic: Box[] = [];
  minX = -10; minZ = -10; maxX = 200; maxZ = 200;

  constructor(boxes: Box[]) {
    for (const b of boxes) this.add(b);
  }

  private key(cx: number, cz: number) { return (cx + 512) * 4096 + (cz + 512); }

  add(b: Box) {
    const idx = this.boxes.length;
    this.boxes.push(b);
    const x0 = Math.floor(b.minX / CELL), x1 = Math.floor(b.maxX / CELL);
    const z0 = Math.floor(b.minZ / CELL), z1 = Math.floor(b.maxZ / CELL);
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const k = this.key(cx, cz);
        let arr = this.grid.get(k);
        if (!arr) this.grid.set(k, (arr = []));
        arr.push(idx);
      }
  }

  /** Dynamic boxes (ability walls). Small list, checked linearly. */
  setDynamic(list: Box[]) { this.dynamic = list; }

  private stamp = 1;
  private marks: number[] = [];

  query(minX: number, minZ: number, maxX: number, maxZ: number, out: Box[]) {
    out.length = 0;
    this.stamp++;
    const x0 = Math.floor(minX / CELL), x1 = Math.floor(maxX / CELL);
    const z0 = Math.floor(minZ / CELL), z1 = Math.floor(maxZ / CELL);
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this.grid.get(this.key(cx, cz));
        if (!arr) continue;
        for (const i of arr) {
          if (this.marks[i] === this.stamp) continue;
          this.marks[i] = this.stamp;
          out.push(this.boxes[i]);
        }
      }
    for (const d of this.dynamic) out.push(d);
    return out;
  }

  private tmp: Box[] = [];

  overlaps(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): boolean {
    const list = this.query(minX, minZ, maxX, maxZ, this.tmp);
    for (const b of list) {
      if (b.maxX > minX && b.minX < maxX && b.maxY > minY && b.minY < maxY && b.maxZ > minZ && b.minZ < maxZ) return true;
    }
    return false;
  }

  /**
   * Move an AABB (feet position p, half width hw, height h) by delta, resolving per-axis.
   * Returns flags. Mutates p.
   */
  move(p: Vec3, hw: number, h: number, dx: number, dy: number, dz: number, stepUp: number, onGround: boolean) {
    const res = { hitX: false, hitY: false, hitZ: false, grounded: false, ceiling: false };
    const list = this.query(Math.min(p.x, p.x + dx) - hw - 1, Math.min(p.z, p.z + dz) - hw - 1,
      Math.max(p.x, p.x + dx) + hw + 1, Math.max(p.z, p.z + dz) + hw + 1, this.tmp);
    const eps = 1e-4;

    // --- Y axis
    if (dy !== 0) {
      let ny = p.y + dy;
      for (const b of list) {
        if (b.maxX <= p.x - hw || b.minX >= p.x + hw || b.maxZ <= p.z - hw || b.minZ >= p.z + hw) continue;
        if (dy < 0) {
          if (b.maxY <= p.y + eps && b.maxY > ny) { ny = b.maxY; res.hitY = true; res.grounded = true; }
        } else {
          if (b.minY >= p.y + h - eps && b.minY < ny + h) { ny = b.minY - h; res.hitY = true; res.ceiling = true; }
        }
      }
      p.y = ny;
    }

    // --- X and Z axes with step-up
    const tryAxis = (axis: 'x' | 'z', d: number): boolean => {
      if (d === 0) return false;
      const sx = axis === 'x' ? d : 0, sz = axis === 'z' ? d : 0;
      if (!this.boxBlocked(list, p.x + sx, p.y, p.z + sz, hw, h)) { p.x += sx; p.z += sz; return false; }
      if (onGround && stepUp > 0) {
        // try stepping up
        for (let up = 0.1; up <= stepUp + 1e-6; up += 0.05) {
          if (this.boxBlocked(list, p.x, p.y + up, p.z, hw, h)) break;
          if (!this.boxBlocked(list, p.x + sx, p.y + up, p.z + sz, hw, h)) {
            p.x += sx; p.z += sz; p.y += up;
            // settle down onto the step
            const top = this.groundBelow(list, p.x, p.y, p.z, hw, up + 0.01);
            if (top !== null) p.y = top;
            return false;
          }
        }
      }
      // slide up to contact
      let lo = 0, hi = 1;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2;
        if (this.boxBlocked(list, p.x + sx * mid, p.y, p.z + sz * mid, hw, h)) hi = mid; else lo = mid;
      }
      p.x += sx * lo; p.z += sz * lo;
      return true;
    };
    res.hitX = tryAxis('x', dx);
    res.hitZ = tryAxis('z', dz);
    return res;
  }

  private boxBlocked(list: Box[], x: number, y: number, z: number, hw: number, h: number) {
    const minX = x - hw, maxX = x + hw, minZ = z - hw, maxZ = z + hw, minY = y + 1e-3, maxY = y + h;
    for (const b of list) {
      if (b.maxX > minX && b.minX < maxX && b.maxY > minY && b.minY < maxY && b.maxZ > minZ && b.minZ < maxZ) return true;
    }
    return false;
  }

  private groundBelow(list: Box[], x: number, y: number, z: number, hw: number, maxDrop: number): number | null {
    let best: number | null = null;
    for (const b of list) {
      if (b.maxX <= x - hw || b.minX >= x + hw || b.maxZ <= z - hw || b.minZ >= z + hw) continue;
      if (b.maxY <= y + 1e-3 && b.maxY >= y - maxDrop) if (best === null || b.maxY > best) best = b.maxY;
    }
    return best;
  }

  /** Is there ground within `d` below feet? */
  groundCheck(p: Vec3, hw: number, d = 0.06): number | null {
    const list = this.query(p.x - hw - 1, p.z - hw - 1, p.x + hw + 1, p.z + hw + 1, this.tmp);
    return this.groundBelow(list, p.x, p.y, p.z, hw * 0.98, d);
  }

  /** Height of the highest walkable surface under (x,z) below y. */
  floorAt(x: number, z: number, y = 50): number {
    const list = this.query(x - 0.1, z - 0.1, x + 0.1, z + 0.1, this.tmp);
    let best = -100;
    for (const b of list) {
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      if (b.maxY <= y && b.maxY > best) best = b.maxY;
    }
    return best;
  }

  /**
   * Raycast against world boxes. Returns distance & normal or null.
   * Uses a 2D DDA over the spatial hash so long rays stay cheap.
   */
  raycast(o: Vec3, d: Vec3, maxDist: number, forBullets = true): { t: number; nx: number; ny: number; nz: number; box: Box } | null {
    let bestT = maxDist;
    let best: Box | null = null;
    let bn = 0;
    const test = (b: Box) => {
      if (forBullets && b.noBullet) return;
      const r = rayBox(o, d, b, bestT);
      if (r !== null && r.t < bestT) { bestT = r.t; best = b; bn = r.n; }
    };
    // DDA over cells
    let cx = Math.floor(o.x / CELL), cz = Math.floor(o.z / CELL);
    const stepX = d.x > 0 ? 1 : -1, stepZ = d.z > 0 ? 1 : -1;
    const tDX = d.x !== 0 ? Math.abs(CELL / d.x) : Infinity;
    const tDZ = d.z !== 0 ? Math.abs(CELL / d.z) : Infinity;
    let tMX = d.x !== 0 ? ((stepX > 0 ? (cx + 1) * CELL - o.x : o.x - cx * CELL) / Math.abs(d.x)) : Infinity;
    let tMZ = d.z !== 0 ? ((stepZ > 0 ? (cz + 1) * CELL - o.z : o.z - cz * CELL) / Math.abs(d.z)) : Infinity;
    this.stamp++;
    let tCell = 0;
    for (let guard = 0; guard < 400; guard++) {
      const arr = this.grid.get(this.key(cx, cz));
      if (arr) for (const i of arr) { if (this.marks[i] !== this.stamp) { this.marks[i] = this.stamp; test(this.boxes[i]); } }
      if (best && bestT <= Math.min(tMX, tMZ)) break;
      if (tCell > bestT) break;
      if (tMX < tMZ) { tCell = tMX; tMX += tDX; cx += stepX; } else { tCell = tMZ; tMZ += tDZ; cz += stepZ; }
      if (tCell > maxDist) break;
    }
    for (const b of this.dynamic) test(b);
    if (!best) return null;
    const n = [0, 0, 0];
    n[Math.abs(bn) - 1] = Math.sign(bn);
    return { t: bestT, nx: n[0], ny: n[1], nz: n[2], box: best };
  }

  lineOfSight(a: Vec3, b: Vec3): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const L = Math.hypot(dx, dy, dz);
    if (L < 1e-4) return true;
    return this.raycast(a, { x: dx / L, y: dy / L, z: dz / L }, L) === null;
  }
}

/** slab test; returns t and normal axis encoded as ±1(x) ±2(y) ±3(z) */
export function rayBox(o: Vec3, d: Vec3, b: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }, maxT: number): { t: number; n: number } | null {
  let tmin = 0, tmax = maxT, n = 0;
  const axes: [number, number, number, number, number][] = [
    [o.x, d.x, b.minX, b.maxX, 1], [o.y, d.y, b.minY, b.maxY, 2], [o.z, d.z, b.minZ, b.maxZ, 3],
  ];
  for (const [oo, dd, mn, mx, ax] of axes) {
    if (Math.abs(dd) < 1e-9) {
      if (oo < mn || oo > mx) return null;
    } else {
      let t1 = (mn - oo) / dd, t2 = (mx - oo) / dd;
      let nn = -ax;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; nn = ax; }
      if (t1 > tmin) { tmin = t1; n = nn; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
  }
  if (n === 0) return null; // origin inside box
  return { t: tmin, n };
}
