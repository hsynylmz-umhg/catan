// Muhafızlar (Wardens): playing progress cards, and the science, trade and politics decks.
//
// Framework: only the current seat plays, a card from its own hand, in `actions` (Alchemy only in `roll`, before
// rolling); any number per turn, also the turn it was drawn. The played card goes under its own deck. Victory
// point cards (`printing`, `constitution`) never reach a hand: pending.ts `drawProgress` reveals and scores them.
//
// Card contract: a handler checks everything before it changes anything and
// returns the error, or applies the card and returns null. The framework then takes the card from the hand, puts it
// under its deck and logs `progressPlayed` ahead of the handler's events. A handler that queues pendings parks the
// turn with `waitFor(st, 'actions')`; the framework then cancels any open trade offer (the hands are about to change
// while the offerer's turn is parked).
import {
  type ActionError,
  type Commodity,
  type GameEvent,
  type GameState,
  type ProgressArgs,
  type ProgressCard,
  type Resource,
  type Seat,
  type Terrain,
  emptyBag,
  progressTrack,
} from '../../types';
import { commodityCount, handSize, isCommodity, isResource, isSeat, moveBanditFor, stealFrom, updateLongestRoute } from '../build';
import { type Situation, hasBag, piecesLeft, publicPoints, roadSpotOk, touchesOwnRoad } from '../rules';
import { pushAway } from './knights';
import { isProgressCard, turnOrder, waitFor } from './pending';

type Play = (st: GameState, seat: Seat, args: ProgressArgs, ev: GameEvent[]) => ActionError | null;

/** `seat` plays `card` (untrusted) with `args` (untrusted). The caller checked that `seat` is the current seat. */
export function playProgressFor(st: GameState, seat: Seat, card: unknown, args: unknown, ev: GameEvent[]): ActionError | null {
  if (!isProgressCard(card)) return 'badAction';
  const k = st.knights!;
  const hand = k.hands[seat]!;
  const i = hand.indexOf(card);
  if (i < 0) return 'noSuchCard';
  if (st.step !== (card === 'alchemy' ? 'roll' : 'actions')) return 'wrongStep';
  const play = PLAYS[card];
  if (!play) return 'badAction';
  const a = args && typeof args === 'object' && !Array.isArray(args) ? (args as ProgressArgs) : {};
  const at = ev.length;
  const e = play(st, seat, a, ev);
  if (e) return e;
  hand.splice(i, 1);
  k.decks[progressTrack(card)].unshift(card); // top = last element, so the bottom is index 0
  ev.splice(at, 0, { type: 'progressPlayed', seat, card });
  // rivals must answer first: an open offer would wait on hands that are about to change
  if (k.pending.length > 0 && st.trade) {
    st.trade = null;
    ev.push({ type: 'tradeCancelled', seat });
  }
  return null;
}

// ---------- science ----------

const isDie = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 6;
/** Inventor may not move these tokens. */
const FIXED_NUMBERS: readonly number[] = [2, 12, 6, 8];

/** 2 of `resource` for every `terrain` hex touching at least one of `seat`'s buildings (a city counts once). */
function harvest(st: GameState, seat: Seat, terrain: Terrain, resource: Resource, ev: GameEvent[]): null {
  const hexes = st.board.hexes.filter((h) => h.terrain === terrain && h.vertices.some((v) => st.buildings[v]?.owner === seat));
  const n = 2 * hexes.length;
  if (n === 0) return null;
  st.players[seat]!.resources[resource] += n;
  ev.push({ type: 'progressGained', seat, resources: { [resource]: n } });
  return null;
}

const SCIENCE: Partial<Record<ProgressCard, Play>> = {
  /** Before rolling: the production dice (red first) are chosen; the event die is still rolled. */
  alchemy(st, _seat, a) {
    const d = a.dice as unknown;
    if (!Array.isArray(d) || d.length !== 2 || !d.every(isDie)) return 'badAction';
    const fx = st.knights!.turnFx;
    if (fx.fixedDice) return 'invalidTarget';
    fx.fixedDice = [d[0], d[1]];
    return null;
  },

  /** Swap the number tokens of two hexes; neither may be 2, 12, 6 or 8 (the bandit's hex is fine). */
  inventor(st, seat, a, ev) {
    const h = a.hexes as unknown;
    const n = st.board.hexes.length;
    if (!Array.isArray(h) || h.length !== 2 || !h.every((x) => Number.isInteger(x) && x >= 0 && x < n)) return 'badAction';
    const [x, y] = h as [number, number];
    const hx = st.board.hexes[x]!;
    const hy = st.board.hexes[y]!;
    const movable = (num: number | null) => num !== null && !FIXED_NUMBERS.includes(num);
    if (x === y || !movable(hx.number) || !movable(hy.number)) return 'invalidTarget';
    // the board is shared between states (cloneState): copy what changes
    const hexes = st.board.hexes.slice();
    hexes[x] = { ...hx, number: hy.number };
    hexes[y] = { ...hy, number: hx.number };
    st.board = { ...st.board, hexes };
    ev.push({ type: 'numbersSwapped', seat, hexes: [x, y] });
    return null;
  },

  /** The next improvement costs one commodity less; a second crane waits until the first is used. */
  crane(st) {
    const fx = st.knights!.turnFx;
    if (fx.crane) return 'invalidTarget';
    fx.crane = true;
    return null;
  },

  /** One wall for free. */
  engineer(st) {
    st.knights!.turnFx.freeWalls += 1;
    return null;
  },

  irrigation: (st, seat, _a, ev) => harvest(st, seat, 'field', 'grain', ev),

  mining: (st, seat, _a, ev) => harvest(st, seat, 'mine', 'ore', ev),

  /** The next village → city upgrade costs 2 ore + 1 grain (one city; a second medicine waits). */
  medicine(st) {
    const fx = st.knights!.turnFx;
    if (fx.medicine) return 'invalidTarget';
    fx.medicine = true;
    return null;
  },

  /** Two roads for free (the turn's free roads, as far as pieces last). */
  roadwork(st, seat) {
    st.freeRoads = Math.min(st.freeRoads + 2, piecesLeft(st, seat).road);
    return null;
  },

  /** Two free promotions of different knights (promotion rules unchanged: once per knight, politics 3 for mighty). */
  smith(st) {
    st.knights!.turnFx.freePromotions += 2;
    return null;
  },
};

// ---------- trade ----------

/**
 * `resourceMonopoly` (Resource Monopoly) takes up to this many of the named resource from each rival;
 * `commodityMonopoly` (the rulebook's Trade Monopoly, a commodity card) up to COMMODITY_MONOPOLY of the named commodity.
 */
const RESOURCE_MONOPOLY = 2;
const COMMODITY_MONOPOLY = 1;

/** Answers to the open offer were given against hands that just changed (as with the levy decree). */
function handsChanged(st: GameState): void {
  if (st.trade) st.trade.responses = {};
}

/** Every rival gives `seat` up to `most` of `good` (what it has, if less). */
function monopoly(st: GameState, seat: Seat, good: Resource | Commodity, most: number, ev: GameEvent[]): null {
  const k = st.knights!;
  const held = (s: Seat): Record<string, number> => (isResource(good) ? st.players[s]!.resources : k.commodities[s]!);
  const from: Record<Seat, number> = {};
  let total = 0;
  for (const s of turnOrder(st)) {
    const n = s === seat ? 0 : Math.min(most, held(s)[good]!);
    if (n <= 0) continue;
    held(s)[good]! -= n;
    from[s] = n;
    total += n;
  }
  held(seat)[good]! += total;
  handsChanged(st);
  ev.push({ type: 'monopolized', seat, good, total, from });
  return null;
}

const TRADE: Partial<Record<ProgressCard, Play>> = {
  /**
   * Commercial Harbour: `give` names, per rival, the resource offered to it. A rival holding a commodity takes the
   * resource and gives back a commodity of its choice (`giveCommodity`, in turn order); one without keeps nothing.
   */
  harborTrade(st, seat, a, ev) {
    const g = a.give as unknown;
    if (!g || typeof g !== 'object' || Array.isArray(g)) return 'badAction';
    const offers = new Map<Seat, Resource>();
    for (const [key, r] of Object.entries(g as Record<string, unknown>)) {
      const s = Number(key);
      if (!Number.isInteger(s) || String(s) !== key || !isResource(r)) return 'badAction';
      if (!isSeat(st, s) || s === seat) return 'invalidTarget';
      offers.set(s, r);
    }
    if (offers.size === 0) return 'invalidTarget';
    const trading = turnOrder(st).filter((s) => offers.has(s) && commodityCount(st, s) > 0);
    const need = emptyBag();
    for (const s of trading) need[offers.get(s)!] += 1;
    if (!hasBag(st.players[seat]!.resources, need)) return 'cannotAfford';
    const k = st.knights!;
    for (const s of trading) {
      const r = offers.get(s)!;
      st.players[seat]!.resources[r] -= 1;
      st.players[s]!.resources[r] += 1;
      ev.push({ type: 'cardsMoved', from: seat, to: s, count: 1 });
      k.pending.push({ seat: s, kind: 'giveCommodity', to: seat });
    }
    waitFor(st, 'actions');
    return null;
  },

  /** Master Merchant: a rival with more points shows its hand; the player takes 2 cards of it (all, if fewer). */
  masterMerchant(st, seat, a) {
    const t = a.seat as unknown;
    if (typeof t !== 'number' || !Number.isInteger(t)) return 'badAction';
    if (!isSeat(st, t) || t === seat || publicPoints(st, t) <= publicPoints(st, seat)) return 'invalidTarget';
    const count = Math.min(2, handSize(st, t));
    if (count === 0) return null;
    st.knights!.pending.push({ seat, kind: 'takeFromHand', from: t, count });
    waitFor(st, 'actions');
    return null;
  },

  /**
   * Merchant: onto a land hex next to an own building (the bandit's hex too). Its holder trades that hex's
   * resource 2:1 and has +1 point (rules.ts); the next Merchant played takes it, from anyone.
   */
  merchant(st, seat, a, ev) {
    const h = a.hex as unknown;
    if (typeof h !== 'number' || !Number.isInteger(h) || h < 0 || h >= st.board.hexes.length) return 'badAction';
    const hex = st.board.hexes[h]!;
    if (hex.terrain === 'sea' || !hex.vertices.some((v) => st.buildings[v]?.owner === seat)) return 'invalidTarget';
    st.knights!.merchant = { hex: h, owner: seat };
    ev.push({ type: 'merchantPlaced', seat, hex: h });
    return null;
  },

  /** Merchant Fleet: one named resource OR commodity trades 2:1 with the bank for the rest of the turn. */
  merchantFleet(st, _seat, a) {
    const { resource, commodity } = a as { resource?: unknown; commodity?: unknown };
    let pick: Resource | Commodity;
    if (resource !== undefined && commodity === undefined && isResource(resource)) pick = resource;
    else if (resource === undefined && isCommodity(commodity)) pick = commodity;
    else return 'badAction';
    const fleet = st.knights!.turnFx.fleet;
    if (!fleet.includes(pick)) fleet.push(pick);
    return null;
  },

  resourceMonopoly: (st, seat, a, ev) =>
    isResource(a.resource) ? monopoly(st, seat, a.resource, RESOURCE_MONOPOLY, ev) : 'badAction',

  commodityMonopoly: (st, seat, a, ev) =>
    isCommodity(a.commodity) ? monopoly(st, seat, a.commodity, COMMODITY_MONOPOLY, ev) : 'badAction',
};

// ---------- politics ----------

const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

/** The rival named by `a.seat`, or the error. */
function rival(st: GameState, seat: Seat, a: ProgressArgs): Seat | ActionError {
  const t = a.seat as unknown;
  if (!isInt(t)) return 'badAction';
  return isSeat(st, t) && t !== seat ? t : 'invalidTarget';
}

/**
 * Envoy: a road is open when at one of its ends its owner has no other road, building or knight. (Rival pieces at
 * that end do not close it.)
 */
export function openRoad(st: Situation, e: number): boolean {
  const owner = st.roads[e]!;
  const edge = st.board.edges[e]!;
  return [edge.a, edge.b].some(
    (v) =>
      st.buildings[v]?.owner !== owner &&
      st.knights!.knights[v]?.owner !== owner &&
      !st.board.vertices[v]!.edges.some((x) => x !== e && st.roads[x] === owner),
  );
}

/** Rivals in turn order whose points pass `test` against the player's. */
function rivalsBy(st: GameState, seat: Seat, test: (theirs: number, mine: number) => boolean): Seat[] {
  const mine = publicPoints(st, seat);
  return turnOrder(st).filter((s) => s !== seat && test(publicPoints(st, s), mine));
}

const POLITICS: Partial<Record<ProgressCard, Play>> = {
  /**
   * Judge (Bishop): the bandit goes to `hex` and every rival with a building there loses one random card (resources
   * and commodities). Not before the first barbarian attack: the card stays in the hand.
   */
  judge(st, seat, a, ev) {
    if (st.knights!.attacks === 0) return 'wrongStep';
    if (!isInt(a.hex)) return 'badAction';
    const e = moveBanditFor(st, seat, a.hex, ev); // checks the hex; robs at once if only one rival has cards
    if (e) return e;
    for (const victim of st.stealCandidates) stealFrom(st, seat, victim, ev);
    st.stealCandidates = [];
    handsChanged(st);
    return null;
  },

  /** Deserter: the rival `seat` removes a knight of its choice (`removeKnight`); then the player places its own. */
  deserter(st, seat, a) {
    const t = rival(st, seat, a);
    if (typeof t === 'string') return t;
    if (!Object.values(st.knights!.knights).some((k) => k.owner === t)) return 'invalidTarget';
    st.knights!.pending.push({ seat: t, kind: 'removeKnight', for: seat });
    waitFor(st, 'actions');
    return null;
  },

  /** Envoy (Diplomat): remove any player's open road on `edge`; an own one may go again at once to `to`, for free. */
  envoy(st, seat, a, ev) {
    const { edge, to } = a as { edge?: unknown; to?: unknown };
    if (!isInt(edge) || (to !== undefined && !isInt(to))) return 'badAction';
    if (edge < 0 || edge >= st.board.edges.length || st.roads[edge] === undefined || !openRoad(st, edge)) return 'invalidTarget';
    const owner = st.roads[edge]!;
    if (to !== undefined && owner !== seat) return 'invalidTarget';
    delete st.roads[edge];
    if (to !== undefined && (to === edge || !roadSpotOk(st, seat, to))) {
      st.roads[edge] = owner; // nothing changes
      return 'invalidLocation';
    }
    ev.push({ type: 'roadRemoved', seat, owner, edge });
    if (to !== undefined) {
      st.roads[to] = seat;
      ev.push({ type: 'built', seat, kind: 'road', edge: to });
    }
    updateLongestRoute(st, ev);
    return null;
  },

  /** Intrigue: the rival knight on `vertex`, which touches an own road, is pushed away; no own knight is needed. */
  intrigue(st, seat, a, ev) {
    const v = a.vertex as unknown;
    if (!isInt(v)) return 'badAction';
    if (v < 0 || v >= st.board.vertices.length) return 'invalidTarget';
    const k = st.knights!.knights[v];
    if (!k || k.owner === seat || !touchesOwnRoad(st, seat, v)) return 'invalidTarget';
    pushAway(st, v, ev);
    updateLongestRoute(st, ev);
    waitFor(st, 'actions');
    return null;
  },

  /** Saboteur: every rival with at least as many points discards half its cards (rounded down) of its choice. */
  saboteur(st, seat) {
    const k = st.knights!;
    for (const s of rivalsBy(st, seat, (theirs, mine) => theirs >= mine)) {
      const count = Math.floor(handSize(st, s) / 2);
      if (count > 0) k.pending.push({ seat: s, kind: 'halveHand', count });
    }
    waitFor(st, 'actions');
    return null;
  },

  /** Spy: the player sees the rival's progress cards and takes one (`takeProgress`); nothing if it has none. */
  spy(st, seat, a) {
    const t = rival(st, seat, a);
    if (typeof t === 'string') return t;
    if (st.knights!.hands[t]!.length === 0) return null;
    st.knights!.pending.push({ seat, kind: 'takeProgress', from: t });
    waitFor(st, 'actions');
    return null;
  },

  /** Commander (Warlord): every own inactive knight becomes active for free; like any activation, it acts next turn. */
  commander(st, seat, _a, ev) {
    for (const [v, k] of Object.entries(st.knights!.knights)) {
      if (k.owner !== seat || k.active) continue;
      k.active = true;
      k.activatedTurn = st.turn;
      ev.push({ type: 'knightActivated', seat, vertex: Number(v) });
    }
    return null;
  },

  /** Wedding: every rival with more points gives the player 2 cards of its choice (all, if fewer). */
  wedding(st, seat) {
    const k = st.knights!;
    for (const s of rivalsBy(st, seat, (theirs, mine) => theirs > mine)) {
      const count = Math.min(2, handSize(st, s));
      if (count > 0) k.pending.push({ seat: s, kind: 'giveCards', to: seat, count });
    }
    waitFor(st, 'actions');
    return null;
  },
};

/** Handlers per card (victory point cards have none: they are never in a hand). */
const PLAYS: Partial<Record<ProgressCard, Play>> = { ...SCIENCE, ...TRADE, ...POLITICS };
