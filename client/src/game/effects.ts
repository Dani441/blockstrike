// Visual effects: blocky particle debris, tracers, decals, muzzle flashes, smokes, fire, rings, projectiles.
import * as THREE from 'three';
import type { Quality } from '../settings';

interface Particle { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; r: number; g: number; b: number; grav: number; spin: number }

export class Effects {
  scene: THREE.Scene;
  maxParticles: number;
  particles: Particle[] = [];
  inst: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  tracers: { mesh: THREE.Mesh; life: number }[] = [];
  tracerPool: THREE.Mesh[] = [];
  decals: THREE.Mesh[] = [];
  decalIdx = 0;
  flashes: { sprite: THREE.Sprite; life: number; light?: THREE.PointLight }[] = [];
  rings: { mesh: THREE.Mesh; life: number; max: number; r: number }[] = [];
  projectiles: { mesh: THREE.Mesh; from: THREE.Vector3; to: THREE.Vector3; t: number; dur: number }[] = [];
  lines: { mesh: THREE.Mesh; life: number; max: number }[] = [];
  flashLight: THREE.PointLight;
  T: Record<string, THREE.Texture>;
  shake = 0;

  constructor(scene: THREE.Scene, T: Record<string, THREE.Texture>, quality: Quality) {
    this.scene = scene; this.T = T;
    this.maxParticles = quality === 'high' ? 2500 : quality === 'medium' ? 1500 : 700;
    this.inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ vertexColors: false }), this.maxParticles);
    this.inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.inst.count = 0;
    this.inst.frustumCulled = false;
    scene.add(this.inst);
    const decalMat = new THREE.MeshBasicMaterial({ map: T.hole, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    for (let i = 0; i < (quality === 'low' ? 60 : 200); i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.14), decalMat);
      m.visible = false; scene.add(m); this.decals.push(m);
    }
    this.flashLight = new THREE.PointLight(0xffc070, 0, 8, 2);
    scene.add(this.flashLight);
  }

  burst(x: number, y: number, z: number, n: number, color: number, speed = 3, size = 0.06, life = 0.6, grav = 9, up = 1) {
    this.color.setHex(color);
    for (let i = 0; i < n; i++) {
      if (this.particles.length >= this.maxParticles) this.particles.shift();
      const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.2) * Math.PI;
      const s = speed * (0.4 + Math.random() * 0.8);
      const jitter = 0.85 + Math.random() * 0.3;
      this.particles.push({
        x, y, z, vx: Math.cos(a) * Math.cos(e) * s, vy: Math.abs(Math.sin(e)) * s * up + Math.random(), vz: Math.sin(a) * Math.cos(e) * s,
        life: life * (0.6 + Math.random() * 0.8), max: life, size: size * (0.6 + Math.random() * 0.8),
        r: this.color.r * jitter, g: this.color.g * jitter, b: this.color.b * jitter, grav, spin: Math.random() * 10,
      });
    }
  }

  /** Directional spray (impacts). */
  spray(x: number, y: number, z: number, nx: number, ny: number, nz: number, n: number, color: number, speed = 3, size = 0.05, life = 0.5) {
    this.color.setHex(color);
    for (let i = 0; i < n; i++) {
      if (this.particles.length >= this.maxParticles) this.particles.shift();
      const s = speed * (0.4 + Math.random());
      this.particles.push({
        x, y, z, vx: (nx + (Math.random() - 0.5) * 1.4) * s, vy: (ny + Math.random() * 0.8) * s, vz: (nz + (Math.random() - 0.5) * 1.4) * s,
        life: life * (0.5 + Math.random()), max: life, size: size * (0.5 + Math.random()), r: this.color.r, g: this.color.g, b: this.color.b, grav: 9, spin: Math.random() * 10,
      });
    }
  }

  shell(x: number, y: number, z: number, rx: number, rz: number) {
    if (this.particles.length >= this.maxParticles) this.particles.shift();
    this.particles.push({ x, y, z, vx: rx * 2.5 + (Math.random() - 0.5), vy: 2 + Math.random(), vz: rz * 2.5 + (Math.random() - 0.5), life: 0.9, max: 0.9, size: 0.035, r: 0.85, g: 0.65, b: 0.2, grav: 12, spin: 20 });
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, color = 0xffe9a8, width = 0.025) {
    let m = this.tracerPool.pop();
    if (!m) {
      m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
      this.scene.add(m);
    }
    (m.material as THREE.MeshBasicMaterial).color.setHex(color);
    const len = from.distanceTo(to);
    m.position.copy(from).lerp(to, 0.5);
    m.scale.set(width, width, len);
    m.lookAt(to);
    m.visible = true;
    this.tracers.push({ mesh: m, life: 0.07 });
  }

  decal(x: number, y: number, z: number, nx: number, ny: number, nz: number) {
    const m = this.decals[this.decalIdx++ % this.decals.length];
    m.visible = true;
    m.position.set(x + nx * 0.01, y + ny * 0.01, z + nz * 0.01);
    m.lookAt(x + nx, y + ny, z + nz);
    m.rotateZ(Math.random() * 6);
  }

  muzzle(pos: THREE.Vector3, size = 0.5, light = true) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.T.flash, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, rotation: Math.random() * 6 }));
    s.position.copy(pos); s.scale.setScalar(size);
    this.scene.add(s);
    this.flashes.push({ sprite: s, life: 0.05 });
    if (light) { this.flashLight.position.copy(pos); this.flashLight.intensity = 6; }
  }

  bigFlash(pos: THREE.Vector3, color: number, size = 4, life = 0.3) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.T.puff, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.position.copy(pos); s.scale.setScalar(size);
    this.scene.add(s);
    const l = new THREE.PointLight(color, 30, size * 4, 2); l.position.copy(pos); this.scene.add(l);
    this.flashes.push({ sprite: s, life, light: l });
  }

  ring(x: number, y: number, z: number, r: number, color: number, life = 0.8) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, y, z);
    this.scene.add(m);
    this.rings.push({ mesh: m, life, max: life, r });
  }

  groundLine(x: number, z: number, dx: number, dz: number, len: number, color: number, life = 1.2) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.08, len), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.position.set(x + dx * len / 2, 0.06, z + dz * len / 2);
    m.rotation.y = Math.atan2(dx, dz);
    this.scene.add(m);
    this.lines.push({ mesh: m, life, max: life });
  }

  cone(x: number, y: number, z: number, dx: number, dz: number, len: number, color: number) {
    const m = new THREE.Mesh(new THREE.ConeGeometry(len * 0.5, len, 24, 1, true), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.position.set(x + dx * len / 2, y, z + dz * len / 2);
    m.rotation.x = Math.PI / 2;
    m.rotation.z = 0;
    const g = new THREE.Group(); g.add(m); m.position.set(0, 0, len / 2); m.rotation.set(-Math.PI / 2, 0, 0);
    g.position.set(x, y, z); g.rotation.y = Math.atan2(dx, dz);
    this.scene.add(g);
    this.lines.push({ mesh: m as any, life: 1, max: 1 });
    (m as any)._group = g;
  }

  projectile(from: THREE.Vector3, to: THREE.Vector3, dur: number, color: number) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), new THREE.MeshBasicMaterial({ color }));
    m.position.copy(from);
    this.scene.add(m);
    this.projectiles.push({ mesh: m, from: from.clone(), to: to.clone(), t: 0, dur: Math.max(0.1, dur) });
  }

  update(dt: number) {
    // particles
    let n = 0;
    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy -= p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.02 && p.vy < 0) { p.y = 0.02; p.vy *= -0.3; p.vx *= 0.6; p.vz *= 0.6; }
      alive.push(p);
      const s = p.size * Math.min(1, p.life / (p.max * 0.4));
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.spin * p.life, p.spin * p.life * 0.7, 0);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.inst.setMatrixAt(n, this.dummy.matrix);
      this.color.setRGB(p.r, p.g, p.b);
      this.inst.setColorAt(n, this.color);
      n++;
    }
    this.particles = alive;
    this.inst.count = n;
    this.inst.instanceMatrix.needsUpdate = true;
    if (this.inst.instanceColor) this.inst.instanceColor.needsUpdate = true;
    // tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      (t.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, t.life / 0.07) * 0.85;
      if (t.life <= 0) { t.mesh.visible = false; this.tracerPool.push(t.mesh); this.tracers.splice(i, 1); }
    }
    // flashes
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life -= dt;
      (f.sprite.material as THREE.SpriteMaterial).opacity = Math.max(0, f.life * 8);
      if (f.light) f.light.intensity *= 0.85;
      if (f.life <= 0) { this.scene.remove(f.sprite); f.sprite.material.dispose(); if (f.light) this.scene.remove(f.light); this.flashes.splice(i, 1); }
    }
    this.flashLight.intensity *= Math.pow(0.0001, dt);
    // rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      const k = 1 - r.life / r.max;
      r.mesh.scale.setScalar(Math.max(0.01, r.r * k));
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - k);
      if (r.life <= 0) { this.scene.remove(r.mesh); this.rings.splice(i, 1); }
    }
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const l = this.lines[i];
      l.life -= dt;
      (l.mesh.material as THREE.MeshBasicMaterial).opacity = 0.6 * (l.life / l.max);
      if (l.life <= 0) { const g = (l.mesh as any)._group; this.scene.remove(g ?? l.mesh); this.lines.splice(i, 1); }
    }
    // projectiles (arc)
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.t += dt;
      const k = Math.min(1, p.t / p.dur);
      p.mesh.position.lerpVectors(p.from, p.to, k);
      p.mesh.position.y += Math.sin(k * Math.PI) * Math.min(3, p.from.distanceTo(p.to) * 0.12);
      p.mesh.rotation.x += dt * 12; p.mesh.rotation.y += dt * 9;
      if (k >= 1) { this.scene.remove(p.mesh); this.projectiles.splice(i, 1); }
    }
    this.shake = Math.max(0, this.shake - dt * 3);
  }
}

/** Persistent visuals for server entities (smokes, fire, fields, traps, barriers, darts, weapons, spike, corpses). */
export class EntityVisuals {
  map = new Map<number, { obj: THREE.Object3D; k: string; data?: any }>();
  constructor(private scene: THREE.Scene, private T: Record<string, THREE.Texture>, private quality: Quality) {}

  create(e: any, buildWeapon: (id: string) => THREE.Object3D, buildCorpse: (e: any) => THREE.Object3D | null): THREE.Object3D | null {
    const g = new THREE.Group();
    switch (e.k) {
      case 'smoke': case 'toxic': {
        const r = e.r ?? 4;
        const color = e.k === 'toxic' ? 0x7d9c3c : (e.r ?? 4) > 8 ? 0x2c2236 : 0x9aa2ab;
        const core = new THREE.Mesh(new THREE.IcosahedronGeometry(r * 0.92, 2), new THREE.MeshLambertMaterial({ color, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false }));
        g.add(core);
        const puffs = this.quality === 'low' ? 8 : 18;
        for (let i = 0; i < puffs; i++) {
          const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.T.puff, color, transparent: true, opacity: 0.55, depthWrite: false }));
          const a = Math.random() * Math.PI * 2, b = Math.acos(Math.random() * 2 - 1);
          s.position.set(Math.sin(b) * Math.cos(a) * r * 0.75, Math.cos(b) * r * 0.6, Math.sin(b) * Math.sin(a) * r * 0.75);
          s.scale.setScalar(r * (0.9 + Math.random() * 0.6));
          g.add(s);
        }
        g.position.set(e.x, e.y, e.z);
        g.userData = { r, grow: 0 };
        g.scale.setScalar(0.05);
        break;
      }
      case 'molly': case 'fire': {
        const r = e.r ?? 4;
        const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 24), new THREE.MeshBasicMaterial({ color: 0xff5a1f, transparent: true, opacity: 0.35, depthWrite: false }));
        disc.rotation.x = -Math.PI / 2; disc.position.y = 0.04; g.add(disc);
        const flames: THREE.Mesh[] = [];
        const fm = [0xff7b00, 0xffb703, 0xff3d00].map(c => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
        const n = this.quality === 'low' ? 10 : 24;
        for (let i = 0; i < n; i++) {
          const f = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.6, 0.35), fm[i % 3]);
          const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r * 0.9;
          f.position.set(Math.cos(a) * d, 0.3, Math.sin(a) * d); f.userData.ph = Math.random() * 10;
          g.add(f); flames.push(f);
        }
        if (this.quality !== 'low') { const l = new THREE.PointLight(0xff6a00, 8, r * 3, 2); l.position.y = 1; g.add(l); }
        g.position.set(e.x, e.y, e.z);
        g.userData = { flames };
        break;
      }
      case 'slow': {
        const r = e.r ?? 4;
        const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 32), new THREE.MeshBasicMaterial({ color: 0x8e44ad, transparent: true, opacity: 0.3, depthWrite: false }));
        disc.rotation.x = -Math.PI / 2; disc.position.y = 0.05; g.add(disc);
        const edge = new THREE.Mesh(new THREE.RingGeometry(r * 0.95, r, 32), new THREE.MeshBasicMaterial({ color: 0xc39bd3, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
        edge.rotation.x = -Math.PI / 2; edge.position.y = 0.06; g.add(edge);
        g.position.set(e.x, e.y, e.z);
        break;
      }
      case 'trap': case 'alarm': {
        const col = e.k === 'trap' ? 0x48c9b0 : 0xf4d03f;
        g.add(box3(0.3, 0.15, 0.3, 0x2c3e50, 0, 0.08, 0));
        const eye = box3(0.12, 0.06, 0.12, col, 0, 0.18, 0, true); g.add(eye);
        if (e.k === 'trap') { const beam = new THREE.Mesh(new THREE.BoxGeometry((e.r ?? 2.2) * 2, 0.02, 0.02), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.6 })); beam.position.y = 0.25; g.add(beam); }
        else { const ring = new THREE.Mesh(new THREE.RingGeometry((e.r ?? 6) - 0.05, e.r ?? 6, 48), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.25, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; g.add(ring); }
        g.position.set(e.x, e.y, e.z);
        break;
      }
      case 'barrier': {
        const m = new THREE.Mesh(new THREE.BoxGeometry(e.sx, e.sy, e.sz), new THREE.MeshStandardMaterial({ color: 0x5dade2, emissive: 0x1f618d, emissiveIntensity: 0.6, transparent: true, opacity: 0.8, roughness: 0.3 }));
        m.position.y = e.sy / 2; m.castShadow = true; g.add(m);
        const frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(e.sx, e.sy, e.sz)), new THREE.LineBasicMaterial({ color: 0xd6eaf8 }));
        frame.position.y = e.sy / 2; g.add(frame);
        g.position.set(e.x, e.y, e.z);
        g.userData = { mesh: m, max: e.hp };
        break;
      }
      case 'dart': case 'blast': {
        const col = e.k === 'dart' ? 0x48c9b0 : 0x5dade2;
        g.add(box3(0.18, 0.18, 0.18, col, 0, 0, 0, true));
        g.position.set(e.x, e.y, e.z);
        break;
      }
      case 'lockdown': {
        const r = e.r ?? 14;
        const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x48c9b0, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false, wireframe: true }));
        g.add(dome); g.add(box3(0.5, 0.6, 0.5, 0x48c9b0, 0, 0.3, 0, true));
        g.position.set(e.x, e.y, e.z);
        break;
      }
      case 'weapon': {
        const m = buildWeapon(e.w);
        m.rotation.z = Math.PI / 2; m.position.y = 0.12;
        g.add(m);
        const glow = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.5, 24), new THREE.MeshBasicMaterial({ color: 0xf4f6f7, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
        glow.rotation.x = -Math.PI / 2; glow.position.y = 0.02; g.add(glow);
        g.position.set(e.x, e.y, e.z);
        g.rotation.y = e.yaw ?? 0;
        break;
      }
      case 'spike': {
        g.add(box3(0.45, 0.28, 0.32, 0x2c3e50, 0, 0.14, 0));
        g.add(box3(0.3, 0.1, 0.2, 0x95a5a6, 0, 0.32, 0));
        const led = box3(0.1, 0.06, 0.1, 0xff2d2d, 0, 0.4, 0, true); g.add(led);
        const l = new THREE.PointLight(0xff2020, 0, 4, 2); l.position.y = 0.6; g.add(l);
        g.userData = { led, light: l };
        g.position.set(e.x, e.y, e.z);
        break;
      }
      case 'corpse': {
        const c = buildCorpse(e);
        if (!c) return null;
        g.add(c);
        g.position.set(e.x, e.y, e.z);
        break;
      }
      default: return null;
    }
    this.scene.add(g);
    return g;
  }

  sync(list: any[], now: number, buildWeapon: (id: string) => THREE.Object3D, buildCorpse: (e: any) => THREE.Object3D | null, dt: number, camPos: THREE.Vector3) {
    const seen = new Set<number>();
    let insideSmoke = 0;
    for (const e of list) {
      const key = e.k === 'spike' ? -1 : e.id;
      seen.add(key);
      let v = this.map.get(key);
      if (v && v.k !== e.k) { this.scene.remove(v.obj); this.map.delete(key); v = undefined; }
      if (!v) {
        const obj = this.create(e, buildWeapon, buildCorpse);
        if (!obj) continue;
        v = { obj, k: e.k };
        this.map.set(key, v);
      }
      const o = v.obj;
      const started = e.s === undefined || now >= e.s - 0.05;
      o.visible = started;
      switch (e.k) {
        case 'smoke': case 'toxic': {
          const ud = o.userData;
          const remain = e.e !== undefined ? e.e - now : 99;
          const target = started ? (remain < 1 ? Math.max(0.01, remain) : 1) : 0.05;
          ud.grow += (target - ud.grow) * Math.min(1, dt * 4);
          o.scale.setScalar(Math.max(0.05, ud.grow));
          o.rotation.y += dt * 0.05;
          const d = camPos.distanceTo(o.position);
          if (started && d < ud.r * 0.85 * ud.grow) insideSmoke = Math.max(insideSmoke, 1 - d / (ud.r * 0.85));
          break;
        }
        case 'molly': case 'fire': {
          for (const f of o.userData.flames as THREE.Mesh[]) {
            const ph = f.userData.ph += dt * 8;
            f.scale.set(1, 0.6 + Math.abs(Math.sin(ph)) * 1.4, 1);
            f.position.y = 0.3 * f.scale.y;
          }
          break;
        }
        case 'barrier': {
          o.position.set(e.x, e.y, e.z);
          const m = o.userData.mesh as THREE.Mesh;
          (m.material as THREE.MeshStandardMaterial).opacity = 0.45 + 0.45 * Math.max(0, (e.hp ?? 1) / (o.userData.max || 1));
          break;
        }
        case 'spike': {
          o.position.set(e.x, e.y, e.z);
          const planted = e.w === 'planted';
          const blink = planted ? (Math.sin(now * 12) > 0 ? 1 : 0) : 0;
          ((o.userData.led as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setHex(planted ? (blink ? 0xff2d2d : 0x550000) : e.w === 'defused' ? 0x2ecc71 : 0xff8c00);
          (o.userData.light as THREE.PointLight).intensity = planted ? blink * 4 : 0;
          break;
        }
        case 'weapon': o.rotation.y += dt * 0.6; break;
        case 'dart': o.rotation.y += dt * 4; break;
      }
    }
    for (const [k, v] of this.map) if (!seen.has(k)) { this.scene.remove(v.obj); this.map.delete(k); }
    return insideSmoke;
  }

  clear() { for (const v of this.map.values()) this.scene.remove(v.obj); this.map.clear(); }
}

function box3(w: number, h: number, d: number, color: number, x: number, y: number, z: number, glow = false) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), glow ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
  m.position.set(x, y, z);
  return m;
}
