import { describe, expect, it } from 'vitest';
import {
  type Action,
  type CommodityBag,
  type EventFace,
  type GameState,
  PLAYER_COLORS,
  type ProgressCard,
  type Resource,
  type Seat,
  type Terrain,
  emptyBag,
  emptyCommodities,
} from '../../types';
import { createGame } from '../game';
import { getView } from '../view';
import { bag, checkInvariants, edit, err, must } from '../testkit';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));

/** A knights game in the main phase: empty board, seat `current` to roll, turn 1. */
function knightsMain(n = 3, current: Seat = 0): GameState {
  return edit(createGame({ mapSize: 'standard', seed: 1, targetPoints: 13, variant: 'knights' }, players(n)), (s) => {
    s.phase = 'main';
    s.setup = null;
    s.turn = 1;
    s.current = current;
    s.step = 'roll';
    s.dice = null;
  });
}

/** Two legal dice (red first) summing to `sum`. */
const diceFor = (sum: number, red?: number): [number, number] => {
  const r = red ?? Math.max(1, sum - 6);
  return [r, sum - r];
};

const roll = (dice: [number, number], event: EventFace): Action => ({ type: 'roll', dice, event });

/** A numbered hex of `terrain` (not under the bandit). */
function hexOf(s: GameState, terrain: Terrain): { id: number; number: number } {
  const h = s.board.hexes.find((x) => x.terrain === terrain && x.number !== null && x.id !== s.bandit)!;
  return { id: h.id, number: h.number! };
}

/** A vertex of `hex` whose other hexes carry a different number (so only `hex` pays on its roll). */
function soloVertex(s: GameState, hex: number, avoid: number[] = []): number {
  const n = s.board.hexes[hex]!.number;
  const v = s.board.hexes[hex]!.vertices.find(
    (x) => !avoid.includes(x) && s.board.vertices[x]!.hexes.every((h) => h === hex || s.board.hexes[h]!.number !== n),
  );
  if (v === undefined) throw new Error('no solo vertex');
  return v;
}

/** A vertex touching no hex numbered `sum`. */
function quietVertex(s: GameState, sum: number, avoid: number[] = []): number {
  return s.board.vertices.find((v) => !avoid.includes(v.id) && v.hexes.every((h) => s.board.hexes[h]!.number !== sum))!.id;
}

const coms = (c: Partial<CommodityBag>): CommodityBag => ({ ...emptyCommodities(), ...c });

describe('knights dice and production', () => {
  it('the event die resolves before production', () => {
    const s0 = edit(knightsMain(), (s) => {
      s.knights!.levels[0]!.science = 2;
      s.players[0]!.resources = bag({ timber: 8 });
    });
    const top = s0.knights!.decks.science.at(-1)!;
    const r = must(s0, 0, roll([3, 4], 'science'));
    const types = r.events.map((e) => e.type);
    expect(types.slice(0, 3)).toEqual(['rolled', 'eventDie', 'progressDrawn']);
    expect(types.indexOf('progressDrawn')).toBeLessThan(types.indexOf('mustDiscard'));
    expect(r.events).toContainEqual({ type: 'eventDie', seat: 0, face: 'science' });
    expect(r.state.knights!.event).toBe('science');
    // a gate draws even on a 7, then the 7 asks for discards
    if (top === 'printing') expect(r.state.knights!.vp[0]!.cards).toBe(1);
    else expect(r.state.knights!.hands[0]).toEqual([top]);
    expect(r.state.knights!.decks.science).toHaveLength(17);
    expect(r.state.step).toBe('discard');
    expect(r.state.discards).toEqual({ 0: 4 });
  });

  it('cities on forest, pasture and mine produce a resource and a commodity', () => {
    const cases: [Terrain, Resource, keyof CommodityBag][] = [
      ['forest', 'timber', 'paper'],
      ['pasture', 'fiber', 'cloth'],
      ['mine', 'ore', 'coin'],
    ];
    for (const [terrain, res, com] of cases) {
      const base = knightsMain();
      const h = hexOf(base, terrain);
      const city = soloVertex(base, h.id);
      const village = soloVertex(base, h.id, [city, ...base.board.vertices[city]!.adjacent]);
      const s0 = edit(base, (s) => {
        s.buildings[city] = { owner: 0, kind: 'keep' };
        s.buildings[village] = { owner: 1, kind: 'outpost' };
      });
      const r = must(s0, 0, roll(diceFor(h.number), 'barbarian'));
      expect(r.state.players[0]!.resources).toEqual(bag({ [res]: 1 }));
      expect(r.state.knights!.commodities[0]).toEqual(coms({ [com]: 1 }));
      // a village always makes one resource and no commodity
      expect(r.state.players[1]!.resources).toEqual(bag({ [res]: 1 }));
      expect(r.state.knights!.commodities[1]).toEqual(emptyCommodities());
      expect(r.events).toContainEqual({ type: 'commodityProduced', gains: { 0: { [com]: 1 } } });
      expect(r.state.step).toBe('actions');
    }
  });

  it('cities on fields and hills produce two resources', () => {
    const cases: [Terrain, Resource][] = [
      ['field', 'grain'],
      ['quarry', 'stone'],
    ];
    for (const [terrain, res] of cases) {
      const base = knightsMain();
      const h = hexOf(base, terrain);
      const city = soloVertex(base, h.id);
      const s0 = edit(base, (s) => {
        s.buildings[city] = { owner: 0, kind: 'keep' };
      });
      const r = must(s0, 0, roll(diceFor(h.number), 'barbarian'));
      expect(r.state.players[0]!.resources).toEqual(bag({ [res]: 2 }));
      expect(r.state.knights!.commodities[0]).toEqual(emptyCommodities());
      expect(r.events.some((e) => e.type === 'commodityProduced')).toBe(false);
    }
  });

  it('a 7 asks for discards counting commodities, with +2 per wall', () => {
    const base = knightsMain();
    const v1 = quietVertex(base, 7);
    const v2 = quietVertex(base, 7, [v1, ...base.board.vertices[v1]!.adjacent]);
    const s0 = edit(base, (s) => {
      const k = s.knights!;
      // seat 0: 5 + 3 = 8 > 7 -> 4
      s.players[0]!.resources = bag({ timber: 5 });
      k.commodities[0] = coms({ paper: 2, coin: 1 });
      // seat 1: 6 + 3 = 9, one wall -> limit 9 -> nothing
      s.players[1]!.resources = bag({ grain: 6 });
      k.commodities[1] = coms({ cloth: 3 });
      s.buildings[v1] = { owner: 1, kind: 'keep' };
      // seat 2: 10 + 1 = 11, one wall -> limit 9 -> 5
      s.players[2]!.resources = bag({ ore: 10 });
      k.commodities[2] = coms({ coin: 1 });
      s.buildings[v2] = { owner: 2, kind: 'keep' };
      k.walls = [v1, v2];
    });
    const r = must(s0, 0, roll([3, 4], 'barbarian'));
    expect(r.events).toContainEqual({ type: 'mustDiscard', counts: { 0: 4, 2: 5 } });
    expect(r.state.step).toBe('discard');
    let s = r.state;
    // the count must include the commodities given up
    expect(err(s, 0, { type: 'discard', resources: bag({ timber: 3 }), commodities: coms({ paper: 2 }) })).toBe('invalidDiscard');
    expect(err(s, 0, { type: 'discard', resources: bag({ timber: 2 }), commodities: coms({ cloth: 2 }) })).toBe('invalidDiscard');
    s = must(s, 0, { type: 'discard', resources: bag({ timber: 2 }), commodities: coms({ paper: 2 }) }).state;
    expect(s.players[0]!.resources).toEqual(bag({ timber: 3 }));
    expect(s.knights!.commodities[0]).toEqual(coms({ coin: 1 }));
    s = must(s, 2, { type: 'discard', resources: bag({ ore: 5 }) }).state;
    expect(s.knights!.commodities[2]).toEqual(coms({ coin: 1 }));
    // before the first attack the bandit stays: straight on to actions
    expect(s.step).toBe('actions');
    checkInvariants(s);
  });

  it('the bandit does not move before the first attack', () => {
    const s0 = knightsMain();
    const r = must(s0, 0, roll([3, 4], 'barbarian'));
    expect(r.state.step).toBe('actions');
    expect(r.state.bandit).toBe(s0.bandit);
    expect(err(r.state, 0, { type: 'moveBandit', hex: hexOf(s0, 'field').id })).toBe('wrongStep');

    // after the first attack it moves as usual and may steal a commodity
    const field = hexOf(s0, 'field');
    const v = soloVertex(s0, field.id);
    const s1 = edit(s0, (s) => {
      s.knights!.attacks = 1;
      s.buildings[v] = { owner: 1, kind: 'keep' };
      s.knights!.commodities[1] = coms({ cloth: 1 });
    });
    let s = must(s1, 0, roll([3, 4], 'barbarian')).state;
    expect(s.step).toBe('moveBandit');
    const m = must(s, 0, { type: 'moveBandit', hex: field.id });
    s = m.state;
    expect(m.events).toContainEqual({ type: 'stole', seat: 0, victim: 1 });
    expect(s.knights!.commodities[0]).toEqual(coms({ cloth: 1 }));
    expect(s.knights!.commodities[1]).toEqual(emptyCommodities());
    expect(s.step).toBe('actions');
  });

  it('a gate draws for players whose level reaches the red die', () => {
    // seat 2 rolls: draws go 2, 0, 1
    const s0 = edit(knightsMain(3, 2), (s) => {
      const k = s.knights!;
      k.levels[0]!.trade = 1; // red 2 <= 1 + 1
      k.levels[1]!.trade = 3; // red 2 <= 4
      k.levels[2]!.politics = 5; // other track: no draw
      k.decks.trade = ['merchant', 'spy', 'resourceMonopoly', 'merchantFleet'] as ProgressCard[];
    });
    const r = must(s0, 2, roll([2, 3], 'trade'));
    const draws = r.events.filter((e) => e.type === 'progressDrawn');
    expect(draws).toEqual([
      { type: 'progressDrawn', seat: 0, track: 'trade', card: 'merchantFleet' },
      { type: 'progressDrawn', seat: 1, track: 'trade', card: 'resourceMonopoly' },
    ]);
    expect(r.state.knights!.hands[0]).toEqual(['merchantFleet']);
    expect(r.state.knights!.hands[1]).toEqual(['resourceMonopoly']);
    expect(r.state.knights!.hands[2]).toEqual([]);
    expect(r.state.knights!.decks.trade).toEqual(['merchant', 'spy']);

    // red 3: level 1 no longer reaches it
    const r3 = must(s0, 2, roll([3, 3], 'trade'));
    expect(r3.events.filter((e) => e.type === 'progressDrawn').map((e) => (e as { seat: Seat }).seat)).toEqual([1]);

    // victory point cards are revealed at once and never enter the hand
    const sv = edit(s0, (s) => {
      s.knights!.levels[0]!.science = 1;
      s.knights!.decks.science.push('printing');
    });
    const rv = must(sv, 2, roll([1, 3], 'science'));
    expect(rv.events).toContainEqual({ type: 'progressDrawn', seat: 0, track: 'science', card: 'printing' });
    expect(rv.state.knights!.vp[0]!.cards).toBe(1);
    expect(rv.state.knights!.hands[0]).toEqual([]);

    // an empty deck draws nothing
    const se = edit(s0, (s) => {
      s.knights!.decks.trade = [];
    });
    const re = must(se, 2, roll([1, 3], 'trade'));
    expect(re.events.some((e) => e.type === 'progressDrawn')).toBe(false);
    expect(re.state.step).toBe('actions');
  });

  it("drawing a fifth progress card on another player's turn asks the drawer to discard one", () => {
    const base = knightsMain();
    const field = hexOf(base, 'field');
    const v = soloVertex(base, field.id);
    const s0 = edit(base, (s) => {
      const k = s.knights!;
      k.levels[1]!.politics = 5; // any red die reaches it
      k.hands[1] = ['spy', 'wedding', 'saboteur', 'envoy'];
      k.decks.politics.push('commander');
      s.buildings[v] = { owner: 0, kind: 'outpost' };
    });
    const r = must(s0, 0, roll(diceFor(field.number), 'politics'));
    let s = r.state;
    expect(s.knights!.hands[1]).toHaveLength(5);
    expect(s.knights!.pending).toEqual([{ seat: 1, kind: 'discardProgress' }]);
    expect(s.step).toBe('pending');
    // production waits until the queue is empty
    expect(s.players[0]!.resources).toEqual(emptyBag());
    // nobody else may act; the drawer must resolve
    expect(err(s, 0, { type: 'endTurn' })).toBe('notYourTurn');
    expect(err(s, 0, { type: 'buildRoad', edge: 0 })).toBe('notYourTurn');
    expect(err(s, 1, { type: 'endTurn' })).toBe('wrongStep');
    expect(err(s, 1, { type: 'resolve', choice: { card: 'judge' } })).toBe('invalidTarget');
    expect(err(s, 1, { type: 'resolve', choice: { resource: 'ore' } })).toBe('badAction');
    const d = must(s, 1, { type: 'resolve', choice: { card: 'wedding' } });
    s = d.state;
    expect(d.events).toContainEqual({ type: 'progressDiscarded', seat: 1 });
    expect(s.knights!.hands[1]).toEqual(['spy', 'saboteur', 'envoy', 'commander']);
    expect(s.knights!.decks.politics[0]).toBe('wedding'); // under its deck
    expect(s.knights!.pending).toEqual([]);
    // the roll then continues: production, then actions
    expect(s.players[0]!.resources).toEqual(bag({ grain: 1 }));
    expect(d.events.map((e) => e.type)).toContain('produced');
    expect(s.step).toBe('actions');
    expect(s.knights!.resume).toBeNull();
    checkInvariants(s);
  });

  it('on your own turn you may hold five cards but must be down to four to end the turn', () => {
    const s0 = edit(knightsMain(), (s) => {
      const k = s.knights!;
      k.levels[0]!.science = 1;
      k.hands[0] = ['crane', 'smith', 'medicine', 'mining'];
      k.decks.science.push('inventor');
    });
    let s = must(s0, 0, roll([2, 4], 'science')).state;
    expect(s.knights!.hands[0]).toHaveLength(5);
    expect(s.knights!.pending).toEqual([]);
    expect(s.step).toBe('actions');
    expect(err(s, 0, { type: 'endTurn' })).toBe('wrongStep');
    // others cannot drop cards this way; the roller drops one of its own
    expect(err(s, 1, { type: 'resolve', choice: { card: 'crane' } })).toBe('notYourTurn');
    expect(err(s, 0, { type: 'resolve', choice: { card: 'judge' } })).toBe('invalidTarget');
    const d = must(s, 0, { type: 'resolve', choice: { card: 'smith' } });
    s = d.state;
    expect(d.events).toContainEqual({ type: 'progressDiscarded', seat: 0 });
    expect(s.knights!.decks.science[0]).toBe('smith');
    expect(s.knights!.hands[0]).toEqual(['crane', 'medicine', 'mining', 'inventor']);
    // at four there is nothing more to drop
    expect(err(s, 0, { type: 'resolve', choice: { card: 'crane' } })).toBe('wrongStep');
    s = must(s, 0, { type: 'endTurn' }).state;
    expect(s.current).toBe(1);
  });

  it('aqueduct gives a chosen resource when a roll pays nothing', () => {
    const base = knightsMain();
    const field = hexOf(base, 'field');
    const paid = soloVertex(base, field.id);
    const idle = quietVertex(base, field.number, [paid, ...base.board.vertices[paid]!.adjacent]);
    const s0 = edit(base, (s) => {
      const k = s.knights!;
      k.levels[1]!.science = 3; // gets nothing -> aqueduct
      k.levels[2]!.science = 3; // gets grain -> nothing more
      k.levels[0]!.science = 2; // gets nothing but has no aqueduct
      s.buildings[idle] = { owner: 1, kind: 'keep' };
      s.buildings[paid] = { owner: 2, kind: 'outpost' };
    });
    const r = must(s0, 0, roll(diceFor(field.number), 'barbarian'));
    let s = r.state;
    expect(s.knights!.pending).toEqual([{ seat: 1, kind: 'aqueduct' }]);
    expect(s.step).toBe('pending');
    expect(err(s, 1, { type: 'resolve', choice: { resource: 'gold' } })).toBe('badAction');
    expect(err(s, 1, { type: 'resolve', choice: { card: 'spy' } })).toBe('badAction');
    const a = must(s, 1, { type: 'resolve', choice: { resource: 'ore' } });
    s = a.state;
    expect(a.events).toContainEqual({ type: 'aqueduct', seat: 1, resource: 'ore' });
    expect(s.players[1]!.resources).toEqual(bag({ ore: 1 }));
    expect(s.step).toBe('actions');
    expect(s.knights!.pending).toEqual([]);

    // never on a 7
    const r7 = must(s0, 0, roll([3, 4], 'barbarian'));
    expect(r7.state.knights!.pending).toEqual([]);
    expect(r7.state.step).toBe('actions');
  });

  it('alchemy fixes the production dice, and its red value decides the gates', () => {
    const base = knightsMain();
    const field = hexOf(base, 'field');
    const v = soloVertex(base, field.id);
    const fixed = diceFor(field.number);
    const s0 = edit(base, (s) => {
      const k = s.knights!;
      k.turnFx.fixedDice = fixed;
      k.levels[1]!.trade = Math.max(1, fixed[0] - 1); // the chosen red value reaches this level
      s.buildings[v] = { owner: 0, kind: 'outpost' };
    });
    // dice sent with the roll are ignored; the event die is still rolled
    const r = must(s0, 0, { type: 'roll', dice: [6, 6], event: 'trade' });
    expect(r.state.dice).toEqual(fixed);
    expect(r.state.players[0]!.resources).toEqual(bag({ grain: 1 }));
    expect(r.state.knights!.hands[1]).toHaveLength(1);
    const noEvent = must(s0, 0, { type: 'roll' });
    expect(noEvent.state.dice).toEqual(fixed);
    expect(noEvent.state.knights!.event).not.toBeNull();
  });

  it('the barbarian face moves the ship', () => {
    const r = must(knightsMain(), 0, roll([2, 3], 'barbarian'));
    expect(r.state.knights!.barbarian).toBe(1);
    expect(r.events).toContainEqual({ type: 'barbarianMoved', position: 1 });
  });

  it('rejects a bad event face and resolve outside knights', () => {
    expect(err(knightsMain(), 0, { type: 'roll', dice: [1, 2], event: 'dragon' })).toBe('badAction');
    const classic = edit(createGame({ mapSize: 'standard', seed: 1, targetPoints: 10 }, players(3)), (s) => {
      s.phase = 'main';
      s.setup = null;
      s.turn = 1;
      s.step = 'actions';
    });
    expect(err(classic, 0, { type: 'resolve', choice: { resource: 'ore' } })).toBe('badAction');
    expect(knightsMain().knights!.resume).toBeNull();
  });
  it('the roller winning on a gate draw ends the game; another seat\'s leftover pending can no longer be answered', () => {
    const s0 = edit(knightsMain(), (s) => {
      const k = s.knights!;
      k.vp[0]!.saviour = 12; // one point short of 13
      k.levels[0]!.science = 1;
      k.levels[1]!.science = 1;
      k.hands[1] = ['crane', 'smith', 'medicine', 'mining'];
      k.decks.science.push('alchemy', 'printing'); // top first: seat 0 draws printing, seat 1 a fifth card
    });
    const r = must(s0, 0, roll([1, 3], 'science'));
    expect(r.events).toContainEqual({ type: 'progressDrawn', seat: 0, track: 'science', card: 'printing' });
    expect(r.events).toContainEqual({ type: 'gameWon', seat: 0, points: 13 });
    expect(r.state.phase).toBe('finished');
    expect(r.state.winner).toBe(0);
    // seat 1's discard is still queued, but the game is over: nobody can act on it
    expect(r.state.knights!.pending).toEqual([{ seat: 1, kind: 'discardProgress' }]);
    const view = getView(r.state, 1);
    expect(view.phase).toBe('finished');
    expect(err(r.state, 1, { type: 'resolve', choice: { card: 'crane' } })).toBe('wrongPhase');
    expect(err(r.state, 0, { type: 'endTurn' })).toBe('wrongPhase');
  });
});
