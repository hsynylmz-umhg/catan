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
import { bankRate, canAfford, publicPoints } from '../rules';
import { getView } from '../view';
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
const holding = (cards: ProgressCard[], fn: (s: GameState) => void = () => {}, n = 3) =>
  edit(base(n), (s) => {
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

describe('progress cards: science (review follow-ups)', () => {
  it("alchemy's chosen red die decides the gates, not the dice sent with the roll", () => {
    const pre = holding(['alchemy'], (s) => {
      const k = s.knights!;
      s.step = 'roll';
      s.dice = null;
      k.levels[1]!.science = 1; // reaches red 1..2
      k.levels[2]!.science = 4; // reaches red 1..5
      k.decks.science = ['crane', 'smith', 'mining'];
    });
    const fixed = must(pre, 0, play('alchemy', { dice: [5, 1] })).state;
    const r = must(fixed, 0, { type: 'roll', dice: [1, 1], event: 'science' });
    expect(r.state.dice).toEqual([5, 1]);
    expect(r.state.knights!.hands[1]).toEqual([]);
    expect(r.state.knights!.hands[2]).toHaveLength(1);
    // and a low chosen red die lets the low level draw although the sent dice would not
    const low = must(pre, 0, play('alchemy', { dice: [1, 5] })).state;
    const r2 = must(low, 0, { type: 'roll', dice: [6, 6], event: 'science' });
    expect(r2.state.knights!.hands[1]).toHaveLength(1);
    expect(r2.state.knights!.hands[2]).toHaveLength(1);
  });

  it('a harvest that gives nothing logs no gain', () => {
    const r = must(holding(['irrigation']), 0, play('irrigation'));
    expect(r.state.players[0]!.resources).toEqual(bag({}));
    expect(r.events.some((e) => e.type === 'progressGained')).toBe(false);
    expect(r.events).toContainEqual({ type: 'progressPlayed', seat: 0, card: 'irrigation' });
  });
});

describe('progress cards: trade', () => {
  it('trade: harborTrade gives each chosen rival a resource for a commodity of their choice', () => {
    const s0 = holding(
      ['harborTrade'],
      (s) => {
        const k = s.knights!;
        s.players[0]!.resources = bag({ grain: 1, ore: 1, timber: 1 });
        k.commodities[1] = { paper: 0, cloth: 1, coin: 1 };
        k.commodities[2] = { paper: 1, cloth: 0, coin: 0 };
        // seat 3 has no commodity: it is skipped and keeps nothing
      },
      4,
    );
    const r = must(s0, 0, play('harborTrade', { give: { 1: 'grain', 2: 'ore', 3: 'timber' } }));
    const k = r.state.knights!;
    expect(r.state.players[0]!.resources).toEqual(bag({ timber: 1 }));
    expect(r.state.players[1]!.resources).toEqual(bag({ grain: 1 }));
    expect(r.state.players[2]!.resources).toEqual(bag({ ore: 1 }));
    expect(r.state.players[3]!.resources).toEqual(bag({}));
    expect(k.pending).toEqual([
      { seat: 1, kind: 'giveCommodity', to: 0 },
      { seat: 2, kind: 'giveCommodity', to: 0 },
    ]);
    expect(r.state.step).toBe('pending');
    expect(k.hands[0]).toEqual([]);
    expect(r.events[0]).toEqual({ type: 'progressPlayed', seat: 0, card: 'harborTrade' });
    checkInvariants(r.state);
    // the rivals answer in turn order, each with a commodity it holds
    expect(err(r.state, 2, { type: 'resolve', choice: { commodity: 'paper' } })).toBe('notYourTurn');
    expect(err(r.state, 1, { type: 'resolve', choice: { commodity: 'paper' } })).toBe('invalidTarget');
    expect(err(r.state, 1, { type: 'resolve', choice: { commodity: 'gold' } as never })).toBe('badAction');
    const a = must(r.state, 1, { type: 'resolve', choice: { commodity: 'coin' } });
    expect(a.state.knights!.commodities[1]).toEqual({ paper: 0, cloth: 1, coin: 0 });
    expect(a.state.step).toBe('pending');
    const b = must(a.state, 2, { type: 'resolve', choice: { commodity: 'paper' } });
    expect(b.state.knights!.commodities[0]).toEqual({ paper: 1, cloth: 0, coin: 1 });
    expect(b.state.knights!.commodities[2]).toEqual({ paper: 0, cloth: 0, coin: 0 });
    expect(b.state.knights!.pending).toEqual([]);
    expect(b.state.step).toBe('actions');
    checkInvariants(b.state);
  });

  it('trade: harborTrade checks its offers before anything changes', () => {
    const s0 = holding(['harborTrade'], (s) => {
      s.players[0]!.resources = bag({ grain: 1 });
      s.knights!.commodities[1] = { paper: 1, cloth: 0, coin: 0 };
      s.knights!.commodities[2] = { paper: 1, cloth: 0, coin: 0 };
    });
    const bad = (give: unknown) => err(s0, 0, { type: 'playProgress', card: 'harborTrade', args: { give } });
    expect(bad(undefined)).toBe('badAction');
    expect(bad([1])).toBe('badAction');
    expect(bad({ 1: 'paper' })).toBe('badAction'); // a resource, not a commodity
    expect(bad({ x: 'grain' })).toBe('badAction');
    expect(bad({})).toBe('invalidTarget');
    expect(bad({ 0: 'grain' })).toBe('invalidTarget'); // not to oneself
    expect(bad({ 7: 'grain' })).toBe('invalidTarget');
    expect(bad({ 1: 'grain', 2: 'grain' })).toBe('cannotAfford');
    expect(bad({ 1: 'ore' })).toBe('cannotAfford');
    // nothing was taken: the card is still in the hand
    expect(s0.knights!.hands[0]).toEqual(['harborTrade']);
  });

  it('trade: harborTrade cancels the open trade offer when rivals must answer', () => {
    const s0 = holding(['harborTrade', 'harborTrade'], (s) => {
      s.players[0]!.resources = bag({ grain: 2, ore: 1 });
      s.knights!.commodities[1] = { paper: 1, cloth: 0, coin: 0 };
    });
    const offered = must(s0, 0, { type: 'offerTrade', give: bag({ ore: 1 }), want: bag({ fiber: 1 }) }).state;
    expect(offered.trade).not.toBeNull();
    // only a rival without commodities: nobody answers, the offer stays
    const quiet = must(offered, 0, play('harborTrade', { give: { 2: 'grain' } }));
    expect(quiet.state.trade).not.toBeNull();
    expect(quiet.state.step).toBe('actions');
    expect(quiet.state.players[0]!.resources).toEqual(bag({ grain: 2, ore: 1 }));
    const r = must(offered, 0, play('harborTrade', { give: { 1: 'grain' } }));
    expect(r.state.trade).toBeNull();
    expect(r.events).toContainEqual({ type: 'tradeCancelled', seat: 0 });
  });

  it('trade: masterMerchant takes 2 cards of choice from a rival with more points', () => {
    const p = findPath(base().board, 4).vertices;
    const s0 = holding(['masterMerchant', 'masterMerchant'], (s) => {
      const k = s.knights!;
      s.buildings[p[0]!] = { owner: 0, kind: 'outpost' };
      s.buildings[p[2]!] = { owner: 1, kind: 'keep' };
      s.buildings[p[4]!] = { owner: 2, kind: 'outpost' };
      s.players[1]!.resources = bag({ ore: 2, grain: 1 });
      k.commodities[1] = { paper: 0, cloth: 0, coin: 1 };
      s.players[2]!.resources = bag({ timber: 3 });
    });
    expect(publicPoints(s0, 1)).toBeGreaterThan(publicPoints(s0, 0));
    expect(err(s0, 0, play('masterMerchant', { seat: 2 }))).toBe('invalidTarget'); // equal points
    expect(err(s0, 0, play('masterMerchant', { seat: 0 }))).toBe('invalidTarget');
    expect(err(s0, 0, play('masterMerchant', { seat: 9 }))).toBe('invalidTarget');
    expect(err(s0, 0, play('masterMerchant'))).toBe('badAction');
    const r = must(s0, 0, play('masterMerchant', { seat: 1 }));
    expect(r.state.knights!.pending).toEqual([{ seat: 0, kind: 'takeFromHand', from: 1, count: 2 }]);
    expect(r.state.step).toBe('pending');
    // the rival's hand is shown to the player only
    expect(getView(r.state, 0).players[1]!.resources).toEqual(bag({ ore: 2, grain: 1 }));
    expect(getView(r.state, 2).players[1]!.resources).toBeNull();
    expect(getView(r.state, null).players[1]!.resources).toBeNull();
    expect(getView(s0, 0).players[1]!.resources).toBeNull();
    // exactly 2 cards the rival holds
    const take = (resources: Partial<ReturnType<typeof bag>>, commodities = {}) => ({
      type: 'resolve' as const,
      choice: { resources: bag(resources), commodities: { paper: 0, cloth: 0, coin: 0, ...commodities } },
    });
    expect(err(r.state, 1, take({ ore: 2 }))).toBe('notYourTurn');
    expect(err(r.state, 0, take({ ore: 1 }))).toBe('invalidTarget');
    expect(err(r.state, 0, take({ ore: 2, grain: 1 }))).toBe('invalidTarget');
    expect(err(r.state, 0, take({ grain: 2 }))).toBe('invalidTarget');
    expect(err(r.state, 0, take({}, { paper: 1, coin: 1 }))).toBe('invalidTarget');
    expect(err(r.state, 0, { type: 'resolve', choice: { resources: { ore: -1 } } as never })).toBe('badAction');
    const t = must(r.state, 0, take({ ore: 1 }, { coin: 1 }));
    expect(t.state.players[0]!.resources).toEqual(bag({ ore: 1 }));
    expect(t.state.knights!.commodities[0]!.coin).toBe(1);
    expect(t.state.players[1]!.resources).toEqual(bag({ ore: 1, grain: 1 }));
    expect(t.state.knights!.commodities[1]!.coin).toBe(0);
    expect(t.state.step).toBe('actions');
    expect(getView(t.state, 0).players[1]!.resources).toBeNull();
    checkInvariants(t.state);
    // a rival holding one card gives that one; with none there is nothing to take
    const one = edit(s0, (s) => {
      s.players[1]!.resources = bag({ grain: 1 });
      s.knights!.commodities[1]!.coin = 0;
    });
    expect(must(one, 0, play('masterMerchant', { seat: 1 })).state.knights!.pending).toEqual([
      { seat: 0, kind: 'takeFromHand', from: 1, count: 1 },
    ]);
    const none = edit(one, (s) => (s.players[1]!.resources = bag({})));
    const rn = must(none, 0, play('masterMerchant', { seat: 1 }));
    expect(rn.state.knights!.pending).toEqual([]);
    expect(rn.state.step).toBe('actions');
  });

  it('trade: merchant goes next to an own building: 2:1 on that hex and +1 point', () => {
    const { vertex: v, hex } = lonelyVertex(base(), 'field');
    const s0 = holding(['merchant'], (s) => (s.buildings[v] = { owner: 0, kind: 'outpost' }));
    const far = s0.board.hexes.find((h) => h.terrain !== 'sea' && !h.vertices.includes(v))!;
    expect(err(s0, 0, play('merchant', { hex: far.id }))).toBe('invalidTarget');
    expect(err(s0, 0, play('merchant', { hex: 999 }))).toBe('badAction');
    expect(err(s0, 0, play('merchant'))).toBe('badAction');
    const sea = edit(s0, (s) => {
      const hexes = s.board.hexes.slice();
      hexes[hex] = { ...hexes[hex]!, terrain: 'sea', number: null };
      s.board = { ...s.board, hexes };
    });
    expect(err(sea, 0, play('merchant', { hex }))).toBe('invalidTarget');
    const before = publicPoints(s0, 0);
    const r = must(s0, 0, play('merchant', { hex }));
    expect(r.state.knights!.merchant).toEqual({ hex, owner: 0 });
    expect(publicPoints(r.state, 0)).toBe(before + 1);
    expect(bankRate(r.state, 0, 'grain')).toBe(2);
    expect(r.events).toContainEqual({ type: 'merchantPlaced', seat: 0, hex });
    // the bandit's hex is fine
    const banditThere = edit(s0, (s) => (s.bandit = hex));
    expect(must(banditThere, 0, play('merchant', { hex })).state.knights!.merchant).toEqual({ hex, owner: 0 });
  });

  it('the merchant moves to whoever plays the next merchant', () => {
    const { vertex: v, hex } = lonelyVertex(base(), 'field');
    const { vertex: w, hex: mine } = lonelyVertex(base(), 'mine');
    const s0 = holding(['merchant'], (s) => {
      s.buildings[v] = { owner: 0, kind: 'outpost' };
      s.buildings[w] = { owner: 1, kind: 'outpost' };
      s.knights!.hands[1] = ['merchant'];
    });
    const placed = must(s0, 0, play('merchant', { hex })).state;
    const p0 = publicPoints(placed, 0);
    const p1 = publicPoints(placed, 1);
    const ended = must(placed, 0, { type: 'endTurn' }).state;
    const s1 = edit(ended, (s) => {
      s.step = 'actions';
      s.dice = [1, 2];
    });
    const r = must(s1, 1, play('merchant', { hex: mine }));
    expect(r.state.knights!.merchant).toEqual({ hex: mine, owner: 1 });
    expect(publicPoints(r.state, 0)).toBe(p0 - 1);
    expect(publicPoints(r.state, 1)).toBe(p1 + 1);
    expect(bankRate(r.state, 0, 'grain')).toBe(4);
    expect(bankRate(r.state, 1, 'ore')).toBe(2);
  });

  it('trade: merchantFleet makes one resource or commodity 2:1 for the rest of the turn', () => {
    const s0 = holding(['merchantFleet', 'merchantFleet'], (s) => {
      s.players[0]!.resources = bag({ ore: 4 });
      s.knights!.commodities[0] = { paper: 0, cloth: 0, coin: 2 };
    });
    const bad = (args: unknown) => err(s0, 0, { type: 'playProgress', card: 'merchantFleet', args });
    expect(bad(undefined)).toBe('badAction');
    expect(bad({ resource: 'paper' })).toBe('badAction');
    expect(bad({ commodity: 'ore' })).toBe('badAction');
    expect(bad({ resource: 'ore', commodity: 'coin' })).toBe('badAction');
    const r = must(s0, 0, play('merchantFleet', { resource: 'ore' }));
    expect(bankRate(r.state, 0, 'ore')).toBe(2);
    expect(bankRate(r.state, 0, 'coin')).toBe(4);
    // any number of trades, either way between resources and commodities
    const t1 = must(r.state, 0, { type: 'bankTrade', give: 'ore', want: 'cloth' });
    const t2 = must(t1.state, 0, { type: 'bankTrade', give: 'ore', want: 'grain' });
    expect(t2.state.players[0]!.resources).toEqual(bag({ grain: 1 }));
    expect(t2.state.knights!.commodities[0]!.cloth).toBe(1);
    // a second fleet adds its own kind
    const r2 = must(r.state, 0, play('merchantFleet', { commodity: 'coin' }));
    expect(bankRate(r2.state, 0, 'coin')).toBe(2);
    expect(bankRate(r2.state, 0, 'ore')).toBe(2);
    // only for the player, only this turn
    expect(bankRate(r2.state, 1, 'ore')).toBe(4);
    const ended = must(r2.state, 0, { type: 'endTurn' }).state;
    expect(bankRate(ended, 0, 'ore')).toBe(4);
  });

  it('trade: resourceMonopoly takes up to 2 of a resource from each rival', () => {
    const s0 = holding(
      ['resourceMonopoly'],
      (s) => {
        s.players[0]!.resources = bag({ ore: 1 });
        s.players[1]!.resources = bag({ ore: 3, grain: 1 });
        s.players[2]!.resources = bag({ ore: 1 });
        s.players[3]!.resources = bag({ grain: 2 });
      },
      4,
    );
    expect(err(s0, 0, play('resourceMonopoly', { resource: 'coin' as never }))).toBe('badAction');
    expect(err(s0, 0, play('resourceMonopoly'))).toBe('badAction');
    const r = must(s0, 0, play('resourceMonopoly', { resource: 'ore' }));
    expect(r.state.players.map((p) => p.resources.ore)).toEqual([4, 1, 0, 0]);
    expect(r.state.players[3]!.resources).toEqual(bag({ grain: 2 }));
    expect(r.events).toContainEqual({ type: 'monopolized', seat: 0, good: 'ore', total: 3, from: { 1: 2, 2: 1 } });
    expect(r.state.step).toBe('actions');
  });

  it('trade: commodityMonopoly takes up to 1 of a commodity from each rival', () => {
    const s0 = holding(['commodityMonopoly'], (s) => {
      s.knights!.commodities[1] = { paper: 0, cloth: 3, coin: 0 };
      s.knights!.commodities[2] = { paper: 2, cloth: 0, coin: 0 };
    });
    expect(err(s0, 0, play('commodityMonopoly', { commodity: 'ore' as never }))).toBe('badAction');
    expect(err(s0, 0, play('commodityMonopoly'))).toBe('badAction');
    const r = must(s0, 0, play('commodityMonopoly', { commodity: 'cloth' }));
    expect(r.state.knights!.commodities[0]).toEqual({ paper: 0, cloth: 1, coin: 0 });
    expect(r.state.knights!.commodities[1]).toEqual({ paper: 0, cloth: 2, coin: 0 });
    expect(r.state.knights!.commodities[2]).toEqual({ paper: 2, cloth: 0, coin: 0 });
    expect(r.events).toContainEqual({ type: 'monopolized', seat: 0, good: 'cloth', total: 1, from: { 1: 1 } });
  });

  it('trade: a monopoly voids earlier answers to the open offer', () => {
    const s0 = holding(['resourceMonopoly'], (s) => {
      s.players[0]!.resources = bag({ grain: 1 });
      s.players[1]!.resources = bag({ ore: 2 });
    });
    const offered = must(s0, 0, { type: 'offerTrade', give: bag({ grain: 1 }), want: bag({ ore: 1 }) }).state;
    const accepted = must(offered, 1, { type: 'respondTrade', accept: true }).state;
    const r = must(accepted, 0, play('resourceMonopoly', { resource: 'ore' }));
    expect(r.state.trade!.responses).toEqual({});
  });
});

describe('knights: players trade commodities', () => {
  it('offers, answers and trades carry commodities alongside resources', () => {
    const s0 = edit(base(), (s) => {
      s.players[0]!.resources = bag({ ore: 1 });
      s.knights!.commodities[0] = { paper: 2, cloth: 0, coin: 0 };
      s.players[1]!.resources = bag({ grain: 2 });
      s.knights!.commodities[1] = { paper: 0, cloth: 1, coin: 0 };
      s.players[2]!.resources = bag({ grain: 2 });
    });
    const offer = (give: unknown, want: unknown) => ({ type: 'offerTrade', give, want });
    expect(err(s0, 0, offer({ paper: 1 }, { paper: 1, grain: 1 }))).toBe('invalidTrade');
    expect(err(s0, 0, offer({ coin: 1 }, { grain: 1 }))).toBe('cannotAfford');
    expect(err(s0, 0, offer({ paper: -1, ore: 1 }, { grain: 1 }))).toBe('invalidTrade');
    expect(err(s0, 0, offer({ paper: 1.5 }, { grain: 1 }))).toBe('invalidTrade');
    const o = must(s0, 0, offer({ paper: 1, ore: 1 }, { grain: 1, cloth: 1 }) as never).state;
    expect(o.trade!.give).toEqual({ ...bag({ ore: 1 }), paper: 1, cloth: 0, coin: 0 });
    expect(o.trade!.want).toEqual({ ...bag({ grain: 1 }), paper: 0, cloth: 1, coin: 0 });
    // answering needs the commodities asked for too
    expect(err(o, 2, { type: 'respondTrade', accept: true })).toBe('cannotAfford');
    const a = must(o, 1, { type: 'respondTrade', accept: true }).state;
    // a commodity-only offer is fine
    expect(must(s0, 0, offer({ paper: 2 }, { cloth: 1 }) as never).state.trade).not.toBeNull();
    const c = must(a, 0, { type: 'confirmTrade', with: 1 });
    expect(c.state.players[0]!.resources).toEqual(bag({ grain: 1 }));
    expect(c.state.knights!.commodities[0]).toEqual({ paper: 1, cloth: 1, coin: 0 });
    expect(c.state.players[1]!.resources).toEqual(bag({ grain: 1, ore: 1 }));
    expect(c.state.knights!.commodities[1]).toEqual({ paper: 1, cloth: 0, coin: 0 });
    expect(c.events).toContainEqual({
      type: 'tradeCompleted',
      seat: 0,
      with: 1,
      give: { ...bag({ ore: 1 }), paper: 1, cloth: 0, coin: 0 },
      want: { ...bag({ grain: 1 }), paper: 0, cloth: 1, coin: 0 },
    });
    // the commodities must still be there when the trade is confirmed
    const spent = edit(a, (s) => (s.knights!.commodities[1]!.cloth = 0));
    expect(err(spent, 0, { type: 'confirmTrade', with: 1 })).toBe('cannotAfford');
    checkInvariants(c.state);
  });

  it('outside knights offers stay resource-only', () => {
    const classic = edit(createGame({ mapSize: 'standard', seed: 1, targetPoints: 10 }, players(3)), (s) => {
      s.phase = 'main';
      s.setup = null;
      s.turn = 1;
      s.step = 'actions';
      s.players[0]!.resources = bag({ ore: 1 });
    });
    expect(err(classic, 0, { type: 'offerTrade', give: { paper: 1 }, want: { grain: 1 } })).toBe('invalidTrade');
    const o = must(classic, 0, { type: 'offerTrade', give: { ...bag({ ore: 1 }), paper: 1 } as never, want: bag({ grain: 1 }) }).state;
    expect(o.trade!.give).toEqual(bag({ ore: 1 }));
  });
});
