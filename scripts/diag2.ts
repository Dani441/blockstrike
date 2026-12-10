import { Game } from '../server/game';
import { SPlayer } from '../server/player';
import { AGENTS } from '../shared/agents';
import { Team, TICK_RATE } from '../shared/constants';
let res: any[] = [];
for (let m = 0; m < 3; m++) {
  const g = new Game('swift', { mode: 'swift', botFill: true, botReplace: true, botDifficulty: 'normal', maxBots: 10, roundsToWin: 5, friendlyFire: false });
  for (let i = 0; i < 10; i++) { const p = new SPlayer(i + 1, i, 'B' + i, true); p.squad = i < 5 ? 0 : 1; p.agent = AGENTS[(i * 3 + m) % 8].id; g.addPlayer(p); }
  g.start();
  let atPlant: any = null; let prePlantK = [0, 0];
  while (!g.ended && g.time < 1200) {
    g.tick(1 / TICK_RATE);
    for (const ev of g.evAll) {
      if (ev.e === 'kill' && ev.k >= 0 && !g.spike.planted) { const k = g.byId(ev.k)!; prePlantK[g.side(k)]++; }
      if (ev.e === 'plant') atPlant = { atk: g.alivePlayers(Team.Attack).length, def: g.alivePlayers(Team.Defend).length, t: Math.round(g.rules.roundTime - (g.phaseEnd - g.time)) };
      if (ev.e === 'round' && ev.phase === 'buy') { atPlant = null; prePlantK = [0, 0]; }
      if (ev.e === 'round' && ev.phase === 'end') res.push({ w: ev.winner === 0 ? 'ATK' : 'DEF', r: ev.reason, plant: atPlant ? `${atPlant.atk}v${atPlant.def}` : '-', preK: prePlantK.join('/') });
    }
    g.evAll = [];
  }
}
console.table(res);
