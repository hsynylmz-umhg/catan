// Muhafızlar (Wardens): playing progress cards, and the science deck.
//
// Framework: only the current seat plays, a card from its own hand, in `actions` (Alchemy only in `roll`, before
// rolling); any number per turn, also the turn it was drawn. The played card goes under its own deck. Victory
// point cards (`printing`, `constitution`) never reach a hand: pending.ts `drawProgress` reveals and scores them.
//
// Card contract (trade and politics decks follow): a handler checks everything before it changes anything and
// returns the error, or applies the card and returns null. The framework then takes the card from the hand, puts it
// under its deck and logs `progressPlayed` ahead of the handler's events. A handler that queues pendings parks the
// turn with `waitFor(st, 'actions')`.
import {
  type ActionError,
  type GameEvent,
  type GameState,
  type ProgressArgs,
  type ProgressCard,
  type Resource,
  type Seat,
  type Terrain,
  progressTrack,
} from '../../types';
import { piecesLeft } from '../rules';
import { isProgressCard } from './pending';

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

/** Handlers per card; trade and politics cards are added with their decks. */
const PLAYS: Partial<Record<ProgressCard, Play>> = { ...SCIENCE };
