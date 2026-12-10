// Headless bot-vs-bot match to validate map navigation, rounds, economy and AI.
import { Game } from '../server/game';
import { SPlayer } from '../server/player';
import { AGENTS } from '../shared/agents';
import { Team, TICK_RATE, type BotDifficulty } from '../shared/constants';
import { ATK_STAGING, DEF_HOLDS, SITES, SPAWN_POINTS, TELEPORTERS } from '../shared/map';

const diff = (process.argv[2] as BotDifficulty) || 'normal';
const mode = (process.argv[3] as any) || 'swift';
const g = new Game(mode, { mode, botFill: true, botReplace: true, botDifficulty: diff, maxBots: 10, roundsToWin: 5, friendlyFire: false });

// nav connectivity checks
const pts: [string, number, number][] = [
  ['atkSpawn', SPAWN_POINTS[Team.Attack][0].x, SPAWN_POINTS[Team.Attack][0].z],
  ['defSpawn', SPAWN_POINTS[Team.Defend][0].x, SPAWN_POINTS[Team.Defend][0].z],
  ['A', SITES[0].center.x, SITES[0].center.z], ['B', SITES[1].center.x, SITES[1].center.z],
  ...DEF_HOLDS.map(h => [h.tag, h.x, h.z] as [string, number, number]),
  ...ATK_STAGING.A.map(h => ['stageA ' + h.tag, h.x, h.z] as [string, number, number]),
  ...ATK_STAGING.B.map(h => ['stageB ' + h.tag, h.x, h.z] as [string, number, number]),
  ...TELEPORTERS.map(t => ['exit ' + t.id, t.exit.x, t.exit.z] as [string, number, number]),
];
let bad = 0;
for (const [n, x, z] of pts) {
  for (const [n2, x2, z2] of pts.slice(0, 4)) {
    if (!g.nav.findPath(x, z, x2, z2)) { console.log('UNREACHABLE', n, '->', n2); bad++; }
  }
}
let walk = 0; for (let i = 0; i < g.nav.walk.length; i++) walk += g.nav.walk[i];
console.log('nav cells walkable', walk, 'unreachable pairs', bad);
// teleporter usage check
const viaTP = g.nav.findPath(29 * 2, 25 * 2, 19 * 2, 22 * 2);
console.log('A short -> B short path uses TP:', !!viaTP?.some(p => p.tp), 'len', viaTP?.length);

let id = 1;
for (let i = 0; i < 10; i++) {
  const p = new SPlayer(id++, i, 'Bot' + i, true);
  p.squad = (i < 5 ? 0 : 1);
  p.agent = AGENTS[(i * 3) % AGENTS.length].id;
  p.difficulty = diff;
  g.addPlayer(p);
}
const stats = { plants: 0, defuses: 0, tps: 0, abilities: 0, kills: 0, shots: 0 };
const reasons: Record<string, number> = {};
g.onEnd = () => {};
g.start();
const dt = 1 / TICK_RATE;
const t0 = Date.now();
let lastRound = 0;
let ticks = 0;
let maxTick = 0;
while (!g.ended && g.time < 60 * 40) {
  const a = performance.now();
  g.tick(dt);
  maxTick = Math.max(maxTick, performance.now() - a);
  ticks++;
  for (const ev of g.evAll) {
    if (ev.e === 'plant') stats.plants++;
    if (ev.e === 'defuse') stats.defuses++;
    if (ev.e === 'teleport') stats.tps++;
    if (ev.e === 'ability' && ev.kind === 'cast') stats.abilities++;
    if (ev.e === 'kill') stats.kills++;
    if (ev.e === 'shot') stats.shots++;
    if (ev.e === 'round' && ev.phase === 'end') { reasons[ev.reason] = (reasons[ev.reason] || 0) + 1; console.log(`round ${ev.num} winner=${ev.winner === 0 ? 'ATK' : 'DEF'} (${ev.reason}) score=${g.score} t=${g.time.toFixed(0)}`); }
  }
  g.evAll = [];
}
console.log('ended', g.ended, 'score', g.score, 'game time', g.time.toFixed(0), 's; wall', Date.now() - t0, 'ms; avg tick', ((Date.now() - t0) / ticks).toFixed(2), 'ms; max tick', maxTick.toFixed(1));
console.log(stats, reasons);
console.table(g.matchStats().map(s => ({ name: s.name, agent: s.agent, k: s.k, d: s.d, a: s.a, acs: s.acs, hs: s.hs })));
