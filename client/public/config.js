// ─────────────────────────────────────────────────────────────────────────────
// BlockStrike client config (served as-is by GitHub Pages — edit on GitHub, no rebuild).
//
// When the game is opened from GitHub Pages it connects to the Render server below.
// If Render gave your service a different URL (e.g. blockstrike-ab12.onrender.com),
// change RENDER_SERVER to match.  When the page is served by the game server itself
// (localhost, LAN, or the Render URL) it always connects to that same host.
// ─────────────────────────────────────────────────────────────────────────────
var RENDER_SERVER = 'wss://blockstrike.onrender.com/ws';
window.BLOCKSTRIKE_SERVER = /github\.io$/.test(location.hostname) ? RENDER_SERVER : '';
