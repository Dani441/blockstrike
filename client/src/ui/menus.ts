// Main menu, play menu, lobby (teams, agent select, host settings), collection viewer.
import * as THREE from 'three';
import { AGENTS, AGENT_MAP, ROLE_COLORS, ABILITY_SLOTS } from '../../../shared/agents';
import { WEAPONS, SHOP_ORDER } from '../../../shared/weapons';
import { Team, BUILD_ID } from '../../../shared/constants';
import type { LobbySettings, S2C } from '../../../shared/protocol';
import { net } from '../net';
import { settings, saveSettings } from '../settings';
import { agentPortrait, buildCharacter, buildWeapon, animateCharacter } from '../game/models';
import { audio } from '../game/audio';
import { openSettings } from './settings-panel';

type LobbyMsg = Extract<S2C, { t: 'lobby' }>;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function connText() {
  if (net.connected) return '● Connected to game server';
  if (net.misconfigured()) return '○ No game server configured — set BLOCKSTRIKE_SERVER in config.js (see DEPLOY.md)';
  return '○ Connecting… (a sleeping free Render server can take up to a minute to wake)';
}

export class Menus {
  root: HTMLElement;
  lobby: LobbyMsg | null = null;
  screen: 'main' | 'play' | 'lobby' | 'collection' | 'connecting' | 'hidden' = 'main';
  private collectionCleanup: (() => void) | null = null;
  private pendingJoin: string | null = null;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'menus';
    container.appendChild(this.root);
    const params = new URLSearchParams(location.search);
    this.pendingJoin = params.get('join');
    document.addEventListener('mouseover', (e) => { if ((e.target as HTMLElement).closest?.('.btn, .agent-card, .mode-card')) audio.play('uiHover'); });
  }

  show(s: Menus['screen']) {
    this.screen = s;
    this.collectionCleanup?.(); this.collectionCleanup = null;
    this.root.style.display = s === 'hidden' ? 'none' : '';
    if (s === 'main') this.renderMain();
    if (s === 'play') this.renderPlay();
    if (s === 'lobby') this.renderLobby();
    if (s === 'collection') this.renderCollection();
    if (s === 'connecting') this.root.innerHTML = `<div class="menu-bg"></div><div class="center-msg">CONNECTING TO SERVER…</div>`;
  }

  needName(): boolean { return !settings.name.trim(); }

  private bg() { return `<div class="menu-bg"><div class="bg-blocks">${Array.from({ length: 18 }, (_, i) => `<i style="left:${(i * 37) % 100}%;animation-delay:${-i * 1.7}s;width:${30 + (i * 13) % 60}px;height:${30 + (i * 13) % 60}px"></i>`).join('')}</div></div>`; }

  renderMain() {
    const name = settings.name;
    this.root.innerHTML = `${this.bg()}
      <div class="main-menu">
        <div class="logo"><span class="logo-b">BLOCK</span><span class="logo-s">STRIKE</span><div class="logo-tag">5v5 TACTICAL · BIND</div></div>
        <div class="name-box"><label>PLAYER NAME</label><input class="name-input" maxlength="16" placeholder="Enter a name" value="${esc(name)}"></div>
        <div class="menu-buttons">
          <button class="btn big primary" data-go="play">PLAY</button>
          <button class="btn big" data-go="practice">PRACTICE</button>
          <button class="btn big" data-go="collection">COLLECTION</button>
          <button class="btn big" data-go="settings">SETTINGS</button>
          <button class="btn big" data-go="exit">EXIT</button>
        </div>
        <div class="join-box"><input class="code-input" maxlength="5" placeholder="ROOM CODE"><button class="btn" data-go="join">JOIN</button></div>
        <div class="conn-status">${connText()}</div>
      </div>
      <div class="build-id">${BUILD_ID}</div>`;
    const nameInput = this.root.querySelector('.name-input') as HTMLInputElement;
    nameInput.oninput = () => { settings.name = nameInput.value.replace(/[^\w \-.]/g, '').slice(0, 16); saveSettings(); };
    const codeInput = this.root.querySelector('.code-input') as HTMLInputElement;
    if (this.pendingJoin) codeInput.value = this.pendingJoin.toUpperCase();
    codeInput.oninput = () => { codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    codeInput.onkeydown = (e) => { if (e.key === 'Enter') this.join(codeInput.value); };
    this.root.querySelectorAll<HTMLElement>('[data-go]').forEach(b => b.onclick = () => {
      audio.init(); audio.play('ui');
      const go = b.dataset.go;
      if ((go === 'play' || go === 'practice' || go === 'join') && !this.ensureName()) return;
      if (go === 'play') this.show('play');
      if (go === 'practice') { net.send({ t: 'create', practice: true }); }
      if (go === 'collection') this.show('collection');
      if (go === 'settings') openSettings(document.body, () => this.renderMain());
      if (go === 'join') this.join(codeInput.value);
      if (go === 'exit') this.exit();
    });
  }

  private ensureName() {
    if (settings.name.trim()) { this.hello(); return true; }
    const inp = this.root.querySelector('.name-input') as HTMLInputElement | null;
    inp?.focus(); inp?.classList.add('shake'); setTimeout(() => inp?.classList.remove('shake'), 500);
    this.flash('Enter a player name first');
    return false;
  }
  private helloName = '';
  private hello() {
    if (this.helloName !== settings.name) { this.helloName = settings.name; net.send({ t: 'hello', name: settings.name, token: net.token || undefined }); }
  }

  join(code: string) {
    if (!this.ensureName()) return;
    code = code.trim().toUpperCase();
    if (code.length < 4) { this.flash('Enter a valid room code'); return; }
    net.send({ t: 'join', code });
  }

  exit() {
    this.root.innerHTML = `${this.bg()}<div class="center-msg">THANKS FOR PLAYING<br><small>You can close this tab now.</small><br><button class="btn" data-back>BACK TO MENU</button></div>`;
    (this.root.querySelector('[data-back]') as HTMLElement).onclick = () => this.show('main');
    try { window.close(); } catch { /* browsers only allow closing script-opened tabs */ }
  }

  flash(msg: string) {
    const el = document.createElement('div');
    el.className = 'menu-toast'; el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2800);
  }

  renderPlay() {
    const modes = [
      { id: 'competitive', name: 'COMPETITIVE', desc: 'First to 13 · side swap at 12 · win-by-two overtime', icon: '◆' },
      { id: 'unrated', name: 'UNRATED', desc: 'First to 13 · side swap at 12 · sudden death at 12–12', icon: '◇' },
      { id: 'swift', name: 'SWIFT', desc: 'Short match · first to 5 · swap at 4', icon: '»' },
      { id: 'custom', name: 'CUSTOM GAME', desc: 'Pick the rounds to win and tune every lobby option', icon: '⚙' },
    ];
    this.root.innerHTML = `${this.bg()}<div class="play-menu"><div class="pm-header"><button class="btn" data-back>‹ BACK</button><h1>PLAY</h1></div>
      <div class="mode-grid">${modes.map(m => `<div class="mode-card" data-mode="${m.id}"><div class="mode-icon">${m.icon}</div><div class="mode-name">${m.name}</div><div class="mode-desc">${m.desc}</div><div class="mode-cta">CREATE PRIVATE LOBBY</div></div>`).join('')}</div>
      <div class="private-join"><h2>PRIVATE LOBBY</h2><p>Have a code from a friend? Join their lobby directly.</p><div class="join-box"><input class="code-input" maxlength="5" placeholder="ROOM CODE"><button class="btn primary" data-join>JOIN LOBBY</button></div></div></div>`;
    (this.root.querySelector('[data-back]') as HTMLElement).onclick = () => { audio.play('ui'); this.show('main'); };
    this.root.querySelectorAll<HTMLElement>('[data-mode]').forEach(c => c.onclick = () => {
      audio.play('ui');
      if (!settings.name.trim()) { this.show('main'); this.flash('Enter a player name first'); return; }
      this.hello();
      net.send({ t: 'create', settings: { mode: c.dataset.mode as any, roundsToWin: c.dataset.mode === 'custom' ? 7 : 13 } });
    });
    const ci = this.root.querySelector('.code-input') as HTMLInputElement;
    ci.oninput = () => { ci.value = ci.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    ci.onkeydown = (e) => { if (e.key === 'Enter') this.join(ci.value); };
    (this.root.querySelector('[data-join]') as HTMLElement).onclick = () => this.join(ci.value);
  }

  // ---------------------------------------------------------------- lobby
  setLobby(m: LobbyMsg) { this.lobby = m; if (this.screen === 'lobby') this.renderLobby(); }

  renderLobby() {
    const L = this.lobby;
    if (!L) return;
    const myId = net.myId;
    const me = L.players.find(p => p.id === myId);
    const isHost = L.hostId === myId;
    const s = L.settings;
    const team = (t: Team) => {
      const list = L.players.filter(p => p.team === t);
      const slots = [...list, ...Array.from({ length: Math.max(0, 5 - list.length) }, () => null)];
      return slots.map(p => p ? `<div class="slot ${p.id === myId ? 'me' : ''} ${p.isBot ? 'bot' : ''}">
        <img src="${agentPortrait(p.agent, 96)}"><div class="slot-info"><div class="slot-name">${p.isHost ? '<span class="crown">♛</span> ' : ''}${esc(p.name)}</div>
        <div class="slot-agent" style="color:${ROLE_COLORS[AGENT_MAP[p.agent].role]}">${AGENT_MAP[p.agent].name}${p.isBot ? ` · BOT (${(p.difficulty ?? '').toUpperCase()})` : ''}</div></div>
        <div class="slot-conn ${p.connected ? 'on' : 'off'}" title="${p.connected ? 'Connected' : 'Disconnected'}">${p.connected ? '●' : '○'}</div></div>` : `<div class="slot empty">${s.botFill ? 'Bot slot (capped by Max bots)' : 'Open slot'}</div>`).join('');
    };
    const myTeamAgents = new Set(L.players.filter(p => p.team === me?.team && p.id !== myId && !p.isBot).map(p => p.agent));
    const agents = AGENTS.map(a => `<div class="agent-card ${me?.agent === a.id ? 'sel' : ''} ${myTeamAgents.has(a.id) ? 'taken' : ''}" data-agent="${a.id}" title="${esc(a.bio)}">
      <img src="${agentPortrait(a.id, 96)}"><div class="ac-name">${a.name}</div><div class="ac-role" style="color:${ROLE_COLORS[a.role]}">${a.role}</div></div>`).join('');
    const myAgent = me ? AGENT_MAP[me.agent] : null;
    const abil = myAgent ? ABILITY_SLOTS.map(sl => { const a = myAgent.abilities[sl]; return `<div class="la"><b>${sl}</b> ${a.name}<span>${esc(a.desc)}${a.cost ? ` · ¤${a.cost}` : a.ultPoints ? ` · ${a.ultPoints} ult pts` : ' · free'}</span></div>`; }).join('') : '';
    const opt = (k: keyof LobbySettings, label: string, input: string) => `<label class="lopt"><span>${label}</span>${input}</label>`;
    const dis = isHost ? '' : 'disabled';
    const humans = L.players.filter(p => !p.isBot).length;
    const shareUrl = `${location.origin}${location.pathname}?join=${L.code}`;
    this.root.innerHTML = `${this.bg()}<div class="lobby">
      <div class="lobby-head"><button class="btn" data-leave>‹ LEAVE</button>
        <div class="code-box"><div class="code-label">ROOM CODE</div><div class="code">${L.code}</div><button class="btn small" data-copy>COPY INVITE LINK</button></div>
        <div class="lobby-mode">${s.mode.toUpperCase()} · BIND · ${humans} HUMAN${humans === 1 ? '' : 'S'}</div>
        ${isHost ? `<button class="btn big primary" data-start>START MATCH</button>` : `<div class="wait">Waiting for the host to start…</div>`}
      </div>
      <div class="lobby-body">
        <div class="teams">
          <div class="team atk"><div class="team-head">ATTACKERS <small>start on attack</small><button class="btn small" data-team="0">JOIN</button></div>${team(Team.Attack)}</div>
          <div class="team def"><div class="team-head">DEFENDERS <small>start on defence</small><button class="btn small" data-team="1">JOIN</button></div>${team(Team.Defend)}</div>
        </div>
        <div class="side">
          <div class="panel"><div class="panel-title">SELECT AGENT</div><div class="agent-grid">${agents}</div>
            ${myAgent ? `<div class="agent-detail"><div class="ad-name">${myAgent.name} <span style="color:${ROLE_COLORS[myAgent.role]}">${myAgent.role}</span></div><div class="ad-bio">${esc(myAgent.bio)}</div>${abil}</div>` : ''}</div>
          <div class="panel"><div class="panel-title">LOBBY SETTINGS ${isHost ? '' : '<small>(host only)</small>'}</div>
            ${opt('mode', 'Mode', `<select data-s="mode" ${dis}>${['competitive', 'unrated', 'swift', 'custom'].map(m => `<option ${s.mode === m ? 'selected' : ''}>${m}</option>`).join('')}</select>`)}
            ${s.mode === 'custom' ? opt('roundsToWin', 'Rounds to win', `<input type="number" min="1" max="13" data-s="roundsToWin" value="${s.roundsToWin}" ${dis}>`) : ''}
            ${opt('botFill', 'Fill empty slots with bots', `<input type="checkbox" data-s="botFill" ${s.botFill ? 'checked' : ''} ${dis}>`)}
            ${opt('botReplace', 'Joining humans replace bots', `<input type="checkbox" data-s="botReplace" ${s.botReplace ? 'checked' : ''} ${dis}>`)}
            ${opt('maxBots', 'Max bots', `<input type="number" min="0" max="10" data-s="maxBots" value="${s.maxBots}" ${dis}>`)}
            ${opt('botDifficulty', 'Bot difficulty', `<select data-s="botDifficulty" ${dis}>${['easy', 'normal', 'hard', 'expert'].map(d => `<option ${s.botDifficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select>`)}
            ${opt('friendlyFire', 'Friendly fire', `<input type="checkbox" data-s="friendlyFire" ${s.friendlyFire ? 'checked' : ''} ${dis}>`)}
          </div>
        </div>
      </div></div>`;
    (this.root.querySelector('[data-leave]') as HTMLElement).onclick = () => { audio.play('ui'); net.send({ t: 'leave' }); };
    (this.root.querySelector('[data-copy]') as HTMLElement).onclick = () => { navigator.clipboard?.writeText(shareUrl).then(() => this.flash('Invite link copied: ' + shareUrl), () => this.flash(shareUrl)); };
    const st = this.root.querySelector('[data-start]') as HTMLElement | null;
    if (st) st.onclick = () => { audio.play('ui'); net.send({ t: 'start' }); };
    this.root.querySelectorAll<HTMLElement>('[data-team]').forEach(b => b.onclick = () => { audio.play('ui'); net.send({ t: 'setTeam', team: Number(b.dataset.team) as Team }); });
    this.root.querySelectorAll<HTMLElement>('[data-agent]').forEach(b => b.onclick = () => { audio.play('ui'); net.send({ t: 'setAgent', agent: b.dataset.agent! }); });
    this.root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-s]').forEach(inp => inp.onchange = () => {
      const k = inp.dataset.s as keyof LobbySettings;
      const v = inp.type === 'checkbox' ? (inp as HTMLInputElement).checked : inp.type === 'number' ? Number(inp.value) : inp.value;
      net.send({ t: 'settings', settings: { [k]: v } as any });
    });
  }

  // ---------------------------------------------------------------- collection (3D viewer)
  renderCollection() {
    let tab: 'agents' | 'weapons' = 'agents';
    let sel = AGENTS[0].id;
    let selW = 'vandal';
    this.root.innerHTML = `${this.bg()}<div class="collection"><div class="pm-header"><button class="btn" data-back>‹ BACK</button><h1>COLLECTION</h1>
      <div class="tabs"><button class="tab on" data-tab="agents">AGENTS</button><button class="tab" data-tab="weapons">WEAPONS</button></div></div>
      <div class="col-body"><div class="col-list"></div><div class="col-view"><canvas class="col-canvas"></canvas></div><div class="col-info"></div></div></div>`;
    const canvas = this.root.querySelector('.col-canvas') as HTMLCanvasElement;
    const view = this.root.querySelector('.col-view') as HTMLElement;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xfff4e0, 0x334455, 1.8));
    const dl = new THREE.DirectionalLight(0xffffff, 2.2); dl.position.set(-2, 4, -3); scene.add(dl);
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.5, 0.15, 8), new THREE.MeshStandardMaterial({ color: 0x2a3440 }));
    floor.position.y = -0.08; scene.add(floor);
    const cam = new THREE.PerspectiveCamera(35, 1, 0.05, 50);
    let obj: THREE.Object3D | null = null;
    let rig: ReturnType<typeof buildCharacter> | null = null;
    let raf = 0; let t = 0; let dragging = false; let rotY = Math.PI; let lastX = 0;
    const show = () => {
      if (obj) scene.remove(obj);
      rig = null;
      if (tab === 'agents') { rig = buildCharacter(sel); obj = rig.root; cam.position.set(0, 1.25, 4.2); cam.lookAt(0, 0.95, 0); }
      else { const g = new THREE.Group(); const m = buildWeapon(selW); m.scale.setScalar(2.2); g.add(m); g.position.y = 1; obj = g; cam.position.set(0, 1.3, 3.2); cam.lookAt(0, 1, 0); }
      scene.add(obj);
      renderList(); renderInfo();
    };
    const renderList = () => {
      const list = this.root.querySelector('.col-list') as HTMLElement;
      if (tab === 'agents') list.innerHTML = AGENTS.map(a => `<div class="col-item ${a.id === sel ? 'on' : ''}" data-id="${a.id}"><img src="${agentPortrait(a.id, 64)}"><div><b>${a.name}</b><span style="color:${ROLE_COLORS[a.role]}">${a.role}</span></div></div>`).join('');
      else list.innerHTML = SHOP_ORDER.flatMap(c => c.ids).concat(['knife']).map(id => `<div class="col-item ${id === selW ? 'on' : ''}" data-id="${id}"><div><b>${WEAPONS[id].name}</b><span>${WEAPONS[id].category} · ${WEAPONS[id].cost ? '¤' + WEAPONS[id].cost : 'Free'}</span></div></div>`).join('');
      list.querySelectorAll<HTMLElement>('[data-id]').forEach(n => n.onclick = () => { audio.play('ui'); if (tab === 'agents') sel = n.dataset.id!; else selW = n.dataset.id!; show(); });
    };
    const renderInfo = () => {
      const info = this.root.querySelector('.col-info') as HTMLElement;
      if (tab === 'agents') {
        const a = AGENT_MAP[sel];
        info.innerHTML = `<h2>${a.name}</h2><div class="role" style="color:${ROLE_COLORS[a.role]}">${a.role.toUpperCase()}</div><p>${esc(a.bio)}</p>` + ABILITY_SLOTS.map(s => { const ab = a.abilities[s]; return `<div class="la"><b>${s}</b> ${ab.name}<span>${esc(ab.desc)}${ab.cost ? ` · ¤${ab.cost} (max ${ab.maxCharges})` : ab.ultPoints ? ` · ${ab.ultPoints} ultimate points` : ` · free each round${ab.cooldown ? `, ${ab.cooldown}s cooldown` : ''}`}</span></div>`; }).join('');
      } else {
        const w = WEAPONS[selW];
        const bar = (label: string, v: number, max: number) => `<div class="stat"><span>${label}</span><div class="sbar"><i style="width:${Math.min(100, (v / max) * 100)}%"></i></div><em>${v}</em></div>`;
        info.innerHTML = `<h2>${w.name}</h2><div class="role">${w.category.toUpperCase()} · ${w.cost ? '¤ ' + w.cost : 'FREE'}</div><p>${esc(w.desc)}</p>
          ${bar('Head dmg', w.damage[0].head, 260)}${bar('Body dmg', w.damage[0].body, 160)}${bar('Leg dmg', w.damage[0].leg, 130)}${bar('Fire rate', w.fireRate, 16)}${bar('Magazine', w.mag, 100)}${bar('Reload (s)', w.reload, 5)}
          <p class="small">${w.damage.length > 1 ? 'Damage falloff: ' + w.damage.map(d => `${d.range > 900 ? '∞' : d.range + 'm'}: ${d.head}/${d.body}/${d.leg}`).join(' · ') : 'No damage falloff.'}${w.pellets ? ` · ${w.pellets} pellets per shot` : ''}${w.ads ? ` · ${w.ads.scope ? 'Scoped' : 'ADS'} ${w.ads.zoom}x` : ''} · Wall penetration: ${['none', 'low', 'medium', 'high'][w.pen]}</p>`;
      }
    };
    this.root.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.onclick = () => { audio.play('ui'); tab = b.dataset.tab as any; this.root.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === b)); show(); });
    (this.root.querySelector('[data-back]') as HTMLElement).onclick = () => { audio.play('ui'); this.show('main'); };
    canvas.onpointerdown = (e) => { dragging = true; lastX = e.clientX; };
    window.addEventListener('pointerup', () => dragging = false);
    canvas.onpointermove = (e) => { if (dragging) { rotY += (e.clientX - lastX) * 0.01; lastX = e.clientX; } };
    const loop = () => {
      raf = requestAnimationFrame(loop);
      t += 1 / 60;
      const w = view.clientWidth, hh = view.clientHeight;
      if (canvas.width !== w || canvas.height !== hh) { renderer.setSize(w, hh, false); cam.aspect = w / Math.max(1, hh); cam.updateProjectionMatrix(); }
      if (!dragging) rotY += 0.006;
      if (obj) obj.rotation.y = rotY;
      if (rig) animateCharacter(rig, { speed: 0, t, crouch: 0, pitch: Math.sin(t) * 0.05, airborne: false, reloading: false, firing: 0, planting: false, melee: false });
      renderer.render(scene, cam);
    };
    show(); loop();
    this.collectionCleanup = () => { cancelAnimationFrame(raf); renderer.dispose(); };
  }
}
