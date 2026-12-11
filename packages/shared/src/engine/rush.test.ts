import { describe, expect, it } from 'vitest';
import { type Action, COSTS, DEFAULT_RUSH, type GameEvent, type GameState, PLAYER_COLORS, RESOURCES, type Seat } from '../types';
import type { ApplyResult } from './game';
import { createGame } from './game';
import { bankRate, distanceOk, routeLength, validBanditHexes, validRoadEdges } from './rules';
import { rushAutoBandit, rushPaused, rushRoll } from './rush';
import { getView } from './view';
import { type Rng } from './rng';
import { RICH, bag, checkInvariants, deepFreeze, edit, err, findPath, must, runSetup, rushStep } from './testkit';

/** A rush game with setup finished (first legal spots), now running. */
function rushMain(n = 3, targetPoints = 10, mapSize: 'standard' | 'large' = 'standard'): GameState {
  const players = Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));
  return runSetup(createGame({ mapSize, seed: 1, targetPoints, variant: 'rush', rush: DEFAULT_RUSH }, players));
}

/** An empty vertex (distance rule ok) with two free edges; gives seats a and b one road each on it. */
function contested(s: GameState, a: Seat, b: Seat): { state: GameState; vertex: number } {
  const v = s.board.vertices.find((x) => distanceOk(s, x.id) && x.edges.filter((e) => s.roads[e] === undefined).length >= 2)!;
  const [ea, eb] = v.edges.filter((e) => s.roads[e] === undefined);
  return {
    vertex: v.id,
    state: edit(s, (x) => {
      x.roads[ea!] = a;
      x.roads[eb!] = b;
    }),
  };
}

describe('rush engine core', () => {
  it('after setup a rush game is running with no current player', () => {
    const s = rushMain();
    expect(s.phase).toBe('main');
    expect(s.step).toBe('running');
    expect(s.current).toBe(0);
    expect(s.dice).toBeNull();
    expect(s.rush).toEqual({ rolls: 0, banditNext: 0, banditMover: null, banditStep: null, offers: {}, freeRoads: {}, bargain: [] });
  });

  it('classic games have no rush state', () => {
    const players = [0, 1].map((i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));
    const s = runSetup(createGame({ mapSize: 'standard', seed: 1, targetPoints: 10 }, players));
    expect(s.step).toBe('roll');
    expect(s.rush).toBeUndefined();
  });

  it('any seat can build while running', () => {
    let s = edit(rushMain(), (x) => {
      x.players[1]!.resources = { ...RICH };
      x.players[2]!.resources = { ...RICH };
    });
    const e2 = validRoadEdges(s, 2)[0]!;
    expect(e2).toBeDefined();
    s = must(s, 2, { type: 'buildRoad', edge: e2 }).state;
    expect(s.roads[e2]).toBe(2);
    expect(s.players[2]!.resources.timber).toBe(RICH.timber - COSTS.road.timber!);
    const e1 = validRoadEdges(s, 1)[0]!;
    s = must(s, 1, { type: 'buildRoad', edge: e1 }).state;
    expect(s.roads[e1]).toBe(1);
    s = must(s, 1, { type: 'buyCard' }).state;
    expect(s.players[1]!.newCards).toHaveLength(1);
    s = must(s, 2, { type: 'bankTrade', give: 'ore', want: 'grain' }).state;
    expect(s.current).toBe(0);
    expect(s.step).toBe('running');
  });

  it('second build on the same vertex is rejected and costs nothing', () => {
    const { state, vertex } = contested(rushMain(), 1, 2);
    let s = edit(state, (x) => {
      x.players[1]!.resources = { ...RICH };
      x.players[2]!.resources = { ...RICH };
    });
    s = must(s, 1, { type: 'buildOutpost', vertex }).state;
    expect(s.buildings[vertex]).toEqual({ owner: 1, kind: 'outpost' });
    const before = { ...s.players[2]!.resources };
    expect(err(s, 2, { type: 'buildOutpost', vertex })).toBe('invalidLocation');
    expect(err(s, 2, { type: 'upgrade', vertex })).toBe('invalidLocation');
    expect(s.players[2]!.resources).toEqual(before);
  });

  it('roll and endTurn are not actions in rush', () => {
    const s = rushMain();
    for (const seat of [0, 1, 2]) {
      expect(err(s, seat, { type: 'roll' })).toBe('badAction');
      expect(err(s, seat, { type: 'endTurn' })).toBe('badAction');
    }
  });

  it('while discarding only owing seats may act, everyone else is locked', () => {
    let s = edit(rushMain(), (x) => {
      x.step = 'discard';
      x.discards = { 1: 2 };
      x.players[0]!.resources = { ...RICH };
      x.players[1]!.resources = bag({ timber: 2, stone: 2 });
    });
    const e0 = validRoadEdges(rushMain(), 0)[0]!;
    expect(err(s, 0, { type: 'buildRoad', edge: e0 })).toBe('locked');
    expect(err(s, 0, { type: 'buyCard' })).toBe('locked');
    expect(err(s, 0, { type: 'discard', resources: bag({ timber: 2 }) })).toBe('locked');
    expect(err(s, 1, { type: 'bankTrade', give: 'timber', want: 'ore' })).toBe('locked');
    expect(err(s, 1, { type: 'discard', resources: bag({ timber: 1 }) })).toBe('invalidDiscard');
    expect(validRoadEdges(s, 0)).toEqual([]);
    const r = must(s, 1, { type: 'discard', resources: bag({ timber: 1, stone: 1 }) });
    s = r.state;
    expect(r.events).toContainEqual({ type: 'discarded', seat: 1, count: 2 });
    expect(s.step).toBe('running');
    expect(s.discards).toEqual({});
    s = must(s, 0, { type: 'buildRoad', edge: e0 }).state;
    expect(s.roads[e0]).toBe(0);
  });

  it('the acting seat wins the moment it reaches the target', () => {
    // seat 2 holds 2 outposts (2) + 7 glory = 9; an upgrade makes 10
    const s = edit(rushMain(3, 10), (x) => {
      x.players[2]!.cards = Array(7).fill('glory');
      x.players[2]!.resources = { ...RICH };
    });
    const v = Number(Object.keys(s.buildings).find((k) => s.buildings[Number(k)]!.owner === 2));
    const r = must(s, 2, { type: 'upgrade', vertex: v });
    expect(r.state.phase).toBe('finished');
    expect(r.state.winner).toBe(2);
    expect(r.events).toContainEqual({ type: 'gameWon', seat: 2, points: 10 });
  });

  it('bargain in rush lowers the bank rate only for its seats', () => {
    const s = edit(rushMain(), (x) => {
      x.rush!.bargain = [1];
    });
    for (const r of RESOURCES) expect(bankRate(s, 1, r)).toBe(2);
    expect(bankRate(s, 2, 'timber')).toBeGreaterThan(2);
  });
});

function ok(r: ApplyResult): { state: GameState; events: GameEvent[] } {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return { state: r.state, events: r.events };
}
function bad(r: ApplyResult): string {
  if (r.ok) throw new Error('expected failure');
  return r.error;
}

/** A numbered hex away from the bandit, with seats a and b holding outposts on opposite corners. */
function sharedHex(s: GameState, a: Seat, b: Seat): { state: GameState; hex: number } {
  const used = new Set(Object.keys(s.buildings).flatMap((k) => [Number(k), ...s.board.vertices[Number(k)]!.adjacent]));
  const h = s.board.hexes.find(
    (x) => x.number !== null && x.number !== 7 && x.id !== s.bandit && [0, 3].every((i) => !used.has(x.vertices[i]!)),
  )!;
  return {
    hex: h.id,
    state: edit(s, (x) => {
      x.buildings[h.vertices[0]!] = { owner: a, kind: 'outpost' };
      x.buildings[h.vertices[3]!] = { owner: b, kind: 'outpost' };
    }),
  };
}

function diceFor(sum: number): [number, number] {
  return sum <= 7 ? [1, sum - 1] : [6, sum - 6];
}

describe('rush dice, bandit, trades and cards', () => {
  it('a roll produces for everyone at once', () => {
    const { state, hex } = sharedHex(rushMain(), 1, 2);
    const h = state.board.hexes[hex]!;
    const r = ok(rushRoll(state, diceFor(h.number!)));
    const res = { forest: 'timber', quarry: 'stone', field: 'grain', pasture: 'fiber', mine: 'ore' }[h.terrain as 'forest'] as 'timber';
    for (const seat of [1, 2]) expect(r.state.players[seat]!.resources[res]).toBeGreaterThan(state.players[seat]!.resources[res]);
    const produced = r.events.find((e) => e.type === 'produced');
    expect(Object.keys(produced?.type === 'produced' ? produced.gains : {})).toEqual(expect.arrayContaining(['1', '2']));
    expect(r.events[0]).toEqual({ type: 'rolled', seat: -1, dice: diceFor(h.number!) });
    expect(r.state.dice).toEqual(diceFor(h.number!));
    expect(r.state.rush!.rolls).toBe(1);
    expect(r.state.turn).toBe(1);
    expect(r.state.step).toBe('running');
    expect(r.state.rush!.banditMover).toBeNull();
    expect(state.rush!.rolls).toBe(0); // pure
  });

  it('a 7 sets the next mover, advances the bandit icon and asks for discards over the room limit', () => {
    const s = edit(rushMain(), (x) => {
      x.players[0]!.resources = bag({ timber: 10 });
      x.players[1]!.resources = bag({ stone: 9 });
      x.players[2]!.resources = bag({});
    });
    let r = ok(rushRoll(s, [3, 4]));
    expect(r.state.step).toBe('discard');
    expect(r.state.discards).toEqual({ 0: 5 });
    expect(r.events).toContainEqual({ type: 'mustDiscard', counts: { 0: 5 } });
    expect(r.events).toContainEqual({ type: 'banditTurn', seat: 0 });
    expect(r.events.some((e) => e.type === 'produced')).toBe(false);
    expect(r.state.rush).toMatchObject({ banditMover: 0, banditStep: 'moveBandit', banditNext: 1, rolls: 1 });
    expect(rushPaused(r.state)).toBe(true);
    expect(validBanditHexes(r.state)).toEqual([]); // the mover waits for the discards
    const d = must(r.state, 0, { type: 'discard', resources: bag({ timber: 5 }) });
    expect(d.state.step).toBe('running');
    expect(d.state.rush!.banditMover).toBe(0); // still has to move
    expect(rushPaused(d.state)).toBe(true);
    expect(validBanditHexes(d.state).length).toBeGreaterThan(0);
    // finish the move, then the next 7 goes to seat 1 and the icon to seat 2
    const hex = validBanditHexes(d.state).find((h) => d.state.board.hexes[h]!.vertices.every((v) => !d.state.buildings[v]))!;
    const m = must(d.state, 0, { type: 'moveBandit', hex });
    expect(rushPaused(m.state)).toBe(false);
    r = ok(rushRoll(m.state, [6, 1]));
    expect(r.state.rush).toMatchObject({ banditMover: 1, banditNext: 2 });
    expect(r.state.step).toBe('running'); // nobody holds more than 9
  });

  it('rushRoll is refused while discarding or while the bandit waits', () => {
    const s = rushMain();
    expect(bad(rushRoll(edit(s, (x) => ((x.step = 'discard'), (x.discards = { 1: 4 }))), [2, 3]))).toBe('wrongStep');
    expect(bad(rushRoll(edit(s, (x) => ((x.rush!.banditMover = 2), (x.rush!.banditStep = 'moveBandit'))), [2, 3]))).toBe('wrongStep');
    expect(bad(rushRoll(s, [0, 3] as [number, number]))).toBe('badAction');
    expect(bad(rushRoll(s, [2, 7] as [number, number]))).toBe('badAction');
    const players = [0, 1].map((i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));
    const classic = runSetup(createGame({ mapSize: 'standard', seed: 1, targetPoints: 10 }, players));
    expect(bad(rushRoll(classic, [2, 3]))).toBe('wrongPhase');
  });

  it('only the mover can move the bandit and steal', () => {
    const { state, hex } = sharedHex(rushMain(), 1, 2);
    let s = edit(state, (x) => {
      for (const p of x.players) p.resources = bag({ timber: 2, stone: 2 });
    });
    s = ok(rushRoll(s, [5, 2])).state; // mover 0, nobody discards
    expect(s.step).toBe('running');
    expect(err(s, 1, { type: 'moveBandit', hex })).toBe('notYourTurn');
    expect(err(s, 0, { type: 'steal', victim: 1 })).toBe('wrongStep');
    // others keep playing while the bandit waits
    const e2 = validRoadEdges(s, 2)[0]!;
    s = must(s, 2, { type: 'buildRoad', edge: e2 }).state;
    const m = must(s, 0, { type: 'moveBandit', hex });
    s = m.state;
    expect(s.bandit).toBe(hex);
    expect(m.events).toContainEqual({ type: 'banditMoved', seat: 0, hex });
    expect(s.rush!.banditStep).toBe('steal');
    expect(s.stealCandidates).toEqual([1, 2]);
    expect(err(s, 0, { type: 'moveBandit', hex: 0 })).toBe('wrongStep');
    expect(err(s, 1, { type: 'steal', victim: 2 })).toBe('notYourTurn');
    expect(err(s, 0, { type: 'steal', victim: 0 })).toBe('invalidTarget');
    const st = must(s, 0, { type: 'steal', victim: 1 });
    expect(st.events).toContainEqual({ type: 'stole', seat: 0, victim: 1 });
    expect(st.state.players[0]!.resources.timber + st.state.players[0]!.resources.stone).toBe(5);
    expect(st.state.rush).toMatchObject({ banditMover: null, banditStep: null });
    expect(st.state.stealCandidates).toEqual([]);
    expect(err(st.state, 0, { type: 'moveBandit', hex: 0 })).toBe('wrongStep');
  });

  it('rushAutoBandit moves the bandit for the mover', () => {
    const s = rushMain();
    expect(bad(rushAutoBandit(s))).toBe('wrongStep');
    const seven = ok(rushRoll(edit(s, (x) => (x.rush!.banditNext = 2)), [3, 4])).state;
    const r = ok(rushAutoBandit(seven));
    expect(r.state.bandit).not.toBe(seven.bandit);
    expect(r.events.find((e) => e.type === 'banditMoved')).toMatchObject({ seat: 2 });
    expect(r.state.rush).toMatchObject({ banditMover: null, banditStep: null });
    expect(r.state.stealCandidates).toEqual([]);
    expect(r.state.rng).not.toBe(seven.rng);
    expect(ok(rushAutoBandit(seven)).state).toEqual(r.state); // deterministic
    // also finishes a pending steal choice
    const { state, hex } = sharedHex(rushMain(), 1, 2);
    let p = edit(state, (x) => {
      for (const pl of x.players) pl.resources = bag({ grain: 3 });
    });
    p = ok(rushRoll(p, [3, 4])).state;
    p = must(p, 0, { type: 'moveBandit', hex }).state;
    const a = ok(rushAutoBandit(p));
    expect(a.state.bandit).toBe(hex);
    expect(a.events.find((e) => e.type === 'stole')).toMatchObject({ seat: 0 });
    expect(a.state.players[0]!.resources.grain).toBe(4);
    expect(a.state.rush!.banditMover).toBeNull();
  });

  it('cards bought become playable at the next roll; one card between rolls', () => {
    let s = edit(rushMain(), (x) => {
      x.deck.push('bounty');
      x.players[1]!.resources = { ...RICH };
      x.players[2]!.resources = { ...RICH };
      x.players[2]!.cards = ['bounty'];
    });
    s = must(s, 1, { type: 'buyCard' }).state;
    expect(s.players[1]!.newCards).toEqual(['bounty']);
    const play: Action = { type: 'playCard', card: 'bounty', resources: ['ore', 'ore'] };
    expect(err(s, 1, play)).toBe('noSuchCard');
    s = must(s, 2, play).state; // other seats play at the same time
    s = ok(rushRoll(s, [2, 2])).state;
    expect(s.players[1]!.cards).toEqual(['bounty']);
    expect(s.players[1]!.newCards).toEqual([]);
    s = edit(s, (x) => x.players[1]!.cards.push('bounty'));
    const p = must(s, 1, play);
    expect(p.events).toContainEqual({ type: 'playedCard', seat: 1, card: 'bounty' });
    expect(p.state.players[1]!.resources.ore).toBe(RICH.ore - COSTS.card.ore! + 2);
    expect(err(p.state, 1, play)).toBe('cardAlreadyPlayed');
    const next = ok(rushRoll(p.state, [2, 2])).state;
    expect(next.players[1]!.playedCardThisTurn).toBe(false);
    must(next, 1, play);
  });

  it('caravan roads and bargain last until the next roll, per seat', () => {
    let s = edit(rushMain(), (x) => {
      x.players[1]!.cards = ['caravan'];
      x.players[2]!.cards = ['bargain'];
    });
    s = must(s, 1, { type: 'playCard', card: 'caravan' }).state;
    s = must(s, 2, { type: 'playCard', card: 'bargain' }).state;
    expect(s.rush!.freeRoads).toEqual({ 1: 2 });
    expect(s.rush!.bargain).toEqual([2]);
    s = must(s, 1, { type: 'buildRoad', edge: validRoadEdges(s, 1)[0]! }).state;
    expect(s.rush!.freeRoads).toEqual({ 1: 1 });
    s = ok(rushRoll(s, [2, 2])).state;
    expect(s.rush!.freeRoads).toEqual({});
    expect(s.rush!.bargain).toEqual([]);
  });

  it('raider makes the player the mover and is refused while a move is pending', () => {
    let s = edit(rushMain(), (x) => {
      x.players[1]!.cards = ['raider'];
      x.players[2]!.cards = ['raider'];
    });
    s = must(s, 1, { type: 'playCard', card: 'raider' }).state;
    expect(s.rush).toMatchObject({ banditMover: 1, banditStep: 'moveBandit', banditNext: 0 });
    expect(s.players[1]!.raidersPlayed).toBe(1);
    expect(err(s, 2, { type: 'playCard', card: 'raider' })).toBe('wrongStep');
    expect(s.players[2]!.cards).toEqual(['raider']);
    expect(bad(rushRoll(s, [2, 2]))).toBe('wrongStep');
    const hex = validBanditHexes(s)[0]!;
    s = must(s, 1, { type: 'moveBandit', hex }).state;
    if (s.rush!.banditStep === 'steal') s = must(s, 1, { type: 'steal', victim: s.stealCandidates[0]! }).state;
    expect(s.rush!.banditMover).toBeNull();
    s = must(s, 2, { type: 'playCard', card: 'raider' }).state;
    expect(s.rush!.banditMover).toBe(2);
  });

  it('each seat keeps its own open offer and others answer by naming it', () => {
    let s = edit(rushMain(), (x) => {
      for (const p of x.players) p.resources = bag({ timber: 2, stone: 2, ore: 2, grain: 2 });
    });
    s = must(s, 1, { type: 'offerTrade', give: bag({ timber: 1 }), want: bag({ ore: 1 }) }).state;
    s = must(s, 2, { type: 'offerTrade', give: bag({ stone: 1 }), want: bag({ grain: 1 }) }).state;
    expect(Object.keys(s.rush!.offers)).toEqual(['1', '2']);
    expect(s.trade).toBeNull();
    s = must(s, 2, { type: 'offerTrade', give: bag({ stone: 2 }), want: bag({ grain: 1 }) }).state; // replaces
    expect(s.rush!.offers[2]!.give.stone).toBe(2);
    expect(err(s, 0, { type: 'respondTrade', accept: true })).toBe('badAction');
    expect(err(s, 1, { type: 'respondTrade', accept: true, from: 1 })).toBe('invalidTrade');
    expect(err(s, 1, { type: 'respondTrade', accept: true, from: 0 })).toBe('noOpenTrade');
    s = must(s, 0, { type: 'respondTrade', accept: true, from: 1 }).state;
    s = must(s, 1, { type: 'respondTrade', accept: true, from: 2 }).state;
    s = must(s, 0, { type: 'respondTrade', accept: false, from: 2 }).state;
    expect(s.rush!.offers[1]!.responses).toEqual({ 0: 'accept' });
    expect(s.rush!.offers[2]!.responses).toEqual({ 1: 'accept', 0: 'decline' });
    expect(err(s, 0, { type: 'confirmTrade', with: 1 })).toBe('noOpenTrade');
    expect(err(s, 2, { type: 'confirmTrade', with: 0 })).toBe('invalidTarget');
    const c = must(s, 1, { type: 'confirmTrade', with: 0 });
    expect(c.events).toContainEqual({ type: 'tradeCompleted', seat: 1, with: 0, give: bag({ timber: 1 }), want: bag({ ore: 1 }) });
    expect(c.state.players[1]!.resources).toMatchObject({ timber: 1, ore: 3 });
    expect(c.state.players[0]!.resources).toMatchObject({ timber: 3, ore: 1 });
    expect(c.state.rush!.offers[1]).toBeUndefined();
    expect(c.state.rush!.offers[2]).toBeDefined();
    expect(err(c.state, 1, { type: 'cancelTrade' })).toBe('noOpenTrade');
    const x = must(c.state, 2, { type: 'cancelTrade' });
    expect(x.events).toContainEqual({ type: 'tradeCancelled', seat: 2 });
    expect(x.state.rush!.offers).toEqual({});
  });

  it('confirm fails when the offerer spent the goods', () => {
    let s = edit(rushMain(), (x) => {
      x.players[1]!.resources = bag({ timber: 4 });
      x.players[0]!.resources = bag({ ore: 1 });
    });
    s = must(s, 1, { type: 'offerTrade', give: bag({ timber: 1 }), want: bag({ ore: 1 }) }).state;
    s = must(s, 0, { type: 'respondTrade', accept: true, from: 1 }).state;
    s = must(s, 1, { type: 'bankTrade', give: 'timber', want: 'grain' }).state;
    expect(s.players[1]!.resources.timber).toBe(0);
    expect(err(s, 1, { type: 'confirmTrade', with: 0 })).toBe('cannotAfford');
  });

  it('levy clears the answers of every open offer', () => {
    let s = edit(rushMain(), (x) => {
      for (const p of x.players) p.resources = bag({ timber: 2, ore: 2, grain: 2 });
      x.players[2]!.cards = ['levy'];
    });
    s = must(s, 1, { type: 'offerTrade', give: bag({ timber: 1 }), want: bag({ ore: 1 }) }).state;
    s = must(s, 0, { type: 'offerTrade', give: bag({ grain: 1 }), want: bag({ timber: 1 }) }).state;
    s = must(s, 0, { type: 'respondTrade', accept: true, from: 1 }).state;
    s = must(s, 1, { type: 'respondTrade', accept: true, from: 0 }).state;
    s = must(s, 2, { type: 'playCard', card: 'levy', resource: 'ore' }).state;
    expect(s.rush!.offers[0]!.responses).toEqual({});
    expect(s.rush!.offers[1]!.responses).toEqual({});
    expect(err(s, 1, { type: 'confirmTrade', with: 0 })).toBe('invalidTarget');
  });

  it("a seat that reaches the target through someone else's action wins", () => {
    // seat 0's route is cut by seat 1's outpost; seat 2's 5-road route takes the bonus and reaches 10
    const base = edit(rushMain(3, 10), (x) => {
      x.buildings = {};
      x.roads = {};
    });
    const a = findPath(base.board, 5);
    const mid = [1, 2, 3, 4].map((i) => a.vertices[i]!).find((v) => base.board.vertices[v]!.edges.length === 3)!;
    const spur = base.board.vertices[mid]!.edges.find((e) => !a.edges.includes(e))!;
    const spurEnd = base.board.edges[spur]!.a === mid ? base.board.edges[spur]!.b : base.board.edges[spur]!.a;
    const c = findPath(base.board, 5, new Set([...a.vertices, spurEnd]));
    const s = edit(base, (d) => {
      a.edges.forEach((e) => (d.roads[e] = 0));
      c.edges.forEach((e) => (d.roads[e] = 2));
      d.roads[spur] = 1;
      d.longestRoute = { owner: 0, length: 5 };
      d.players[1]!.resources = { ...RICH };
      d.players[2]!.cards = Array(8).fill('glory');
    });
    const r = must(s, 1, { type: 'buildOutpost', vertex: mid });
    expect(routeLength(r.state, 0)).toBeLessThan(5);
    expect(r.state.longestRoute).toEqual({ owner: 2, length: 5 });
    expect(r.state.phase).toBe('finished');
    expect(r.state.winner).toBe(2);
    expect(r.events).toContainEqual({ type: 'gameWon', seat: 2, points: 10 });
  });

  it('a roll checks every seat for the target', () => {
    // seat 1 sits on 10 points (2 outposts + 8 glory) without having acted: the next roll ends the game
    const s = edit(rushMain(3, 10), (x) => {
      x.players[1]!.newCards = Array(8).fill('glory');
    });
    const r = ok(rushRoll(s, [2, 2]));
    expect(r.state.phase).toBe('finished');
    expect(r.state.winner).toBe(1);
    expect(r.events).toContainEqual({ type: 'gameWon', seat: 1, points: 10 });
  });
});

describe('rush playthrough', () => {
  it.each([
    [3, 1],
    [3, 2],
    [3, 3],
    [3, 4],
    [5, 1],
    [5, 2],
    [5, 3],
    [5, 4],
  ])('rush games with random bots finish or run 3000 steps without breaking invariants (%i players, seed %i)', (n, seed) => {
    const rng: Rng = { s: seed * 104729 + 7 };
    let s = deepFreeze(edit(rushMain(n, 10, n > 4 ? 'large' : 'standard'), (x) => { x.rng = seed * 31 + 5; }));
    const seen = new Set<string>();
    let steps = 0;
    for (; steps < 3000 && s.phase !== 'finished'; steps++) {
      const r = rushStep(s, rng);
      if (!r.ok) throw new Error(`step ${steps} rejected: ${r.error} ${JSON.stringify(s.rush)} ${JSON.stringify(s.players.map((p) => p.resources))}`);
      s = deepFreeze(r.state);
      for (const e of r.events) seen.add(e.type);
      checkInvariants(s);
      for (let seat = -1; seat < n; seat++) {
        const v = getView(s, seat < 0 ? null : seat);
        expect(JSON.parse(JSON.stringify(v))).toEqual(v);
        for (const p of v.players) {
          if (p.seat === v.you) for (const k of RESOURCES) expect(p.resources![k]).toBeGreaterThanOrEqual(0);
          else expect(p.resources).toBeNull();
        }
      }
    }
    expect(seen).toContain('rolled');
    expect(seen).toContain('built');
    if (s.phase === 'finished') {
      expect(s.winner).not.toBeNull();
      expect(s.discards).toEqual({});
      expect(s.rush!.banditMover).toBeNull();
    }
  });

  it('the bandit hexes are only offered to the mover', () => {
    const r = ok(rushRoll(rushMain(), [3, 4]));
    expect(validBanditHexes(r.state, 0).length).toBeGreaterThan(0);
    expect(validBanditHexes(r.state, 1)).toEqual([]);
    expect(validBanditHexes(r.state)).toEqual(validBanditHexes(r.state, 0));
  });

  it('a win on a 7 with discards owed leaves no pending discards', () => {
    const s = edit(rushMain(3, 10), (x) => {
      x.players[1]!.newCards = Array(8).fill('glory');
      x.players[0]!.resources = bag({ timber: 10 });
    });
    const r = ok(rushRoll(s, [3, 4]));
    expect(r.state.phase).toBe('finished');
    expect(r.state.discards).toEqual({});
    expect(r.state.step).toBe('running');
  });
});
