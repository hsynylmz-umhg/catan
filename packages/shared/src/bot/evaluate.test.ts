import { describe, expect, it } from 'vitest';
import { bag, blankMain, edit } from '../engine/testkit';
import { getView } from '../engine/view';
import type { GameState } from '../types';
import { spotValue, turnsToWin, yieldAt, sum } from './evaluate';
import { V0 } from './weights.v0';

const est = (s: GameState, hand = bag({})) => turnsToWin(getView(s, 0), 0, hand, V0);
/** The corner that produces most, and one that produces less. */
function corners(s: GameState): [number, number] {
  const v = getView(s, 0);
  const by = v.board.vertices.map((x) => ({ id: x.id, y: sum(yieldAt(v, x.id, 1)) })).sort((a, b) => b.y - a.y);
  return [by[0]!.id, by.find((x) => x.y > 0 && x.y < by[0]!.y / 2)!.id];
}

describe('race estimate', () => {
  const s = blankMain(3);
  const [good, poor] = corners(s);
  const at = (v: number, kind: 'outpost' | 'keep' = 'outpost') => edit(s, (x) => void (x.buildings = { [v]: { owner: 0, kind } }));

  it('is shorter with better corners, a keep, and useful cards in hand', () => {
    expect(est(at(good))).toBeLessThan(est(at(poor)));
    expect(est(at(good, 'keep'))).toBeLessThan(est(at(good)));
    expect(est(at(good), bag({ grain: 2, ore: 3 }))).toBeLessThan(est(at(good)));
  });

  it('is zero at the target', () => {
    const won = edit(at(good), (x) => void (x.config.targetPoints = 1));
    expect(est(won)).toBe(0);
  });

  it('values a corner above a poorer one, and a new resource above more of the same', () => {
    const v = getView(s, 0);
    expect(spotValue(v, good, [0, 0, 0, 0, 0], V0)).toBeGreaterThan(spotValue(v, poor, [0, 0, 0, 0, 0], V0));
    expect(spotValue(v, good, [0, 0, 0, 0, 0], V0)).toBeGreaterThan(spotValue(v, good, yieldAt(v, good, 1), V0));
  });
});
