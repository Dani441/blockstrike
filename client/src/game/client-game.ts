// In-match client: input, prediction/reconciliation, interpolation, rendering, effects, audio, HUD wiring.
import * as THREE from 'three';
import { CollisionWorld } from '../../../shared/collision';
import { buildMap, floorMatAt, TELEPORTERS, SITES, SPAWN_RECTS, calloutAt } from '../../../shared/map';
import { BTN, stepMove, applyMoveAbility, playerHeight, type InputFrame, type MoveState } from '../../../shared/movement';
import { EYE_CROUCH, EYE_HEIGHT, INPUT_DT, Team } from '../../../shared/constants';
import { WEAPONS } from '../../../shared/weapons';
import { AGENT_MAP, ABILITY_SLOTS } from '../../../shared/agents';
import { computeShot, recoverRecoil, shotSeed, rayHitPlayers, type GunState } from '../../../shared/shooting';
import { dirFromAngles, wrapAngle, clamp } from '../../../shared/math';
import type { EntSnap, GameEvent, PlayerSnap, RoundSnap, S2C, SelfSnap } from '../../../shared/protocol';
import { PF } from '../../../shared/protocol';
import { net } from '../net';
import { settings } from '../settings';
import { buildWorld, type WorldView } from './world';
import { Effects, EntityVisuals } from './effects';
import { buildCharacter, buildWeapon, setCharacterWeapon, animateCharacter, setOutline, type CharacterRig } from './models';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { audio } from './audio';
import type { Hud } from '../ui/hud';
import { TouchControls, isTouchDevice } from '../ui/touch';

interface Remote {
  id: number;
  snaps: (PlayerSnap & { st: number })[];
  rig: CharacterRig | null;
  agent: string;
  tag: THREE.Sprite | null;
  firing: number;
  animT: number;
  last: PlayerSnap;
  renderPos: THREE.Vector3;
  renderYaw: number; renderPitch: number; renderCrouch: number;
}

const INTERP_MS = 100;
const IMPACT_COLORS: Record<string, number> = { wall: 0xd9b77e, crate: 0xa06c3a, crate_tall: 0xa06c3a, box: 0xa06c3a, metal: 0x95a5a6, rail: 0xb7950b, barrel: 0x2e6f8e, platform: 0x2aa6a1, divider: 0x2aa6a1, step: 0xc2a985, floor: 0xd8bf8c, barrier: 0x5dade2, ceiling: 0x8a5a32, cart: 0x8a5a32, stall: 0x8a5a32 };

export class ClientGame {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  vmScene = new THREE.Scene();
  vmCamera: THREE.PerspectiveCamera;
  world: WorldView;
  fx: Effects;
  entVis: EntityVisuals;
  cw: CollisionWorld;
  myId: number;
  practice: boolean;
  running = true;
  raf = 0;

  // local state
  ms: MoveState = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, onGround: true, crouch: 0, jumpHeld: false, dashT: 0, dashX: 0, dashZ: 0 };
  yaw = 0; pitch = 0;
  seq = 0;
  pending: InputFrame[] = [];
  outbox: InputFrame[] = [];
  acc = 0;
  ptime = 0;
  smoothOff = new THREE.Vector3();
  you: SelfSnap | null = null;
  round: RoundSnap | null = null;
  ents: EntSnap[] = [];
  players = new Map<number, Remote>();
  me: PlayerSnap | null = null;
  serverOffset: number | null = null;
  lastSnapAt = 0;
  // weapon prediction
  cur: 'primary' | 'secondary' | 'melee' | 'ult' = 'secondary';
  ammo: Record<string, { mag: number; res: number }> = {};
  nextFire = 0; reloadEnd = 0; reloading = false; equipEnd = 0; spin = 0; fireLatch = false;
  gun: GunState = { shots: 0, recoilP: 0, recoilY: 0, lastShot: -10 };
  lastLocalShot = -10;
  ads = false; adsT = 0;
  inspectT = -10;
  tpCd = 0;
  darts = 0;
  // input
  keys = new Set<string>();
  tapped = new Set<string>();   // keys pressed since the last fixed step (so quick taps always register)
  mouseBtn = 0;
  mouseTap = 0;
  oneShot: { slot?: number; ab?: number; drop?: boolean } = {};
  locked = false;
  touchMode = false;
  touch: TouchControls | null = null;
  touchMove = { x: 0, z: 0 };
  uiBlocking = false;
  // viewmodel
  vmRoot = new THREE.Group();
  vmArms!: THREE.Group;
  vmWeapon: THREE.Object3D | null = null;
  vmWeaponId = '';
  vmMuzzle = new THREE.Object3D();
  vmKick = 0; vmBob = 0; vmSwayX = 0; vmSwayY = 0; vmEquip = 0;
  mouseDX = 0; mouseDY = 0;
  // camera fx
  blindUntil = 0; blindMax = 1;
  killStreak = 0; lastKillT = 0;
  spectate: number | null = null;
  deathCamUntil = 0; killerId = -1;
  fps = 0; fpsAcc = 0; fpsN = 0;
  lastFootLocal = 0;
  prevOnGround = true; prevVy = 0;
  clock = new THREE.Clock();
  t = 0;
  scopeOverlay = false;
  composer: EffectComposer | null = null;
  buyPhaseItems: string[] = [];
  insideSmoke = 0;
  hud: Hud;
  onExit: () => void;
  unsub: () => void;
  spikeTicking = false;
  lastPhase = '';
  pendingTeleportYaw: number | null = null;
  // camera feel
  camY: number | null = null; camDip = 0; bobT = 0; camRoll = 0; fovKick = 0;

  constructor(private container: HTMLElement, hud: Hud, start: Extract<S2C, { t: 'start' }>, onExit: () => void) {
    this.hud = hud;
    this.onExit = onExit;
    this.myId = start.you;
    this.practice = start.practice;
    const q = settings.quality;
    this.renderer = new THREE.WebGLRenderer({ antialias: q !== 'low', powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q === 'high' ? 2 : 1) * settings.renderScale);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = q !== 'low';
    this.renderer.shadowMap.type = q === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.renderer.autoClear = false;
    this.renderer.domElement.className = 'game-canvas';
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(this.hfovToV(settings.fov), window.innerWidth / window.innerHeight, 0.05, 600);
    this.vmCamera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.01, 10);
    this.world = buildWorld(this.scene, q, this.renderer);
    if (q === 'high') {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.32, 0.5, 0.88));
      this.composer.addPass(new OutputPass());
    }
    this.fx = new Effects(this.scene, this.world.textures, q);
    this.entVis = new EntityVisuals(this.scene, this.world.textures, q);
    this.cw = new CollisionWorld(buildMap().boxes);
    // viewmodel lighting
    this.vmScene.add(new THREE.HemisphereLight(0xfff4e0, 0x6b5a45, 2.0));
    this.vmScene.environment = this.scene.environment;
    const vl = new THREE.DirectionalLight(0xffffff, 1.6); vl.position.set(-1, 2, 1); this.vmScene.add(vl);
    this.vmScene.add(this.vmRoot);
    this.bindInput();
    this.touchMode = isTouchDevice();
    if (this.touchMode) this.touch = new TouchControls(container, this);
    window.addEventListener('resize', this.onResize);
    this.unsub = net.on(m => this.onMsg(m));
    audio.init();
    audio.startAmbient();
    this.loop();
  }

  hfovToV(h: number) {
    const aspect = window.innerWidth / window.innerHeight;
    return (2 * Math.atan(Math.tan((h * Math.PI) / 360) / aspect) * 180) / Math.PI;
  }

  onResize = () => {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer?.setSize(window.innerWidth, window.innerHeight);
    this.camera.aspect = this.vmCamera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix(); this.vmCamera.updateProjectionMatrix();
  };

  // ------------------------------------------------------------------ input
  private bindInput() {
    const c = this.renderer.domElement;
    c.addEventListener('click', () => { if (!this.uiBlocking) this.lock(); });
    document.addEventListener('pointerlockchange', this.onLockChange);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('contextmenu', this.preventCtx);
    window.addEventListener('blur', this.onBlur);
  }
  private unbindInput() {
    document.removeEventListener('pointerlockchange', this.onLockChange);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('mousedown', this.onMouseDown);
    document.removeEventListener('mouseup', this.onMouseUp);
    document.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('contextmenu', this.preventCtx);
    window.removeEventListener('blur', this.onBlur);
  }
  preventCtx = (e: Event) => { if (this.locked) e.preventDefault(); };
  onBlur = () => { this.keys.clear(); this.mouseBtn = 0; };
  lock() {
    if (this.touchMode) {
      this.locked = true;
      this.hud.showPause(false);
      const de = document.documentElement as any;
      if (!document.fullscreenElement && de.requestFullscreen) de.requestFullscreen({ navigationUI: 'hide' }).then(() => (screen.orientation as any)?.lock?.('landscape').catch(() => {})).catch(() => {});
      return;
    }
    const c = this.renderer.domElement as any;
    const plain = () => { try { const r2 = c.requestPointerLock(); if (r2?.catch) r2.catch(() => {}); } catch { /* needs a user gesture */ } };
    try { const r = c.requestPointerLock({ unadjustedMovement: true }); if (r?.catch) r.catch(plain); } catch { plain(); }
  }
  unlock() { if (this.touchMode) { this.locked = false; this.mouseBtn = 0; this.touchMove.x = this.touchMove.z = 0; return; } if (document.pointerLockElement) document.exitPointerLock(); }

  /** Mark the spot under the crosshair for teammates (enemy marker if aiming at a visible enemy). */
  sendPing() {
    if (!this.me?.a) return;
    const eye = this.eyePos();
    const d = dirFromAngles(this.yaw, this.pitch);
    let kind: 'go' | 'enemy' = 'go';
    let pt = { x: eye.x + d.x * 60, y: eye.y + d.y * 60, z: eye.z + d.z * 60 };
    const hit = this.cw.raycast(eye, d, 80);
    if (hit) pt = { x: eye.x + d.x * (hit.t - 0.2), y: eye.y + d.y * (hit.t - 0.2), z: eye.z + d.z * (hit.t - 0.2) };
    const targets = [...this.players.values()].filter(r => r.last.a && r.last.tm !== this.me!.tm).map(r => ({ id: r.id, x: r.renderPos.x, y: r.renderPos.y, z: r.renderPos.z, h: playerHeight(r.renderCrouch) }));
    const ph = rayHitPlayers(eye, d, hit ? hit.t : 80, targets, this.myId);
    if (ph) { kind = 'enemy'; const r = this.players.get(ph.id)!; pt = { x: r.renderPos.x, y: r.renderPos.y + 1, z: r.renderPos.z }; }
    net.send({ t: 'mark', ...pt, k: kind });
  }

  touchLook(dx: number, dy: number) {
    if (!this.locked) return;
    const zoom = this.currentZoom();
    const sens = 0.0042 * settings.touchSensitivity * (zoom > 1 ? settings.adsSensitivity / zoom : 1);
    this.yaw -= dx * sens;
    this.pitch = clamp(this.pitch - dy * sens * (settings.invertY ? -1 : 1), -1.5, 1.5);
    this.mouseDX += dx * 0.5; this.mouseDY += dy * 0.5;
  }

  /** Light touch aim assist: gently pulls toward a visible enemy close to the crosshair. */
  private aimAssist() {
    if (!this.touchMode || !settings.aimAssist || !this.me?.a) return;
    const eye = this.eyePos();
    let best: { dy: number; dp: number; e: number } | null = null;
    for (const r of this.players.values()) {
      const p = r.last;
      if (!p.a || p.tm === this.me.tm || !p.vis) continue;
      const tx = r.renderPos.x - eye.x, ty = r.renderPos.y + 1.2 - eye.y, tz = r.renderPos.z - eye.z;
      const d = Math.hypot(tx, ty, tz);
      if (d > 45 || d < 1) continue;
      const ay = Math.atan2(-tx, -tz), ap = Math.atan2(ty, Math.hypot(tx, tz));
      const dyw = wrapAngle(ay - this.yaw), dpt = ap - this.pitch;
      const err = Math.hypot(dyw, dpt);
      const cone = 0.09 + 0.5 / d;
      if (err > cone) continue;
      if (this.cw.raycast(eye, { x: tx / d, y: ty / d, z: tz / d }, d)) continue;
      if (!best || err < best.e) best = { dy: dyw, dp: dpt, e: err };
    }
    if (best) {
      const k = (this.mouseBtn & 1) ? 0.06 : 0.025;
      this.yaw += best.dy * k; this.pitch += best.dp * k;
    }
  }
  onLockChange = () => {
    this.locked = document.pointerLockElement === this.renderer.domElement;
    if (!this.locked) { this.mouseBtn = 0; if (!this.uiBlocking) this.hud.showPause(true); }
    else this.hud.showPause(false);
  };
  onMouseMove = (e: MouseEvent) => {
    if (!this.locked) return;
    const zoom = this.currentZoom();
    const sens = 0.0022 * settings.sensitivity * (zoom > 1 ? settings.adsSensitivity / zoom : 1);
    const dx = clamp(e.movementX, -300, 300), dy = clamp(e.movementY, -300, 300);
    this.yaw -= dx * sens;
    this.pitch -= dy * sens * (settings.invertY ? -1 : 1);
    this.pitch = clamp(this.pitch, -1.5, 1.5);
    this.mouseDX += dx; this.mouseDY += dy;
    if (this.spectate !== null && !this.me?.a) { /* spectating: mouse look ignored */ }
  };
  onMouseDown = (e: MouseEvent) => {
    if (!this.locked) return;
    const code = e.button === 0 ? 'Mouse0' : e.button === 2 ? 'Mouse2' : e.button === 1 ? 'Mouse1' : e.button === 3 ? 'Mouse3' : 'Mouse4';
    if (e.button === 0) { this.mouseBtn |= 1; this.mouseTap |= 1; }
    if (e.button === 2) { this.mouseBtn |= 2; this.mouseTap |= 2; }
    if (this.me && !this.me.a && e.button === 0) this.cycleSpectate(1);
    this.handleBound(code, true);
  };
  onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.mouseBtn &= ~1;
    if (e.button === 2) this.mouseBtn &= ~2;
    const code = e.button === 3 ? 'Mouse3' : e.button === 4 ? 'Mouse4' : '';
    if (code) this.keys.delete(code);
  };
  onKeyDown = (e: KeyboardEvent) => {
    if (this.hud.chatOpen) return;
    const K = settings.keys;
    if (e.code === 'Escape') {
      if (this.hud.buyOpen) { this.hud.toggleBuy(false); this.uiBlocking = false; this.lock(); e.preventDefault(); return; }
      return;
    }
    if (e.code === K.scoreboard) { e.preventDefault(); this.hud.showScoreboard(true); return; }
    if (e.code === K.chat || e.code === K.teamChat) {
      if (!this.locked && !this.hud.buyOpen) return;
      e.preventDefault();
      this.keys.clear();
      this.unlock();
      this.uiBlocking = true;
      this.hud.openChat(e.code === K.teamChat, (text, team) => {
        this.uiBlocking = false;
        if (text) net.send({ t: 'chat', text: (team ? '' : '') + text });
        this.lock();
      });
      return;
    }
    if (e.code === K.buy) {
      e.preventDefault();
      const open = !this.hud.buyOpen;
      if (open && !this.you?.canBuy) { this.hud.toast(this.round?.phase === 'buy' || this.practice ? 'Return to spawn to buy' : 'Buy phase is over'); audio.play('error'); return; }
      this.hud.toggleBuy(open);
      this.uiBlocking = open;
      if (open) this.unlock(); else this.lock();
      return;
    }
    if (!this.locked && !this.hud.buyOpen) return;
    if (['Space', 'Tab'].includes(e.code) || e.code.startsWith('Digit') || e.ctrlKey) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
    this.tapped.add(e.code);
    this.handleBound(e.code, true);
  };
  onKeyUp = (e: KeyboardEvent) => {
    if (e.code === settings.keys.scoreboard) this.hud.showScoreboard(false);
    this.keys.delete(e.code);
  };

  private handleBound(code: string, down: boolean) {
    if (!down) return;
    const K = settings.keys;
    if (this.me && !this.me.a) { if (code === K.jump) this.cycleSpectate(1); return; }
    if (code === K.primary) this.switchLocal('primary');
    else if (code === K.secondary) this.switchLocal('secondary');
    else if (code === K.melee) this.switchLocal('melee');
    else if (code === K.abilityC) this.castLocal(1);
    else if (code === K.abilityQ) this.castLocal(2);
    else if (code === K.abilityE) this.castLocal(3);
    else if (code === K.abilityX) this.castLocal(4);
    else if (code === K.drop) this.oneShot.drop = true;
    else if (code === K.reload) this.startReloadLocal();
    else if (code === K.ping || code === 'Mouse1') this.sendPing();
    else if (code === K.inspect) { this.inspectT = this.t; audio.play('inspect'); }
    if (code.startsWith('Mouse') && code !== 'Mouse0' && code !== 'Mouse2') this.keys.add(code);
  }

  private down(k: string) { return this.keys.has(k) || this.tapped.has(k); }

  // ------------------------------------------------------------------ local weapon prediction
  heldId(): string {
    if (this.cur === 'ult') return 'voltdarts';
    if (this.cur === 'primary') return this.you?.slots.primary || 'knife';
    if (this.cur === 'secondary') return this.you?.slots.secondary || 'knife';
    return 'knife';
  }
  switchLocal(slot: 'primary' | 'secondary' | 'melee') {
    if (!this.you) return;
    if (slot === 'primary' && !this.you.slots.primary) return;
    if (slot === 'secondary' && !this.you.slots.secondary) return;
    if (this.cur === slot) return;
    this.cur = slot;
    this.reloading = false;
    this.equipEnd = this.ptime + WEAPONS[this.heldId()].equip;
    this.vmEquip = 1;
    this.gun = { shots: 0, recoilP: 0, recoilY: 0, lastShot: -10 };
    this.oneShot.slot = slot === 'primary' ? 1 : slot === 'secondary' ? 2 : 3;
    audio.play('equip');
  }
  startReloadLocal() {
    if (this.cur !== 'primary' && this.cur !== 'secondary') return;
    const am = this.ammo[this.cur]; const w = WEAPONS[this.heldId()];
    if (!am || am.res <= 0 || am.mag >= w.mag || this.reloading) return;
    this.reloading = true; this.reloadEnd = this.ptime + w.reload;
    audio.play('reload', undefined, { w: w.id });
  }
  castLocal(n: number) {
    if (!this.you || !this.me?.a) return;
    const ag = AGENT_MAP[this.me.ag];
    const slot = ABILITY_SLOTS[n - 1];
    const a = ag.abilities[slot];
    const ready = slot === 'X' ? (this.you.ult >= this.you.ultMax || this.practice || (a.kind === 'voltdarts' && this.you.darts > 0)) : this.you.charges[slot] > 0;
    if (!ready) { audio.play('error'); return; }
    this.oneShot.ab = n;
    if (a.kind === 'voltdarts') { this.cur = 'ult'; this.darts = this.you.darts > 0 ? this.you.darts : 5; this.equipEnd = this.ptime + 0.6; this.vmEquip = 1; audio.play('ult'); }
  }

  private localFire(f: InputFrame) {
    const wid = this.heldId();
    const w = WEAPONS[wid];
    if (!w || !this.you || !this.round) return;
    const melee = w.category === 'Melee';
    if (this.ptime < this.equipEnd || this.ptime < this.nextFire || this.reloading) return;
    if (this.round.phase === 'buy' && !this.practice) return;
    if ((this.you.detain ?? 0) > 0) return;
    if (!w.auto && this.fireLatch && !melee) return;
    const am = melee ? null : this.cur === 'ult' ? { mag: this.darts, res: 0 } : this.ammo[this.cur];
    if (!melee && (!am || am.mag <= 0)) {
      if (!this.fireLatch) { if (am && am.res > 0) this.startReloadLocal(); else audio.play('dry'); }
      this.fireLatch = true;
      return;
    }
    this.fireLatch = true;
    let rate = w.fireRate;
    if (this.ads && w.ads?.fireRateMult) rate *= 1 - w.ads.fireRateMult;
    if (w.spinUp) { this.spin = Math.min(1, this.spin + INPUT_DT / w.spinUp); rate *= 0.6 + 0.4 * this.spin; }
    if ((this.you.stim ?? 0) > 0) rate *= 1.15;
    if ((this.you.overdrive ?? 0) > 0) rate *= 1.25;
    this.nextFire = this.ptime + 1 / rate;
    if (!melee) { if (this.cur === 'ult') this.darts--; else am!.mag--; }
    this.lastLocalShot = this.t;
    const eye = this.eyePos();
    const ctx = { speed: Math.hypot(this.ms.vx, this.ms.vz), onGround: this.ms.onGround, crouch: this.ms.crouch, ads: this.ads, concussed: (this.you.concuss ?? 0) > 0 };
    const dirs = melee ? [dirFromAngles(f.yaw, f.pitch)] : computeShot(w, this.gun, ctx, f.yaw, f.pitch, shotSeed(this.myId, f.seq, 0), this.ptime);
    // visuals
    this.vmKick = Math.min(1, this.vmKick + (w.category === 'Sniper' ? 1 : w.category === 'Sidearm' ? 0.6 : 0.4));
    const muzzle = this.muzzleWorld();
    if (melee) { audio.play('knife'); this.vmKick = 1; }
    else {
      audio.gun(wid, undefined, true);
      if (!(this.ads && w.ads?.scope)) this.fx.muzzle(muzzle, w.category === 'Sniper' || w.category === 'Heavy' ? 0.7 : 0.45);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      this.fx.shell(muzzle.x - right.x * 0.1, muzzle.y - 0.05, muzzle.z - right.z * 0.1, right.x, right.z);
    }
    const targets = [...this.players.values()].filter(r => r.last.a && r.id !== this.myId).map(r => ({ id: r.id, x: r.renderPos.x, y: r.renderPos.y, z: r.renderPos.z, h: playerHeight(r.renderCrouch) }));
    for (const d of dirs) {
      const range = melee ? (w.meleeRange ?? 2.4) : w.range;
      const hit = this.cw.raycast(eye, d, range);
      const wt = hit ? hit.t : range;
      const ph = rayHitPlayers(eye, d, wt, targets, this.myId);
      const t = ph ? ph.t : wt;
      const end = new THREE.Vector3(eye.x + d.x * t, eye.y + d.y * t, eye.z + d.z * t);
      if (!melee && Math.random() < (w.pellets ? 0.25 : 0.9)) this.fx.tracer(muzzle, end, wid === 'voltdarts' ? 0x5dade2 : 0xffe9a8);
      if (ph) this.fx.spray(end.x, end.y, end.z, -d.x, -d.y, -d.z, ph.zone === 'head' ? 8 : 4, ph.zone === 'head' ? 0xffd166 : 0xff5a5a, 2.5, 0.05, 0.35);
      if (!ph && hit) {
        this.fx.spray(end.x, end.y, end.z, hit.nx, hit.ny, hit.nz, melee ? 3 : 5, IMPACT_COLORS[hit.box.mat] ?? 0xcccccc, 3, 0.05, 0.45);
        if (!melee) this.fx.decal(end.x, end.y, end.z, hit.nx, hit.ny, hit.nz);
      }
    }
    if (am && am.mag <= 0 && am.res > 0 && this.cur !== 'ult') setTimeout(() => this.startReloadLocal(), 250);
  }

  eyePos() {
    return { x: this.ms.x + this.smoothOff.x, y: this.ms.y + this.smoothOff.y + (this.ms.crouch > 0.5 ? EYE_CROUCH : EYE_HEIGHT) - (EYE_HEIGHT - EYE_CROUCH) * (this.ms.crouch > 0.5 ? 0 : this.ms.crouch), z: this.ms.z + this.smoothOff.z };
  }
  muzzleWorld(): THREE.Vector3 {
    this.vmRoot.updateMatrixWorld(true);
    const p = new THREE.Vector3();
    this.vmMuzzle.getWorldPosition(p);
    // vm camera sits at origin: map to main camera space
    p.applyMatrix4(this.camera.matrixWorld);
    return p;
  }

  // ------------------------------------------------------------------ prediction step
  private moveOpts() {
    const w = WEAPONS[this.heldId()];
    let speedMult = (w?.moveMult ?? 1) * (this.you?.speedMult ?? 1);
    if (this.ads && w?.ads) speedMult *= w.ads.moveMult;
    const phase = this.round?.phase;
    const clampR = phase === 'buy' && !this.practice && this.me ? SPAWN_RECTS[this.me.tm] : null;
    let frozen = false;
    if (this.keys.has(settings.keys.use) && this.me && this.round) {
      const sp = this.round.spike;
      if (this.me.tm === Team.Attack && sp.carrier === this.myId && (phase === 'live' || this.practice) && this.ms.onGround && SITES.some(s => this.ms.x >= s.minX && this.ms.x <= s.maxX && this.ms.z >= s.minZ && this.ms.z <= s.maxZ)) frozen = true;
      if (this.me.tm === Team.Defend && sp.state === 'planted' && Math.hypot(this.ms.x - sp.x, this.ms.y - sp.y, this.ms.z - sp.z) < 1.9 && this.ms.onGround) frozen = true;
    }
    return { speedMult, clamp: clampR, frozen };
  }

  private simulateLocal(f: InputFrame, replay: boolean) {
    const ab = f.ab ? AGENT_MAP[this.me?.ag ?? 'blitz']?.abilities[ABILITY_SLOTS[f.ab - 1]] : null;
    if (ab && (ab.kind === 'dash' || ab.kind === 'updraft') && (f as any)._ok) applyMoveAbility(this.ms, ab.kind, f);
    stepMove(this.cw, this.ms, f, INPUT_DT, this.moveOpts());
    // predicted teleport
    if (!replay && this.tpCd <= this.t) {
      for (const tp of TELEPORTERS) {
        if (this.ms.x > tp.minX - 0.35 && this.ms.x < tp.maxX + 0.35 && this.ms.z > tp.minZ && this.ms.z < tp.maxZ && this.ms.y < 1.5) {
          this.ms.x = tp.exit.x; this.ms.y = tp.exit.y; this.ms.z = tp.exit.z;
          const spd = Math.hypot(this.ms.vx, this.ms.vz);
          this.ms.vx = -Math.sin(tp.exit.yaw) * spd * 0.5; this.ms.vz = -Math.cos(tp.exit.yaw) * spd * 0.5;
          this.yaw = tp.exit.yaw; f.yaw = tp.exit.yaw;
          this.tpCd = this.t + 1.0;
          this.smoothOff.set(0, 0, 0);
          this.hud.teleportFlash();
          audio.play('teleport');
          break;
        }
      }
    }
  }

  private fixedStep() {
    if (!this.me) return;
    const alive = this.me.a;
    let mx = 0, mz = 0, btn = 0;
    const K = settings.keys;
    const active = (this.locked || this.hud.buyOpen) && !this.hud.chatOpen && alive;
    if (active) {
      mx += this.touchMove.x; mz += this.touchMove.z;
      if (this.down(K.forward)) mz += 1;
      if (this.down(K.back)) mz -= 1;
      if (this.down(K.right)) mx += 1;
      if (this.down(K.left)) mx -= 1;
      if (this.down(K.jump)) btn |= BTN.JUMP;
      if (this.down(K.walk)) btn |= BTN.WALK;
      if (this.down(K.crouch)) btn |= BTN.CROUCH;
      if (this.down(K.use)) btn |= BTN.USE;
      if (this.down(K.reload)) btn |= BTN.RELOAD;
      if (this.locked && !this.hud.buyOpen) {
        if ((this.mouseBtn | this.mouseTap) & 1) btn |= BTN.FIRE;
        if ((this.mouseBtn | this.mouseTap) & 2) btn |= BTN.ADS;
      }
    }
    this.tapped.clear(); this.mouseTap = 0;
    if (active) this.aimAssist();
    const f: InputFrame = { seq: ++this.seq, mx, mz, yaw: this.yaw, pitch: this.pitch, btn };
    if (this.oneShot.slot) f.slot = this.oneShot.slot;
    if (this.oneShot.ab) {
      f.ab = this.oneShot.ab;
      const a = AGENT_MAP[this.me.ag]?.abilities[ABILITY_SLOTS[f.ab - 1]];
      if (a && (a.kind === 'dash' || a.kind === 'updraft')) (f as any)._ok = true;
    }
    if (this.oneShot.drop) f.drop = true;
    this.oneShot = {};
    f.rt = Math.round(this.serverNow() - INTERP_MS);
    this.ptime += INPUT_DT;
    if (alive) {
      const w = WEAPONS[this.heldId()];
      this.ads = (btn & BTN.ADS) !== 0 && !!w?.ads && !this.reloading && this.ptime >= this.equipEnd;
      const wasGround = this.ms.onGround, vyBefore = this.ms.vy;
      this.simulateLocal(f, false);
      // local sounds
      const sp = Math.hypot(this.ms.vx, this.ms.vz);
      if (this.ms.onGround && sp > 4.2 && !(btn & BTN.WALK) && this.ms.crouch < 0.5 && this.ptime - this.lastFootLocal > 0.36) {
        this.lastFootLocal = this.ptime;
        audio.step({ x: this.ms.x, y: this.ms.y, z: this.ms.z }, floorMatAt(this.ms.x, this.ms.z), true);
        if (settings.quality !== 'low') this.fx.burst(this.ms.x, this.ms.y + 0.05, this.ms.z, 2, 0xc8b08a, 0.8, 0.05, 0.4, 3, 0.4);
      }
      if (wasGround && !this.ms.onGround && this.ms.vy > 3) audio.play('jump');
      if (!wasGround && this.ms.onGround && vyBefore < -4) { audio.play('land'); this.vmKick += 0.3; this.camDip = Math.min(0.2, -vyBefore * 0.022); }
      // reload completion
      if (this.reloading && this.ptime >= this.reloadEnd) {
        this.reloading = false;
        const am = this.ammo[this.cur];
        if (am) { const need = w.mag - am.mag; const take = Math.min(need, am.res); am.mag += take; am.res -= take; }
      }
      if (btn & BTN.FIRE) this.localFire(f); else { this.fireLatch = false; if (w?.spinUp) this.spin = Math.max(0, this.spin - INPUT_DT * 2); }
      if (w) recoverRecoil(w, this.gun, this.ptime, INPUT_DT);
      this.pending.push(f);
      if (this.pending.length > 240) this.pending.shift();
    }
    this.outbox.push(f);
  }

  serverNow() { return performance.now() + (this.serverOffset ?? 0); }

  // ------------------------------------------------------------------ network
  onMsg(m: S2C) {
    if (m.t === 'snap') this.onSnap(m);
    else if (m.t === 'ev') for (const ev of m.list) this.onEvent(ev);
    else if (m.t === 'start') { this.myId = m.you; }
    else if (m.t === 'end') { this.hud.showPostMatch(m, this.myId); this.unlock(); this.uiBlocking = true; }
    else if (m.t === 'error') { if (performance.now() > this.hud.quietUntil) { this.hud.toast(m.msg); audio.play('error'); } }
  }

  onSnap(m: Extract<S2C, { t: 'snap' }>) {
    const now = performance.now();
    const sample = m.st - now;
    if (this.serverOffset === null || sample > this.serverOffset) this.serverOffset = sample;
    else this.serverOffset += (sample - this.serverOffset) * 0.02;
    this.lastSnapAt = now;
    this.round = m.round; this.ents = m.ents;
    const seen = new Set<number>();
    for (const p of m.players) {
      seen.add(p.id);
      if (p.id === this.myId) { this.me = p; continue; }
      let r = this.players.get(p.id);
      if (!r) {
        r = { id: p.id, snaps: [], rig: null, agent: '', tag: null, firing: 0, animT: Math.random() * 10, last: p, renderPos: new THREE.Vector3(p.x, p.y, p.z), renderYaw: p.yaw, renderPitch: p.pitch, renderCrouch: p.c };
        this.players.set(p.id, r);
      }
      r.snaps.push({ ...p, st: m.st });
      if (r.snaps.length > 30) r.snaps.shift();
      r.last = p;
      if (r.agent !== p.ag || !r.rig) this.rebuildRig(r, p);
      const enemy = !!this.me && p.tm !== this.me.tm;
      if (r.rig && (r as any).enemy !== enemy) { (r as any).enemy = enemy; setOutline(r.rig, enemy ? 0xff3348 : null); }
    }
    for (const [id, r] of this.players) if (!seen.has(id)) { if (r.rig) this.scene.remove(r.rig.root); if (r.tag) this.scene.remove(r.tag); this.players.delete(id); }
    // self reconciliation
    const y = m.you;
    if (y) {
      const firstSnap = !this.you;
      const prevAlive = this.you ? true : false;
      this.you = y;
      void prevAlive;
      // ammo / loadout sync (avoid fighting local prediction while shooting)
      if (this.t - this.lastLocalShot > 0.35 && !this.reloading) this.ammo = JSON.parse(JSON.stringify(y.ammo));
      for (const k of Object.keys(y.ammo)) if (!this.ammo[k]) this.ammo[k] = { ...y.ammo[k] };
      for (const k of Object.keys(this.ammo)) if (!y.ammo[k]) delete this.ammo[k];
      const serverCur = (y as any).heldUlt ? 'ult' : y.cur;
      if (firstSnap || (this.t - this.lastLocalShot > 0.6 && serverCur !== this.cur && this.ptime > this.equipEnd + 0.5)) { this.cur = serverCur as any; }
      if (this.cur === 'primary' && !y.slots.primary) this.cur = y.slots.secondary ? 'secondary' : 'melee';
      if (this.cur === 'ult' && !(y as any).heldUlt && y.darts <= 0 && this.t - this.lastLocalShot > 0.5) this.cur = y.slots.primary ? 'primary' : 'secondary';
      if (y.darts !== undefined && this.t - this.lastLocalShot > 0.5) this.darts = y.darts;
      if (y.reloadEnd <= 0 && this.reloading && this.ptime > this.reloadEnd + 0.3) this.reloading = false;
      // movement reconciliation
      const before = new THREE.Vector3(this.ms.x, this.ms.y, this.ms.z);
      this.ms.x = y.x; this.ms.y = y.y; this.ms.z = y.z; this.ms.vx = y.vx; this.ms.vy = y.vy; this.ms.vz = y.vz;
      this.ms.onGround = y.og; this.ms.crouch = y.c; this.ms.jumpHeld = y.jh;
      this.ms.jumpBuf = (y as any).jb ?? 0; this.ms.coyote = (y as any).cy ?? 0; this.ms.landT = (y as any).lt ?? 0;
      this.ms.dashT = (y as any).dashT ?? 0; this.ms.dashX = (y as any).dashX ?? 0; this.ms.dashZ = (y as any).dashZ ?? 0;
      this.pending = this.pending.filter(f => f.seq > y.seq);
      for (const f of this.pending) this.simulateLocal(f, true);
      const after = new THREE.Vector3(this.ms.x, this.ms.y, this.ms.z);
      const err = before.clone().sub(after);
      if (err.length() > 2.5 || firstSnap) this.smoothOff.set(0, 0, 0);
      else this.smoothOff.add(err);
      if (firstSnap) { this.yaw = this.me?.yaw ?? 0; this.pitch = 0; }
    }
    if (this.round?.phase === 'buy' && this.you) this.buyPhaseItems = [...this.you.boughtItems];
    // round / phase transitions
    if (this.round && this.round.phase !== this.lastPhase) this.onPhase(this.lastPhase, this.round.phase);
  }

  onPhase(prev: string, phase: string) {
    this.lastPhase = phase;
    if (phase === 'buy') {
      // new round: snap to server spawn & reset local weapon state
      this.pending = []; this.smoothOff.set(0, 0, 0);
      if (this.me) this.yaw = this.me.yaw;
      this.pitch = 0;
      this.reloading = false; this.gun = { shots: 0, recoilP: 0, recoilY: 0, lastShot: -10 };
      this.spectate = null;
      this.blindUntil = 0;
      this.hud.hideDeath();
      this.touch?.reset();
      this.fx.particles = [];
      audio.stopSpikeTick(); this.spikeTicking = false;
      if (!this.practice) this.hud.announce(`ROUND ${this.round?.num}`, 'BUY PHASE', '#f4d03f');
      this.world.spawnBarriers.visible = !this.practice;
    }
    if (phase === 'live' && prev === 'buy') this.hud.rememberBuys(this.buyPhaseItems);
    if (phase === 'live' && prev === 'buy' && this.me && !this.practice) {
      const atk = this.me.tm === Team.Attack;
      this.hud.announce(atk ? 'ATTACK' : 'DEFEND', atk ? (this.round?.spike.carrier === this.myId ? 'YOU CARRY THE SPIKE — PLANT ON A OR B' : 'PLANT THE SPIKE ON A OR B') : 'STOP THE SPIKE PLANT', atk ? '#ff5b5b' : '#3dc9ff', 2.5);
    }
    if (phase === 'live') { this.world.spawnBarriers.visible = false; if (prev === 'buy' && this.hud.buyOpen) { this.hud.toggleBuy(false); this.uiBlocking = false; this.lock(); } }
    if (phase === 'planted' && !this.spikeTicking) {
      this.spikeTicking = true;
      audio.startSpikeTick(() => this.round && this.round.spike.state === 'planted' ? { x: this.round.spike.x, y: this.round.spike.y + 0.3, z: this.round.spike.z } : null, () => this.round?.spike.plantT ?? 0);
    }
    if (phase !== 'planted') { audio.stopSpikeTick(); this.spikeTicking = false; }
  }

  onEvent(ev: GameEvent) {
    const self = ev.id === this.myId;
    switch (ev.e) {
      case 'shot': {
        if (self) return;
        const r = this.players.get(ev.id);
        const o = new THREE.Vector3(ev.o[0], ev.o[1], ev.o[2]);
        let muzzle = o.clone();
        if (r?.rig?.weapon) { r.rig.weapon.updateMatrixWorld(true); muzzle = new THREE.Vector3(0, 0.04, -0.7).applyMatrix4(r.rig.weapon.matrixWorld); }
        if (r) r.firing = 1;
        const w = WEAPONS[ev.w];
        if (w?.category !== 'Melee') {
          this.fx.muzzle(muzzle, 0.5, settings.quality !== 'low');
          for (const e of ev.ends as number[][]) if (Math.random() < (w?.pellets ? 0.2 : 0.8)) this.fx.tracer(muzzle, new THREE.Vector3(e[0], e[1], e[2]), ev.w === 'voltdarts' ? 0x5dade2 : 0xffd27a);
          audio.gun(ev.w, { x: o.x, y: o.y, z: o.z });
          // near-miss whizz → slight shake
          const eye = this.eyePos();
          for (const e of ev.ends as number[][]) { const dd = Math.hypot(e[0] - eye.x, e[1] - eye.y, e[2] - eye.z); if (dd < 2) this.fx.shake = Math.max(this.fx.shake, 0.15); }
        } else audio.play('knife', { x: o.x, y: o.y, z: o.z });
        break;
      }
      case 'impact': {
        if (self) return;
        this.fx.spray(ev.x, ev.y, ev.z, ev.n[0], ev.n[1], ev.n[2], 4, IMPACT_COLORS[ev.m] ?? 0xcccccc, 3, 0.05, 0.4);
        this.fx.decal(ev.x, ev.y, ev.z, ev.n[0], ev.n[1], ev.n[2]);
        break;
      }
      case 'hit': {
        this.hud.hitmarker(ev.zone === 'head', ev.kill);
        audio.play(ev.zone === 'head' ? 'headshot' : 'hit');
        break;
      }
      case 'damage': {
        this.fx.shake = Math.max(this.fx.shake, 0.25);
        audio.play('damage');
        if (ev.from) {
          const ang = Math.atan2(-(ev.from[0] - this.ms.x), -(ev.from[1] - this.ms.z));
          this.hud.damageIndicator(wrapAngle(ang - this.yaw));
        }
        this.hud.damageFlash();
        break;
      }
      case 'kill': {
        const k = ev.k >= 0 ? this.nameOf(ev.k) : null;
        const v = this.nameOf(ev.v);
        this.hud.killfeed(k, v, ev.w, ev.hs, ev.wb, this.teamOf(ev.k), this.teamOf(ev.v), ev.k === this.myId || ev.v === this.myId);
        const vr = this.players.get(ev.v);
        const vp = vr ? vr.renderPos : new THREE.Vector3(this.ms.x, this.ms.y, this.ms.z);
        const col = AGENT_MAP[vr?.agent ?? this.me?.ag ?? 'blitz']?.colors.primary ?? 0xffffff;
        this.fx.burst(vp.x, vp.y + 1, vp.z, settings.quality === 'low' ? 14 : 34, col, 4, 0.12, 1.2, 10);
        if (ev.k === this.myId && ev.v !== this.myId) {
          if (this.t - this.lastKillT < 6) this.killStreak++; else this.killStreak = 1;
          this.lastKillT = this.t;
          audio.play('kill', undefined, { n: this.killStreak });
          this.hud.killBanner(v, this.killStreak, ev.hs);
        }
        if (ev.v === this.myId) {
          audio.play('death');
          this.killerId = ev.k;
          this.deathCamUntil = this.t + 2.5;
          this.hud.showDeath(ev.k >= 0 ? this.players.get(ev.k)?.last ?? null : null, ev.w, k);
          if (this.hud.buyOpen) { this.hud.toggleBuy(false); this.uiBlocking = false; }
        }
        break;
      }
      case 'sound': {
        if (self && ['step', 'jump', 'land', 'equip', 'reload', 'teleport'].includes(ev.s)) return;
        const pos = ev.x !== undefined ? { x: ev.x, y: ev.y, z: ev.z } : undefined;
        if (ev.s === 'step') {
          audio.step(pos!, floorMatAt(ev.x, ev.z));
          const r = this.players.get(ev.id);
          if (r && settings.quality !== 'low') this.fx.burst(ev.x, ev.y + 0.05, ev.z, 2, 0xc8b08a, 0.8, 0.05, 0.4, 3, 0.4);
        } else if (ev.s === 'reload') audio.play('reload', pos, { w: ev.w });
        else audio.play(ev.s, pos);
        break;
      }
      case 'teleport': {
        const p = { x: ev.x, y: ev.y + 1, z: ev.z };
        this.fx.burst(p.x, p.y, p.z, 20, 0x5dade2, 3, 0.08, 0.7, 2);
        if (self && this.tpCd < this.t) { this.yaw = ev.yaw; this.hud.teleportFlash(); this.tpCd = this.t + 1; }
        break;
      }
      case 'ability': this.onAbilityEvent(ev); break;
      case 'flash': {
        this.blindUntil = this.t + ev.d; this.blindMax = ev.d;
        this.hud.flash(ev.d);
        break;
      }
      case 'reveal': this.hud.reveal(ev.id, ev.x, ev.z, ev.d); break;
      case 'heal': { const r = ev.id === this.myId ? null : this.players.get(ev.id); const pos = r ? r.renderPos : new THREE.Vector3(this.ms.x, this.ms.y, this.ms.z); this.fx.burst(pos.x, pos.y + 1.2, pos.z, 16, 0x2ecc71, 1.5, 0.08, 1.2, -1); audio.play('heal', { x: pos.x, y: pos.y + 1, z: pos.z }); break; }
      case 'revive': { this.fx.burst(ev.x, ev.y + 1, ev.z, 30, 0xf4f6f7, 2, 0.1, 1.4, -2); this.fx.ring(ev.x, ev.y + 0.05, ev.z, 3, 0x2ecc71); audio.play('heal', { x: ev.x, y: ev.y + 1, z: ev.z }); this.hud.toast(`${this.nameOf(ev.id)} was revived`); break; }
      case 'plant': this.hud.announce('SPIKE PLANTED', `Site ${ev.site}`, '#ff5b5b'); audio.speak('Spike planted'); break;
      case 'defuse': break;
      case 'detonate': {
        const p = new THREE.Vector3(ev.x, ev.y + 1, ev.z);
        this.fx.bigFlash(p, 0xffaa55, 30, 1.2);
        this.fx.burst(ev.x, ev.y + 1, ev.z, 120, 0xff7b00, 18, 0.25, 2, 8);
        audio.play('detonate', { x: ev.x, y: ev.y, z: ev.z }, { ref: 30, max: 400 });
        this.fx.shake = 1.5;
        break;
      }
      case 'announce': {
        const myTeam = this.me?.tm;
        if (ev.winner !== undefined) {
          const won = ev.winner === myTeam;
          const reasonText: Record<string, string> = { elim: 'Team eliminated', time: 'Time expired', defuse: 'Spike defused', detonate: 'Spike detonated' };
          this.hud.announce(won ? 'ROUND WON' : 'ROUND LOST', reasonText[ev.reason] ?? '', won ? '#3dff9e' : '#ff5b5b', 3.5);
          this.hud.addRoundResult(won);
          audio.play(won ? 'roundWin' : 'roundLose');
          audio.speak(won ? 'Round won' : 'Round lost');
        } else {
          if (ev.sound !== 'roundStart') this.hud.announce(ev.text, '', '#f4ecd8', 2);
          if (ev.sound) audio.play(ev.sound);
          if (ev.sound === 'roundStart') audio.speak('Round start');
          if (ev.sound === 'defused') audio.speak('Spike defused');
        }
        break;
      }
      case 'sideSwap': this.hud.announce(ev.ot ? 'OVERTIME' : 'SWITCHING SIDES', ev.ot ? 'Win by two' : 'Second half', '#5dade2', 3); break;
      case 'buy': audio.play('buy'); break;
      case 'ping': {
        const kindText = ev.kind === 'enemy' ? 'Enemy spotted' : ev.kind === 'help' ? 'Need help' : 'Going here';
        this.hud.markers.addPing({ id: ev.id, x: ev.x, y: ev.y, z: ev.z, until: performance.now() / 1000 + 4.5, by: this.nameOf(ev.id), kind: ev.kind });
        this.hud.minimapPing(ev.x, ev.z, ev.kind);
        audio.play(ev.kind === 'enemy' ? 'alert' : 'chat');
        if (!ev.radio && ev.id !== this.myId) this.hud.chatLine(this.nameOf(ev.id), `${kindText}${ev.where ? ' — ' + ev.where : ''}`, 'team', this.teamOf(ev.id));
        break;
      }
      case 'chat': this.hud.chatLine(ev.name, ev.text, ev.team === this.me?.tm ? 'team' : 'all', this.teamOf(ev.id)); audio.play('chat'); break;
      case 'pickup': audio.play('pickup'); break;
    }
  }

  onAbilityEvent(ev: GameEvent) {
    switch (ev.kind) {
      case 'cast': {
        const isUlt = ev.slot === 'X';
        audio.play(isUlt ? 'ult' : 'cast', { x: ev.x, y: ev.y, z: ev.z });
        if (ev.id === this.myId) { this.hud.abilityUsed(ev.slot); }
        if (isUlt) this.hud.toast(`${this.nameOf(ev.id)} used ${ev.name}`);
        if (ev.ab === 'smoke' || ev.ab === 'blackout' || ev.ab === 'toxic') setTimeout(() => audio.play('smoke', { x: ev.x, y: ev.y, z: ev.z }), 600);
        break;
      }
      case 'throw': {
        const col: Record<string, number> = { flash: 0xffffff, molly: 0xff7b00, slow: 0x8e44ad, concuss: 0xf4d03f, recon: 0x48c9b0, blast: 0x5dade2, smoke: 0x9aa2ab, toxic: 0x7d9c3c, blackout: 0x4a235a };
        this.fx.projectile(new THREE.Vector3(...(ev.from as [number, number, number])), new THREE.Vector3(...(ev.to as [number, number, number])), ev.t, col[ev.ab] ?? 0xffffff);
        audio.play('throw', { x: ev.from[0], y: ev.from[1], z: ev.from[2] });
        if (ev.ab === 'molly') setTimeout(() => audio.play('molly', { x: ev.to[0], y: ev.to[1], z: ev.to[2] }), ev.t * 1000);
        break;
      }
      case 'flashPop': {
        const p = new THREE.Vector3(ev.x, ev.y, ev.z);
        this.fx.bigFlash(p, 0xffffff, 6, 0.4);
        audio.play('flashPop', { x: ev.x, y: ev.y, z: ev.z });
        break;
      }
      case 'boom': {
        const p = new THREE.Vector3(ev.x, ev.y, ev.z);
        this.fx.bigFlash(p, ev.c ?? 0xffaa55, ev.big ? 6 : 4, 0.35);
        this.fx.burst(ev.x, ev.y, ev.z, 40, ev.c ?? 0xffaa55, 8, 0.12, 0.8, 9);
        audio.play('boom', { x: ev.x, y: ev.y, z: ev.z }, { ref: 8, max: 120 });
        const d = Math.hypot(ev.x - this.ms.x, ev.z - this.ms.z);
        if (d < 12) this.fx.shake = Math.max(this.fx.shake, (12 - d) / 12);
        break;
      }
      case 'pulse': this.fx.ring(ev.x, ev.y - 0.9, ev.z, ev.r, ev.c ?? 0x48c9b0, 1); audio.play('pulse', { x: ev.x, y: ev.y, z: ev.z }); break;
      case 'line': this.fx.groundLine(ev.x, ev.z, ev.dx, ev.dz, ev.len, ev.c ?? 0xf4d03f); break;
      case 'cone': this.fx.cone(ev.x, ev.y, ev.z, ev.dx, ev.dz, ev.len, ev.c ?? 0xff6fd8); break;
      case 'sweep': this.hud.sweep(); audio.play('pulse'); break;
      case 'concussed': this.hud.status('CONCUSSED', ev.d, '#f4d03f'); break;
      case 'tethered': this.hud.status('TETHERED', ev.d, '#48c9b0'); break;
      case 'detained': this.hud.status('DETAINED — CANNOT FIRE', ev.d, '#48c9b0'); break;
      case 'stimmed': this.hud.status('STIMMED', 6, '#f1c40f'); audio.play('stim'); break;
      case 'shielded': if (ev.id === this.myId) { this.hud.status('SHIELDED', 3, '#16a085'); audio.play('shield'); } break;
    }
  }

  nameOf(id: number) { if (id === this.myId) return this.hud.myName; const r = this.players.get(id); return this.hud.names.get(id) ?? (r ? `#${id}` : '?'); }
  teamOf(id: number) { if (id === this.myId) return this.me?.tm ?? 0; return this.players.get(id)?.last.tm ?? 0; }

  rebuildRig(r: Remote, p: PlayerSnap) {
    (r as any).enemy = undefined;
    if (r.rig) this.scene.remove(r.rig.root);
    r.rig = buildCharacter(p.ag);
    r.agent = p.ag;
    this.scene.add(r.rig.root);
    if (r.tag) { this.scene.remove(r.tag); r.tag = null; }
  }

  cycleSpectate(dir: number) {
    const mates = [...this.players.values()].filter(r => r.last.a && r.last.tm === this.me?.tm).map(r => r.id);
    if (!mates.length) { this.spectate = null; return; }
    const i = this.spectate !== null ? mates.indexOf(this.spectate) : -1;
    this.spectate = mates[(i + dir + mates.length) % mates.length];
  }

  currentZoom() {
    const w = WEAPONS[this.heldId()];
    return this.ads && w?.ads ? w.ads.zoom : 1;
  }

  // ------------------------------------------------------------------ viewmodel
  private ensureViewmodel() {
    const wid = this.heldId();
    const agent = this.me?.ag ?? 'blitz';
    if (!this.vmArms || this.vmArms.userData.agent !== agent) {
      if (this.vmArms) this.vmRoot.remove(this.vmArms);
      const a = AGENT_MAP[agent];
      const arms = new THREE.Group(); arms.userData.agent = agent;
      const sleeve = new THREE.MeshStandardMaterial({ color: a.colors.primary, roughness: 0.8 });
      const skin = new THREE.MeshStandardMaterial({ color: a.colors.skin, roughness: 0.7 });
      const glove = new THREE.MeshStandardMaterial({ color: a.colors.secondary, roughness: 0.8 });
      const mk = (x: number, z: number, rx: number, ry: number) => {
        const g = new THREE.Group();
        const s = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.32), sleeve); s.position.z = 0.16; g.add(s);
        const f = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.14), skin); f.position.z = -0.06; g.add(f);
        const h = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.085, 0.07), glove); h.position.z = -0.15; g.add(h);
        g.position.set(x, -0.08, z); g.rotation.set(rx, ry, 0);
        return g;
      };
      arms.add(mk(0.07, 0.12, 0.1, 0.0));   // right
      arms.add(mk(-0.05, -0.05, 0.15, -0.5)); // left (support)
      this.vmArms = arms;
      this.vmRoot.add(arms);
    }
    if (this.vmWeaponId !== wid) {
      if (this.vmWeapon) this.vmRoot.remove(this.vmWeapon);
      const m = buildWeapon(wid);
      const w = WEAPONS[wid];
      const L = w.category === 'Sniper' ? 1.05 : w.category === 'Heavy' ? 0.95 : w.category === 'Shotgun' ? 0.85 : w.category === 'SMG' ? 0.55 : w.category === 'Rifle' ? 0.8 : w.category === 'Sidearm' ? 0.28 : 0.35;
      this.vmMuzzle.position.set(0, 0.04, -L * 0.8 - 0.05);
      m.add(this.vmMuzzle);
      this.vmWeapon = m;
      this.vmWeaponId = wid;
      this.vmRoot.add(m);
      this.vmEquip = 1;
    }
  }

  private updateViewmodel(dt: number) {
    this.ensureViewmodel();
    const w = WEAPONS[this.heldId()];
    const sp = Math.hypot(this.ms.vx, this.ms.vz);
    this.vmBob += dt * sp * 1.6;
    const bobAmt = this.ms.onGround ? Math.min(1, sp / 6.75) : 0.2;
    this.vmSwayX += (-this.mouseDX * 0.0006 - this.vmSwayX) * Math.min(1, dt * 10);
    this.vmSwayY += (this.mouseDY * 0.0006 - this.vmSwayY) * Math.min(1, dt * 10);
    this.mouseDX = 0; this.mouseDY = 0;
    this.vmKick = Math.max(0, this.vmKick - dt * 8);
    this.vmEquip = Math.max(0, this.vmEquip - dt * 3.5);
    const adsK = this.adsT;
    const base = w.category === 'Sidearm' ? new THREE.Vector3(0.16, -0.17, -0.38) : w.category === 'Melee' ? new THREE.Vector3(0.2, -0.2, -0.38) : new THREE.Vector3(0.17, -0.19, -0.42);
    const adsPos = new THREE.Vector3(0, -0.105, -0.3);
    const pos = base.clone().lerp(adsPos, adsK);
    pos.x += Math.sin(this.vmBob) * 0.012 * bobAmt * (1 - adsK) + this.vmSwayX;
    pos.y += Math.abs(Math.cos(this.vmBob)) * 0.012 * bobAmt * (1 - adsK) + this.vmSwayY - this.vmEquip * 0.3;
    pos.z += this.vmKick * 0.06;
    if (this.ms.crouch > 0.5) pos.y += 0.01;
    const rot = new THREE.Euler(this.vmKick * 0.12 - this.vmEquip * 0.8, this.vmSwayX * 2, 0);
    // reload animation
    if (this.reloading) {
      const k = 1 - (this.reloadEnd - this.ptime) / w.reload;
      const s = Math.sin(clamp(k, 0, 1) * Math.PI);
      pos.y -= s * 0.12; rot.x -= s * 0.6; rot.z = s * 0.5;
    }
    // inspect animation
    const it = this.t - this.inspectT;
    if (it < 2.2 && !this.reloading) {
      const s = Math.sin((it / 2.2) * Math.PI);
      rot.y += s * 1.1; rot.z += Math.sin(it * 3) * 0.2 * s; pos.x -= s * 0.08;
    }
    // melee swing
    if (w.category === 'Melee' && this.vmKick > 0) { rot.y += this.vmKick * 1.2; rot.x -= this.vmKick * 0.5; pos.x -= this.vmKick * 0.1; }
    // planting / defusing: lower weapon
    const usingObj = this.me && (this.me.f & (PF.PLANTING | PF.DEFUSING));
    if (usingObj) { pos.y -= 0.25; rot.x -= 0.8; }
    if (this.vmWeapon) { this.vmWeapon.position.copy(pos); this.vmWeapon.rotation.copy(rot); }
    this.vmArms.position.copy(pos); this.vmArms.rotation.copy(rot);
    const hideVm = (this.ads && w.ads?.scope) || !this.me?.a;
    this.vmRoot.visible = !hideVm;
  }

  // ------------------------------------------------------------------ remote rendering
  private updateRemotes(dt: number) {
    const rt = this.serverNow() - INTERP_MS;
    for (const r of this.players.values()) {
      const s = r.snaps;
      if (!s.length || !r.rig) continue;
      let a = s[0], b = s[s.length - 1];
      for (let i = s.length - 1; i > 0; i--) { if (s[i - 1].st <= rt) { a = s[i - 1]; b = s[i]; break; } }
      const span = b.st - a.st;
      const k = span > 0 ? clamp((rt - a.st) / span, 0, 1.2) : 1;
      // teleports / respawns: don't interpolate huge jumps
      const jump = Math.hypot(b.x - a.x, b.z - a.z) > 4;
      const kk = jump ? (k < 0.5 ? 0 : 1) : k;
      r.renderPos.set(a.x + (b.x - a.x) * kk, a.y + (b.y - a.y) * kk, a.z + (b.z - a.z) * kk);
      r.renderYaw = a.yaw + wrapAngle(b.yaw - a.yaw) * kk;
      r.renderPitch = a.pitch + (b.pitch - a.pitch) * kk;
      r.renderCrouch = a.c + (b.c - a.c) * kk;
      const p = r.last;
      const rig = r.rig;
      const show = p.a && !(this.spectate === r.id && !this.me?.a && false);
      rig.root.visible = show;
      if (!show) { if (r.tag) r.tag.visible = false; continue; }
      rig.root.position.copy(r.renderPos);
      rig.root.rotation.y = r.renderYaw;
      setCharacterWeapon(rig, p.w);
      const speed = Math.hypot(b.x - a.x, b.z - a.z) / Math.max(0.001, span / 1000);
      r.animT += dt;
      r.firing = Math.max(0, r.firing - dt * 8);
      const wd = WEAPONS[p.w];
      animateCharacter(rig, { speed: Math.min(8, speed), t: r.animT, crouch: r.renderCrouch, pitch: r.renderPitch, airborne: !(p.f & PF.ONGROUND), reloading: !!(p.f & PF.RELOADING), firing: r.firing, planting: !!(p.f & (PF.PLANTING | PF.DEFUSING)), melee: wd?.category === 'Melee' });
      // teammate name tag
      const mate = this.me && p.tm === this.me.tm;
      if (mate) {
        if (!r.tag) r.tag = this.hud.makeNameTag(this.nameOf(r.id), p.tm), this.scene.add(r.tag);
        r.tag.visible = true;
        r.tag.position.set(r.renderPos.x, r.renderPos.y + 2.25 - r.renderCrouch * 0.5, r.renderPos.z);
      } else if (r.tag) r.tag.visible = false;
    }
  }

  // ------------------------------------------------------------------ main loop
  loop = () => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.25, this.clock.getDelta());
    this.t += dt;
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsAcc > 0.5) { this.fps = Math.round(this.fpsN / this.fpsAcc); this.fpsAcc = 0; this.fpsN = 0; }
    // fixed-step input / prediction
    this.acc += dt;
    let steps = 0;
    while (this.acc >= INPUT_DT && steps < 15) { this.fixedStep(); this.acc -= INPUT_DT; steps++; }
    if (steps === 15) this.acc = 0;
    if (this.outbox.length) {
      const frames = this.outbox.map(f => { const c: any = { ...f }; delete c._ok; return c; });
      net.send({ t: 'input', frames });
      this.outbox = [];
    }
    this.smoothOff.multiplyScalar(Math.pow(0.0005, dt));
    this.adsT += ((this.ads ? 1 : 0) - this.adsT) * Math.min(1, dt * 14);
    this.render(dt);
  };

  render(dt: number) {
    const me = this.me;
    this.updateRemotes(dt);
    // camera
    const eye = this.eyePos();
    let camPos = new THREE.Vector3(eye.x, eye.y, eye.z);
    let camYaw = this.yaw + this.gun.recoilY, camPitch = this.pitch + this.gun.recoilP * 0.9;
    if (me && !me.a) {
      // death cam → spectate teammate
      if (this.t < this.deathCamUntil) {
        const k = this.players.get(this.killerId);
        const base = new THREE.Vector3(me.x, me.y + 2.2, me.z);
        camPos = base.clone().add(new THREE.Vector3(0, 1.5 * Math.min(1, (2.5 - (this.deathCamUntil - this.t)) / 1), 0));
        if (k) { const d = k.renderPos.clone().sub(camPos); camYaw = Math.atan2(-d.x, -d.z); camPitch = Math.atan2(d.y + 1, Math.hypot(d.x, d.z)); }
        else { camYaw = this.yaw; camPitch = -0.6; }
      } else {
        if (this.spectate === null || !this.players.get(this.spectate)?.last.a) this.cycleSpectate(1);
        const s = this.spectate !== null ? this.players.get(this.spectate) : null;
        if (s) {
          const back = dirFromAngles(s.renderYaw, 0);
          camPos = new THREE.Vector3(s.renderPos.x - back.x * 2.8, s.renderPos.y + 2.3, s.renderPos.z - back.z * 2.8);
          const hit = this.cw.raycast({ x: s.renderPos.x, y: s.renderPos.y + 2.0, z: s.renderPos.z }, { x: -back.x, y: 0.1, z: -back.z }, 2.9);
          if (hit) camPos.set(s.renderPos.x - back.x * (hit.t - 0.3), s.renderPos.y + 2.2, s.renderPos.z - back.z * (hit.t - 0.3));
          camYaw = s.renderYaw; camPitch = s.renderPitch * 0.7 - 0.15;
          this.hud.setSpectating(this.nameOf(s.id));
        } else {
          camPos = new THREE.Vector3(me.x, me.y + 6, me.z + 6); camYaw = 0; camPitch = -0.7;
          this.hud.setSpectating(null);
        }
      }
    } else this.hud.setSpectating(null);
    // camera feel: smoothed eye height (stairs/crouch), landing dip, view bob, strafe roll
    let roll = 0;
    if (me?.a) {
      const target = camPos.y;
      if (this.camY === null || Math.abs(target - this.camY) > 1.2 || (!this.ms.onGround && this.ms.vy < -1)) this.camY = target;
      else this.camY += (target - this.camY) * Math.min(1, dt * 16);
      this.camDip *= Math.exp(-dt * 9);
      const sp = Math.hypot(this.ms.vx, this.ms.vz);
      let bob = 0;
      if (settings.viewBob && this.ms.onGround && sp > 1) { this.bobT += dt * sp * 1.8; bob = Math.sin(this.bobT * 2) * 0.016 * Math.min(1, sp / 6.75) * (1 - this.adsT); }
      camPos.y = this.camY - this.camDip + bob;
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      const lateral = this.ms.vx * rx + this.ms.vz * rz;
      this.camRoll += (-lateral * 0.0035 * (settings.viewBob ? 1 : 0) - this.camRoll) * Math.min(1, dt * 8);
      roll = this.camRoll;
      this.fovKick += ((this.ms.dashT > 0 ? 8 : 0) - this.fovKick) * Math.min(1, dt * 10);
    } else { this.camY = null; this.fovKick = 0; }
    // screen shake
    const sh = this.fx.shake;
    if (sh > 0) { camPos.x += (Math.random() - 0.5) * sh * 0.15; camPos.y += (Math.random() - 0.5) * sh * 0.15; camPitch += (Math.random() - 0.5) * sh * 0.02; }
    const dbg = (this as any).debugCam as { x: number; y: number; z: number; yaw: number; pitch: number } | undefined;
    if (dbg) { camPos = new THREE.Vector3(dbg.x, dbg.y, dbg.z); camYaw = dbg.yaw; camPitch = dbg.pitch; }
    this.camera.position.copy(camPos);
    this.camera.rotation.set(camPitch, camYaw, dbg ? 0 : roll, 'YXZ');
    const zoom = 1 + (this.currentZoom() - 1) * this.adsT;
    const fov = this.hfovToV(settings.fov + this.fovKick) / zoom;
    if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    this.camera.updateMatrixWorld();
    audio.setListener(camPos, dirFromAngles(camYaw, camPitch));
    // world & effects
    this.world.update(this.t);
    this.fx.update(dt);
    const now = this.serverNow() / 1000;
    this.insideSmoke = this.entVis.sync(this.ents, now, (id) => buildWeapon(id), (e) => {
      const r = this.players.get(e.o);
      const agent = r?.agent ?? this.me?.ag ?? 'blitz';
      const c = buildCharacter(agent);
      c.root.rotation.set(-Math.PI / 2, e.yaw ?? 0, 0, 'YXZ'); c.root.position.y = 0.22;
      return c.root;
    }, dt, camPos);
    // spike (carried) indicator handled by HUD
    this.updateViewmodel(dt);
    // HUD
    const w = WEAPONS[this.heldId()];
    this.scopeOverlay = this.ads && !!w?.ads?.scope && this.adsT > 0.6;
    this.hud.update(this, dt);
    this.touch?.sync();
    // render
    this.renderer.clear();
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
    this.renderer.clearDepth();
    this.vmCamera.fov = 60;
    this.vmCamera.updateProjectionMatrix();
    this.renderer.render(this.vmScene, this.vmCamera);
  }

  calloutHere() { return calloutAt(this.ms.x, this.ms.z); }

  dispose() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.unbindInput();
    this.touch?.destroy();
    window.removeEventListener('resize', this.onResize);
    this.unsub();
    this.unlock();
    audio.stopSpikeTick(); audio.stopAmbient();
    this.entVis.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
