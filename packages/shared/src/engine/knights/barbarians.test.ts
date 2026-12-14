import { describe, expect, it } from 'vitest';
import { type GameState, PLAYER_COLORS, type Seat } from '../../types';
import { createGame } from '../game';
import { checkInvariants, edit, err, must } from '../testkit';
import { piecesLeft } from '../rules';
import { waitFor } from './pending';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));

/** Knights game, seat 0 to roll, ship one step from landing, empty board. */
function base(n = 3): GameState {
  const mapSize = n > 4 ? 'large' : 'standard';
  return edit(createGame({ mapSize, seed: 1, targetPoints: 13, variant: 'knights' }, players(n)), (s) => {
    s.phase = 'main';
    s.setup = null;
    s.turn = 1;
    s.current = 0;
    s.step = 'roll';
    s.dice = null;
    s.knights!.barbarian = 6;
  });
}

/** Distinct vertices far from any roll of 7 (dice below sum to 2: nothing produces on those). */
const verts = (s: GameState, count: number) => {
  const out: number[] = [];
  for (const v of s.board.vertices) {
    if (out.some((o) => o === v.id || s.board.vertices[o]!.adjacent.includes(v.id))) continue;
    out.push(v.id);
    if (out.length === count) break;
  }
  return out;
};

const city = (s: GameState, v: number, owner: Seat) => void (s.buildings[v] = { owner, kind: 'keep' });
const knight = (s: GameState, v: number, owner: Seat, level: 1 | 2 | 3, active = true) =>
  void (s.knights!.knights[v] = { owner, level, active, activatedTurn: null, promotedTurn: null });
/** Roll a barbarian face with dice that pay nothing (1+1, no hex numbered 2 in play). */
const attack = (s: GameState) => must(s, 0, { type: 'roll', dice: [1, 1], event: 'barbarian' });

describe('barbarian attack', () => {
  it('attack with no knights and no cities changes nothing', () => {
    const r = attack(base());
    const k = r.state.knights!;
    expect(k.barbarian).toBe(0);
    expect(k.attacks).toBe(1);
    expect(k.pending).toEqual([]);
    expect(k.vp[0]).toEqual({ saviour: 0, cards: 0 });
    expect(r.events).toContainEqual({ type: 'barbarianAttack', strength: 0, defense: 0, won: true, losers: [], saviour: null });
    expect(r.state.step).toBe('actions');
  });

  it('defenders win on a tie and the single top defender becomes saviour', () => {
    const [a, b, c] = verts(base(), 3) as [number, number, number];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      city(s, b, 1);
      knight(s, c, 2, 2); // strength 2, defence 2
    });
    const r = attack(s0);
    expect(r.state.knights!.vp[2]).toEqual({ saviour: 1, cards: 0 });
    expect(r.state.knights!.pending).toEqual([]);
    expect(r.events).toContainEqual({ type: 'barbarianAttack', strength: 2, defense: 2, won: true, losers: [], saviour: 2 });
    checkInvariants(r.state);
  });

  it('saviour cards run out after six (eight with five or six players)', () => {
    for (const [n, cap] of [[3, 6], [5, 8]] as const) {
      const b0 = base(n);
      const [v] = verts(b0, 1) as [number];
      const s0 = edit(b0, (s) => {
        s.knights!.vp[1]!.saviour = cap - 1;
        knight(s, v, 2, 1);
      });
      const r1 = attack(s0);
      expect(r1.state.knights!.vp[2]!.saviour).toBe(1); // the last card goes
      const s1 = edit(s0, (s) => {
        s.knights!.vp[1]!.saviour = cap;
      });
      const r2 = attack(s1);
      expect(r2.state.knights!.vp[2]!.saviour).toBe(0); // all out: nobody
      expect(r2.events).toContainEqual(expect.objectContaining({ type: 'barbarianAttack', saviour: null, won: true }));
    }
  });

  it('tied top defenders each pick a deck', () => {
    const [a, b, c] = verts(base(), 3) as [number, number, number];
    const s0 = edit(base(), (s) => {
      knight(s, a, 1, 2);
      knight(s, b, 2, 2);
      knight(s, c, 0, 1);
    });
    const r = attack(s0);
    expect(r.state.step).toBe('pending');
    expect(r.state.knights!.pending).toEqual([
      { seat: 1, kind: 'pickDeck' },
      { seat: 2, kind: 'pickDeck' },
    ]);
    expect(r.state.knights!.resume).toBe('produce');
    expect(err(r.state, 2, { type: 'resolve', choice: { track: 'trade' } })).toBe('notYourTurn');
    const top1 = r.state.knights!.decks.trade.at(-1)!;
    const r1 = must(r.state, 1, { type: 'resolve', choice: { track: 'trade' } });
    expect(r1.events).toContainEqual(expect.objectContaining({ type: 'progressDrawn', seat: 1, track: 'trade', card: top1 }));
    expect(r1.state.knights!.pending).toEqual([{ seat: 2, kind: 'pickDeck' }]);
    const r2 = must(r1.state, 2, { type: 'resolve', choice: { track: 'science' } });
    expect(r2.state.step).toBe('actions');
    expect(r2.state.knights!.pending).toEqual([]);
    checkInvariants(r2.state);
  });

  it('everyone at zero loses a city when barbarians win', () => {
    const [a, b, c, d] = verts(base(), 4) as [number, number, number, number];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      city(s, b, 1);
      city(s, c, 2);
      knight(s, d, 2, 1); // seat 2 defends alone: not lowest
      s.knights!.walls = [a];
    });
    const r = attack(s0);
    expect(r.events).toContainEqual({ type: 'barbarianAttack', strength: 3, defense: 1, won: false, losers: [0, 1], saviour: null });
    expect(r.state.knights!.pending).toEqual([
      { seat: 0, kind: 'loseCity' },
      { seat: 1, kind: 'loseCity' },
    ]);
    expect(r.state.step).toBe('pending');
    expect(r.state.knights!.attacks).toBe(1);
    expect(err(r.state, 0, { type: 'resolve', choice: { vertex: b } })).toBe('invalidTarget');
    const r1 = must(r.state, 0, { type: 'resolve', choice: { vertex: a } });
    expect(r1.state.buildings[a]).toEqual({ owner: 0, kind: 'outpost' });
    expect(r1.events).toContainEqual({ type: 'cityLost', seat: 0, vertex: a });
    const r2 = must(r1.state, 1, { type: 'resolve', choice: { vertex: b } });
    expect(r2.state.buildings[b]!.kind).toBe('outpost');
    expect(r2.state.buildings[c]!.kind).toBe('keep');
    expect(r2.state.step).toBe('actions'); // production resumed and finished
    checkInvariants(r2.state);
  });

  it('a metropolis city counts once: two plain cities + one metropolis = strength 3 (rulebook example)', () => {
    const [a, b, c, d] = verts(base(), 4) as [number, number, number, number];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      city(s, b, 1);
      city(s, c, 1);
      s.knights!.metropolis.politics = a;
      s.knights!.levels[0]!.politics = 4;
      knight(s, d, 2, 3); // defence 3 holds against strength 3
    });
    const r = attack(s0);
    expect(r.events).toContainEqual({ type: 'barbarianAttack', strength: 3, defense: 3, won: true, losers: [], saviour: 2 });
    expect(r.state.knights!.pending).toEqual([]);
    checkInvariants(r.state);
  });

  it('a player with only metropolises is spared', () => {
    const [a, b, c] = verts(base(), 3) as [number, number, number];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      city(s, b, 1);
      city(s, c, 1);
      s.knights!.metropolis.trade = a;
      s.knights!.levels[0]!.trade = 4;
    });
    const r = attack(s0);
    // strength: 3 cities (the metropolis city counts once); seat 0 has only a metropolis city, so only seat 1 is hit
    expect(r.events).toContainEqual({ type: 'barbarianAttack', strength: 3, defense: 0, won: false, losers: [1], saviour: null });
    expect(r.state.knights!.pending).toEqual([{ seat: 1, kind: 'loseCity' }]);
    expect(err(r.state, 1, { type: 'resolve', choice: { vertex: a } })).toBe('invalidTarget');
    const r1 = must(r.state, 1, { type: 'resolve', choice: { vertex: b } });
    expect(r1.state.buildings[a]!.kind).toBe('keep');
    expect(r1.state.knights!.metropolis.trade).toBe(a);
  });

  it('a lost city loses its wall', () => {
    const [a] = verts(base(), 1) as [number];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      s.knights!.walls = [a];
    });
    const r = attack(s0);
    const r1 = must(r.state, 0, { type: 'resolve', choice: { vertex: a } });
    expect(r1.state.knights!.walls).toEqual([]);
    expect(r1.state.buildings[a]!.kind).toBe('outpost');
  });

  it('a city lost with every village already on the board still becomes a village (rulebook silent)', () => {
    const vs = verts(base(), 7);
    const [a, ...rest] = vs as [number, ...number[]];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      for (const v of rest.slice(0, 5)) s.buildings[v] = { owner: 0, kind: 'outpost' };
      s.players[0]!.resources = { timber: 9, stone: 9, grain: 9, fiber: 9, ore: 9 };
    });
    const r = must(attack(s0).state, 0, { type: 'resolve', choice: { vertex: a } });
    expect(r.state.buildings[a]!.kind).toBe('outpost');
    checkInvariants(r.state); // six villages are allowed only because a city became one
    expect(piecesLeft(r.state, 0)).toMatchObject({ outpost: 0, keep: 4 });
    const v = r.state.board.vertices.find((x) => x.id === rest[5]!)!;
    expect(r.state.players[0]!.resources.timber).toBe(9);
    // no village piece left: none can be built (and none is shown as left), but a city can be rebuilt
    const main = edit(r.state, (s) => {
      s.roads[v.edges[0]!] = 0;
    });
    expect(err(main, 0, { type: 'buildOutpost', vertex: v.id })).toBe('noPiecesLeft');
    expect(must(main, 0, { type: 'upgrade', vertex: rest[0]!, to: 'keep' }).state.buildings[rest[0]!]!.kind).toBe('keep');
  });

  it('all knights go inactive and the bandit wakes after the first attack', () => {
    const [a, b] = verts(base(), 2) as [number, number];
    const s0 = edit(base(), (s) => {
      knight(s, a, 0, 3);
      knight(s, b, 1, 1, false);
    });
    const r = attack(s0);
    expect(Object.values(r.state.knights!.knights).map((x) => x.active)).toEqual([false, false]);
    expect(r.state.knights!.barbarian).toBe(0);
    expect(r.state.step).toBe('actions');
    // the next seat's seven, on the real post-attack state, moves the bandit
    const next = must(r.state, 0, { type: 'endTurn' });
    const r7 = must(next.state, 1, { type: 'roll', dice: [3, 4], event: 'trade' });
    expect(r7.state.step).toBe('moveBandit');
    checkInvariants(r7.state);
  });

  it('barbarians win while every player holds only metropolises: nobody loses a city', () => {
    const [a, b] = verts(base(), 2) as [number, number];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      city(s, b, 1);
      s.knights!.metropolis.trade = a;
      s.knights!.metropolis.science = b;
    });
    const r = attack(s0);
    expect(r.events).toContainEqual({ type: 'barbarianAttack', strength: 2, defense: 0, won: false, losers: [], saviour: null });
    expect(r.state.knights!.pending).toEqual([]);
    expect(r.state.step).toBe('actions');
  });

  it('a tie still gives deck picks once the saviour cards ran out', () => {
    const [a, b] = verts(base(), 2) as [number, number];
    const s0 = edit(base(), (s) => {
      s.knights!.vp[0]!.saviour = 6;
      knight(s, a, 1, 1);
      knight(s, b, 2, 1);
    });
    const r = attack(s0);
    expect(r.state.knights!.pending).toEqual([
      { seat: 1, kind: 'pickDeck' },
      { seat: 2, kind: 'pickDeck' },
    ]);
  });

  it('a deck pick names a non-empty deck unless every deck is empty', () => {
    const s0 = edit(base(), (s) => {
      s.step = 'pending';
      s.knights!.resume = 'actions';
      s.knights!.pending.push({ seat: 0, kind: 'pickDeck' });
      s.knights!.decks.trade = [];
    });
    expect(err(s0, 0, { type: 'resolve', choice: { track: 'trade' } })).toBe('invalidTarget');
    const empty = edit(s0, (s) => {
      s.knights!.decks.politics = [];
      s.knights!.decks.science = [];
    });
    const r = must(empty, 0, { type: 'resolve', choice: { track: 'trade' } });
    expect(r.state.knights!.hands[0]).toEqual([]);
    expect(r.events.some((e) => e.type === 'progressDrawn')).toBe(false);
    expect(r.state.knights!.pending).toEqual([]);
    expect(r.state.step).toBe('actions');
  });

  it('a city to lose must be an own city', () => {
    const [a, b] = verts(base(), 2) as [number, number];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      s.buildings[b] = { owner: 0, kind: 'outpost' };
    });
    const r = attack(s0);
    expect(err(r.state, 0, { type: 'resolve', choice: { vertex: b } })).toBe('invalidTarget');
    const empty = s0.board.vertices.find((v) => !s0.buildings[v.id])!.id;
    expect(err(r.state, 0, { type: 'resolve', choice: { vertex: empty } })).toBe('invalidTarget');
    expect(err(r.state, 0, { type: 'resolve', choice: { vertex: 1.5 } })).toBe('badAction');
  });

  it('a resolution that queues more pending keeps the resume point', () => {
    const s0 = edit(base(), (s) => {
      s.knights!.pending.push({ seat: 0, kind: 'aqueduct' });
      s.knights!.resume = 'produce';
    });
    expect(waitFor(s0, 'actions')).toBe(true);
    expect(s0.knights!.resume).toBe('produce');
  });

  it('a resolve answer that is an array is rejected', () => {
    const s0 = edit(base(), (s) => {
      s.step = 'pending';
      s.knights!.pending.push({ seat: 0, kind: 'pickDeck' });
    });
    expect(err(s0, 0, { type: 'resolve', choice: [] })).toBe('badAction');
    expect(err(s0, 0, { type: 'resolve', choice: { track: 'bogus' } })).toBe('badAction');
    const s1 = edit(base(), (s) => {
      s.step = 'actions';
      s.knights!.hands[0] = ['merchant', 'merchant', 'merchant', 'merchant', 'merchant'];
    });
    expect(err(s1, 0, { type: 'resolve', choice: ['merchant'] })).toBe('badAction');
  });
});
