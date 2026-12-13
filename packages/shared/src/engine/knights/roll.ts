// Muhafızlar (Wardens): the roll. The event die resolves first (barbarian ship / gate draws, even on a 7), then
// production (cities on forest, pasture and mine make a commodity) or the 7 (discards; the bandit only after the
// first barbarian attack). Decisions raised on the way go through the pending queue (pending.ts).
import {
  type ActionError,
  BARBARIAN_TRACK,
  EVENT_FACES,
  type EventFace,
  type GameEvent,
  type GameState,
  PROGRESS_HAND_LIMIT,
  type Seat,
  type Track,
  type TurnFx,
} from '../../types';
import { produce, startDiscards } from '../build';
import { resolveAttack } from './barbarians';
import { type Rng, nextInt } from '../rng';
import { drawProgress, waitFor } from './pending';

export { drawProgress };

/** Seats in turn order, the current one first. */
function turnOrder(st: GameState): Seat[] {
  const n = st.players.length;
  return Array.from({ length: n }, (_, i) => (st.current + i) % n);
}

/**
 * The knights `roll` for `seat` with production dice `dice` (the caller applies Alchemy's fixed dice).
 * `event`: the event face sent with the action (untrusted), or undefined to roll it with the PRNG.
 */
export function knightsRollFor(st: GameState, seat: Seat, dice: [number, number], event: unknown, ev: GameEvent[]): ActionError | null {
  let face: EventFace;
  if (event !== undefined) {
    if (typeof event !== 'string' || !(EVENT_FACES as readonly string[]).includes(event)) return 'badAction';
    face = event as EventFace;
  } else {
    const rng: Rng = { s: st.rng };
    face = EVENT_FACES[nextInt(rng, EVENT_FACES.length)]!;
    st.rng = rng.s;
  }
  applyKnightsRoll(st, seat, dice, face, ev);
  return null;
}

/** Resolve a roll: event die, then (once nothing is pending) production or the 7. `dice[0]` is the red die. */
export function applyKnightsRoll(st: GameState, seat: Seat, dice: [number, number], event: EventFace, ev: GameEvent[]): void {
  const k = st.knights!;
  st.dice = dice;
  k.event = event;
  ev.push({ type: 'rolled', seat, dice });
  ev.push({ type: 'eventDie', seat, face: event });
  if (event === 'barbarian') {
    k.barbarian = Math.min(k.barbarian + 1, BARBARIAN_TRACK);
    ev.push({ type: 'barbarianMoved', position: k.barbarian });
    if (k.barbarian >= BARBARIAN_TRACK) {
      // the attack resolves now (before gate draws and production); `loseCity` / `pickDeck` it queues hold
      // production through the `waitFor(st, 'produce')` below
      resolveAttack(st, ev);
    }
  } else {
    for (const s of turnOrder(st)) {
      const level = k.levels[s]![event];
      if (level >= 1 && dice[0] <= level + 1) drawProgress(st, s, event, ev);
    }
  }
  if (!waitFor(st, 'produce')) finishRoll(st, ev);
}

/** Step after a 7's discards: the bandit moves only once the barbarians have attacked. */
export function afterSeven(st: GameState): 'moveBandit' | 'actions' {
  return st.knights!.attacks > 0 ? 'moveBandit' : 'actions';
}

/** The rest of a roll once the event die is settled: the 7, or production and the aqueduct. */
export function finishRoll(st: GameState, ev: GameEvent[]): void {
  const k = st.knights!;
  const sum = st.dice![0] + st.dice![1];
  if (sum === 7) {
    if (!startDiscards(st, undefined, ev)) st.step = afterSeven(st);
    return;
  }
  const paid = produce(st, sum, ev);
  // aqueduct (science 3): a roll that paid a seat no resource and no commodity gives it one resource of its choice
  for (const s of turnOrder(st)) {
    if (k.levels[s]!.science >= 3 && !paid.has(s)) k.pending.push({ seat: s, kind: 'aqueduct' });
  }
  if (!waitFor(st, 'actions')) st.step = 'actions';
}

/** After a `resolve`: once the queue is empty, pick the turn up where it was parked (see pending.ts). */
export function continueTurn(st: GameState, ev: GameEvent[]): void {
  const k = st.knights!;
  if (k.pending.length > 0) return;
  const resume = k.resume;
  k.resume = null;
  if (resume === 'produce') finishRoll(st, ev);
  else st.step = 'actions';
}

export function freshTurnFx(): TurnFx {
  return { crane: false, fleet: null, medicine: false, freeRoads: 0, freeWalls: 0, freePromotions: 0, fixedDice: null };
}

/** Knights checks and cleanup at `endTurn`: the hand must be down to the limit; turn effects end. */
export function knightsEndTurn(st: GameState, seat: Seat): ActionError | null {
  const k = st.knights!;
  if (k.hands[seat]!.length > PROGRESS_HAND_LIMIT) return 'wrongStep';
  k.turnFx = freshTurnFx();
  return null;
}
