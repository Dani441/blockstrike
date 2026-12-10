// Weapon definitions. Stats approximate the reference game's published values; models, sounds and art are original.

export type WeaponCategory = 'Sidearm' | 'SMG' | 'Shotgun' | 'Rifle' | 'Sniper' | 'Heavy' | 'Melee' | 'Ability';
export type Slot = 'primary' | 'secondary' | 'melee';

export interface DamageTier { range: number; head: number; body: number; leg: number }

export interface WeaponDef {
  id: string;
  name: string;
  category: WeaponCategory;
  slot: Slot;
  cost: number;
  desc: string;
  damage: DamageTier[];          // ascending range limits; last tier applies beyond
  fireRate: number;              // shots per second
  auto: boolean;
  mag: number;
  reserve: number;
  reload: number;                // seconds
  equip: number;                 // seconds
  pellets?: number;
  moveMult: number;              // movement speed multiplier while held
  // spread in radians
  spreadBase: number;
  spreadMove: number;            // added at full run speed
  spreadAir: number;
  spreadBloom: number;           // added per consecutive shot
  spreadBloomMax: number;
  crouchMult: number;
  // recoil (radians)
  recoilV: number;               // vertical kick per shot
  recoilH: number;               // horizontal wander after recoilHStart shots
  recoilHStart: number;
  recoilMaxV: number;
  recoilRecover: number;         // rad/s recovery
  ads?: { zoom: number; spreadMult: number; moveMult: number; scope?: boolean; fireRateMult?: number };
  pen: 0 | 1 | 2 | 3;            // wall penetration (0 none, 1 low, 2 medium, 3 high)
  range: number;
  spinUp?: number;               // heavies: fire rate ramps from 0.75x over this many seconds
  meleeRange?: number;
  color: number;                 // accent colour for the blocky model
}

const deg = (d: number) => (d * Math.PI) / 180;

const W = (w: Partial<WeaponDef> & Pick<WeaponDef, 'id' | 'name' | 'category' | 'slot' | 'cost' | 'damage' | 'fireRate' | 'mag'>): WeaponDef => ({
  desc: '', auto: false, reserve: w.mag * 3, reload: 2.2, equip: 0.75, moveMult: 1,
  spreadBase: deg(0.4), spreadMove: deg(4), spreadAir: deg(8), spreadBloom: deg(0.3), spreadBloomMax: deg(3), crouchMult: 0.85,
  recoilV: deg(0.5), recoilH: deg(0.25), recoilHStart: 6, recoilMaxV: deg(6), recoilRecover: deg(14),
  pen: 2, range: 200, color: 0x888888, ...w,
});

export const WEAPONS: Record<string, WeaponDef> = {};
const add = (w: WeaponDef) => { WEAPONS[w.id] = w; };

// ---------------- Sidearms
add(W({ id: 'classic', name: 'Classic', category: 'Sidearm', slot: 'secondary', cost: 0, desc: 'Free, reliable sidearm. Accurate first shot.',
  damage: [{ range: 30, head: 78, body: 26, leg: 22 }, { range: 999, head: 66, body: 22, leg: 18 }],
  fireRate: 6.75, mag: 12, reserve: 36, reload: 1.75, equip: 0.75, spreadBase: deg(0.4), spreadMove: deg(1.6), recoilV: deg(0.9), pen: 1, color: 0x5d6d7e }));
add(W({ id: 'shorty', name: 'Shorty', category: 'Sidearm', slot: 'secondary', cost: 300, desc: 'Two-shell pocket shotgun. Devastating up close.',
  damage: [{ range: 7, head: 33, body: 11, leg: 9 }, { range: 15, head: 18, body: 6, leg: 5 }, { range: 999, head: 9, body: 3, leg: 2 }],
  fireRate: 3.33, mag: 2, reserve: 6, reload: 1.75, pellets: 15, spreadBase: deg(4), spreadMove: deg(0.5), spreadBloom: 0, recoilV: deg(2), pen: 1, range: 40, color: 0x7b241c }));
add(W({ id: 'frenzy', name: 'Frenzy', category: 'Sidearm', slot: 'secondary', cost: 450, auto: true, desc: 'Full-auto machine pistol.',
  damage: [{ range: 20, head: 78, body: 26, leg: 22 }, { range: 999, head: 63, body: 21, leg: 17 }],
  fireRate: 10, mag: 13, reserve: 39, reload: 1.5, spreadBase: deg(0.65), spreadMove: deg(1.4), spreadBloom: deg(0.55), recoilV: deg(0.8), pen: 1, color: 0x1f618d }));
add(W({ id: 'ghost', name: 'Ghost', category: 'Sidearm', slot: 'secondary', cost: 500, desc: 'Suppressed, precise pistol.',
  damage: [{ range: 30, head: 105, body: 30, leg: 25 }, { range: 999, head: 88, body: 25, leg: 21 }],
  fireRate: 6.75, mag: 15, reserve: 45, reload: 1.5, spreadBase: deg(0.3), spreadMove: deg(1.5), recoilV: deg(0.7), pen: 2, color: 0x283747 }));
add(W({ id: 'sheriff', name: 'Sheriff', category: 'Sidearm', slot: 'secondary', cost: 800, desc: 'Heavy revolver. One-tap headshots.',
  damage: [{ range: 30, head: 159, body: 55, leg: 46 }, { range: 999, head: 145, body: 50, leg: 42 }],
  fireRate: 4, mag: 6, reserve: 24, reload: 2.25, spreadBase: deg(0.25), spreadMove: deg(3), recoilV: deg(3.2), recoilRecover: deg(18), pen: 3, color: 0x6e2c00 }));
// ---------------- SMGs
add(W({ id: 'stinger', name: 'Stinger', category: 'SMG', slot: 'primary', cost: 1100, auto: true, desc: 'Fast-firing budget SMG.',
  damage: [{ range: 15, head: 67, body: 27, leg: 23 }, { range: 999, head: 62, body: 25, leg: 21 }],
  fireRate: 16, mag: 20, reserve: 60, reload: 2.25, spreadBase: deg(0.65), spreadMove: deg(1.2), spreadBloom: deg(0.35), recoilV: deg(0.55), pen: 1,
  ads: { zoom: 1.15, spreadMult: 0.7, moveMult: 0.76, fireRateMult: 0.25 }, color: 0x16a085 }));
add(W({ id: 'spectre', name: 'Spectre', category: 'SMG', slot: 'primary', cost: 1600, auto: true, desc: 'Silenced all-rounder SMG.',
  damage: [{ range: 20, head: 78, body: 26, leg: 22 }, { range: 999, head: 66, body: 22, leg: 18 }],
  fireRate: 13.33, mag: 30, reserve: 90, reload: 2.25, spreadBase: deg(0.4), spreadMove: deg(1.0), spreadBloom: deg(0.22), recoilV: deg(0.4), pen: 2,
  ads: { zoom: 1.15, spreadMult: 0.75, moveMult: 0.76 }, color: 0x2c3e50 }));
// ---------------- Shotguns
add(W({ id: 'bucky', name: 'Bucky', category: 'Shotgun', slot: 'primary', cost: 850, desc: 'Pump shotgun. Lethal at close range.',
  damage: [{ range: 8, head: 40, body: 20, leg: 17 }, { range: 12, head: 26, body: 13, leg: 11 }, { range: 999, head: 18, body: 9, leg: 7 }],
  fireRate: 1.1, mag: 5, reserve: 10, reload: 2.5, pellets: 15, moveMult: 0.95, spreadBase: deg(2.6), spreadMove: deg(0.4), spreadBloom: 0, recoilV: deg(3), pen: 1, range: 50, color: 0x784212 }));
add(W({ id: 'judge', name: 'Judge', category: 'Shotgun', slot: 'primary', cost: 1850, auto: true, desc: 'Automatic shotgun for close-quarters control.',
  damage: [{ range: 10, head: 34, body: 17, leg: 14 }, { range: 15, head: 26, body: 13, leg: 11 }, { range: 999, head: 20, body: 10, leg: 8 }],
  fireRate: 3.5, mag: 7, reserve: 21, reload: 2.2, pellets: 12, moveMult: 0.95, spreadBase: deg(2.25), spreadMove: deg(0.4), spreadBloom: 0, recoilV: deg(1.6), pen: 1, range: 50, color: 0x512e5f }));
// ---------------- Rifles
add(W({ id: 'bulldog', name: 'Bulldog', category: 'Rifle', slot: 'primary', cost: 2050, auto: true, desc: 'Budget rifle with burst-fire ADS.',
  damage: [{ range: 999, head: 115, body: 35, leg: 29 }], fireRate: 9.15, mag: 24, reserve: 72, reload: 2.5, moveMult: 0.95,
  spreadBase: deg(0.3), spreadMove: deg(4.5), spreadBloom: deg(0.3), recoilV: deg(0.6), ads: { zoom: 1.25, spreadMult: 0.6, moveMult: 0.76 }, color: 0x7d6608 }));
add(W({ id: 'guardian', name: 'Guardian', category: 'Rifle', slot: 'primary', cost: 2250, desc: 'Semi-auto marksman rifle.',
  damage: [{ range: 999, head: 195, body: 65, leg: 49 }], fireRate: 5.25, mag: 12, reserve: 36, reload: 2.5, moveMult: 0.9,
  spreadBase: deg(0.1), spreadMove: deg(5), spreadBloom: deg(0.6), recoilV: deg(1.2), pen: 3, ads: { zoom: 1.5, spreadMult: 0.5, moveMult: 0.76 }, color: 0x1b2631 }));
add(W({ id: 'phantom', name: 'Phantom', category: 'Rifle', slot: 'primary', cost: 2900, auto: true, desc: 'Silenced rifle. Gentle spray, falls off at range.',
  damage: [{ range: 15, head: 156, body: 39, leg: 33 }, { range: 30, head: 140, body: 35, leg: 29 }, { range: 999, head: 124, body: 31, leg: 26 }],
  fireRate: 11, mag: 30, reserve: 60, reload: 2.5, moveMult: 0.95, spreadBase: deg(0.2), spreadMove: deg(5), spreadBloom: deg(0.22), spreadBloomMax: deg(2.2),
  recoilV: deg(0.48), recoilH: deg(0.3), recoilHStart: 7, ads: { zoom: 1.25, spreadMult: 0.7, moveMult: 0.76 }, color: 0x34495e }));
add(W({ id: 'vandal', name: 'Vandal', category: 'Rifle', slot: 'primary', cost: 2900, auto: true, desc: 'Hard-hitting rifle. One-tap headshots at any range.',
  damage: [{ range: 999, head: 160, body: 40, leg: 34 }], fireRate: 9.75, mag: 25, reserve: 50, reload: 2.5, moveMult: 0.95,
  spreadBase: deg(0.25), spreadMove: deg(5), spreadBloom: deg(0.3), spreadBloomMax: deg(2.8), recoilV: deg(0.62), recoilH: deg(0.38), recoilHStart: 5,
  ads: { zoom: 1.25, spreadMult: 0.7, moveMult: 0.76 }, color: 0xa93226 }));
// ---------------- Snipers
add(W({ id: 'marshal', name: 'Marshal', category: 'Sniper', slot: 'primary', cost: 950, desc: 'Light bolt-action sniper. Fast and mobile.',
  damage: [{ range: 999, head: 202, body: 101, leg: 85 }], fireRate: 1.5, mag: 5, reserve: 10, reload: 2.5, moveMult: 0.95,
  spreadBase: deg(1.0), spreadMove: deg(6), spreadBloom: 0, recoilV: deg(2), pen: 2, ads: { zoom: 3.5, spreadMult: 0.0, moveMult: 0.6, scope: true }, color: 0x186a3b }));
add(W({ id: 'outlaw', name: 'Outlaw', category: 'Sniper', slot: 'primary', cost: 2400, desc: 'Double-barrel sniper. Two quick, heavy shots.',
  damage: [{ range: 999, head: 238, body: 140, leg: 119 }], fireRate: 2.75, mag: 2, reserve: 10, reload: 2.8, moveMult: 0.9,
  spreadBase: deg(1.5), spreadMove: deg(6), spreadBloom: 0, recoilV: deg(2.4), pen: 3, ads: { zoom: 3.5, spreadMult: 0.0, moveMult: 0.6, scope: true }, color: 0x6c3483 }));
add(W({ id: 'operator', name: 'Operator', category: 'Sniper', slot: 'primary', cost: 4700, desc: 'High-powered bolt-action. One-shot body kills.',
  damage: [{ range: 999, head: 255, body: 150, leg: 127 }], fireRate: 0.75, mag: 5, reserve: 10, reload: 3.7, equip: 1.3, moveMult: 0.85,
  spreadBase: deg(4), spreadMove: deg(8), spreadBloom: 0, recoilV: deg(3), pen: 3, ads: { zoom: 2.5, spreadMult: 0.0, moveMult: 0.5, scope: true }, color: 0x1c2833 }));
// ---------------- Heavies
add(W({ id: 'ares', name: 'Ares', category: 'Heavy', slot: 'primary', cost: 1600, auto: true, desc: 'Light machine gun. Spins up to high fire rate.',
  damage: [{ range: 30, head: 72, body: 30, leg: 25 }, { range: 999, head: 67, body: 28, leg: 23 }],
  fireRate: 13, mag: 50, reserve: 100, reload: 3.25, moveMult: 0.85, spinUp: 1.0, spreadBase: deg(1.0), spreadMove: deg(3), spreadBloom: deg(0.12), recoilV: deg(0.35), pen: 3,
  ads: { zoom: 1.25, spreadMult: 0.8, moveMult: 0.76 }, color: 0x4d5656 }));
add(W({ id: 'odin', name: 'Odin', category: 'Heavy', slot: 'primary', cost: 3200, auto: true, desc: 'Heavy machine gun. Wall-penetrating suppression.',
  damage: [{ range: 30, head: 95, body: 38, leg: 32 }, { range: 999, head: 79, body: 31, leg: 26 }],
  fireRate: 15.6, mag: 100, reserve: 200, reload: 5, equip: 1.25, moveMult: 0.85, spinUp: 1.2, spreadBase: deg(1.2), spreadMove: deg(3), spreadBloom: deg(0.1), recoilV: deg(0.32), pen: 3,
  ads: { zoom: 1.25, spreadMult: 0.75, moveMult: 0.76 }, color: 0x212f3d }));
// ---------------- Melee
add(W({ id: 'knife', name: 'Tactical Knife', category: 'Melee', slot: 'melee', cost: 0, desc: 'Always with you. Fastest movement.',
  damage: [{ range: 999, head: 50, body: 50, leg: 50 }], fireRate: 2.2, mag: 1, reserve: 0, reload: 0, equip: 0.5, meleeRange: 2.4,
  spreadBase: 0, spreadMove: 0, spreadAir: 0, spreadBloom: 0, recoilV: 0, recoilH: 0, pen: 0, range: 2.4, color: 0xaab7b8 }));
// ---------------- Ability weapon (Kite's ultimate)
add(W({ id: 'voltdarts', name: 'Volt Darts', category: 'Ability', slot: 'melee', cost: 0, desc: 'Five razor-accurate darts.',
  damage: [{ range: 999, head: 150, body: 55, leg: 45 }], fireRate: 3.3, mag: 5, reserve: 0, reload: 0, equip: 0.6,
  spreadBase: deg(0.05), spreadMove: deg(0.1), spreadAir: deg(0.2), spreadBloom: 0, recoilV: deg(0.8), pen: 1, color: 0x5dade2 }));

export const SHOP_ORDER: { cat: WeaponCategory; ids: string[] }[] = [
  { cat: 'Sidearm', ids: ['classic', 'shorty', 'frenzy', 'ghost', 'sheriff'] },
  { cat: 'SMG', ids: ['stinger', 'spectre'] },
  { cat: 'Shotgun', ids: ['bucky', 'judge'] },
  { cat: 'Rifle', ids: ['bulldog', 'guardian', 'phantom', 'vandal'] },
  { cat: 'Sniper', ids: ['marshal', 'outlaw', 'operator'] },
  { cat: 'Heavy', ids: ['ares', 'odin'] },
];

export function damageAt(w: WeaponDef, distance: number, zone: 'head' | 'body' | 'leg'): number {
  for (const t of w.damage) if (distance <= t.range) return t[zone];
  return w.damage[w.damage.length - 1][zone];
}

export const PEN_DEPTH = [0, 0.4, 1.0, 1.8];
