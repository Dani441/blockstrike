import { Game } from '../server/game';
import { SPlayer } from '../server/player';
import { AGENTS } from '../shared/agents';
import { Team, TICK_RATE } from '../shared/constants';
import { calloutAt } from '../shared/map';
const g = new Game('swift', { mode: 'swift', botFill: true, botReplace: true, botDifficulty: 'normal', maxBots: 10, roundsToWin: 5, friendlyFire: false });
for (let i = 0; i < 10; i++) { const p = new SPlayer(i + 1, i, 'B' + i, true); p.squad = i < 5 ? 0 : 1; p.agent = AGENTS[(i * 3) % 8].id; g.addPlayer(p); }
g.start();
// track per-player recent state
const recent = new Map<number, any[]>();
let n = 0;
while (!g.ended && g.time < 600 && n < 25) {
  g.tick(1 / TICK_RATE);
  for (const p of g.players) {
    const b = g.bots.get(p.id)!;
    const arr = recent.get(p.id) ?? []; recent.set(p.id, arr);
    arr.push({ t: g.time.toFixed(1), tgt: b.target, vis: b.visible.map(v => v.p.id).join(','), react: (b.reactAt - g.time).toFixed(2), blind: (p.blindEnd - g.time) > 0 ? 'B' : '', w: p.heldWeapon(), mag: p.ammo[p.cur]?.mag, fire: p.btn & 1, goal: b.goal?.mode + ':' + (b.goal?.tag ?? ''), hp: Math.round(p.hp) });
    if (arr.length > 30) arr.shift();
  }
  for (const ev of g.evAll) {
    if (ev.e === 'kill' && ev.k >= 0 && !g.spike.planted) {
      const v = g.byId(ev.v)!; const k = g.byId(ev.k)!;
      if (g.side(v) !== Team.Defend) continue;
      n++;
      console.log(`--- DEF ${v.id} killed by ${k.id} at ${calloutAt(v.ms.x, v.ms.z)} from ${calloutAt(k.ms.x, k.ms.z)} w=${ev.w}`);
      console.log(recent.get(v.id)!.filter((_, i) => i % 3 === 0).map(r => JSON.stringify(r)).join('\n'));
    }
  }
  g.evAll = [];
}
