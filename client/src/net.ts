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

  url() {
    const env = (import.meta as any).env?.VITE_SERVER_URL as string | undefined;
    if (env) return env;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/ws`;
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
