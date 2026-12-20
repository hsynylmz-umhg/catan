import type { ThemeId } from '@kervan/shared';
// Sound effects play /sfx/<kind>.mp3 when the file exists, else a tiny WebAudio blip. Music loops /music/<track>.mp3.
let ctx: AudioContext | null = null;
let muted = false;
let musicOn = true;

export function setMuted(m: boolean): void {
  muted = m;
  syncMusic();
}
export function setMusicOn(on: boolean): void {
  musicOn = on;
  syncMusic();
}

// ---------------------------------------------------------------- music
export type Track = 'lobby' | ThemeId;
const MUSIC_VOLUME = 0.22;
let track: Track | null = null;
let player: HTMLAudioElement | null = null;

/** Which loop plays (null = silence). Browsers block audio until the first tap, so a blocked start retries then. */
export function setMusic(next: Track | null): void {
  if (next === track) return;
  track = next;
  player?.pause();
  player = null;
  if (next) {
    player = new Audio(`/music/${next}.mp3`);
    player.loop = true;
    player.volume = MUSIC_VOLUME;
    player.preload = 'auto';
  }
  syncMusic();
}

function syncMusic(): void {
  if (!player) return;
  if (muted || !musicOn) return player.pause();
  const p = player;
  p.play().catch(() => {
    const retry = () => p === player && !muted && musicOn && void p.play().catch(() => {});
    window.addEventListener('pointerdown', retry, { once: true });
    window.addEventListener('keydown', retry, { once: true });
  });
}

// ---------------------------------------------------------------- effects
const SFX_VOLUME = 0.7;
// null = no file (or not decodable): use the blip
const samples = new Map<Blip, AudioBuffer | null>();

function sample(kind: Blip): AudioBuffer | null {
  if (!samples.has(kind)) {
    samples.set(kind, null);
    const c = ctx!;
    fetch(`/sfx/${kind}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('missing'))))
      .then((b) => c.decodeAudioData(b))
      .then((buf) => samples.set(kind, buf))
      .catch(() => {});
  }
  return samples.get(kind) ?? null;
}

function playSample(buf: AudioBuffer): void {
  const src = ctx!.createBufferSource();
  const g = ctx!.createGain();
  g.gain.value = SFX_VOLUME;
  src.buffer = buf;
  src.connect(g).connect(ctx!.destination);
  src.start();
}

function tone(freq: number, at: number, dur: number, type: OscillatorType = 'triangle', gain = 0.06): void {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t0 = ctx.currentTime + at;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

export type Blip = 'dice' | 'build' | 'road' | 'card' | 'bandit' | 'turn' | 'error' | 'chat' | 'trade' | 'win';
const KINDS: Blip[] = ['dice', 'build', 'road', 'card', 'bandit', 'turn', 'error', 'chat', 'trade', 'win'];

function ensureCtx(): AudioContext {
  ctx ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Start decoding every effect so the first play is not a fallback blip. */
function preload(): void {
  for (const k of KINDS) sample(k);
}
// the first tap may create an AudioContext: decode the effects then, before the first one is needed
if (typeof window !== 'undefined')
  window.addEventListener(
    'pointerdown',
    () => {
      try {
        ensureCtx();
        preload();
      } catch {
        /* audio unavailable */
      }
    },
    { once: true },
  );

export function blip(kind: Blip): void {
  if (muted) return;
  try {
    ensureCtx();
    if (samples.size === 0) preload();
    const buf = sample(kind);
    if (buf) return playSample(buf);
    switch (kind) {
      case 'dice':
        for (let i = 0; i < 5; i++) tone(220 + Math.random() * 260, i * 0.05, 0.05, 'square', 0.03);
        break;
      case 'road':
        tone(247, 0, 0.08, 'square', 0.035);
        break;
      case 'card':
        tone(660, 0, 0.06, 'sine', 0.04);
        tone(990, 0.05, 0.08, 'sine', 0.03);
        break;
      case 'bandit':
        tone(165, 0, 0.16, 'sawtooth', 0.035);
        tone(123, 0.12, 0.22, 'sawtooth', 0.03);
        break;
      case 'build':
        tone(196, 0, 0.09, 'square', 0.04);
        tone(294, 0.07, 0.12);
        break;
      case 'turn':
        tone(523, 0, 0.12);
        tone(784, 0.11, 0.2);
        break;
      case 'error':
        tone(150, 0, 0.18, 'sawtooth', 0.04);
        break;
      case 'chat':
        tone(880, 0, 0.07, 'sine', 0.04);
        break;
      case 'trade':
        tone(440, 0, 0.08);
        tone(554, 0.08, 0.1);
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.13, 0.25));
        break;
    }
  } catch {
    /* audio unavailable */
  }
}
