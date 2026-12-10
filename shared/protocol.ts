// Network protocol (JSON over WebSocket).
import type { BotDifficulty, GameMode, Team } from './constants';
import type { InputFrame } from './movement';
import type { AbilitySlot } from './agents';

export interface LobbySettings {
  mode: GameMode;
  botFill: boolean;
  botReplace: boolean;
  botDifficulty: BotDifficulty;
  maxBots: number;          // cap on bots added by fill (0..10)
  roundsToWin: number;      // custom
  friendlyFire: boolean;
}

export interface LobbyPlayer {
  id: number; name: string; team: Team; agent: string; isBot: boolean; connected: boolean; isHost: boolean; difficulty?: BotDifficulty;
}

export type C2S =
  | { t: 'hello'; name: string; token?: string }
  | { t: 'create'; settings?: Partial<LobbySettings>; practice?: boolean }
  | { t: 'join'; code: string }
  | { t: 'leave' }
  | { t: 'setTeam'; team: Team }
  | { t: 'setAgent'; agent: string }
  | { t: 'settings'; settings: Partial<LobbySettings> }
  | { t: 'start' }
  | { t: 'input'; frames: InputFrame[] }
  | { t: 'buy'; item: string }
  | { t: 'sell'; item: string }
  | { t: 'chat'; text: string }
  | { t: 'mark'; x: number; y: number; z: number; k: 'go' | 'enemy' | 'help' }
  | { t: 'ping'; c: number; r?: number }
  | { t: 'practice'; cmd: 'bots' | 'clearBots' | 'credits' | 'reset' | 'heal' | 'abilities' | 'dummy' }
  | { t: 'returnLobby' };

export interface PlayerSnap {
  id: number;
  x: number; y: number; z: number;
  yaw: number; pitch: number;
  c: number;               // crouch 0..1
  hp: number; sh: number;  // health, shield (+temp)
  a: boolean;              // alive
  w: string;               // weapon held
  tm: Team;
  ag: string;
  f: number;               // flags bitmask (see PF)
  vis: boolean;            // spotted by the receiving player's team (for enemies)
  k: number; d: number; as: number; cr: number; // kills deaths assists credits(teammates only, else -1)
  pw: string;              // primary weapon id (for scoreboard), '' none
  ping: number;
  ult: number;             // ult points (teammates)
}
export const PF = { PLANTING: 1, DEFUSING: 2, SPIKE: 4, RELOADING: 8, ADS: 16, WALK: 32, ONGROUND: 64, DETAINED: 128, TELEPORT: 256, OVERDRIVE: 512, BOT: 1024 };

export interface SelfSnap {
  seq: number;             // last processed input seq
  x: number; y: number; z: number; vx: number; vy: number; vz: number; og: boolean; c: number; jh: boolean;
  credits: number;
  slots: { primary: string; secondary: string };
  ammo: Record<string, { mag: number; res: number }>;
  cur: 'primary' | 'secondary' | 'melee';
  reloadEnd: number; equipEnd: number;  // server time
  charges: Record<AbilitySlot, number>;
  bought: Record<AbilitySlot, number>;
  cd: Record<AbilitySlot, number>;      // cooldown end time
  ult: number; ultMax: number;
  shieldType: 0 | 1 | 2;
  slow: number; blind: number; blindMax: number; concuss: number; detain: number; stim: number; overdrive: number;
  speedMult: number;
  boughtItems: string[];
  canBuy: boolean;
  darts: number;
  recoilP: number; recoilY: number; shots: number;
}

export interface EntSnap {
  id: number;
  k: 'smoke' | 'molly' | 'slow' | 'trap' | 'alarm' | 'barrier' | 'spike' | 'weapon' | 'dart' | 'heal' | 'lockdown' | 'corpse' | 'toxic' | 'blast' | 'fire';
  x: number; y: number; z: number;
  r?: number;              // radius
  e?: number;              // end time
  s?: number;              // start/arm time
  tm?: Team;
  o?: number;              // owner id
  w?: string;              // weapon id (dropped weapon) / misc string
  hp?: number;
  yaw?: number;
  sx?: number; sz?: number; sy?: number; // size for barriers
}

export interface RoundSnap {
  phase: 'warmup' | 'buy' | 'live' | 'planted' | 'end' | 'matchEnd';
  t: number;               // seconds remaining in phase
  num: number;
  score: [number, number]; // [attack-side team score, defend-side team score] by CURRENT side
  teamScore: [number, number]; // by original team index (team that started attack = 0)
  half: number;
  spike: { state: 'carried' | 'dropped' | 'planted' | 'defused' | 'detonated' | 'none'; x: number; y: number; z: number; carrier: number; site: string; plantT: number; defuseP: number; plantP: number };
}

export interface GameEvent {
  e: 'shot' | 'hit' | 'kill' | 'sound' | 'ability' | 'teleport' | 'round' | 'plant' | 'defuse' | 'detonate' | 'announce' | 'buy' | 'chat' | 'impact' | 'flash' | 'reveal' | 'damage' | 'heal' | 'revive' | 'matchEnd' | 'sideSwap' | 'pickup' | 'drop' | 'ping';
  [k: string]: any;
}

export interface MatchStats { id: number; name: string; team: Team; agent: string; k: number; d: number; a: number; dmg: number; hs: number; shots: number; hits: number; plants: number; defuses: number; acs: number; fb: number; isBot: boolean }

export type S2C =
  | { t: 'welcome'; id: number; token: string; build: string }
  | { t: 'lobby'; code: string; hostId: number; players: LobbyPlayer[]; settings: LobbySettings; inGame: boolean }
  | { t: 'left' }
  | { t: 'error'; msg: string }
  | { t: 'start'; mode: GameMode; you: number; mapSeed: number; serverTime: number; practice: boolean }
  | { t: 'snap'; st: number; you: SelfSnap | null; players: PlayerSnap[]; ents: EntSnap[]; round: RoundSnap; spectating?: number }
  | { t: 'ev'; list: GameEvent[] }
  | { t: 'pong'; c: number; s: number }
  | { t: 'end'; winner: number; stats: MatchStats[]; duration: number; mvp: number; score: [number, number] };
