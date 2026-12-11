import type { Board } from '@kervan/shared';

export interface Footing {
  top: number;
  bottom: number;
  plinth: number;
}

/** Highest / lowest tile surface under a piece and the gap between them. Empty input -> all zeros. */
export function footing(tops: number[]): Footing {
  if (tops.length === 0) return { top: 0, bottom: 0, plinth: 0 };
  const top = Math.max(...tops);
  const bottom = Math.min(...tops);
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
