// Build / buy / bank-trade logic shared by the classic turn flow (game.ts) and RUSH (rush.ts).
// Each helper validates for `seat`, mutates the (already cloned) state and returns an error or null.
// Step / turn checks are the caller's job.
import {
  type ActionError,
  type BuildingKind,
  COSTS,
  type GameEvent,
  type GameState,
  MIN_ROUTE_FOR_BONUS,
  RESOURCES,
  type Resource,
  type ResourceBag,
  type Seat,
  bagTotal,
  emptyBag,
} from '../types';
import { bankRate, hasBag, outpostSpotOk, piecesLeft, roadSpotOk, routeLength } from './rules';

export function isResource(x: unknown): x is Resource {
  return typeof x === 'string' && (RESOURCES as readonly string[]).includes(x);
}

/** Normalise untrusted input into a full bag of non-negative integers, or null if malformed. */
export function parseBag(x: unknown): ResourceBag | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const bag = emptyBag();
  for (const r of RESOURCES) {
    const v = (x as Record<string, unknown>)[r] ?? 0;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return null;
    bag[r] = v;
  }
  return bag;
}

export function pay(have: ResourceBag, cost: Partial<ResourceBag>): void {
  for (const r of RESOURCES) have[r] -= cost[r] ?? 0;
}
export function gain(have: ResourceBag, bag: Partial<ResourceBag>): void {
  for (const r of RESOURCES) have[r] += bag[r] ?? 0;
}

export function updateLongestRoute(st: GameState, ev: GameEvent[]): void {
  const lens = st.players.map((p) => routeLength(st, p.seat));
  const max = Math.max(...lens);
  const prev = st.longestRoute.owner;
  let owner: Seat | null;
  if (prev !== null && lens[prev]! >= MIN_ROUTE_FOR_BONUS && lens[prev] === max) {
    owner = prev; // holder keeps it unless someone is strictly longer
  } else {
    const leaders = lens.flatMap((l, seat) => (l === max ? [seat] : []));
    owner = max >= MIN_ROUTE_FOR_BONUS && leaders.length === 1 ? leaders[0]! : null;
  }
  st.longestRoute = { owner, length: owner === null ? 0 : lens[owner]! };
  if (owner !== prev) ev.push({ type: 'bonusChanged', bonus: 'longestRoute', owner });
}

/** Free roads `seat` may still place (classic: the turn's caravan roads; rush: per seat). */
function freeRoadsOf(st: GameState, seat: Seat): number {
  return st.rush ? (st.rush.freeRoads[seat] ?? 0) : st.freeRoads;
}
function useFreeRoad(st: GameState, seat: Seat): void {
  if (!st.rush) {
    st.freeRoads -= 1;
    return;
  }
  const left = (st.rush.freeRoads[seat] ?? 0) - 1;
  if (left > 0) st.rush.freeRoads[seat] = left;
  else delete st.rush.freeRoads[seat];
}

/** A seat owing cards after a 7 throws away exactly what it owes. The caller sets the next step once `discards` is empty. */
export function discardFor(st: GameState, seat: Seat, resources: unknown, ev: GameEvent[]): ActionError | null {
  const me = st.players[seat]!;
  const owed = st.discards[seat] ?? 0;
  if (owed <= 0) return 'invalidDiscard';
  const bag = parseBag(resources);
  if (!bag || bagTotal(bag) !== owed || !hasBag(me.resources, bag)) return 'invalidDiscard';
  pay(me.resources, bag);
  delete st.discards[seat];
  ev.push({ type: 'discarded', seat, count: owed });
  return null;
}

export function buildRoadFor(st: GameState, seat: Seat, edge: number, ev: GameEvent[]): ActionError | null {
  const me = st.players[seat]!;
  if (piecesLeft(st, seat).road <= 0) return 'noPiecesLeft';
  if (!roadSpotOk(st, seat, edge)) return 'invalidLocation';
  if (freeRoadsOf(st, seat) > 0) {
    useFreeRoad(st, seat);
  } else {
    if (!hasBag(me.resources, COSTS.road)) return 'cannotAfford';
    pay(me.resources, COSTS.road);
  }
  st.roads[edge] = seat;
  ev.push({ type: 'built', seat, kind: 'road', edge });
  updateLongestRoute(st, ev);
  return null;
}

export function buildOutpostFor(st: GameState, seat: Seat, vertex: number, ev: GameEvent[]): ActionError | null {
  const me = st.players[seat]!;
  if (piecesLeft(st, seat).outpost <= 0) return 'noPiecesLeft';
  if (!outpostSpotOk(st, seat, vertex)) return 'invalidLocation';
  if (!hasBag(me.resources, COSTS.outpost)) return 'cannotAfford';
  pay(me.resources, COSTS.outpost);
  st.buildings[vertex] = { owner: seat, kind: 'outpost' };
  ev.push({ type: 'built', seat, kind: 'outpost', vertex });
  updateLongestRoute(st, ev); // a new building may cut an opponent's route
  return null;
}

export function upgradeFor(st: GameState, seat: Seat, vertex: number, to: BuildingKind, ev: GameEvent[]): ActionError | null {
  const me = st.players[seat]!;
  if (to !== 'keep') return 'badAction';
  const b = Number.isInteger(vertex) ? st.buildings[vertex] : undefined;
  if (!b || b.owner !== seat || b.kind !== 'outpost') return 'invalidLocation';
  if (piecesLeft(st, seat)[to] <= 0) return 'noPiecesLeft';
  if (!hasBag(me.resources, COSTS[to])) return 'cannotAfford';
  pay(me.resources, COSTS[to]);
  b.kind = to;
  ev.push({ type: 'built', seat, kind: to, vertex });
  return null;
}

export function buyCardFor(st: GameState, seat: Seat, ev: GameEvent[]): ActionError | null {
  const me = st.players[seat]!;
  if (st.deck.length === 0) return 'deckEmpty';
  if (!hasBag(me.resources, COSTS.card)) return 'cannotAfford';
  pay(me.resources, COSTS.card);
  me.newCards.push(st.deck.pop()!);
  ev.push({ type: 'boughtCard', seat });
  return null;
}

export function bankTradeFor(st: GameState, seat: Seat, give: unknown, want: unknown, ev: GameEvent[]): ActionError | null {
  const me = st.players[seat]!;
  if (!isResource(give) || !isResource(want) || give === want) return 'invalidTrade';
  const rate = bankRate(st, seat, give);
  if (me.resources[give] < rate) return 'cannotAfford';
  me.resources[give] -= rate;
  me.resources[want] += 1;
  ev.push({ type: 'bankTraded', seat, give, giveCount: rate, want });
  return null;
}
