import {
  type Action,
  type ActionError,
  type DecreeCard,
  type GameConfig,
  type GameEvent,
  type GameState,
  KNIGHTS_TARGETS,
  type MapSize,
  RUSH_DISCARD_OVER,
  RUSH_INTERVALS,
  type ResourceBag,
  type RushConfig,
  type Seat,
  TERRAIN_RESOURCE,
  bagTotal,
  emptyBag,
  variantOf,
} from '../types';
import { generateBoard } from './board';
import {
  bankTradeFor,
  buildOutpostFor,
  buildRoadFor,
  buyCardFor,
  checkWin,
  cloneState,
  confirmFor,
  discardFor,
  gain,
  isSeat,
  makeOffer,
  moveBanditFor,
  playCardFor,
  produce,
  startDiscards,
  respondFor,
  seatsFrom,
  stealFor,
  upgradeFor,
} from './build';
import { type Rng, nextDie, seedToState, shuffle } from './rng';
import { applyRush, initialRush } from './rush';
import { mapHidden, setupPieceSpotOk, setupRoadSpotOk, setupVertexOk } from './rules';
import { initialKnights } from './knights/setup';
import { roundTwoKeep, setupKeep } from './knights/setupRules';
import { buildWallFor, improveFor } from './knights/improve';
import {
  activateKnightFor,
  buildKnightFor,
  chaseBanditFor,
  displaceKnightFor,
  moveKnightFor,
  promoteKnightFor,
} from './knights/knights';
import { dropOwnProgress, resolveFor } from './knights/pending';
import { playProgressFor } from './knights/progress';
import { afterSeven, continueTurn, knightsEndTurn, knightsRollFor } from './knights/roll';
import { generateSeaBoard } from './sea/maps';
import {
  buildShipFor,
  endSeaTurn,
  initialSea,
  isSeaHex,
  islandBonusFor,
  moveShipFor,
  movePirateFor,
  owedGold,
  pickGoldFor,
  setupShipFor,
} from './sea/sea';

export type ApplyResult =
  | { ok: true; state: GameState; events: GameEvent[] }
  | { ok: false; error: ActionError };

export const DECK_COUNTS: Record<MapSize, Record<DecreeCard, number>> = {
  // Official decks: 25 cards (3–4 players) and 34 (5–6).
  // shortcut: Bargain has no copies but stays in the code, remove its type and state once old saves no longer matter.
  standard: { raider: 14, caravan: 2, bounty: 2, bargain: 0, glory: 5, levy: 2 },
  large: { raider: 20, caravan: 3, bounty: 3, bargain: 0, glory: 5, levy: 3 },
};

const MAX_PLAYERS: Record<MapSize, number> = { standard: 4, large: 6 };

const ACTION_TYPES: readonly string[] = [
  'roll',
  'discard',
  'moveBandit',
  'steal',
  'buildRoad',
  'buildOutpost',
  'buildShip',
  'moveShip',
  'pickGold',
  'upgrade',
  'buyCard',
  'playCard',
  'bankTrade',
  'offerTrade',
  'respondTrade',
  'confirmTrade',
  'cancelTrade',
  'endTurn',
  'resolve',
  'improve',
  'buildWall',
  'buildKnight',
  'promoteKnight',
  'activateKnight',
  'moveKnight',
  'displaceKnight',
  'chaseBandit',
  'playProgress',
];

/** Actions that exist only in knights (`badAction` elsewhere). */
const KNIGHTS_ONLY: readonly string[] = [
  'resolve',
  'improve',
  'buildWall',
  'buildKnight',
  'promoteKnight',
  'activateKnight',
  'moveKnight',
  'displaceKnight',
  'chaseBandit',
  'playProgress',
];

// ---------- createGame ----------

/** New game in setup phase. players.length must be 2..4 (standard) or 2..6 (large). Throws on invalid input. */
export function createGame(config: GameConfig, players: { name: string; color: string }[]): GameState {
  if (!config || typeof config !== 'object') throw new Error('invalid config');
  const { mapSize, targetPoints, seed } = config;
  if (mapSize !== 'standard' && mapSize !== 'large') throw new Error(`invalid map size: ${String(mapSize)}`);
  const variant = variantOf(config);
  if (variant !== 'classic' && variant !== 'rush' && variant !== 'sea' && variant !== 'knights') throw new Error('unsupported variant');
  const [minTarget, maxTarget] = variant === 'sea' ? [10, 16] : variant === 'knights' ? KNIGHTS_TARGETS : [8, 14];
  if (!Number.isInteger(targetPoints) || targetPoints < minTarget || targetPoints > maxTarget) {
    throw new Error(`targetPoints must be an integer in ${minTarget}..${maxTarget}`);
  }
  if (typeof seed !== 'number' || !Number.isFinite(seed)) throw new Error('seed must be a finite number');
  if (!Array.isArray(players) || players.length < 2 || players.length > MAX_PLAYERS[mapSize]) {
    throw new Error(`player count must be 2..${MAX_PLAYERS[mapSize]} for a ${mapSize} map`);
  }
  for (const p of players) {
    if (!p || typeof p.name !== 'string' || typeof p.color !== 'string') throw new Error('invalid player');
  }

  let rush: RushConfig | undefined;
  if (variant === 'rush') {
    const r = config.rush;
    if (
      !r || typeof r !== 'object' ||
      !(RUSH_INTERVALS as readonly number[]).includes(r.intervalSec) ||
      !(RUSH_DISCARD_OVER as readonly number[]).includes(r.discardOver)
    ) {
      throw new Error('invalid rush config');
    }
    rush = { intervalSec: r.intervalSec, discardOver: r.discardOver };
  }

  const board = variant === 'sea' ? generateSeaBoard(mapSize, seed) : generateBoard(mapSize, seed);
  // Separate stream from the board's so generateBoard(size, seed) alone reproduces state.board.
  const rng: Rng = { s: (seedToState(seed) ^ 0x9e3779b9) >>> 0 };
  // knights: no decree deck (progress cards replace it)
  const pool: DecreeCard[] = [];
  if (variant !== 'knights') {
    for (const card of Object.keys(DECK_COUNTS[mapSize]) as DecreeCard[]) {
      for (let i = 0; i < DECK_COUNTS[mapSize][card]; i++) pool.push(card);
    }
  }
  const deck = shuffle(rng, pool);
  const knights = variant === 'knights' ? initialKnights(players.length, rng) : undefined;
  const barren = board.hexes.find((h) => h.terrain === 'barren');

  return {
    config: {
      mapSize,
      targetPoints,
      seed,
      // knights uses its own (official) setup: quick start never applies
      quickStart: config.quickStart === true && variant !== 'knights',
      ...(config.hidden === true ? { hidden: true } : {}),
      ...(variant === 'rush' ? { variant, rush } : variant === 'sea' || variant === 'knights' ? { variant } : {}),
    },
    board,
    players: players.map((p, seat) => ({
      seat,
      name: p.name,
      color: p.color,
      resources: emptyBag(),
      cards: [],
      newCards: [],
      raidersPlayed: 0,
      playedCardThisTurn: false,
      })),
    phase: 'setup',
    current: 0,
    turn: 0,
    setup: { round: 1, expecting: 'outpost', lastVertex: null, roadsLeft: 1, lastRoad: null },
    step: 'roll',
    dice: null,
    buildings: {},
    roads: {},
    bandit: barren ? barren.id : 0,
    stealCandidates: [],
    discards: {},
    freeRoads: 0,
    bargainActive: false,
    trade: null,
    deck,
    longestRoute: { owner: null, length: 0 },
    strongestGuard: { owner: null, count: 0 },
    winner: null,
    rng: rng.s,
    ...(variant === 'sea' ? { sea: initialSea(players.length) } : {}),
    ...(knights ? { knights } : {}),
  };
}

// ---------- small utilities ----------

const fail = (error: ActionError): ApplyResult => ({ ok: false, error });

// ---------- bandit ----------

/** Step to return to once a bandit move is fully resolved: `roll` if the dice were not rolled yet this turn. */
function afterBanditStep(st: GameState): 'roll' | 'actions' {
  return st.dice === null ? 'roll' : 'actions';
}

// ---------- setup phase ----------

function applySetup(st: GameState, seat: Seat, action: Action, ev: GameEvent[]): ActionError | null {
  if (action.type !== 'buildOutpost' && action.type !== 'buildRoad' && action.type !== 'buildShip') return 'wrongPhase';
  if (seat !== st.current) return 'notYourTurn';
  const setup = st.setup!;
  const n = st.players.length;

  if (action.type === 'buildOutpost') {
    if (setup.expecting !== 'outpost' && setup.expecting !== 'keep') return 'wrongStep';
    const v = action.vertex;
    if (!setupVertexOk(st, seat, v)) return 'invalidLocation';
    const kind = setup.expecting === 'keep' ? 'keep' : 'outpost';
    const keepPlan = setupKeep(st.config);
    const per = kind === 'keep' ? keepPlan.per : 1;
    st.buildings[v] = { owner: seat, kind };
    ev.push({ type: 'built', seat, kind, vertex: v });
    if (setup.round === 2) {
      const got: Partial<ResourceBag> = {};
      for (const h of st.board.vertices[v]!.hexes) {
        const res = TERRAIN_RESOURCE[st.board.hexes[h]!.terrain];
        if (res) got[res] = (got[res] ?? 0) + per;
      }
      if (bagTotal(got) > 0) {
        gain(st.players[seat]!.resources, got);
        // Gizli: the kinds would give the hidden tiles away, so only the count is public
        ev.push(mapHidden(st) ? { type: 'startingGoods', seat, count: bagTotal(got) } : { type: 'produced', gains: { [seat]: got } });
      }
    }
    setup.expecting = 'road';
    setup.lastVertex = v;
    setup.roadsLeft = kind === 'keep' ? keepPlan.roads : 1;
    setup.lastRoad = null;
    return null;
  }

  if (setup.expecting !== 'road') return 'wrongStep';
  const e = action.edge;
  if (action.type === 'buildShip') {
    // sea: a ship instead of the road, at a coastal building
    const err = setupShipFor(st, seat, e, ev);
    if (err) return err;
  } else {
    if (!setupRoadSpotOk(st, e)) return 'invalidLocation';
    st.roads[e] = seat;
    ev.push({ type: 'built', seat, kind: 'road', edge: e });
  }
  setup.roadsLeft = (setup.roadsLeft ?? 1) - 1;
  if (setup.roadsLeft > 0) {
    setup.lastRoad = e; // quick start: the second road may continue from this one
    // safety net: if no spot is left, end this seat's setup turn instead of locking the room
    if (st.board.edges.some((x) => setupPieceSpotOk(st, x.id))) return null;
  }
  setup.lastVertex = null;
  setup.lastRoad = null;
  setup.roadsLeft = 1;
  if (setup.round === 1) {
    if (st.current < n - 1) st.current += 1;
    else setup.round = 2; // snake: the last seat places twice in a row
  } else if (st.current > 0) {
    st.current -= 1;
  } else if (variantOf(st.config) === 'rush') {
    // RUSH: no turns from here on; `current` stays 0 and means nothing.
    st.phase = 'main';
    st.setup = null;
    st.current = 0;
    st.step = 'running';
    st.dice = null;
    st.rush = initialRush();
    return null;
  } else {
    st.phase = 'main';
    st.setup = null;
    st.current = 0;
    st.turn = 1;
    st.step = 'roll';
    st.dice = null;
    ev.push({ type: 'turnStarted', seat: 0, turn: 1 });
    return null;
  }
  setup.expecting = setup.round === 2 && roundTwoKeep(st.config) ? 'keep' : 'outpost';
  return null;
}

// ---------- main phase ----------

function applyMain(st: GameState, seat: Seat, action: Action, ev: GameEvent[]): ActionError | null {
  const me = st.players[seat]!;

  // Knights: a pending decision blocks everything; only its seat may act, and only with `resolve`.
  if (st.step === 'pending') {
    const head = st.knights?.pending[0];
    if (!head || seat !== head.seat) return 'notYourTurn';
    if (action.type !== 'resolve') return 'wrongStep';
    const e = resolveFor(st, seat, action.choice, ev);
    if (e) return e;
    continueTurn(st, ev);
    return null;
  }

  // The only action open to non-current players.
  if (action.type === 'respondTrade') {
    if (seat === st.current) return 'invalidTrade';
    if (!st.trade) return 'noOpenTrade';
    return respondFor(st, seat, st.trade, action.accept);
  }

  // After a 7 every seat that owes cards discards, in any order; nothing else happens until they all did.
  if (action.type === 'discard') {
    if (st.step !== 'discard') return 'wrongStep';
    const e = discardFor(st, seat, action.resources, ev, action.commodities);
    if (e) return e;
    if (Object.keys(st.discards).length === 0) st.step = st.knights ? afterSeven(st) : 'moveBandit';
    return null;
  }
  if (st.step === 'discard') return 'wrongStep';

  // Sea: after a gold field produced every seat owing picks chooses, in any order; the turn waits for them.
  if (action.type === 'pickGold') {
    if (st.step !== 'goldPick') return 'wrongStep';
    const e = pickGoldFor(st, seat, action.resources, ev);
    if (e) return e;
    if (Object.keys(st.sea!.goldPicks).length === 0) st.step = 'actions';
    return null;
  }
  if (st.step === 'goldPick') return 'wrongStep';

  if (seat !== st.current) return 'notYourTurn';

  switch (action.type) {
    case 'roll': {
      if (st.step !== 'roll') return 'wrongStep';
      let dice: [number, number];
      const fixed = st.knights?.turnFx.fixedDice;
      if (fixed) {
        dice = [fixed[0], fixed[1]]; // knights Alchemy: production dice chosen before the roll
      } else if (action.dice !== undefined) {
        // Supplied by the server: crypto RNG, or physical dice entered by the host in tabletop mode.
        const d = action.dice as unknown;
        if (!Array.isArray(d) || d.length !== 2 || !d.every((x) => Number.isInteger(x) && x >= 1 && x <= 6)) return 'badAction';
        dice = [d[0], d[1]];
      } else {
        const rng: Rng = { s: st.rng };
        dice = [nextDie(rng), nextDie(rng)];
        st.rng = rng.s;
      }
      if (st.knights) return knightsRollFor(st, seat, dice, action.event, ev);
      st.dice = dice;
      ev.push({ type: 'rolled', seat, dice });
      const sum = dice[0] + dice[1];
      if (sum === 7) {
        if (!startDiscards(st, undefined, ev)) st.step = 'moveBandit';
        return null;
      }
      produce(st, sum, ev);
      st.step = owedGold(st, sum, ev) ? 'goldPick' : 'actions';
      return null;
    }

    case 'moveBandit': {
      if (st.step !== 'moveBandit') return 'wrongStep';
      // sea: a sea hex takes the pirate, a land hex the bandit
      const e = st.sea && isSeaHex(st, action.hex) ? movePirateFor(st, seat, action.hex, ev) : moveBanditFor(st, seat, action.hex, ev);
      if (e) return e;
      st.step = st.stealCandidates.length > 0 ? 'steal' : afterBanditStep(st);
      return null;
    }

    case 'steal': {
      if (st.step !== 'steal') return 'wrongStep';
      const e = stealFor(st, seat, action.victim, ev);
      if (e) return e;
      st.step = afterBanditStep(st);
      return null;
    }

    case 'buildRoad':
      if (st.step !== 'actions') return 'wrongStep';
      return buildRoadFor(st, seat, action.edge, ev);

    case 'buildOutpost': {
      if (st.step !== 'actions') return 'wrongStep';
      const e = buildOutpostFor(st, seat, action.vertex, ev);
      if (!e) islandBonusFor(st, seat, action.vertex, ev);
      return e;
    }

    case 'buildShip':
      if (st.step !== 'actions') return 'wrongStep';
      return buildShipFor(st, seat, action.edge, ev);

    case 'moveShip':
      if (st.step !== 'actions') return 'wrongStep';
      return moveShipFor(st, seat, action.from, action.to, ev);

    case 'upgrade':
      if (st.step !== 'actions') return 'wrongStep';
      return upgradeFor(st, seat, action.vertex, action.to ?? 'keep', ev);

    case 'buyCard':
      if (st.step !== 'actions') return 'wrongStep';
      return buyCardFor(st, seat, ev);

    case 'playCard':
      if (st.step !== 'roll' && st.step !== 'actions') return 'wrongStep';
      return playCardFor(st, seat, action, ev);

    case 'bankTrade':
      if (st.step !== 'actions') return 'wrongStep';
      return bankTradeFor(st, seat, action.give, action.want, ev);

    case 'offerTrade': {
      if (st.step !== 'actions') return 'wrongStep';
      const offer = makeOffer(st, seat, action.give, action.want);
      if (typeof offer === 'string') return offer;
      st.trade = offer;
      ev.push({ type: 'tradeOffered', seat });
      return null;
    }

    case 'confirmTrade': {
      if (st.step !== 'actions') return 'wrongStep';
      if (!st.trade) return 'noOpenTrade';
      const e = confirmFor(st, st.trade, action.with, ev);
      if (e) return e;
      st.trade = null;
      return null;
    }

    case 'cancelTrade': {
      if (!st.trade) return 'noOpenTrade';
      st.trade = null;
      ev.push({ type: 'tradeCancelled', seat });
      return null;
    }

    case 'improve':
      if (st.step !== 'actions') return 'wrongStep';
      return improveFor(st, seat, action.track, ev);

    case 'buildWall':
      if (st.step !== 'actions') return 'wrongStep';
      return buildWallFor(st, seat, action.vertex, ev);

    case 'buildKnight':
      if (st.step !== 'actions') return 'wrongStep';
      return buildKnightFor(st, seat, action.vertex, ev);

    case 'promoteKnight':
      if (st.step !== 'actions') return 'wrongStep';
      return promoteKnightFor(st, seat, action.vertex, ev);

    case 'activateKnight':
      if (st.step !== 'actions') return 'wrongStep';
      return activateKnightFor(st, seat, action.vertex, ev);

    case 'moveKnight':
      if (st.step !== 'actions') return 'wrongStep';
      return moveKnightFor(st, seat, action.from, action.to, ev);

    case 'displaceKnight':
      if (st.step !== 'actions') return 'wrongStep';
      return displaceKnightFor(st, seat, action.from, action.target, ev);

    case 'chaseBandit':
      if (st.step !== 'actions') return 'wrongStep';
      return chaseBanditFor(st, seat, action.from, action.hex, ev);

    case 'playProgress':
      return playProgressFor(st, seat, action.card, action.args, ev);

    case 'resolve':
      // knights, nothing pending: the current seat drops a progress card while over the hand limit
      if (st.step !== 'actions') return 'wrongStep';
      return dropOwnProgress(st, seat, action.choice, ev);

    case 'endTurn': {
      if (st.step !== 'actions') return 'wrongStep';
      if (st.knights) {
        const e = knightsEndTurn(st, seat);
        if (e) return e;
      }
      if (st.trade) {
        st.trade = null;
        ev.push({ type: 'tradeCancelled', seat });
      }
      me.cards.push(...me.newCards);
      me.newCards = [];
      me.playedCardThisTurn = false;
      st.bargainActive = false;
      st.freeRoads = 0;
      endSeaTurn(st);
      st.stealCandidates = [];
      st.dice = null; // "not rolled yet this turn" — a raider played before rolling returns to `roll`
      st.current = (st.current + 1) % st.players.length;
      st.turn += 1;
      st.step = 'roll';
      ev.push({ type: 'turnStarted', seat: st.current, turn: st.turn });
      return null;
    }
  }
  return 'badAction';
}

// ---------- applyAction ----------

function apply(state: GameState, seat: Seat, action: Action): ApplyResult {
  if (!action || typeof action !== 'object' || !ACTION_TYPES.includes((action as { type: string }).type)) {
    return fail('badAction');
  }
  if (!isSeat(state, seat)) return fail('notYourTurn');
  if (state.phase === 'finished') return fail('wrongPhase');
  const t = (action as { type: string }).type;
  if ((t === 'buildShip' || t === 'moveShip' || t === 'pickGold') && !state.sea) return fail('badAction');
  if ((t === 'buyCard' || t === 'playCard') && state.knights) return fail('badAction'); // no decrees in knights
  if (KNIGHTS_ONLY.includes(t) && !state.knights) return fail('badAction');
  const st = cloneState(state);
  const ev: GameEvent[] = [];
  const rush = st.phase === 'main' && st.rush !== undefined;
  const err =
    st.phase === 'setup' ? applySetup(st, seat, action, ev) : rush ? applyRush(st, seat, action, ev) : applyMain(st, seat, action, ev);
  if (err) return fail(err);
  checkWin(st, rush ? seatsFrom(st, seat) : [st.current], ev);
  return { ok: true, state: st, events: ev };
}

/** Validate + apply one action for a seat. Never throws for bad player input and never mutates `state`. */
export function applyAction(state: GameState, seat: Seat, action: Action): ApplyResult {
  try {
    return apply(state, seat, action);
  } catch {
    return fail('badAction');
  }
}
