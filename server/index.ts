// HTTP static server + WebSocket game server (single port, deployable to Render/Railway/Fly/any VPS).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { BUILD_ID } from '../shared/constants';
import type { C2S, S2C } from '../shared/protocol';
import { RoomManager, newId, newToken, type Client } from './rooms';

const PORT = Number(process.env.PORT) || 8080;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const candidates = [path.resolve(__dirname, 'client'), path.resolve(__dirname, '../dist/client'), path.resolve(process.cwd(), 'dist/client')];
const STATIC = candidates.find(p => fs.existsSync(path.join(p, 'index.html'))) ?? candidates[0];

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};

const rooms = new RoomManager();

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify({ ok: true, build: BUILD_ID, rooms: rooms.rooms.size })); return; }
  let file = path.normalize(path.join(STATIC, decodeURIComponent(url.pathname)));
  if (!file.startsWith(STATIC)) { res.writeHead(403); res.end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(STATIC, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); res.end('Client not built. Run: npm run build'); return; }
  const ext = path.extname(file);
  res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable' });
  fs.createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

wss.on('connection', (ws: WebSocket) => {
  const client: Client = {
    id: newId(), name: 'Player', token: newToken(), room: null, alive: true,
    conn: { send: (m: S2C) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); }, close: () => ws.close() },
  };
  let helloed = false;
  let msgCount = 0, windowStart = Date.now();
  ws.on('message', (data) => {
    // basic flood protection
    const now = Date.now();
    if (now - windowStart > 1000) { windowStart = now; msgCount = 0; }
    if (++msgCount > 200) return;
    let msg: C2S;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'ping') { client.conn.send({ t: 'pong', c: msg.c, s: Date.now() }); updatePing(client, msg.r); return; }
    if (msg.t === 'hello') {
      client.name = String(msg.name || 'Player').replace(/[^\w \-.]/g, '').slice(0, 16) || 'Player';
      if (msg.token && typeof msg.token === 'string') {
        const room = rooms.findByToken(msg.token);
        if (room) {
          const old = room.slots.find(s => s.client?.token === msg.token)!.client!;
          client.id = old.id; client.token = msg.token;
          client.conn.send({ t: 'welcome', id: client.id, token: client.token, build: BUILD_ID });
          room.rejoin(client);
          helloed = true;
          return;
        }
      }
      helloed = true;
      client.conn.send({ t: 'welcome', id: client.id, token: client.token, build: BUILD_ID });
      return;
    }
    if (!helloed) return;
    switch (msg.t) {
      case 'create': { rooms.create(client, msg.settings, !!msg.practice); return; }
      case 'join': { const err = rooms.join(client, String(msg.code || '')); if (err) client.conn.send({ t: 'error', msg: err }); return; }
      case 'leave': { if (client.room) { client.room.removeClient(client, true); client.conn.send({ t: 'left' }); rooms.cleanup(); } return; }
      default: client.room?.handle(client, msg);
    }
  });
  ws.on('close', () => {
    client.alive = false;
    if (client.room) client.room.removeClient(client, false);
    setTimeout(() => rooms.cleanup(), 1000);
  });
});

function updatePing(c: Client, rtt: number | undefined) {
  const room = c.room;
  if (!room?.game) return;
  const p = room.game.byId((c as any).playerId ?? c.id);
  if (p && typeof rtt === 'number') p.ping = Math.max(0, Math.min(999, Math.round(rtt)));
}

setInterval(() => rooms.cleanup(), 30000);

server.listen(PORT, () => console.log(`[BlockStrike ${BUILD_ID}] listening on :${PORT} (static: ${STATIC})`));
