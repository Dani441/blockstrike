// Touchscreen controls: virtual joystick, drag-to-look, fire/ADS/jump/crouch/reload/use buttons,
// tappable abilities and weapon box, light aim assist. Feeds the same input paths as keyboard/mouse.
import { settings } from '../settings';
import type { ClientGame } from '../game/client-game';

export function isTouchDevice() {
  if (settings.touchControls === 'on') return true;
  if (settings.touchControls === 'off') return false;
  return (navigator.maxTouchPoints > 0 || 'ontouchstart' in window) && matchMedia('(pointer: coarse)').matches;
}

export class TouchControls {
  root: HTMLElement;
  private stick: HTMLElement;
  private knob: HTMLElement;
  private moveId: number | null = null;
  private moveOrigin = { x: 0, y: 0 };
  private lookIds = new Map<number, { x: number; y: number }>();
  private adsOn = false;
  private crouchOn = false;

  constructor(container: HTMLElement, private game: ClientGame) {
    document.body.classList.add('touch');
    const btn = (cls: string, label: string) => `<div class="tb ${cls}" data-b="${cls}">${label}</div>`;
    this.root = document.createElement('div');
    this.root.className = 'touch-ui';
    this.root.innerHTML = `
      <div class="t-look"></div>
      <div class="t-stick"><div class="t-knob"></div></div>
      ${btn('fire', '◎')}${btn('fire2', '◎')}${btn('ads', 'AIM')}${btn('jump', '⤒')}${btn('crouch', '⤓')}
      ${btn('reload', '↻')}${btn('use', 'E')}
      ${btn('ping', '▼')}
      <div class="t-top">${btn('buy', 'BUY')}${btn('score', 'SCORES')}${btn('pause', 'II')}</div>
      <div class="t-rotate">Rotate your device to landscape ↻</div>`;
    container.appendChild(this.root);
    this.stick = this.root.querySelector('.t-stick')!;
    this.knob = this.root.querySelector('.t-knob')!;
    const opt = { passive: false } as AddEventListenerOptions;
    this.root.addEventListener('touchstart', this.onStart, opt);
    this.root.addEventListener('touchmove', this.onMove, opt);
    this.root.addEventListener('touchend', this.onEnd, opt);
    this.root.addEventListener('touchcancel', this.onEnd, opt);
  }

  /** Called every frame: let taps reach HUD menus (pause/buy/post-match) when the game isn't active. */
  sync() {
    const g = this.game;
    const active = g.locked && !g.hud.buyOpen && !g.hud.postOpen;
    this.root.classList.toggle('inactive', !active);
    // contextual buttons: only show what's useful right now
    const r = g.round;
    const useBtn = this.root.querySelector('[data-b="use"]') as HTMLElement;
    useBtn.style.display = g.hud.useAvailable || (g.me && g.me.f & 3) || g.keys.has(settings.keys.use) ? '' : 'none';
    (this.root.querySelector('[data-b="buy"]') as HTMLElement).style.display = g.you?.canBuy ? '' : 'none';
    const w = g.heldId();
    (this.root.querySelector('[data-b="ads"]') as HTMLElement).style.display = w === 'knife' ? 'none' : '';
    (this.root.querySelector('[data-b="reload"]') as HTMLElement).style.display = w === 'knife' || g.cur === 'ult' ? 'none' : '';
    void r;
  }

  destroy() {
    this.root.remove();
    document.body.classList.remove('touch');
  }

  private K() { return settings.keys; }

  private setKey(code: string, down: boolean) {
    const g = this.game;
    if (down) { g.keys.add(code); g.tapped.add(code); (g as any).handleBound(code, true); }
    else g.keys.delete(code);
  }

  /** Ability icons and the weapon box live in the HUD underneath this layer. Returns true if handled. */
  private hudTap(x: number, y: number): boolean {
    const g = this.game;
    const under = document.elementsFromPoint(x, y) as HTMLElement[];
    const ab = under.map(el => el.closest?.('.ab') as HTMLElement | null).find(Boolean);
    if (ab) {
      const i = [...(ab.parentElement?.children ?? [])].indexOf(ab);
      if (i >= 0) g.castLocal(i + 1);
      return true;
    }
    if (under.some(el => el.closest?.('.weapon-box'))) {
      const order: ('primary' | 'secondary' | 'melee')[] = ['primary', 'secondary', 'melee'];
      let i = order.indexOf(g.cur === 'ult' ? 'melee' : g.cur);
      for (let k = 0; k < 3; k++) { i = (i + 1) % 3; const s = order[i]; if (s === 'melee' || (s === 'primary' && g.you?.slots.primary) || (s === 'secondary' && g.you?.slots.secondary)) { g.switchLocal(s); break; } }
      return true;
    }
    return false;
  }

  private onStart = (e: TouchEvent) => {
    e.preventDefault();
    const g = this.game;
    for (const t of Array.from(e.changedTouches)) {
      const el = (document.elementFromPoint(t.clientX, t.clientY) as HTMLElement | null)?.closest?.('[data-b]') as HTMLElement | null;
      const b = el?.dataset.b;
      if (!g.locked && b !== 'pause') continue;
      // dead: tap anywhere to cycle spectate
      if (g.me && !g.me.a && !b) { g.cycleSpectate(1); continue; }
      if (b) {
        el!.classList.add('on');
        (t as any)._btn = b;
        switch (b) {
          case 'fire': case 'fire2': g.mouseBtn |= 1; g.mouseTap |= 1; this.lookIds.set(t.identifier, { x: t.clientX, y: t.clientY }); break;
          case 'ads': this.adsOn = !this.adsOn; if (this.adsOn) g.mouseBtn |= 2; else g.mouseBtn &= ~2; el!.classList.toggle('latched', this.adsOn); break;
          case 'jump': this.setKey(this.K().jump, true); break;
          case 'crouch': this.crouchOn = !this.crouchOn; this.setKey(this.K().crouch, this.crouchOn); el!.classList.toggle('latched', this.crouchOn); break;
          case 'walk': { const on = !g.keys.has(this.K().walk); this.setKey(this.K().walk, on); el!.classList.toggle('latched', on); break; }
          case 'reload': this.setKey(this.K().reload, true); break;
          case 'use': this.setKey(this.K().use, true); break;
          case 'drop': this.setKey(this.K().drop, true); break;
          case 'buy': this.press(this.K().buy); break;
          case 'score': g.hud.showScoreboard(true); break;
          case 'pause': g.unlock(); g.hud.showPause(true); break;
          case 'ping': g.sendPing(); break;
        }
        this.btnTouches.set(t.identifier, el!);
        continue;
      }
      if (g.me?.a && this.hudTap(t.clientX, t.clientY)) continue;
      if (t.clientX < window.innerWidth * 0.4 && this.moveId === null) {
        this.moveId = t.identifier;
        this.moveOrigin = { x: t.clientX, y: t.clientY };
        this.stick.style.left = `${t.clientX}px`; this.stick.style.top = `${t.clientY}px`;
        this.stick.classList.add('active');
        this.knob.style.transform = 'translate(-50%,-50%)';
      } else {
        this.lookIds.set(t.identifier, { x: t.clientX, y: t.clientY });
      }
    }
  };
  private btnTouches = new Map<number, HTMLElement>();

  private press(code: string) {
    document.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    setTimeout(() => document.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true })), 30);
  }

  private onMove = (e: TouchEvent) => {
    e.preventDefault();
    const g = this.game;
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === this.moveId) {
        const dx = t.clientX - this.moveOrigin.x, dy = t.clientY - this.moveOrigin.y;
        const R = 55;
        const L = Math.hypot(dx, dy);
        const k = L > R ? R / L : 1;
        this.knob.style.transform = `translate(calc(-50% + ${dx * k}px), calc(-50% + ${dy * k}px))`;
        const nx = (dx * k) / R, ny = (dy * k) / R;
        const dead = 0.15;
        g.touchMove.x = Math.abs(nx) < dead ? 0 : nx;
        g.touchMove.z = Math.abs(ny) < dead ? 0 : -ny;
        continue;
      }
      const prev = this.lookIds.get(t.identifier);
      if (prev) {
        const dx = t.clientX - prev.x, dy = t.clientY - prev.y;
        this.lookIds.set(t.identifier, { x: t.clientX, y: t.clientY });
        g.touchLook(dx, dy);
      }
    }
  };

  private onEnd = (e: TouchEvent) => {
    e.preventDefault();
    const g = this.game;
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === this.moveId) {
        this.moveId = null; g.touchMove.x = 0; g.touchMove.z = 0;
        this.stick.classList.remove('active');
      }
      this.lookIds.delete(t.identifier);
      const el = this.btnTouches.get(t.identifier);
      if (el) {
        this.btnTouches.delete(t.identifier);
        el.classList.remove('on');
        const b = el.dataset.b;
        if (b === 'fire' || b === 'fire2') { const still = [...this.btnTouches.values()].some(x => x.dataset.b?.startsWith('fire')); if (!still) g.mouseBtn &= ~1; }
        if (b === 'jump') this.setKey(this.K().jump, false);
        if (b === 'reload') this.setKey(this.K().reload, false);
        if (b === 'use') this.setKey(this.K().use, false);
        if (b === 'drop') this.setKey(this.K().drop, false);
        if (b === 'score') g.hud.showScoreboard(false);
      }
    }
  };

  /** Reset latched toggles (e.g. on death / round change). */
  reset() {
    this.adsOn = false; this.game.mouseBtn = 0;
    this.root.querySelectorAll('.latched').forEach(el => el.classList.remove('latched'));
    if (this.crouchOn) { this.crouchOn = false; this.setKey(this.K().crouch, false); }
  }
}
