// Muhafızlar (Wardens): randomized playthroughs with bots, and what each seat's view may (not) show.
import { describe, expect, it } from 'vitest';
import {
  COMMODITIES,
  type GameEvent,
  type GameState,
  PLAYER_COLORS,
  PROGRESS_DECKS,
  PROGRESS_VP_CARDS,
  type Pending,
  type ProgressCard,
  RESOURCES,
  type Seat,
  TRACKS,
  bagTotal,
  emptyBag,
} from '../../types';
import { applyAction, createGame } from '../game';
import type { Rng } from '../rng';
import { bag, botMove, checkInvariants, checkKnightsTotals, deepFreeze, edit, must } from '../testkit';
import { eventsFor, getView } from '../view';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));
const knightsGame = (n: number, seed: number) =>
  createGame({ mapSize: n > 4 ? 'large' : 'standard', seed, targetPoints: 13, variant: 'knights' }, players(n));

/** Seat whose hand / goods `viewer` may see besides its own (head of a Spy / Master Merchant pending). */
function revealed(s: GameState, viewer: Seat | null, kind: 'takeProgress' | 'takeFromHand'): Seat | null {
  const head = s.knights!.pending[0];
  return s.phase === 'main' && head?.kind === kind && head.seat === viewer ? head.from : null;
}

/**
 * The same game with everything `viewer` may not see changed: deck order, other seats' progress cards,
 * resources and commodities (same counts), and the PRNG.
 */
function scramble(s: GameState, viewer: Seat | null): GameState {
  return edit(s, (x) => {
    const k = x.knights!;
    for (const t of TRACKS) k.decks[t] = k.decks[t].slice().reverse();
    x.rng = (x.rng + 12345) >>> 0;
    const spied = revealed(s, viewer, 'takeProgress');
    const shown = revealed(s, viewer, 'takeFromHand');
    for (const p of x.players) {
      if (p.seat === viewer) continue;
      if (p.seat !== spied) k.hands[p.seat] = k.hands[p.seat]!.map((c): ProgressCard => (c === 'smith' ? 'crane' : 'smith'));
      if (p.seat !== shown) {
        const n = bagTotal(p.resources);
        p.resources = { ...emptyBag(), ore: n };
        const c = k.commodities[p.seat]!;
        k.commodities[p.seat] = { paper: c.paper + c.cloth + c.coin, cloth: 0, coin: 0 };
      }
    }
  });
}

/** Every view of `s` shows counts only for what its seat may not see, and nothing hidden changes it. */
function expectSealedViews(s: GameState): void {
  const k = s.knights!;
  for (let i = -1; i < s.players.length; i++) {
    const viewer = i < 0 ? null : i;
    const v = getView(s, viewer);
    expect(JSON.parse(JSON.stringify(v))).toEqual(v);
    const kv = v.knights!;
    expect(kv).not.toHaveProperty('decks');
    expect(Object.keys(v)).not.toContain('rng');
    for (const t of TRACKS) expect(kv.deckCounts[t]).toBe(k.decks[t].length);
    const spied = revealed(s, viewer, 'takeProgress');
    const shown = revealed(s, viewer, 'takeFromHand');
    for (const p of s.players) {
      const c = k.commodities[p.seat]!;
      expect(kv.handCounts[p.seat]).toBe(k.hands[p.seat]!.length);
      expect(kv.commodityCounts[p.seat]).toBe(c.paper + c.cloth + c.coin);
      expect(kv.hands[p.seat]).toEqual(p.seat === viewer || p.seat === spied ? k.hands[p.seat] : null);
      expect(kv.commodities[p.seat]).toEqual(p.seat === viewer || p.seat === shown ? c : null);
      expect(v.players[p.seat]!.resources).toEqual(p.seat === viewer || p.seat === shown ? p.resources : null);
    }
    expect(getView(scramble(s, viewer), viewer)).toEqual(v);
  }
}

/** Card names in `events` as `seat` receives them: only the drawer / the two Spy seats (VP cards: everyone). */
function expectFilteredEvents(events: GameEvent[], n: number): void {
  for (let i = -1; i < n; i++) {
    const seat = i < 0 ? null : i;
    const mine = eventsFor(events, seat);
    expect(mine).toHaveLength(events.length);
    mine.forEach((e, j) => {
      const orig = events[j]!;
      if (e.type === 'progressDrawn' && orig.type === 'progressDrawn') {
        const open = orig.seat === seat || PROGRESS_VP_CARDS.includes(orig.card!);
        expect(e.card).toBe(open ? orig.card : null);
      } else if (e.type === 'progressTaken' && orig.type === 'progressTaken') {
        expect(e.card).toBe(orig.seat === seat || orig.from === seat ? orig.card : null);
      } else {
        expect(e).toEqual(orig);
      }
    });
  }
}

interface Run {
  state: GameState;
  steps: number;
  events: Set<string>;
  pendings: Set<string>;
  played: Set<string>;
}

/** Random bots play `n` seats until someone wins or `max` steps went by; every step is checked. */
function playKnights(n: number, seed: number, max: number, every = 25): Run {
  const rng: Rng = { s: seed * 7919 + 5 };
  let s = deepFreeze(knightsGame(n, seed));
  const events = new Set<string>();
  const pendings = new Set<string>();
  const played = new Set<string>();
  let steps = 0;
  for (; steps < max && s.phase !== 'finished'; steps++) {
    const m = botMove(s, rng);
    const r = applyAction(s, m.seat, m.action);
    if (!r.ok) throw new Error(`step ${steps} rejected: ${r.error} ${JSON.stringify(m)} (step ${s.step}, pending ${JSON.stringify(s.knights!.pending[0])})`);
    if (s.step === 'pending') pendings.add(s.knights!.pending[0]!.kind);
    s = deepFreeze(r.state);
    for (const e of r.events) {
      events.add(e.type);
      if (e.type === 'progressPlayed') played.add(e.card);
    }
    checkInvariants(s);
    checkKnightsTotals(s);
    if (steps % every === 0 || s.phase === 'finished' || s.step === 'pending') {
      expectSealedViews(s);
      expectFilteredEvents(r.events, n);
    }
  }
  return { state: s, steps, events, pendings, played };
}

describe('knights playthrough', () => {
  it.each([
    [3, 1],
    [3, 2],
    [5, 1],
    [5, 2],
  ])('knights games with random bots finish or run 6000 steps without breaking invariants (%i players, seed %i)', (n, seed) => {
    const run = playKnights(n, seed, 6000);
    expect(run.steps === 6000 || run.state.phase === 'finished').toBe(true);
    if (run.state.phase === 'finished') expect(run.state.winner).not.toBeNull();
    for (const t of ['rolled', 'eventDie', 'built', 'commodityProduced']) expect(run.events).toContain(t);
  });

  it('random bots exercise the whole mode', () => {
    const events = new Set<string>();
    const pendings = new Set<string>();
    const played = new Set<string>();
    for (const [n, seed] of [
      [3, 3],
      [5, 1],
      [4, 4],
      [5, 6],
    ] as const) {
      const run = playKnights(n, seed, 6000, 200);
      run.events.forEach((e) => events.add(e));
      run.pendings.forEach((p) => pendings.add(p));
      run.played.forEach((c) => played.add(c));
    }
    for (const t of [
      'knightBuilt',
      'knightPromoted',
      'knightActivated',
      'knightMoved',
      'improved',
      'wallBuilt',
      'metropolis',
      'barbarianAttack',
      'progressDrawn',
      'progressPlayed',
      'progressDiscarded',
      'gameWon',
    ]) {
      expect(events, t).toContain(t);
    }
    // every kind of decision, and every card that can sit in a hand
    const kinds: Pending['kind'][] = [
      'discardProgress', 'pickDeck', 'aqueduct', 'loseCity', 'placeMetropolis', 'takeFromHand', 'giveCards',
      'giveCommodity', 'removeKnight', 'placeKnight', 'relocateKnight', 'halveHand', 'takeProgress',
    ];
    for (const p of kinds) expect(pendings, p).toContain(p);
    for (const t of TRACKS) {
      for (const c of Object.keys(PROGRESS_DECKS[t]) as ProgressCard[]) if (!PROGRESS_VP_CARDS.includes(c)) expect(played, c).toContain(c);
    }
  });
});

// ---------- views ----------

/** Knights game in the main phase: empty board, seat 0 in `actions`. */
function base(n = 3): GameState {
  return edit(knightsGame(n, 1), (s) => {
    s.phase = 'main';
    s.setup = null;
    s.turn = 5;
    s.current = 0;
    s.step = 'actions';
    s.dice = [1, 2];
  });
}

describe('knights views', () => {
  it('views never leak decks or other hands', () => {
    const s0 = edit(base(), (s) => {
      const k = s.knights!;
      k.hands[0] = ['spy', 'crane'];
      k.hands[1] = ['smith', 'merchant', 'judge'];
      k.hands[2] = ['wedding'];
      k.commodities[1] = { paper: 1, cloth: 2, coin: 0 };
      k.commodities[2] = { paper: 0, cloth: 0, coin: 3 };
      s.players[1]!.resources = bag({ ore: 2 });
    });
    expectSealedViews(s0);
    const v = getView(s0, 0);
    expect(v.knights!.hands).toEqual({ 0: ['spy', 'crane'], 1: null, 2: null });
    expect(v.knights!.handCounts).toEqual({ 0: 2, 1: 3, 2: 1 });
    expect(v.knights!.commodities).toEqual({ 0: { paper: 0, cloth: 0, coin: 0 }, 1: null, 2: null });
    expect(v.knights!.commodityCounts).toEqual({ 0: 0, 1: 3, 2: 3 });
    expect(v.knights!.deckCounts).toEqual({ science: 18, trade: 18, politics: 18 });
    expect(JSON.stringify(getView(s0, null))).not.toMatch(/"(smith|judge|wedding|spy|crane)"[,\]]/);

    // Spy: only the player choosing sees the rival's progress cards, until it took one
    const spy = must(s0, 0, { type: 'playProgress', card: 'spy', args: { seat: 1 } });
    expectSealedViews(spy.state);
    expect(getView(spy.state, 0).knights!.hands[1]).toEqual(['smith', 'merchant', 'judge']);
    expect(getView(spy.state, 2).knights!.hands[1]).toBeNull();
    const took = must(spy.state, 0, { type: 'resolve', choice: { card: 'judge' } });
    expect(getView(took.state, 0).knights!.hands[1]).toBeNull();
    expect(took.events).toContainEqual({ type: 'progressTaken', seat: 0, from: 1, card: 'judge' });
    expect(eventsFor(took.events, 2)).toContainEqual({ type: 'progressTaken', seat: 0, from: 1, card: null });
    expect(eventsFor(took.events, 1)).toContainEqual({ type: 'progressTaken', seat: 0, from: 1, card: 'judge' });
    expect(eventsFor(took.events, null)).toContainEqual({ type: 'progressTaken', seat: 0, from: 1, card: null });

    // Master Merchant: the player choosing sees the rival's resources and commodities
    const mm = edit(s0, (s) => {
      s.knights!.pending = [{ seat: 0, kind: 'takeFromHand', from: 1, count: 2 }];
      s.knights!.resume = 'actions';
      s.step = 'pending';
    });
    expectSealedViews(mm);
    expect(getView(mm, 0).knights!.commodities[1]).toEqual({ paper: 1, cloth: 2, coin: 0 });
    expect(getView(mm, 2).knights!.commodities[1]).toBeNull();
    expect(getView(mm, 1).knights!.commodities[0]).toBeNull();
  });

  it('a drawn card is named to the drawer only, a victory point card to everyone', () => {
    const ev: GameEvent[] = [
      { type: 'progressDrawn', seat: 1, track: 'science', card: 'smith' },
      { type: 'progressDrawn', seat: 2, track: 'politics', card: 'constitution' },
      { type: 'rolled', seat: 0, dice: [1, 2] },
    ];
    expect(eventsFor(ev, 1)).toEqual(ev);
    expect(eventsFor(ev, 0)).toEqual([{ ...ev[0], card: null }, ev[1], ev[2]]);
    expect(eventsFor(ev, null)).toEqual([{ ...ev[0], card: null }, ev[1], ev[2]]);
    expect(ev[0]).toMatchObject({ card: 'smith' }); // the input is not changed
    expectFilteredEvents(ev, 3);
  });

  it('resources and commodities keep their counts in every view', () => {
    const s0 = edit(base(), (s) => {
      for (const p of s.players) for (const r of RESOURCES) p.resources[r] = p.seat + 1;
      for (const p of s.players) for (const c of COMMODITIES) s.knights!.commodities[p.seat]![c] = p.seat;
    });
    const v = getView(s0, 2);
    expect(v.players.map((p) => p.resourceCount)).toEqual([5, 10, 15]);
    expect(v.knights!.commodityCounts).toEqual({ 0: 0, 1: 3, 2: 6 });
  });
});
