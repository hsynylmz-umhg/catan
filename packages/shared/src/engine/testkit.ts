// Test-only helpers (not exported from the engine index; scripts/bot.ts reuses `botMove` for Wardens bots).
import {
  type Action,
  type Board,
  COMMODITIES,
  type Commodity,
  type CommodityBag,
  KNIGHTS_COSTS,
  PROGRESS_DECKS,
  PROGRESS_HAND_LIMIT,
  PROGRESS_VP_CARDS,
  type ProgressArgs,
  type ProgressCard,
  TRACK_COMMODITY,
  type GameEvent,
  type GameState,
  type MapSize,
  PIECE_LIMITS,
  type TradeOffer,
  PLAYER_COLORS,
  RESOURCES,
  type Resource,
  type ResourceBag,
  type Seat,
  KNIGHTS_PER_LEVEL,
  MAX_LEVEL,
  TRACKS,
  WALL_LIMIT,
  bagTotal,
  emptyBag,
} from '../types';
import { type ApplyResult, applyAction, createGame } from './game';
import { type Rng, nextDie, nextFloat, nextInt } from './rng';
import { rushAutoBandit, rushRoll } from './rush';
import { movableShips, shipTargets, validShipEdges } from './sea/rules';
import { commodityCount } from './build';
import {
  activatableKnights,
  chaseHexes,
  connectedFreeVertices,
  displaceTargets,
  knightCount,
  knightMoves,
  knightSpots,
  promotableKnights,
} from './knights/knights';
import { openRoad } from './knights/progress';
import {
  bankRate,
  canAfford,
  hasBag,
  metropolisOwner,
  pieceCounts,
  piecesLeft,
  plainCities,
  publicPoints,
  touchesOwnRoad,
  validBanditHexes,
  validOutpostVertices,
  validRoadEdges,
  validUpgradeVertices,
} from './rules';

export function newGame(n = 3, mapSize: MapSize = 'standard', seed = 1, targetPoints?: number, quickStart = false): GameState {
  const players = Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));
  return createGame({ mapSize, seed, targetPoints: targetPoints ?? (mapSize === 'standard' ? 10 : 11), ...(quickStart ? { quickStart: true } : {}) }, players);
}

/** Apply an action that is expected to succeed. */
export function must(state: GameState, seat: Seat, action: Action): { state: GameState; events: GameEvent[] } {
  const r = applyAction(state, seat, action);
  if (!r.ok) throw new Error(`expected ok for ${JSON.stringify(action)} by seat ${seat}, got ${r.error}`);
  return { state: r.state, events: r.events };
}

/** Error code of an action that is expected to fail. */
export function err(state: GameState, seat: Seat, action: unknown): string {
  const r = applyAction(state, seat, action as Action);
  if (r.ok) throw new Error(`expected failure for ${JSON.stringify(action)}`);
  return r.error;
}

/** Deep-copy a state and tweak the copy. */
export function edit(state: GameState, fn: (s: GameState) => void): GameState {
  const copy = structuredClone(state);
  fn(copy);
  return copy;
}

export function bag(partial: Partial<ResourceBag>): ResourceBag {
  return { ...emptyBag(), ...partial };
}

export const RICH: ResourceBag = { timber: 20, stone: 20, grain: 20, fiber: 20, ore: 20 };

/** Play the whole setup phase, always taking the first legal spot. */
export function runSetup(state: GameState): GameState {
  let s = state;
  while (s.phase === 'setup') {
    const seat = s.current;
    s = must(s, seat, { type: 'buildOutpost', vertex: validOutpostVertices(s, seat)[0]! }).state;
    s = must(s, seat, { type: 'buildRoad', edge: validRoadEdges(s, seat)[0]! }).state;
  }
  return s;
}

/** An empty board already in the main phase (seat 0, step `actions`, dice already rolled). */
export function blankMain(n = 3, mapSize: MapSize = 'standard', seed = 1, targetPoints?: number, quickStart = false): GameState {
  return edit(newGame(n, mapSize, seed, targetPoints), (s) => {
    s.phase = 'main';
    s.setup = null;
    s.turn = 1;
    s.step = 'actions';
    s.dice = [1, 2];
  });
}

/** Roll for the current seat, searching PRNG states until the dice sum satisfies `want`. */
export function rollUntil(
  state: GameState,
  want: (sum: number) => boolean,
): { state: GameState; events: GameEvent[] } {
  for (let k = 0; k < 2000; k++) {
    const r = must(edit(state, (s) => (s.rng = k)), state.current, { type: 'roll' });
    if (want(r.state.dice![0] + r.state.dice![1])) return r;
  }
  throw new Error('no matching roll found');
}

export function edgeBetween(board: Board, a: number, b: number): number {
  const e = board.edges.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  if (!e) throw new Error(`no edge between ${a} and ${b}`);
  return e.id;
}

/** A simple path of `len` edges that avoids the given vertices. */
export function findPath(
  board: Board,
  len: number,
  avoid: ReadonlySet<number> = new Set(),
): { vertices: number[]; edges: number[] } {
  const path: number[] = [];
  const walk = (v: number): boolean => {
    path.push(v);
    if (path.length === len + 1) return true;
    for (const n of board.vertices[v]!.adjacent) {
      if (avoid.has(n) || path.includes(n)) continue;
      if (walk(n)) return true;
    }
    path.pop();
    return false;
  };
  for (const v of board.vertices) {
    if (avoid.has(v.id)) continue;
    if (walk(v.id)) {
      const edges = path.slice(1).map((p, i) => edgeBetween(board, path[i]!, p));
      return { vertices: path.slice(), edges };
    }
  }
  throw new Error('no path found');
}

export function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** Throws if the state violates a structural invariant. */
export function checkInvariants(s: GameState): void {
  const bad = (msg: string): never => {
    throw new Error(`invariant violated: ${msg}`);
  };
  for (const p of s.players) {
    for (const r of RESOURCES) {
      if (!Number.isInteger(p.resources[r]) || p.resources[r] < 0) bad(`seat ${p.seat} ${r}=${p.resources[r]}`);
    }
    const c = pieceCounts(s, p.seat);
    for (const k of ['road', 'outpost', 'keep'] as const) {
      // knights: a city lost to the barbarians becomes a village even with every village out (rulebook silent)
      const over = k === 'outpost' && s.knights ? PIECE_LIMITS.keep - c.keep : 0;
      if (c[k] > PIECE_LIMITS[k] + over) bad(`seat ${p.seat} has ${c[k]} ${k}`);
    }
    if (p.raidersPlayed < 0) bad('raidersPlayed');
  }
  for (const k in s.buildings) {
    for (const n of s.board.vertices[Number(k)]!.adjacent) if (s.buildings[n]) bad(`distance rule at ${k}`);
  }
  if (s.freeRoads < 0 || s.freeRoads > (s.knights ? 4 : 2)) bad('freeRoads'); // knights: two Road Building cards
  if (s.bandit < 0 || s.bandit >= s.board.hexes.length) bad('bandit');
  if ((s.phase === 'finished') !== (s.winner !== null)) bad('winner/phase mismatch');
  if ((s.phase === 'setup') !== (s.setup !== null)) bad('setup/phase mismatch');
  if (s.rush && s.phase === 'main') {
    const r = s.rush;
    if (s.step !== 'running' && s.step !== 'discard') bad(`rush step ${s.step}`);
    if ((r.banditMover === null) !== (r.banditStep === null)) bad('banditMover/banditStep mismatch');
    if (r.banditMover !== null && (r.banditMover < 0 || r.banditMover >= s.players.length)) bad('banditMover');
    if (r.banditNext < 0 || r.banditNext >= s.players.length) bad('banditNext');
    if (s.stealCandidates.length > 0 ? r.banditStep !== 'steal' || s.stealCandidates.length < 2 : r.banditStep === 'steal') bad('stealCandidates');
    if ((s.step === 'discard') !== (Object.keys(s.discards).length > 0)) bad('discards/step mismatch');
    for (const k in r.offers) if (r.offers[k]!.from !== Number(k)) bad('offer owner');
    for (const k in r.freeRoads) if (r.freeRoads[k]! < 0 || r.freeRoads[k]! > 2) bad('rush freeRoads');
  } else if (s.step === 'steal' ? s.stealCandidates.length < 2 : s.stealCandidates.length !== 0) bad('stealCandidates');
  if (s.sea && (s.step === 'goldPick') !== (Object.keys(s.sea.goldPicks).length > 0)) bad('goldPicks/step mismatch');
  if (s.current < 0 || s.current >= s.players.length) bad('current');
  if (!Number.isInteger(s.rng) || s.rng < 0 || s.rng > 0xffffffff) bad('rng');
  const k = s.knights;
  if (k) {
    // walls and metropolises stand on cities; walls one per city and WALL_LIMIT per seat; levels 0..MAX_LEVEL
    if (new Set(k.walls).size !== k.walls.length) bad('duplicate wall');
    for (const w of k.walls) if (s.buildings[w]?.kind !== 'keep') bad(`wall without a city at ${w}`);
    const metro = TRACKS.map((t) => k.metropolis[t]).filter((v): v is number => v !== null);
    if (new Set(metro).size !== metro.length) bad('two metropolises on one city');
    for (const v of metro) if (s.buildings[v]?.kind !== 'keep') bad(`metropolis without a city at ${v}`);
    for (const p of s.players) {
      if (k.walls.filter((w) => s.buildings[w]?.owner === p.seat).length > WALL_LIMIT) bad(`seat ${p.seat} walls`);
      for (const t of TRACKS) {
        const l = k.levels[p.seat]![t];
        if (!Number.isInteger(l) || l < 0 || l > MAX_LEVEL) bad(`seat ${p.seat} ${t} level ${l}`);
      }
      for (const c of COMMODITIES) {
        const n = k.commodities[p.seat]![c];
        if (!Number.isInteger(n) || n < 0) bad(`seat ${p.seat} ${c}=${n}`);
      }
      // knights: KNIGHTS_PER_LEVEL per level per seat
      for (const level of [1, 2, 3]) {
        const n = Object.values(k.knights).filter((kn) => kn.owner === p.seat && kn.level === level).length;
        if (n > KNIGHTS_PER_LEVEL) bad(`seat ${p.seat} has ${n} level ${level} knights`);
      }
    }
    // knights stand only on vertices without a building
    for (const v in k.knights) {
      const kn = k.knights[v]!;
      if (!s.board.vertices[Number(v)]) bad(`knight off the board at ${v}`);
      if (s.buildings[Number(v)]) bad(`knight on a building at ${v}`);
      if (kn.owner < 0 || kn.owner >= s.players.length) bad(`knight owner ${kn.owner}`);
      if (![1, 2, 3].includes(kn.level)) bad(`knight level ${kn.level}`);
    }
  }
  const total = s.deck.length + s.players.reduce((n, p) => n + p.cards.length + p.newCards.length, 0);
  const max = s.config.mapSize === 'standard' ? 24 : 36; // deck sizes incl. levy
  if (total > max) bad('too many cards in play');
}

/**
 * Knights bookkeeping that only holds in games played from the start (hand-built test states break it): every
 * progress card is in a deck or a hand exactly as often as the box holds it (victory point cards leave on draw),
 * hands are within the limit except the current seat's and a seat about to drop one, and `step`, `pending` and
 * `resume` agree.
 */
export function checkKnightsTotals(s: GameState): void {
  const bad = (msg: string): never => {
    throw new Error(`knights invariant violated: ${msg}`);
  };
  const k = s.knights;
  if (!k) return;
  const seen = new Map<ProgressCard, number>();
  for (const t of TRACKS) for (const c of k.decks[t]) seen.set(c, (seen.get(c) ?? 0) + 1);
  for (const p of s.players) for (const c of k.hands[p.seat]!) seen.set(c, (seen.get(c) ?? 0) + 1);
  let vpLeft = 0;
  for (const t of TRACKS) {
    for (const [card, n] of Object.entries(PROGRESS_DECKS[t]) as [ProgressCard, number][]) {
      const have = seen.get(card) ?? 0;
      if (PROGRESS_VP_CARDS.includes(card)) {
        if (have > n) bad(`${have} ${card}`);
        vpLeft += have;
      } else if (have !== n) bad(`${have} ${card} instead of ${n}`);
    }
  }
  for (const p of s.players) if (k.hands[p.seat]!.some((c) => PROGRESS_VP_CARDS.includes(c))) bad(`VP card in seat ${p.seat}'s hand`);
  const vpTotal = PROGRESS_VP_CARDS.reduce((n, c) => n + (PROGRESS_DECKS[TRACKS.find((t) => PROGRESS_DECKS[t][c])!][c] ?? 0), 0);
  const vpDrawn = s.players.reduce((n, p) => n + k.vp[p.seat]!.cards, 0);
  if (vpLeft + vpDrawn !== vpTotal) bad(`VP cards: ${vpLeft} left + ${vpDrawn} drawn`);
  for (const p of s.players) {
    if (p.seat === s.current && s.phase === 'main') continue;
    const drops = k.pending.filter((x) => x.kind === 'discardProgress' && x.seat === p.seat).length;
    if (k.hands[p.seat]!.length > PROGRESS_HAND_LIMIT + drops) bad(`seat ${p.seat} holds ${k.hands[p.seat]!.length} progress cards`);
  }
  if (s.phase === 'main') {
    if ((s.step === 'pending') !== k.pending.length > 0) bad(`step ${s.step} with ${k.pending.length} pending`);
    if ((k.resume === null) !== (k.pending.length === 0)) bad(`resume ${k.resume} with ${k.pending.length} pending`);
  }
}

const pick = <T>(rng: Rng, items: readonly T[]): T => items[nextInt(rng, items.length)]!;

/** Decree cards `seat` may play right now (empty once it played one this turn / since the last roll). */
function cardPlaysFor(s: GameState, seat: Seat, rng: Rng): Action[] {
  const me = s.players[seat]!;
  const plays: Action[] = [];
  if (me.playedCardThisTurn) return plays;
  const two = (): [Resource, Resource] => [pick(rng, RESOURCES), pick(rng, RESOURCES)];
  // a raider needs a free bandit: in RUSH it is refused while another move is pending
  if (me.cards.includes('raider') && (!s.rush || s.rush.banditMover === null)) plays.push({ type: 'playCard', card: 'raider' });
  if (me.cards.includes('caravan')) plays.push({ type: 'playCard', card: 'caravan' });
  if (me.cards.includes('bounty')) plays.push({ type: 'playCard', card: 'bounty', resources: two() });
  if (me.cards.includes('bargain')) plays.push({ type: 'playCard', card: 'bargain' });
  if (me.cards.includes('levy')) plays.push({ type: 'playCard', card: 'levy', resource: pick(rng, RESOURCES) });
  return plays;
}

/** `count` random cards out of `resources` and `commodities` (knights; commodities empty otherwise). */
function randomGoods(rng: Rng, resources: ResourceBag, commodities: CommodityBag | undefined, count: number): { resources: ResourceBag; commodities: CommodityBag } {
  const have: Record<string, number> = { ...resources, ...(commodities ?? {}) };
  const out = { resources: emptyBag(), commodities: { paper: 0, cloth: 0, coin: 0 } as CommodityBag };
  for (let n = count; n > 0; n--) {
    const x = pick(rng, Object.keys(have).filter((g) => have[g]! > 0));
    have[x]! -= 1;
    if ((RESOURCES as readonly string[]).includes(x)) out.resources[x as Resource] += 1;
    else out.commodities[x as Commodity] += 1;
  }
  return out;
}

/** Someone who still owes cards after a 7 throws away random ones (knights: commodities too). */
function discardMove(s: GameState, rng: Rng): { seat: Seat; action: Action } {
  const who = Number(Object.keys(s.discards)[0]);
  const g = randomGoods(rng, s.players[who]!.resources, s.knights?.commodities[who], s.discards[who]!);
  return { seat: who, action: s.knights ? { type: 'discard', ...g } : { type: 'discard', resources: g.resources } };
}

// ---------- knights bots ----------

/** Answer to the head of `knights.pending`, always legal. */
function knightsPendingMove(s: GameState, rng: Rng): { seat: Seat; action: Action } {
  const k = s.knights!;
  const head = k.pending[0]!;
  const seat = head.seat;
  const answer = (choice: unknown) => ({ seat, action: { type: 'resolve', choice } as Action });
  const fail = (): never => {
    throw new Error(`bot cannot answer ${JSON.stringify(head)}`);
  };
  const some = <T>(xs: readonly T[]): T => (xs.length > 0 ? pick(rng, xs) : fail());
  switch (head.kind) {
    case 'discardProgress':
      return answer({ card: some(k.hands[seat]!) });
    case 'pickDeck': {
      const full = TRACKS.filter((t) => k.decks[t].length > 0);
      return answer({ track: pick(rng, full.length > 0 ? full : TRACKS) });
    }
    case 'aqueduct':
      return answer({ resource: pick(rng, RESOURCES) });
    case 'loseCity':
      return answer({ vertex: some(plainCities(s, seat)) });
    case 'placeMetropolis':
      return answer({ vertex: some(plainCities(s, seat)) });
    case 'takeFromHand':
      return answer(randomGoods(rng, s.players[head.from]!.resources, k.commodities[head.from], head.count));
    case 'giveCards':
    case 'halveHand':
      return answer(randomGoods(rng, s.players[seat]!.resources, k.commodities[seat], head.count));
    case 'giveCommodity':
      return answer({ commodity: some(COMMODITIES.filter((c) => k.commodities[seat]![c] > 0)) });
    case 'removeKnight':
      return answer({ vertex: some(Object.keys(k.knights).map(Number).filter((v) => k.knights[v]!.owner === seat)) });
    case 'placeKnight':
      return answer({ vertex: some(knightSpots(s, seat)) });
    case 'relocateKnight':
      return answer({ vertex: some(connectedFreeVertices(s, seat, head.from)) });
    case 'takeProgress':
      return answer({ card: some(k.hands[head.from]!) });
  }
}

const others = (s: GameState, seat: Seat): Seat[] => s.players.map((p) => p.seat).filter((x) => x !== seat);

/** Legal arguments for playing `card` now (step `actions`), or null when it would be refused. */
function progressArgs(s: GameState, seat: Seat, card: ProgressCard, rng: Rng): ProgressArgs | null {
  const k = s.knights!;
  const fx = k.turnFx;
  const land = s.board.hexes.filter((h) => h.terrain !== 'sea');
  switch (card) {
    case 'inventor': {
      const movable = s.board.hexes.filter((h) => h.number !== null && ![2, 12, 6, 8].includes(h.number)).map((h) => h.id);
      if (movable.length < 2) return null;
      const a = pick(rng, movable);
      return { hexes: [a, pick(rng, movable.filter((h) => h !== a))] };
    }
    case 'crane':
      return fx.crane ? null : {};
    case 'medicine':
      return fx.medicine ? null : {};
    case 'engineer':
    case 'irrigation':
    case 'mining':
    case 'roadwork':
    case 'smith':
    case 'saboteur':
    case 'commander':
    case 'wedding':
      return {};
    case 'harborTrade': {
      const avail = { ...s.players[seat]!.resources };
      const give: Partial<Record<Seat, Resource>> = {};
      for (const r of others(s, seat)) {
        if (commodityCount(s, r) === 0) {
          give[r] = pick(rng, RESOURCES);
          continue;
        }
        const held = RESOURCES.filter((x) => avail[x] > 0);
        if (held.length === 0) continue;
        const x = pick(rng, held);
        avail[x] -= 1;
        give[r] = x;
      }
      return Object.keys(give).length > 0 ? { give } : null;
    }
    case 'masterMerchant': {
      const richer = others(s, seat).filter((r) => publicPoints(s, r) > publicPoints(s, seat));
      return richer.length > 0 ? { seat: pick(rng, richer) } : null;
    }
    case 'merchant': {
      const near = land.filter((h) => h.vertices.some((v) => s.buildings[v]?.owner === seat)).map((h) => h.id);
      return near.length > 0 ? { hex: pick(rng, near) } : null;
    }
    case 'merchantFleet':
      return nextFloat(rng) < 0.5 ? { resource: pick(rng, RESOURCES) } : { commodity: pick(rng, COMMODITIES) };
    case 'resourceMonopoly':
      return { resource: pick(rng, RESOURCES) };
    case 'commodityMonopoly':
      return { commodity: pick(rng, COMMODITIES) };
    case 'judge': {
      if (k.attacks === 0) return null;
      return { hex: pick(rng, land.filter((h) => h.id !== s.bandit).map((h) => h.id)) };
    }
    case 'deserter': {
      const owners = others(s, seat).filter((r) => Object.values(k.knights).some((kn) => kn.owner === r));
      return owners.length > 0 ? { seat: pick(rng, owners) } : null;
    }
    case 'envoy': {
      const open = Object.keys(s.roads).map(Number).filter((e) => openRoad(s, e));
      return open.length > 0 ? { edge: pick(rng, open) } : null;
    }
    case 'intrigue': {
      const targets = Object.keys(k.knights)
        .map(Number)
        .filter((v) => k.knights[v]!.owner !== seat && touchesOwnRoad(s, seat, v));
      return targets.length > 0 ? { vertex: pick(rng, targets) } : null;
    }
    case 'spy':
      return { seat: pick(rng, others(s, seat)) };
    default:
      return null; // alchemy (only before rolling); victory point cards never sit in a hand
  }
}

/** A random legal knights action for the current `seat` in `actions` (knights, improvements, walls, cards); null if none. */
function knightsAction(s: GameState, seat: Seat, rng: Rng): Action | null {
  const k = s.knights!;
  const me = s.players[seat]!;
  const fx = k.turnFx;
  const out: Action[] = [];
  if (knightCount(s, seat, 1) < KNIGHTS_PER_LEVEL && hasBag(me.resources, KNIGHTS_COSTS.knight)) {
    const spots = knightSpots(s, seat);
    if (spots.length) out.push({ type: 'buildKnight', vertex: pick(rng, spots) });
  }
  if (fx.freePromotions > 0 || hasBag(me.resources, KNIGHTS_COSTS.promote)) {
    const up = promotableKnights(s, seat);
    if (up.length) out.push({ type: 'promoteKnight', vertex: pick(rng, up) });
  }
  if (hasBag(me.resources, KNIGHTS_COSTS.activate)) {
    const sleepy = activatableKnights(s, seat);
    if (sleepy.length) out.push({ type: 'activateKnight', vertex: pick(rng, sleepy) });
  }
  for (const v of Object.keys(k.knights).map(Number)) {
    if (k.knights[v]!.owner !== seat) continue;
    const moves = knightMoves(s, seat, v);
    if (moves.length && nextFloat(rng) < 0.3) out.push({ type: 'moveKnight', from: v, to: pick(rng, moves) });
    const targets = displaceTargets(s, seat, v);
    if (targets.length) out.push({ type: 'displaceKnight', from: v, target: pick(rng, targets) });
    const hexes = chaseHexes(s, seat, v);
    if (hexes.length) out.push({ type: 'chaseBandit', from: v, hex: pick(rng, hexes) });
  }
  const anyCity = Object.values(s.buildings).some((b) => b.owner === seat && b.kind === 'keep');
  for (const t of TRACKS) {
    const level = k.levels[seat]![t] + 1;
    const cost = Math.max(0, level - (fx.crane ? 1 : 0));
    const cityOk = level <= 3 ? anyCity : metropolisOwner(s, t) === seat || plainCities(s, seat).length > 0;
    if (level <= MAX_LEVEL && cityOk && k.commodities[seat]![TRACK_COMMODITY[t]] >= cost) out.push({ type: 'improve', track: t });
  }
  const myWalls = k.walls.filter((w) => s.buildings[w]?.owner === seat).length;
  if (myWalls < WALL_LIMIT && (fx.freeWalls > 0 || hasBag(me.resources, KNIGHTS_COSTS.wall))) {
    const bare = Object.keys(s.buildings)
      .map(Number)
      .filter((v) => s.buildings[v]!.owner === seat && s.buildings[v]!.kind === 'keep' && !k.walls.includes(v));
    if (bare.length) out.push({ type: 'buildWall', vertex: pick(rng, bare) });
  }
  for (const card of new Set(k.hands[seat]!)) {
    if (nextFloat(rng) < 0.5) continue;
    const args = progressArgs(s, seat, card, rng);
    if (args) out.push({ type: 'playProgress', card, args });
  }
  for (const c of COMMODITIES) {
    if (k.commodities[seat]![c] >= bankRate(s, seat, c) + 1 && nextFloat(rng) < 0.3) {
      out.push({ type: 'bankTrade', give: c, want: pick(rng, RESOURCES) });
    }
  }
  return out.length ? pick(rng, out) : null;
}

/** A random legal build / buy / trade / card action for `seat` (turn and step checks are the caller's); null when it has none. */
function mainAction(s: GameState, seat: Seat, rng: Rng): Action | null {
  const me = s.players[seat]!;
  const left = piecesLeft(s, seat);
  const free = s.rush ? (s.rush.freeRoads[seat] ?? 0) : s.freeRoads;
  const big: Action[] = [];
  if (canAfford(s, seat, 'outpost')) {
    for (const vertex of validOutpostVertices(s, seat)) big.push({ type: 'buildOutpost', vertex });
  }
  for (const vertex of validUpgradeVertices(s, seat)) {
    if (left.keep > 0 && canAfford(s, seat, 'keep')) big.push({ type: 'upgrade', vertex, to: 'keep' });
  }
  if (big.length) return pick(rng, big);

  const small: Action[] = [...cardPlaysFor(s, seat, rng)];
  if (free > 0 || canAfford(s, seat, 'road')) {
    const edges = validRoadEdges(s, seat);
    const wantRoad = free > 0 || validOutpostVertices(s, seat).length === 0 || nextFloat(rng) < 0.2;
    if (edges.length && wantRoad) small.push({ type: 'buildRoad', edge: pick(rng, edges) });
  }
  if (s.sea) {
    // sea: ships (build one, or sail an open-ended one somewhere else)
    if (canAfford(s, seat, 'ship') && nextFloat(rng) < 0.5) {
      const spots = validShipEdges(s, seat);
      if (spots.length) small.push({ type: 'buildShip', edge: pick(rng, spots) });
    }
    const movable = movableShips(s, seat);
    if (movable.length && nextFloat(rng) < 0.3) {
      const from = pick(rng, movable);
      small.push({ type: 'moveShip', from, to: pick(rng, shipTargets(s, seat, from)) });
    }
  }
  if (s.deck.length && canAfford(s, seat, 'card') && nextFloat(rng) < 0.5) small.push({ type: 'buyCard' });
  const surplus = RESOURCES.filter((r) => me.resources[r] >= bankRate(s, seat, r) + 1);
  if (surplus.length) {
    const give = pick(rng, surplus);
    const want = pick(rng, RESOURCES.filter((r) => r !== give));
    small.push({ type: 'bankTrade', give, want });
  }
  const held = RESOURCES.filter((r) => me.resources[r] > 0);
  if (held.length && nextFloat(rng) < 0.1) {
    const give = pick(rng, held);
    const want = pick(rng, RESOURCES.filter((r) => r !== give));
    small.push({ type: 'offerTrade', give: bag({ [give]: 1 }), want: bag({ [want]: 1 }) });
  }
  return small.length && nextFloat(rng) < 0.7 ? pick(rng, small) : null;
}

/** RUSH: a random legal action by a random seat (the bandit mover's duty included); null when no seat can do anything. */
function rushBotMove(s: GameState, rng: Rng): { seat: Seat; action: Action } | null {
  if (s.step === 'discard') return discardMove(s, rng);
  const r = s.rush!;
  if (r.banditMover !== null && nextFloat(rng) < 0.5) {
    const seat = r.banditMover;
    return r.banditStep === 'steal'
      ? { seat, action: { type: 'steal', victim: pick(rng, s.stealCandidates) } }
      : { seat, action: { type: 'moveBandit', hex: pick(rng, validBanditHexes(s, seat)) } };
  }
  const start = nextInt(rng, s.players.length);
  for (let k = 0; k < s.players.length; k++) {
    const seat = (start + k) % s.players.length;
    const me = s.players[seat]!;
    const mine = r.offers[seat];
    if (mine) {
      // an accepter may have spent the goods since answering: only those still holding them count
      const takers = s.players
        .filter((p) => mine.responses[p.seat] === 'accept' && RESOURCES.every((x) => p.resources[x] >= mine.want[x]))
        .map((p) => p.seat);
      if (takers.length && RESOURCES.every((x) => me.resources[x] >= mine.give[x])) {
        return { seat, action: { type: 'confirmTrade', with: pick(rng, takers) } };
      }
      if (nextFloat(rng) < 0.5) return { seat, action: { type: 'cancelTrade' } };
    } else {
      const open = (Object.values(r.offers) as TradeOffer[]).filter((o) => o.from !== seat && !o.responses[seat]);
      if (open.length && nextFloat(rng) < 0.5) {
        const o = pick(rng, open);
        const can = RESOURCES.every((x) => me.resources[x] >= o.want[x]);
        return { seat, action: { type: 'respondTrade', from: o.from, accept: can && nextFloat(rng) < 0.7 } };
      }
    }
    const action = mainAction(s, seat, rng);
    if (action) return { seat, action };
  }
  return null;
}

/**
 * One random RUSH step: usually a bot action by any seat, now and then a dice tick (random dice) or an
 * auto-bandit move for a mover that ran out of time. Always legal, so the result is always `ok`.
 */
export function rushStep(s: GameState, rng: Rng): ApplyResult {
  if (s.step === 'discard') {
    const m = discardMove(s, rng);
    return applyAction(s, m.seat, m.action);
  }
  const pending = s.rush!.banditMover !== null;
  const roll = nextFloat(rng);
  if (pending && roll < 0.1) return rushAutoBandit(s);
  if (!pending && roll < 0.15) return rushRoll(s, [nextDie(rng), nextDie(rng)]);
  const m = rushBotMove(s, rng);
  if (m) return applyAction(s, m.seat, m.action);
  return pending ? rushAutoBandit(s) : rushRoll(s, [nextDie(rng), nextDie(rng)]);
}

/** A random *legal* move for whoever has to act next (RUSH: for some seat; see `rushStep`). Used by the randomized playthrough tests. */
export function botMove(s: GameState, rng: Rng): { seat: Seat; action: Action } {
  if (s.rush && s.phase === 'main') {
    const m = rushBotMove(s, rng);
    if (!m) throw new Error('rush bot has no legal action');
    return m;
  }
  const seat = s.current;
  const me = s.players[seat]!;
  if (s.phase === 'setup') {
    if (s.setup!.expecting !== 'road') return { seat, action: { type: 'buildOutpost', vertex: pick(rng, validOutpostVertices(s, seat)) } };
    const ships = validShipEdges(s, seat);
    return ships.length > 0 && (validRoadEdges(s, seat).length === 0 || nextFloat(rng) < 0.5)
      ? { seat, action: { type: 'buildShip', edge: pick(rng, ships) } }
      : { seat, action: { type: 'buildRoad', edge: pick(rng, validRoadEdges(s, seat)) } };
  }

  switch (s.step) {
    case 'pending':
      return knightsPendingMove(s, rng);
    case 'roll': {
      const k = s.knights;
      if (k && !k.turnFx.fixedDice && k.hands[seat]!.includes('alchemy') && nextFloat(rng) < 0.3) {
        return { seat, action: { type: 'playProgress', card: 'alchemy', args: { dice: [nextDie(rng), nextDie(rng)] } } };
      }
      const plays = cardPlaysFor(s, seat, rng);
      if (plays.length && nextFloat(rng) < 0.3) return { seat, action: pick(rng, plays) };
      return { seat, action: { type: 'roll' } };
    }
    case 'discard':
      return discardMove(s, rng);
    case 'moveBandit':
      return { seat, action: { type: 'moveBandit', hex: pick(rng, validBanditHexes(s)) } };
    case 'steal':
      return { seat, action: { type: 'steal', victim: pick(rng, s.stealCandidates) } };
    case 'goldPick': {
      // sea: someone owing gold picks takes random resources
      const who = Number(Object.keys(s.sea!.goldPicks)[0]);
      const out = emptyBag();
      for (let n = s.sea!.goldPicks[who]!; n > 0; n--) out[pick(rng, RESOURCES)] += 1;
      return { seat: who, action: { type: 'pickGold', resources: out } };
    }
    case 'actions':
      break;
  }

  // Resolve an open trade completely before doing anything else.
  if (s.trade) {
    const trade = s.trade;
    for (const p of s.players) {
      if (p.seat === seat || trade.responses[p.seat]) continue;
      const can = RESOURCES.every((r) => p.resources[r] >= trade.want[r]);
      return { seat: p.seat, action: { type: 'respondTrade', accept: can && nextFloat(rng) < 0.7 } };
    }
    const takers = s.players.filter((p) => trade.responses[p.seat] === 'accept').map((p) => p.seat);
    const canGive = RESOURCES.every((r) => me.resources[r] >= trade.give[r]);
    if (takers.length && canGive) return { seat, action: { type: 'confirmTrade', with: pick(rng, takers) } };
    return { seat, action: { type: 'cancelTrade' } };
  }

  if (s.knights) {
    const hand = s.knights.hands[seat]!;
    // over the progress card limit the turn cannot end: drop one now and then, and always before ending
    if (hand.length > PROGRESS_HAND_LIMIT && nextFloat(rng) < 0.2) return { seat, action: { type: 'resolve', choice: { card: pick(rng, hand) } } };
    const act = nextFloat(rng) < 0.5 ? knightsAction(s, seat, rng) : null;
    if (act) return { seat, action: act };
    const main = mainAction(s, seat, rng);
    if (main) return { seat, action: main };
    if (hand.length > PROGRESS_HAND_LIMIT) return { seat, action: { type: 'resolve', choice: { card: pick(rng, hand) } } };
    return { seat, action: { type: 'endTurn' } };
  }
  return { seat, action: mainAction(s, seat, rng) ?? { type: 'endTurn' } };
}
