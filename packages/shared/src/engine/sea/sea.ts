// Seferler (sea mode) action handlers. Like ../build.ts: validate for `seat`, mutate the (already
// cloned) state, return an error or null. Turn / step checks are the caller's job.
import { type ActionError, type Board, COSTS, type GameEvent, type GameState, type SeaState, type Seat } from '../../types';
import { pay, updateLongestRoute } from '../build';
import { hasBag } from '../rules';
import { setupShipSpotOk, shipSpotOk, shipTargets, shipsLeft } from './rules';

export function initialSea(board: Board, players: number): SeaState {
  const islandBonus: Record<Seat, number[]> = {};
  for (let seat = 0; seat < players; seat++) islandBonus[seat] = [];
  return { ships: {}, pirate: board.pirateStart ?? 0, shipMoved: false, builtShips: [], islandBonus, goldPicks: {} };
}

/** Main phase: build a ship for timber + wool. */
export function buildShipFor(st: GameState, seat: Seat, edge: number, ev: GameEvent[]): ActionError | null {
  const sea = st.sea!;
  const me = st.players[seat]!;
  if (shipsLeft(st, seat) <= 0) return 'noPiecesLeft';
  if (!shipSpotOk(st, seat, edge)) return 'invalidLocation';
  if (!hasBag(me.resources, COSTS.ship)) return 'cannotAfford';
  pay(me.resources, COSTS.ship);
  sea.ships[edge] = seat;
  sea.builtShips.push(edge);
  ev.push({ type: 'built', seat, kind: 'ship', edge });
  updateLongestRoute(st, ev);
  return null;
}

/** Setup: a free ship instead of the road. The caller does the setup bookkeeping. */
export function setupShipFor(st: GameState, seat: Seat, edge: number, ev: GameEvent[]): ActionError | null {
  if (!setupShipSpotOk(st, edge)) return 'invalidLocation';
  st.sea!.ships[edge] = seat;
  ev.push({ type: 'built', seat, kind: 'ship', edge });
  return null;
}

/** Main phase: move one open-ended ship, once per turn. */
export function moveShipFor(st: GameState, seat: Seat, from: number, to: number, ev: GameEvent[]): ActionError | null {
  const sea = st.sea!;
  if (sea.shipMoved) return 'wrongStep';
  if (!shipTargets(st, seat, from).includes(to)) return 'invalidLocation';
  delete sea.ships[from];
  sea.ships[to] = seat;
  sea.shipMoved = true;
  ev.push({ type: 'shipMoved', seat, from, to });
  updateLongestRoute(st, ev);
  return null;
}

/** Turn end: ships built this turn become movable, and a ship may be moved again. */
export function endSeaTurn(st: GameState): void {
  if (!st.sea) return;
  st.sea.shipMoved = false;
  st.sea.builtShips = [];
}
