import type { PlayerView } from '@kervan/shared';
import type { ThemeDef } from '../themes';
import type { LastBuilt } from '../store';

export type PickKind = 'vertex' | 'edge' | 'hex';

export interface Highlights {
  vertices: number[];
  edges: number[];
  hexes: number[];
  /** Move-ship mode: the lifted ship's edge (also listed in `edges`; drawn as a bolder white ring, tap = put back). */
  selected?: number | null;
  /** Wardens: the knight picked to act (also listed in `vertices` to allow putting it back). */
  selectedVertex?: number | null;
  /** Wardens Inventor: the first tile chosen. */
  selectedHex?: number | null;
}

export const NO_HIGHLIGHTS: Highlights = { vertices: [], edges: [], hexes: [] };

export interface BoardProps {
  view: PlayerView;
  theme: ThemeDef;
  highlights: Highlights;
  onPick: (kind: PickKind, id: number) => void;
  lastBuilt: LastBuilt | null;
}

/** Number of pips under a production number (how likely it is). */
export const pips = (n: number) => 6 - Math.abs(7 - n);

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    return !!gl;
  } catch {
    return false;
  }
}

/** How far (board units) a ship is nudged off a coast into the water; shared by the 2D and 3D boards. */
export const SHIP_NUDGE = 0.2;

/**
 * The board never changes mid-game, but every server update brings a fresh copy. Keep the old object when the content
 * is the same, so everything memoised on `board` (2D tiles, 3D island and props) survives the update.
 */
export function keepBoard(prev: PlayerView | null, next: PlayerView): PlayerView {
  if (!prev || prev.board === next.board || JSON.stringify(prev.board) !== JSON.stringify(next.board)) return next;
  return { ...next, board: prev.board };
}
