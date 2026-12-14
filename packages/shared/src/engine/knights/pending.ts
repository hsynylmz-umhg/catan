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
  COMMODITIES,
  type GameEvent,
  type GameState,
  type KnightsResume,
  PROGRESS_DECKS,
  PROGRESS_HAND_LIMIT,
  PROGRESS_VP_CARDS,
  type ProgressCard,
  type Seat,
  TRACKS,
  type Track,
  type TradeBag,
  bagTotal,
  progressTrack,
} from '../../types';
import { holdsGoods, isCommodity, isResource, moveGoods, parseBag, parseCommodities, pay } from '../build';
import { metropolisOwner, plainCities } from '../rules';
import { placeForDeserter, relocateFor, removeForDeserter } from './knights';

/** Seats in turn order, the current one first. */
export function turnOrder(st: GameState): Seat[] {
  const n = st.players.length;
  return Array.from({ length: n }, (_, i) => (st.current + i) % n);
}

/** If anything is pending, park the turn on `step = 'pending'` until it drains, then go on at `resume`. */
export function waitFor(st: GameState, resume: KnightsResume): boolean {
  const k = st.knights!;
  if (k.pending.length === 0) return false;
  // keep where the turn already resumes: a resolution that queues more must not change it
  k.resume ??= resume;
  st.step = 'pending';
  return true;
}

/**
 * `seat` draws the top card of `track` (nothing when the deck is empty). Victory point cards are revealed and
 * scored at once; others go to the hand. Over the hand limit on someone else's turn the drawer must drop one
 * (`discardProgress`); on its own turn it may keep the extra card until it ends the turn.
 */
export function drawProgress(st: GameState, seat: Seat, track: Track, ev: GameEvent[]): boolean {
  const k = st.knights!;
  const card = k.decks[track].pop();
  if (card === undefined) return false;
  ev.push({ type: 'progressDrawn', seat, track, card });
  if (PROGRESS_VP_CARDS.includes(card)) {
    k.vp[seat]!.cards += 1;
    return true;
  }
  k.hands[seat]!.push(card);
  if (seat !== st.current && k.hands[seat]!.length > PROGRESS_HAND_LIMIT) k.pending.push({ seat, kind: 'discardProgress' });
  return true;
}

export function isProgressCard(x: unknown): x is ProgressCard {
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

/** `{ resources, commodities }` of exactly `count` cards that `seat` holds; null if malformed, 'invalidTarget' if not. */
function chosenGoods(st: GameState, seat: Seat, c: Record<string, unknown>, count: number): TradeBag | ActionError {
  const res = parseBag(c.resources);
  const com = parseCommodities(c.commodities);
  if (!res || !com) return 'badAction';
  const goods = { ...res, ...com };
  if (bagTotal(res) + com.paper + com.cloth + com.coin !== count || !holdsGoods(st, seat, goods)) return 'invalidTarget';
  return goods;
}

/**
 * `seat` (the caller checked it is the head's) answers the head of `pending`, which is then removed. An answer
 * may queue further pendings (Deserter: `removeKnight` → `placeKnight`), handled after the rest of the queue.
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
    case 'pickDeck': {
      const track = c.track;
      if (typeof track !== 'string' || !(TRACKS as readonly string[]).includes(track)) return 'badAction';
      // an empty deck may only be named when every deck is empty
      if (k.decks[track as Track].length === 0 && TRACKS.some((t) => k.decks[t].length > 0)) return 'invalidTarget';
      drawProgress(st, seat, track as Track, ev);
      break;
    }
    case 'loseCity': {
      const v = c.vertex;
      if (typeof v !== 'number' || !Number.isInteger(v)) return 'badAction';
      const b = st.buildings[v];
      if (!b || b.owner !== seat || b.kind !== 'keep' || TRACKS.some((t) => k.metropolis[t] === v)) return 'invalidTarget';
      b.kind = 'outpost';
      k.walls = k.walls.filter((w) => w !== v);
      ev.push({ type: 'cityLost', seat, vertex: v });
      break;
    }
    case 'placeMetropolis': {
      // first to level 4, or level 5 taking it from a holder below 5: on an own city without a metropolis
      const v = c.vertex;
      if (typeof v !== 'number' || !Number.isInteger(v)) return 'badAction';
      if (!plainCities(st, seat).includes(v)) return 'invalidTarget';
      const prev = metropolisOwner(st, head.track);
      k.metropolis[head.track] = v;
      ev.push({ type: 'metropolis', seat, track: head.track, vertex: v, from: prev });
      break;
    }
    case 'giveCommodity': {
      // Commercial Harbour: the rival hands over one commodity of its choice
      const com = c.commodity;
      if (!isCommodity(com)) return 'badAction';
      if (k.commodities[seat]![com] <= 0) return 'invalidTarget';
      k.commodities[seat]![com] -= 1;
      k.commodities[head.to]![com] += 1;
      ev.push({ type: 'cardsMoved', from: seat, to: head.to, count: 1 });
      break;
    }
    case 'takeFromHand': {
      // Master Merchant: exactly `count` cards the rival holds (resources and commodities)
      const goods = chosenGoods(st, head.from, c, head.count);
      if (typeof goods === 'string') return goods;
      moveGoods(st, head.from, seat, goods);
      ev.push({ type: 'cardsMoved', from: head.from, to: seat, count: head.count });
      break;
    }
    case 'giveCards': {
      // Wedding: `count` cards of the giver's choice
      const goods = chosenGoods(st, seat, c, head.count);
      if (typeof goods === 'string') return goods;
      moveGoods(st, seat, head.to, goods);
      ev.push({ type: 'cardsMoved', from: seat, to: head.to, count: head.count });
      break;
    }
    case 'halveHand': {
      // Saboteur: `count` cards of the discarder's choice go back to the bank
      const goods = chosenGoods(st, seat, c, head.count);
      if (typeof goods === 'string') return goods;
      pay(st.players[seat]!.resources, goods);
      for (const x of COMMODITIES) k.commodities[seat]![x] -= goods[x] ?? 0;
      ev.push({ type: 'discarded', seat, count: head.count });
      break;
    }
    case 'takeProgress': {
      // Spy: any card of the rival's hand (victory point cards never sit there)
      if (!isProgressCard(c.card)) return 'badAction';
      const from = k.hands[head.from]!;
      const i = from.indexOf(c.card);
      if (i < 0) return 'invalidTarget';
      from.splice(i, 1);
      k.hands[seat]!.push(c.card);
      ev.push({ type: 'progressTaken', seat, from: head.from, card: c.card });
      break;
    }
    case 'relocateKnight': {
      const e = relocateFor(st, seat, head, c.vertex, ev);
      if (e) return e;
      break;
    }
    case 'removeKnight': {
      const e = removeForDeserter(st, seat, head.for, c.vertex, ev);
      if (e) return e;
      break;
    }
    case 'placeKnight': {
      const e = placeForDeserter(st, seat, head, c.vertex, ev);
      if (e) return e;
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
  if (!choice || typeof choice !== 'object' || Array.isArray(choice)) return 'badAction';
  return dropProgress(st, seat, (choice as { card?: unknown }).card, ev);
}
