import { describe, expect, it } from 'vitest';
import { type GameState, PLAYER_COLORS, type Seat, type Track, emptyCommodities } from '../../types';
import { createGame } from '../game';
import { bankRate, publicPoints } from '../rules';
import { bag, blankMain, checkInvariants, edit, err, must } from '../testkit';
import { getView, totalPoints } from '../view';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));

/** Knights game in the main phase: empty board, seat 0 in `actions`, turn 1. */
function base(n = 3): GameState {
  return edit(createGame({ mapSize: 'standard', seed: 1, targetPoints: 13, variant: 'knights' }, players(n)), (s) => {
    s.phase = 'main';
    s.setup = null;
    s.turn = 1;
    s.current = 0;
    s.step = 'actions';
    s.dice = [1, 2];
  });
}

/** Distinct vertices, none next to another (the distance rule holds). */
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
const village = (s: GameState, v: number, owner: Seat) => void (s.buildings[v] = { owner, kind: 'outpost' });
const goods = (s: GameState, seat: Seat, g: Partial<ReturnType<typeof emptyCommodities>>) =>
  void (s.knights!.commodities[seat] = { ...emptyCommodities(), ...g });
const improve = (track: Track) => ({ type: 'improve' as const, track });

describe('city improvements', () => {
  it('improving costs commodities equal to the new level and needs a city', () => {
    const [a, b] = verts(base(), 2) as [number, number];
    // no city (only a village): refused, levels kept
    const none = edit(base(), (s) => {
      village(s, b, 0);
      goods(s, 0, { cloth: 9 });
      s.knights!.levels[0]!.trade = 2;
    });
    expect(err(none, 0, improve('trade'))).toBe('invalidLocation');

    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      goods(s, 0, { cloth: 3, coin: 1 });
    });
    const r1 = must(s0, 0, improve('trade'));
    expect(r1.state.knights!.levels[0]!.trade).toBe(1);
    expect(r1.state.knights!.commodities[0]).toEqual({ paper: 0, cloth: 2, coin: 1 });
    expect(r1.events).toEqual([{ type: 'improved', seat: 0, track: 'trade', level: 1 }]);
    const r2 = must(r1.state, 0, improve('trade'));
    expect(r2.state.knights!.levels[0]!.trade).toBe(2);
    expect(r2.state.knights!.commodities[0]!.cloth).toBe(0);
    expect(err(r2.state, 0, improve('trade'))).toBe('cannotAfford'); // level 3 needs 3 cloth
    // politics is paid in coin, science in paper
    expect(must(s0, 0, improve('politics')).state.knights!.commodities[0]!.coin).toBe(0);
    expect(err(s0, 0, improve('science'))).toBe('cannotAfford');
    checkInvariants(r2.state);

    // the top level is 5
    const top = edit(s0, (s) => {
      s.knights!.levels[0]!.trade = 5;
      goods(s, 0, { cloth: 9 });
    });
    expect(err(top, 0, improve('trade'))).toBe('invalidTarget');

    // crane: one commodity less (level 1 is free), used up by one improvement
    const crane = edit(s0, (s) => {
      s.knights!.turnFx.crane = true;
      goods(s, 0, { cloth: 2 });
    });
    const c1 = must(crane, 0, improve('trade'));
    expect(c1.state.knights!.commodities[0]!.cloth).toBe(2);
    expect(c1.state.knights!.turnFx.crane).toBe(false);
    const c2 = must(c1.state, 0, improve('trade'));
    expect(c2.state.knights!.commodities[0]!.cloth).toBe(0);

    // turn, step and variant checks
    expect(err(s0, 1, improve('trade'))).toBe('notYourTurn');
    expect(err(edit(s0, (s) => void (s.step = 'roll')), 0, improve('trade'))).toBe('wrongStep');
    expect(err(s0, 0, { type: 'improve', track: 'bogus' })).toBe('badAction');
    expect(err(blankMain(), 0, improve('trade'))).toBe('badAction');
    expect(err(blankMain(), 0, { type: 'buildWall', vertex: a })).toBe('badAction');
  });

  it('levels 4 and 5 need a metropolis-free city unless the seat already holds that metropolis', () => {
    const [a, b, c] = verts(base(), 3) as [number, number, number];
    // seat 0's only city is its politics metropolis
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      city(s, b, 1);
      s.knights!.metropolis.politics = a;
      s.knights!.metropolis.trade = b;
      s.knights!.levels[0] = { trade: 3, politics: 4, science: 0 };
      s.knights!.levels[1]!.trade = 4;
      goods(s, 0, { cloth: 9, coin: 9, paper: 9 });
    });
    expect(err(s0, 0, improve('trade'))).toBe('invalidLocation'); // 3 → 4 needs a plain city
    expect(must(s0, 0, improve('science')).state.knights!.levels[0]!.science).toBe(1); // levels 1–3 take any city
    const p5 = must(s0, 0, improve('politics')); // holds the politics metropolis: 4 → 5 is fine
    expect(p5.state.knights!.levels[0]!.politics).toBe(5);
    expect(p5.state.knights!.pending).toEqual([]);
    const at4 = edit(s0, (s) => void (s.knights!.levels[0]!.trade = 4));
    expect(err(at4, 0, improve('trade'))).toBe('invalidLocation'); // 4 → 5 without holding: needs a plain city too
    // with a plain city it works
    const plain = edit(s0, (s) => city(s, c, 0));
    expect(must(plain, 0, improve('trade')).state.knights!.levels[0]!.trade).toBe(4);
  });

  it('first to level 4 places a metropolis', () => {
    const [a, b, c, d] = verts(base(), 4) as [number, number, number, number];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      city(s, b, 0);
      village(s, c, 0);
      city(s, d, 1);
      s.knights!.levels[0] = { trade: 3, politics: 3, science: 0 };
      goods(s, 0, { cloth: 4, coin: 4 });
    });
    const before = publicPoints(s0, 0);
    const r = must(s0, 0, improve('trade'));
    expect(r.state.knights!.levels[0]!.trade).toBe(4);
    expect(r.state.step).toBe('pending');
    expect(r.state.knights!.pending).toEqual([{ seat: 0, kind: 'placeMetropolis', track: 'trade' }]);
    expect(r.state.knights!.resume).toBe('actions');
    expect(err(r.state, 1, { type: 'resolve', choice: { vertex: d } })).toBe('notYourTurn');
    expect(err(r.state, 0, { type: 'buildWall', vertex: a })).toBe('wrongStep');
    expect(err(r.state, 0, { type: 'resolve', choice: { vertex: c } })).toBe('invalidTarget'); // a village
    expect(err(r.state, 0, { type: 'resolve', choice: { vertex: d } })).toBe('invalidTarget'); // not own
    expect(err(r.state, 0, { type: 'resolve', choice: { track: 'trade' } })).toBe('badAction');
    const r1 = must(r.state, 0, { type: 'resolve', choice: { vertex: a } });
    expect(r1.state.knights!.metropolis.trade).toBe(a);
    expect(r1.events).toContainEqual({ type: 'metropolis', seat: 0, track: 'trade', vertex: a, from: null });
    expect(r1.state.step).toBe('actions');
    expect(r1.state.knights!.resume).toBeNull();
    expect(publicPoints(r1.state, 0)).toBe(before + 2);
    checkInvariants(r1.state);

    // a city that already is a metropolis cannot take another one
    const r2 = must(r1.state, 0, improve('politics'));
    expect(err(r2.state, 0, { type: 'resolve', choice: { vertex: a } })).toBe('invalidTarget');
    const r3 = must(r2.state, 0, { type: 'resolve', choice: { vertex: b } });
    expect(r3.state.knights!.metropolis).toEqual({ trade: a, politics: b, science: null });

    // second to level 4: no metropolis left for that track
    const s1 = edit(r1.state, (s) => {
      s.current = 1;
      s.knights!.levels[1]!.trade = 3;
      goods(s, 1, { cloth: 4 });
    });
    const r4 = must(s1, 1, improve('trade'));
    expect(r4.state.knights!.levels[1]!.trade).toBe(4);
    expect(r4.state.step).toBe('actions');
    expect(r4.state.knights!.metropolis.trade).toBe(a);
  });

  it('level 5 takes the metropolis only from a holder below 5', () => {
    const [a, b] = verts(base(), 2) as [number, number];
    const s0 = edit(base(), (s) => {
      city(s, a, 0);
      city(s, b, 1);
      s.knights!.metropolis.science = b;
      s.knights!.levels[0]!.science = 4;
      s.knights!.levels[1]!.science = 4;
      goods(s, 0, { paper: 5 });
    });
    const r = must(s0, 0, improve('science'));
    expect(r.state.knights!.pending).toEqual([{ seat: 0, kind: 'placeMetropolis', track: 'science' }]);
    const r1 = must(r.state, 0, { type: 'resolve', choice: { vertex: a } });
    expect(r1.state.knights!.metropolis.science).toBe(a);
    expect(r1.state.buildings[b]).toEqual({ owner: 1, kind: 'keep' }); // the old metropolis stays a city
    expect(r1.events).toContainEqual({ type: 'metropolis', seat: 0, track: 'science', vertex: a, from: 1 });

    // a holder at level 5 keeps it
    const safe = edit(s0, (s) => void (s.knights!.levels[1]!.science = 5));
    const r2 = must(safe, 0, improve('science'));
    expect(r2.state.knights!.levels[0]!.science).toBe(5);
    expect(r2.state.knights!.pending).toEqual([]);
    expect(r2.state.knights!.metropolis.science).toBe(b);
  });
});

describe('city walls', () => {
  it('walls go under own cities, at most 3', () => {
    const [a, b, c, d, e, f] = verts(base(), 6) as [number, number, number, number, number, number];
    const s0 = edit(base(), (s) => {
      for (const v of [a, b, c, d]) city(s, v, 0);
      village(s, e, 0);
      city(s, f, 1);
      s.knights!.walls = [f]; // another seat's wall does not count against seat 0
      s.players[0]!.resources = bag({ stone: 10 });
    });
    const wall = (vertex: number) => ({ type: 'buildWall' as const, vertex });
    expect(err(s0, 0, wall(e))).toBe('invalidLocation'); // a village
    expect(err(s0, 0, wall(f))).toBe('invalidLocation'); // not own
    const empty = s0.board.vertices.find((v) => !s0.buildings[v.id])!.id;
    expect(err(s0, 0, wall(empty))).toBe('invalidLocation');
    expect(err(s0, 0, wall(-1))).toBe('invalidLocation');
    const r1 = must(s0, 0, wall(a));
    expect(r1.state.knights!.walls).toEqual([f, a]);
    expect(r1.state.players[0]!.resources.stone).toBe(8);
    expect(r1.events).toEqual([{ type: 'wallBuilt', seat: 0, vertex: a }]);
    expect(err(r1.state, 0, wall(a))).toBe('invalidLocation'); // one per city
    const r3 = must(must(r1.state, 0, wall(b)).state, 0, wall(c));
    expect(err(r3.state, 0, wall(d))).toBe('noPiecesLeft');
    checkInvariants(r3.state);

    const poor = edit(s0, (s) => void (s.players[0]!.resources = bag({ stone: 1 })));
    expect(err(poor, 0, wall(a))).toBe('cannotAfford');
    // engineer: a free wall
    const free = edit(poor, (s) => void (s.knights!.turnFx.freeWalls = 1));
    const r4 = must(free, 0, wall(a));
    expect(r4.state.players[0]!.resources.stone).toBe(1);
    expect(r4.state.knights!.turnFx.freeWalls).toBe(0);
    expect(err(r4.state, 0, wall(b))).toBe('cannotAfford');
  });
});

describe('commodity trade', () => {
  it('trade level 3 trades commodities 2:1', () => {
    const s0 = edit(base(), (s) => {
      goods(s, 0, { cloth: 4, paper: 2, coin: 1 });
      s.players[0]!.resources = bag({ timber: 4 });
    });
    // plain bank: commodities 4:1 for a resource or a commodity; resources buy commodities
    expect(bankRate(s0, 0, 'cloth')).toBe(4);
    const r1 = must(s0, 0, { type: 'bankTrade', give: 'cloth', want: 'ore' });
    expect(r1.state.knights!.commodities[0]!.cloth).toBe(0);
    expect(r1.state.players[0]!.resources.ore).toBe(1);
    expect(r1.events).toEqual([{ type: 'bankTraded', seat: 0, give: 'cloth', giveCount: 4, want: 'ore' }]);
    const r2 = must(s0, 0, { type: 'bankTrade', give: 'timber', want: 'coin' });
    expect(r2.state.players[0]!.resources.timber).toBe(0);
    expect(r2.state.knights!.commodities[0]!.coin).toBe(2);
    expect(err(s0, 0, { type: 'bankTrade', give: 'paper', want: 'grain' })).toBe('cannotAfford');
    expect(err(s0, 0, { type: 'bankTrade', give: 'cloth', want: 'cloth' })).toBe('invalidTrade');
    expect(err(s0, 0, { type: 'bankTrade', give: 'gold', want: 'cloth' })).toBe('invalidTrade');

    // trading house: any commodity type 2:1 (two of the same) for any resource or commodity; resources unchanged
    const th = edit(s0, (s) => void (s.knights!.levels[0]!.trade = 3));
    for (const c of ['paper', 'cloth', 'coin'] as const) expect(bankRate(th, 0, c)).toBe(2);
    expect(bankRate(th, 0, 'timber')).toBe(4);
    const r3 = must(th, 0, { type: 'bankTrade', give: 'paper', want: 'cloth' });
    expect(r3.state.knights!.commodities[0]).toEqual({ paper: 0, cloth: 5, coin: 1 });
    expect(err(th, 0, { type: 'bankTrade', give: 'coin', want: 'ore' })).toBe('cannotAfford');
    expect(bankRate(th, 1, 'cloth')).toBe(4); // only the seat's own level counts

    // harbours: generic 3:1 for commodities; special 2:1 harbours stay with their resource
    const harbors = s0.board.harbors!;
    const any = harbors.find((h) => h.kind === 'any')!;
    const special = harbors.find((h) => h.kind !== 'any')!;
    const hb = edit(s0, (s) => {
      village(s, s.board.edges[any.edge]!.a, 0);
      village(s, s.board.edges[special.edge]!.a, 0);
    });
    for (const c of ['paper', 'cloth', 'coin'] as const) expect(bankRate(hb, 0, c)).toBe(3);
    expect(bankRate(hb, 0, special.kind as 'timber')).toBe(2);

    // merchant fleet: one chosen resource or commodity at 2:1
    const fleet = edit(s0, (s) => void (s.knights!.turnFx.fleet = ['coin']));
    expect(bankRate(fleet, 0, 'coin')).toBe(2);
    expect(bankRate(fleet, 0, 'cloth')).toBe(4);
    const fleetRes = edit(s0, (s) => void (s.knights!.turnFx.fleet = ['grain']));
    expect(bankRate(fleetRes, 0, 'grain')).toBe(2);

    // merchant: 2:1 for the resource of its hex, for its owner only
    const forest = s0.board.hexes.find((h) => h.terrain === 'forest')!.id;
    const merch = edit(s0, (s) => void (s.knights!.merchant = { hex: forest, owner: 0 }));
    expect(bankRate(merch, 0, 'timber')).toBe(2);
    expect(bankRate(merch, 0, 'paper')).toBe(4);
    expect(bankRate(merch, 1, 'timber')).toBe(4);
    const r4 = must(merch, 0, { type: 'bankTrade', give: 'timber', want: 'paper' });
    expect(r4.state.players[0]!.resources.timber).toBe(2);
    expect(r4.state.knights!.commodities[0]!.paper).toBe(3);

    // the rates can be read from a player view too
    expect(bankRate(getView(th, 0), 0, 'cloth')).toBe(2);

    // classic: no commodities at the bank
    const classic = edit(blankMain(), (s) => void (s.players[0]!.resources = bag({ timber: 4 })));
    expect(err(classic, 0, { type: 'bankTrade', give: 'timber', want: 'cloth' })).toBe('invalidTrade');
  });
});

describe('knights points', () => {
  it('points include metropolis, saviour, printed cards and the merchant', () => {
    const [a, b, c] = verts(base(), 3) as [number, number, number];
    const s0 = edit(base(), (s) => {
      village(s, a, 0); // 1
      city(s, b, 0); // 2
      city(s, c, 0); // 2
      s.knights!.vp[0] = { saviour: 1, cards: 2 }; // 3
      s.knights!.merchant = { hex: 0, owner: 0 }; // 1
      s.longestRoute = { owner: 0, length: 5 }; // 2
    });
    expect(publicPoints(s0, 0)).toBe(11);
    expect(publicPoints(s0, 1)).toBe(0);
    expect(totalPoints(s0, 0)).toBe(11);
    const m = edit(s0, (s) => void (s.knights!.metropolis.politics = b)); // +2
    expect(publicPoints(m, 0)).toBe(13);
    expect(getView(m, 1).players[0]!.publicPoints).toBe(13);
    // the merchant scores for its owner only
    const other = edit(s0, (s) => void (s.knights!.merchant = { hex: 0, owner: 1 }));
    expect(publicPoints(other, 0)).toBe(10);
    expect(publicPoints(other, 1)).toBe(1);

    // placing a metropolis that reaches 13 wins on the spot
    const race = edit(s0, (s) => {
      s.knights!.levels[0]!.politics = 3;
      goods(s, 0, { coin: 4 });
    });
    const r = must(race, 0, improve('politics'));
    expect(r.state.phase).toBe('main');
    const r1 = must(r.state, 0, { type: 'resolve', choice: { vertex: c } });
    expect(r1.state.phase).toBe('finished');
    expect(r1.state.winner).toBe(0);
    expect(r1.events).toContainEqual({ type: 'gameWon', seat: 0, points: 13 });
  });
});
