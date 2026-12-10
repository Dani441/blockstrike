// WebSocket client with auto-reconnect and rejoin token.
import type { C2S, S2C } from '../../shared/protocol';

type Handler = (m: S2C) => void;

export class Net {
  ws: WebSocket | null = null;
  handlers: Handler[] = [];
  statusHandlers: ((s: 'connecting' | 'open' | 'closed') => void)[] = [];
  token = sessionStorage.getItem('bs.token') || '';
  name = 'Player';
  myId = -1;
  rtt = 0;
  private pingTimer: number | null = null;
  private retry = 0;
  private wantOpen = false;
  connected = false;
  bytesIn = 0;

  /** Server URL priority: ?server=… → config.js (window.BLOCKSTRIKE_SERVER) → build-time VITE_SERVER_URL → same host. */
  url() {
    const q = new URLSearchParams(location.search).get('server');
    const cfg = (window as any).BLOCKSTRIKE_SERVER as string | undefined;
    const env = (import.meta as any).env?.VITE_SERVER_URL as string | undefined;
    let u = (q || cfg || env || '').trim();
    if (u) {
      if (u.startsWith('https://')) u = 'wss://' + u.slice(8);
      if (u.startsWith('http://')) u = 'ws://' + u.slice(7);
      if (!/^wss?:\/\//.test(u)) u = 'wss://' + u;
      if (!/\/ws\/?$/.test(u)) u = u.replace(/\/$/, '') + '/ws';
      return u;
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/ws`;
  }
  /** True when served from a static host (e.g. GitHub Pages) without a configured game server. */
  misconfigured() {
    const cfg = (window as any).BLOCKSTRIKE_SERVER || new URLSearchParams(location.search).get('server') || (import.meta as any).env?.VITE_SERVER_URL;
    return !cfg && /github\.io$/.test(location.hostname);
  }

  connect(name: string) {
    this.name = name;
    this.wantOpen = true;
    this.open();
  }

  private open() {
    this.statusHandlers.forEach(h => h('connecting'));
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true; this.retry = 0;
      this.send({ t: 'hello', name: this.name, token: this.token || undefined });
      this.statusHandlers.forEach(h => h('open'));
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.send({ t: 'ping', c: performance.now(), r: Math.round(this.rtt) }), 1000);
    };
    ws.onmessage = (e) => {
      this.bytesIn += (e.data as string).length;
      let m: S2C;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'welcome') { this.myId = m.id; this.token = m.token; sessionStorage.setItem('bs.token', m.token); }
      if (m.t === 'pong') { const r = performance.now() - m.c; this.rtt = this.rtt ? this.rtt * 0.8 + r * 0.2 : r; }
      for (const h of this.handlers) h(m);
    };
    ws.onclose = () => {
      this.connected = false;
      this.statusHandlers.forEach(h => h('closed'));
      if (this.pingTimer) clearInterval(this.pingTimer);
      if (this.wantOpen) setTimeout(() => this.open(), Math.min(5000, 500 * 2 ** this.retry++));
    };
  }

  send(m: C2S) { if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  on(h: Handler) { this.handlers.push(h); return () => { this.handlers = this.handlers.filter(x => x !== h); }; }
  onStatus(h: (s: 'connecting' | 'open' | 'closed') => void) { this.statusHandlers.push(h); }
}

export const net = new Net();
