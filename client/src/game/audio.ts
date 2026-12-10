// Fully synthesized (original) sound design with positional 3D audio via WebAudio.
import { settings, onSettings } from '../settings';
import { WEAPONS } from '../../../shared/weapons';

type V3 = { x: number; y: number; z: number };

class AudioEngine {
  ctx: AudioContext | null = null;
  master!: GainNode;
  sfx!: GainNode;
  music!: GainNode;
  noiseBuf!: AudioBuffer;
  ambient: { stop: () => void } | null = null;
  spikeTick: { stop: () => void } | null = null;
  listener = { x: 0, y: 0, z: 0 };

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = (window.AudioContext || (window as any).webkitAudioContext);
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.ratio.value = 4;
    this.master.connect(comp).connect(this.ctx.destination);
    this.sfx = this.ctx.createGain(); this.sfx.connect(this.master);
    this.music = this.ctx.createGain(); this.music.connect(this.master);
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolumes();
    onSettings(() => this.applyVolumes());
  }

  applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = settings.masterVolume;
    this.sfx.gain.value = settings.sfxVolume;
    this.music.gain.value = settings.musicVolume;
  }

  setListener(pos: V3, fwd: V3) {
    if (!this.ctx) return;
    this.listener = { ...pos };
    const l = this.ctx.listener;
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setTargetAtTime(pos.x, t, 0.01); l.positionY.setTargetAtTime(pos.y, t, 0.01); l.positionZ.setTargetAtTime(pos.z, t, 0.01);
      l.forwardX.setTargetAtTime(fwd.x, t, 0.01); l.forwardY.setTargetAtTime(fwd.y, t, 0.01); l.forwardZ.setTargetAtTime(fwd.z, t, 0.01);
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else {
      (l as any).setPosition(pos.x, pos.y, pos.z);
      (l as any).setOrientation(fwd.x, fwd.y, fwd.z, 0, 1, 0);
    }
  }

  /** Output node: positional panner if pos given. */
  private out(pos?: V3, refDist = 4, maxDist = 80): AudioNode {
    const ctx = this.ctx!;
    if (!pos) return this.sfx;
    const p = ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = refDist; p.maxDistance = maxDist; p.rolloffFactor = 1.3;
    if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else (p as any).setPosition(pos.x, pos.y, pos.z);
    p.connect(this.sfx);
    return p;
  }

  private dist(pos?: V3) { if (!pos) return 0; const l = this.listener; return Math.hypot(pos.x - l.x, pos.y - l.y, pos.z - l.z); }

  private noise(dest: AudioNode, t: number, dur: number, gain: number, filterType: BiquadFilterType, freq: number, q = 1, freqEnd?: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = filterType; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  private tone(dest: AudioNode, t: number, dur: number, gain: number, type: OscillatorType, f0: number, f1?: number, attack = 0.005) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // ------------------------------------------------------------ SFX library
  gun(wid: string, pos?: V3, self = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const w = WEAPONS[wid];
    if (!w) return;
    const d = this.dist(pos);
    if (d > 120) return;
    const o = self ? this.sfx : this.out(pos, 6, 150);
    const silenced = ['ghost', 'spectre', 'phantom'].includes(wid);
    const cat = w.category;
    const big = cat === 'Sniper' || wid === 'sheriff' || wid === 'odin' || wid === 'guardian';
    const shotgun = cat === 'Shotgun' || wid === 'shorty';
    if (cat === 'Melee') { this.noise(o, t, 0.12, 0.5, 'bandpass', 3000, 2, 900); return; }
    if (wid === 'voltdarts') { this.tone(o, t, 0.25, 0.5, 'sawtooth', 2400, 300); this.noise(o, t, 0.15, 0.4, 'highpass', 4000); return; }
    const vol = (silenced ? 0.45 : 0.9) * (self ? 0.8 : 1);
    // crack
    this.noise(o, t, silenced ? 0.06 : 0.09, vol, 'highpass', silenced ? 2500 : 1600, 0.7);
    // body
    this.noise(o, t, big ? 0.45 : shotgun ? 0.35 : silenced ? 0.12 : 0.22, vol * (big ? 1.1 : 0.8), 'lowpass', big ? 1800 : 2600, 0.8, big ? 120 : 300);
    // thump
    this.tone(o, t, big ? 0.3 : 0.12, vol * (silenced ? 0.4 : 0.8), 'sine', big ? 110 : 160, 40);
    // distant tail (echo) for far shots
    if (d > 25 && !self) this.noise(o, t + 0.06, 0.6, 0.2, 'lowpass', 700, 0.5, 200);
  }

  step(pos: V3, mat: string, self = false) {
    if (!this.ctx) return;
    if (this.dist(pos) > 40) return;
    const t = this.ctx.currentTime;
    const o = self ? this.sfx : this.out(pos, 3, 40);
    const v = self ? 0.16 : 0.55;
    switch (mat) {
      case 'metal': this.noise(o, t, 0.08, v, 'bandpass', 2600, 6); this.tone(o, t, 0.12, v * 0.3, 'triangle', 900, 700); break;
      case 'wood': this.noise(o, t, 0.07, v, 'bandpass', 700, 2); this.tone(o, t, 0.08, v * 0.4, 'sine', 180, 120); break;
      case 'tile': this.noise(o, t, 0.05, v, 'bandpass', 3500, 3); break;
      case 'grass': this.noise(o, t, 0.09, v * 0.7, 'highpass', 2000, 0.5); break;
      case 'sand': this.noise(o, t, 0.1, v * 0.8, 'bandpass', 1200, 0.8); break;
      default: this.noise(o, t, 0.06, v, 'bandpass', 1600, 1.5); this.tone(o, t, 0.05, v * 0.3, 'sine', 140, 90);
    }
  }

  play(name: string, pos?: V3, opts: any = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.out(pos, opts.ref ?? 4, opts.max ?? 80);
    switch (name) {
      case 'jump': this.noise(o, t, 0.1, 0.25, 'bandpass', 900, 1); break;
      case 'land': this.noise(o, t, 0.12, 0.45, 'lowpass', 500, 1); this.tone(o, t, 0.1, 0.3, 'sine', 90, 50); break;
      case 'reload': {
        const wid = opts.w as string;
        const r = WEAPONS[wid]?.reload ?? 2;
        this.noise(o, t + 0.1, 0.05, 0.4, 'bandpass', 2000, 4);
        this.noise(o, t + r * 0.45, 0.06, 0.45, 'bandpass', 1500, 5);
        this.tone(o, t + r * 0.45, 0.05, 0.2, 'square', 600, 300);
        this.noise(o, t + r * 0.85, 0.07, 0.5, 'bandpass', 2500, 4);
        break;
      }
      case 'equip': this.noise(o, t, 0.05, 0.3, 'bandpass', 2200, 5); this.noise(o, t + 0.12, 0.05, 0.25, 'bandpass', 3000, 6); break;
      case 'dry': this.noise(o, t, 0.03, 0.4, 'bandpass', 4000, 8); break;
      case 'teleport':
        this.tone(o, t, 0.6, 0.35, 'sine', 200, 1600); this.tone(o, t + 0.05, 0.5, 0.2, 'triangle', 400, 2400);
        this.noise(o, t, 0.5, 0.3, 'bandpass', 800, 1, 5000); break;
      case 'plantStart': for (let i = 0; i < 4; i++) this.tone(o, t + i * 0.25, 0.12, 0.3, 'square', 880 + i * 110); break;
      case 'defuseStart': this.tone(o, t, 1.2, 0.18, 'sawtooth', 300, 900); break;
      case 'defuseHalf': this.tone(o, t, 0.25, 0.3, 'sine', 1200); this.tone(o, t + 0.15, 0.25, 0.3, 'sine', 1500); break;
      case 'barrier': this.tone(o, t, 0.4, 0.5, 'square', 120, 60); this.noise(o, t, 0.3, 0.4, 'lowpass', 900); break;
      case 'barrierBreak': this.noise(o, t, 0.5, 0.7, 'lowpass', 2000, 1, 200); break;
      case 'dash': this.noise(o, t, 0.35, 0.5, 'bandpass', 600, 1, 3000); break;
      case 'updraft': this.noise(o, t, 0.5, 0.5, 'bandpass', 300, 1, 2500); this.tone(o, t, 0.4, 0.2, 'sine', 200, 800); break;
      case 'trap': this.tone(o, t, 0.5, 0.4, 'sawtooth', 1800, 400); this.tone(o, t, 0.3, 0.2, 'square', 2400, 2400); break;
      case 'pickup': this.tone(o, t, 0.1, 0.3, 'triangle', 700, 1000); break;
      case 'buy': this.tone(this.sfx, t, 0.08, 0.25, 'triangle', 900); this.tone(this.sfx, t + 0.06, 0.1, 0.2, 'triangle', 1350); break;
      case 'error': this.tone(this.sfx, t, 0.15, 0.25, 'square', 200, 150); break;
      case 'hit': this.tone(this.sfx, t, 0.06, 0.25, 'square', 1800, 1200); break;
      case 'headshot': this.tone(this.sfx, t, 0.25, 0.4, 'sine', 2600, 2200); this.tone(this.sfx, t, 0.2, 0.2, 'triangle', 3900); break;
      case 'kill': {
        const n = opts.n ?? 1;
        for (let i = 0; i < Math.min(5, n); i++) this.tone(this.sfx, t + i * 0.07, 0.25, 0.3, 'triangle', 600 + i * 180 + (n - 1) * 90);
        this.noise(this.sfx, t, 0.2, 0.2, 'highpass', 5000);
        break;
      }
      case 'death': this.tone(this.sfx, t, 0.8, 0.35, 'sawtooth', 300, 60); this.noise(this.sfx, t, 0.6, 0.3, 'lowpass', 600); break;
      case 'damage': this.noise(this.sfx, t, 0.12, 0.35, 'lowpass', 400); this.tone(this.sfx, t, 0.1, 0.25, 'sine', 120, 70); break;
      case 'flashPop':
        this.tone(o, t, 0.4, 0.25, 'sine', 3000, 6000); this.noise(o, t + 0.35, 0.3, 0.7, 'highpass', 2000); break;
      case 'smoke': this.noise(o, t, 1.6, 0.35, 'lowpass', 1200, 0.5, 300); break;
      case 'molly': this.noise(o, t, 0.2, 0.6, 'lowpass', 1500); this.noise(o, t + 0.05, 1.4, 0.3, 'bandpass', 900, 0.4, 3000); break;
      case 'fireLoop': this.noise(o, t, 0.5, 0.15, 'bandpass', 1200, 0.5); break;
      case 'boom': this.noise(o, t, 0.9, 1.0, 'lowpass', 3000, 0.7, 80); this.tone(o, t, 0.7, 0.8, 'sine', 90, 30); break;
      case 'pulse': this.tone(o, t, 0.6, 0.3, 'sine', 1400, 700); this.tone(o, t + 0.1, 0.5, 0.15, 'sine', 2100, 1050); break;
      case 'heal': this.tone(o, t, 0.6, 0.25, 'sine', 660, 990); this.tone(o, t + 0.12, 0.5, 0.2, 'sine', 880, 1320); break;
      case 'shield': this.tone(o, t, 0.5, 0.3, 'triangle', 500, 1000); break;
      case 'stim': this.tone(o, t, 0.4, 0.3, 'sawtooth', 300, 900); break;
      case 'ult': this.tone(o, t, 1.2, 0.35, 'sawtooth', 110, 440); this.tone(o, t + 0.2, 1.0, 0.3, 'triangle', 220, 880); this.noise(o, t, 1, 0.2, 'bandpass', 500, 1, 4000); break;
      case 'throw': this.noise(o, t, 0.15, 0.3, 'bandpass', 1200, 1, 400); break;
      case 'cast': this.tone(o, t, 0.15, 0.2, 'triangle', 500, 800); break;
      case 'detonate': this.noise(o, t, 2.5, 1.2, 'lowpass', 4000, 0.7, 40); this.tone(o, t, 2, 1.0, 'sine', 70, 20); break;
      case 'planted': this.tone(this.sfx, t, 0.15, 0.3, 'square', 660); this.tone(this.sfx, t + 0.2, 0.15, 0.3, 'square', 660); this.tone(this.sfx, t + 0.4, 0.5, 0.3, 'square', 880); break;
      case 'defused': this.tone(this.sfx, t, 0.6, 0.35, 'sine', 523); this.tone(this.sfx, t + 0.15, 0.6, 0.35, 'sine', 659); this.tone(this.sfx, t + 0.3, 0.8, 0.35, 'sine', 784); break;
      case 'roundStart': this.tone(this.sfx, t, 0.6, 0.35, 'sawtooth', 220, 440); this.tone(this.sfx, t + 0.1, 0.7, 0.3, 'square', 330, 660); break;
      case 'roundWin': [523, 659, 784, 1047].forEach((f, i) => this.tone(this.sfx, t + i * 0.12, 0.5, 0.3, 'triangle', f)); break;
      case 'roundLose': [392, 330, 262].forEach((f, i) => this.tone(this.sfx, t + i * 0.18, 0.6, 0.3, 'triangle', f)); break;
      case 'alert': this.tone(this.sfx, t, 0.2, 0.3, 'square', 1000); this.tone(this.sfx, t + 0.25, 0.2, 0.3, 'square', 1000); break;
      case 'spikeDrop': this.tone(this.sfx, t, 0.3, 0.25, 'triangle', 600, 300); break;
      case 'ui': this.tone(this.sfx, t, 0.05, 0.15, 'triangle', 1200); break;
      case 'uiHover': this.tone(this.sfx, t, 0.03, 0.06, 'sine', 1800); break;
      case 'chat': this.tone(this.sfx, t, 0.08, 0.15, 'sine', 1500); break;
      case 'inspect': this.noise(o, t, 0.2, 0.15, 'bandpass', 2500, 2); break;
      case 'knife': this.noise(o, t, 0.15, 0.4, 'bandpass', 4000, 3, 1500); break;
    }
  }

  /** Spike ticking: beep rate accelerates as detonation approaches. */
  startSpikeTick(getPos: () => V3 | null, getRemain: () => number) {
    this.stopSpikeTick();
    if (!this.ctx) return;
    let stopped = false;
    const loop = () => {
      if (stopped || !this.ctx) return;
      const pos = getPos();
      const r = getRemain();
      if (pos && r > 0) {
        const t = this.ctx.currentTime;
        const o = this.out(pos, 6, 120);
        this.tone(o, t, 0.08, 0.35, 'square', r < 10 ? 1400 : 1100);
      }
      const interval = r > 20 ? 1000 : r > 10 ? 500 : r > 5 ? 250 : 120;
      setTimeout(loop, interval);
    };
    loop();
    this.spikeTick = { stop: () => { stopped = true; } };
  }
  stopSpikeTick() { this.spikeTick?.stop(); this.spikeTick = null; }

  /** Ambient wind + distant birds/market murmur for Bind's desert town feel. */
  startAmbient() {
    if (!this.ctx || this.ambient) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 400;
    const g = ctx.createGain(); g.gain.value = 0.05;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.08;
    const lg = ctx.createGain(); lg.gain.value = 180;
    lfo.connect(lg).connect(f.frequency);
    src.connect(f).connect(g).connect(this.music);
    src.start(); lfo.start();
    let stopped = false;
    const birds = () => {
      if (stopped || !this.ctx) return;
      const t = ctx.currentTime;
      const base = 2500 + Math.random() * 1500;
      for (let i = 0; i < 2 + Math.floor(Math.random() * 3); i++) this.tone(this.music, t + i * 0.12, 0.08, 0.03, 'sine', base, base * 1.3);
      setTimeout(birds, 4000 + Math.random() * 9000);
    };
    setTimeout(birds, 3000);
    this.ambient = { stop: () => { stopped = true; try { src.stop(); lfo.stop(); } catch { /* */ } } };
  }
  stopAmbient() { this.ambient?.stop(); this.ambient = null; }

  speak(text: string) {
    if (!settings.announcer || !('speechSynthesis' in window)) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.05; u.pitch = 0.85; u.volume = Math.min(1, settings.masterVolume * 0.9);
      speechSynthesis.speak(u);
    } catch { /* ignore */ }
  }
}

export const audio = new AudioEngine();
