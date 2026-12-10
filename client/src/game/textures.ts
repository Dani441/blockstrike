// Procedural canvas textures: sandstone, plaster, mosaic tiles, wood, crates, metal, sand, grass.
import * as THREE from 'three';

function canvas(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return { c, g: c.getContext('2d')! };
}

function rnd(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return `rgb(${r},${g},${b})`;
}

function speckle(g: CanvasRenderingContext2D, size: number, r: () => number, n: number, alpha: number) {
  for (let i = 0; i < n; i++) {
    const v = r() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${alpha * r()})`;
    const s = 1 + Math.floor(r() * 3);
    g.fillRect(Math.floor(r() * size), Math.floor(r() * size), s, s);
  }
}

function tex(c: HTMLCanvasElement, maxAniso = 4) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  t.magFilter = THREE.NearestFilter; // crisp, blocky look
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export function makeTextures() {
  const T: Record<string, THREE.Texture> = {};

  // Sandstone bricks (walls)
  {
    const { c, g } = canvas(); const r = rnd(1);
    g.fillStyle = '#d9b77e'; g.fillRect(0, 0, 256, 256);
    const rows = 8, bh = 256 / rows;
    for (let y = 0; y < rows; y++) {
      const off = (y % 2) * 32;
      for (let x = -1; x < 5; x++) {
        const bx = x * 64 + off;
        g.fillStyle = shade('#d4ae72', Math.floor((r() - 0.5) * 30));
        g.fillRect(bx + 2, y * bh + 2, 60, bh - 4);
      }
    }
    speckle(g, 256, r, 2500, 0.08);
    g.fillStyle = 'rgba(120,80,40,0.25)';
    for (let y = 0; y < rows; y++) g.fillRect(0, y * bh, 256, 2);
    T.wall = tex(c);
  }
  // Plaster (upper walls / interiors)
  {
    const { c, g } = canvas(); const r = rnd(2);
    g.fillStyle = '#e8d3a8'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(160,120,70,${0.04 + r() * 0.06})`;
      g.beginPath(); g.ellipse(r() * 256, r() * 256, 10 + r() * 40, 6 + r() * 20, r() * 3, 0, Math.PI * 2); g.fill();
    }
    speckle(g, 256, r, 1500, 0.06);
    T.plaster = tex(c);
  }
  // Turquoise mosaic tiles (Bind's signature look)
  {
    const { c, g } = canvas(); const r = rnd(3);
    g.fillStyle = '#e6dcc4'; g.fillRect(0, 0, 256, 256);
    const n = 8, s = 256 / n;
    const cols = ['#1f8a8a', '#2aa6a1', '#f2e6c9', '#c0583a', '#246b8c'];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const pattern = (x + y) % 4 === 0 ? 3 : (x * y) % 3 === 0 ? 0 : (x + 2 * y) % 5 === 0 ? 4 : (x + y) % 2 ? 1 : 2;
      g.fillStyle = shade(cols[pattern], Math.floor((r() - 0.5) * 18));
      g.fillRect(x * s + 1.5, y * s + 1.5, s - 3, s - 3);
      if (pattern === 2) { g.fillStyle = 'rgba(31,138,138,0.6)'; g.fillRect(x * s + s / 2 - 3, y * s + s / 2 - 3, 6, 6); }
    }
    speckle(g, 256, r, 600, 0.05);
    T.tile = tex(c);
  }
  // Stone floor slabs
  {
    const { c, g } = canvas(); const r = rnd(4);
    g.fillStyle = '#b9a07a'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      g.fillStyle = shade('#c2a985', Math.floor((r() - 0.5) * 26));
      g.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
    }
    speckle(g, 256, r, 3000, 0.07);
    T.stone = tex(c);
  }
  // Sand ground
  {
    const { c, g } = canvas(); const r = rnd(5);
    g.fillStyle = '#d8bf8c'; g.fillRect(0, 0, 256, 256);
    speckle(g, 256, r, 9000, 0.09);
    for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(150,110,60,${r() * 0.08})`; g.fillRect(r() * 256, r() * 256, 4 + r() * 20, 2 + r() * 4); }
    T.sand = tex(c);
  }
  // Grass
  {
    const { c, g } = canvas(); const r = rnd(6);
    g.fillStyle = '#6b8f3a'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4000; i++) { g.fillStyle = shade('#6b8f3a', Math.floor((r() - 0.5) * 60)); g.fillRect(r() * 256, r() * 256, 2, 3 + r() * 4); }
    T.grass = tex(c);
  }
  // Wood planks
  {
    const { c, g } = canvas(); const r = rnd(7);
    for (let i = 0; i < 8; i++) {
      g.fillStyle = shade('#8a5a32', Math.floor((r() - 0.5) * 40));
      g.fillRect(0, i * 32, 256, 32);
      g.fillStyle = 'rgba(40,20,5,0.5)'; g.fillRect(0, i * 32, 256, 2);
      for (let k = 0; k < 6; k++) { g.fillStyle = `rgba(60,30,10,${r() * 0.25})`; g.fillRect(0, i * 32 + 4 + r() * 24, 256, 1); }
      g.fillStyle = 'rgba(30,15,5,0.6)'; g.fillRect(((i * 97) % 256), i * 32, 2, 32);
    }
    T.wood = tex(c);
  }
  // Crate
  {
    const { c, g } = canvas(); const r = rnd(8);
    g.fillStyle = '#a06c3a'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 6; i++) { g.fillStyle = shade('#a06c3a', Math.floor((r() - 0.5) * 30)); g.fillRect(0, i * 43, 256, 41); }
    g.strokeStyle = '#5c3a1c'; g.lineWidth = 22; g.strokeRect(11, 11, 234, 234);
    g.lineWidth = 16; g.beginPath(); g.moveTo(20, 20); g.lineTo(236, 236); g.stroke();
    g.fillStyle = '#3d2a17'; for (const [x, y] of [[14, 14], [242, 14], [14, 242], [242, 242]]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    speckle(g, 256, r, 1200, 0.08);
    T.crate = tex(c);
  }
  // Metal
  {
    const { c, g } = canvas(); const r = rnd(9);
    const grd = g.createLinearGradient(0, 0, 256, 256); grd.addColorStop(0, '#6f7c85'); grd.addColorStop(1, '#4f5a62');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 3;
    for (let i = 0; i <= 256; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,0.25)'; for (let y = 8; y < 256; y += 64) for (let x = 8; x < 256; x += 64) { g.fillRect(x, y, 4, 4); g.fillRect(x + 48, y, 4, 4); }
    speckle(g, 256, r, 1500, 0.06);
    T.metal = tex(c);
  }
  // Fabric (awnings / rugs) – striped
  {
    const { c, g } = canvas(128);
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#dddddd'; g.fillRect(i * 16, 0, 16, 128); }
    T.fabric = tex(c);
  }
  // Rug pattern
  {
    const { c, g } = canvas(128); const r = rnd(10);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#999'; g.lineWidth = 6; g.strokeRect(8, 8, 112, 112);
    for (let i = 0; i < 5; i++) { g.save(); g.translate(64, 64); g.rotate(Math.PI / 4); g.strokeRect(-14 - i * 7, -14 - i * 7, 28 + i * 14, 28 + i * 14); g.restore(); }
    speckle(g, 128, r, 300, 0.1);
    T.rug = tex(c);
  }
  // Soft particle / smoke puff
  {
    const { c, g } = canvas(128);
    const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.5, 'rgba(255,255,255,0.6)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    T.puff = t;
  }
  // Bullet hole decal
  {
    const { c, g } = canvas(64);
    const grd = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    grd.addColorStop(0, 'rgba(10,8,6,1)'); grd.addColorStop(0.35, 'rgba(30,24,18,0.9)'); grd.addColorStop(0.6, 'rgba(60,50,40,0.35)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    T.hole = t;
  }
  // Muzzle flash star
  {
    const { c, g } = canvas(128);
    g.translate(64, 64);
    for (let i = 0; i < 8; i++) {
      g.rotate(Math.PI / 4);
      const grd = g.createLinearGradient(0, 0, 60, 0); grd.addColorStop(0, 'rgba(255,240,180,1)'); grd.addColorStop(1, 'rgba(255,140,30,0)');
      g.fillStyle = grd; g.beginPath(); g.moveTo(0, -6); g.lineTo(i % 2 ? 60 : 40, 0); g.lineTo(0, 6); g.fill();
    }
    const grd = g.createRadialGradient(0, 0, 0, 0, 0, 24); grd.addColorStop(0, 'rgba(255,255,230,1)'); grd.addColorStop(1, 'rgba(255,200,80,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(0, 0, 24, 0, 7); g.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    T.flash = t;
  }
  return T;
}

/** Text sprite texture (signs, labels). */
export function textTexture(text: string, opts: { bg?: string; fg?: string; w?: number; h?: number; font?: string } = {}) {
  const w = opts.w ?? 256, h = opts.h ?? 64;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = opts.bg ?? '#1a5276'; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 4; g.strokeRect(4, 4, w - 8, h - 8);
  g.fillStyle = opts.fg ?? '#f4ecd8';
  g.font = opts.font ?? `bold ${Math.floor(h * 0.5)}px "Trebuchet MS", sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
