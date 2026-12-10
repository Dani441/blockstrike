import { Game } from '../server/game';
import { SPlayer } from '../server/player';
import { AGENTS } from '../shared/agents';
import { Team, TICK_RATE } from '../shared/constants';
import { calloutAt } from '../shared/map';
import { anglesFromDir, wrapAngle } from '../shared/math';
const g = new Game('swift', { mode: 'swift', botFill: true, botReplace: true, botDifficulty: 'normal', maxBots: 10, roundsToWin: 5, friendlyFire: false });
for (let i = 0; i < 10; i++) { const p = new SPlayer(i + 1, i, 'B' + i, true); p.squad = i < 5 ? 0 : 1; p.agent = AGENTS[(i * 3) % 8].id; g.addPlayer(p); }
g.start();
const rows: any[] = [];
let shotsBy = [0, 0];
while (!g.ended && g.time < 1200) {
  g.tick(1 / TICK_RATE);
  for (const ev of g.evAll) {
    if (ev.e === 'shot') { const s = g.byId(ev.id)!; shotsBy[g.side(s)]++; }
    if (ev.e === 'kill' && ev.k >= 0) {
      const k = g.byId(ev.k)!, v = g.byId(ev.v)!;
      const a = anglesFromDir({ x: k.ms.x - v.ms.x, y: 0, z: k.ms.z - v.ms.z });
      rows.push({ ks: g.side(k) === Team.Attack ? 'ATK' : 'DEF', loc: calloutAt(v.ms.x, v.ms.z), kloc: calloutAt(k.ms.x, k.ms.z), d: Math.round(Math.hypot(k.ms.x - v.ms.x, k.ms.z - v.ms.z)), vFacing: Math.round(Math.abs(wrapAngle(a.yaw - v.yaw)) * 57), vHp: Math.round(k.hp), w: ev.w, phase: g.phase, kMoving: Math.round(Math.hypot(k.ms.vx, k.ms.vz)), vMoving: Math.round(Math.hypot(v.ms.vx, v.ms.vz)) });
    }
  }
  g.evAll = [];
}
console.table(rows.slice(0, 45));
console.log('shots atk/def', shotsBy);
