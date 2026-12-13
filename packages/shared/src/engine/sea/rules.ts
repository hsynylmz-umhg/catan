// Seferler (sea mode) read-only rules: edge kinds, ship placement and moving. Like ../rules.ts these
// work on both GameState and PlayerView. Every helper is a no-op ([] / false) without `s.sea`.
import { type Board, PIECE_LIMITS, type Seat } from '../../types';
import { type Situation, inActions, setupPieceLinks } from '../rules';

export type EdgeKind = 'land' | 'coast' | 'sea';

/** Hexes on either side of an edge (1 on the board's rim, else 2). */
export function edgeHexes(board: Board, e: number): number[] {
  const E = board.edges[e]!;
  const b = board.vertices[E.b]!.hexes;
  return board.vertices[E.a]!.hexes.filter((h) => b.includes(h));
}

/** land: land on both sides; coast: land on one side; sea: water on both (off the board counts as water). */
export function edgeKind(board: Board, e: number): EdgeKind {
  let land = 0;
  for (const h of edgeHexes(board, e)) if (board.hexes[h]!.terrain !== 'sea') land++;
  return land >= 2 ? 'land' : land === 1 ? 'coast' : 'sea';
}

/** Vertex touches at least one land hex (settlements need land). */
export function vertexOnLand(board: Board, v: number): boolean {
  return board.vertices[v]!.hexes.some((h) => board.hexes[h]!.terrain !== 'sea');
}

/** Vertex touches a hex of the home island (board.islands[0]). */
export function vertexOnHome(board: Board, v: number): boolean {
  const home = board.islands?.[0] ?? [];
  return board.vertices[v]!.hexes.some((h) => home.includes(h));
}

/** Edge borders the pirate's hex. Task 3 only moves `sea.pirate`; every ship check reads it from here. */
export function nextToPirate(s: Situation, e: number): boolean {
  return !!s.sea && s.sea.pirate !== null && edgeHexes(s.board, e).includes(s.sea.pirate);
}

export function touchesOwnShip(s: Situation, seat: Seat, v: number, except?: number): boolean {
  if (!s.sea) return false;
  for (const e of s.board.vertices[v]!.edges) if (e !== except && s.sea.ships[e] === seat) return true;
  return false;
}

export function shipsLeft(s: Situation, seat: Seat): number {
  let n = 0;
  if (s.sea) for (const k in s.sea.ships) if (s.sea.ships[k] === seat) n++;
  return PIECE_LIMITS.ship - n;
}

function validEdge(s: Situation, e: number): boolean {
  return Number.isInteger(e) && e >= 0 && e < s.board.edges.length;
}

/** Edge is free (no road, no ship), not land-only and not on the pirate's hex. */
function shipEdgeFree(s: Situation, e: number): boolean {
  return (
    !!s.sea &&
    validEdge(s, e) &&
    s.roads[e] === undefined &&
    s.sea.ships[e] === undefined &&
    edgeKind(s.board, e) !== 'land' &&
    !nextToPirate(s, e)
  );
}

/**
 * Main-phase ship spot: free coast/sea edge whose end has an own building, or (when no opponent building
 * stands there) an own ship. A road end never connects a ship. Ignores turn, cost and piece limits.
 */
export function shipSpotOk(s: Situation, seat: Seat, e: number): boolean {
  if (!shipEdgeFree(s, e)) return false;
  const edge = s.board.edges[e]!;
  for (const v of [edge.a, edge.b]) {
    const b = s.buildings[v];
    if (b) {
      if (b.owner === seat) return true;
      continue; // an opponent building cuts the chain
    }
    if (touchesOwnShip(s, seat, v)) return true;
  }
  return false;
}

/**
 * Setup ship spot (instead of the setup road): free coast/sea edge touching the building just placed;
 * for a quick start keep's second piece also the far end of a first piece that was a ship.
 */
export function setupShipSpotOk(s: Situation, e: number): boolean {
  if (!shipEdgeFree(s, e)) return false;
  return setupPieceLinks(s, e, (lr) => s.sea!.ships[lr] !== undefined);
}

/** The 6 edges around hex `h`. */
export function hexEdges(board: Board, h: number): number[] {
  const corners = board.hexes[h]!.vertices;
  const out: number[] = [];
  for (const v of corners) {
    for (const e of board.vertices[v]!.edges) {
      const E = board.edges[e]!;
      if (!out.includes(e) && corners.includes(E.a) && corners.includes(E.b)) out.push(e);
    }
  }
  return out;
}

/** Small islands (indices into board.islands, never 0 = home) that vertex `v` touches. */
export function smallIslandsAt(board: Board, v: number): number[] {
  const hexes = board.vertices[v]!.hexes;
  const out: number[] = [];
  (board.islands ?? []).forEach((isl, i) => {
    if (i > 0 && hexes.some((h) => isl.includes(h))) out.push(i);
  });
  return out;
}

/** Edges where `seat` may place a ship right now (setup: instead of the road). Ignores cost. */
export function validShipEdges(s: Situation, seat: Seat): number[] {
  const out: number[] = [];
  if (!s.sea) return out;
  if (s.phase === 'setup') {
    if (s.current !== seat || !s.setup || s.setup.expecting !== 'road') return out;
    for (const e of s.board.edges) if (setupShipSpotOk(s, e.id)) out.push(e.id);
    return out;
  }
  if (!inActions(s, seat) || shipsLeft(s, seat) <= 0) return out;
  for (const e of s.board.edges) if (shipSpotOk(s, seat, e.id)) out.push(e.id);
  return out;
}

/**
 * Ship `e` may be picked up: own, not built this turn, no ship moved yet this turn, not on the pirate's
 * edges, and open-ended (one end has neither an own building nor another own ship).
 */
function canLift(s: Situation, seat: Seat, e: number): boolean {
  const sea = s.sea;
  if (!sea || sea.shipMoved || !inActions(s, seat) || !validEdge(s, e)) return false;
  if (sea.ships[e] !== seat || sea.builtShips.includes(e) || nextToPirate(s, e)) return false;
  const edge = s.board.edges[e]!;
  return [edge.a, edge.b].some((v) => s.buildings[v]?.owner !== seat && !touchesOwnShip(s, seat, v, e));
}

/** Where ship `from` may go: a legal ship spot with the ship lifted, other than `from`. [] if it cannot move. */
export function shipTargets(s: Situation, seat: Seat, from: number): number[] {
  if (!canLift(s, seat, from)) return [];
  const ships = { ...s.sea!.ships };
  delete ships[from];
  const lifted: Situation = { ...s, sea: { ...s.sea!, ships } };
  const out: number[] = [];
  for (const e of s.board.edges) if (e.id !== from && shipSpotOk(lifted, seat, e.id)) out.push(e.id);
  return out;
}

/** Own ships that can move right now (with at least one target). */
export function movableShips(s: Situation, seat: Seat): number[] {
  if (!s.sea) return [];
  const out: number[] = [];
  for (const k in s.sea.ships) {
    const e = Number(k);
    if (shipTargets(s, seat, e).length > 0) out.push(e);
  }
  return out.sort((a, b) => a - b);
}
