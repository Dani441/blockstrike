# BlockStrike

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Dani441/blockstrike)

**Play:** https://dani441.github.io/blockstrike/ (client on GitHub Pages) · server on Render, see [DEPLOY.md](DEPLOY.md)

A browser-based 5v5 tactical FPS with blocky, Roblox-style graphics, built for private games with friends. It follows VALORANT's structure: round-based attack/defence, a buy phase and economy, spike plant and defuse, agents with abilities, and a blocky take on **Bind**, including its two one-way teleporters.

- **Real multiplayer.** An authoritative Node.js server with WebSockets, private lobbies with room codes, client-side prediction, interpolation and lag compensation.
- **Bots that play the game.** They pathfind with A*, use the teleporters, buy, take executes and rotations, retake, plant, defuse and use utility. There are four difficulty levels.
- **Everything is original.** Code, agents, 3D models, procedural textures and synthesized sounds. No assets are copied from any other game.

---

## Quick start (play on your own PC / LAN)

Requires **Node.js 20+**.

```bash
npm install
npm run build
npm start
```

Open **http://localhost:8080**. Friends on the same Wi-Fi/LAN can open `http://<your-PC's-IP>:8080`. To play over the internet, see *Hosting online* below.

### Playing with a friend
1. Enter a name and click **PLAY**, then pick a mode (Competitive, Unrated, Swift or Custom). This creates a private lobby.
2. Share the **5-letter room code**, or click **COPY INVITE LINK** and send the link (`…/?join=CODE`).
3. Your friend enters the code under **JOIN**, or just opens the link.
4. Each of you picks a team and an agent. Bots fill the other eight slots automatically, split evenly between the teams.
5. The host clicks **START MATCH**.

Bots are replaced by joining humans, even mid-match, and a human who disconnects can rejoin the same slot within 2 minutes (just reload the page). The host's lobby settings control the number of bots, their difficulty, bot filling, bot replacement, rounds to win (Custom) and friendly fire.

### Phones & tablets
Touch controls switch on automatically on touch devices. To force them on or off, go to **Settings → General → Touch controls**.

- **Moving and looking:** the left thumb drags a floating joystick, and the right thumb drags anywhere to look.
- **Buttons:** ◎ fires. You can keep dragging while firing to aim, and there's a second fire button on the left for thumb-and-finger play. There are also AIM (toggle), jump, crouch (toggle), reload, and **E** (hold to plant or defuse, tap to pick up).
- **HUD taps:** tap the ability icons to cast them, and tap the weapon box to cycle weapons.
- **Bottom bar:** BUY, TAB (scoreboard), DROP, WALK and Pause.
- **Aim assist and sensitivity:** a light aim assist (it can be turned off) gently pulls toward visible enemies near the crosshair. Touch look sensitivity has its own setting.
- **Other details:** the game goes fullscreen and asks for landscape. Phones default to Low graphics at 80% render scale.

Phone and PC players can be in the same lobby.

### Practice
**PRACTICE** from the main menu drops you alone into Bind with 9000 credits, unlimited buy time, respawns and every ability ready. Press **Esc** for practice tools: add enemy bots, add a target dummy, refill credits, abilities or health, and reset your position and the spike.

---

## Controls (rebindable in Settings → Keys)

| Key | Action |
|---|---|
| WASD | Move |
| Mouse | Look · **LMB** shoot · **RMB** aim down sights / scope |
| Space / Shift / Ctrl | Jump / Walk (silent footsteps) / Crouch |
| R | Reload |
| 1 / 2 / 3 | Primary / Sidearm / Knife |
| 4 / 5 / 6 / 7 | Abilities C / Q / E (signature) / X (ultimate) |
| E | Interact: **hold** to plant or defuse, press to pick up weapons |
| G | Drop weapon (drop the spike while holding your knife) |
| B | Buy menu (left-click buy, right-click sell back this round) |
| Tab | Scoreboard |
| Y | Inspect weapon |
| Z / middle mouse | Ping: mark a spot for your team, or call out the enemy under your crosshair |
| Enter / T | All chat / Team chat |
| Esc | Pause menu (settings, practice tools, leave) |

The settings cover mouse and ADS sensitivity, invert Y, FOV, graphics quality (low/medium/high), render scale, volumes, the announcer voice, a full crosshair editor, fullscreen and key rebinding.

---

## What's in the game

**Modes:** Competitive (first to 13, swap at 12, win-by-two overtime with 5000 credits per round), Unrated (first to 13, sudden death at 12–12), Swift (first to 5), Custom (choose rounds to win) and Practice.

**Rounds:** a 30 s buy phase behind spawn barriers, a 100 s round, a 45 s spike timer, a 4 s plant and a 7 s defuse with a half-way checkpoint. Teams win by elimination, time-out, detonation or defuse. The spike can be dropped, picked up and planted on either site, and its detonation kills anyone within 13 m.

**Economy:** 800 start credits, 3000 per win, a 1900/2400/2900 loss streak, 200 per kill, 300 to every attacker when the spike is planted and 300 for a defuse, capped at 9000. Surviving players keep their guns and shields. Dead players drop their weapons, which anyone can pick up.

**18 weapons + knife:** Classic, Shorty, Frenzy, Ghost, Sheriff, Stinger, Spectre, Bucky, Judge, Bulldog, Guardian, Phantom, Vandal, Marshal, Outlaw, Operator, Ares and Odin. Each has its own damage tiers and falloff, head/body/leg multipliers, fire rate, magazine, reload and equip times, spread (running, jumping, crouching, ADS and spray bloom) and recoil. Pellet guns, scoped snipers, spin-up heavies and wall penetration (by material and thickness, at half damage) are all simulated.

**8 original agents** (4 abilities each, all real gameplay systems):

| Agent | Role | C / Q / E / X |
|---|---|---|
| Blitz | Duelist (entry) | Pop Flash / Afterburn (molly) / Rush Stim (team speed + fire-rate buff) / **Overdrive** |
| Kite | Duelist (mobility) | Updraft / Puff Cloud (smoke) / Gust Dash / **Volt Darts** (5 one-shot-head darts) |
| Murk | Controller (smokes) | Sinkhole (slow) / Haze (smoke) / Eclipse (2 long-range smokes) / **Blackout** (giant smoke) |
| Cinder | Controller (denial) | Bulwark (destructible wall) / Molten Jar (molly) / Toxic Cloud (slowing smoke) / **Firestorm** (fire line) |
| Hawk | Initiator (recon) | Shock Bolt (delayed blast) / Sonar Ping / Recon Dart / **Satellite Sweep** (reveal all) |
| Nova | Initiator (flash/disrupt) | Stun Grenade (concuss) / Starburst (flash) / Faultline (concuss line) / **Shockwave** |
| Bastion | Sentinel (traps) | Tripwire (reveal + tether) / Alarm Sensor / Deploy Wall / **Lockdown** (detain) |
| Remedy | Sentinel (support) | Slow Orb / Aegis Field (temp shields) / Mend (heal ally or self) / **Revival** |

Flashes blind based on line of sight and where you're looking. Smokes block vision for players and bots and show a grey screen when you stand inside one. Mollies and fire deal damage over time, slows really slow, and reveals show up on the enemy team's minimap and bot knowledge. Walls block movement and bullets and can be shot down. Ultimate points come from kills, deaths, plants and defuses.

**Bind (blocky edition):** Attacker and Defender Spawn, A Site, B Site, A Short (with cubby), A Lobby, Showers, A Tower/Heaven (raised, with stairs and a drop), Lamps/U-Hall, A CT, B Long, Garden, B Elbow, Hookah (window and door into B), B Short/Market, B Lobby, B Hall and Cave. There's no mid. The two **one-way teleporters** work as in the original: **A Short → B Short (outside Hookah)** and **B Long → outside A Bath (Showers)**. Each has a sound, a screen transition and a fixed exit facing, and bots route through them when that's shorter. Collision is solid boxes with step-up for stairs, and a test checks that every key spot is reachable.

**Clear objectives:** an objective line under the score always tells you what to do right now (plant, escort, retake, defuse). Floating markers show both sites, the planted or dropped spike (with distance and timer, pinned to the screen edge when off-screen), the spike carrier, and pings. A round-start banner says ATTACK or DEFEND, the plant and defuse progress is a ring around the crosshair, and round-history pips sit under the score.

**Teamwork:** pings (Z) put a marker on teammates' screens and minimaps. Bots call out enemies they spot in team chat, with a ping. The buy menu has **Quick Buy** (Full, Half, Eco, Rebuy last).

**Feel:** jump buffering and coyote time, crisp counter-strafe stops, a short slowdown after landing (no bunny-hopping), and no speed gain from air-strafing. The camera smooths stairs and crouching, dips on landing, and adds subtle view bob and strafe tilt (can be turned off).

**Graphics:** baked ambient-occlusion shading where geometry meets the ground, red outlines on enemies, blocky drifting clouds, bloom on High, and a vignette.

**HUD & UI:** main, play, lobby, collection (3D agent and weapon viewer), settings, the in-game HUD (health, shields, ammo, abilities with charges, cooldowns and ultimate pips, credits, round timer, score, team portraits with health, killfeed, minimap, spike status, location callout), buy menu, scoreboard (K/D/A, credits, weapons, ult, ping), death screen with killer info, spectator camera, and a post-match screen with stats, MVP and duration.

**Minimap visibility:** you always see your teammates. Enemies appear only while someone on your team has line of sight (not through smoke) or an ability reveals them.

**Audio (all synthesized at runtime):** positional HRTF gunshots by weapon class (suppressed guns are quieter and harder for bots to hear), footsteps per surface (sand, stone, tile, wood, metal, grass), reloads, equips, jumps and landings, teleporters, plant, defuse and an accelerating spike tick, ability sounds, hit and headshot dings, kill streak sounds, round announcements (browser speech voice, can be turned off) and desert ambience.

---

## Hosting online (free) — GitHub Pages + Render

**See [DEPLOY.md](DEPLOY.md) for the step-by-step guide.** In short:
- GitHub Pages hosts the client, through `.github/workflows/pages.yml`.
- Render hosts the game server, through `render.yaml`.
- Set the server URL in `client/public/config.js`.

### Render only (server and client on one URL)

1. Push this folder to a GitHub repository.
2. On **render.com**, choose **New → Blueprint** and select the repo. `render.yaml` sets everything up: the build command, start command, `/health` check and auto-deploy on every push to `main`.
3. When it's live, open the `https://blockstrike-xxxx.onrender.com` URL and share invite links with friends.

Render's free plan supports WebSockets, but the service **sleeps after ~15 minutes of inactivity**, so the first visit after a while takes ~30–60 s to wake up.

**Other options:** `Dockerfile` (Fly.io, Railway or any VPS: `docker build -t blockstrike . && docker run -p 8080:8080 blockstrike`). Any Node 20+ host works: run `npm ci --include=dev && npm run build`, then `npm start`. The server reads `PORT`. The client connects to `/ws` on the same host automatically. To point a separately hosted client at another server, build with `VITE_SERVER_URL=wss://your-server/ws`.

The current build ID is shown at the bottom-left of the main menu, so you can confirm which version is deployed.

---

## Development

```bash
npm run dev:server   # server with auto-reload on :8080
npm run dev:client   # Vite dev server on :5173 (proxies /ws to :8080)
npm run typecheck
npm test             # objective test (teleporter/plant/defuse) + full headless bot match
npm run sim -- hard competitive   # watch a full 10-bot match in the terminal
npm run test:net     # two real WebSocket clients: lobby, code join, inputs, sync (server must be running)
```

`.github/workflows/ci.yml` typechecks, builds and runs the tests on every push.

### Architecture

```
shared/   deterministic code used by BOTH client and server
  map.ts        Bind layout (2 m tile grid → collision boxes, props, teleporters, sites, callouts, bot tactical points)
  collision.ts  AABB world: spatial hash, swept movement with step-up, DDA ray casts
  movement.ts   player physics (run/walk/crouch/jump, dash/updraft); identical on client & server
  shooting.ts   seeded spread + recoil (client tracers match server hits), hitboxes (head/body/legs)
  weapons.ts / agents.ts / protocol.ts / constants.ts
server/   authoritative game server (Node + ws)
  index.ts      HTTP static hosting + WebSocket endpoint (/ws) + /health
  rooms.ts      lobbies, room codes, bot fill/replace, rejoin tokens, per-room 30 Hz loop
  game.ts       match simulation: rounds, economy, buying, weapons, lag-compensated hitscan, spike, spotting, snapshots
  abilities.ts  every ability's gameplay effect
  bots/         nav grid + A* (teleporter links), bot controller (perception, aim, bursts, cover, utility, buying), team brain
client/   Three.js browser client (TypeScript, Vite)
  game/         renderer, world builder, blocky models, viewmodel, effects, synthesized positional audio, prediction & interpolation
  ui/           menus, lobby, HUD, buy menu, scoreboard, settings
```

**Netcode:** the client simulates movement at a fixed 60 Hz and sends inputs ~60×/s. The server processes them in order (bounded per tick), runs the world at 30 Hz and sends a snapshot to every client each tick. The client reconciles its own position by replaying unacknowledged inputs, interpolates other players 100 ms in the past, and every shot carries that render time so the server can rewind targets by up to 250 ms. Damage, kills, economy, the spike, abilities and teleports are all decided on the server.

### Honest notes / limitations
- Bind here is an original blocky interpretation. It keeps the layout, routes, callouts and teleporter connections, but the geometry and art are not copied, and proportions are approximate.
- Agents, models, textures and sounds are original. Weapon names and stats follow the reference game's arsenal, as requested.
- Touch controls were tested in an emulated phone browser, not yet on a real device. iOS Safari doesn't allow true fullscreen for web pages, so use Add to Home Screen for a fullscreen app.
- Snapshots include all player positions to keep rendering smooth, which suits private games among friends. Competitive anti-cheat isn't a goal of this project.
- Bots are strong but beatable. In headless 10-bot matches, attackers win somewhat more often than defenders.
