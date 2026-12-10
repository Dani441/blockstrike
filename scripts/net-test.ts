// Two real WebSocket clients: create lobby, join by code, start, play, verify sync.
import WebSocket from 'ws';
const URL = process.env.URL || 'ws://localhost:8080/ws';
function client(name: string) {
  const ws = new WebSocket(URL);
  const st: any = { ws, name, msgs: [] as any[], lobby: null, start: null, snaps: 0, lastSnap: null, events: new Map<string, number>(), id: -1 };
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.t === 'welcome') st.id = m.id;
    if (m.t === 'lobby') st.lobby = m;
    if (m.t === 'start') st.start = m;
    if (m.t === 'snap') { st.snaps++; st.lastSnap = m; }
    if (m.t === 'ev') for (const e of m.list) st.events.set(e.e, (st.events.get(e.e) || 0) + 1);
    if (m.t === 'error') console.log(name, 'ERROR', m.msg);
  });
  st.send = (m: any) => ws.send(JSON.stringify(m));
  return new Promise<any>(r => ws.on('open', () => { st.send({ t: 'hello', name }); setTimeout(() => r(st), 100); }));
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const a = await client('Host');
a.send({ t: 'create', settings: { mode: 'swift', botDifficulty: 'normal' } });
await sleep(300);
console.log('lobby code', a.lobby.code, 'players', a.lobby.players.length, 'bots', a.lobby.players.filter((p: any) => p.isBot).length);
const b = await client('Friend');
b.send({ t: 'join', code: a.lobby.code });
await sleep(300);
console.log('after join: players', a.lobby.players.length, 'humans', a.lobby.players.filter((p: any) => !p.isBot).map((p: any) => p.name + ':' + p.team));
b.send({ t: 'setAgent', agent: 'murk' });
b.send({ t: 'setTeam', team: 1 });
await sleep(200);
console.log('friend now', a.lobby.players.find((p: any) => p.name === 'Friend'));
a.send({ t: 'start' });
await sleep(500);
console.log('start received', !!a.start, !!b.start, 'mode', a.start?.mode);
// play: both walk forward & buy
let seqA = 0, seqB = 0;
a.send({ t: 'buy', item: 'ghost' }); b.send({ t: 'buy', item: 'light' });
const t0 = Date.now();
while (Date.now() - t0 < 4000) {
  const fa = [], fb = [];
  for (let i = 0; i < 2; i++) { fa.push({ seq: ++seqA, mx: 0, mz: 1, yaw: 0, pitch: 0, btn: 0 }); fb.push({ seq: ++seqB, mx: 1, mz: 0, yaw: Math.PI, pitch: 0, btn: 0 }); }
  a.send({ t: 'input', frames: fa }); b.send({ t: 'input', frames: fb });
  await sleep(33);
}
const sa = a.lastSnap, sb = b.lastSnap;
const aSelf = sa.you, bSelf = sb.you;
const aInB = sb.players.find((p: any) => p.id === a.start.you);
console.log('snaps A', a.snaps, 'B', b.snaps, 'ack seq A', aSelf.seq, '/', seqA);
console.log('A pos (server)', aSelf.x.toFixed(2), aSelf.z.toFixed(2), 'A as seen by B', aInB.x.toFixed(2), aInB.z.toFixed(2));
console.log('A credits', aSelf.credits, 'secondary', aSelf.slots.secondary, '| B shield type', bSelf.shieldType, 'credits', bSelf.credits);
console.log('round', sa.round.phase, 'num', sa.round.num, 't', sa.round.t.toFixed(1), 'players in snap', sa.players.length);
// disconnect B and rejoin with token
console.log('events A', Object.fromEntries(a.events));
a.ws.close(); b.ws.close();
process.exit(0);
