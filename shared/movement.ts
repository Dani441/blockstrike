// Deterministic player movement used by client prediction, server simulation and bots.
import type { CollisionWorld } from './collision';
import {
  AIR_ACCEL, CROUCH_MULT, FRICTION, GRAVITY, GROUND_ACCEL, JUMP_VEL, PLAYER_CROUCH_HEIGHT, PLAYER_HALF_W, PLAYER_HEIGHT,
  RUN_SPEED, STEP_HEIGHT, WALK_MULT,
} from './constants';

export const BTN = {
  FIRE: 1, ADS: 2, JUMP: 4, WALK: 8, CROUCH: 16, RELOAD: 32, USE: 64, INSPECT: 128,
} as const;

export interface InputFrame {
  seq: number;
  mx: number;       // strafe -1..1 (right +)
  mz: number;       // forward -1..1 (forward +)
  yaw: number;
  pitch: number;
  btn: number;
  /** one-shot actions */
  slot?: number;    // weapon slot switch 1..3
  ab?: number;      // ability cast 1..4 (C,Q,E,X)
  drop?: boolean;
  rt?: number;      // client render time of remote entities (ms), lag compensation
}

export interface MoveState {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  onGround: boolean;
  crouch: number;   // 0..1 smoothed
  jumpHeld: boolean;
  dashT: number;    // seconds of dash remaining
  dashX: number; dashZ: number;
  jumpBuf?: number; // jump pressed recently (buffer, s)
  coyote?: number;  // grace time after walking off a ledge (s)
  landT?: number;   // post-landing slowdown remaining (s)
}

const JUMP_BUFFER = 0.12, COYOTE = 0.1, LAND_SLOW = 0.16, STOP_SPEED = 3.2;

export const DASH_SPEED = 19;
export const DASH_TIME = 0.22;
export const UPDRAFT_VEL = 11.5;

/** Movement abilities applied identically by client prediction and server. */
export function applyMoveAbility(s: MoveState, kind: 'dash' | 'updraft', inp: InputFrame) {
  if (kind === 'updraft') { s.vy = UPDRAFT_VEL; s.onGround = false; return; }
  const sy = Math.sin(inp.yaw), cy = Math.cos(inp.yaw);
  let wx = -sy * inp.mz + cy * inp.mx, wz = -cy * inp.mz - sy * inp.mx;
  const l = Math.hypot(wx, wz);
  if (l < 0.1) { wx = -sy; wz = -cy; } else { wx /= l; wz /= l; }
  s.dashT = DASH_TIME; s.dashX = wx; s.dashZ = wz;
}

export interface MoveOpts {
  speedMult: number;
  clamp?: { minX: number; minZ: number; maxX: number; maxZ: number } | null;
  frozen?: boolean;
}

export function playerHeight(crouch: number) {
  return PLAYER_HEIGHT - (PLAYER_HEIGHT - PLAYER_CROUCH_HEIGHT) * crouch;
}

export function stepMove(world: CollisionWorld, s: MoveState, inp: InputFrame, dt: number, o: MoveOpts) {
  const wantCrouch = (inp.btn & BTN.CROUCH) !== 0;
  // crouch transition (stand up only if there is headroom)
  if (wantCrouch) s.crouch = Math.min(1, s.crouch + dt * 8);
  else if (s.crouch > 0) {
    const nc = Math.max(0, s.crouch - dt * 8);
    const h = playerHeight(nc);
    if (!world.overlaps(s.x - PLAYER_HALF_W, s.y + 0.05, s.z - PLAYER_HALF_W, s.x + PLAYER_HALF_W, s.y + h, s.z + PLAYER_HALF_W)) s.crouch = nc;
  }
  const height = playerHeight(s.crouch);

  let mx = o.frozen ? 0 : inp.mx, mz = o.frozen ? 0 : inp.mz;
  const ml = Math.hypot(mx, mz);
  if (ml > 1) { mx /= ml; mz /= ml; }
  // world-space wish dir: forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw)
  const sy = Math.sin(inp.yaw), cy = Math.cos(inp.yaw);
  const wx = -sy * mz + cy * mx;
  const wz = -cy * mz - sy * mx;
  let speed = RUN_SPEED * o.speedMult;
  if (inp.btn & BTN.WALK) speed *= WALK_MULT;
  speed *= 1 - (1 - CROUCH_MULT) * s.crouch;          // smooth crouch slowdown
  if ((s.landT ?? 0) > 0) { s.landT = Math.max(0, s.landT! - dt); speed *= 0.72; }
  // jump buffer (press slightly before landing still jumps) + coyote time
  const jumpEdge = (inp.btn & BTN.JUMP) !== 0 && !s.jumpHeld;
  s.jumpBuf = jumpEdge ? JUMP_BUFFER : Math.max(0, (s.jumpBuf ?? 0) - dt);
  s.coyote = s.onGround ? COYOTE : Math.max(0, (s.coyote ?? 0) - dt);

  if (s.dashT > 0) {
    s.dashT = Math.max(0, s.dashT - dt);
    s.vx = s.dashX * DASH_SPEED; s.vz = s.dashZ * DASH_SPEED;
    if (s.vy < 0) s.vy = 0;
    if (s.dashT === 0) { s.vx *= 0.35; s.vz *= 0.35; }
  } else if (s.onGround) {
    // friction (with a stop-speed floor so releasing keys / counter-strafing stops crisply)
    const sp = Math.hypot(s.vx, s.vz);
    if (sp > 0) {
      const noInput = Math.abs(mx) < 0.05 && Math.abs(mz) < 0.05;
      const drop = (noInput ? Math.max(sp, STOP_SPEED) : sp) * FRICTION * dt;
      const ns = Math.max(0, sp - drop);
      s.vx *= ns / sp; s.vz *= ns / sp;
    }
    accelerate(s, wx, wz, speed, GROUND_ACCEL * speed, dt);
  } else {
    accelerate(s, wx, wz, speed, AIR_ACCEL * speed, dt);
    // no air-strafe speed gain beyond a small margin
    const sp = Math.hypot(s.vx, s.vz), cap = Math.max(speed * 1.08, s.dashT > 0 ? 99 : 0);
    if (sp > cap && cap > 0 && s.dashT <= 0) { s.vx *= cap / sp; s.vz *= cap / sp; }
  }
  if ((s.jumpBuf ?? 0) > 0 && (s.onGround || (s.coyote ?? 0) > 0) && s.vy <= 0.01 && !o.frozen && s.dashT <= 0) {
    s.vy = JUMP_VEL * (s.crouch > 0.5 ? 0.95 : 1);
    s.onGround = false; s.jumpBuf = 0; s.coyote = 0;
  }
  s.jumpHeld = (inp.btn & BTN.JUMP) !== 0;

  if (s.dashT <= 0) s.vy -= GRAVITY * dt;
  if (s.vy < -40) s.vy = -40;

  const r = world.move(s, PLAYER_HALF_W, height, s.vx * dt, s.vy * dt, s.vz * dt, STEP_HEIGHT, s.onGround);
  const wasAir = !s.onGround;
  const fallV = s.vy;
  if (r.hitY) {
    if (r.grounded) { s.onGround = true; s.vy = 0; if (wasAir && fallV < -5) s.landT = LAND_SLOW; }
    if (r.ceiling && s.vy > 0) s.vy = 0;
  } else {
    // still grounded if something is right below (walking down steps)
    const g = s.vy <= 0 ? world.groundCheck(s, PLAYER_HALF_W, s.onGround ? STEP_HEIGHT + 0.05 : 0.02) : null;
    if (g !== null) { s.y = g; s.vy = 0; s.onGround = true; } else s.onGround = false;
  }
  if (r.hitX) s.vx = 0;
  if (r.hitZ) s.vz = 0;

  if (o.clamp) {
    const c = o.clamp, m = PLAYER_HALF_W;
    if (s.x < c.minX + m) { s.x = c.minX + m; s.vx = 0; }
    if (s.x > c.maxX - m) { s.x = c.maxX - m; s.vx = 0; }
    if (s.z < c.minZ + m) { s.z = c.minZ + m; s.vz = 0; }
    if (s.z > c.maxZ - m) { s.z = c.maxZ - m; s.vz = 0; }
  }
  if (s.y < -5) { s.y = 1; s.vy = 0; }
}

function accelerate(s: MoveState, wx: number, wz: number, wishSpeed: number, accel: number, dt: number) {
  const wl = Math.hypot(wx, wz);
  if (wl < 1e-4) return;
  const dx = wx / wl, dz = wz / wl;
  const target = wishSpeed * Math.min(1, wl);
  const cur = s.vx * dx + s.vz * dz;
  const add = target - cur;
  if (add <= 0) return;
  const a = Math.min(accel * dt, add);
  s.vx += dx * a; s.vz += dz * a;
  // cap horizontal speed on ground-ish movement
  const sp = Math.hypot(s.vx, s.vz);
  if (sp > wishSpeed * 1.02 && s.onGround) { s.vx *= wishSpeed / sp; s.vz *= wishSpeed / sp; }
}
