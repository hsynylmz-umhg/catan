import { describe, expect, it } from 'vitest';
import {
  type Action,
  type GameState,
  PLAYER_COLORS,
  type ProgressArgs,
  type ProgressCard,
  type Seat,
  type Terrain,
} from '../../types';
import { createGame } from '../game';
import { canAfford, publicPoints } from '../rules';
import { bag, checkInvariants, edgeBetween, edit, err, findPath, must } from '../testkit';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));

/** Knights game in the main phase: empty board, seat 0 in `actions`, turn 5. */
function base(n = 3): GameState {
  return edit(createGame({ mapSize: 'standard', seed: 1, targetPoints: 13, variant: 'knights' }, players(n)), (s) => {
    s.phase = 'main';
    s.setup = null;
    s.turn = 5;
    s.current = 0;
    s.step = 'actions';
    s.dice = [1, 2];
  });
}

/** `base` with `cards` in seat 0's hand. */
const holding = (cards: ProgressCard[], fn: (s: GameState) => void = () => {}) =>
  edit(base(), (s) => {
    s.knights!.hands[0] = [...cards];
    fn(s);
  });

const play = (card: ProgressCard, args?: ProgressArgs): Action => ({ type: 'playProgress', card, ...(args ? { args } : {}) });

/** A vertex touching exactly one land hex, of `terrain` (and no other hex of it). */
function lonelyVertex(s: GameState, terrain: Terrain): { vertex: number; hex: number } {
  for (const h of s.board.hexes) {
    if (h.terrain !== terrain) continue;
    for (const v of h.vertices) {
      const others = s.board.vertices[v]!.hexes.filter((x) => x !== h.id);
      if (others.every((x) => s.board.hexes[x]!.terrain !== terrain)) return { vertex: v, hex: h.id };
    }
  }
  throw new Error(`no ${terrain}`);
}

describe('progress cards: framework', () => {
  it('progress cards go to the bottom of their deck', () => {
    const s0 = holding(['crane', 'engineer'], (s) => (s.knights!.decks.science = ['mining', 'smith']));
    const r = must(s0, 0, play('crane'));
    expect(r.state.knights!.hands[0]).toEqual(['engineer']);
    expect(r.state.knights!.decks.science).toEqual(['crane', 'mining', 'smith']); // top = last element
    expect(r.events[0]).toEqual({ type: 'progressPlayed', seat: 0, card: 'crane' });
    // any number per turn
    const r2 = must(r.state, 0, play('engineer'));
    expect(r2.state.knights!.decks.science).toEqual(['engineer', 'crane', 'mining', 'smith']);
    expect(r2.state.knights!.hands[0]).toEqual([]);
    checkInvariants(r2.state);
  });

  it('only the current seat plays, a card from its own hand', () => {
    const s0 = holding(['crane'], (s) => (s.knights!.hands[1] = ['crane']));
    expect(err(s0, 1, play('crane'))).toBe('notYourTurn');
    expect(err(s0, 0, play('engineer'))).toBe('noSuchCard');
    expect(err(s0, 0, { type: 'playProgress', card: 'dragon' })).toBe('badAction');
    // printing is never in a hand
    expect(err(s0, 0, play('printing'))).toBe('noSuchCard');
    // only in knights
    const classic = edit(createGame({ mapSize: 'standard', seed: 1, targetPoints: 10 }, players(3)), (s) => {
      s.phase = 'main';
      s.setup = null;
      s.turn = 1;
      s.step = 'actions';
    });
    expect(err(classic, 0, play('crane'))).toBe('badAction');
    // not while a decision is pending
    const pending = edit(s0, (s) => {
      s.knights!.pending = [{ seat: 1, kind: 'aqueduct' }];
      s.knights!.resume = 'actions';
      s.step = 'pending';
    });
    expect(err(pending, 0, play('crane'))).toBe('notYourTurn');
  });

  it('alchemy only before rolling', () => {
    // alchemy needs the roll step; every other card needs actions
    expect(err(holding(['alchemy']), 0, play('alchemy', { dice: [2, 3] }))).toBe('wrongStep');
    const pre = holding(['alchemy', 'crane'], (s) => {
      s.step = 'roll';
      s.dice = null;
    });
    expect(err(pre, 0, play('crane'))).toBe('wrongStep');
    expect(must(pre, 0, play('alchemy', { dice: [2, 3] })).state.step).toBe('roll');
  });

  it('victory point cards reveal on draw and do not count toward the hand limit', () => {
    // seat 1 holds 4 cards and draws printing on seat 0's science gate
    const s0 = edit(base(), (s) => {
      const k = s.knights!;
      s.step = 'roll';
      s.dice = null;
      k.hands[1] = ['crane', 'smith', 'medicine', 'mining'];
      k.levels[1]!.science = 1;
      k.decks.science.push('printing');
    });
    const before = publicPoints(s0, 1);
    const r = must(s0, 0, { type: 'roll', dice: [1, 3], event: 'science' });
    const k = r.state.knights!;
    expect(r.events).toContainEqual({ type: 'progressDrawn', seat: 1, track: 'science', card: 'printing' });
    expect(k.vp[1]!.cards).toBe(1);
    expect(publicPoints(r.state, 1)).toBe(before + 1);
    expect(k.hands[1]).toEqual(['crane', 'smith', 'medicine', 'mining']);
    expect(k.pending).toEqual([]);
    expect(r.state.step).toBe('actions');
    // the constitution likewise
    const c = edit(s0, (s) => {
      s.knights!.levels[1]!.politics = 1;
      s.knights!.decks.politics.push('constitution');
    });
    const rc = must(c, 0, { type: 'roll', dice: [1, 3], event: 'politics' });
    expect(rc.state.knights!.vp[1]!.cards).toBe(1);
    expect(rc.state.knights!.hands[1]).toHaveLength(4);
    expect(rc.state.knights!.pending).toEqual([]);
  });
});

describe('progress cards: science', () => {
  it('science: alchemy fixes the production dice for the roll', () => {
    const pre = holding(['alchemy', 'alchemy'], (s) => {
      s.step = 'roll';
      s.dice = null;
    });
    const r = must(pre, 0, play('alchemy', { dice: [4, 3] }));
    expect(r.state.knights!.turnFx.fixedDice).toEqual([4, 3]);
    expect(r.state.knights!.hands[0]).toEqual(['alchemy']);
    // a second alchemy before rolling would change nothing
    expect(err(r.state, 0, play('alchemy', { dice: [1, 1] }))).toBe('invalidTarget');
    const rolled = must(r.state, 0, { type: 'roll', dice: [1, 1], event: 'barbarian' });
    expect(rolled.state.dice).toEqual([4, 3]);
    // the dice are two values 1..6
    for (const dice of [undefined, [0, 3], [7, 1], [2.5, 3], [1], [1, 2, 3], 'xx'] as unknown[]) {
      expect(err(pre, 0, { type: 'playProgress', card: 'alchemy', args: { dice } })).toBe('badAction');
    }
    expect(err(pre, 0, { type: 'playProgress', card: 'alchemy' })).toBe('badAction');
  });

  it('science: inventor swaps two number tokens other than 2, 12, 6 and 8', () => {
    const s0 = holding(['inventor']);
    const hexes = s0.board.hexes;
    const free = hexes.filter((h) => h.number !== null && ![2, 12, 6, 8].includes(h.number));
    const a = free[0]!;
    const b = free.find((h) => h.number !== a.number)!;
    const banned = hexes.find((h) => h.number === 6)!;
    const barren = hexes.find((h) => h.number === null)!;
    // the bandit's hex may be swapped too
    const withBandit = edit(s0, (s) => (s.bandit = a.id));
    const r = must(withBandit, 0, play('inventor', { hexes: [a.id, b.id] }));
    expect(r.state.board.hexes[a.id]!.number).toBe(b.number);
    expect(r.state.board.hexes[b.id]!.number).toBe(a.number);
    expect(r.state.board.hexes[a.id]!.vertices).toEqual(a.vertices);
    expect(r.events).toContainEqual({ type: 'numbersSwapped', seat: 0, hexes: [a.id, b.id] });
    // the state before is untouched (the board is shared between states)
    expect(withBandit.board.hexes[a.id]!.number).toBe(a.number);
    expect(withBandit.board.hexes[b.id]!.number).toBe(b.number);
    checkInvariants(r.state);
    // never 2, 12, 6 or 8; two different numbered hexes
    expect(err(s0, 0, play('inventor', { hexes: [a.id, banned.id] }))).toBe('invalidTarget');
    expect(err(s0, 0, play('inventor', { hexes: [a.id, barren.id] }))).toBe('invalidTarget');
    expect(err(s0, 0, play('inventor', { hexes: [a.id, a.id] }))).toBe('invalidTarget');
    expect(err(s0, 0, play('inventor', { hexes: [a.id, 999] }))).toBe('badAction');
    expect(err(s0, 0, play('inventor'))).toBe('badAction');
  });

  it('science: crane makes the next improvement one commodity cheaper, and two cranes do not stack', () => {
    const v = lonelyVertex(base(), 'field').vertex;
    const s0 = holding(['crane', 'crane'], (s) => {
      s.buildings[v] = { owner: 0, kind: 'keep' };
      s.knights!.levels[0]!.science = 1;
      s.knights!.commodities[0]!.paper = 1;
    });
    const r = must(s0, 0, play('crane'));
    expect(r.state.knights!.turnFx.crane).toBe(true);
    expect(err(r.state, 0, play('crane'))).toBe('invalidTarget'); // the first one is still unused
    const up = must(r.state, 0, { type: 'improve', track: 'science' });
    expect(up.state.knights!.levels[0]!.science).toBe(2);
    expect(up.state.knights!.commodities[0]!.paper).toBe(0);
    expect(up.state.knights!.turnFx.crane).toBe(false);
    // used up: the second crane may be played now
    expect(must(up.state, 0, play('crane')).state.knights!.turnFx.crane).toBe(true);
  });

  it('science: engineer builds one wall for free', () => {
    const [v, w] = [lonelyVertex(base(), 'field').vertex, lonelyVertex(base(), 'mine').vertex];
    const s0 = holding(['engineer'], (s) => {
      s.buildings[v] = { owner: 0, kind: 'keep' };
      s.buildings[w] = { owner: 0, kind: 'keep' };
    });
    const r = must(s0, 0, play('engineer'));
    expect(r.state.knights!.turnFx.freeWalls).toBe(1);
    const wall = must(r.state, 0, { type: 'buildWall', vertex: v });
    expect(wall.state.knights!.walls).toEqual([v]);
    expect(wall.state.knights!.turnFx.freeWalls).toBe(0);
    expect(err(wall.state, 0, { type: 'buildWall', vertex: w })).toBe('cannotAfford');
  });

  it('science: irrigation gives 2 grain for each field next to own buildings; cities do not double', () => {
    const { vertex: v, hex } = lonelyVertex(base(), 'field');
    const s0 = holding(['irrigation'], (s) => {
      s.buildings[v] = { owner: 0, kind: 'keep' };
      // a second own building on the same field adds nothing
      const other = s.board.hexes[hex]!.vertices.find((x) => x !== v && !s.board.vertices[v]!.adjacent.includes(x))!;
      s.buildings[other] = { owner: 0, kind: 'outpost' };
    });
    const fields = (s: GameState, seat: Seat) =>
      s.board.hexes.filter((h) => h.terrain === 'field' && h.vertices.some((x) => s.buildings[x]?.owner === seat)).length;
    const n = fields(s0, 0);
    expect(n).toBeGreaterThanOrEqual(1);
    const r = must(s0, 0, play('irrigation'));
    expect(r.state.players[0]!.resources).toEqual(bag({ grain: 2 * n }));
    expect(r.events).toContainEqual({ type: 'progressGained', seat: 0, resources: { grain: 2 * n } });
    // rival buildings give the player nothing
    const rival = holding(['irrigation'], (s) => (s.buildings[v] = { owner: 1, kind: 'keep' }));
    expect(must(rival, 0, play('irrigation')).state.players[0]!.resources).toEqual(bag({}));
  });

  it('science: mining gives 2 ore for each mine next to own buildings', () => {
    const { vertex: v } = lonelyVertex(base(), 'mine');
    const s0 = holding(['mining'], (s) => (s.buildings[v] = { owner: 0, kind: 'outpost' }));
    const n = s0.board.hexes.filter((h) => h.terrain === 'mine' && h.vertices.includes(v)).length;
    expect(n).toBe(1);
    const r = must(s0, 0, play('mining'));
    expect(r.state.players[0]!.resources).toEqual(bag({ ore: 2 }));
    expect(r.events).toContainEqual({ type: 'progressGained', seat: 0, resources: { ore: 2 } });
  });

  it('science: medicine upgrades one village to a city for 2 ore and 1 grain', () => {
    const [v, w] = [lonelyVertex(base(), 'field').vertex, lonelyVertex(base(), 'mine').vertex];
    const s0 = holding(['medicine', 'medicine'], (s) => {
      s.buildings[v] = { owner: 0, kind: 'outpost' };
      s.buildings[w] = { owner: 0, kind: 'outpost' };
      s.players[0]!.resources = bag({ ore: 4, grain: 2 });
    });
    const cheap = edit(s0, (s) => (s.players[0]!.resources = bag({ ore: 2, grain: 1 })));
    expect(canAfford(cheap, 0, 'keep')).toBe(false);
    const r = must(s0, 0, play('medicine'));
    expect(r.state.knights!.turnFx.medicine).toBe(true);
    expect(canAfford(must(cheap, 0, play('medicine')).state, 0, 'keep')).toBe(true);
    expect(err(r.state, 0, play('medicine'))).toBe('invalidTarget'); // no stacking
    const up = must(r.state, 0, { type: 'upgrade', vertex: v });
    expect(up.state.buildings[v]).toEqual({ owner: 0, kind: 'keep' });
    expect(up.state.players[0]!.resources).toEqual(bag({ ore: 2, grain: 1 }));
    expect(up.state.knights!.turnFx.medicine).toBe(false);
    // one city only: the next one costs the full price again
    expect(err(up.state, 0, { type: 'upgrade', vertex: w })).toBe('cannotAfford');
    // the medicine price still has to be paid
    expect(err(edit(r.state, (s) => (s.players[0]!.resources = bag({ ore: 2 }))), 0, { type: 'upgrade', vertex: v })).toBe('cannotAfford');
  });

  it('science: roadwork builds two roads for free', () => {
    const p = findPath(base().board, 4).vertices;
    const e = (i: number) => edgeBetween(base().board, p[i]!, p[i + 1]!);
    const s0 = holding(['roadwork', 'roadwork'], (s) => {
      s.buildings[p[0]!] = { owner: 0, kind: 'outpost' };
    });
    const r = must(s0, 0, play('roadwork'));
    expect(r.state.freeRoads).toBe(2);
    const r1 = must(r.state, 0, { type: 'buildRoad', edge: e(0) });
    const r2 = must(r1.state, 0, { type: 'buildRoad', edge: e(1) });
    expect(r2.state.freeRoads).toBe(0);
    expect(r2.state.players[0]!.resources).toEqual(bag({}));
    expect(err(r2.state, 0, { type: 'buildRoad', edge: e(2) })).toBe('cannotAfford');
    // a second card adds two more; the free roads end with the turn
    const both = must(r.state, 0, play('roadwork'));
    expect(both.state.freeRoads).toBe(4);
    checkInvariants(both.state);
    const ended = must(both.state, 0, { type: 'endTurn' });
    expect(ended.state.freeRoads).toBe(0);
  });

  it('science: smith promotes two different knights for free', () => {
    const p = findPath(base().board, 4).vertices;
    const s0 = holding(['smith'], (s) => {
      const k = s.knights!;
      k.knights[p[0]!] = { owner: 0, level: 1, active: false, activatedTurn: null, promotedTurn: null };
      k.knights[p[2]!] = { owner: 0, level: 1, active: true, activatedTurn: 1, promotedTurn: null };
      k.knights[p[4]!] = { owner: 0, level: 2, active: false, activatedTurn: null, promotedTurn: null };
    });
    const r = must(s0, 0, play('smith'));
    expect(r.state.knights!.turnFx.freePromotions).toBe(2);
    // strong -> mighty still needs politics 3
    expect(err(r.state, 0, { type: 'promoteKnight', vertex: p[4]! })).toBe('invalidTarget');
    // an inactive knight may be promoted; once per knight per turn
    const a = must(r.state, 0, { type: 'promoteKnight', vertex: p[0]! });
    expect(a.state.knights!.knights[p[0]!]).toMatchObject({ level: 2, active: false });
    expect(a.state.knights!.turnFx.freePromotions).toBe(1);
    expect(err(a.state, 0, { type: 'promoteKnight', vertex: p[0]! })).toBe('invalidTarget');
    // the second one on another knight: with politics 3 the strong knight becomes mighty
    const fort = edit(a.state, (s) => (s.knights!.levels[0]!.politics = 3));
    const b = must(fort, 0, { type: 'promoteKnight', vertex: p[4]! });
    expect(b.state.knights!.knights[p[4]!]).toMatchObject({ level: 3, active: false });
    expect(b.state.knights!.turnFx.freePromotions).toBe(0);
    expect(b.state.players[0]!.resources).toEqual(bag({}));
    // used up: the next promotion is paid again
    expect(err(b.state, 0, { type: 'promoteKnight', vertex: p[2]! })).toBe('cannotAfford');
    const paid = edit(b.state, (s) => (s.players[0]!.resources = bag({ fiber: 1, ore: 1 })));
    expect(must(paid, 0, { type: 'promoteKnight', vertex: p[2]! }).state.knights!.knights[p[2]!]).toMatchObject({ level: 2, active: true });
    checkInvariants(b.state);
  });
});
