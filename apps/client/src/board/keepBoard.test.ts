import { describe, expect, it } from 'vitest';
import { PLAYER_COLORS, createGame, getView } from '@kervan/shared';
import { keepBoard } from './types';

const view = (seed: number) =>
  structuredClone(getView(createGame({ mapSize: 'standard', seed, targetPoints: 10 }, [0, 1, 2].map((i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }))), 0));

describe('keepBoard', () => {
  it('reuses the previous board object when the content is the same', () => {
    const a = view(1);
    const b = view(1);
    expect(b.board).not.toBe(a.board);
    const kept = keepBoard(a, b);
    expect(kept.board).toBe(a.board);
    expect(kept.players).toBe(b.players);
  });
  it('takes the new board when it differs, or when there is no previous view', () => {
    const a = view(1);
    const b = view(2);
    expect(keepBoard(a, b)).toBe(b);
    expect(keepBoard(null, b)).toBe(b);
  });
});
