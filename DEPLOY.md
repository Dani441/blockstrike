# Deploying BlockStrike: GitHub Pages (client) + Render (server)

The game has two halves:

| Part | Where it runs | What it is |
|---|---|---|
| **Client** (the game you open in a browser) | **GitHub Pages**, free static hosting | `client/`, built by `.github/workflows/pages.yml` |
| **Game server** (lobbies, matches, bots) | **Render**, free web service | `server/`, configured by `render.yaml` |

Players open the GitHub Pages link, and the page connects to your Render server over a secure WebSocket (`wss://…/ws`).

## 1. Create the GitHub repo
1. Create a new repository (for example `blockstrike`) and push everything in this folder to the `main` branch.
2. In the repo, open **Settings → Pages** and set **Source** to **GitHub Actions**.

On every push to `main`:
- **CI** typechecks, builds and runs the tests.
- **Deploy client to GitHub Pages** publishes the game to `https://<your-username>.github.io/<repo>/`.

## 2. Create the Render server
1. Open **https://render.com/deploy?repo=https://github.com/Dani441/blockstrike** (or on render.com choose **New → Blueprint** and pick the repo). Render reads `render.yaml` and creates a free web service called `blockstrike`.
2. Wait for the first deploy to finish, then open `https://<service>.onrender.com/health`. It should show `{"ok":true,…}`.
3. Your server's WebSocket address is `wss://<service>.onrender.com/ws`.

Render auto-deploys every push to `main`, so the server and the Pages client stay in step.

## 3. Connect the client to the server
`client/public/config.js` already points GitHub Pages at `wss://blockstrike.onrender.com/ws`. If Render named your service differently (e.g. `blockstrike-ab12`), change `RENDER_SERVER` in that file. Alternatives:
- **A, simplest:** edit `client/public/config.js` on GitHub and set
  `window.BLOCKSTRIKE_SERVER = 'wss://<service>.onrender.com/ws';`
  then commit. Pages redeploys automatically.
- **B, no code edit:** in the repo, open **Settings → Secrets and variables → Actions → Variables**, add a variable named `BLOCKSTRIKE_SERVER` with that same `wss://…/ws` URL, and re-run the Pages workflow.
- **Quick test without either:** open `https://<you>.github.io/<repo>/?server=wss://<service>.onrender.com/ws`.

If the server isn't set, the main menu on Pages shows: *"No game server configured — set BLOCKSTRIKE_SERVER in config.js"*.

## 4. Play
Open the Pages link, create a lobby, and share the invite link (`…github.io/<repo>/?join=CODE`). Phones and tablets get touch controls automatically.

## Notes
- **Free Render servers sleep** after ~15 minutes with no players. The first visit afterwards shows "Connecting…" for up to a minute while it wakes up, then connects automatically.
- The Render URL itself (`https://<service>.onrender.com`) also serves a copy of the game, which is useful for testing.
- The build ID (bottom-left of the main menu) shows which version is deployed. Bump `BUILD_ID` in `shared/constants.ts` when you ship changes.
- To run everything locally instead: `npm install && npm run build && npm start`, then open http://localhost:8080.
