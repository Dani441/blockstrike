// App entry: connects to the server and routes between menus, lobby and the match.
import './style.css';
import { net } from './net';
import { settings, onSettings } from './settings';
import { Menus, connText } from './ui/menus';
import { Hud } from './ui/hud';
import { ClientGame } from './game/client-game';
import { openSettings } from './ui/settings-panel';
import { audio } from './game/audio';
import type { S2C } from '../../shared/protocol';

const app = document.getElementById('app')!;
const menus = new Menus(app);
let game: ClientGame | null = null;
let hud: Hud | null = null;
let lastLobby: Extract<S2C, { t: 'lobby' }> | null = null;

function names() {
  if (!hud || !lastLobby) return;
  for (const p of lastLobby.players) hud.names.set(p.id, p.name);
  hud.myName = settings.name || 'You';
  hud.isHost = () => lastLobby?.hostId === net.myId;
}

function leaveMatch() {
  net.send({ t: 'leave' });
  endMatchView();
  menus.show('main');
}

function endMatchView() {
  game?.dispose(); game = null;
  hud?.destroy(); hud = null;
  document.body.classList.remove('in-game');
}

net.onStatus(s => {
  if (s === 'open' && menus.screen === 'connecting') menus.show('main');
  const el = document.querySelector('.conn-status');
  if (el) el.textContent = connText();
});

net.on((m) => {
  switch (m.t) {
    case 'welcome':
      if (menus.screen === 'connecting') menus.show('main');
      break;
    case 'lobby': {
      lastLobby = m;
      names();
      menus.setLobby(m);
      if (!m.inGame && game) { endMatchView(); }
      if (!game && menus.screen !== 'lobby' && !m.inGame) menus.show('lobby');
      if (!game && m.inGame && menus.screen !== 'lobby') menus.show('lobby');
      break;
    }
    case 'left': endMatchView(); menus.lobby = null; menus.show('main'); break;
    case 'start': {
      if (game) { game.onMsg(m); break; }
      menus.show('hidden');
      document.body.classList.add('in-game');
      hud = new Hud(app, leaveMatch, () => openSettings(document.body, () => { hud?.applyCrosshair(); }));
      names();
      game = new ClientGame(app, hud, m, leaveMatch);
      hud.attach(game);
      setTimeout(() => hud?.showPause(true, true), 50);
      break;
    }
    case 'error':
      if (!game) menus.flash(m.msg);
      break;
  }
});

onSettings(() => { hud?.applyCrosshair(); if (hud) hud.myName = settings.name || 'You'; });

// connect immediately with a provisional name; the real name is sent before creating/joining
menus.show('connecting');
net.connect(settings.name || 'Player');
setTimeout(() => { if (menus.screen === 'connecting') menus.show('main'); }, 2500);
document.addEventListener('pointerdown', () => audio.init(), { once: true });

// expose for debugging / automated tests
(window as any).__bs = { net, menus, get game() { return game; } };
