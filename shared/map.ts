// "Bind" for BlockStrike — a blocky, original-geometry interpretation of Bind's two-lane,
// no-mid layout with two one-way teleporters. Authored on a 2 m tile grid.
// Orientation: north = -Z (defender side), south = +Z (attacker side), B = west, A = east.
import type { Box } from './collision';
import { Team } from './constants';

export const TILE = 2;
export const MAP_W = 48; // tiles
export const MAP_H = 44;
export const WALL_H = 7;
export const CEIL_H = 4.2;

export type FloorMat = 'sand' | 'stone' | 'tile' | 'wood' | 'metal' | 'grass';

interface Carve { x0: number; y0: number; x1: number; y1: number; name: string; floor: FloorMat; indoor?: boolean }

// Order matters for callout lookup: earlier = higher priority.
export const CARVES: Carve[] = [
  { x0: 23, y0: 19, x1: 25, y1: 20, name: 'B Exit (TP)', floor: 'metal', indoor: true },
  { x0: 42, y0: 29, x1: 45, y1: 32, name: 'A Exit (TP)', floor: 'metal', indoor: true },
  { x0: 41, y0: 30, x1: 41, y1: 31, name: 'A Exit (TP)', floor: 'metal', indoor: true },
  { x0: 31, y0: 21, x1: 32, y1: 23, name: 'A Cubby', floor: 'stone' },
  { x0: 27, y0: 23, x1: 27, y1: 24, name: 'A Short Teleporter', floor: 'metal', indoor: true },
  { x0: 0, y0: 30, x1: 0, y1: 31, name: 'B Long Teleporter', floor: 'metal', indoor: true },
  { x0: 38, y0: 3, x1: 39, y1: 4, name: 'A Tower', floor: 'stone' },
  { x0: 40, y0: 2, x1: 45, y1: 7, name: 'A Tower (Heaven)', floor: 'tile' },
  { x0: 33, y0: 1, x1: 37, y1: 6, name: 'A CT', floor: 'stone' },
  { x0: 35, y0: 7, x1: 37, y1: 7, name: 'A CT', floor: 'stone' },
  { x0: 30, y0: 1, x1: 32, y1: 2, name: 'A CT', floor: 'stone' },
  { x0: 30, y0: 5, x1: 31, y1: 14, name: 'Lamps (U-Hall)', floor: 'tile', indoor: true },
  { x0: 32, y0: 13, x1: 32, y1: 14, name: 'Lamps (U-Hall)', floor: 'tile', indoor: true },
  { x0: 33, y0: 8, x1: 45, y1: 18, name: 'A Site', floor: 'stone' },
  { x0: 40, y0: 19, x1: 42, y1: 19, name: 'Showers', floor: 'tile', indoor: true },
  { x0: 39, y0: 20, x1: 45, y1: 26, name: 'Showers', floor: 'tile', indoor: true },
  { x0: 39, y0: 27, x1: 40, y1: 27, name: 'Showers', floor: 'tile', indoor: true },
  { x0: 28, y0: 16, x1: 32, y1: 18, name: 'A Short', floor: 'stone' },
  { x0: 28, y0: 16, x1: 30, y1: 29, name: 'A Short', floor: 'stone' },
  { x0: 31, y0: 28, x1: 40, y1: 33, name: 'A Lobby', floor: 'sand' },
  { x0: 29, y0: 33, x1: 32, y1: 35, name: 'A Lobby', floor: 'sand' },
  { x0: 18, y0: 1, x1: 29, y1: 6, name: 'Defender Spawn', floor: 'stone' },
  { x0: 12, y0: 3, x1: 17, y1: 6, name: 'B Hall', floor: 'tile' },
  { x0: 17, y0: 12, x1: 22, y1: 18, name: 'Hookah', floor: 'wood', indoor: true },
  { x0: 4, y0: 7, x1: 14, y1: 17, name: 'B Site', floor: 'stone' },
  { x0: 1, y0: 15, x1: 5, y1: 19, name: 'B Elbow', floor: 'stone' },
  { x0: 1, y0: 20, x1: 7, y1: 24, name: 'Garden', floor: 'grass' },
  { x0: 1, y0: 25, x1: 4, y1: 33, name: 'B Long', floor: 'sand' },
  { x0: 19, y0: 19, x1: 20, y1: 20, name: 'B Short', floor: 'wood' },
  { x0: 14, y0: 21, x1: 24, y1: 26, name: 'B Short (Market)', floor: 'sand' },
  { x0: 14, y0: 27, x1: 16, y1: 27, name: 'B Lobby', floor: 'sand' },
  { x0: 5, y0: 28, x1: 16, y1: 33, name: 'B Lobby', floor: 'sand' },
  { x0: 17, y0: 30, x1: 23, y1: 34, name: 'Cave', floor: 'stone', indoor: true },
  { x0: 17, y0: 35, x1: 31, y1: 42, name: 'Attacker Spawn', floor: 'sand' },
];

// Walls with a window gap (tile coords). Sill 0.9 m, lintel 2.3 m.
export const WINDOWS = [
  { x0: 15, y0: 13, x1: 16, y1: 14, sill: 0.9, top: 2.3, name: 'B Window' },
];
// Doorways cut through the B site / Hookah wall
export const DOORS = [
  { x0: 15, y0: 16, x1: 16, y1: 16, name: 'Hookah Door' },
];

export interface Prop {
  x: number; z: number; w: number; d: number; h: number; y?: number;
  kind: 'crate' | 'crate_tall' | 'box' | 'barrel' | 'planter' | 'pillar' | 'cart' | 'stall' | 'couch' | 'divider' | 'rail' | 'step' | 'platform' | 'table';
}

const P = (tx: number, tz: number, w: number, d: number, h: number, kind: Prop['kind'], y = 0): Prop =>
  ({ x: tx * TILE, z: tz * TILE, w, d, h, kind, y });

/** Props in world meters (x,z = min corner). */
export const PROPS: Prop[] = [
  // ---- A Site
  P(36, 13, 3.4, 2.2, 2.1, 'cart'),              // "A truck"
  P(40, 10, 1.6, 1.6, 1.6, 'crate'),
  P(40.8, 10, 1.6, 1.6, 3.2, 'crate_tall'),
  P(44, 15.5, 1.6, 1.6, 1.6, 'crate'),
  P(34, 8.4, 1.6, 1.6, 3.2, 'crate_tall'),        // backsite stack
  P(38.6, 16.8, 1.2, 1.2, 1.1, 'box'),            // site default box
  P(33.2, 15.2, 1.2, 1.2, 1.1, 'box'),            // A short exit box
  P(42.6, 13, 0.9, 0.9, 1.0, 'barrel'),
  P(36.5, 8.3, 0.9, 0.9, 1.0, 'barrel'),
  // Heaven railing (leave east gap to drop)
  P(40, 7.8, 6.0, 0.25, 0.95, 'rail', 2.4),
  // ---- A CT / Tower
  P(34, 2, 1.6, 1.6, 1.6, 'crate'),
  P(44.5, 2.3, 1.4, 1.4, 1.2, 'box', 2.4),
  // ---- Lamps
  P(30.2, 9.2, 1.0, 1.0, 1.0, 'box'),
  // ---- A Short
  P(28.1, 19.5, 1.2, 1.2, 1.1, 'box'),
  P(29.2, 26.6, 1.6, 1.6, 1.6, 'crate'),
  // ---- Showers: stall dividers
  P(41, 21.2, 0.25, 2.6, 2.4, 'divider'),
  P(43, 21.2, 0.25, 2.6, 2.4, 'divider'),
  P(41, 24.4, 0.25, 2.6, 2.4, 'divider'),
  P(43, 24.4, 0.25, 2.6, 2.4, 'divider'),
  P(44.8, 22.6, 1.4, 1.4, 1.1, 'box'),
  // ---- A Lobby
  P(34.5, 29.2, 1.6, 1.6, 1.6, 'crate'),
  P(37.5, 31.6, 1.6, 1.6, 3.2, 'crate_tall'),
  P(32.2, 32.5, 0.9, 0.9, 1.0, 'barrel'),
  P(39.8, 28.5, 0.9, 0.9, 1.0, 'barrel'),
  // ---- A exit room
  P(44.8, 29.4, 1.2, 1.2, 1.1, 'box'),
  // ---- Defender spawn
  P(21, 2.5, 1.6, 1.6, 1.6, 'crate'),
  P(26, 1.5, 1.6, 1.6, 3.2, 'crate_tall'),
  P(24, 5.4, 3.2, 1.2, 1.0, 'stall'),
  // ---- B Hall
  P(14.4, 3.4, 1.2, 1.2, 1.1, 'box'),
  P(16.2, 5.6, 0.9, 0.9, 1.0, 'barrel'),
  // ---- B Site
  P(8, 11, 2.0, 2.0, 1.8, 'crate'),               // site center stack
  P(9, 11, 1.6, 1.6, 3.4, 'crate_tall'),
  P(12.6, 8.6, 1.6, 1.6, 1.6, 'crate'),           // hall-side box
  P(5, 8, 1.4, 1.4, 1.2, 'box'),                  // backsite
  P(11.4, 15.2, 1.6, 1.6, 1.6, 'crate'),          // window-side cover
  P(6.2, 14.6, 1.0, 1.0, 1.0, 'barrel'),
  P(4.6, 12.2, 0.9, 2.4, 0.9, 'planter'),
  // ---- B Elbow / Garden
  P(1.5, 16.4, 1.4, 1.4, 1.2, 'box'),
  P(2.0, 21.0, 1.8, 1.8, 0.8, 'planter'),
  P(5.2, 21.6, 2.4, 1.2, 0.8, 'planter'),
  P(3.2, 23.4, 1.8, 1.2, 0.8, 'planter'),
  // ---- B Long
  P(3.3, 27, 1.4, 1.6, 1.6, 'crate'),
  P(1.1, 25.4, 0.9, 0.9, 1.0, 'barrel'),
  P(1.1, 33.0, 0.9, 0.9, 1.0, 'barrel'),
  // ---- Hookah interior
  P(17.2, 12.4, 2.6, 0.9, 0.55, 'couch'),
  P(20.6, 13.4, 1.6, 1.2, 0.75, 'table'),
  P(21.6, 16.2, 0.9, 2.0, 0.55, 'couch'),
  // ---- Market (B short)
  P(15.5, 22.3, 2.8, 1.4, 1.0, 'stall'),
  P(21.2, 24.4, 2.8, 1.4, 1.0, 'stall'),
  P(17.8, 25.4, 1.6, 1.6, 1.6, 'crate'),
  P(23.4, 21.6, 0.9, 0.9, 1.0, 'barrel'),
  // ---- B Lobby
  P(8.5, 29.6, 1.6, 1.6, 1.6, 'crate'),
  P(12.8, 31.8, 1.6, 1.6, 3.2, 'crate_tall'),
  P(6.2, 32.6, 0.9, 0.9, 1.0, 'barrel'),
  // ---- Cave
  P(18, 31, 0.9, 0.9, 1.0, 'barrel'),
  P(22.2, 33.4, 1.2, 1.2, 1.1, 'box'),
  // ---- Attacker spawn
  P(17.15, 40.2, 3.4, 2.2, 2.1, 'cart'),
  P(27.5, 39.5, 1.6, 1.6, 1.6, 'crate'),
  P(24, 41.2, 1.6, 1.6, 3.2, 'crate_tall'),
];

// Heaven: raised block, plus stairs from A CT.
export const HEAVEN = { x0: 40, y0: 2, x1: 45, y1: 7, h: 2.4 };
export const STAIRS = { x0: 38, y0: 3, x1: 39, y1: 4, h: 2.4, steps: 8, dir: 'east' as const };

export interface Teleporter {
  id: string; name: string;
  // trigger AABB (world)
  minX: number; minZ: number; maxX: number; maxZ: number;
  exit: { x: number; y: number; z: number; yaw: number };
}
const tc = (t: number) => t * TILE + TILE / 2;
export const TELEPORTERS: Teleporter[] = [
  { id: 'tpA', name: 'A Short Teleporter', minX: 27 * TILE, maxX: 27 * TILE + 0.9, minZ: 23 * TILE + 0.3, maxZ: 25 * TILE - 0.3,
    exit: { x: tc(24), y: 0, z: tc(19) + 0.3, yaw: Math.PI } },
  { id: 'tpB', name: 'B Long Teleporter', minX: 0, maxX: 0.9, minZ: 30 * TILE + 0.3, maxZ: 32 * TILE - 0.3,
    exit: { x: tc(44), y: 0, z: tc(30) + 1, yaw: Math.PI / 2 } },
];

export interface Site { name: 'A' | 'B'; minX: number; minZ: number; maxX: number; maxZ: number; center: { x: number; z: number } }
const rectW = (x0: number, y0: number, x1: number, y1: number) => ({ minX: x0 * TILE, minZ: y0 * TILE, maxX: (x1 + 1) * TILE, maxZ: (y1 + 1) * TILE });
export const SITES: Site[] = [
  { name: 'A', ...rectW(35, 10, 42, 16), center: { x: 39 * TILE, z: 13.5 * TILE } },
  { name: 'B', ...rectW(5, 8, 12, 15), center: { x: 7 * TILE, z: 13.5 * TILE } },
];

export const SPAWN_RECTS: Record<Team, { minX: number; minZ: number; maxX: number; maxZ: number }> = {
  [Team.Attack]: rectW(17, 35, 31, 42),
  [Team.Defend]: rectW(18, 1, 29, 6),
};
export const SPAWN_POINTS: Record<Team, { x: number; z: number; yaw: number }[]> = {
  [Team.Attack]: [[20.5, 39], [23, 38.5], [26, 38], [29, 37.5], [22, 41.5]].map(([x, z]) => ({ x: x * TILE, z: z * TILE, yaw: 0 })),
  [Team.Defend]: [[19.5, 3.5], [22.5, 4], [25, 3.2], [28, 4], [23.5, 1.8]].map(([x, z]) => ({ x: x * TILE, z: z * TILE, yaw: Math.PI })),
};

export interface Zone { name: string; minX: number; minZ: number; maxX: number; maxZ: number }
export const ZONES: Zone[] = CARVES.map(c => ({ name: c.name, ...rectW(c.x0, c.y0, c.x1, c.y1) }));
export function calloutAt(x: number, z: number): string {
  for (const zn of ZONES) if (x >= zn.minX && x < zn.maxX && z >= zn.minZ && z < zn.maxZ) return zn.name;
  return '';
}
export function floorMatAt(x: number, z: number): FloorMat {
  for (const c of CARVES) {
    if (x >= c.x0 * TILE && x < (c.x1 + 1) * TILE && z >= c.y0 * TILE && z < (c.y1 + 1) * TILE) return c.floor;
  }
  return 'stone';
}

// ---- Tactical points for bots (tile coords → world) ----
export interface HoldSpot { x: number; z: number; lookX: number; lookZ: number; site: 'A' | 'B'; tag: string }
const H = (tx: number, tz: number, lx: number, lz: number, site: 'A' | 'B', tag: string): HoldSpot =>
  ({ x: tx * TILE, z: tz * TILE, lookX: lx * TILE, lookZ: lz * TILE, site, tag });
export const DEF_HOLDS: HoldSpot[] = [
  H(9.5, 9.5, 3, 18, 'B', 'B site / elbow'),
  H(13.5, 7.5, 15.5, 13.5, 'B', 'B hall / window'),
  H(7, 16, 3, 18.5, 'B', 'B elbow corner'),
  H(19.5, 14.5, 19.5, 20.5, 'B', 'hookah'),
  H(3, 16.2, 2.5, 26, 'B', 'B long watch'),
  H(42.5, 5, 38, 18, 'A', 'heaven'),
  H(38, 12, 31, 17, 'A', 'A short watch'),
  H(41.5, 14.5, 41, 20, 'A', 'showers watch'),
  H(44.5, 9.5, 34, 17.5, 'A', 'A backsite'),
  H(29, 18, 29, 26, 'A', 'A short deep'),
];
export const ATK_STAGING = {
  A: [H(29, 25, 29, 17, 'A', 'A short'), H(40, 25, 41, 19, 'A', 'showers'), H(35, 31, 29, 26, 'A', 'A lobby')],
  B: [H(2.5, 26, 3, 19, 'B', 'B long'), H(19.5, 22.5, 19.5, 18, 'B', 'B short'), H(10, 30, 3, 26, 'B', 'B lobby')],
};
export const SITE_ENTRIES = {
  A: [{ x: 32 * TILE, z: 17 * TILE }, { x: 41 * TILE, z: 19 * TILE }],
  B: [{ x: 4.5 * TILE, z: 17 * TILE }, { x: 18 * TILE, z: 16.5 * TILE }],
};
/** Smoke targets used by bots when executing on a site (block defender rotations / angles). */
export const EXEC_SMOKES = {
  A: [{ x: 42 * TILE, z: 7.2 * TILE }, { x: 32.5 * TILE, z: 13.5 * TILE }, { x: 36 * TILE, z: 7.5 * TILE }],
  B: [{ x: 13 * TILE, z: 6.8 * TILE }, { x: 7 * TILE, z: 8.5 * TILE }, { x: 12 * TILE, z: 14.5 * TILE }],
};
/** Places defenders retake from. */
export const RETAKE_STAGING = {
  A: [{ x: 35.5 * TILE, z: 4 * TILE }, { x: 31 * TILE, z: 10 * TILE }],
  B: [{ x: 15 * TILE, z: 4.5 * TILE }, { x: 19 * TILE, z: 15 * TILE }],
};

// ---- Decor descriptors (render only) ----
export interface Decor { kind: 'lamp' | 'plant' | 'awning' | 'banner' | 'arch' | 'rug' | 'palm' | 'tpframe' | 'pipe' | 'sign'; x: number; y: number; z: number; w?: number; d?: number; h?: number; rot?: number; color?: number; text?: string }
export const DECOR: Decor[] = [
  // Lamps along U-hall (it's called Lamps for a reason)
  ...[6, 8.5, 11, 13.5].map(t => ({ kind: 'lamp' as const, x: 31 * TILE, y: 3.6, z: t * TILE })),
  { kind: 'lamp', x: 19.5 * TILE, y: 3.6, z: 14 * TILE },
  { kind: 'lamp', x: 21 * TILE, y: 3.6, z: 17 * TILE },
  { kind: 'lamp', x: 42 * TILE, y: 3.6, z: 22 * TILE },
  { kind: 'lamp', x: 42 * TILE, y: 3.6, z: 25.5 * TILE },
  { kind: 'lamp', x: 20 * TILE, y: 3.6, z: 32 * TILE },
  // Palms & plants
  { kind: 'palm', x: 3 * TILE, y: 0.8, z: 22 * TILE },
  { kind: 'palm', x: 6 * TILE, y: 0.8, z: 22.2 * TILE },
  { kind: 'palm', x: 36.2 * TILE, y: 0, z: 33.4 * TILE },
  { kind: 'palm', x: 28.6 * TILE, y: 0, z: 2 * TILE },
  { kind: 'palm', x: 17.6 * TILE, y: 0, z: 41.4 * TILE },
  { kind: 'plant', x: 4 * TILE, y: 0.8, z: 24 * TILE },
  { kind: 'plant', x: 5 * TILE, y: 0.9, z: 13 * TILE },
  { kind: 'plant', x: 44.5 * TILE, y: 0, z: 18 * TILE },
  { kind: 'plant', x: 33.5 * TILE, y: 0, z: 1.5 * TILE },
  // Market awnings
  { kind: 'awning', x: 16.2 * TILE, y: 2.6, z: 22.6 * TILE, w: 4, d: 2.6, color: 0xc0392b },
  { kind: 'awning', x: 21.9 * TILE, y: 2.6, z: 24.7 * TILE, w: 4, d: 2.6, color: 0x2e86c1 },
  { kind: 'awning', x: 24.8 * TILE, y: 2.6, z: 5.7 * TILE, w: 4.2, d: 2.4, color: 0xd4ac0d },
  // Banners
  { kind: 'banner', x: 15 * TILE, y: 3.5, z: 7.02 * TILE, color: 0xb03a2e },
  { kind: 'banner', x: 45.98 * TILE, y: 3.5, z: 13 * TILE, rot: Math.PI / 2, color: 0x1f618d },
  // Arches over important entries
  { kind: 'arch', x: 32.5 * TILE, y: 0, z: 17 * TILE, w: 0.4, d: 6, h: 3.4 },
  { kind: 'arch', x: 4.5 * TILE, y: 0, z: 18 * TILE, w: 6, d: 0.4, h: 3.4 },
  // Rugs
  { kind: 'rug', x: 19.5 * TILE, y: 0.01, z: 15 * TILE, w: 5, d: 3, color: 0x922b21 },
  { kind: 'rug', x: 42 * TILE, y: 0.01, z: 4.5 * TILE, w: 4, d: 3, color: 0x1a5276 },
  // Teleporter frames
  { kind: 'tpframe', x: 27 * TILE + 0.15, y: 0, z: 24 * TILE, rot: Math.PI / 2 },
  { kind: 'tpframe', x: 0.15, y: 0, z: 31 * TILE, rot: Math.PI / 2 },
  // Callout signs
  { kind: 'sign', x: 29 * TILE, y: 2.6, z: 29.5 * TILE, text: 'A SHORT', rot: 0 },
  { kind: 'sign', x: 2.5 * TILE, y: 2.6, z: 33.9 * TILE, text: 'B LONG', rot: 0 },
  { kind: 'sign', x: 15 * TILE, y: 2.6, z: 27.1 * TILE, text: 'B SHORT', rot: 0 },
  { kind: 'sign', x: 39.5 * TILE, y: 2.6, z: 27.1 * TILE, text: 'SHOWERS', rot: 0 },
];

// ---------------------------------------------------------------------------
// Geometry generation
// ---------------------------------------------------------------------------
export interface MapData {
  boxes: Box[];          // collision boxes
  floors: { minX: number; minZ: number; maxX: number; maxZ: number; mat: FloorMat; indoor: boolean }[];
  ceilings: { minX: number; minZ: number; maxX: number; maxZ: number }[];
  open: Uint8Array;      // tile grid: 1 = carved floor
  windows: typeof WINDOWS;
}

let cached: MapData | null = null;

export function buildMap(): MapData {
  if (cached) return cached;
  const open = new Uint8Array(MAP_W * MAP_H);
  const idx = (x: number, y: number) => y * MAP_W + x;
  for (const c of CARVES) for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) open[idx(x, y)] = 1;
  for (const d of DOORS) for (let y = d.y0; y <= d.y1; y++) for (let x = d.x0; x <= d.x1; x++) open[idx(x, y)] = 1;
  const isWin = new Uint8Array(MAP_W * MAP_H);
  for (const w of WINDOWS) for (let y = w.y0; y <= w.y1; y++) for (let x = w.x0; x <= w.x1; x++) isWin[idx(x, y)] = 1;

  const boxes: Box[] = [];
  // floor slab
  boxes.push({ minX: -2, minY: -1, minZ: -2, maxX: MAP_W * TILE + 2, maxY: 0, maxZ: MAP_H * TILE + 2, mat: 'floor' });

  // greedy-merge solid tiles into wall boxes (windows handled separately)
  const used = new Uint8Array(MAP_W * MAP_H);
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    const i = idx(x, y);
    if (open[i] || used[i] || isWin[i]) continue;
    let w = 1;
    while (x + w < MAP_W && !open[idx(x + w, y)] && !used[idx(x + w, y)] && !isWin[idx(x + w, y)]) w++;
    let h = 1;
    outer: while (y + h < MAP_H) {
      for (let k = 0; k < w; k++) { const j = idx(x + k, y + h); if (open[j] || used[j] || isWin[j]) break outer; }
      h++;
    }
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) used[idx(xx, yy)] = 1;
    boxes.push({ minX: x * TILE, minY: 0, minZ: y * TILE, maxX: (x + w) * TILE, maxY: WALL_H, maxZ: (y + h) * TILE, mat: 'wall' });
  }
  for (const w of WINDOWS) {
    const b = { minX: w.x0 * TILE, minZ: w.y0 * TILE, maxX: (w.x1 + 1) * TILE, maxZ: (w.y1 + 1) * TILE };
    boxes.push({ ...b, minY: 0, maxY: w.sill, mat: 'wall' });
    boxes.push({ ...b, minY: w.top, maxY: WALL_H, mat: 'wall' });
  }
  // outer bounds (safety)
  const W = MAP_W * TILE, D = MAP_H * TILE;
  boxes.push({ minX: -4, minY: -1, minZ: -4, maxX: 0, maxY: 30, maxZ: D + 4, mat: 'wall' });
  boxes.push({ minX: W, minY: -1, minZ: -4, maxX: W + 4, maxY: 30, maxZ: D + 4, mat: 'wall' });
  boxes.push({ minX: -4, minY: -1, minZ: -4, maxX: W + 4, maxY: 30, maxZ: 0, mat: 'wall' });
  boxes.push({ minX: -4, minY: -1, minZ: D, maxX: W + 4, maxY: 30, maxZ: D + 4, mat: 'wall' });

  // Heaven platform
  boxes.push({ minX: HEAVEN.x0 * TILE, minY: 0, minZ: HEAVEN.y0 * TILE, maxX: (HEAVEN.x1 + 1) * TILE, maxY: HEAVEN.h, maxZ: (HEAVEN.y1 + 1) * TILE, mat: 'platform' });
  // Stairs rising east
  {
    const x0 = STAIRS.x0 * TILE, x1 = (STAIRS.x1 + 1) * TILE, z0 = STAIRS.y0 * TILE, z1 = (STAIRS.y1 + 1) * TILE;
    const n = STAIRS.steps, depth = (x1 - x0) / n, rise = STAIRS.h / n;
    for (let i = 0; i < n; i++) boxes.push({ minX: x0 + i * depth, minY: 0, minZ: z0, maxX: x1, maxY: rise * (i + 1), maxZ: z1, mat: 'step' });
  }
  // Props
  for (const p of PROPS) {
    const y = p.y ?? 0;
    boxes.push({ minX: p.x, minY: y, minZ: p.z, maxX: p.x + p.w, maxY: y + p.h, maxZ: p.z + p.d, mat: p.kind });
  }
  // Ceilings for indoor rooms
  const ceilings: MapData['ceilings'] = [];
  const floors: MapData['floors'] = [];
  for (const c of CARVES) {
    const r = { minX: c.x0 * TILE, minZ: c.y0 * TILE, maxX: (c.x1 + 1) * TILE, maxZ: (c.y1 + 1) * TILE };
    floors.push({ ...r, mat: c.floor, indoor: !!c.indoor });
    if (c.indoor) {
      ceilings.push(r);
      boxes.push({ ...r, minY: CEIL_H, maxY: CEIL_H + 0.4, mat: 'ceiling' });
    }
  }
  for (const d of DOORS) floors.push({ minX: d.x0 * TILE, minZ: d.y0 * TILE, maxX: (d.x1 + 1) * TILE, maxZ: (d.y1 + 1) * TILE, mat: 'wood', indoor: true });
  // door lintel
  for (const d of DOORS) boxes.push({ minX: d.x0 * TILE, minY: 2.6, minZ: d.y0 * TILE, maxX: (d.x1 + 1) * TILE, maxY: WALL_H, maxZ: (d.y1 + 1) * TILE, mat: 'wall' });

  cached = { boxes, floors, ceilings, open, windows: WINDOWS };
  return cached;
}

export const MAP_NAME = 'Bind';
export const MAP_SIZE = { w: MAP_W * TILE, d: MAP_H * TILE };
