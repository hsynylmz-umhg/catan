import { describe, expect, it } from 'vitest';
import { COSTS, DEFAULT_RUSH, type GameState, PLAYER_COLORS, RESOURCES, type Seat } from '../types';
import { createGame } from './game';
import { bankRate, distanceOk, validRoadEdges } from './rules';
import { RICH, bag, edit, err, must, runSetup } from './testkit';

/** A rush game with setup finished (first legal spots), now running. */
function rushMain(n = 3, targetPoints = 10): GameState {
  const players = Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));
  return runSetup(createGame({ mapSize: 'standard', seed: 1, targetPoints, variant: 'rush', rush: DEFAULT_RUSH }, players));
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
