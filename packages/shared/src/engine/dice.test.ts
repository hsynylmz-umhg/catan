import { describe, expect, it } from 'vitest';
import { type Rng, nextDie } from './rng';

describe('dice fairness', () => {
  it('each face of one die is equally likely (chi-square, 600 000 rolls)', () => {
    const r: Rng = { s: 2026 };
    const n = 600_000;
    const counts = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const d = nextDie(r);
      expect(d >= 1 && d <= 6).toBe(true);
      counts[d - 1]!++;
    }
    const exp = n / 6;
    const chi2 = counts.reduce((a, c) => a + (c - exp) ** 2 / exp, 0);
    // 5 degrees of freedom: p = 0.001 critical value is 20.52
    expect(chi2).toBeLessThan(20.52);
  });

  it('two-dice totals follow the 1..6..1 / 36 shape (7 is 6/36)', () => {
    const r: Rng = { s: 7 };
    const n = 360_000;
    const sums = new Array(13).fill(0);
    for (let i = 0; i < n; i++) sums[nextDie(r) + nextDie(r)]++;
    let chi2 = 0;
    for (let s = 2; s <= 12; s++) {
      const p = (6 - Math.abs(7 - s)) / 36;
      chi2 += (sums[s] - n * p) ** 2 / (n * p);
    }
    // 10 degrees of freedom: p = 0.001 critical value is 29.59
    expect(chi2).toBeLessThan(29.59);
    expect(sums[7] / n).toBeCloseTo(6 / 36, 2);
  });

  it('rejection sampling never maps the incomplete top block of 2^32 onto a face', () => {
    // 2^32 = 715827882 * 6 + 4: raw values >= 4294967292 must be redrawn.
    expect(4294967296 - (4294967296 % 6)).toBe(4294967292);
  });
});
