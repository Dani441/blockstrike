// Screen-space objective markers projected from the 3D world: sites, spike, carrier, pings.
// Important markers stick to the screen edge with an arrow when off-screen.
import * as THREE from 'three';
import { Team } from '../../../shared/constants';
import { SITES } from '../../../shared/map';
import type { ClientGame } from '../game/client-game';

interface MarkerSpec { key: string; x: number; y: number; z: number; label: string; sub?: string; cls: string; edge: boolean; minDist?: number }

export interface Ping { id: number; x: number; y: number; z: number; until: number; by: string; kind: 'go' | 'enemy' | 'help' }

export class Markers {
  root: HTMLElement;
  private els = new Map<string, HTMLElement>();
  private v = new THREE.Vector3();
  pings: Ping[] = [];

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'markers';
    parent.prepend(this.root); // below menus/overlays
  }

  addPing(p: Ping) {
    this.pings = this.pings.filter(q => q.by !== p.by);
    this.pings.push(p);
  }

  update(gm: ClientGame, cam: THREE.PerspectiveCamera) {
    const me = gm.me, r = gm.round;
    if (!me || !r) { this.root.style.display = 'none'; return; }
    this.root.style.display = '';
    const specs: MarkerSpec[] = [];
    const sp = r.spike;
    const atk = me.tm === Team.Attack;
    const now = performance.now() / 1000;
    const myPos = new THREE.Vector3(gm.ms.x, gm.ms.y, gm.ms.z);
    const carrying = sp.carrier === gm.myId && sp.state === 'carried';
    // sites
    if (r.phase !== 'end' && r.phase !== 'matchEnd') {
      for (const s of SITES) {
        if (sp.state === 'planted' && sp.site !== s.name) continue;
        if (sp.state === 'planted') continue; // spike marker replaces the site marker
        specs.push({ key: 'site' + s.name, x: s.center.x, y: 3.2, z: s.center.z, label: s.name, cls: 'm-site' + (carrying ? ' hot' : ''), edge: carrying, minDist: 9 });
      }
    }
    // spike
    if (sp.state === 'planted') specs.push({ key: 'spike', x: sp.x, y: sp.y + 1.2, z: sp.z, label: '◆', sub: `${Math.ceil(sp.plantT)}s`, cls: 'm-spike planted', edge: true });
    else if (sp.state === 'dropped' && atk) specs.push({ key: 'spike', x: sp.x, y: sp.y + 0.8, z: sp.z, label: '◆', sub: 'SPIKE', cls: 'm-spike dropped', edge: true });
    else if (sp.state === 'carried' && atk && sp.carrier !== gm.myId) {
      const c = gm.players.get(sp.carrier);
      if (c && c.last.a) specs.push({ key: 'spike', x: c.renderPos.x, y: c.renderPos.y + 2.5, z: c.renderPos.z, label: '◆', cls: 'm-spike carried', edge: false });
    }
    // pings
    this.pings = this.pings.filter(p => p.until > now);
    for (const p of this.pings) {
      const icon = p.kind === 'enemy' ? '!' : p.kind === 'help' ? '+' : '▼';
      specs.push({ key: 'ping' + p.by, x: p.x, y: p.y + 0.6, z: p.z, label: icon, sub: p.by, cls: 'm-ping ' + p.kind, edge: true });
    }

    const W = window.innerWidth, H = window.innerHeight, pad = 46;
    const seen = new Set<string>();
    for (const m of specs) {
      this.v.set(m.x, m.y, m.z);
      const d = this.v.distanceTo(myPos);
      if (m.minDist && d < m.minDist) continue;
      this.v.project(cam);
      const behind = this.v.z > 1;
      let sx = (this.v.x * 0.5 + 0.5) * W, sy = (-this.v.y * 0.5 + 0.5) * H;
      const onScreen = !behind && sx > pad && sx < W - pad && sy > pad && sy < H - pad;
      let arrow = '';
      if (!onScreen) {
        if (!m.edge) continue;
        let dx = sx - W / 2, dy = sy - H / 2;
        if (behind) { dx = -dx; dy = -dy; if (Math.abs(dy) < 1) dy = 1; }
        const k = Math.min((W / 2 - pad) / Math.abs(dx || 1e-3), (H / 2 - pad) / Math.abs(dy || 1e-3));
        sx = W / 2 + dx * k; sy = H / 2 + dy * k;
        arrow = `<i class="m-arrow" style="transform:rotate(${Math.atan2(dy, dx)}rad)"></i>`;
      }
      seen.add(m.key);
      let el = this.els.get(m.key);
      if (!el) { el = document.createElement('div'); this.root.appendChild(el); this.els.set(m.key, el); }
      el.className = 'marker ' + m.cls + (onScreen ? '' : ' edge');
      const html = `${arrow}<div class="m-icon"><span>${m.label}</span></div><div class="m-sub">${m.sub ? m.sub + ' · ' : ''}${Math.round(d)}m</div>`;
      if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
      el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    }
    for (const [k, el] of this.els) if (!seen.has(k)) { el.remove(); this.els.delete(k); }
  }
}
