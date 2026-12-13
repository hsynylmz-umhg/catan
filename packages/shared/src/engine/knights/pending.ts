// Muhafızlar (Wardens): the pending-decision queue (`knights.pending`) and the `resolve` answers.
//
// Flow contract (for every knights module):
//  - Whatever needs a seat's choice pushes a `Pending` and then calls `waitFor(st, resume)`, where `resume` is
//    where the turn goes once the queue is empty: `'produce'` (the rest of a roll — only roll.ts uses it) or
//    `'actions'`. While the queue is non-empty `step === 'pending'` and only its head seat may act, with `resolve`.
//  - game.ts answers the head with `resolveFor`, then calls roll.ts `continueTurn`, which picks the turn up at
//    `resume` once the queue has drained. A resolution may push further pendings; they are handled first.
import {
  type ActionError,
  type GameEvent,
  type GameState,
  type KnightsResume,
  PROGRESS_DECKS,
  PROGRESS_HAND_LIMIT,
  type ProgressCard,
  type Seat,
  TRACKS,
  progressTrack,
} from '../../types';
import { isResource } from '../build';

/** If anything is pending, park the turn on `step = 'pending'` until it drains, then go on at `resume`. */
export function waitFor(st: GameState, resume: KnightsResume): boolean {
  const k = st.knights!;
  if (k.pending.length === 0) return false;
  k.resume = resume;
  st.step = 'pending';
  return true;
}

function isProgressCard(x: unknown): x is ProgressCard {
  return typeof x === 'string' && TRACKS.some((t) => Object.prototype.hasOwnProperty.call(PROGRESS_DECKS[t], x));
}

/** `seat` puts `card` from its hand under its deck (hand over the limit). */
function dropProgress(st: GameState, seat: Seat, card: unknown, ev: GameEvent[]): ActionError | null {
  if (!isProgressCard(card)) return 'badAction';
  const k = st.knights!;
  const hand = k.hands[seat]!;
  const i = hand.indexOf(card);
  if (i < 0) return 'invalidTarget';
  hand.splice(i, 1);
  k.decks[progressTrack(card)].unshift(card); // top = last element, so the bottom is index 0
  ev.push({ type: 'progressDiscarded', seat });
  return null;
}

/**
 * `seat` (the caller checked it is the head's) answers the head of `pending`, which is then removed.
 * Kinds without a handler yet answer `badAction`.
 */
export function resolveFor(st: GameState, seat: Seat, choice: unknown, ev: GameEvent[]): ActionError | null {
  const k = st.knights!;
  const head = k.pending[0]!;
  if (!choice || typeof choice !== 'object' || Array.isArray(choice)) return 'badAction';
  const c = choice as Record<string, unknown>;
  switch (head.kind) {
    case 'discardProgress': {
      const e = dropProgress(st, seat, c.card, ev);
      if (e) return e;
      break;
    }
    case 'aqueduct': {
      if (!isResource(c.resource)) return 'badAction';
      st.players[seat]!.resources[c.resource] += 1;
      ev.push({ type: 'aqueduct', seat, resource: c.resource });
      break;
    }
    default:
      return 'badAction';
  }
  k.pending.shift();
  return null;
}

/**
 * On its own turn a seat may hold more than PROGRESS_HAND_LIMIT cards but cannot end the turn so; with nothing
 * pending it drops one with `resolve { card }` (the caller checked turn and step).
 */
export function dropOwnProgress(st: GameState, seat: Seat, choice: unknown, ev: GameEvent[]): ActionError | null {
  if (st.knights!.hands[seat]!.length <= PROGRESS_HAND_LIMIT) return 'wrongStep';
  if (!choice || typeof choice !== 'object') return 'badAction';
  return dropProgress(st, seat, (choice as { card?: unknown }).card, ev);
}
