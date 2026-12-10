// In-game HUD (DOM overlay) + minimap canvas + buy menu + scoreboard + death/post-match screens.
import * as THREE from 'three';
import { Team, LIGHT_SHIELD, HEAVY_SHIELD } from '../../../shared/constants';
import { WEAPONS, SHOP_ORDER } from '../../../shared/weapons';
import { AGENT_MAP, ABILITY_SLOTS, ROLE_COLORS, type AbilitySlot } from '../../../shared/agents';
import { CARVES, TILE, MAP_SIZE, SITES, TELEPORTERS, PROPS, HEAVEN, calloutAt } from '../../../shared/map';
import type { PlayerSnap, S2C } from '../../../shared/protocol';
import { PF } from '../../../shared/protocol';
import { net } from '../net';
import { settings, keyLabel } from '../settings';
import { agentPortrait } from '../game/models';
import { audio } from '../game/audio';
import { Markers } from './markers';
import type { ClientGame } from '../game/client-game';

const $ = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T;
const h = (html: string) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as HTMLElement; };
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const TEAM_COL = ['#ff5b5b', '#3dc9ff'];
const ICON: Record<string, string> = { Sidearm: '▮', SMG: '▰', Shotgun: '▬', Rifle: '━', Sniper: '═', Heavy: '■', Melee: '⟋', Ability: '✦' };

export class Hud {
  root: HTMLElement;
  names = new Map<number, string>();
  myName = 'You';
  chatOpen = false;
  buyOpen = false;
  private mm: HTMLCanvasElement;
  private mmCtx: CanvasRenderingContext2D;
  private mmStatic: HTMLCanvasElement;
  private mmT = 0;
  private reveals = new Map<number, { x: number; z: number; until: number }>();
  private sweepUntil = 0;
  private statusList: { el: HTMLElement; until: number }[] = [];
  private flashUntil = 0; private flashDur = 1;
  private dmgFlashT = 0;
  private game: ClientGame | null = null;
  private lastBuyRender = '';
  private onLeave: () => void;
  private onSettings: () => void;
  isHost = () => false;
  private spectating: string | null = null;
  private announceTimer = 0;
  markers: Markers;
  roundResults: boolean[] = [];
  useAvailable = false;
  quietUntil = 0;
  private lastObj = '';

  constructor(container: HTMLElement, onLeave: () => void, onSettings: () => void) {
    this.onLeave = onLeave; this.onSettings = onSettings;
    this.root = h(`<div class="hud">
      <div class="hud-top">
        <div class="team-icons left"></div>
        <div class="score-box">
          <div class="score l">0</div>
          <div class="timer-wrap"><div class="timer">1:40</div><div class="phase">BUY PHASE</div></div>
          <div class="score r">0</div>
        </div>
        <div class="team-icons right"></div>
      </div>
      <div class="objective"><span class="obj-tag"></span><span class="obj-text"></span></div>
      <div class="round-pips"></div>
      <div class="minimap-wrap"><canvas class="minimap" width="250" height="230"></canvas><div class="callout"></div></div>
      <div class="killfeed"></div>
      <div class="crosshair"></div>
      <div class="hitmarker"></div>
      <div class="dmg-indicators"></div>
      <div class="announce"><div class="a-title"></div><div class="a-sub"></div></div>
      <div class="kill-banner"></div>
      <div class="prompt" style="display:none"></div>
      <div class="progress" style="display:none"><svg viewBox="0 0 100 100"><circle class="pr-bg" cx="50" cy="50" r="42"/><circle class="pr-fg" cx="50" cy="50" r="42"/><circle class="pr-half" cx="50" cy="50" r="42"/></svg><div class="progress-label"></div><div class="progress-time"></div></div>
      <div class="status-list"></div>
      <div class="spike-carrier" style="display:none">◆ YOU HAVE THE SPIKE</div>
      <div class="hud-bottom">
        <div class="vitals"><div class="hp"><span class="hp-num">100</span><div class="hp-bar"><div class="hp-fill"></div></div></div><div class="shield"><span class="sh-icon">⛨</span><span class="sh-num">0</span></div></div>
        <div class="abilities"></div>
        <div class="weapon-box"><div class="ammo"><span class="mag">12</span><span class="res">/ 36</span></div><div class="wname">CLASSIC</div><div class="credits">¤ 800</div></div>
      </div>
      <div class="chat"><div class="chat-lines"></div><input class="chat-input" maxlength="140" placeholder="Say something… (Enter to send, Esc to cancel)"></div>
      <div class="toast-wrap"></div>
      <div class="fps"></div>
      <div class="spectating" style="display:none"></div>
      <div class="vignette"></div><div class="blind"></div><div class="dmgflash"></div><div class="smoke-ov"></div><div class="tp-flash"></div>
      <div class="scope" style="display:none"><div class="scope-ring"></div><div class="scope-h"></div><div class="scope-v"></div></div>
      <div class="death-screen" style="display:none"></div>
      <div class="buy-menu" style="display:none"></div>
      <div class="scoreboard" style="display:none"></div>
      <div class="pause" style="display:none"></div>
      <div class="postmatch" style="display:none"></div>
    </div>`);
 container.appendChild(this.root);
    this.markers = new Markers(this.root);
    this.mm = $(this.root, '.minimap') as HTMLCanvasElement;
    this.mmCtx = this.mm.getContext('2d')!;
    this.mmStatic = this.buildMinimapStatic();
    this.applyCrosshair();
    const input = $(this.root, '.chat-input') as HTMLInputElement;
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') this.closeChat(input.value.trim());
      if (e.key === 'Escape') this.closeChat('');
    });
  }

  attach(g: ClientGame) { this.game = g; }
  destroy() { this.root.remove(); }

  // ---------------------------------------------------------------- crosshair
  applyCrosshair() {
    const c = settings.crosshair;
    const el = $(this.root, '.crosshair');
    const o = c.outline ? `box-shadow:0 0 0 1px rgba(0,0,0,0.8);` : '';
    const bar = (x: number, y: number, w: number, hh: number) => `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${hh}px;background:${c.color};opacity:${c.opacity};${o}"></div>`;
    const t = c.thickness, L = c.length, g = c.gap;
    el.innerHTML = bar(-t / 2, -g - L, t, L) + bar(-t / 2, g, t, L) + bar(-g - L, -t / 2, L, t) + bar(g, -t / 2, L, t) + (c.dot ? bar(-t / 2, -t / 2, t, t) : '');
  }

  // ---------------------------------------------------------------- minimap
  private mmScale() { return Math.min(250 / MAP_SIZE.w, 230 / MAP_SIZE.d); }
  private toMM(x: number, z: number) { const s = this.mmScale(); return [x * s + (250 - MAP_SIZE.w * s) / 2, z * s + (230 - MAP_SIZE.d * s) / 2]; }
  private buildMinimapStatic() {
    const c = document.createElement('canvas'); c.width = 250; c.height = 230;
    const g = c.getContext('2d')!;
    const s = this.mmScale();
    g.fillStyle = 'rgba(10,14,20,0.75)'; g.fillRect(0, 0, 250, 230);
    for (const cv of CARVES) {
      const [x, y] = this.toMM(cv.x0 * TILE, cv.y0 * TILE);
      g.fillStyle = cv.name.includes('Site') ? '#4a5a6a' : cv.indoor ? '#3b4654' : '#566472';
      g.fillRect(x, y, (cv.x1 - cv.x0 + 1) * TILE * s, (cv.y1 - cv.y0 + 1) * TILE * s);
    }
    { const [x, y] = this.toMM(HEAVEN.x0 * TILE, HEAVEN.y0 * TILE); g.fillStyle = '#6e7f90'; g.fillRect(x, y, (HEAVEN.x1 - HEAVEN.x0 + 1) * TILE * s, (HEAVEN.y1 - HEAVEN.y0 + 1) * TILE * s); }
    g.fillStyle = '#2b333d';
    for (const p of PROPS) { if (p.h < 0.6) continue; const [x, y] = this.toMM(p.x, p.z); g.fillRect(x, y, Math.max(1, p.w * s), Math.max(1, p.d * s)); }
    for (const st of SITES) {
      const [x, y] = this.toMM(st.minX, st.minZ);
      g.strokeStyle = 'rgba(255,91,91,0.7)'; g.setLineDash([3, 2]); g.strokeRect(x, y, (st.maxX - st.minX) * s, (st.maxZ - st.minZ) * s); g.setLineDash([]);
      const [cx, cy] = this.toMM(st.center.x, st.center.z);
      g.fillStyle = '#ff5b5b'; g.font = 'bold 18px Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(st.name, cx, cy);
    }
    for (const tp of TELEPORTERS) {
      const [ax, ay] = this.toMM((tp.minX + tp.maxX) / 2, (tp.minZ + tp.maxZ) / 2);
      const [bx, by] = this.toMM(tp.exit.x, tp.exit.z);
      g.strokeStyle = 'rgba(93,173,226,0.45)'; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); g.setLineDash([]);
      g.fillStyle = '#5dade2'; g.beginPath(); g.arc(ax, ay, 3.5, 0, 7); g.fill();
      g.strokeStyle = '#5dade2'; g.beginPath(); g.arc(bx, by, 3.5, 0, 7); g.stroke();
    }
    g.fillStyle = 'rgba(230,230,230,0.55)'; g.font = '8px Arial'; g.textAlign = 'center';
    const labels: [string, number, number][] = [['Hookah', 19.5, 15.5], ['Showers', 42, 23], ['Lamps', 31, 9], ['B Long', 2.5, 29], ['Garden', 4, 22], ['A Short', 29, 23.5], ['A Lobby', 36, 31], ['B Lobby', 10, 31], ['Atk Spawn', 24, 39], ['Def Spawn', 24, 3.5], ['Market', 19, 24], ['Heaven', 43, 4.5], ['Elbow', 3, 17], ['B Hall', 14.5, 4.5]];
    for (const [n, tx, tz] of labels) { const [x, y] = this.toMM(tx * TILE, tz * TILE); g.fillText(n, x, y); }
    return c;
  }

  private drawMinimap(gm: ClientGame) {
    const g = this.mmCtx;
    g.clearRect(0, 0, 250, 230);
    g.drawImage(this.mmStatic, 0, 0);
    const me = gm.me;
    const myTeam = me?.tm ?? 0;
    const now = performance.now() / 1000;
    // smokes
    for (const e of gm.ents) {
      if (e.k === 'smoke' || e.k === 'toxic') { const [x, y] = this.toMM(e.x, e.z); g.fillStyle = e.k === 'toxic' ? 'rgba(125,156,60,0.6)' : 'rgba(180,185,190,0.6)'; g.beginPath(); g.arc(x, y, (e.r ?? 4) * this.mmScale(), 0, 7); g.fill(); }
      if (e.k === 'molly' || e.k === 'fire') { const [x, y] = this.toMM(e.x, e.z); g.fillStyle = 'rgba(255,110,30,0.55)'; g.beginPath(); g.arc(x, y, (e.r ?? 3) * this.mmScale(), 0, 7); g.fill(); }
      if ((e.k === 'trap' || e.k === 'alarm') && e.tm === myTeam) { const [x, y] = this.toMM(e.x, e.z); g.fillStyle = '#48c9b0'; g.fillRect(x - 2, y - 2, 4, 4); }
    }
    // spike
    const r = gm.round;
    if (r && r.spike.state !== 'none') {
      const vis = r.spike.state !== 'carried' || myTeam === Team.Attack;
      if (vis) { const [x, y] = this.toMM(r.spike.x, r.spike.z); g.fillStyle = r.spike.state === 'planted' ? (Math.sin(now * 8) > 0 ? '#ff2d2d' : '#ffaaaa') : '#ff8c00'; g.save(); g.translate(x, y); g.rotate(Math.PI / 4); g.fillRect(-4, -4, 8, 8); g.restore(); }
    }
    // players
    const drawP = (x: number, z: number, yaw: number, col: string, self: boolean, cone: boolean) => {
      const [px, py] = this.toMM(x, z);
      if (cone) { g.fillStyle = col + '33'; g.beginPath(); g.moveTo(px, py); const a = -yaw - Math.PI / 2; g.arc(px, py, 16, a - 0.5, a + 0.5); g.fill(); }
      g.fillStyle = col; g.strokeStyle = '#000'; g.lineWidth = 1;
      g.beginPath(); g.arc(px, py, self ? 4.5 : 3.6, 0, 7); g.fill(); g.stroke();
      if (self) { g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(px, py); g.lineTo(px - Math.sin(yaw) * 9, py - Math.cos(yaw) * 9); g.stroke(); }
    };
    for (const p of gm.players.values()) {
      const s = p.last;
      if (!s.a) continue;
      if (s.tm === myTeam) drawP(p.renderPos.x, p.renderPos.z, p.renderYaw, '#3dc9ff', false, true);
      else if (s.vis) drawP(p.renderPos.x, p.renderPos.z, p.renderYaw, '#ff4b4b', false, false);
    }
    for (const [id, rv] of this.reveals) {
      if (rv.until < now) { this.reveals.delete(id); continue; }
      const [x, y] = this.toMM(rv.x, rv.z);
      g.strokeStyle = '#ff4b4b'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 5 + Math.sin(now * 10) * 1.5, 0, 7); g.stroke(); g.lineWidth = 1;
    }
    this.mmPings = this.mmPings.filter(p => p.until > now);
    for (const p of this.mmPings) {
      const [x, y] = this.toMM(p.x, p.z);
      g.strokeStyle = p.kind === 'enemy' ? '#ff4b4b' : '#3dc9ff'; g.lineWidth = 2;
      const k = (now * 2) % 1;
      g.beginPath(); g.arc(x, y, 3 + k * 9, 0, 7); g.globalAlpha = 1 - k; g.stroke(); g.globalAlpha = 1;
      g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); g.lineWidth = 1;
    }
    if (me && me.a) drawP(gm.ms.x, gm.ms.z, gm.yaw, '#f4d03f', true, true);
    if (this.sweepUntil > now) {
      const k = 1 - (this.sweepUntil - now) / 1.2;
      g.fillStyle = 'rgba(72,201,176,0.25)'; g.fillRect(0, k * 230 - 6, 250, 12);
    }
  }

  // ---------------------------------------------------------------- per-frame update
  update(gm: ClientGame, dt: number) {
    const me = gm.me, you = gm.you, r = gm.round;
    if (!me || !you || !r) return;
    const R = this.root;
    const myTeam = me.tm;
    // top bar
    const myScore = myTeam === Team.Attack ? r.score[0] : r.score[1];
    const theirScore = myTeam === Team.Attack ? r.score[1] : r.score[0];
    $(R, '.score.l').textContent = String(myScore);
    $(R, '.score.r').textContent = String(theirScore);
    const t = Math.ceil(r.t);
    const timerEl = $(R, '.timer');
    if (r.phase === 'planted') { timerEl.textContent = `◆ ${Math.ceil(r.spike.plantT)}`; timerEl.className = 'timer planted'; }
    else { timerEl.textContent = gm.practice ? '∞' : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; timerEl.className = 'timer' + (r.phase === 'live' && t <= 10 ? ' low' : ''); }
    const phaseText: Record<string, string> = { buy: 'BUY PHASE', live: myTeam === Team.Attack ? 'ATTACK' : 'DEFEND', planted: 'SPIKE PLANTED', end: 'ROUND OVER', matchEnd: 'MATCH OVER', warmup: 'WARMUP' };
    $(R, '.phase').textContent = gm.practice ? 'PRACTICE' : `${phaseText[r.phase]} · R${r.num}`;
    this.mmT += dt;
    if (this.mmT > 0.1) {
      this.mmT = 0;
      this.renderTeamIcons(gm);
      this.drawMinimap(gm);
      $(R, '.callout').textContent = me.a ? calloutAt(gm.ms.x, gm.ms.z) : '';
    }
    // vitals
    $(R, '.hp-num').textContent = String(Math.max(0, me.hp));
    ($(R, '.hp-fill') as HTMLElement).style.width = `${Math.max(0, me.hp)}%`;
    $(R, '.hp').classList.toggle('low', me.hp <= 30);
    $(R, '.sh-num').textContent = String(me.sh);
    $(R, '.shield').classList.toggle('none', me.sh <= 0);
    // weapon
    const wid = gm.heldId();
    const w = WEAPONS[wid];
    $(R, '.wname').textContent = w ? w.name.toUpperCase() : '';
    const am = gm.cur === 'ult' ? { mag: gm.darts, res: 0 } : gm.ammo[gm.cur];
    $(R, '.mag').textContent = w?.category === 'Melee' ? '—' : String(am?.mag ?? 0);
    $(R, '.res').textContent = w?.category === 'Melee' || gm.cur === 'ult' ? '' : `/ ${am?.res ?? 0}`;
    $(R, '.mag').classList.toggle('low', !!am && w?.category !== 'Melee' && am.mag <= Math.ceil((w?.mag ?? 10) * 0.25));
    $(R, '.credits').textContent = `¤ ${you.credits}`;
    $(R, '.credits').style.display = r.phase === 'buy' || gm.practice || this.buyOpen ? '' : 'none';
    // abilities
    this.renderAbilities(gm);
    // spike carrier / prompts / progress
    const sp = r.spike;
    const carrying = sp.carrier === gm.myId && sp.state === 'carried';
    $(R, '.spike-carrier').style.display = 'none';
    let prompt = '';
    const useKey = keyLabel(settings.keys.use);
    const inSite = SITES.find(s => gm.ms.x >= s.minX && gm.ms.x <= s.maxX && gm.ms.z >= s.minZ && gm.ms.z <= s.maxZ);
    if (me.a) {
      if (carrying && inSite && (r.phase === 'live' || gm.practice)) prompt = `Hold <b>${useKey}</b> to plant the spike on ${inSite.name}`;
      if (myTeam === Team.Defend && sp.state === 'planted' && Math.hypot(gm.ms.x - sp.x, gm.ms.z - sp.z) < 2.2) prompt = `Hold <b>${useKey}</b> to defuse`;
      for (const e of gm.ents) if (e.k === 'weapon' && Math.hypot(gm.ms.x - e.x, gm.ms.z - e.z) < 1.6) { prompt = `Press <b>${useKey}</b> to pick up ${WEAPONS[e.w!]?.name ?? ''}`; break; }
      if (r.phase === 'buy' && !gm.practice && !this.buyOpen && you.canBuy) prompt = prompt || `Press <b>${keyLabel(settings.keys.buy)}</b> to open the buy menu`;
    }
    this.useAvailable = !!prompt && prompt.includes(useKey) && !prompt.includes('buy menu');
    const pe = $(R, '.prompt'); pe.innerHTML = prompt; pe.style.display = prompt && !(me.f & (PF.PLANTING | PF.DEFUSING)) ? '' : 'none';
    // radial plant / defuse progress
    const prog = $(R, '.progress');
    let pv = 0, label = '', total = 0;
    if (sp.plantP > 0) { pv = sp.plantP; label = 'PLANTING'; total = 4; }
    if (sp.defuseP > 0) { pv = sp.defuseP; label = 'DEFUSING'; total = 7; }
    const showProg = pv > 0 && !!(me.f & (PF.PLANTING | PF.DEFUSING));
    prog.style.display = showProg ? '' : 'none';
    if (showProg) {
      const C = 2 * Math.PI * 42;
      const fg = prog.querySelector('.pr-fg') as SVGCircleElement;
      fg.style.strokeDasharray = `${C}`; fg.style.strokeDashoffset = `${C * (1 - Math.min(1, pv))}`;
      (prog.querySelector('.pr-half') as SVGCircleElement).style.display = label === 'DEFUSING' ? '' : 'none';
      prog.classList.toggle('defuse', label === 'DEFUSING');
      $(prog, '.progress-label').textContent = label;
      $(prog, '.progress-time').textContent = `${Math.max(0, total * (1 - pv)).toFixed(1)}s`;
    }
    // objective line (what should I be doing right now?)
    let tag = '', text = '', cls = '';
    const dropped = sp.state === 'dropped';
    if (gm.practice) { tag = 'PRACTICE'; text = 'Explore Bind · Esc for practice tools'; }
    else if (r.phase === 'buy') { tag = 'BUY'; text = you.canBuy ? `Buy weapons & shields (${keyLabel(settings.keys.buy)}) — round starts in ${t}s` : 'Round starting…'; }
    else if (r.phase === 'live') {
      if (myTeam === Team.Attack) {
        tag = 'ATTACK'; cls = 'atk';
        text = carrying ? 'You have the spike — plant it on A or B' : dropped ? 'The spike was dropped — pick it up' : 'Escort the spike carrier and take a site';
      } else { tag = 'DEFEND'; cls = 'def'; text = 'Hold the sites — stop the spike plant'; }
    } else if (r.phase === 'planted') {
      if (myTeam === Team.Attack) { tag = 'POST-PLANT'; cls = 'atk'; text = `Protect the spike on ${sp.site} until it detonates`; }
      else { tag = 'RETAKE'; cls = 'def urgent'; text = `Defuse the spike on ${sp.site}! (hold ${useKey}, 7s)`; }
    } else if (r.phase === 'end') { tag = 'ROUND OVER'; text = `Next round in ${t}s`; }
    const objKey = tag + text + cls;
    if (objKey !== this.lastObj) {
      this.lastObj = objKey;
      const ob = $(R, '.objective');
      ob.className = 'objective ' + cls;
      $(ob, '.obj-tag').textContent = tag;
      $(ob, '.obj-text').textContent = text;
    }
    this.markers.update(gm, gm.camera);
    // overlays
    const now = performance.now() / 1000;
    const blindK = Math.max(0, (this.flashUntil - now) / this.flashDur);
    ($(R, '.blind') as HTMLElement).style.opacity = String(Math.min(1, blindK * 1.4));
    this.dmgFlashT = Math.max(0, this.dmgFlashT - dt * 3);
    ($(R, '.dmgflash') as HTMLElement).style.opacity = String(this.dmgFlashT * 0.6);
    ($(R, '.smoke-ov') as HTMLElement).style.opacity = String(Math.min(0.97, gm.insideSmoke * 1.6));
    $(R, '.scope').style.display = gm.scopeOverlay ? '' : 'none';
    $(R, '.crosshair').style.display = gm.scopeOverlay || !me.a ? 'none' : '';
    // crosshair spread feedback
    ($(R, '.crosshair') as HTMLElement).style.transform = `translate(-50%,-50%) scale(${1 + Math.min(1.2, gm.gun.shots * 0.06 + Math.hypot(gm.ms.vx, gm.ms.vz) * 0.03)})`;
    // statuses
    for (let i = this.statusList.length - 1; i >= 0; i--) if (this.statusList[i].until < now) { this.statusList[i].el.remove(); this.statusList.splice(i, 1); }
    // fps / ping
    const fpsEl = $(R, '.fps');
    fpsEl.style.display = settings.showFps ? '' : 'none';
    if (settings.showFps) fpsEl.textContent = `${gm.fps} FPS · ${Math.round(net.rtt)} ms`;
    // spectate
    const se = $(R, '.spectating');
    se.style.display = this.spectating && !me.a ? '' : 'none';
    if (this.spectating) se.innerHTML = `SPECTATING <b>${esc(this.spectating)}</b><span>Click / Space: next player</span>`;
    // live buy-menu refresh
    if (this.buyOpen) this.renderBuy(gm);
    if (this.scoreOpen) this.renderScoreboard(gm);
    if (r.phase === 'buy' && !you.canBuy && this.buyOpen && !gm.practice) { /* left spawn */ }
  }

  private renderTeamIcons(gm: ClientGame) {
    const me = gm.me!;
    const list = [...gm.players.values()].map(p => p.last).concat([me]);
    const mine = list.filter(p => p.tm === me.tm), theirs = list.filter(p => p.tm !== me.tm);
    const icon = (p: PlayerSnap, mate: boolean) => {
      const a = AGENT_MAP[p.ag];
      const pr = agentPortrait(p.ag, 64);
      const hp = mate ? `<div class="ti-hp"><div style="width:${p.a ? p.hp : 0}%"></div></div>` : '';
      const ult = mate && p.ult >= 0 && a ? `<div class="ti-ult${p.ult >= (a.abilities.X.ultPoints ?? 7) ? ' ready' : ''}"></div>` : '';
      return `<div class="ti${p.a ? '' : ' dead'}${p.id === gm.myId ? ' me' : ''}" style="border-color:${mate ? '#3dc9ff' : '#ff5b5b'}"><img src="${pr}">${hp}${ult}${p.f & PF.SPIKE && mate ? '<i class="ti-spike">◆</i>' : ''}</div>`;
    };
    $(this.root, '.team-icons.left').innerHTML = mine.map(p => icon(p, true)).join('');
    $(this.root, '.team-icons.right').innerHTML = theirs.map(p => icon(p, false)).join('');
  }

  private lastAbilHtml = '';
  private renderAbilities(gm: ClientGame) {
    const me = gm.me!, you = gm.you!;
    const ag = AGENT_MAP[me.ag];
    if (!ag) return;
    const keys = [settings.keys.abilityC, settings.keys.abilityQ, settings.keys.abilityE, settings.keys.abilityX];
    const html = ABILITY_SLOTS.map((s, i) => {
      const a = ag.abilities[s];
      if (s === 'X') {
        const max = you.ultMax;
        const ready = you.ult >= max || gm.practice;
        const pips = Array.from({ length: max }, (_, k) => `<i class="${k < you.ult ? 'on' : ''}"></i>`).join('');
        return `<div class="ab ult${ready ? ' ready' : ''}" title="${esc(a.name)}: ${esc(a.desc)}"><div class="ab-icon">${abilityGlyph(a.kind)}</div><div class="ab-pips">${pips}</div><div class="ab-key">${keyLabel(keys[i])}</div></div>`;
      }
      const ch = you.charges[s];
      const cd = you.cd[s] > 0 && ch < (a.freeCharges || 1) ? `<div class="ab-cd">${Math.ceil(you.cd[s])}</div>` : '';
      const dots = Array.from({ length: Math.max(a.maxCharges, ch) }, (_, k) => `<i class="${k < ch ? 'on' : ''}"></i>`).join('');
      return `<div class="ab${ch > 0 ? '' : ' empty'}" title="${esc(a.name)}: ${esc(a.desc)}"><div class="ab-icon">${abilityGlyph(a.kind)}</div><div class="ab-dots">${dots}</div>${cd}<div class="ab-key">${keyLabel(keys[i])}</div></div>`;
    }).join('');
    if (html !== this.lastAbilHtml) { $(this.root, '.abilities').innerHTML = html; this.lastAbilHtml = html; }
  }

  abilityUsed(slot: AbilitySlot) {
    const i = ABILITY_SLOTS.indexOf(slot);
    const el = this.root.querySelectorAll('.ab')[i] as HTMLElement | undefined;
    if (el) { el.classList.remove('used'); void el.offsetWidth; el.classList.add('used'); }
  }

  // ---------------------------------------------------------------- events
  addRoundResult(won: boolean) {
    this.roundResults.push(won);
    const el = $(this.root, '.round-pips');
    el.innerHTML = this.roundResults.slice(-24).map(w => `<i class="${w ? 'w' : 'l'}"></i>`).join('');
  }

  announce(title: string, sub: string, color: string, dur = 2.5) {
    const el = $(this.root, '.announce');
    $(el, '.a-title').textContent = title; ($(el, '.a-title') as HTMLElement).style.color = color;
    $(el, '.a-sub').textContent = sub;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(this.announceTimer);
    this.announceTimer = window.setTimeout(() => el.classList.remove('show'), dur * 1000);
  }
  toast(msg: string) {
    const el = h(`<div class="toast">${esc(msg)}</div>`);
    $(this.root, '.toast-wrap').appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }
  hitmarker(head: boolean, kill: boolean) {
    const el = $(this.root, '.hitmarker');
    el.className = 'hitmarker show' + (head ? ' head' : '') + (kill ? ' kill' : '');
    void el.offsetWidth;
    setTimeout(() => el.classList.remove('show'), 120);
  }
  damageIndicator(angle: number) {
    const el = h(`<div class="dmg-ind" style="transform:translate(-50%,-50%) rotate(${-angle}rad)"><div></div></div>`);
    $(this.root, '.dmg-indicators').appendChild(el);
    setTimeout(() => el.remove(), 1200);
  }
  damageFlash() { this.dmgFlashT = 1; }
  flash(d: number) { this.flashUntil = performance.now() / 1000 + d; this.flashDur = d; }
  teleportFlash() { const el = $(this.root, '.tp-flash'); el.classList.remove('go'); void el.offsetWidth; el.classList.add('go'); }
  reveal(id: number, x: number, z: number, d: number) { this.reveals.set(id, { x, z, until: performance.now() / 1000 + d }); }
  private mmPings: { x: number; z: number; kind: string; until: number }[] = [];
  minimapPing(x: number, z: number, kind: string) { this.mmPings.push({ x, z, kind, until: performance.now() / 1000 + 4.5 }); }
  sweep() { this.sweepUntil = performance.now() / 1000 + 1.2; }
  status(text: string, d: number, color: string) {
    const el = h(`<div class="status" style="border-color:${color};color:${color}">${esc(text)}</div>`);
    $(this.root, '.status-list').appendChild(el);
    this.statusList.push({ el, until: performance.now() / 1000 + d });
  }
  killfeed(k: string | null, v: string, w: string, hs: boolean, wb: boolean, kt: number, vt: number, mine: boolean) {
    const wn = w === 'spike' ? '◆ SPIKE' : w === 'ability' ? '✦ ABILITY' : w === 'leave' ? 'DISCONNECT' : (WEAPONS[w]?.name ?? w).toUpperCase();
    const el = h(`<div class="kf${mine ? ' mine' : ''}">${k ? `<span style="color:${TEAM_COL[kt]}">${esc(k)}</span>` : ''}<span class="kf-w">${wn}${hs ? ' <b>⌖</b>' : ''}${wb ? ' ⧉' : ''}</span><span style="color:${TEAM_COL[vt]}">${esc(v)}</span></div>`);
    const kf = $(this.root, '.killfeed');
    kf.prepend(el);
    while (kf.children.length > 6) kf.lastElementChild!.remove();
    setTimeout(() => el.remove(), 7000);
  }
  killBanner(name: string, streak: number, hs: boolean) {
    const labels = ['', 'ELIMINATED', 'DOUBLE KILL', 'TRIPLE KILL', 'QUADRA KILL', 'ACE'];
    const el = $(this.root, '.kill-banner');
    el.innerHTML = `<div class="kb-icons">${'◆'.repeat(Math.min(5, streak))}</div><div class="kb-text">${labels[Math.min(5, streak)]}${hs ? ' · HEADSHOT' : ''}</div><div class="kb-name">${esc(name)}</div>`;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }
  showDeath(killer: PlayerSnap | null, w: string, killerName: string | null) {
    const el = $(this.root, '.death-screen');
    const a = killer ? AGENT_MAP[killer.ag] : null;
    const wn = w === 'spike' ? 'Spike detonation' : w === 'ability' ? 'Ability' : WEAPONS[w]?.name ?? w;
    el.innerHTML = killer && a ? `<div class="ds-card"><img src="${agentPortrait(killer.ag, 128)}"><div><div class="ds-label">KILLED BY</div><div class="ds-name">${esc(killerName ?? '')}</div><div class="ds-agent" style="color:${ROLE_COLORS[a.role]}">${a.name} · ${a.role}</div><div class="ds-w">${esc(wn)} · ${killer.hp} HP left</div></div></div>` : `<div class="ds-card"><div><div class="ds-label">YOU DIED</div><div class="ds-w">${esc(wn)}</div></div></div>`;
    el.style.display = 'block';
  }
  hideDeath() { $(this.root, '.death-screen').style.display = 'none'; }
  setSpectating(name: string | null) { this.spectating = name; if (name) setTimeout(() => this.hideDeath(), 0); }

  makeNameTag(name: string, team: number): THREE.Sprite {
    const c = document.createElement('canvas'); c.width = 256; c.height = 48;
    const g = c.getContext('2d')!;
    g.font = 'bold 26px "Trebuchet MS", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 5; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.strokeText(name, 128, 24);
    g.fillStyle = team === Team.Attack ? '#9fe9ff' : '#9fe9ff'; g.fillText(name, 128, 24);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
    s.scale.set(1.6, 0.3, 1); s.renderOrder = 10;
    return s;
  }

  // ---------------------------------------------------------------- chat
  private chatCb: ((text: string, team: boolean) => void) | null = null;
  private chatTeam = false;
  openChat(team: boolean, cb: (text: string, team: boolean) => void) {
    this.chatOpen = true; this.chatCb = cb; this.chatTeam = team;
    const input = $(this.root, '.chat-input') as HTMLInputElement;
    $(this.root, '.chat').classList.add('open');
    input.placeholder = team ? '[TEAM] Say something…' : '[ALL] Say something…';
    input.value = '';
    setTimeout(() => input.focus(), 0);
  }
  private closeChat(text: string) {
    this.chatOpen = false;
    $(this.root, '.chat').classList.remove('open');
    ($(this.root, '.chat-input') as HTMLInputElement).blur();
    const cb = this.chatCb; this.chatCb = null;
    cb?.(text, this.chatTeam);
  }
  chatLine(name: string, text: string, kind: string, team: number) {
    const el = h(`<div class="cl"><span style="color:${TEAM_COL[team]}">${kind === 'team' ? '(Team) ' : ''}${esc(name)}:</span> ${esc(text)}</div>`);
    const lines = $(this.root, '.chat-lines');
    lines.appendChild(el);
    while (lines.children.length > 8) lines.firstElementChild!.remove();
    setTimeout(() => el.classList.add('fade'), 9000);
  }

  // ---------------------------------------------------------------- buy menu
  toggleBuy(open: boolean) {
    this.buyOpen = open;
    const el = $(this.root, '.buy-menu');
    el.style.display = open ? 'flex' : 'none';
    this.lastBuyRender = '';
    if (open && this.game) this.renderBuy(this.game);
  }
  private renderBuy(gm: ClientGame) {
    const you = gm.you, me = gm.me;
    if (!you || !me) return;
    const key = JSON.stringify([you.credits, you.slots, you.charges, you.boughtItems, you.shieldType, me.sh, me.ag]);
    if (key === this.lastBuyRender) return;
    this.lastBuyRender = key;
    const ag = AGENT_MAP[me.ag];
    const cr = you.credits;
    const owned = (id: string) => you.slots.primary === id || you.slots.secondary === id;
    const card = (id: string) => {
      const w = WEAPONS[id];
      const can = cr >= w.cost || owned(id);
      const dmg = w.damage[0];
      return `<div class="bm-item${owned(id) ? ' owned' : ''}${can ? '' : ' poor'}" data-item="${id}">
        <div class="bm-name">${w.name}</div><div class="bm-cost">${w.cost ? '¤ ' + w.cost : 'FREE'}</div>
        <div class="bm-gun">${weaponSilhouette(w.category)}</div>
        <div class="bm-desc">${esc(w.desc)}<br><span>HEAD ${dmg.head} · BODY ${dmg.body} · ${w.fireRate} RPS · MAG ${w.mag}</span></div>
      </div>`;
    };
    const cats = SHOP_ORDER.map(c => `<div class="bm-col"><div class="bm-cat">${ICON[c.cat] ?? ''} ${c.cat.toUpperCase()}</div>${c.ids.map(card).join('')}</div>`).join('');
    const shield = (id: 'light' | 'heavy') => {
      const d = id === 'light' ? LIGHT_SHIELD : HEAVY_SHIELD;
      const own = you.boughtItems.includes(id) || (you.shieldType === (id === 'light' ? 1 : 2));
      return `<div class="bm-item small${own ? ' owned' : ''}${cr >= d.cost || own ? '' : ' poor'}" data-item="${id}"><div class="bm-name">${id === 'light' ? 'Light' : 'Heavy'} Shields</div><div class="bm-cost">¤ ${d.cost}</div><div class="bm-desc">+${d.amount} shield</div></div>`;
    };
    const abil = (['C', 'Q', 'E', 'X'] as AbilitySlot[]).map(s => {
      const a = ag.abilities[s];
      const ch = you.charges[s];
      const dots = s === 'X' ? `${you.ult}/${you.ultMax} pts` : Array.from({ length: a.maxCharges }, (_, k) => `<i class="${k < ch ? 'on' : ''}"></i>`).join('');
      const buyable = a.cost > 0 && ch < a.maxCharges;
      return `<div class="bm-ab${buyable ? '' : ' na'}${buyable && cr < a.cost ? ' poor' : ''}" data-item="${a.cost > 0 ? 'ab:' + s : ''}">
        <div class="ab-icon">${abilityGlyph(a.kind)}</div><div><div class="bm-name">${a.name} <small>[${s}]</small></div><div class="bm-desc">${esc(a.desc)}</div></div>
        <div class="bm-abr"><div class="ab-dots">${dots}</div><div class="bm-cost">${a.cost > 0 ? '¤ ' + a.cost : s === 'X' ? 'ULT' : 'FREE'}</div></div></div>`;
    }).join('');
    const loadout = `<div class="bm-load"><div>PRIMARY <b>${you.slots.primary ? WEAPONS[you.slots.primary].name : '—'}</b></div><div>SIDEARM <b>${you.slots.secondary ? WEAPONS[you.slots.secondary].name : '—'}</b></div><div>SHIELD <b>${you.shieldType === 2 ? 'Heavy' : you.shieldType === 1 ? 'Light' : '—'}</b></div></div>`;
    const el = $(this.root, '.buy-menu');
    el.innerHTML = `<div class="bm-head"><div class="bm-title">BUY MENU</div><div class="bm-credits">¤ ${cr}</div><div class="bm-hint">Left-click buy · Right-click / long-press sell (this round) · ${keyLabel(settings.keys.buy)}/Esc close</div><button class="btn small bm-close" data-close>CLOSE ✕</button></div>
      <div class="bm-quick"><span>QUICK BUY</span>
        <button class="btn small${cr >= 3900 ? ' primary' : ''}" data-quick="full">FULL · rifle + heavy shield</button>
        <button class="btn small" data-quick="half">HALF · SMG/marshal + light</button>
        <button class="btn small" data-quick="eco">ECO · pistol + abilities</button>
        <button class="btn small" data-quick="rebuy">REBUY LAST</button></div>
      <div class="bm-grid">${cats}<div class="bm-col"><div class="bm-cat">⛨ SHIELDS</div>${shield('light')}${shield('heavy')}<div class="bm-cat" style="margin-top:14px">✦ ABILITIES</div>${abil}${loadout}</div></div>`;
    if (!el.dataset.bound) {
      el.dataset.bound = '1';
      el.addEventListener('click', (e) => { const q = (e.target as HTMLElement).closest<HTMLElement>('[data-quick]'); if (q) { this.quickBuy(q.dataset.quick!); return; } if ((e.target as HTMLElement).closest('[data-close]')) { this.toggleBuy(false); if (this.game) { this.game.uiBlocking = false; this.game.lock(); } return; } const n = (e.target as HTMLElement).closest<HTMLElement>('[data-item]'); if (n?.dataset.item) net.send({ t: 'buy', item: n.dataset.item }); });
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); const n = (e.target as HTMLElement).closest<HTMLElement>('[data-item]'); if (n?.dataset.item) net.send({ t: 'sell', item: n.dataset.item }); });
    }
  }

  /** Sends a sequence of buys (server validates each one). */
  quickBuy(kind: string) {
    const gm = this.game; if (!gm?.you || !gm.me) return;
    const cr = gm.you.credits;
    const fav = localStorage.getItem('bs.favRifle') || 'vandal';
    let items: string[] = [];
    const abilities = ['ab:C', 'ab:Q', 'ab:C', 'ab:Q'];
    if (kind === 'full') items = [cr >= 5700 && fav === 'operator' ? 'operator' : fav === 'operator' ? 'vandal' : fav, 'heavy', ...abilities];
    if (kind === 'half') items = [cr >= 2050 + 400 ? 'spectre' : cr >= 1350 ? 'marshal' : 'stinger', 'light', 'ab:C'];
    if (kind === 'eco') items = [cr >= 1300 ? 'sheriff' : cr >= 500 ? 'ghost' : '', ...abilities].filter(Boolean);
    if (kind === 'rebuy') { try { items = JSON.parse(localStorage.getItem('bs.lastBuy') || '[]'); } catch { items = []; } }
    this.quietUntil = performance.now() + 1500; // don't spam "not enough credits" for optional extras
    items.forEach((it, i) => setTimeout(() => net.send({ t: 'buy', item: it }), i * 40));
  }
  /** Remember what was bought this round for REBUY. */
  rememberBuys(items: string[]) {
    if (!items.length) return;
    localStorage.setItem('bs.lastBuy', JSON.stringify(items));
    const rifle = items.find(i => ['vandal', 'phantom', 'operator', 'guardian', 'bulldog'].includes(i));
    if (rifle) localStorage.setItem('bs.favRifle', rifle);
  }

  // ---------------------------------------------------------------- scoreboard
  scoreOpen = false;
  showScoreboard(open: boolean) {
    this.scoreOpen = open;
    $(this.root, '.scoreboard').style.display = open ? 'block' : 'none';
    if (open && this.game) this.renderScoreboard(this.game);
  }
  private renderScoreboard(gm: ClientGame) {
    const me = gm.me; if (!me || !gm.round) return;
    const all = [...gm.players.values()].map(p => p.last).concat([me]);
    const row = (p: PlayerSnap) => {
      const a = AGENT_MAP[p.ag];
      const mate = p.tm === me.tm;
      return `<tr class="${p.a ? '' : 'dead'}${p.id === gm.myId ? ' me' : ''}"><td><img src="${agentPortrait(p.ag, 64)}"></td><td class="sb-name">${esc(p.id === gm.myId ? this.myName : this.names.get(p.id) ?? '?')}${p.f & PF.BOT ? ' <small>BOT</small>' : ''}<div style="color:${ROLE_COLORS[a.role]}">${a.name}</div></td>
        <td>${p.k}</td><td>${p.d}</td><td>${p.as}</td><td>${mate && p.cr >= 0 ? '¤ ' + p.cr : ''}</td><td>${mate || !p.a ? (p.pw ? WEAPONS[p.pw]?.name ?? '' : '') : ''}</td><td>${mate && p.ult >= 0 ? `${p.ult}/${a.abilities.X.ultPoints}` : ''}</td><td>${p.f & PF.BOT ? 'BOT' : p.id === gm.myId ? Math.round(net.rtt) : p.ping}</td></tr>`;
    };
    const head = `<tr><th></th><th>PLAYER</th><th>K</th><th>D</th><th>A</th><th>CREDITS</th><th>WEAPON</th><th>ULT</th><th>PING</th></tr>`;
    const sort = (a: PlayerSnap, b: PlayerSnap) => b.k - a.k || a.d - b.d;
    const mine = all.filter(p => p.tm === me.tm).sort(sort), theirs = all.filter(p => p.tm !== me.tm).sort(sort);
    const r = gm.round;
    const myScore = me.tm === Team.Attack ? r.score[0] : r.score[1];
    const their = me.tm === Team.Attack ? r.score[1] : r.score[0];
    $(this.root, '.scoreboard').innerHTML = `<div class="sb-title"><span class="sb-us">${myScore}</span> SCOREBOARD · ROUND ${r.num} <span class="sb-them">${their}</span></div>
      <table class="sb-t us">${head}${mine.map(row).join('')}</table><table class="sb-t them">${head}${theirs.map(row).join('')}</table>`;
  }

  // ---------------------------------------------------------------- pause / practice tools
  showPause(open: boolean, first = false) {
    const el = $(this.root, '.pause');
    if (!open || this.buyOpen || this.chatOpen || !this.game) { el.style.display = 'none'; return; }
    const practice = this.game.practice;
    el.innerHTML = `<div class="pause-card"><div class="pause-title">${first ? 'READY?' : 'PAUSED'}</div><div class="pause-sub">${first ? (document.body.classList.contains('touch') ? 'Left thumb: move stick · Right thumb: drag to look · ◎ fire (drag while firing to aim) · tap ability icons to cast · tap the weapon box to switch · hold E to plant/defuse.' : 'Click below to lock your mouse and play. WASD move · Mouse aim/shoot · B buy · 4-7 abilities · E plant/defuse · Tab scores.') : 'The match keeps running — tap Resume to return.'}</div>
      <button class="btn primary" data-a="resume">${first ? (document.body.classList.contains('touch') ? 'TAP TO PLAY' : 'CLICK TO PLAY') : 'RESUME'}</button>
      ${practice ? `<div class="practice-tools"><div class="pt-title">PRACTICE TOOLS</div>
        <button class="btn" data-p="bots">+3 Enemy Bots</button><button class="btn" data-p="dummy">+ Target Dummy</button><button class="btn" data-p="clearBots">Clear Bots</button>
        <button class="btn" data-p="credits">Max Credits</button><button class="btn" data-p="abilities">Refill Abilities</button><button class="btn" data-p="heal">Heal + Shield</button><button class="btn" data-p="reset">Reset Position / Spike</button></div>` : ''}
      <button class="btn" data-a="settings">SETTINGS</button>
      ${this.isHost() && !practice ? '<button class="btn" data-a="lobby">END MATCH → LOBBY</button>' : ''}
      <button class="btn danger" data-a="leave">LEAVE MATCH</button></div>`;
    el.style.display = 'flex';
    el.querySelectorAll<HTMLElement>('[data-a]').forEach(b => b.addEventListener('click', () => {
      audio.play('ui');
      const a = b.dataset.a;
      if (a === 'resume') { el.style.display = 'none'; this.game?.lock(); }
      if (a === 'settings') this.onSettings();
      if (a === 'leave') this.onLeave();
      if (a === 'lobby') net.send({ t: 'returnLobby' });
    }));
    el.querySelectorAll<HTMLElement>('[data-p]').forEach(b => b.addEventListener('click', () => { audio.play('ui'); net.send({ t: 'practice', cmd: b.dataset.p as any }); this.toast(b.textContent ?? ''); }));
  }

  // ---------------------------------------------------------------- post match
  postOpen = false;
  showPostMatch(m: Extract<S2C, { t: 'end' }>, myId: number) {
    this.postOpen = true;
    const el = $(this.root, '.postmatch');
    const me = m.stats.find(s => s.id === myId);
    const mySquad = me?.team ?? 0;
    const won = m.winner === mySquad;
    const mvp = m.stats.find(s => s.id === m.mvp);
    const row = (s: typeof m.stats[0]) => `<tr class="${s.id === myId ? 'me' : ''}${s.id === m.mvp ? ' mvp' : ''}"><td><img src="${agentPortrait(s.agent, 64)}"></td><td>${esc(s.name)}${s.isBot ? ' <small>BOT</small>' : ''}${s.id === m.mvp ? ' <b class="mvp-tag">MVP</b>' : ''}</td><td>${s.acs}</td><td>${s.k}/${s.d}/${s.a}</td><td>${s.dmg}</td><td>${s.hs}%</td><td>${s.fb}</td><td>${s.plants}</td><td>${s.defuses}</td></tr>`;
    const head = '<tr><th></th><th>PLAYER</th><th>ACS</th><th>K/D/A</th><th>DMG</th><th>HS%</th><th>FB</th><th>PLANTS</th><th>DEFUSES</th></tr>';
    const sorted = (sq: number) => m.stats.filter(s => s.team === sq).sort((a, b) => b.acs - a.acs).map(row).join('');
    const dur = `${Math.floor(m.duration / 60)}m ${m.duration % 60}s`;
    el.innerHTML = `<div class="pm-card"><div class="pm-result ${won ? 'win' : 'loss'}">${won ? 'VICTORY' : 'DEFEAT'}</div>
      <div class="pm-score">${m.score[mySquad]} : ${m.score[1 - mySquad]}</div><div class="pm-sub">Match duration ${dur}${mvp ? ` · MVP: <b>${esc(mvp.name)}</b> (${mvp.acs} ACS)` : ''}</div>
      <div class="pm-team us">YOUR TEAM</div><table class="sb-t us">${head}${sorted(mySquad)}</table>
      <div class="pm-team them">ENEMY TEAM</div><table class="sb-t them">${head}${sorted(1 - mySquad)}</table>
      <div class="pm-actions"><span class="pm-wait">Returning to lobby shortly…</span><button class="btn danger" data-a="leave">LEAVE</button></div></div>`;
    el.style.display = 'flex';
    el.querySelector<HTMLElement>('[data-a="leave"]')!.addEventListener('click', () => this.onLeave());
    audio.speak(won ? 'Victory' : 'Defeat');
  }
}

function abilityGlyph(kind: string) {
  const g: Record<string, string> = {
    flash: '✸', smoke: '☁', molly: '🔥', slow: '◎', concuss: '✺', concussLine: '≋', recon: '➶', sonar: '◉', revealAll: '⊕', heal: '✚', shieldAura: '⛨',
    trap: '⌁', alarm: '◬', barrier: '▥', dash: '»', updraft: '⇑', stim: '⚡', overdrive: '☄', voltdarts: '⟫', fireline: '♨', lockdown: '⊗', revive: '♥', blast: '✦', blackout: '●', toxic: '☣', shockwave: '◭',
  };
  return g[kind] ?? '✦';
}

function weaponSilhouette(cat: string) {
  const w: Record<string, string> = { Sidearm: 'gun-s', SMG: 'gun-m', Shotgun: 'gun-sg', Rifle: 'gun-r', Sniper: 'gun-sn', Heavy: 'gun-h' };
  return `<div class="sil ${w[cat] ?? ''}"><i></i><b></b><u></u></div>`;
}
