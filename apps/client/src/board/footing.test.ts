import { describe, expect, it } from 'vitest';
import type { Board } from '@kervan/shared';
import { PLINTH_LIFT, edgeFooting, footing, vertexFooting } from './footing';

// Three hexes (0,1,2) meeting at vertex 0; hex 3 is a sea tile (no land top) touching vertex 1.
const board = {
  hexes: [],
  vertices: [
    { id: 0, x: 0, y: 0, hexes: [0, 1, 2], edges: [], adjacent: [] },
    { id: 1, x: 1, y: 0, hexes: [1, 2, 3], edges: [], adjacent: [] },
    { id: 2, x: 2, y: 0, hexes: [3], edges: [], adjacent: [] },
  ],
  edges: [
    { id: 0, a: 0, b: 1 },
    { id: 1, a: 1, b: 2 },
  ],
} as unknown as Board;
const tops = [0.24, 0.4, 0.3, null];

describe('footing', () => {
  it('footing on a single tile has no plinth', () => expect(footing([0.3])).toEqual({ top: 0.3, bottom: 0.3, plinth: 0 }));
  it('footing spans from the lowest to the highest tile', () => {
    const f = footing([0.24, 0.4, 0.3]);
    expect(f.top).toBeCloseTo(0.4 + PLINTH_LIFT, 10);
    expect(f.bottom).toBe(0.24);
    expect(f.plinth).toBeCloseTo(0.16 + PLINTH_LIFT, 10);
  });
  it('empty input gives zeros', () => expect(footing([])).toEqual({ top: 0, bottom: 0, plinth: 0 }));
  it('vertex footing uses all adjacent land tiles', () => {
    const f = vertexFooting(board, tops, 0);
    expect(f.top).toBeCloseTo(0.4 + PLINTH_LIFT, 10);
    expect(f.bottom).toBe(0.24);
  });
  it('vertex footing skips tiles without a land top', () => {
    expect(vertexFooting(board, tops, 1)).toEqual({ top: expect.closeTo(0.4 + PLINTH_LIFT, 10), bottom: 0.3, plinth: expect.closeTo(0.1 + PLINTH_LIFT, 10) });
    expect(vertexFooting(board, tops, 2)).toEqual({ top: 0, bottom: 0, plinth: 0 });
  });
  it('edge footing uses the two tiles on either side of the edge', () => {
    // edge 0 = vertices 0,1 -> shared hexes 1 and 2 only (hex 0 is not beside it)
    const f = edgeFooting(board, tops, 0);
    expect(f.top).toBeCloseTo(0.4 + PLINTH_LIFT, 10);
    expect(f.bottom).toBe(0.3);
  });
  it('a plinth rises above the highest tile, so its top never lies in the same plane (no flicker)', () => {
    expect(PLINTH_LIFT).toBeGreaterThan(0.005);
    expect(footing([0.3, 0.3]).top).toBe(0.3);
  });
});
