import type { Board } from '@kervan/shared';

export interface Footing {
  top: number;
  bottom: number;
  plinth: number;
}

/** How far a plinth rises above the highest tile: a plinth top level with a tile top flickers (z-fighting). */
export const PLINTH_LIFT = 0.012;

/**
 * Where a piece stands over the tiles under it and the plinth that fills the gap. On tiles of one height the piece
 * sits on them; otherwise it stands on a plinth from the lowest tile to a little above the highest. Empty -> zeros.
 */
export function footing(tops: number[]): Footing {
  if (tops.length === 0) return { top: 0, bottom: 0, plinth: 0 };
  const bottom = Math.min(...tops);
  const high = Math.max(...tops);
  const top = high > bottom ? high + PLINTH_LIFT : high;
  return { top, bottom, plinth: top - bottom };
}

/** `tops[hexId]` is the tile's surface height, or null/undefined/NaN for tiles that are not land. */
export type TileTops = ReadonlyArray<number | null | undefined>;

const land = (tops: TileTops, hexes: number[]): number[] =>
  hexes.map((h) => tops[h]).filter((t): t is number => typeof t === 'number' && Number.isFinite(t));

export function vertexFooting(board: Board, tops: TileTops, v: number): Footing {
  return footing(land(tops, board.vertices[v].hexes));
}

/** Land tiles on either side of the edge (hexes shared by both ends; falls back to one end's hexes on the rim). */
export function edgeFooting(board: Board, tops: TileTops, e: number): Footing {
  const edge = board.edges[e];
  const a = board.vertices[edge.a].hexes;
  const common = a.filter((h) => board.vertices[edge.b].hexes.includes(h));
  return footing(land(tops, common.length ? common : a));
}
