import { describe, expect, it } from 'vitest';
import { type GameState, PLAYER_COLORS, PROGRESS_DECKS, type ProgressCard, TERRAIN_RESOURCE, TRACKS } from '../../types';
import { createGame } from '../game';
import { setupVertexOk, validOutpostVertices, validRoadEdges } from '../rules';
import { checkInvariants, edit, err, must, runSetup } from '../testkit';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));

function knightsGame(n = 3, seed = 1, extra: { quickStart?: boolean; targetPoints?: number } = {}): GameState {
  return createGame({ mapSize: n > 4 ? 'large' : 'standard', seed, targetPoints: extra.targetPoints ?? 13, variant: 'knights', ...(extra.quickStart ? { quickStart: true } : {}) }, players(n));
}

const productiveHexes = (s: GameState, v: number) => s.board.vertices[v]!.hexes.filter((h) => TERRAIN_RESOURCE[s.board.hexes[h]!.terrain] !== null).length;

describe('knights setup', () => {
  it('knights setup places a city in round 2 and pays 1 per hex', () => {
    let s = knightsGame(3);
    // round 1: outpost + road, no resources
    for (const seat of [0, 1, 2]) {
      expect(s.current).toBe(seat);
      expect(s.setup!.expecting).toBe('outpost');
      s = must(s, seat, { type: 'buildOutpost', vertex: validOutpostVertices(s, seat)[0]! }).state;
      s = must(s, seat, { type: 'buildRoad', edge: validRoadEdges(s, seat)[0]! }).state;
    }
    for (const p of s.players) expect(Object.values(p.resources).every((x) => x === 0)).toBe(true);
    // round 2 (reverse): a city + one road, 1 resource per productive hex
    for (const seat of [2, 1, 0]) {
      expect(s.current).toBe(seat);
      expect(s.setup!.expecting).toBe('keep');
      const v = validOutpostVertices(s, seat)[0]!;
      const r = must(s, seat, { type: 'buildOutpost', vertex: v });
      s = r.state;
      expect(s.buildings[v]).toEqual({ owner: seat, kind: 'keep' });
      expect(r.events).toContainEqual({ type: 'built', seat, kind: 'keep', vertex: v });
      const got = Object.values(s.players[seat]!.resources).reduce((a, b) => a + b, 0);
      expect(got).toBe(productiveHexes(s, v));
      expect(s.setup!.roadsLeft).toBe(1);
      s = must(s, seat, { type: 'buildRoad', edge: validRoadEdges(s, seat)[0]! }).state;
    }
    // one road per building: the main phase starts after the last city's road, seat 0 first
    expect(s.phase).toBe('main');
    expect(s.current).toBe(0);
    expect(s.step).toBe('roll');
    for (const seat of [0, 1, 2]) {
      expect(Object.values(s.buildings).filter((b) => b.owner === seat).map((b) => b.kind).sort()).toEqual(['keep', 'outpost']);
      expect(Object.values(s.roads).filter((o) => o === seat)).toHaveLength(2);
    }
    // no commodities from setup
    for (const seat of [0, 1, 2]) expect(s.knights!.commodities[seat]).toEqual({ paper: 0, cloth: 0, coin: 0 });
    checkInvariants(s);
  });

  it('a round-2 knights city needs only one free road spot', () => {
    // vertex v with a single free edge e whose far end is closed too: one road fits, a second does not
    const prep = (s: GameState): { s: GameState; v: number } => {
      const b = s.board;
      const v = b.vertices.find((x) => x.edges.length === 3)!.id;
      const [e, ...rest] = b.vertices[v]!.edges;
      const E = b.edges[e!]!;
      const far = E.a === v ? E.b : E.a;
      const closed = [...rest, ...b.vertices[far]!.edges.filter((x) => x !== e)];
      return {
        v,
        s: edit(s, (t) => {
          t.setup = { round: 2, expecting: 'keep', lastVertex: null, roadsLeft: 1, lastRoad: null };
          t.current = 0;
          for (const x of closed) t.roads[x] = 1;
        }),
      };
    };
    const k = prep(knightsGame(3));
    expect(setupVertexOk(k.s, 0, k.v)).toBe(true);
    const quick = prep(createGame({ mapSize: 'standard', seed: 1, targetPoints: 10, quickStart: true }, players(3)));
    expect(setupVertexOk(quick.s, 0, quick.v)).toBe(false);
  });

  it('quick start is ignored in knights games', () => {
    const s = knightsGame(3, 1, { quickStart: true });
    expect(s.config.quickStart).toBe(false);
    const done = runSetup(s);
    for (const seat of [0, 1, 2]) expect(Object.values(done.roads).filter((o) => o === seat)).toHaveLength(2);
  });

  it('knights games use three 18-card progress decks and no decrees', () => {
    const s = knightsGame(4);
    expect(s.deck).toEqual([]);
    expect(s.strongestGuard).toEqual({ owner: null, count: 0 });
    const k = s.knights!;
    for (const track of TRACKS) {
      const deck = k.decks[track];
      expect(deck).toHaveLength(18);
      const counts: Partial<Record<ProgressCard, number>> = {};
      for (const c of deck) counts[c] = (counts[c] ?? 0) + 1;
      expect(counts).toEqual(PROGRESS_DECKS[track]);
    }
    // 5–6 players use the same decks
    const big = knightsGame(6);
    for (const track of TRACKS) expect(big.knights!.decks[track]).toHaveLength(18);
    // decrees cannot be bought or played
    const main = runSetup(s);
    expect(err(main, 0, { type: 'buyCard' })).toBe('badAction');
    expect(err(main, 0, { type: 'playCard', card: 'raider' })).toBe('badAction');
  });

  it('starts with an empty knights state', () => {
    const k = knightsGame(3).knights!;
    expect(k.event).toBeNull();
    expect(k.barbarian).toBe(0);
    expect(k.attacks).toBe(0);
    expect(k.metropolis).toEqual({ trade: null, politics: null, science: null });
    expect(k.walls).toEqual([]);
    expect(k.knights).toEqual({});
    expect(k.merchant).toBeNull();
    expect(k.pending).toEqual([]);
    expect(k.turnFx).toEqual({ crane: false, fleet: null, medicine: false, freeRoads: 0, freeWalls: 0, freePromotions: 0, fixedDice: null });
    for (const seat of [0, 1, 2]) {
      expect(k.commodities[seat]).toEqual({ paper: 0, cloth: 0, coin: 0 });
      expect(k.levels[seat]).toEqual({ trade: 0, politics: 0, science: 0 });
      expect(k.hands[seat]).toEqual([]);
      expect(k.vp[seat]).toEqual({ saviour: 0, cards: 0 });
    }
  });

  it('accepts targets 10..16 and shuffles decks by seed', () => {
    expect(() => knightsGame(3, 1, { targetPoints: 9 })).toThrow();
    expect(() => knightsGame(3, 1, { targetPoints: 17 })).toThrow();
    expect(knightsGame(3, 1, { targetPoints: 16 }).config).toMatchObject({ variant: 'knights', targetPoints: 16 });
    expect(knightsGame(3, 7).knights!.decks).toEqual(knightsGame(3, 7).knights!.decks);
    expect(knightsGame(3, 7).knights!.decks).not.toEqual(knightsGame(3, 8).knights!.decks);
  });

  it('other variants have no knights state', () => {
    const classic = createGame({ mapSize: 'standard', seed: 1, targetPoints: 10 }, players(3));
    expect(classic.knights).toBeUndefined();
    expect(classic.deck.length).toBeGreaterThan(0);
  });
});
