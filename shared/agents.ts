// Original BlockStrike agents. Archetypes follow tactical-shooter roles; names, looks and kits are original.

export type AbilitySlot = 'C' | 'Q' | 'E' | 'X';
export const ABILITY_SLOTS: AbilitySlot[] = ['C', 'Q', 'E', 'X'];

export type AbilityKind =
  | 'flash' | 'smoke' | 'molly' | 'slow' | 'concuss' | 'concussLine' | 'recon' | 'sonar' | 'revealAll'
  | 'heal' | 'shieldAura' | 'trap' | 'alarm' | 'barrier' | 'dash' | 'updraft' | 'stim' | 'overdrive'
  | 'voltdarts' | 'fireline' | 'lockdown' | 'revive' | 'blast' | 'blackout' | 'toxic' | 'shockwave';

export interface AbilityDef {
  slot: AbilitySlot;
  name: string;
  desc: string;
  kind: AbilityKind;
  cost: number;          // credits per charge (0 = not buyable)
  maxCharges: number;
  freeCharges: number;   // granted each round
  ultPoints?: number;    // ultimates
  cooldown?: number;     // seconds to regain a free charge mid-round
  range?: number;        // max placement / throw distance
  radius?: number;
  duration?: number;
  power?: number;        // damage / heal amount
}

export type Role = 'Duelist' | 'Controller' | 'Initiator' | 'Sentinel';

export interface AgentDef {
  id: string;
  name: string;
  role: Role;
  bio: string;
  colors: { primary: number; secondary: number; skin: number; accent: number; hair: number };
  look: 'visor' | 'hood' | 'helmet' | 'cap' | 'mask' | 'goggles' | 'crown' | 'bandana';
  abilities: Record<AbilitySlot, AbilityDef>;
}

const A = (slot: AbilitySlot, name: string, kind: AbilityKind, desc: string, o: Partial<AbilityDef> = {}): AbilityDef =>
  ({ slot, name, kind, desc, cost: 0, maxCharges: 1, freeCharges: 0, ...o });

export const AGENTS: AgentDef[] = [
  {
    id: 'blitz', name: 'Blitz', role: 'Duelist', look: 'visor',
    bio: 'Ex-demolition runner who opens sites before the defenders finish blinking.',
    colors: { primary: 0xe74c3c, secondary: 0x2c2c2c, skin: 0xf0c27b, accent: 0xf1c40f, hair: 0x3b2314 },
    abilities: {
      C: A('C', 'Pop Flash', 'flash', 'Throw a fast-fuse flash that blinds anyone looking at it.', { cost: 250, maxCharges: 2, range: 18, duration: 1.6 }),
      Q: A('Q', 'Afterburn', 'molly', 'Lob a fire canister that burns the area.', { cost: 200, maxCharges: 1, range: 22, radius: 4, duration: 7, power: 60 }),
      E: A('E', 'Rush Stim', 'stim', 'Boost yourself and nearby allies: +12% speed, +15% fire rate.', { freeCharges: 1, radius: 8, duration: 8 }),
      X: A('X', 'Overdrive', 'overdrive', 'Enter overdrive: faster, quicker trigger, heal fully on each kill.', { ultPoints: 7, duration: 12 }),
    },
  },
  {
    id: 'kite', name: 'Kite', role: 'Duelist', look: 'goggles',
    bio: 'Skydiving courier who treats walls as suggestions.',
    colors: { primary: 0x5dade2, secondary: 0xecf0f1, skin: 0xe0ac69, accent: 0x154360, hair: 0xf7f9f9 },
    abilities: {
      C: A('C', 'Updraft', 'updraft', 'Launch yourself straight up.', { cost: 150, maxCharges: 2 }),
      Q: A('Q', 'Puff Cloud', 'smoke', 'Pop a short smoke at your aim point.', { cost: 200, maxCharges: 2, range: 20, radius: 3.2, duration: 6 }),
      E: A('E', 'Gust Dash', 'dash', 'Dash quickly in your movement direction.', { freeCharges: 1, cooldown: 0 }),
      X: A('X', 'Volt Darts', 'voltdarts', 'Equip five pinpoint darts. Lethal headshots.', { ultPoints: 7 }),
    },
  },
  {
    id: 'murk', name: 'Murk', role: 'Controller', look: 'hood',
    bio: 'Fog engineer who rewrites sightlines from the back of the map.',
    colors: { primary: 0x4a235a, secondary: 0x17202a, skin: 0x8d5524, accent: 0xa569bd, hair: 0x111111 },
    abilities: {
      C: A('C', 'Sinkhole', 'slow', 'Drop a field that slows anyone inside.', { cost: 150, maxCharges: 1, range: 30, radius: 4.5, duration: 6 }),
      Q: A('Q', 'Haze', 'smoke', 'Buy an extra long-range smoke.', { cost: 100, maxCharges: 1, range: 55, radius: 4.2, duration: 15 }),
      E: A('E', 'Eclipse', 'smoke', 'Deploy long-range smokes at your aim point.', { freeCharges: 2, maxCharges: 2, range: 55, radius: 4.2, duration: 15 }),
      X: A('X', 'Blackout', 'blackout', 'Blanket an entire area in a massive smoke.', { ultPoints: 7, range: 60, radius: 10, duration: 20 }),
    },
  },
  {
    id: 'cinder', name: 'Cinder', role: 'Controller', look: 'mask',
    bio: 'Chemical engineer who turns chokepoints into no-go zones.',
    colors: { primary: 0xd35400, secondary: 0x1c2833, skin: 0xc68642, accent: 0xf5b041, hair: 0x6e2c00 },
    abilities: {
      C: A('C', 'Bulwark', 'barrier', 'Raise a destructible wall at your aim point.', { cost: 300, maxCharges: 1, range: 18, duration: 25, power: 600 }),
      Q: A('Q', 'Molten Jar', 'molly', 'Throw a jar of molten slag that burns the area.', { cost: 250, maxCharges: 1, range: 22, radius: 4, duration: 7, power: 60 }),
      E: A('E', 'Toxic Cloud', 'toxic', 'A noxious smoke that slows anyone inside.', { freeCharges: 1, range: 40, radius: 4, duration: 13 }),
      X: A('X', 'Firestorm', 'fireline', 'Ignite a long line of fire in front of you.', { ultPoints: 7, range: 22, duration: 8, power: 70 }),
    },
  },
  {
    id: 'hawk', name: 'Hawk', role: 'Initiator', look: 'cap',
    bio: 'Wilderness tracker with a quiver full of sensors.',
    colors: { primary: 0x1e8449, secondary: 0x784212, skin: 0xf1c27d, accent: 0xd4ac0d, hair: 0x5d4037 },
    abilities: {
      C: A('C', 'Shock Bolt', 'blast', 'An electric bolt that bursts after a short delay.', { cost: 150, maxCharges: 2, range: 30, radius: 4, power: 70 }),
      Q: A('Q', 'Sonar Ping', 'sonar', 'Reveal enemies near you through walls.', { cost: 300, maxCharges: 1, radius: 18, duration: 3 }),
      E: A('E', 'Recon Dart', 'recon', 'Fire a dart that reveals enemies in its line of sight.', { freeCharges: 1, cooldown: 40, range: 40, radius: 24, duration: 3 }),
      X: A('X', 'Satellite Sweep', 'revealAll', 'Reveal every enemy on the map three times.', { ultPoints: 8, duration: 6 }),
    },
  },
  {
    id: 'nova', name: 'Nova', role: 'Initiator', look: 'crown',
    bio: 'Stage-lighting technician who weaponised the encore.',
    colors: { primary: 0xf4d03f, secondary: 0x212f3c, skin: 0x8d5524, accent: 0xff6fd8, hair: 0x1b1b1b },
    abilities: {
      C: A('C', 'Stun Grenade', 'concuss', 'Concuss enemies in an area: slowed and inaccurate.', { cost: 200, maxCharges: 1, range: 25, radius: 4.5, duration: 3 }),
      Q: A('Q', 'Starburst', 'flash', 'Throw a blinding flash.', { cost: 250, maxCharges: 2, range: 22, duration: 2.0 }),
      E: A('E', 'Faultline', 'concussLine', 'Send a shockwave along the ground that concusses enemies.', { freeCharges: 1, cooldown: 40, range: 18, duration: 3 }),
      X: A('X', 'Shockwave', 'shockwave', 'A massive cone blast that blinds and concusses.', { ultPoints: 7, range: 26, duration: 3.5 }),
    },
  },
  {
    id: 'bastion', name: 'Bastion', role: 'Sentinel', look: 'helmet',
    bio: 'Fortification specialist. Nobody flanks Bastion twice.',
    colors: { primary: 0x7f8c8d, secondary: 0x1a5276, skin: 0xffdbac, accent: 0x48c9b0, hair: 0x922b21 },
    abilities: {
      C: A('C', 'Tripwire', 'trap', 'Place a wire that reveals and slows enemies who cross it.', { cost: 200, maxCharges: 2, range: 8, radius: 2.2, duration: 3 }),
      Q: A('Q', 'Alarm Sensor', 'alarm', 'Place a sensor that reveals enemies nearby.', { cost: 100, maxCharges: 1, range: 8, radius: 6, duration: 4 }),
      E: A('E', 'Deploy Wall', 'barrier', 'Raise a reinforced cover wall.', { freeCharges: 1, range: 12, duration: 30, power: 800 }),
      X: A('X', 'Lockdown', 'lockdown', 'After a wind-up, detain enemies in a huge radius: no shooting, heavy slow.', { ultPoints: 7, radius: 14, duration: 6 }),
    },
  },
  {
    id: 'remedy', name: 'Remedy', role: 'Sentinel', look: 'bandana',
    bio: 'Field medic who keeps the squad on its feet — and back on them.',
    colors: { primary: 0xecf0f1, secondary: 0x16a085, skin: 0xc68642, accent: 0xe74c3c, hair: 0x2c3e50 },
    abilities: {
      C: A('C', 'Slow Orb', 'slow', 'Throw an orb that creates a slowing field.', { cost: 200, maxCharges: 2, range: 25, radius: 4, duration: 6 }),
      Q: A('Q', 'Aegis Field', 'shieldAura', 'Grant temporary shields to yourself and allies nearby.', { cost: 200, maxCharges: 1, radius: 8, duration: 12, power: 25 }),
      E: A('E', 'Mend', 'heal', 'Heal the ally you aim at (or yourself) over time.', { freeCharges: 1, cooldown: 35, range: 15, duration: 4, power: 60 }),
      X: A('X', 'Revival', 'revive', 'Bring a fallen ally back to life where they fell.', { ultPoints: 7, range: 6 }),
    },
  },
];

export const AGENT_MAP: Record<string, AgentDef> = Object.fromEntries(AGENTS.map(a => [a.id, a]));
export const ROLE_COLORS: Record<Role, string> = { Duelist: '#ff5b5b', Controller: '#a569bd', Initiator: '#2ecc71', Sentinel: '#48c9b0' };
