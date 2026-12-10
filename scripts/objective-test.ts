// Human-input objective test: walk into the A-short teleporter, plant on A, defuse, detonation timing.
import { Game } from '../server/game';
import { SPlayer } from '../server/player';
import { Team, TICK_RATE } from '../shared/constants';
import { BTN } from '../shared/movement';
import { SITES, TELEPORTERS } from '../shared/map';
const g = new Game('swift', { mode: 'swift', botFill: false, botReplace: true, botDifficulty: 'normal', maxBots: 0, roundsToWin: 5, friendlyFire: false });
const atk = new SPlayer(1, 0, 'Atk', false); atk.squad = 0; atk.agent = 'kite';
const def = new SPlayer(2, 1, 'Def', false); def.squad = 1; def.agent = 'remedy';
const sent: any[] = [];
atk.conn = { send: (m: any) => sent.push(m) }; def.conn = { send: () => {} };
g.addPlayer(atk); g.addPlayer(def); g.start();
let seq = 0;
const run = (p: SPlayer, secs: number, f: any) => { for (let i = 0; i < secs * 60; i++) { p.inputQ.push({ seq: ++seq, mx: 0, mz: 0, yaw: 0, pitch: 0, btn: 0, ...f }); if (p.inputQ.length >= 2) g.tick(1 / TICK_RATE); } };
// skip buy phase
g.phaseEnd = g.time; g.tick(1 / TICK_RATE);
console.log('phase', g.phase, 'spike carrier', g.spike.carrier);
// teleporter: put attacker in A short near the alcove and walk west into it
const tp = TELEPORTERS[0];
Object.assign(atk.ms, { x: tp.maxX + 1.5, y: 0, z: (tp.minZ + tp.maxZ) / 2, vx: 0, vz: 0 });
run(atk, 1.0, { mz: 1, yaw: Math.PI / 2 });
console.log('after walking into tpA → pos', atk.ms.x.toFixed(1), atk.ms.z.toFixed(1), 'exit', tp.exit.x, tp.exit.z, 'yaw', atk.yaw.toFixed(2));
// plant on A
const A = SITES[0];
Object.assign(atk.ms, { x: A.center.x, y: 0, z: A.center.z, vx: 0, vz: 0 });
run(atk, 2.0, { btn: BTN.USE });
console.log('after 2s holding E: plantP', atk.plantP.toFixed(2), 'state', g.spike.state);
run(atk, 1.0, {}); // release resets
console.log('released: plantP', atk.plantP.toFixed(2));
run(atk, 4.3, { btn: BTN.USE });
console.log('after 4.3s holding E: state', g.spike.state, 'site', g.spike.site, 'phase', g.phase, 'timer', (g.phaseEnd - g.time).toFixed(1));
// defuse with half-progress checkpoint
Object.assign(def.ms, { x: g.spike.x + 0.8, y: 0, z: g.spike.z, vx: 0, vz: 0 });
run(def, 4.0, { btn: BTN.USE });
console.log('defuse 4s: defuseP', def.defuseP.toFixed(2), 'half checkpoint', def.defuseHalf);
run(def, 0.5, {});
console.log('released: defuseP resumes from', def.defuseP.toFixed(2));
run(def, 3.7, { btn: BTN.USE });
console.log('after resume: spike', g.spike.state, 'phase', g.phase, 'score', g.score, 'def credits', def.credits);
