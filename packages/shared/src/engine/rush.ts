// RUSH variant: no turns. Every seat acts whenever it likes; a pending discard locks everyone else.
// The server rolls the dice on a clock (`rushRoll`) and moves the bandit for a mover who runs out of
// time (`rushAutoBandit`). Both are pure, like `applyAction`.
import {
  type Action,
  type ActionError,
  type GameEvent,
  type GameState,
  type RushState,
  type Seat,
  bagTotal,
  discardCount,
} from '../types';
import type { ApplyResult } from './game';
import {
  bankTradeFor,
  buildOutpostFor,
  buildRoadFor,
  buyCardFor,
  checkWin,
  cloneState,
  confirmFor,
  discardFor,
  isSeat,
  makeOffer,
  moveBanditFor,
  playCardFor,
  produce,
  respondFor,
  seatsFrom,
  stealFor,
  upgradeFor,
} from './build';
import { type Rng, nextInt } from './rng';
import type { Situation } from './rules';

/** Rush state at the moment setup ends. */
export function initialRush(): RushState {
  return { rolls: 0, banditNext: 0, banditMover: null, banditStep: null, offers: {}, freeRoads: {}, bargain: [] };
}

/** The dice clock stops while someone discards or while the bandit waits for its mover. */
export function rushPaused(s: Situation): boolean {
  return s.step === 'discard' || (s.rush?.banditMover ?? null) !== null;
}

/** After `moveBandit`/`steal`: wait for a victim choice, or the move is over. */
function afterBandit(r: RushState, st: GameState): void {
  if (st.stealCandidates.length > 0) {
    r.banditStep = 'steal';
  } else {
    r.banditMover = null;
    r.banditStep = null;
  }
}

/** Main-phase action in a rush game. `seat` is any seat; `current` is ignored. */
export function applyRush(st: GameState, seat: Seat, action: Action, ev: GameEvent[]): ActionError | null {
  const r = st.rush!;
  if (st.step === 'discard') {
    // Only seats that still owe cards may act, and only by discarding.
    if ((st.discards[seat] ?? 0) <= 0 || action.type !== 'discard') return 'locked';
    const e = discardFor(st, seat, action.resources, ev);
    if (e) return e;
    if (Object.keys(st.discards).length === 0) st.step = 'running'; // a bandit mover, if any, still waits
    return null;
  }
  if (st.step !== 'running') return 'wrongStep';

  switch (action.type) {
    case 'buildRoad':
      return buildRoadFor(st, seat, action.edge, ev);
    case 'buildOutpost':
      return buildOutpostFor(st, seat, action.vertex, ev);
    case 'upgrade':
      return upgradeFor(st, seat, action.vertex, action.to ?? 'keep', ev);
    case 'buyCard':
      return buyCardFor(st, seat, ev);
    case 'bankTrade':
      return bankTradeFor(st, seat, action.give, action.want, ev);
    case 'playCard':
      return playCardFor(st, seat, action, ev);
    case 'discard':
      return 'wrongStep';

    case 'moveBandit': {
      if (r.banditMover === null) return 'wrongStep';
      if (r.banditMover !== seat) return 'notYourTurn';
      if (r.banditStep !== 'moveBandit') return 'wrongStep';
      const e = moveBanditFor(st, seat, action.hex, ev);
      if (e) return e;
      afterBandit(r, st);
      return null;
    }
    case 'steal': {
      if (r.banditMover === null) return 'wrongStep';
      if (r.banditMover !== seat) return 'notYourTurn';
      if (r.banditStep !== 'steal') return 'wrongStep';
      const e = stealFor(st, seat, action.victim, ev);
      if (e) return e;
      afterBandit(r, st);
      return null;
    }

    case 'offerTrade': {
      const offer = makeOffer(st, seat, action.give, action.want);
      if (typeof offer === 'string') return offer;
      r.offers[seat] = offer; // replaces this seat's earlier offer
      ev.push({ type: 'tradeOffered', seat });
      return null;
    }
    case 'respondTrade': {
      const from = action.from;
      if (!isSeat(st, from)) return 'badAction';
      if (from === seat) return 'invalidTrade';
      const offer = r.offers[from];
      if (!offer) return 'noOpenTrade';
      return respondFor(st, seat, offer, action.accept);
    }
    case 'confirmTrade': {
      const offer = r.offers[seat];
      if (!offer) return 'noOpenTrade';
      const e = confirmFor(st, offer, action.with, ev);
      if (e) return e;
      delete r.offers[seat];
      return null;
    }
    case 'cancelTrade': {
      if (!r.offers[seat]) return 'noOpenTrade';
      delete r.offers[seat];
      ev.push({ type: 'tradeCancelled', seat });
      return null;
    }

    default:
      return 'badAction'; // roll / endTurn have no meaning in rush
  }
}

const fail = (error: ActionError): ApplyResult => ({ ok: false, error });

function isDie(x: unknown): x is number {
  return typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 6;
}

/**
 * One tick of the RUSH dice clock (dice from the server's crypto RNG). Everyone produces at once; a 7 asks
 * for discards over `rush.discardOver` and hands the bandit to the next seat in the rotation.
 * Refused (`wrongStep`) while discarding or while a bandit move is pending.
 */
export function rushRoll(state: GameState, dice: [number, number]): ApplyResult {
  try {
    if (!Array.isArray(dice) || dice.length !== 2 || !isDie(dice[0]) || !isDie(dice[1])) return fail('badAction');
    if (state.phase !== 'main' || !state.rush) return fail('wrongPhase');
    if (state.step !== 'running' || state.rush.banditMover !== null) return fail('wrongStep');
    const st = cloneState(state);
    const r = st.rush!;
    const ev: GameEvent[] = [];
    const d: [number, number] = [dice[0], dice[1]];
    st.dice = d;
    r.rolls += 1;
    st.turn = r.rolls;
    ev.push({ type: 'rolled', seat: -1, dice: d });
    // cards bought since the last roll become playable; the one-card limit, bargain and caravan roads reset
    for (const p of st.players) {
      p.cards.push(...p.newCards);
      p.newCards = [];
      p.playedCardThisTurn = false;
    }
    r.bargain = [];
    r.freeRoads = {};
    const sum = d[0] + d[1];
    if (sum === 7) {
      const over = st.config.rush?.discardOver ?? 9;
      const counts: Record<Seat, number> = {};
      for (const p of st.players) {
        const n = discardCount(bagTotal(p.resources), over);
        if (n > 0) counts[p.seat] = n;
      }
      st.discards = counts;
      if (Object.keys(counts).length > 0) {
        ev.push({ type: 'mustDiscard', counts: { ...counts } });
        st.step = 'discard';
      }
      const mover = r.banditNext;
      r.banditMover = mover;
      r.banditStep = 'moveBandit';
      r.banditNext = (mover + 1) % st.players.length;
      ev.push({ type: 'banditTurn', seat: mover });
    } else {
      produce(st, sum, ev);
    }
    checkWin(st, seatsFrom(st, null), ev);
    return { ok: true, state: st, events: ev };
  } catch {
    return fail('badAction');
  }
}

/**
 * The bandit mover ran out of time: the engine moves the bandit to a random legal hex and, if a victim
 * choice is needed, steals from a random candidate (engine PRNG). `wrongStep` when no move is pending
 * or while seats still discard.
 */
export function rushAutoBandit(state: GameState): ApplyResult {
  try {
    if (state.phase !== 'main' || !state.rush) return fail('wrongPhase');
    const mover = state.rush.banditMover;
    if (mover === null || state.step !== 'running') return fail('wrongStep');
    const st = cloneState(state);
    const r = st.rush!;
    const ev: GameEvent[] = [];
    const rng: Rng = { s: st.rng };
    if (r.banditStep === 'moveBandit') {
      const hexes = st.board.hexes.filter((h) => h.id !== st.bandit).map((h) => h.id);
      const hex = hexes[nextInt(rng, hexes.length)]!;
      st.rng = rng.s;
      const e = moveBanditFor(st, mover, hex, ev);
      if (e) return fail(e);
      rng.s = st.rng;
    }
    if (st.stealCandidates.length > 0) {
      const victim = st.stealCandidates[nextInt(rng, st.stealCandidates.length)]!;
      st.rng = rng.s;
      const e = stealFor(st, mover, victim, ev);
      if (e) return fail(e);
    }
    r.banditMover = null;
    r.banditStep = null;
    checkWin(st, seatsFrom(st, mover), ev);
    return { ok: true, state: st, events: ev };
  } catch {
    return fail('badAction');
  }
}
