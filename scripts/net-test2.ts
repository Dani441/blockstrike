// Full-match flow over the network (run server with BS_TIMESCALE=8): mid-game join replaces a bot,
// disconnect + rejoin with token, match end → stats → back to lobby.
import WebSocket from 'ws';
const URL = 'ws://localhost:8080/ws';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
function client(name: string, token?: string) {
  const ws = new WebSocket(URL);
  const st: any = { ws, name, lobby: null, start: null, snaps: 0, lastSnap: null, end: null, kills: 0, rounds: 0, token: '' };
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.t === 'welcome') { st.id = m.id; st.token = m.token; }
    if (m.t === 'lobby') st.lobby = m;
    if (m.t === 'start') st.start = m;
    if (m.t === 'snap') { st.snaps++; st.lastSnap = m; }
    if (m.t === 'end') st.end = m;
    if (m.t === 'ev') for (const e of m.list) { if (e.e === 'kill') st.kills++; if (e.e === 'round' && e.phase === 'end') st.rounds++; }
  });
  st.send = (m: any) => ws.send(JSON.stringify(m));
  return new Promise<any>(r => ws.on('open', () => { st.send({ t: 'hello', name, token }); setTimeout(() => r(st), 150); }));
}
const host = await client('Host');
host.send({ t: 'create', settings: { mode: 'swift', botDifficulty: 'hard' } });
await sleep(300);
const code = host.lobby.code;
host.send({ t: 'start' });
await sleep(1500);
console.log('match started', !!host.start, 'players', host.lastSnap?.players.length);
// friend joins mid-match → should take over a bot
const friend = await client('LateFriend');
friend.send({ t: 'join', code });
await sleep(800);
const fp = friend.lastSnap?.players.find((p: any) => p.id === friend.start?.you);
console.log('late join got start', !!friend.start, 'controls player', friend.start?.you, 'isBot flag', fp ? !!(fp.f & 1024) : 'n/a', 'humans in lobby', host.lobby.players.filter((p: any) => !p.isBot).length, 'total', host.lobby.players.length);
// friend disconnects and rejoins with token
const tok = friend.token; const pid = friend.start?.you;
friend.ws.close();
await sleep(600);
console.log('after disconnect: friend slot connected?', host.lobby.players.find((p: any) => p.id === pid)?.connected);
const again = await client('LateFriend', tok);
await sleep(800);
console.log('rejoined → start', !!again.start, 'same player', again.start?.you === pid, 'connected', host.lobby.players.find((p: any) => p.id === pid)?.connected);
// let the match play out (server fast-forwarded)
const t0 = Date.now();
while (!host.end && Date.now() - t0 < 240000) {
  host.send({ t: 'input', frames: [{ seq: Math.floor(Date.now() / 10), mx: 0, mz: 0, yaw: 0, pitch: 0, btn: 0 }] });
  await sleep(250);
}
console.log('match end received', !!host.end, 'winner squad', host.end?.winner, 'score', host.end?.score, 'rounds seen', host.rounds, 'kills seen', host.kills, 'duration', host.end?.duration);
console.log('MVP', host.end?.stats.find((s: any) => s.id === host.end.mvp)?.name, 'top ACS', Math.max(...(host.end?.stats ?? []).map((s: any) => s.acs)));
await sleep(26000 / 8 + 2000);
console.log('back in lobby (inGame=false):', host.lobby.inGame === false, 'players', host.lobby.players.length);
process.exit(0);
