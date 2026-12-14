// Rules logic shared by the classic turn flow (game.ts) and RUSH (rush.ts): building, buying, bank and
// player trades, production, the bandit, decree cards and the win check.
// Each helper validates for `seat`, mutates the (already cloned) state and returns an error or null.
// Step / turn checks are the caller's job.
import {
  type Action,
  type ActionError,
  type BuildingKind,
  COMMODITIES,
  COSTS,
  type Commodity,
  type CommodityBag,
  DISCARD_OVER,
  type GameEvent,
  type GameState,
  KNIGHTS_COSTS,
  MIN_RAIDERS_FOR_BONUS,
  MIN_ROUTE_FOR_BONUS,
  RESOURCES,
  type Resource,
  type ResourceBag,
  type Seat,
  TERRAIN_COMMODITY,
  TERRAIN_RESOURCE,
  type TradeBag,
  type TradeOffer,
  WALL_HAND_BONUS,
  bagTotal,
  discardCount,
  emptyBag,
  emptyCommodities,
} from '../types';
import { type Rng, nextInt } from './rng';
import { bankRate, hasBag, outpostSpotOk, piecesLeft, roadSpotOk, routeLength } from './rules';
import { shipsLeft } from './sea/rules';
import { totalPoints } from './view';

export function cloneState(s: GameState): GameState {
  // The board is never changed in place (knights Inventor swaps in a new object), so it is shared, not deep-copied.
  const { board, ...rest } = s;
  return { ...structuredClone(rest), board };
}

export function isSeat(st: GameState, x: unknown): x is Seat {
  return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < st.players.length;
}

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

/** Knights: like parseBag for commodities (missing = none). */
export function parseCommodities(x: unknown): CommodityBag | null {
  if (x === undefined) return emptyCommodities();
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const bag = emptyCommodities();
  for (const c of COMMODITIES) {
    const v = (x as Record<string, unknown>)[c] ?? 0;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return null;
    bag[c] = v;
  }
  return bag;
}

/** Knights: commodities `seat` holds (0 outside knights). */
export function commodityCount(st: GameState, seat: Seat): number {
  const c = st.knights?.commodities[seat];
  return c ? c.paper + c.cloth + c.coin : 0;
}

/** Cards that count for the 7 and for stealing: resources, plus commodities in knights. */
export function handSize(st: GameState, seat: Seat): number {
  return bagTotal(st.players[seat]!.resources) + commodityCount(st, seat);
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

/** Free roads `seat` may still place (classic: the turn's caravan roads; rush: per seat). Sea: each may be a ship. */
export function freeRoadsOf(st: GameState, seat: Seat): number {
  return st.rush ? (st.rush.freeRoads[seat] ?? 0) : st.freeRoads;
}
export function useFreeRoad(st: GameState, seat: Seat): void {
  if (!st.rush) {
    st.freeRoads -= 1;
    return;
  }
  const left = (st.rush.freeRoads[seat] ?? 0) - 1;
  if (left > 0) st.rush.freeRoads[seat] = left;
  else delete st.rush.freeRoads[seat];
}

/**
 * A seat owing cards after a 7 throws away exactly what it owes (knights: resources and `commodities` together).
 * The caller sets the next step once `discards` is empty.
 */
export function discardFor(
  st: GameState,
  seat: Seat,
  resources: unknown,
  ev: GameEvent[],
  commodities?: unknown,
): ActionError | null {
  const me = st.players[seat]!;
  const owed = st.discards[seat] ?? 0;
  if (owed <= 0) return 'invalidDiscard';
  const bag = parseBag(resources);
  const com = st.knights ? parseCommodities(commodities) : emptyCommodities();
  if (!bag || !com) return 'invalidDiscard';
  const have = st.knights?.commodities[seat] ?? emptyCommodities();
  if (bagTotal(bag) + com.paper + com.cloth + com.coin !== owed) return 'invalidDiscard';
  if (!hasBag(me.resources, bag) || COMMODITIES.some((c) => com[c] > have[c])) return 'invalidDiscard';
  pay(me.resources, bag);
  for (const c of COMMODITIES) have[c] -= com[c];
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
  const medicine = st.knights?.turnFx.medicine === true; // knights: Medicine prices one city
  const cost = medicine ? KNIGHTS_COSTS.medicine : COSTS[to];
  if (!hasBag(me.resources, cost)) return 'cannotAfford';
  pay(me.resources, cost);
  if (medicine) st.knights!.turnFx.medicine = false;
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

export function isCommodity(x: unknown): x is Commodity {
  return typeof x === 'string' && (COMMODITIES as readonly string[]).includes(x);
}

/** One bank trade: `bankRate(give)` of `give` for one `want`. Knights: either side may be a commodity. */
export function bankTradeFor(st: GameState, seat: Seat, give: unknown, want: unknown, ev: GameEvent[]): ActionError | null {
  const me = st.players[seat]!;
  const card = (x: unknown): x is Resource | Commodity => isResource(x) || (!!st.knights && isCommodity(x));
  if (!card(give) || !card(want) || give === want) return 'invalidTrade';
  const rate = bankRate(st, seat, give);
  // the bag holding each side: resources, or (knights) the seat's commodities
  const holder = (x: Resource | Commodity): Record<string, number> =>
    isResource(x) ? me.resources : st.knights!.commodities[seat]!;
  if (holder(give)[give]! < rate) return 'cannotAfford';
  holder(give)[give]! -= rate;
  holder(want)[want]! += 1;
  ev.push({ type: 'bankTraded', seat, give, giveCount: rate, want });
  return null;
}

// ---------- production ----------

/**
 * Every building next to a hex numbered `sum` (bandit hex excepted) produces: outpost 1, keep 2.
 * Knights: a keep on forest / pasture / mine makes 1 resource + 1 commodity instead of 2 resources.
 * Returns the seats that received anything.
 */
export function produce(st: GameState, sum: number, ev: GameEvent[]): Set<Seat> {
  const gains: Record<Seat, Partial<ResourceBag>> = {};
  const goods: Record<Seat, Partial<CommodityBag>> = {};
  for (const h of st.board.hexes) {
    if (h.number !== sum || h.id === st.bandit) continue;
    const res = TERRAIN_RESOURCE[h.terrain];
    if (!res) continue;
    const com = st.knights ? TERRAIN_COMMODITY[h.terrain] : undefined;
    for (const v of h.vertices) {
      const b = st.buildings[v];
      if (!b) continue;
      let amount = b.kind === 'keep' ? 2 : 1;
      if (com && b.kind === 'keep') {
        amount = 1;
        const c = (goods[b.owner] ??= {});
        c[com] = (c[com] ?? 0) + 1;
      }
      const g = (gains[b.owner] ??= {});
      g[res] = (g[res] ?? 0) + amount;
    }
  }
  for (const k in gains) gain(st.players[Number(k)]!.resources, gains[k]!);
  ev.push({ type: 'produced', gains });
  if (st.knights && Object.keys(goods).length > 0) {
    for (const k in goods) {
      const have = st.knights.commodities[Number(k)]!;
      for (const c of COMMODITIES) have[c] += goods[k]![c] ?? 0;
    }
    ev.push({ type: 'commodityProduced', gains: goods });
  }
  return new Set([...Object.keys(gains), ...Object.keys(goods)].map(Number));
}

// ---------- bandit / steal ----------

/** Takes one random card from `victim` (knights: resources and commodities alike). */
export function stealFrom(st: GameState, thief: Seat, victim: Seat, ev: GameEvent[]): void {
  const from = st.players[victim]!.resources;
  const total = handSize(st, victim);
  if (total > 0) {
    const rng: Rng = { s: st.rng };
    let pick = nextInt(rng, total);
    st.rng = rng.s;
    let taken = false;
    for (const r of RESOURCES) {
      if (pick < from[r]) {
        from[r] -= 1;
        st.players[thief]!.resources[r] += 1;
        taken = true;
        break;
      }
      pick -= from[r];
    }
    const k = st.knights;
    if (!taken && k) {
      const goods = k.commodities[victim]!;
      for (const c of COMMODITIES) {
        if (pick < goods[c]) {
          goods[c] -= 1;
          k.commodities[thief]![c] += 1;
          break;
        }
        pick -= goods[c];
      }
    }
  }
  ev.push({ type: 'stole', seat: thief, victim });
}

/**
 * After a bandit (or pirate) move: `owners` are the seats next to it. Opponents with cards are the victims:
 * one is robbed at once; with two or more `stealCandidates` is left filled and the caller waits for `steal`.
 */
export function robNeighbours(st: GameState, seat: Seat, owners: Iterable<Seat>, ev: GameEvent[]): void {
  const candidates: Seat[] = [];
  for (const o of owners) {
    if (o === seat || candidates.includes(o)) continue;
    if (handSize(st, o) > 0) candidates.push(o);
  }
  candidates.sort((a, b) => a - b);
  if (candidates.length === 1) stealFrom(st, seat, candidates[0]!, ev);
  st.stealCandidates = candidates.length >= 2 ? candidates : [];
}

/**
 * `seat` moves the bandit to the land hex `hex` (never onto water) and robs a neighbour (see robNeighbours).
 * Step bookkeeping is the caller's job.
 */
export function moveBanditFor(st: GameState, seat: Seat, hex: number, ev: GameEvent[]): ActionError | null {
  if (!Number.isInteger(hex) || hex < 0 || hex >= st.board.hexes.length || hex === st.bandit) return 'invalidLocation';
  if (st.board.hexes[hex]!.terrain === 'sea') return 'invalidLocation';
  st.bandit = hex;
  ev.push({ type: 'banditMoved', seat, hex });
  const owners: Seat[] = [];
  for (const v of st.board.hexes[hex]!.vertices) {
    const b = st.buildings[v];
    if (b) owners.push(b.owner);
  }
  robNeighbours(st, seat, owners, ev);
  return null;
}

/** `seat` picks one of `stealCandidates` after a bandit move. */
export function stealFor(st: GameState, seat: Seat, victim: unknown, ev: GameEvent[]): ActionError | null {
  if (!isSeat(st, victim) || !st.stealCandidates.includes(victim)) return 'invalidTarget';
  stealFrom(st, seat, victim, ev);
  st.stealCandidates = [];
  return null;
}

// ---------- decree cards ----------

function parseResourcePair(x: unknown): [Resource, Resource] | null {
  if (!Array.isArray(x) || x.length !== 2 || !isResource(x[0]) || !isResource(x[1])) return null;
  return [x[0], x[1]];
}

function updateStrongestGuard(st: GameState, seat: Seat, ev: GameEvent[]): void {
  const count = st.players[seat]!.raidersPlayed;
  const sg = st.strongestGuard;
  if (sg.owner === seat) {
    sg.count = count;
  } else if (count >= MIN_RAIDERS_FOR_BONUS && (sg.owner === null || count > sg.count)) {
    st.strongestGuard = { owner: seat, count };
    ev.push({ type: 'bonusChanged', bonus: 'strongestGuard', owner: seat });
  }
}

/**
 * Play a decree card (one per turn in classic, one between two rolls in RUSH). Raider: classic sets
 * `step = 'moveBandit'`; RUSH makes `seat` the bandit mover (refused while another move is pending).
 * Caravan roads and bargain go to the turn (classic) or to `seat` until the next roll (RUSH).
 */
export function playCardFor(st: GameState, seat: Seat, action: Extract<Action, { type: 'playCard' }>, ev: GameEvent[]): ActionError | null {
  const me = st.players[seat]!;
  const card: string = action.card;
  if (card !== 'raider' && card !== 'caravan' && card !== 'bounty' && card !== 'bargain' && card !== 'levy') return 'badAction';
  let pair: [Resource, Resource] | null = null;
  if (action.card === 'bounty') {
    pair = parseResourcePair(action.resources);
    if (!pair) return 'badAction';
  }
  let levyRes: Resource | null = null;
  if (action.card === 'levy') {
    if (!isResource(action.resource)) return 'badAction';
    levyRes = action.resource;
  }
  const idx = me.cards.indexOf(card);
  if (idx < 0) return 'noSuchCard';
  if (me.playedCardThisTurn) return 'cardAlreadyPlayed';
  const rush = st.rush;
  if (card === 'raider' && rush && rush.banditMover !== null) return 'wrongStep';
  me.cards.splice(idx, 1);
  me.playedCardThisTurn = true;
  ev.push({ type: 'playedCard', seat, card });
  if (card === 'raider') {
    me.raidersPlayed += 1;
    updateStrongestGuard(st, seat, ev);
    if (rush) {
      rush.banditMover = seat;
      rush.banditStep = 'moveBandit';
    } else st.step = 'moveBandit';
  } else if (card === 'caravan') {
    // sea: each free piece may be a road or a ship
    const pieces = piecesLeft(st, seat).road + (st.sea ? shipsLeft(st, seat) : 0);
    const roads = Math.min(2, Math.max(0, pieces));
    if (!rush) st.freeRoads = roads;
    else if (roads > 0) rush.freeRoads[seat] = roads;
  } else if (card === 'bounty') {
    for (const r of pair!) me.resources[r] += 1;
  } else if (card === 'levy') {
    // earlier accepts were made against hands that just changed
    if (st.trade) st.trade.responses = {};
    if (rush) for (const k in rush.offers) rush.offers[k]!.responses = {};
    const from: Record<Seat, number> = {};
    let total = 0;
    for (const p of st.players) {
      if (p.seat === seat || p.resources[levyRes!] <= 0) continue;
      from[p.seat] = p.resources[levyRes!];
      total += p.resources[levyRes!];
      p.resources[levyRes!] = 0;
    }
    me.resources[levyRes!] += total;
    ev.push({ type: 'levied', seat, resource: levyRes!, total, from });
  } else if (rush) {
    if (!rush.bargain.includes(seat)) rush.bargain.push(seat);
  } else {
    st.bargainActive = true;
  }
  return null;
}

// ---------- player trades ----------

/** Untrusted trade goods: resources, plus (knights only) all three commodities. Null if malformed. */
function parseTradeBag(st: GameState, x: unknown): TradeBag | null {
  const bag = parseBag(x);
  if (!bag || !st.knights) return bag;
  const com = parseCommodities(x);
  return com ? { ...bag, ...com } : null;
}

const GOODS: readonly (Resource | Commodity)[] = [...RESOURCES, ...COMMODITIES];

/** Whether `seat` holds `goods` (knights: commodities included). */
export function holdsGoods(st: GameState, seat: Seat, goods: TradeBag): boolean {
  if (!hasBag(st.players[seat]!.resources, goods)) return false;
  const have = st.knights?.commodities[seat] ?? emptyCommodities();
  return COMMODITIES.every((c) => (goods[c] ?? 0) <= have[c]);
}

/** Moves `goods` from `from` to `to` (the caller checked `from` holds them). */
export function moveGoods(st: GameState, from: Seat, to: Seat, goods: TradeBag): void {
  pay(st.players[from]!.resources, goods);
  gain(st.players[to]!.resources, goods);
  const k = st.knights;
  if (!k) return;
  for (const c of COMMODITIES) {
    k.commodities[from]![c] -= goods[c] ?? 0;
    k.commodities[to]![c] += goods[c] ?? 0;
  }
}

/** Validate a new offer by `seat`; the caller stores it. Knights: commodities may be offered and asked for. */
export function makeOffer(st: GameState, seat: Seat, give: unknown, want: unknown): TradeOffer | ActionError {
  const g = parseTradeBag(st, give);
  const w = parseTradeBag(st, want);
  const total = (b: TradeBag) => GOODS.reduce((n, x) => n + (b[x] ?? 0), 0);
  if (!g || !w || total(g) === 0 || total(w) === 0) return 'invalidTrade';
  if (GOODS.some((x) => (g[x] ?? 0) > 0 && (w[x] ?? 0) > 0)) return 'invalidTrade';
  if (!holdsGoods(st, seat, g)) return 'cannotAfford';
  return { from: seat, give: g, want: w, responses: {} };
}

/** `seat` answers `trade` (not its own: the caller checks). Accepting needs the goods asked for. */
export function respondFor(st: GameState, seat: Seat, trade: TradeOffer, accept: unknown): ActionError | null {
  if (typeof accept !== 'boolean') return 'badAction';
  if (accept && !holdsGoods(st, seat, trade.want)) return 'cannotAfford';
  trade.responses[seat] = accept ? 'accept' : 'decline';
  return null;
}

/** The offerer completes `trade` with an accepter; both must still hold the goods. The caller removes the offer. */
export function confirmFor(st: GameState, trade: TradeOffer, other: unknown, ev: GameEvent[]): ActionError | null {
  const seat = trade.from;
  if (!isSeat(st, other) || other === seat || trade.responses[other] !== 'accept') return 'invalidTarget';
  if (!holdsGoods(st, seat, trade.give) || !holdsGoods(st, other, trade.want)) return 'cannotAfford';
  moveGoods(st, seat, other, trade.give);
  moveGoods(st, other, seat, trade.want);
  ev.push({ type: 'tradeCompleted', seat, with: other, give: trade.give, want: trade.want });
  return null;
}

// ---------- win ----------

/**
 * After a 7: records how many cards each seat owes (hands above `over`, default DISCARD_OVER; knights: resources +
 * commodities above DISCARD_OVER + WALL_HAND_BONUS per own wall) in `st.discards`. Returns true and switches to the
 * discard step when anyone owes; the caller decides what follows otherwise.
 */
export function startDiscards(st: GameState, over: number | undefined, ev: GameEvent[]): boolean {
  const counts: Record<Seat, number> = {};
  const k = st.knights;
  for (const p of st.players) {
    // knights: commodities count too, and each own wall raises the limit
    const walls = k ? k.walls.filter((v) => st.buildings[v]?.owner === p.seat).length : 0;
    const n = discardCount(handSize(st, p.seat), over ?? DISCARD_OVER + WALL_HAND_BONUS * walls);
    if (n > 0) counts[p.seat] = n;
  }
  st.discards = counts;
  if (Object.keys(counts).length === 0) return false;
  ev.push({ type: 'mustDiscard', counts: { ...counts } });
  st.step = 'discard';
  return true;
}

/**
 * Ends the game for the first of `seats` that reached the target. Classic passes the current seat (only it
 * can score on its turn); RUSH passes every seat, the acting one first (a points change can come from
 * someone else's action, e.g. a broken route).
 */
export function checkWin(st: GameState, seats: readonly Seat[], ev: GameEvent[]): void {
  if (st.phase !== 'main') return;
  for (const seat of seats) {
    const points = totalPoints(st, seat);
    if (points < st.config.targetPoints) continue;
    st.phase = 'finished';
    st.winner = seat;
    st.trade = null;
    st.stealCandidates = [];
    st.discards = {};
    if (st.rush) {
      st.step = 'running';
      st.rush.offers = {};
      st.rush.banditMover = null;
      st.rush.banditStep = null;
    }
    ev.push({ type: 'gameWon', seat, points });
    return;
  }
}

/** All seats, `first` (if any) leading. */
export function seatsFrom(st: GameState, first: Seat | null): Seat[] {
  const all = st.players.map((p) => p.seat);
  return first === null ? all : [first, ...all.filter((x) => x !== first)];
}
