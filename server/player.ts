import type { BotDifficulty } from '../shared/constants';
import type { InputFrame, MoveState } from '../shared/movement';
import type { GunState } from '../shared/shooting';
import type { AbilitySlot } from '../shared/agents';
import type { S2C } from '../shared/protocol';

export interface Conn { send(msg: S2C): void; close?(): void }

export type HeldSlot = 'primary' | 'secondary' | 'melee' | 'ult';

export interface PStats { dmg: number; hs: number; shots: number; hits: number; plants: number; defuses: number; fb: number; score: number; bodyHits: number; legHits: number }

export class SPlayer {
  id: number;
  num: number;
  name: string;
  isBot: boolean;
  difficulty: BotDifficulty = 'normal';
  squad: 0 | 1 = 0;
  agent = 'blitz';
  conn: Conn | null = null;
  connected = true;
  token = '';

  ms: MoveState = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, onGround: true, crouch: 0, jumpHeld: false, dashT: 0, dashX: 0, dashZ: 0 };
  yaw = 0; pitch = 0;
  btn = 0;
  hp = 100; shield = 0; shieldType: 0 | 1 | 2 = 0; tempShield = 0; tempShieldEnd = 0;
  alive = false;
  credits = 800;
  primary = ''; secondary = 'classic';
  cur: HeldSlot = 'secondary';
  ammo: Record<string, { mag: number; res: number }> = {};
  gun: GunState = { shots: 0, recoilP: 0, recoilY: 0, lastShot: -10 };
  ptime = 0;
  nextFire = 0; reloadEnd = 0; reloading = false; equipEnd = 0; spin = 0; fireLatch = false; useLatch = false;
  charges: Record<AbilitySlot, number> = { C: 0, Q: 0, E: 0, X: 0 };
  boughtRound: Record<AbilitySlot, number> = { C: 0, Q: 0, E: 0, X: 0 };
  cd: Record<AbilitySlot, number> = { C: 0, Q: 0, E: 0, X: 0 };
  ult = 0;
  darts = 0;
  // status effects (server time, seconds)
  slowEnd = 0; slowAmt = 0; blindEnd = 0; blindMax = 0; concussEnd = 0; detainEnd = 0; stimEnd = 0; overdriveEnd = 0;
  healEnd = 0; healRate = 0;
  revealUntil = 0;
  inputQ: InputFrame[] = [];
  lastSeq = 0;
  lastFrame: InputFrame = { seq: 0, mx: 0, mz: 0, yaw: 0, pitch: 0, btn: 0 };
  hist: { t: number; x: number; y: number; z: number; h: number; a: boolean }[] = [];
  plantP = 0; defuseP = 0; planting = false; defusing = false; defuseHalf = false;
  tpCd = 0;
  kills = 0; deaths = 0; assists = 0;
  stats: PStats = { dmg: 0, hs: 0, shots: 0, hits: 0, plants: 0, defuses: 0, fb: 0, score: 0, bodyHits: 0, legHits: 0 };
  dmgFrom = new Map<number, number>();
  boughtItems: string[] = [];
  ping = 0;
  lastFoot = 0;
  deathTime = 0;
  deathX = 0; deathY = 0; deathZ = 0;
  disconnectedAt = 0;
  ads = false;
  sentFlash = 0;

  constructor(id: number, num: number, name: string, isBot: boolean) {
    this.id = id; this.num = num; this.name = name; this.isBot = isBot;
  }

  heldWeapon(): string {
    switch (this.cur) {
      case 'primary': return this.primary || 'knife';
      case 'secondary': return this.secondary || 'knife';
      case 'ult': return 'voltdarts';
      default: return 'knife';
    }
  }
}
