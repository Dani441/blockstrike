// Builds the blocky Bind scene: merged geometry per material, decor, lighting, sky.
import * as THREE from 'three';
import { buildMap, DECOR, MAP_SIZE, PROPS, SITES, TELEPORTERS, CEIL_H, WALL_H, SPAWN_RECTS, type FloorMat } from '../../../shared/map';
import { makeTextures, textTexture } from './textures';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Quality } from '../settings';

class GeoBuilder {
  groundAO = 0.55;
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = [];
  /** Box with world-scaled UVs (texScale metres per texture repeat). fit=true maps each face to 0..1 */
  box(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, texScale = 2, fit = false, color = [1, 1, 1], skipBottom = true, vRepeat = 1) {
    const sx = maxX - minX, sy = maxY - minY, sz = maxZ - minZ;
    const faces: [number[], number[], number[], number, number][] = [
      // normal, u axis, v axis, uLen, vLen
      [[1, 0, 0], [0, 0, -1], [0, 1, 0], sz, sy],
      [[-1, 0, 0], [0, 0, 1], [0, 1, 0], sz, sy],
      [[0, 1, 0], [1, 0, 0], [0, 0, -1], sx, sz],
      [[0, -1, 0], [1, 0, 0], [0, 0, 1], sx, sz],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0], sx, sy],
      [[0, 0, -1], [-1, 0, 0], [0, 1, 0], sx, sy],
    ];
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
    for (const [n, u, v, ul, vl] of faces) {
      if (skipBottom && n[1] === -1 && minY <= 0.001) continue;
      const hx = sx / 2, hy = sy / 2, hz = sz / 2;
      const fc = [cx + n[0] * hx, cy + n[1] * hy, cz + n[2] * hz];
      const hu = ul / 2, hv = vl / 2;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const base = this.pos.length / 3;
      for (const [a, b] of corners) {
        this.pos.push(fc[0] + u[0] * a * hu + v[0] * b * hv, fc[1] + u[1] * a * hu + v[1] * b * hv, fc[2] + u[2] * a * hu + v[2] * b * hv);
        this.nor.push(n[0], n[1], n[2]);
        if (fit) this.uv.push((a + 1) / 2, ((b + 1) / 2) * (n[1] !== 0 ? 1 : vRepeat));
        else {
          // world-anchored UVs so neighbouring boxes line up
          const wx = fc[0] + u[0] * a * hu + v[0] * b * hv, wy = fc[1] + u[1] * a * hu + v[1] * b * hv, wz = fc[2] + u[2] * a * hu + v[2] * b * hv;
          const uu = (n[0] !== 0 ? wz * -n[0] : wx * (n[2] < 0 ? -1 : 1)) / texScale;
          const vv = (n[1] !== 0 ? wz * -1 : wy) / texScale;
          this.uv.push(n[1] !== 0 ? wx / texScale : uu, vv);
        }
        // baked ambient occlusion: darken vertices where geometry meets the ground
        const vy = fc[1] + u[1] * a * hu + v[1] * b * hv;
        const ao = minY <= 0.01 && vy <= 0.01 && n[1] === 0 ? this.groundAO : 1;
        this.col.push(color[0] * ao, color[1] * ao, color[2] * ao);
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  idx: number[] = [];
  plane(minX: number, minZ: number, maxX: number, maxZ: number, y: number, texScale: number) {
    const base = this.pos.length / 3;
    const pts = [[minX, maxZ], [maxX, maxZ], [maxX, minZ], [minX, minZ]];
    for (const [x, z] of pts) { this.pos.push(x, y, z); this.nor.push(0, 1, 0); this.uv.push(x / texScale, -z / texScale); this.col.push(1, 1, 1); }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

export interface WorldView {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  tpPlanes: THREE.Mesh[];
  lampLights: THREE.PointLight[];
  spawnBarriers: THREE.Group;
  textures: Record<string, THREE.Texture>;
  update(t: number): void;
}

const hex = (c: number) => { const col = new THREE.Color(c); return [col.r, col.g, col.b]; };

export function buildWorld(scene: THREE.Scene, quality: Quality, renderer?: THREE.WebGLRenderer): WorldView {
  const T = makeTextures();
  const map = buildMap();
  const group = new THREE.Group();
  scene.add(group);

  const mats: Record<string, THREE.MeshStandardMaterial> = {
    wall: new THREE.MeshStandardMaterial({ map: T.wall, roughness: 0.95, vertexColors: true }),
    plaster: new THREE.MeshStandardMaterial({ map: T.plaster, roughness: 0.95, vertexColors: true }),
    tile: new THREE.MeshStandardMaterial({ map: T.tile, roughness: 0.5, vertexColors: true }),
    stone: new THREE.MeshStandardMaterial({ map: T.stone, roughness: 0.9, vertexColors: true }),
    sand: new THREE.MeshStandardMaterial({ map: T.sand, roughness: 1, vertexColors: true }),
    grass: new THREE.MeshStandardMaterial({ map: T.grass, roughness: 1, vertexColors: true }),
    wood: new THREE.MeshStandardMaterial({ map: T.wood, roughness: 0.8, vertexColors: true }),
    crate: new THREE.MeshStandardMaterial({ map: T.crate, roughness: 0.85, vertexColors: true }),
    metal: new THREE.MeshStandardMaterial({ map: T.metal, roughness: 0.5, metalness: 0.25, vertexColors: true }),
    fabric: new THREE.MeshStandardMaterial({ map: T.fabric, roughness: 1, vertexColors: true, side: THREE.DoubleSide }),
    rug: new THREE.MeshStandardMaterial({ map: T.rug, roughness: 1, vertexColors: true }),
    paint: new THREE.MeshStandardMaterial({ roughness: 0.8, vertexColors: true }),
  };
  const B: Record<string, GeoBuilder> = {};
  const b = (k: string) => (B[k] ??= new GeoBuilder());

  // ---- static collision boxes → visuals
  for (const box of map.boxes) {
    if (box.mat === 'floor') continue;
    if (box.minX < 0 || box.maxX > MAP_SIZE.w || box.minZ < 0 || box.maxZ > MAP_SIZE.d) {
      if (box.minX < -3 || box.maxX > MAP_SIZE.w + 3 || box.minZ < -3 || box.maxZ > MAP_SIZE.d + 3) continue;
    }
    const { minX, minY, minZ, maxX, maxY, maxZ } = box;
    switch (box.mat) {
      case 'wall': {
        // sandstone base band + plaster upper, with a decorative tile trim
        const split = Math.min(maxY, Math.max(minY, 3.0));
        const band = Math.min(split, minY + 1.1);
        if (band > minY) b('wall').box(minX, minY, minZ, maxX, band, maxZ, 2.5);
        if (split > band) b('wall').box(minX, band, minZ, maxX, split, maxZ, 2.5);
        if (maxY > split) {
          const trimTop = Math.min(maxY, split + 0.35);
          b('tile').box(minX, split, minZ, maxX, trimTop, maxZ, 1.4);
          if (maxY > trimTop) b('plaster').box(minX, trimTop, minZ, maxX, maxY, maxZ, 3);
        }
        break;
      }
      case 'ceiling': b('wood').box(minX, minY, minZ, maxX, maxY, maxZ, 2, false, [0.75, 0.7, 0.65], false); break;
      case 'platform': b('tile').box(minX, minY, minZ, maxX, maxY, maxZ, 1.6); break;
      case 'step': b('stone').box(minX, minY, minZ, maxX, maxY, maxZ, 1.2, false, [0.95, 0.9, 0.85]); break;
      case 'crate': b('crate').box(minX, minY, minZ, maxX, maxY, maxZ, 1, true); break;
      case 'crate_tall': b('crate').box(minX, minY, minZ, maxX, maxY, maxZ, 1, true, [0.92, 0.92, 0.92], true, 2); break;
      case 'box': b('crate').box(minX, minY, minZ, maxX, maxY, maxZ, 1, true, [0.85, 0.75, 0.6]); break;
      case 'barrel': {
        const cyl = new THREE.Mesh(new THREE.CylinderGeometry((maxX - minX) / 2, (maxX - minX) / 2, maxY - minY, 8), new THREE.MeshStandardMaterial({ color: 0x2e6f8e, roughness: 0.5, metalness: 0.4 }));
        cyl.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
        cyl.castShadow = cyl.receiveShadow = true;
        group.add(cyl);
        const band = new THREE.Mesh(new THREE.CylinderGeometry((maxX - minX) / 2 + 0.02, (maxX - minX) / 2 + 0.02, 0.08, 8), new THREE.MeshStandardMaterial({ color: 0x1b2631 }));
        band.position.copy(cyl.position); group.add(band);
        break;
      }
      case 'planter': {
        b('stone').box(minX, minY, minZ, maxX, maxY, maxZ, 1, false, [0.8, 0.7, 0.6]);
        b('grass').box(minX + 0.08, maxY - 0.05, minZ + 0.08, maxX - 0.08, maxY + 0.02, maxZ - 0.08, 1);
        break;
      }
      case 'cart': {
        // market cart: wooden bed, canvas cover, chunky wheels
        b('wood').box(minX, minY + 0.45, minZ, maxX, minY + 1.05, maxZ, 1.5, false, [0.95, 0.78, 0.6]);
        b('fabric').box(minX + 0.05, minY + 1.05, minZ + 0.05, maxX - 0.05, maxY, maxZ - 0.05, 1.2, false, hex(0xc9a36a));
        for (const [wx, wz] of [[minX + 0.6, minZ - 0.04], [maxX - 0.6, minZ - 0.04], [minX + 0.6, maxZ + 0.04], [maxX - 0.6, maxZ + 0.04]]) {
          b('wood').box(wx - 0.3, minY, wz - 0.1, wx + 0.3, minY + 0.6, wz + 0.1, 0.6, true, hex(0x6e4b2a));
        }
        break;
      }
      case 'stall': b('wood').box(minX, minY, minZ, maxX, maxY, maxZ, 1.2, false, [0.95, 0.85, 0.7]); break;
      case 'couch': b('paint').box(minX, minY, minZ, maxX, maxY, maxZ, 1, false, hex(0x922b21)); break;
      case 'table': b('wood').box(minX, minY, minZ, maxX, maxY, maxZ, 1, false, [0.7, 0.55, 0.4]); break;
      case 'divider': b('tile').box(minX, minY, minZ, maxX, maxY, maxZ, 1.2); break;
      case 'rail': b('metal').box(minX, minY, minZ, maxX, maxY, maxZ, 1, false, hex(0xb7950b)); break;
      case 'pillar': b('stone').box(minX, minY, minZ, maxX, maxY, maxZ, 2); break;
      default: b('stone').box(minX, minY, minZ, maxX, maxY, maxZ, 2);
    }
  }
  // ---- floors
  const floorMat: Record<FloorMat, string> = { sand: 'sand', stone: 'stone', tile: 'tile', wood: 'wood', metal: 'metal', grass: 'grass' };
  for (const f of map.floors) b(floorMat[f.mat]).plane(f.minX, f.minZ, f.maxX, f.maxZ, 0.002 + (f.mat === 'grass' ? 0.001 : 0), f.mat === 'tile' ? 1.6 : 2.5);
  // outer ground under everything (for gaps)
  b('sand').plane(-60, -60, MAP_SIZE.w + 60, MAP_SIZE.d + 60, -0.01, 4);

  const shadows = quality !== 'low';
  for (const [k, gb] of Object.entries(B)) {
    const mesh = new THREE.Mesh(gb.geometry(), mats[k] ?? mats.stone);
    mesh.castShadow = shadows && k !== 'sand' && k !== 'grass';
    mesh.receiveShadow = shadows;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }

  // ---- site markers (big painted letters + plant zone outline)
  for (const s of SITES) {
    const t = textTexture(s.name, { bg: 'rgba(0,0,0,0)', fg: 'rgba(240,80,60,0.85)', w: 128, h: 128, font: 'bold 110px Impact, sans-serif' });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(s.center.x, 0.02, s.center.z); group.add(m);
    const pts = [[s.minX, s.minZ], [s.maxX, s.minZ], [s.maxX, s.maxZ], [s.minX, s.maxZ], [s.minX, s.minZ]].map(([x, z]) => new THREE.Vector3(x, 0.03, z));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: 0xff5040, dashSize: 0.6, gapSize: 0.4 }));
    line.computeLineDistances(); group.add(line);
  }

  // ---- teleporter portals (animated shader)
  const tpPlanes: THREE.Mesh[] = [];
  const tpMat = new THREE.ShaderMaterial({
    uniforms: { t: { value: 0 } }, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform float t; varying vec2 vUv;
      void main(){ vec2 p=vUv-0.5; float r=length(p*vec2(1.0,0.7)); float a=atan(p.y,p.x);
      float sw=sin(a*6.0+t*3.0-r*20.0)*0.5+0.5; float glow=smoothstep(0.55,0.0,r);
      vec3 c=mix(vec3(0.1,0.6,1.0),vec3(0.7,0.95,1.0),sw*glow);
      gl_FragColor=vec4(c*(0.6+glow), 0.55+glow*0.4); }`,
  });
  for (const tp of TELEPORTERS) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(tp.maxZ - tp.minZ + 0.4, 3.2), tpMat);
    plane.rotation.y = Math.PI / 2;
    plane.position.set(tp.minX + 0.06, 1.6, (tp.minZ + tp.maxZ) / 2);
    group.add(plane); tpPlanes.push(plane);
    const light = new THREE.PointLight(0x5dade2, 6, 7, 1.6);
    light.position.set(tp.minX + 1.2, 1.8, (tp.minZ + tp.maxZ) / 2);
    group.add(light);
    // exit pad
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.04, 16), new THREE.MeshBasicMaterial({ color: 0x5dade2, transparent: true, opacity: 0.35 }));
    pad.position.set(tp.exit.x, 0.03, tp.exit.z); group.add(pad);
  }

  // ---- decor
  const lampLights: THREE.PointLight[] = [];
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffc66d, emissive: 0xffa53a, emissiveIntensity: 2.2 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xb7950b, metalness: 0.6, roughness: 0.4 });
  const leaf = new THREE.MeshStandardMaterial({ color: 0x3f7d20, roughness: 0.9 });
  const trunk = new THREE.MeshStandardMaterial({ color: 0x7d5a3c, roughness: 0.9 });
  const maxLamps = quality === 'high' ? 8 : quality === 'medium' ? 4 : 0;
  for (const d of DECOR) {
    switch (d.kind) {
      case 'lamp': {
        const g = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.45, 0.35), lampMat); g.add(body);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.1, 0.45), brass); cap.position.y = 0.27; g.add(cap);
        const chain = new THREE.Mesh(new THREE.BoxGeometry(0.04, CEIL_H - d.y - 0.3, 0.04), brass); chain.position.y = 0.27 + (CEIL_H - d.y - 0.3) / 2; g.add(chain);
        g.position.set(d.x, d.y, d.z); group.add(g);
        if (lampLights.length < maxLamps) { const l = new THREE.PointLight(0xffb05a, 5, 9, 1.8); l.position.set(d.x, d.y - 0.3, d.z); group.add(l); lampLights.push(l); }
        break;
      }
      case 'palm': {
        const g = new THREE.Group();
        for (let i = 0; i < 6; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.35 - i * 0.02, 0.8, 0.35 - i * 0.02), trunk); s.position.set(i * 0.06, 0.4 + i * 0.78, 0); s.castShadow = true; g.add(s); }
        for (let i = 0; i < 6; i++) {
          const f = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.5), leaf);
          const a = (i / 6) * Math.PI * 2;
          f.position.set(0.36 + Math.cos(a) * 1, 4.75, Math.sin(a) * 1);
          f.rotation.set(0, -a, -0.35); f.castShadow = true; g.add(f);
        }
        g.position.set(d.x, d.y, d.z); group.add(g);
        break;
      }
      case 'plant': {
        const g = new THREE.Group();
        const pot = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.6), new THREE.MeshStandardMaterial({ color: 0xa04000 })); pot.position.y = 0.25; g.add(pot);
        for (let i = 0; i < 5; i++) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), leaf); c.position.set((Math.random() - 0.5) * 0.4, 0.6 + Math.random() * 0.4, (Math.random() - 0.5) * 0.4); c.rotation.y = Math.random(); g.add(c); }
        g.position.set(d.x, d.y, d.z); group.add(g);
        break;
      }
      case 'awning': {
        const m = new THREE.Mesh(new THREE.BoxGeometry(d.w!, 0.06, d.d!), new THREE.MeshStandardMaterial({ map: T.fabric, color: d.color, side: THREE.DoubleSide }));
        m.position.set(d.x, d.y, d.z); m.rotation.x = 0.12; m.castShadow = true; group.add(m);
        for (const sx of [-1, 1]) { const pole = new THREE.Mesh(new THREE.BoxGeometry(0.08, d.y, 0.08), trunk); pole.position.set(d.x + sx * (d.w! / 2 - 0.1), d.y / 2, d.z + d.d! / 2 - 0.1); group.add(pole); }
        break;
      }
      case 'banner': {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 3), new THREE.MeshStandardMaterial({ color: d.color, side: THREE.DoubleSide, roughness: 1 }));
        m.position.set(d.x, d.y, d.z); m.rotation.y = d.rot ?? 0; group.add(m);
        const trim = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.1), brass); trim.position.set(d.x, d.y + 1.55, d.z); trim.rotation.y = d.rot ?? 0; group.add(trim);
        break;
      }
      case 'arch': {
        const m = new THREE.Mesh(new THREE.BoxGeometry(Math.max(d.w!, 0.4), 0.6, Math.max(d.d!, 0.4)), new THREE.MeshStandardMaterial({ map: T.tile }));
        m.position.set(d.x, d.h! + 0.3, d.z); m.castShadow = true; group.add(m);
        break;
      }
      case 'rug': {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(d.w!, d.d!), new THREE.MeshStandardMaterial({ map: T.rug, color: d.color }));
        m.rotation.x = -Math.PI / 2; m.position.set(d.x, 0.012 + d.y, d.z); m.receiveShadow = true; group.add(m);
        break;
      }
      case 'tpframe': {
        const fm = new THREE.MeshStandardMaterial({ color: 0x1b4f72, emissive: 0x2e86c1, emissiveIntensity: 0.8, metalness: 0.6, roughness: 0.3 });
        const g = new THREE.Group();
        for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3.6, 0.3), fm); p.position.set(0, 1.8, s * 2.0); g.add(p); }
        const top = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 4.3), fm); top.position.y = 3.6; g.add(top);
        g.position.set(d.x + 1.85, 0, d.z); group.add(g);
        break;
      }
      case 'sign': {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), new THREE.MeshBasicMaterial({ map: textTexture(d.text ?? '', { bg: '#1a5276' }) }));
        m.position.set(d.x, d.y, d.z); m.rotation.y = d.rot ?? 0; group.add(m);
        const back = m.clone(); back.rotation.y = (d.rot ?? 0) + Math.PI; back.position.z += 0.01; group.add(back);
        break;
      }
    }
  }

  // ---- distant skyline outside the walls (atmosphere)
  {
    const gb = new GeoBuilder();
    const rng = (() => { let s = 42; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    for (let i = 0; i < 70; i++) {
      const side = i % 4;
      const along = rng();
      const depth = 6 + rng() * 25;
      const w = 4 + rng() * 10, h = 8 + rng() * 18;
      let x = 0, z = 0;
      if (side === 0) { x = along * MAP_SIZE.w; z = -depth; } else if (side === 1) { x = along * MAP_SIZE.w; z = MAP_SIZE.d + depth; }
      else if (side === 2) { x = -depth; z = along * MAP_SIZE.d; } else { x = MAP_SIZE.w + depth; z = along * MAP_SIZE.d; }
      gb.box(x - w / 2, 0, z - w / 2, x + w / 2, h, z + w / 2, 4, false, [0.9 - rng() * 0.2, 0.8 - rng() * 0.2, 0.65 - rng() * 0.15]);
    }
    const m = new THREE.Mesh(gb.geometry(), mats.plaster); m.matrixAutoUpdate = false; group.add(m);
  }

  // ---- blocky clouds (drift slowly)
  const clouds = new THREE.Group();
  {
    const cm = new THREE.MeshBasicMaterial({ color: 0xfbfaf6, transparent: true, opacity: 0.82, fog: false, depthWrite: false });
    let seed = 7; const rr = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 18; i++) {
      const c = new THREE.Group();
      const n = 3 + Math.floor(rr() * 4);
      for (let k = 0; k < n; k++) {
        const bx = new THREE.Mesh(new THREE.BoxGeometry(10 + rr() * 16, 3 + rr() * 3, 8 + rr() * 10), cm);
        bx.position.set(k * 9 - n * 4, rr() * 2, (rr() - 0.5) * 8);
        c.add(bx);
      }
      c.position.set(-150 + rr() * 400, 120 + rr() * 40, -150 + rr() * 400);
      clouds.add(c);
    }
    scene.add(clouds);
  }

  // ---- sky
  const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vP; void main(){ vP=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 vP; void main(){ float h=vP.y; vec3 top=vec3(0.28,0.55,0.85); vec3 hor=vec3(0.98,0.84,0.62);
      vec3 c=mix(hor,top,smoothstep(-0.05,0.55,h)); vec3 sd=normalize(vec3(-0.45,0.55,-0.7)); float s=max(dot(vP,sd),0.0);
      c+=vec3(1.0,0.85,0.6)*pow(s,200.0)*2.0+vec3(1.0,0.7,0.4)*pow(s,8.0)*0.25; gl_FragColor=vec4(c,1.0); }`,
  }));
  sky.position.set(MAP_SIZE.w / 2, 0, MAP_SIZE.d / 2);
  scene.add(sky);

  // ---- lighting
  if (renderer) {
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    (scene as any).environmentIntensity = 0.45;
    pm.dispose();
  }
  const hemi = new THREE.HemisphereLight(0xbcd6f5, 0xb08a5a, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
  sun.position.set(MAP_SIZE.w / 2 - 45, 60, MAP_SIZE.d / 2 - 70);
  sun.target.position.set(MAP_SIZE.w / 2, 0, MAP_SIZE.d / 2);
  scene.add(sun); scene.add(sun.target);
  if (shadows) {
    sun.castShadow = true;
    const s = quality === 'high' ? 4096 : 2048;
    sun.shadow.mapSize.set(s, s);
    const cam = sun.shadow.camera as THREE.OrthographicCamera;
    cam.left = -70; cam.right = 70; cam.top = 70; cam.bottom = -70; cam.near = 1; cam.far = 220;
    sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
  }
  scene.add(new THREE.AmbientLight(0xffffff, 0.15));
  scene.fog = new THREE.Fog(0xe8d2ad, 70, 260);

  // ---- spawn barriers (shown during buy phase)
  const spawnBarriers = new THREE.Group();
  const bm = new THREE.MeshBasicMaterial({ color: 0x48c9b0, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false });
  const addBarrierRect = (r: { minX: number; minZ: number; maxX: number; maxZ: number }) => {
    const w = r.maxX - r.minX, d = r.maxZ - r.minZ, h = 3;
    for (const [x, z, sx, sz] of [[r.minX + w / 2, r.minZ, w, 0], [r.minX + w / 2, r.maxZ, w, 0], [r.minX, r.minZ + d / 2, 0, d], [r.maxX, r.minZ + d / 2, 0, d]] as number[][]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(sx || sz, h), bm);
      m.position.set(x, h / 2, z); if (!sx) m.rotation.y = Math.PI / 2;
      spawnBarriers.add(m);
    }
  };
  addBarrierRect(SPAWN_RECTS[0]); addBarrierRect(SPAWN_RECTS[1]);
  group.add(spawnBarriers);

  void PROPS; void WALL_H;
  return {
    group, sun, tpPlanes, lampLights, spawnBarriers, textures: T,
    update(t: number) { tpMat.uniforms.t.value = t; clouds.position.x = ((t * 1.2) % 300) - 60; for (let i = 0; i < lampLights.length; i++) lampLights[i].intensity = 5 + Math.sin(t * 7 + i * 2.3) * 0.4; },
  };
}
