// Settings panel shared by the main menu and the in-game pause menu.
import { settings, saveSettings, resetSettings, KEY_LABELS, keyLabel, type Keybinds } from '../settings';
import { audio } from '../game/audio';

export function openSettings(parent: HTMLElement, onClose: () => void) {
  const el = document.createElement('div');
  el.className = 'modal settings-modal';
  let tab = 'general';
  const render = () => {
    const s = settings;
    const c = s.crosshair;
    const slider = (id: string, label: string, v: number, min: number, max: number, step: number, fmt = (x: number) => String(x)) =>
      `<label class="set-row"><span>${label}</span><input type="range" data-k="${id}" min="${min}" max="${max}" step="${step}" value="${v}"><em>${fmt(v)}</em></label>`;
    const check = (id: string, label: string, v: boolean) => `<label class="set-row"><span>${label}</span><input type="checkbox" data-k="${id}" ${v ? 'checked' : ''}></label>`;
    let body = '';
    if (tab === 'general') body = `
      <label class="set-row"><span>Player name</span><input type="text" data-k="name" maxlength="16" value="${s.name.replace(/"/g, '')}"></label>
      ${slider('sensitivity', 'Mouse sensitivity', s.sensitivity, 0.1, 4, 0.05, x => x.toFixed(2))}
      ${slider('adsSensitivity', 'Scoped / ADS sensitivity multiplier', s.adsSensitivity, 0.2, 2, 0.05, x => x.toFixed(2))}
      ${check('invertY', 'Invert mouse Y', s.invertY)}
      ${slider('fov', 'Field of view (horizontal)', s.fov, 70, 120, 1, x => x + '°')}
      ${check('showFps', 'Show FPS / ping', s.showFps)}
      ${check('viewBob', 'View bob & strafe tilt', s.viewBob)}
      <div class="set-row"><span>Touch controls</span><div class="seg">${['auto', 'on', 'off'].map(q => `<button class="btn small ${s.touchControls === q ? 'primary' : ''}" data-tc="${q}">${q.toUpperCase()}</button>`).join('')}</div></div>
      ${slider('touchSensitivity', 'Touch look sensitivity', s.touchSensitivity, 0.2, 3, 0.05, x => x.toFixed(2))}
      ${check('aimAssist', 'Touch aim assist (light)', s.aimAssist)}
      <div class="set-row"><span>Fullscreen</span><button class="btn small" data-act="fullscreen">${document.fullscreenElement ? 'EXIT FULLSCREEN' : 'GO FULLSCREEN'}</button></div>`;
    if (tab === 'graphics') body = `
      <div class="set-row"><span>Graphics quality</span><div class="seg">${['low', 'medium', 'high'].map(q => `<button class="btn small ${s.quality === q ? 'primary' : ''}" data-q="${q}">${q.toUpperCase()}</button>`).join('')}</div></div>
      ${slider('renderScale', 'Render scale', s.renderScale, 0.5, 1.5, 0.05, x => Math.round(x * 100) + '%')}
      <p class="set-note">Low: no shadows, fewer particles. Medium: shadows. High: soft shadows, more lights and particles. Quality and render scale apply on the next match load.</p>`;
    if (tab === 'audio') body = `
      ${slider('masterVolume', 'Master volume', s.masterVolume, 0, 1, 0.01, x => Math.round(x * 100) + '%')}
      ${slider('sfxVolume', 'Effects volume', s.sfxVolume, 0, 1, 0.01, x => Math.round(x * 100) + '%')}
      ${slider('musicVolume', 'Ambience volume', s.musicVolume, 0, 1, 0.01, x => Math.round(x * 100) + '%')}
      ${check('announcer', 'Announcer voice (browser speech)', s.announcer)}`;
    if (tab === 'crosshair') body = `
      <div class="xhair-preview"><div class="xh-box"></div></div>
      <label class="set-row"><span>Colour</span><input type="color" data-k="crosshair.color" value="${c.color}"></label>
      ${slider('crosshair.thickness', 'Thickness', c.thickness, 1, 6, 1)}
      ${slider('crosshair.length', 'Line length', c.length, 0, 20, 1)}
      ${slider('crosshair.gap', 'Gap', c.gap, 0, 16, 1)}
      ${slider('crosshair.opacity', 'Opacity', c.opacity, 0.2, 1, 0.05, x => Math.round(x * 100) + '%')}
      ${check('crosshair.dot', 'Centre dot', c.dot)}
      ${check('crosshair.outline', 'Outline', c.outline)}`;
    if (tab === 'keys') body = `<div class="keys-list">${(Object.keys(KEY_LABELS) as (keyof Keybinds)[]).map(k => `<div class="set-row"><span>${KEY_LABELS[k]}</span><button class="btn small key-btn" data-key="${k}">${keyLabel(s.keys[k])}</button></div>`).join('')}</div>
      <p class="set-note">Click a binding, then press a key or mouse side button. Esc cancels.</p>`;
    el.innerHTML = `<div class="modal-card wide"><div class="modal-head"><div class="modal-title">SETTINGS</div><button class="btn small" data-act="close">✕</button></div>
      <div class="tabs">${['general', 'graphics', 'audio', 'crosshair', 'keys'].map(t => `<button class="tab ${t === tab ? 'on' : ''}" data-tab="${t}">${t.toUpperCase()}</button>`).join('')}</div>
      <div class="set-body">${body}</div>
      <div class="modal-foot"><button class="btn" data-act="reset">RESET TO DEFAULTS</button><button class="btn primary" data-act="close">DONE</button></div></div>`;
    if (tab === 'crosshair') drawPreview();
    bind();
  };
  const drawPreview = () => {
    const c = settings.crosshair;
    const box = el.querySelector('.xh-box') as HTMLElement;
    if (!box) return;
    const o = c.outline ? 'box-shadow:0 0 0 1px rgba(0,0,0,0.8);' : '';
    const bar = (x: number, y: number, w: number, hh: number) => `<div style="position:absolute;left:calc(50% + ${x}px);top:calc(50% + ${y}px);width:${w}px;height:${hh}px;background:${c.color};opacity:${c.opacity};${o}"></div>`;
    const t = c.thickness, L = c.length, g = c.gap;
    box.innerHTML = bar(-t / 2, -g - L, t, L) + bar(-t / 2, g, t, L) + bar(-g - L, -t / 2, L, t) + bar(g, -t / 2, L, t) + (c.dot ? bar(-t / 2, -t / 2, t, t) : '');
  };
  const setPath = (path: string, v: any) => {
    const parts = path.split('.');
    let o: any = settings;
    for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
    o[parts[parts.length - 1]] = v;
  };
  const bind = () => {
    el.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab!; audio.play('ui'); render(); });
    el.querySelectorAll<HTMLElement>('[data-act]').forEach(b => b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'close') { saveSettings(); el.remove(); onClose(); }
      if (a === 'reset') { resetSettings(); render(); }
      if (a === 'fullscreen') { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); setTimeout(render, 300); }
    });
    el.querySelectorAll<HTMLElement>('[data-tc]').forEach(b => b.onclick = () => { settings.touchControls = b.dataset.tc as any; saveSettings(); render(); });
    el.querySelectorAll<HTMLElement>('[data-q]').forEach(b => b.onclick = () => { settings.quality = b.dataset.q as any; saveSettings(); render(); });
    el.querySelectorAll<HTMLInputElement>('input[data-k]').forEach(inp => {
      inp.oninput = () => {
        const k = inp.dataset.k!;
        const v = inp.type === 'checkbox' ? inp.checked : inp.type === 'range' ? parseFloat(inp.value) : inp.value;
        setPath(k, v);
        const em = inp.parentElement?.querySelector('em');
        if (em && inp.type === 'range') em.textContent = String(k.includes('Volume') || k === 'renderScale' || k.endsWith('opacity') ? Math.round((v as number) * 100) + '%' : k === 'fov' ? v + '°' : v);
        if (k.startsWith('crosshair')) drawPreview();
        saveSettings();
      };
      if (inp.type === 'checkbox') inp.onchange = inp.oninput;
    });
    el.querySelectorAll<HTMLElement>('.key-btn').forEach(b => b.onclick = () => {
      b.textContent = 'PRESS A KEY…'; b.classList.add('listening');
      const done = (code: string | null) => {
        document.removeEventListener('keydown', kd, true); document.removeEventListener('mousedown', md, true);
        if (code) { (settings.keys as any)[b.dataset.key!] = code; saveSettings(); }
        render();
      };
      const kd = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); done(e.code === 'Escape' ? null : e.code); };
      const md = (e: MouseEvent) => { if (e.button >= 3) { e.preventDefault(); done(e.button === 3 ? 'Mouse3' : 'Mouse4'); } };
      setTimeout(() => { document.addEventListener('keydown', kd, true); document.addEventListener('mousedown', md, true); }, 0);
    });
  };
  render();
  parent.appendChild(el);
}
