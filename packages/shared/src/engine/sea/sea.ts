// Seferler (sea mode) action handlers. Like ../build.ts: validate for `seat`, mutate the (already
// cloned) state, return an error or null. Turn / step checks are the caller's job.
import { type ActionError, type Board, COSTS, type GameEvent, type GameState, type SeaState, type Seat, bagTotal } from '../../types';
import { freeRoadsOf, gain, parseBag, pay, robNeighbours, updateLongestRoute, useFreeRoad } from '../build';
import { hasBag } from '../rules';
import { hexEdges, setupShipSpotOk, shipSpotOk, shipTargets, shipsLeft, smallIslandsAt } from './rules';

export function initialSea(board: Board, players: number): SeaState {
  const start = board.pirateStart;
  if (start === undefined || !Number.isInteger(start) || board.hexes[start]?.terrain !== 'sea') {
    throw new Error('sea board needs a pirate start on a sea hex');
  }
  const islandBonus: Record<Seat, number[]> = {};
  for (let seat = 0; seat < players; seat++) islandBonus[seat] = [];
  return { ships: {}, pirate: start, shipMoved: false, builtShips: [], islandBonus, goldPicks: {} };
}

/** Main phase: build a ship for timber + wool, or free with a caravan piece. */
export function buildShipFor(st: GameState, seat: Seat, edge: number, ev: GameEvent[]): ActionError | null {
  const sea = st.sea!;
  const me = st.players[seat]!;
  if (shipsLeft(st, seat) <= 0) return 'noPiecesLeft';
  if (!shipSpotOk(st, seat, edge)) return 'invalidLocation';
  if (freeRoadsOf(st, seat) > 0) {
    useFreeRoad(st, seat);
  } else {
    if (!hasBag(me.resources, COSTS.ship)) return 'cannotAfford';
    pay(me.resources, COSTS.ship);
  }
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

/** Hex `h` is a sea hex of this board (false for bad input). */
export function isSeaHex(st: GameState, h: unknown): boolean {
  return typeof h === 'number' && Number.isInteger(h) && st.board.hexes[h]?.terrain === 'sea';
}

/**
 * Instead of the bandit: move the pirate to another sea hex and rob an opponent with a ship on one of its
 * edges (buildings do not count). Step bookkeeping is the caller's job, as for moveBanditFor.
 */
export function movePirateFor(st: GameState, seat: Seat, hex: number, ev: GameEvent[]): ActionError | null {
  const sea = st.sea!;
  if (!isSeaHex(st, hex) || hex === sea.pirate) return 'invalidLocation';
  sea.pirate = hex;
  ev.push({ type: 'pirateMoved', seat, hex });
  const owners: Seat[] = [];
  for (const e of hexEdges(st.board, hex)) {
    const o = sea.ships[e];
    if (o !== undefined) owners.push(o);
  }
  robNeighbours(st, seat, owners, ev);
  return null;
}

/**
 * Production on `sum`: every building next to a gold field with that number (bandit hex excepted) owes its
 * owner a pick of any resource, outpost 1, keep 2. Fills `sea.goldPicks`; returns true when anyone owes.
 */
export function owedGold(st: GameState, sum: number, ev: GameEvent[]): boolean {
  const sea = st.sea;
  if (!sea) return false;
  const counts: Record<Seat, number> = {};
  for (const h of st.board.hexes) {
    if (h.terrain !== 'gold' || h.number !== sum || h.id === st.bandit) continue;
    for (const v of h.vertices) {
      const b = st.buildings[v];
      if (b) counts[b.owner] = (counts[b.owner] ?? 0) + (b.kind === 'keep' ? 2 : 1);
    }
  }
  sea.goldPicks = counts;
  if (Object.keys(counts).length === 0) return false;
  ev.push({ type: 'goldOwed', counts: { ...counts } });
  return true;
}

/** A seat owing gold picks takes exactly that many resources of its choice. The caller moves on once none are owed. */
export function pickGoldFor(st: GameState, seat: Seat, resources: unknown, ev: GameEvent[]): ActionError | null {
  const sea = st.sea!;
  const owed = sea.goldPicks[seat] ?? 0;
  if (owed <= 0) return 'invalidPick';
  const bag = parseBag(resources);
  if (!bag || bagTotal(bag) !== owed) return 'invalidPick';
  gain(st.players[seat]!.resources, bag);
  delete sea.goldPicks[seat];
  ev.push({ type: 'goldPicked', seat, resources: bag });
  return null;
}

/** After a main-phase outpost at `vertex`: +2 for each small island this is the seat's first outpost on. */
export function islandBonusFor(st: GameState, seat: Seat, vertex: number, ev: GameEvent[]): void {
  const sea = st.sea;
  if (!sea) return;
  const got = (sea.islandBonus[seat] ??= []);
  for (const island of smallIslandsAt(st.board, vertex)) {
    if (got.includes(island)) continue;
    got.push(island);
    ev.push({ type: 'islandBonus', seat, island });
  }
}
