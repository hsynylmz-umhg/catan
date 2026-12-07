// mulberry32 PRNG. The state is a single uint32 that lives in GameState.rng (plain JSON number).

/** Mutable cursor over a PRNG state. Create with `{ s: state.rng }`, write `s` back when done. */
export interface Rng {
  s: number;
}

/** Normalise any numeric seed to a uint32 PRNG state. */
export function seedToState(seed: number): number {
  return Number.isFinite(seed) ? Math.floor(seed) >>> 0 : 0;
}

/** Next float in [0, 1). Advances the cursor. */
export function nextFloat(r: Rng): number {
  r.s = (r.s + 0x6d2b79f5) >>> 0;
  let t = r.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Next integer in [0, n). */
export function nextInt(r: Rng, n: number): number {
  return Math.floor(nextFloat(r) * n);
}

/** Fisher-Yates shuffle; returns a new array. */
export function shuffle<T>(r: Rng, items: readonly T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = nextInt(r, i + 1);
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

/** Next raw uint32. Advances the cursor. */
export function nextU32(r: Rng): number {
  r.s = (r.s + 0x6d2b79f5) >>> 0;
  let t = r.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/**
 * Exactly uniform die 1..6 by rejection sampling: 2^32 is not a multiple of 6, so plain
 * `floor(u * 6)` would favour some faces by ~1e-9. Values in the incomplete last block are redrawn.
 */
export function nextDie(r: Rng): number {
  const limit = 4294967296 - (4294967296 % 6); // largest multiple of 6 <= 2^32
  for (;;) {
    const u = nextU32(r);
    if (u < limit) return (u % 6) + 1;
  }
}
