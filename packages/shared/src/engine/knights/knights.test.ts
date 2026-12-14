import { describe, expect, it } from 'vitest';
import { type GameState, type KnightPiece, PLAYER_COLORS, type Seat } from '../../types';
import { createGame } from '../game';
import { roadSpotOk, routeLength, validOutpostVertices } from '../rules';
import { bag, blankMain, checkInvariants, edgeBetween, edit, err, findPath, must } from '../testkit';
import { activatableKnights, chaseHexes, displaceTargets, knightMoves, knightSpots, promotableKnights } from './knights';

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

/** A path of 6 edges: p[0]..p[6]. */
const P = findPath(base().board, 6).vertices;
/** A neighbour of `v` off the path. */
const off = (s: GameState, v: number) => s.board.vertices[v]!.adjacent.find((n) => !P.includes(n))!;

const road = (s: GameState, a: number, b: number, owner: Seat) => void (s.roads[edgeBetween(s.board, a, b)] = owner);
/** Roads for `owner` along P from index i to index j. */
const roads = (s: GameState, i: number, j: number, owner: Seat) => {
  for (let x = i; x < j; x++) road(s, P[x]!, P[x + 1]!, owner);
};
const knight = (s: GameState, v: number, owner: Seat, level: 1 | 2 | 3 = 1, active = false, activatedTurn: number | null = active ? 1 : null) =>
  void (s.knights!.knights[v] = { owner, level, active, activatedTurn, promotedTurn: null });
const kn = (s: GameState, v: number): KnightPiece | undefined => s.knights!.knights[v];

describe('knights', () => {
  it('knights stand on empty vertices connected to own roads', () => {
    const s0 = edit(base(), (s) => {
      roads(s, 0, 2, 0);
      road(s, P[4]!, P[5]!, 1);
      s.players[0]!.resources = bag({ fiber: 3, ore: 3, grain: 1 });
    });
    expect(knightSpots(s0, 0)).toEqual([P[0]!, P[1]!, P[2]!].sort((a, b) => a - b));
    const r = must(s0, 0, { type: 'buildKnight', vertex: P[1]! });
    expect(kn(r.state, P[1]!)).toEqual({ owner: 0, level: 1, active: false, activatedTurn: null, promotedTurn: null });
    expect(r.state.players[0]!.resources).toEqual(bag({ fiber: 2, ore: 2, grain: 1 }));
    expect(r.events).toContainEqual({ type: 'knightBuilt', seat: 0, vertex: P[1]! });
    checkInvariants(r.state);
    // no distance rule: right next to the first one
    const r2 = must(r.state, 0, { type: 'buildKnight', vertex: P[2]! });
    expect(kn(r2.state, P[2]!)!.level).toBe(1);
    // two basic knights per seat
    expect(err(r2.state, 0, { type: 'buildKnight', vertex: P[0]! })).toBe('noPiecesLeft');
    // occupied, or not touching an own road
    expect(err(r.state, 0, { type: 'buildKnight', vertex: P[1]! })).toBe('invalidLocation');
    expect(err(r.state, 0, { type: 'buildKnight', vertex: P[4]! })).toBe('invalidLocation');
    expect(err(edit(r.state, (s) => void (s.buildings[P[0]!] = { owner: 0, kind: 'outpost' })), 0, { type: 'buildKnight', vertex: P[0]! })).toBe(
      'invalidLocation',
    );
    expect(err(edit(s0, (s) => (s.players[0]!.resources = bag({ fiber: 1 }))), 0, { type: 'buildKnight', vertex: P[1]! })).toBe('cannotAfford');

    // an own knight must leave before a village is built on its vertex; it does not block the neighbours
    const v = edit(r.state, (s) => (s.players[0]!.resources = bag({ timber: 2, stone: 2, grain: 2, fiber: 2 })));
    expect(validOutpostVertices(v, 0)).not.toContain(P[1]!);
    expect(err(v, 0, { type: 'buildOutpost', vertex: P[1]! })).toBe('invalidLocation');
    const out = must(v, 0, { type: 'buildOutpost', vertex: P[2]! });
    checkInvariants(out.state);

    // turn, step and variant checks
    expect(err(s0, 1, { type: 'buildKnight', vertex: P[1]! })).toBe('notYourTurn');
    expect(err(edit(s0, (s) => void (s.step = 'roll')), 0, { type: 'buildKnight', vertex: P[1]! })).toBe('wrongStep');
    for (const a of [
      { type: 'buildKnight', vertex: 0 },
      { type: 'promoteKnight', vertex: 0 },
      { type: 'activateKnight', vertex: 0 },
      { type: 'moveKnight', from: 0, to: 1 },
      { type: 'displaceKnight', from: 0, target: 1 },
      { type: 'chaseBandit', from: 0, hex: 1 },
    ]) {
      expect(err(blankMain(), 0, a)).toBe('badAction');
    }
  });

  it('mighty knights need politics level 3', () => {
    const s0 = edit(base(), (s) => {
      roads(s, 0, 3, 0);
      knight(s, P[0]!, 0, 1, true);
      knight(s, P[1]!, 0, 2);
      s.players[0]!.resources = bag({ fiber: 5, ore: 5 });
    });
    expect(promotableKnights(s0, 0)).toEqual([P[0]!]); // strong → mighty needs politics 3
    const r = must(s0, 0, { type: 'promoteKnight', vertex: P[0]! });
    expect(kn(r.state, P[0]!)).toEqual({ owner: 0, level: 2, active: true, activatedTurn: 1, promotedTurn: 5 });
    expect(r.state.players[0]!.resources).toEqual(bag({ fiber: 4, ore: 4 }));
    expect(r.events).toContainEqual({ type: 'knightPromoted', seat: 0, vertex: P[0]!, level: 2 });
    // once per knight per turn
    const p3 = edit(r.state, (s) => (s.knights!.levels[0]!.politics = 3));
    expect(err(p3, 0, { type: 'promoteKnight', vertex: P[0]! })).toBe('invalidTarget');
    // without the fortress, no mighty knight
    expect(err(r.state, 0, { type: 'promoteKnight', vertex: P[1]! })).toBe('invalidTarget');
    const m = must(p3, 0, { type: 'promoteKnight', vertex: P[1]! });
    expect(kn(m.state, P[1]!)!.level).toBe(3);
    expect(kn(m.state, P[1]!)!.active).toBe(false);
    expect(err(m.state, 0, { type: 'promoteKnight', vertex: P[1]! })).toBe('invalidTarget'); // top level
    // the next turn the same knight may be promoted again
    const next = edit(p3, (s) => (s.turn = 6));
    expect(must(next, 0, { type: 'promoteKnight', vertex: P[0]! }).state.knights!.knights[P[0]!]!.level).toBe(3);
    // two per level: with two strong knights, no third
    const full = edit(s0, (s) => {
      knight(s, P[2]!, 0, 2);
    });
    expect(err(full, 0, { type: 'promoteKnight', vertex: P[0]! })).toBe('noPiecesLeft');
    expect(promotableKnights(full, 0)).toEqual([]);
    // not an own knight
    expect(err(edit(s0, (s) => knight(s, P[3]!, 1)), 0, { type: 'promoteKnight', vertex: P[3]! })).toBe('invalidLocation');
    expect(err(edit(s0, (s) => (s.players[0]!.resources = bag({}))), 0, { type: 'promoteKnight', vertex: P[0]! })).toBe('cannotAfford');
    // Smith: free promotions are used first
    const smith = edit(s0, (s) => {
      s.players[0]!.resources = bag({});
      s.knights!.turnFx.freePromotions = 2;
    });
    const f = must(smith, 0, { type: 'promoteKnight', vertex: P[0]! });
    expect(f.state.knights!.turnFx.freePromotions).toBe(1);
    expect(kn(f.state, P[0]!)!.level).toBe(2);
    checkInvariants(m.state);
  });

  it('a knight activated this turn cannot act', () => {
    const s0 = edit(base(), (s) => {
      roads(s, 0, 3, 0);
      s.players[0]!.resources = bag({ fiber: 1, ore: 1, grain: 2 });
    });
    const b = must(s0, 0, { type: 'buildKnight', vertex: P[0]! });
    expect(activatableKnights(b.state, 0)).toEqual([P[0]!]);
    const a = must(b.state, 0, { type: 'activateKnight', vertex: P[0]! });
    expect(kn(a.state, P[0]!)).toEqual({ owner: 0, level: 1, active: true, activatedTurn: 5, promotedTurn: null });
    expect(a.state.players[0]!.resources.grain).toBe(1);
    expect(a.events).toContainEqual({ type: 'knightActivated', seat: 0, vertex: P[0]! });
    expect(activatableKnights(a.state, 0)).toEqual([]);
    expect(err(a.state, 0, { type: 'activateKnight', vertex: P[0]! })).toBe('invalidTarget');
    // built and activated this turn: no action yet
    expect(knightMoves(a.state, 0, P[0]!)).toEqual([]);
    expect(err(a.state, 0, { type: 'moveKnight', from: P[0]!, to: P[2]! })).toBe('invalidTarget');
    // an inactive knight cannot act either
    expect(err(b.state, 0, { type: 'moveKnight', from: P[0]! , to: P[2]! })).toBe('invalidTarget');
    expect(err(edit(b.state, (s) => (s.players[0]!.resources = bag({}))), 0, { type: 'activateKnight', vertex: P[0]! })).toBe('cannotAfford');
    // next turn it acts once, then sleeps; re-activated the same turn it waits for another turn
    const next = edit(a.state, (s) => (s.turn = 8));
    const mv = must(next, 0, { type: 'moveKnight', from: P[0]!, to: P[2]! });
    expect(kn(mv.state, P[0]!)).toBeUndefined();
    expect(kn(mv.state, P[2]!)).toEqual({ owner: 0, level: 1, active: false, activatedTurn: 5, promotedTurn: null });
    expect(mv.events).toContainEqual({ type: 'knightMoved', seat: 0, from: P[0]!, to: P[2]! });
    const again = must(mv.state, 0, { type: 'activateKnight', vertex: P[2]! });
    expect(err(again.state, 0, { type: 'moveKnight', from: P[2]!, to: P[3]! })).toBe('invalidTarget');
    checkInvariants(again.state);
  });

  it('moving uses own roads only', () => {
    const x = (s: GameState) => off(s, P[2]!);
    const s0 = edit(base(), (s) => {
      roads(s, 0, 4, 0);
      road(s, P[4]!, P[5]!, 1); // an opponent road leads on
      road(s, P[2]!, x(s), 1);
      knight(s, P[0]!, 0, 1, true);
      s.buildings[P[1]!] = { owner: 0, kind: 'outpost' }; // own pieces can be passed
      knight(s, P[2]!, 0, 2);
    });
    expect(knightMoves(s0, 0, P[0]!)).toEqual([P[3]!, P[4]!].sort((a, b) => a - b));
    expect(must(s0, 0, { type: 'moveKnight', from: P[0]!, to: P[4]! }).state.knights!.knights[P[4]!]!.owner).toBe(0);
    expect(err(s0, 0, { type: 'moveKnight', from: P[0]!, to: P[5]! })).toBe('invalidLocation'); // opponent road
    expect(err(s0, 0, { type: 'moveKnight', from: P[0]!, to: x(s0) })).toBe('invalidLocation');
    expect(err(s0, 0, { type: 'moveKnight', from: P[0]!, to: P[1]! })).toBe('invalidLocation'); // occupied
    expect(err(s0, 0, { type: 'moveKnight', from: P[0]!, to: P[2]! })).toBe('invalidLocation');
    expect(err(s0, 0, { type: 'moveKnight', from: P[0]!, to: P[0]! })).toBe('invalidLocation');
    expect(err(s0, 0, { type: 'moveKnight', from: P[5]!, to: P[4]! })).toBe('invalidLocation'); // no knight
    // opponent pieces block the way
    const rival = edit(s0, (s) => knight(s, P[2]!, 1, 1));
    expect(knightMoves(rival, 0, P[0]!)).toEqual([]);
    expect(err(rival, 0, { type: 'moveKnight', from: P[0]!, to: P[3]! })).toBe('invalidLocation');
    const town = edit(s0, (s) => {
      delete s.knights!.knights[P[2]!];
      s.buildings[P[3]!] = { owner: 1, kind: 'outpost' };
    });
    expect(knightMoves(town, 0, P[0]!)).toEqual([P[2]!]);
    // somebody else's knight is not ours to move
    expect(err(s0, 1, { type: 'moveKnight', from: P[0]!, to: P[3]! })).toBe('notYourTurn');
    expect(err(edit(s0, (s) => (s.current = 1)), 1, { type: 'moveKnight', from: P[0]!, to: P[3]! })).toBe('invalidLocation');
  });

  it('displacing needs a weaker knight and lets its owner relocate it', () => {
    const s0 = edit(base(), (s) => {
      roads(s, 0, 2, 0);
      roads(s, 2, 4, 1);
      knight(s, P[0]!, 0, 2, true);
      knight(s, P[2]!, 1, 1, true, 4);
    });
    expect(displaceTargets(s0, 0, P[0]!)).toEqual([P[2]!]);
    // equal strength is not enough
    const equal = edit(s0, (s) => (s.knights!.knights[P[2]!]!.level = 2));
    expect(displaceTargets(equal, 0, P[0]!)).toEqual([]);
    expect(err(equal, 0, { type: 'displaceKnight', from: P[0]!, target: P[2]! })).toBe('invalidTarget');
    // not reachable over own roads
    const far = edit(s0, (s) => {
      delete s.knights!.knights[P[2]!];
      knight(s, P[3]!, 1, 1, true);
    });
    expect(err(far, 0, { type: 'displaceKnight', from: P[0]!, target: P[3]! })).toBe('invalidLocation');
    expect(err(s0, 0, { type: 'displaceKnight', from: P[0]!, target: P[1]! })).toBe('invalidLocation'); // no knight there

    const r = must(s0, 0, { type: 'displaceKnight', from: P[0]!, target: P[2]! });
    expect(kn(r.state, P[0]!)).toBeUndefined();
    expect(kn(r.state, P[2]!)).toEqual({ owner: 0, level: 2, active: false, activatedTurn: 1, promotedTurn: null });
    expect(r.events).toContainEqual({ type: 'knightDisplaced', seat: 0, from: P[0]!, to: P[2]!, victim: 1 });
    expect(r.state.step).toBe('pending');
    expect(r.state.knights!.pending).toEqual([{ seat: 1, kind: 'relocateKnight', level: 1, from: P[2]!, active: true, activatedTurn: 4 }]);
    expect(err(r.state, 0, { type: 'endTurn' })).toBe('notYourTurn');
    // malformed answers
    expect(err(r.state, 1, { type: 'resolve', choice: 'P4' })).toBe('badAction');
    expect(err(r.state, 1, { type: 'resolve', choice: null })).toBe('badAction');
    expect(err(r.state, 1, { type: 'resolve', choice: [P[4]!] })).toBe('badAction');
    expect(err(r.state, 1, { type: 'resolve', choice: {} })).toBe('badAction');
    expect(err(r.state, 1, { type: 'resolve', choice: { vertex: 'x' } })).toBe('invalidLocation');
    // only a free vertex connected to the old one by its owner's roads
    expect(err(r.state, 1, { type: 'resolve', choice: { vertex: P[1]! } })).toBe('invalidLocation');
    expect(err(r.state, 1, { type: 'resolve', choice: { vertex: P[2]! } })).toBe('invalidLocation');
    expect(err(r.state, 1, { type: 'resolve', choice: { card: 'spy' } })).toBe('badAction');
    const r1 = must(r.state, 1, { type: 'resolve', choice: { vertex: P[4]! } });
    // same level and status; the activation turn is carried along too
    expect(kn(r1.state, P[4]!)).toEqual({ owner: 1, level: 1, active: true, activatedTurn: 4, promotedTurn: null });
    expect(r1.events).toContainEqual({ type: 'knightMoved', seat: 1, from: P[2]!, to: P[4]! });
    expect(r1.state.step).toBe('actions');
    expect(r1.state.knights!.pending).toEqual([]);
    checkInvariants(r1.state);
  });

  it('a displaced knight with no free connected vertex is removed', () => {
    const s0 = edit(base(), (s) => {
      roads(s, 0, 2, 0);
      roads(s, 2, 3, 1);
      s.buildings[P[3]!] = { owner: 1, kind: 'outpost' };
      knight(s, P[0]!, 0, 3, true);
      knight(s, P[2]!, 1, 2, false);
    });
    const r = must(s0, 0, { type: 'displaceKnight', from: P[0]!, target: P[2]! });
    expect(kn(r.state, P[2]!)!.owner).toBe(0);
    expect(Object.values(r.state.knights!.knights).filter((k) => k.owner === 1)).toEqual([]);
    expect(r.events).toContainEqual({ type: 'knightRemoved', seat: 1, vertex: P[2]! });
    expect(r.state.knights!.pending).toEqual([]);
    expect(r.state.step).toBe('actions');
    checkInvariants(r.state);
  });

  it('chasing the bandit moves it and steals', () => {
    const s = base();
    const H = s.board.hexes.find((h) => h.terrain !== 'barren')!;
    const T = s.board.hexes.find((h) => h.id !== H.id && h.terrain !== 'barren' && !h.vertices.some((v) => H.vertices.includes(v)))!;
    const s0 = edit(s, (x) => {
      x.bandit = H.id;
      x.knights!.attacks = 1;
      knight(x, H.vertices[0]!, 0, 1, true);
      knight(x, T.vertices[3]!, 0, 1, true);
      x.buildings[T.vertices[0]!] = { owner: 1, kind: 'outpost' };
      x.players[1]!.resources = bag({ ore: 1 });
    });
    expect(chaseHexes(s0, 0, H.vertices[0]!)).toContain(T.id);
    expect(chaseHexes(s0, 0, H.vertices[0]!)).not.toContain(H.id);
    expect(chaseHexes(s0, 0, T.vertices[3]!)).toEqual([]); // not next to the bandit
    expect(err(s0, 0, { type: 'chaseBandit', from: T.vertices[3]!, hex: H.id })).toBe('invalidLocation');
    expect(err(s0, 0, { type: 'chaseBandit', from: H.vertices[0]!, hex: H.id })).toBe('invalidLocation');
    const r = must(s0, 0, { type: 'chaseBandit', from: H.vertices[0]!, hex: T.id });
    expect(r.state.bandit).toBe(T.id);
    expect(r.state.players[0]!.resources.ore).toBe(1);
    expect(r.state.players[1]!.resources.ore).toBe(0);
    expect(kn(r.state, H.vertices[0]!)!.active).toBe(false);
    expect(r.events.slice(0, 3)).toEqual([
      { type: 'banditChased', seat: 0, from: H.vertices[0]!, hex: T.id },
      { type: 'banditMoved', seat: 0, hex: T.id },
      { type: 'stole', seat: 0, victim: 1 },
    ]);
    expect(r.state.step).toBe('actions');
    // before the first attack the bandit stays where it is
    const early = edit(s0, (x) => (x.knights!.attacks = 0));
    expect(chaseHexes(early, 0, H.vertices[0]!)).toEqual([]);
    expect(err(early, 0, { type: 'chaseBandit', from: H.vertices[0]!, hex: T.id })).toBe('wrongStep');
    // an inactive knight cannot chase
    expect(err(edit(s0, (x) => (x.knights!.knights[H.vertices[0]!]!.active = false)), 0, { type: 'chaseBandit', from: H.vertices[0]!, hex: T.id })).toBe(
      'invalidTarget',
    );
    // two victims: the chaser picks one
    const two = edit(s0, (x) => {
      x.buildings[T.vertices[2]!] = { owner: 2, kind: 'outpost' };
      x.players[2]!.resources = bag({ grain: 1 });
    });
    const r2 = must(two, 0, { type: 'chaseBandit', from: H.vertices[0]!, hex: T.id });
    expect(r2.state.step).toBe('steal');
    expect(r2.state.stealCandidates).toEqual([1, 2]);
    const r3 = must(r2.state, 0, { type: 'steal', victim: 2 });
    expect(r3.state.step).toBe('actions');
    expect(r3.state.players[0]!.resources.grain).toBe(1);
    checkInvariants(r3.state);
  });

  it("knights cut opponents' roads and routes", () => {
    const s0 = edit(base(), (s) => {
      roads(s, 0, 5, 0);
      road(s, P[2]!, off(s, P[2]!), 1);
      s.longestRoute = { owner: 0, length: 5 };
      s.players[1]!.resources = bag({ fiber: 1, ore: 1 });
    });
    expect(routeLength(s0, 0)).toBe(5);
    // an own knight does not cut
    expect(routeLength(edit(s0, (s) => knight(s, P[2]!, 0)), 0)).toBe(5);
    // a rival knight does: building one there takes the longest route away
    const cut = edit(s0, (s) => (s.current = 1));
    const r = must(cut, 1, { type: 'buildKnight', vertex: P[2]! });
    expect(routeLength(r.state, 0)).toBe(3);
    expect(r.state.longestRoute.owner).toBeNull();
    expect(r.events).toContainEqual({ type: 'bonusChanged', bonus: 'longestRoute', owner: null });
    // no road through a rival knight; an own knight lets the road go on
    const end = edit(base(), (s) => {
      roads(s, 0, 1, 0);
      knight(s, P[1]!, 1);
    });
    const next = edgeBetween(end.board, P[1]!, P[2]!);
    expect(roadSpotOk(end, 0, next)).toBe(false);
    expect(roadSpotOk(edit(end, (s) => (s.knights!.knights[P[1]!]!.owner = 0)), 0, next)).toBe(true);
    // classic boards are untouched
    expect(roadSpotOk(edit(blankMain(), (s) => road(s, P[0]!, P[1]!, 0)), 0, next)).toBe(true);
  });
});
