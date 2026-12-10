// Persistent user settings (localStorage).
export type Quality = 'low' | 'medium' | 'high';

export interface Keybinds {
  forward: string; back: string; left: string; right: string; jump: string; walk: string; crouch: string;
  reload: string; buy: string; scoreboard: string; drop: string; use: string; inspect: string;
  primary: string; secondary: string; melee: string;
  abilityC: string; abilityQ: string; abilityE: string; abilityX: string;
  chat: string; teamChat: string; ping: string;
}

export interface Settings {
  name: string;
  sensitivity: number;
  adsSensitivity: number;
  invertY: boolean;
  fov: number;
  quality: Quality;
  renderScale: number;
  showFps: boolean;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  announcer: boolean;
  touchControls: 'auto' | 'on' | 'off';
  touchSensitivity: number;
  aimAssist: boolean;
  viewBob: boolean;
  crosshair: { color: string; thickness: number; length: number; gap: number; dot: boolean; outline: boolean; opacity: number };
  keys: Keybinds;
}

export const DEFAULT_KEYS: Keybinds = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', walk: 'ShiftLeft', crouch: 'ControlLeft',
  reload: 'KeyR', buy: 'KeyB', scoreboard: 'Tab', drop: 'KeyG', use: 'KeyE', inspect: 'KeyY',
  primary: 'Digit1', secondary: 'Digit2', melee: 'Digit3',
  abilityC: 'Digit4', abilityQ: 'Digit5', abilityE: 'Digit6', abilityX: 'Digit7',
  chat: 'Enter', teamChat: 'KeyT', ping: 'KeyZ',
};

export const KEY_LABELS: Record<keyof Keybinds, string> = {
  forward: 'Move Forward', back: 'Move Back', left: 'Strafe Left', right: 'Strafe Right', jump: 'Jump', walk: 'Walk', crouch: 'Crouch',
  reload: 'Reload', buy: 'Buy Menu', scoreboard: 'Scoreboard', drop: 'Drop Weapon', use: 'Interact / Plant / Defuse', inspect: 'Inspect Weapon',
  primary: 'Primary Weapon', secondary: 'Sidearm', melee: 'Knife',
  abilityC: 'Ability 1 (C)', abilityQ: 'Ability 2 (Q)', abilityE: 'Signature (E)', abilityX: 'Ultimate (X)',
  chat: 'All Chat', teamChat: 'Team Chat', ping: 'Ping / Mark',
};

const DEFAULTS: Settings = {
  name: '',
  sensitivity: 1.0,
  adsSensitivity: 1.0,
  invertY: false,
  fov: 95,
  quality: 'medium',
  renderScale: 1,
  showFps: false,
  masterVolume: 0.8,
  sfxVolume: 0.9,
  musicVolume: 0.35,
  announcer: true,
  touchControls: 'auto',
  touchSensitivity: 1.0,
  aimAssist: true,
  viewBob: true,
  crosshair: { color: '#3dff9e', thickness: 2, length: 6, gap: 4, dot: false, outline: true, opacity: 1 },
  keys: { ...DEFAULT_KEYS },
};

const KEY = 'blockstrike.settings.v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      return { ...DEFAULTS, ...s, crosshair: { ...DEFAULTS.crosshair, ...(s.crosshair || {}) }, keys: { ...DEFAULT_KEYS, ...(s.keys || {}) } };
    }
  } catch { /* ignore */ }
  const d = structuredClone(DEFAULTS);
  // first run on a phone/tablet: lighter graphics
  if (typeof window !== 'undefined' && navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches) { d.quality = 'low'; d.renderScale = 0.8; d.fov = 90; }
  return d;
}

export const settings: Settings = loadSettings();
const listeners: (() => void)[] = [];
export function onSettings(fn: () => void) { listeners.push(fn); }
export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  for (const l of listeners) l();
}
export function resetSettings() {
  const name = settings.name;
  Object.assign(settings, structuredClone(DEFAULTS), { name });
  saveSettings();
}

export function keyLabel(code: string) {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map: Record<string, string> = { Space: 'SPACE', ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL', AltLeft: 'L-ALT', Tab: 'TAB', Enter: 'ENTER', Mouse3: 'MOUSE 4', Mouse4: 'MOUSE 5', CapsLock: 'CAPS' };
  return map[code] ?? code.toUpperCase();
}
