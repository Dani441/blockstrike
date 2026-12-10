// Navigation grid (1 m cells) + A* with teleporter links, used by bots.
import type { CollisionWorld } from '../../shared/collision';
import { MAP_SIZE, TELEPORTERS } from '../../shared/map';

export const NAV_CELL = 1;

export interface NavPoint { x: number; y: number; z: number; tp?: boolean }

export class NavGrid {
  w: number; h: number;
  walk: Uint8Array;
  height: Float32Array;
  tpExit: Int32Array;        // for teleporter trigger cells: index of exit cell, else -1
  private g: Float32Array; private f: Float32Array; private came: Int32Array; private closed: Uint32Array; private openStamp: Uint32Array;
  private stamp = 0;
  private heap: Int32Array; private heapN = 0;

  constructor(private world: CollisionWorld) {
    this.w = Math.ceil(MAP_SIZE.w / NAV_CELL);
    this.h = Math.ceil(MAP_SIZE.d / NAV_CELL);
    const n = this.w * this.h;
    this.walk = new Uint8Array(n);
    this.height = new Float32Array(n);
    this.tpExit = new Int32Array(n).fill(-1);
    this.g = new Float32Array(n); this.f = new Float32Array(n); this.came = new Int32Array(n);
    this.closed = new Uint32Array(n); this.openStamp = new Uint32Array(n); this.heap = new Int32Array(n * 2);
    this.build();
  }

  idx(cx: number, cz: number) { return cz * this.w + cx; }
  cellOf(x: number, z: number) { return { cx: Math.floor(x / NAV_CELL), cz: Math.floor(z / NAV_CELL) }; }
  center(i: number): NavPoint { const cx = i % this.w, cz = (i / this.w) | 0; return { x: (cx + 0.5) * NAV_CELL, y: this.height[i], z: (cz + 0.5) * NAV_CELL }; }

  private build() {
    const hw = 0.36;
    for (let cz = 0; cz < this.h; cz++) for (let cx = 0; cx < this.w; cx++) {
      const x = (cx + 0.5) * NAV_CELL, z = (cz + 0.5) * NAV_CELL;
      // candidate floor: highest surface below 3 m that has clearance
      let y = this.world.floorAt(x, z, 3.0);
      if (y < -50) continue;
      // reject standing on top of props higher than a step (bots path on the ground)
      const ok = !this.world.overlaps(x - hw, y + 0.02, z - hw, x + hw, y + 1.75, z + hw);
      if (!ok) {
        // try floor level instead (e.g. under a rail edge)
        y = this.world.floorAt(x, z, 0.5);
        if (this.world.overlaps(x - hw, y + 0.02, z - hw, x + hw, y + 1.75, z + hw)) continue;
      }
      const i = this.idx(cx, cz);
      this.walk[i] = 1; this.height[i] = y;
    }
    for (const tp of TELEPORTERS) {
      const ex = this.nearestWalkable(tp.exit.x, tp.exit.z);
      for (let cz = Math.floor(tp.minZ); cz < Math.ceil(tp.maxZ); cz++) for (let cx = Math.floor(tp.minX); cx <= Math.floor(tp.maxX); cx++) {
        const i = this.idx(cx, cz);
        if (this.walk[i] && ex >= 0) this.tpExit[i] = ex;
      }
    }
  }

  walkableAt(x: number, z: number) {
    const { cx, cz } = this.cellOf(x, z);
    if (cx < 0 || cz < 0 || cx >= this.w || cz >= this.h) return false;
    return this.walk[this.idx(cx, cz)] === 1;
  }

  nearestWalkable(x: number, z: number, maxR = 8): number {
    const { cx, cz } = this.cellOf(x, z);
    for (let r = 0; r <= maxR; r++) {
      let best = -1, bd = 1e9;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x2 = cx + dx, z2 = cz + dz;
        if (x2 < 0 || z2 < 0 || x2 >= this.w || z2 >= this.h) continue;
        const i = this.idx(x2, z2);
        if (!this.walk[i] || this.tpExit[i] >= 0) continue;
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  private canStep(a: number, b: number) {
    const dh = this.height[b] - this.height[a];
    return dh <= 0.55 && dh >= -3.2;
  }

  private push(i: number) {
    const H = this.heap, f = this.f;
    let k = this.heapN++;
    H[k] = i;
    while (k > 0) { const p = (k - 1) >> 1; if (f[H[p]] <= f[i]) break; H[k] = H[p]; H[p] = i; k = p; }
  }
  private pop(): number {
    const H = this.heap, f = this.f;
    const top = H[0];
    const last = H[--this.heapN];
    let k = 0;
    const n = this.heapN;
    if (n > 0) {
      H[0] = last;
      while (true) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < n && f[H[l]] < f[H[m]]) m = l;
        if (r < n && f[H[r]] < f[H[m]]) m = r;
        if (m === k) break;
        const t = H[k]; H[k] = H[m]; H[m] = t; k = m;
      }
    }
    return top;
  }

  /** A* from world pos to world pos. Returns smoothed waypoints or null. */
  findPath(sx: number, sz: number, tx: number, tz: number, avoidTP = false): NavPoint[] | null {
    const s = this.nearestWalkable(sx, sz, 3);
    const t = this.nearestWalkable(tx, tz, 6);
    if (s < 0 || t < 0) return null;
    if (s === t) return [this.center(t)];
    const W = this.w;
    this.stamp++;
    const st = this.stamp;
    this.heapN = 0;
    const tcx = t % W, tcz = (t / W) | 0;
    const hfun = (i: number) => { const dx = Math.abs(i % W - tcx), dz = Math.abs(((i / W) | 0) - tcz); return (dx + dz) + (1.4142 - 2) * Math.min(dx, dz); };
    this.g[s] = 0; this.f[s] = hfun(s); this.came[s] = -1; this.openStamp[s] = st;
    this.push(s);
    let found = false;
    let iter = 0;
    while (this.heapN > 0 && iter++ < 20000) {
      const c = this.pop();
      if (this.closed[c] === st) continue;
      this.closed[c] = st;
      if (c === t) { found = true; break; }
      // teleporter node: only neighbour is its exit
      if (this.tpExit[c] >= 0) {
        if (avoidTP) continue;
        const n = this.tpExit[c];
        const ng = this.g[c] + 3;
        if (this.closed[n] !== st && (this.openStamp[n] !== st || ng < this.g[n])) {
          this.g[n] = ng; this.f[n] = ng + hfun(n); this.came[n] = c; this.openStamp[n] = st; this.push(n);
        }
        continue;
      }
      const cx = c % W, cz = (c / W) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= this.h) continue;
        const n = nz * W + nx;
        if (!this.walk[n] || this.closed[n] === st) continue;
        if (dx && dz && (!this.walk[cz * W + nx] || !this.walk[nz * W + cx])) continue;
        if (!this.canStep(c, n)) continue;
        const cost = (dx && dz ? 1.4142 : 1) + (this.tpExit[n] >= 0 ? 0.5 : 0);
        const ng = this.g[c] + cost;
        if (this.openStamp[n] !== st || ng < this.g[n]) {
          this.g[n] = ng; this.f[n] = ng + hfun(n); this.came[n] = c; this.openStamp[n] = st; this.push(n);
        }
      }
    }
    if (!found) return null;
    const cells: number[] = [];
    for (let c = t; c >= 0; c = this.came[c]) cells.push(c);
    cells.reverse();
    return this.smooth(cells);
  }

  /** String-pull: keep a waypoint only when a straight walk to the next isn't clear. Teleport hops are kept. */
  private smooth(cells: number[]): NavPoint[] {
    const out: NavPoint[] = [];
    let i = 0;
    while (i < cells.length - 1) {
      let j = i + 1;
      // never smooth across a teleport hop
      for (let k = Math.min(cells.length - 1, i + 40); k > i + 1; k--) {
        let hop = false;
        for (let m = i; m < k; m++) if (this.tpExit[cells[m]] >= 0) { hop = true; break; }
        if (hop) continue;
        if (this.clearLine(cells[i], cells[k])) { j = k; break; }
      }
      const p = this.center(cells[j]);
      if (this.tpExit[cells[j]] >= 0) p.tp = true;
      out.push(p);
      if (this.tpExit[cells[j]] >= 0 && j + 1 < cells.length) {
        // next cell is the exit
        out.push(this.center(cells[j + 1]));
        i = j + 1;
        continue;
      }
      i = j;
    }
    return out;
  }

  clearLine(a: number, b: number) {
    const A = this.center(a), B = this.center(b);
    const dx = B.x - A.x, dz = B.z - A.z;
    const L = Math.hypot(dx, dz);
    const n = Math.ceil(L / 0.35);
    let prevH = A.y;
    for (let s = 1; s <= n; s++) {
      const x = A.x + (dx * s) / n, z = A.z + (dz * s) / n;
      // check a little to each side for clearance
      for (const [ox, oz] of [[0, 0], [0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25]]) {
        const { cx, cz } = this.cellOf(x + ox, z + oz);
        if (cx < 0 || cz < 0 || cx >= this.w || cz >= this.h) return false;
        const i = this.idx(cx, cz);
        if (!this.walk[i] || this.tpExit[i] >= 0) return false;
      }
      const { cx, cz } = this.cellOf(x, z);
      const h = this.height[this.idx(cx, cz)];
      if (h - prevH > 0.55 || prevH - h > 0.6) return false;
      prevH = h;
    }
    return true;
  }

  randomNear(x: number, z: number, r: number, rng = Math.random): NavPoint | null {
    for (let k = 0; k < 20; k++) {
      const a = rng() * Math.PI * 2, d = rng() * r;
      const i = this.nearestWalkable(x + Math.cos(a) * d, z + Math.sin(a) * d, 2);
      if (i >= 0) return this.center(i);
    }
    return null;
  }

  /** Reachability check between two points (for map validation). */
  reachable(ax: number, az: number, bx: number, bz: number) { return this.findPath(ax, az, bx, bz) !== null; }
}
