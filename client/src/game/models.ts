// Original blocky character and weapon models, built from boxes.
import * as THREE from 'three';
import { AGENT_MAP, type AgentDef } from '../../../shared/agents';
import { WEAPONS } from '../../../shared/weapons';

const matCache = new Map<string, THREE.Material>();
function mat(color: number, opts: { emissive?: number; rough?: number; metal?: number; map?: THREE.Texture } = {}) {
  const key = `${color}:${opts.emissive ?? 0}:${opts.rough ?? 0.8}:${opts.metal ?? 0}:${opts.map?.uuid ?? ''}`;
  let m = matCache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: opts.rough ?? 0.8, metalness: opts.metal ?? 0, emissive: opts.emissive ?? 0, emissiveIntensity: opts.emissive ? 1.5 : 0 });
    if (opts.map) m.map = opts.map;
    matCache.set(key, m);
  }
  return m;
}

function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

function hexStr(c: number) { return '#' + c.toString(16).padStart(6, '0'); }

/** Face texture: eyes / brows / mouth drawn per agent look. */
function faceTexture(a: AgentDef) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = hexStr(a.colors.skin); g.fillRect(0, 0, 64, 64);
  // hair fringe
  g.fillStyle = hexStr(a.colors.hair); g.fillRect(0, 0, 64, 12);
  if (a.look === 'hood' || a.look === 'bandana') g.fillRect(0, 0, 64, 8);
  // eyes
  g.fillStyle = '#ffffff'; g.fillRect(14, 26, 12, 10); g.fillRect(38, 26, 12, 10);
  g.fillStyle = '#1b1b1b'; g.fillRect(18, 28, 6, 7); g.fillRect(42, 28, 6, 7);
  // brows
  g.fillStyle = hexStr(a.colors.hair);
  const angry = a.role === 'Duelist';
  g.fillRect(12, angry ? 22 : 20, 16, 3); g.fillRect(36, angry ? 22 : 20, 16, 3);
  // mouth
  g.fillStyle = '#5a2d1a';
  if (a.role === 'Sentinel') g.fillRect(24, 46, 16, 3);
  else if (a.role === 'Duelist') { g.fillRect(22, 45, 20, 3); g.fillRect(38, 42, 4, 3); }
  else { g.fillRect(24, 46, 16, 3); g.fillRect(22, 44, 3, 3); g.fillRect(39, 44, 3, 3); }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const faceCache = new Map<string, THREE.Material[]>();
function headMaterials(a: AgentDef) {
  let m = faceCache.get(a.id);
  if (!m) {
    const skin = mat(a.colors.skin, { rough: 0.7 });
    const face = new THREE.MeshStandardMaterial({ map: faceTexture(a), roughness: 0.7 });
    const hair = mat(a.colors.hair);
    // BoxGeometry face order: +x, -x, +y, -y, +z, -z  → our front is -Z
    m = [skin, skin, hair, skin, hair, face];
    faceCache.set(a.id, m);
  }
  return m;
}

export interface CharacterRig {
  root: THREE.Group;
  body: THREE.Group;      // rotates with crouch lean
  head: THREE.Group;
  torso: THREE.Mesh;
  armL: THREE.Group; armR: THREE.Group;
  legL: THREE.Group; legR: THREE.Group;
  weaponHolder: THREE.Group;
  weaponId: string;
  weapon: THREE.Object3D | null;
  meshes: THREE.Mesh[];
  agent: string;
}

/** Build an original blocky agent. Feet at y=0, facing -Z. */
export function buildCharacter(agentId: string): CharacterRig {
  const a = AGENT_MAP[agentId] ?? AGENT_MAP.blitz;
  const C = a.colors;
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const primary = mat(C.primary), secondary = mat(C.secondary), skin = mat(C.skin, { rough: 0.7 }), accent = mat(C.accent, { rough: 0.5 });
  const meshes: THREE.Mesh[] = [];
  const add = (parent: THREE.Object3D, m: THREE.Mesh) => { parent.add(m); meshes.push(m); return m; };

  // legs (pivot at hip)
  const mkLeg = (x: number) => {
    const g = new THREE.Group(); g.position.set(x, 0.78, 0);
    add(g, box(0.26, 0.62, 0.28, secondary, 0, -0.31, 0));
    add(g, box(0.28, 0.16, 0.34, accent, 0, -0.7, -0.03)); // shoe
    body.add(g); return g;
  };
  const legL = mkLeg(-0.14), legR = mkLeg(0.14);
  // torso
  const torso = add(body, box(0.58, 0.62, 0.34, primary, 0, 1.09, 0));
  add(body, box(0.6, 0.08, 0.36, accent, 0, 0.82, 0)); // belt
  // role-specific torso detail
  if (a.role === 'Sentinel') add(body, box(0.5, 0.3, 0.06, accent, 0, 1.15, -0.2));
  if (a.role === 'Controller') add(body, box(0.62, 0.12, 0.4, secondary, 0, 1.38, 0));
  if (a.role === 'Initiator') { add(body, box(0.14, 0.4, 0.12, accent, 0.18, 1.1, 0.22)); add(body, box(0.14, 0.4, 0.12, accent, -0.18, 1.1, 0.22)); }
  if (a.role === 'Duelist') add(body, box(0.06, 0.55, 0.36, accent, 0.18, 1.1, 0));
  // head
  const head = new THREE.Group(); head.position.set(0, 1.42, 0); body.add(head);
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), headMaterials(a));
  headMesh.position.y = 0.2; headMesh.castShadow = true; head.add(headMesh); meshes.push(headMesh);
  switch (a.look) {
    case 'visor': add(head, box(0.46, 0.09, 0.06, mat(C.accent, { emissive: C.accent }), 0, 0.22, -0.22)); break;
    case 'hood': add(head, box(0.5, 0.48, 0.5, primary, 0, 0.24, 0.04)).scale.set(1, 1, 0.9); headMesh.position.z = -0.04; break;
    case 'helmet': add(head, box(0.5, 0.22, 0.5, primary, 0, 0.36, 0)); add(head, box(0.5, 0.06, 0.08, mat(C.accent, { emissive: C.accent }), 0, 0.24, -0.25)); break;
    case 'cap': add(head, box(0.46, 0.12, 0.46, primary, 0, 0.44, 0)); add(head, box(0.4, 0.04, 0.22, primary, 0, 0.39, -0.3)); break;
    case 'mask': add(head, box(0.44, 0.18, 0.06, secondary, 0, 0.1, -0.22)); add(head, box(0.1, 0.1, 0.08, accent, 0.12, 0.1, -0.25)); break;
    case 'goggles': add(head, box(0.46, 0.1, 0.08, mat(0x1b2631, { rough: 0.2, metal: 0.5 }), 0, 0.3, -0.22)); add(head, box(0.12, 0.08, 0.04, mat(C.primary, { emissive: C.primary }), -0.1, 0.3, -0.27)); add(head, box(0.12, 0.08, 0.04, mat(C.primary, { emissive: C.primary }), 0.1, 0.3, -0.27)); break;
    case 'crown': for (let i = -2; i <= 2; i++) add(head, box(0.07, 0.14, 0.07, mat(C.accent, { emissive: C.accent }), i * 0.1, 0.48, -0.15)); add(head, box(0.46, 0.06, 0.46, accent, 0, 0.42, 0)); break;
    case 'bandana': add(head, box(0.46, 0.08, 0.46, mat(C.accent), 0, 0.36, 0)); add(head, box(0.06, 0.2, 0.04, mat(C.accent), 0.12, 0.28, 0.25)); break;
  }
  // arms (pivot at shoulder)
  const mkArm = (x: number) => {
    const g = new THREE.Group(); g.position.set(x, 1.36, 0);
    add(g, box(0.2, 0.36, 0.22, primary, 0, -0.16, 0));
    add(g, box(0.18, 0.3, 0.2, skin, 0, -0.48, 0));
    body.add(g); return g;
  };
  const armL = mkArm(-0.4), armR = mkArm(0.4);
  const weaponHolder = new THREE.Group();
  weaponHolder.position.set(0, -0.58, -0.05);
  armR.add(weaponHolder);
  return { root, body, head, torso, armL, armR, legL, legR, weaponHolder, weaponId: '', weapon: null, meshes, agent: a.id };
}

/** Original blocky weapon models built from simple parts. Forward = -Z. Scale ~ metres. */
export function buildWeapon(id: string): THREE.Group {
  const w = WEAPONS[id];
  const g = new THREE.Group();
  if (!w) return g;
  const dark = mat(0x22262b, { rough: 0.5, metal: 0.4 });
  const mid = mat(0x3d434a, { rough: 0.5, metal: 0.3 });
  const acc = mat(w.color, { rough: 0.45, metal: 0.2 });
  const wood = mat(0x7a4b28, { rough: 0.8 });
  const glow = (c: number) => mat(c, { emissive: c });
  const P = (wd: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => { const b = box(wd, h, d, m, x, y, z); b.castShadow = false; g.add(b); return b; };
  switch (w.category) {
    case 'Melee':
      if (id === 'voltdarts') {
        P(0.08, 0.08, 0.2, dark, 0, 0, 0); P(0.03, 0.03, 0.35, glow(0x5dade2), 0, 0.02, -0.25);
      } else {
        P(0.05, 0.1, 0.14, dark, 0, -0.02, 0.05); P(0.09, 0.03, 0.03, mid, 0, 0.0, -0.03);
        P(0.02, 0.06, 0.3, mat(0xc7d0d6, { rough: 0.2, metal: 0.9 }), 0, 0.01, -0.2); P(0.021, 0.02, 0.1, acc, 0, 0.04, -0.12);
      }
      break;
    case 'Sidearm': {
      const long = id === 'sheriff' ? 0.26 : id === 'ghost' ? 0.3 : 0.2;
      P(0.06, 0.08, long, acc, 0, 0.04, -long / 2 + 0.05);
      P(0.055, 0.14, 0.07, dark, 0, -0.06, 0.04).rotation.x = -0.25;
      if (id === 'ghost') P(0.045, 0.045, 0.14, dark, 0, 0.05, -long - 0.02);
      if (id === 'sheriff') { P(0.08, 0.07, 0.07, mid, 0, 0.03, -0.06); }
      if (id === 'shorty') { P(0.05, 0.05, 0.24, dark, -0.02, 0.05, -0.1); P(0.05, 0.05, 0.24, dark, 0.02, 0.05, -0.1); }
      if (id === 'frenzy') P(0.04, 0.12, 0.05, dark, 0, -0.1, -0.02);
      break;
    }
    default: {
      // long guns
      const L = w.category === 'Sniper' ? 1.05 : w.category === 'Heavy' ? 0.95 : w.category === 'Shotgun' ? 0.85 : w.category === 'SMG' ? 0.55 : 0.8;
      const bodyH = w.category === 'Heavy' ? 0.14 : 0.1;
      P(0.08, bodyH, L * 0.5, acc, 0, 0.02, -L * 0.1);                 // receiver
      P(0.045, 0.045, L * 0.5, dark, 0, 0.04, -L * 0.55);              // barrel
      P(0.07, 0.09, L * 0.28, w.category === 'Shotgun' || id === 'marshal' ? wood : dark, 0, -0.01, L * 0.25); // stock
      P(0.05, 0.12, 0.06, dark, 0, -0.08, L * 0.06).rotation.x = -0.3; // grip
      if (w.category !== 'Shotgun' && w.category !== 'Sniper') P(0.05, 0.16, 0.08, mid, 0, -0.1, -L * 0.12).rotation.x = 0.15; // mag
      if (w.category === 'Sniper') {
        P(0.06, 0.06, 0.3, dark, 0, 0.12, -L * 0.12); P(0.075, 0.075, 0.03, glow(0x5dade2), 0, 0.12, -L * 0.12 - 0.16);
        if (id === 'outlaw') P(0.045, 0.045, L * 0.5, dark, 0, -0.01, -L * 0.55);
      }
      if (w.category === 'Heavy') { P(0.16, 0.16, 0.16, mid, 0, -0.1, -L * 0.1); P(0.03, 0.03, 0.4, dark, 0, -0.02, -L * 0.6); }
      if (w.category === 'Shotgun') P(0.07, 0.06, 0.2, wood, 0, -0.02, -L * 0.45);
      if (id === 'phantom' || id === 'spectre') P(0.06, 0.06, 0.18, dark, 0, 0.04, -L * 0.85);
      if (id === 'vandal' || id === 'guardian' || id === 'bulldog') P(0.03, 0.05, 0.08, acc, 0, 0.1, -L * 0.5);
      if (w.category === 'Rifle') P(0.03, 0.04, 0.12, mid, 0, 0.09, -L * 0.05); // sight
      // accent stripe
      P(0.082, 0.02, L * 0.3, glow(w.color === 0x888888 ? 0x5dade2 : w.color), 0, 0.075, -L * 0.1);
    }
  }
  return g;
}

export function setCharacterWeapon(rig: CharacterRig, wid: string) {
  if (rig.weaponId === wid) return;
  rig.weaponId = wid;
  if (rig.weapon) rig.weaponHolder.remove(rig.weapon);
  const m = buildWeapon(wid);
  m.scale.setScalar(1.1);
  m.rotation.x = Math.PI / 2; // hold pointing forward when arm is raised
  m.position.set(0, 0.05, -0.05);
  rig.weaponHolder.add(m);
  rig.weapon = m;
}

/** Procedural animation: walking, crouch, aim pitch, death, planting. */
export function animateCharacter(rig: CharacterRig, s: { speed: number; t: number; crouch: number; pitch: number; airborne: boolean; reloading: boolean; firing: number; planting: boolean; melee: boolean }) {
  const swing = Math.min(1, s.speed / 6.5);
  const ph = s.t * (5 + s.speed * 1.2);
  const legA = Math.sin(ph) * 0.7 * swing;
  rig.legL.rotation.x = s.airborne ? -0.5 : legA;
  rig.legR.rotation.x = s.airborne ? 0.3 : -legA;
  // crouch: bend knees by lowering body
  const c = s.crouch;
  rig.body.position.y = -0.5 * c;
  rig.legL.rotation.x += c * -0.9; rig.legR.rotation.x += c * -0.9;
  rig.legL.position.z = c * 0.15; rig.legR.position.z = c * 0.15;
  // arms hold weapon forward and follow pitch
  const aim = Math.PI / 2 - 0.15 + s.pitch;
  const kick = s.firing * 0.15;
  if (s.planting) {
    rig.armR.rotation.x = 0.9; rig.armL.rotation.x = 0.9;
    rig.body.position.y = -0.4;
  } else if (s.melee) {
    rig.armR.rotation.x = aim * 0.6 + kick * 6; rig.armL.rotation.x = Math.sin(ph) * 0.5 * swing;
  } else {
    rig.armR.rotation.x = aim + kick; rig.armR.rotation.z = 0;
    rig.armL.rotation.x = aim - 0.1 + kick; rig.armL.rotation.y = 0.5; rig.armL.rotation.z = -0.25;
    if (s.reloading) { rig.armL.rotation.x = aim - 0.6 + Math.sin(s.t * 10) * 0.2; }
  }
  rig.head.rotation.x = -s.pitch * 0.6;
  rig.torso.rotation.x = 0;
}

/** Make a portrait (data URL) of an agent's head and shoulders. */
let portraitRenderer: THREE.WebGLRenderer | null = null;
const portraitCache = new Map<string, string>();
export function agentPortrait(agentId: string, size = 128): string {
  const key = agentId + ':' + size;
  if (portraitCache.has(key)) return portraitCache.get(key)!;
  try {
    if (!portraitRenderer) {
      portraitRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      portraitRenderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    portraitRenderer.setSize(size, size, false);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
    const dl = new THREE.DirectionalLight(0xffffff, 2); dl.position.set(-1, 2, -3); scene.add(dl);
    const rig = buildCharacter(agentId);
    rig.armL.rotation.x = 0.2; rig.armR.rotation.x = 0.2;
    rig.root.rotation.y = Math.PI + 0.35;
    scene.add(rig.root);
    const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 10);
    cam.position.set(0.55, 1.6, 1.55); cam.lookAt(0, 1.45, 0);
    portraitRenderer.render(scene, cam);
    const url = portraitRenderer.domElement.toDataURL('image/png');
    portraitCache.set(key, url);
    return url;
  } catch {
    return '';
  }
}


/** Inverted-hull outline (enemy highlight). Adds a slightly larger back-face shell to every body part. */
const outlineMats = new Map<number, THREE.MeshBasicMaterial>();
export function setOutline(rig: CharacterRig, color: number | null) {
  const prev = (rig as any)._outlines as THREE.Mesh[] | undefined;
  if (prev) for (const o of prev) o.parent?.remove(o);
  (rig as any)._outlines = [];
  if (color === null) return;
  let m = outlineMats.get(color);
  if (!m) { m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide }); outlineMats.set(color, m); }
  const list: THREE.Mesh[] = [];
  for (const mesh of rig.meshes) {
    const o = new THREE.Mesh(mesh.geometry, m);
    o.position.copy(mesh.position); o.rotation.copy(mesh.rotation);
    const g = mesh.geometry as THREE.BoxGeometry;
    const p = g.parameters ?? { width: 0.4, height: 0.4, depth: 0.4 };
    // constant ~3 cm shell regardless of part size
    o.scale.set(mesh.scale.x * (1 + 0.06 / p.width), mesh.scale.y * (1 + 0.06 / p.height), mesh.scale.z * (1 + 0.06 / p.depth));
    o.castShadow = false;
    mesh.parent!.add(o);
    list.push(o);
  }
  (rig as any)._outlines = list;
}
