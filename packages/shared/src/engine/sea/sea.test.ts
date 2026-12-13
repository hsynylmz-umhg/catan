import { describe, expect, it } from 'vitest';
import { type Board, COSTS, DEFAULT_RUSH, type GameState, PIECE_LIMITS, PLAYER_COLORS, RESOURCES, type Seat } from '../../types';
import { applyAction, createGame } from '../game';
import { RICH, bag, botMove, checkInvariants, deepFreeze, edit, err, findPath, must, newGame } from '../testkit';
import type { Rng } from '../rng';
import { distanceOk, outpostSpotOk, publicPoints, roadSpotOk, routeLength, validBanditHexes, validOutpostVertices, validRoadEdges } from '../rules';
import { getView } from '../view';
import { edgeKind, movableShips, nextToPirate, shipSpotOk, shipTargets, validShipEdges } from './rules';
import { initialSea } from './sea';

// ---------- helpers ----------

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));

function seaGame(n = 3, seed = 1, quickStart = false): GameState {
  return createGame({ mapSize: 'standard', seed, targetPoints: 14, variant: 'sea', ...(quickStart ? { quickStart: true } : {}) }, players(n));
}

/** Empty sea board in the main phase: seat 0 to act, dice rolled, everyone rich. */
function seaMain(seed = 1): GameState {
  return edit(seaGame(3, seed), (s) => {
    s.phase = 'main';
    s.setup = null;
    s.turn = 1;
    s.step = 'actions';
    s.dice = [1, 2];
    for (const p of s.players) p.resources = { ...RICH };
  });
}

const isLand = (b: Board, h: number) => b.hexes[h]!.terrain !== 'sea';
const edgeHexes = (b: Board, e: number) => {
  const E = b.edges[e]!;
  return b.vertices[E.a]!.hexes.filter((h) => b.vertices[E.b]!.hexes.includes(h));
};
/** Independent classification (off-board counts as water). */
const kindOf = (b: Board, e: number) => {
  const land = edgeHexes(b, e).filter((h) => isLand(b, h)).length;
  return land === 2 ? 'land' : land === 1 ? 'coast' : 'sea';
};
const homeSet = (b: Board) => new Set(b.islands![0]);
const islandOfVertex = (b: Board, v: number): number[] =>
  b.islands!.flatMap((isl, i) => (b.vertices[v]!.hexes.some((h) => isl.includes(h)) ? [i] : []));
const farEnd = (b: Board, e: number, v: number) => (b.edges[e]!.a === v ? b.edges[e]!.b : b.edges[e]!.a);

/** A home-island vertex touching `landCount` home hexes and the rest sea (3 hexes). */
function coastVertex(b: Board, landCount: 1 | 2, skip: ReadonlySet<number> = new Set()): number {
  const home = homeSet(b);
  const v = b.vertices.find(
    (x) =>
      !skip.has(x.id) &&
      x.hexes.length === 3 &&
      x.hexes.filter((h) => home.has(h)).length === landCount &&
      x.hexes.filter((h) => !isLand(b, h)).length === 3 - landCount,
  );
  if (!v) throw new Error('no such coast vertex');
  return v.id;
}

/**
 * Shortest chain of non-land edges (avoiding the pirate's hex) from a home coast vertex to a vertex of
 * a small island that does not touch the home island, at least `min` edges long.
 */
function pathToIslet(s: GameState, min = 3): { vertices: number[]; edges: number[] } {
  const b = s.board;
  const home = homeSet(b);
  const pirate = s.sea!.pirate ?? -1;
  const starts = b.vertices.filter((v) => v.hexes.some((h) => home.has(h)) && v.hexes.some((h) => !isLand(b, h))).map((v) => v.id);
  const dist = new Map<number, number>(starts.map((v) => [v, 0]));
  const isGoal = (v: number) => {
    const isl = islandOfVertex(b, v);
    return isl.length > 0 && !isl.includes(0) && dist.get(v)! >= min;
  };
  const prev = new Map<number, { v: number; e: number } | null>();
  const queue: number[] = [];
  for (const v of starts) {
    prev.set(v, null);
    queue.push(v);
  }
  while (queue.length) {
    const v = queue.shift()!;
    if (isGoal(v)) {
      const vs = [v];
      const es: number[] = [];
      let cur = prev.get(v);
      while (cur) {
        es.unshift(cur.e);
        vs.unshift(cur.v);
        cur = prev.get(cur.v);
      }
      return { vertices: vs, edges: es };
    }
    for (const e of b.vertices[v]!.edges) {
      if (kindOf(b, e) === 'land' || edgeHexes(b, e).includes(pirate)) continue;
      const n = farEnd(b, e, v);
      if (prev.has(n)) continue;
      prev.set(n, { v, e });
      dist.set(n, dist.get(v)! + 1);
      queue.push(n);
    }
  }
  throw new Error('no route to an islet');
}

function withPieces(s: GameState, fn: (s: GameState) => void): GameState {
  return edit(s, fn);
}

/** The 6 edges around a hex. */
const hexEdgeIds = (b: Board, h: number): number[] => {
  const vs = b.hexes[h]!.vertices;
  return b.edges.filter((e) => vs.includes(e.a) && vs.includes(e.b)).map((e) => e.id);
};
/** Dice that sum to `n` (2..12, not 7). */
const diceFor = (n: number): [number, number] => (n <= 6 ? [1, n - 1] : [6, n - 6]);

/** Gives `seat` a piece on an edge of `v` (a ship on water, a road on land) so it may found an outpost there. */
function link(x: GameState, seat: Seat, v: number): void {
  const e = x.board.vertices[v]!.edges.find((id) => x.roads[id] === undefined && x.sea!.ships[id] === undefined)!;
  if (kindOf(x.board, e) === 'land') x.roads[e] = seat;
  else x.sea!.ships[e] = seat;
}

// ---------- tests ----------

describe('sea games', () => {
  it('createGame accepts the sea variant with its own map and state', () => {
    const s = seaGame(4, 3);
    expect(s.config.variant).toBe('sea');
    expect(s.board.islands).toBeDefined();
    expect(s.board.hexes.length).toBe(61);
    expect(s.sea).toEqual({
      ships: {},
      pirate: null,
      shipMoved: false,
      builtShips: [],
      islandBonus: { 0: [], 1: [], 2: [], 3: [] },
      goldPicks: {},
    });
    expect(s.board.hexes[s.bandit]!.terrain).toBe('barren');
    // sea target range is 10..16; other variants keep 8..14
    expect(() => createGame({ mapSize: 'standard', seed: 1, targetPoints: 16, variant: 'sea' }, players(3))).not.toThrow();
    expect(() => createGame({ mapSize: 'standard', seed: 1, targetPoints: 17, variant: 'sea' }, players(3))).toThrow();
    expect(() => createGame({ mapSize: 'standard', seed: 1, targetPoints: 9, variant: 'sea' }, players(3))).toThrow();
    expect(() => createGame({ mapSize: 'standard', seed: 1, targetPoints: 16 }, players(3))).toThrow();
    // sea is its own variant: a stray rush field is ignored (sea + rush cannot be combined)
    expect(createGame({ mapSize: 'standard', seed: 1, targetPoints: 14, variant: 'sea', rush: DEFAULT_RUSH }, players(3)).config.rush).toBeUndefined();
    expect(newGame().sea).toBeUndefined();
    expect('sea' in newGame()).toBe(false);
  });

  it('ship actions are refused outside the sea variant', () => {
    const s = edit(newGame(), (x) => {
      x.phase = 'main';
      x.setup = null;
      x.step = 'actions';
      x.dice = [1, 2];
      x.players[0]!.resources = { ...RICH };
    });
    expect(err(s, 0, { type: 'buildShip', edge: 0 })).toBe('badAction');
    expect(err(s, 0, { type: 'moveShip', from: 0, to: 1 })).toBe('badAction');
  });

  it('ships go on coast and sea edges, roads on land and coast edges', () => {
    const base = seaMain();
    const b = base.board;
    // edge classification
    for (const e of b.edges) expect(edgeKind(b, e.id)).toBe(kindOf(b, e.id));

    const v2 = coastVertex(b, 2); // 2 land + 1 sea: one land edge, two coast edges
    const v1 = coastVertex(b, 1, new Set([v2, ...b.vertices[v2]!.adjacent])); // 1 land + 2 sea: one sea edge
    const s = withPieces(base, (x) => {
      x.buildings[v2] = { owner: 0, kind: 'outpost' };
      x.buildings[v1] = { owner: 0, kind: 'outpost' };
    });
    const landE = b.vertices[v2]!.edges.find((e) => kindOf(b, e) === 'land')!;
    const coastE = b.vertices[v2]!.edges.find((e) => kindOf(b, e) === 'coast')!;
    const seaE = b.vertices[v1]!.edges.find((e) => kindOf(b, e) === 'sea')!;
    expect(roadSpotOk(s, 0, landE)).toBe(true);
    expect(shipSpotOk(s, 0, landE)).toBe(false);
    expect(roadSpotOk(s, 0, coastE)).toBe(true);
    expect(shipSpotOk(s, 0, coastE)).toBe(true);
    expect(roadSpotOk(s, 0, seaE)).toBe(false);
    expect(shipSpotOk(s, 0, seaE)).toBe(true);
    expect(err(s, 0, { type: 'buildShip', edge: landE })).toBe('invalidLocation');
    expect(err(s, 0, { type: 'buildRoad', edge: seaE })).toBe('invalidLocation');
    expect(validRoadEdges(s, 0)).not.toContain(seaE);
    expect(validShipEdges(s, 0)).not.toContain(landE);
    expect(validShipEdges(s, 0)).toEqual(expect.arrayContaining([coastE, seaE]));

    // one piece per edge: a coastal edge holds a road OR a ship
    const withShip = must(s, 0, { type: 'buildShip', edge: coastE }).state;
    expect(withShip.sea!.ships[coastE]).toBe(0);
    expect(err(withShip, 0, { type: 'buildRoad', edge: coastE })).toBe('invalidLocation');
    const withRoad = must(s, 0, { type: 'buildRoad', edge: coastE }).state;
    expect(err(withRoad, 0, { type: 'buildShip', edge: coastE })).toBe('invalidLocation');
    expect(shipSpotOk(withRoad, 0, coastE)).toBe(false);
  });

  it('a ship cannot continue a road without an own building at the joint', () => {
    const base = seaMain();
    const b = base.board;
    const v = coastVertex(b, 2);
    const landE = b.vertices[v]!.edges.find((e) => kindOf(b, e) === 'land')!;
    const coastE = b.vertices[v]!.edges.find((e) => kindOf(b, e) === 'coast')!;
    // own road ends at the empty coast vertex v: no ship from there
    const roadOnly = withPieces(base, (x) => {
      x.roads[landE] = 0;
    });
    expect(shipSpotOk(roadOnly, 0, coastE)).toBe(false);
    expect(err(roadOnly, 0, { type: 'buildShip', edge: coastE })).toBe('invalidLocation');
    // with an own building at the joint the ship may go on
    const joint = withPieces(roadOnly, (x) => {
      x.buildings[v] = { owner: 0, kind: 'outpost' };
    });
    expect(shipSpotOk(joint, 0, coastE)).toBe(true);
    // and no road continues a ship through an empty vertex
    const w = farEnd(b, coastE, v);
    const shipOnly = withPieces(base, (x) => {
      x.sea!.ships[coastE] = 0;
    });
    for (const e of b.vertices[w]!.edges) {
      if (e === coastE) continue;
      expect(roadSpotOk(shipOnly, 0, e)).toBe(false);
    }
    // an opponent's building does not connect either
    const opp = withPieces(base, (x) => {
      x.buildings[v] = { owner: 1, kind: 'outpost' };
    });
    expect(shipSpotOk(opp, 0, coastE)).toBe(false);
  });

  it('a ship chain extends from an own ship through an empty vertex', () => {
    const base = seaMain();
    const b = base.board;
    const { vertices: V, edges: P } = pathToIslet(base);
    expect(P.length).toBeGreaterThanOrEqual(3);
    let s = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
    });
    // the second edge is not reachable before the first ship is there
    expect(shipSpotOk(s, 0, P[1]!)).toBe(false);
    const before = s.players[0]!.resources;
    const r = must(s, 0, { type: 'buildShip', edge: P[0]! });
    s = r.state;
    expect(r.events).toContainEqual({ type: 'built', seat: 0, kind: 'ship', edge: P[0]! });
    expect(s.players[0]!.resources.timber).toBe(before.timber - 1);
    expect(s.players[0]!.resources.fiber).toBe(before.fiber - 1);
    expect(s.buildings[V[1]!]).toBeUndefined();
    expect(shipSpotOk(s, 0, P[1]!)).toBe(true);
    s = must(s, 0, { type: 'buildShip', edge: P[1]! }).state;
    expect(s.sea!.ships[P[1]!]).toBe(0);
    expect(s.sea!.builtShips).toEqual([P[0], P[1]]);
    // another seat cannot hook onto seat 0's ships
    expect(shipSpotOk(s, 1, P[2] ?? b.vertices[V[2]!]!.edges.find((e) => e !== P[1] && kindOf(b, e) !== 'land')!)).toBe(false);
  });

  it('an opponent building cuts a ship chain', () => {
    const base = seaMain();
    const b = base.board;
    const { vertices: V, edges: P } = pathToIslet(base);
    const s = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
      x.sea!.ships[P[0]!] = 0;
      x.buildings[V[1]!] = { owner: 1, kind: 'outpost' };
    });
    for (const e of b.vertices[V[1]!]!.edges) {
      if (e === P[0]) continue;
      expect(shipSpotOk(s, 0, e)).toBe(false);
    }
    expect(err(s, 0, { type: 'buildShip', edge: P[1]! })).toBe('invalidLocation');
  });

  it('a settlement can be founded at the end of a ship chain on another island', () => {
    const base = seaMain();
    const b = base.board;
    const { vertices: V, edges: P } = pathToIslet(base);
    let s = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
    });
    for (const e of P) s = must(s, 0, { type: 'buildShip', edge: e }).state;
    const end = V[V.length - 1]!;
    expect(islandOfVertex(b, end).some((i) => i > 0)).toBe(true);
    expect(validOutpostVertices(s, 0)).toContain(end);
    const r = must(s, 0, { type: 'buildOutpost', vertex: end });
    expect(r.state.buildings[end]).toEqual({ owner: 0, kind: 'outpost' });
    // no settlement on open water, even next to an own ship
    const water = V.find((v) => b.vertices[v]!.hexes.every((h) => !isLand(b, h)));
    expect(water).toBeDefined();
    expect(outpostSpotOk(s, 0, water!)).toBe(false);
    expect(err(s, 0, { type: 'buildOutpost', vertex: water! })).toBe('invalidLocation');
  });

  it('only open-ended ships not built this turn move, once per turn', () => {
    const base = seaMain();
    const b = base.board;
    const { vertices: V, edges: P } = pathToIslet(base);
    const s = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
      x.sea!.ships[P[0]!] = 0;
      x.sea!.ships[P[1]!] = 0;
    });
    // P[0] runs from the building to another own ship (closed both ways); P[1] has an open end
    expect(movableShips(s, 0)).toEqual([P[1]]);
    expect(movableShips(s, 1)).toEqual([]); // not seat 1's turn (and not its ships)
    const targets = shipTargets(s, 0, P[1]!);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets).not.toContain(P[1]);
    // edges at the open end are only reachable through the ship being moved
    for (const e of b.vertices[V[2]!]!.edges) if (e !== P[1]) expect(targets).not.toContain(e);
    for (const t of targets) expect(shipSpotOk(s, 0, t)).toBe(true);
    expect(shipTargets(s, 0, P[0]!)).toEqual([]);
    expect(err(s, 0, { type: 'moveShip', from: P[0]!, to: targets[0]! })).toBe('invalidLocation');
    expect(err(s, 0, { type: 'moveShip', from: P[1]!, to: P[1]! })).toBe('invalidLocation');

    const r = must(s, 0, { type: 'moveShip', from: P[1]!, to: targets[0]! });
    expect(r.events).toContainEqual({ type: 'shipMoved', seat: 0, from: P[1], to: targets[0] });
    expect(r.state.sea!.ships[P[1]!]).toBeUndefined();
    expect(r.state.sea!.ships[targets[0]!]).toBe(0);
    expect(r.state.sea!.shipMoved).toBe(true);
    expect(r.state.players[0]!.resources).toEqual(s.players[0]!.resources); // moving is free
    // once per turn
    expect(movableShips(r.state, 0)).toEqual([]);
    const again = r.state.sea!.ships;
    const other = Object.keys(again).map(Number).find((e) => e !== P[0]);
    expect(err(r.state, 0, { type: 'moveShip', from: other ?? P[0]!, to: P[1]! })).toBe('wrongStep');

    // a ship built this turn cannot move
    const built = must(s, 0, { type: 'buildShip', edge: P[2] ?? targets[0]! }).state;
    const fresh = P[2] ?? targets[0]!;
    expect(movableShips(built, 0)).not.toContain(fresh);
    expect(shipTargets(built, 0, fresh)).toEqual([]);

    // the turn end clears both marks
    const next = must(edit(r.state, (x) => (x.sea!.builtShips = [P[0]!])), 0, { type: 'endTurn' }).state;
    expect(next.sea!.shipMoved).toBe(false);
    expect(next.sea!.builtShips).toEqual([]);
    // only in the actions step
    expect(err(edit(s, (x) => (x.step = 'roll')), 0, { type: 'moveShip', from: P[1]!, to: targets[0]! })).toBe('wrongStep');
  });

  it('ships on a closed route cannot move', () => {
    const base = seaMain();
    const b = base.board;
    const { vertices: V, edges: P } = pathToIslet(base);
    const end = V[V.length - 1]!;
    const closed = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
      x.buildings[end] = { owner: 0, kind: 'outpost' };
      for (const e of P) x.sea!.ships[e] = 0;
    });
    expect(movableShips(closed, 0)).toEqual([]);
    for (const e of P) {
      expect(shipTargets(closed, 0, e)).toEqual([]);
      expect(err(closed, 0, { type: 'moveShip', from: e, to: validShipEdges(closed, 0)[0]! })).toBe('invalidLocation');
    }
    // a branch off the closed route is open-ended and may move
    const mid = V[1]!;
    const branch = b.vertices[mid]!.edges.find(
      (e) => !P.includes(e) && kindOf(b, e) !== 'land' && !edgeHexes(b, e).includes(base.sea!.pirate ?? -1) && closed.roads[e] === undefined,
    );
    expect(branch).toBeDefined();
    const branched = withPieces(closed, (x) => {
      x.sea!.ships[branch!] = 0;
    });
    expect(movableShips(branched, 0)).toEqual([branch]);
  });

  it('ships stay off the pirate hex edges', () => {
    const base = seaMain();
    const b = base.board;
    const { vertices: V, edges: P } = pathToIslet(base);
    // put the pirate on a sea hex next to the second ship edge
    const pirateHex = edgeHexes(b, P[1]!).find((h) => !isLand(b, h))!;
    const s = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
      x.sea!.ships[P[0]!] = 0;
      x.sea!.pirate = pirateHex;
    });
    expect(shipSpotOk(s, 0, P[1]!)).toBe(false);
    expect(err(s, 0, { type: 'buildShip', edge: P[1]! })).toBe('invalidLocation');
    const pirateEdges = new Set(b.edges.filter((e) => edgeHexes(b, e.id).includes(pirateHex)).map((e) => e.id));
    for (const e of validShipEdges(s, 0)) expect(pirateEdges.has(e)).toBe(false);
    // a ship on a pirate edge cannot be moved away; no ship moves onto one
    const onEdge = withPieces(s, (x) => {
      x.sea!.ships[P[1]!] = 0;
    });
    expect(movableShips(onEdge, 0)).not.toContain(P[1]);
    const away = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
      x.sea!.ships[P[0]!] = 0;
      x.sea!.ships[P[1]!] = 0;
    });
    // pirate on the hex that only the first ship borders: the second ship still moves, but not next to it
    const h = edgeHexes(b, P[0]!).find((x) => !edgeHexes(b, P[1]!).includes(x))!;
    expect(isLand(b, h)).toBe(false);
    const movedPirate = withPieces(away, (x) => {
      x.sea!.pirate = h;
    });
    const pe = new Set(b.edges.filter((e) => edgeHexes(b, e.id).includes(h)).map((e) => e.id));
    expect(shipTargets(away, 0, P[1]!).some((t) => pe.has(t))).toBe(true);
    expect(shipTargets(movedPirate, 0, P[1]!).length).toBeGreaterThan(0);
    for (const t of shipTargets(movedPirate, 0, P[1]!)) expect(pe.has(t)).toBe(false);
  });

  it('setup outposts only on the home island', () => {
    const s = seaGame();
    const b = s.board;
    const home = homeSet(b);
    const spots = validOutpostVertices(s, 0);
    expect(spots.length).toBeGreaterThan(0);
    for (const v of spots) expect(b.vertices[v]!.hexes.some((h) => home.has(h))).toBe(true);
    const islet = b.vertices.find((v) => v.hexes.some((h) => b.islands!.slice(1).flat().includes(h)))!;
    expect(err(s, 0, { type: 'buildOutpost', vertex: islet.id })).toBe('invalidLocation');
    const water = b.vertices.find((v) => v.hexes.every((h) => !isLand(b, h)))!;
    expect(err(s, 0, { type: 'buildOutpost', vertex: water.id })).toBe('invalidLocation');
    // every home vertex is allowed on an empty board
    const homeVertices = b.vertices.filter((v) => v.hexes.some((h) => home.has(h))).map((v) => v.id);
    expect(spots).toEqual(homeVertices);
  });

  it('a setup road may be a ship on a coastal outpost', () => {
    let s = seaGame();
    const b = s.board;
    const v = coastVertex(b, 1);
    s = must(s, 0, { type: 'buildOutpost', vertex: v }).state;
    const seaE = b.vertices[v]!.edges.find((e) => kindOf(b, e) === 'sea')!;
    const coastE = b.vertices[v]!.edges.filter((e) => kindOf(b, e) === 'coast');
    expect(validShipEdges(s, 0).sort((x, y) => x - y)).toEqual([seaE, ...coastE].sort((x, y) => x - y));
    expect(validRoadEdges(s, 0).sort((x, y) => x - y)).toEqual([...coastE].sort((x, y) => x - y));
    expect(err(s, 0, { type: 'buildRoad', edge: seaE })).toBe('invalidLocation');
    expect(err(s, 1, { type: 'buildShip', edge: seaE })).toBe('notYourTurn');
    expect(err(s, 0, { type: 'moveShip', from: seaE, to: coastE[0]! })).toBe('wrongPhase');
    const r = must(s, 0, { type: 'buildShip', edge: seaE });
    expect(r.events).toContainEqual({ type: 'built', seat: 0, kind: 'ship', edge: seaE });
    expect(r.state.sea!.ships[seaE]).toBe(0);
    expect(r.state.sea!.builtShips).toEqual([]);
    expect(r.state.current).toBe(1);
    expect(r.state.setup!.expecting).toBe('outpost');
    expect(r.state.players[0]!.resources).toEqual(s.players[0]!.resources); // free in setup
    // not before the outpost, and never on an inland outpost
    expect(err(r.state, 1, { type: 'buildShip', edge: seaE })).toBe('wrongStep');
    const inland = b.vertices.find((x) => x.hexes.length === 3 && x.hexes.every((h) => homeSet(b).has(h)) && !x.adjacent.includes(v) && x.id !== v)!;
    const s2 = must(r.state, 1, { type: 'buildOutpost', vertex: inland.id }).state;
    expect(validShipEdges(s2, 1)).toEqual([]);
    expect(err(s2, 1, { type: 'buildShip', edge: inland.edges[0]! })).toBe('invalidLocation');
  });

  it('a quick start keep may take one road and one ship', () => {
    let s = seaGame(2, 1, true);
    const b = s.board;
    const v0 = coastVertex(b, 2);
    const v1 = coastVertex(b, 1, new Set([v0, ...b.vertices[v0]!.adjacent]));
    const a = b.vertices.find((x) => x.hexes.length === 3 && x.hexes.every((h) => homeSet(b).has(h)) && ![v0, v1].includes(x.id) && !x.adjacent.includes(v0) && !x.adjacent.includes(v1))!;
    const c = b.vertices.find((x) => x.hexes.length === 3 && x.hexes.every((h) => homeSet(b).has(h)) && ![v0, v1, a.id].includes(x.id) && ![v0, v1, a.id].some((y) => x.adjacent.includes(y)))!;
    s = must(s, 0, { type: 'buildOutpost', vertex: a.id }).state;
    s = must(s, 0, { type: 'buildRoad', edge: a.edges[0]! }).state;
    s = must(s, 1, { type: 'buildOutpost', vertex: c.id }).state;
    s = must(s, 1, { type: 'buildRoad', edge: c.edges[0]! }).state;
    // round 2, seat 1: keep on the coast, a ship then a road
    expect(s.setup!.expecting).toBe('keep');
    s = must(s, 1, { type: 'buildOutpost', vertex: v1 }).state;
    const seaE = b.vertices[v1]!.edges.find((e) => kindOf(b, e) === 'sea')!;
    const coastE = b.vertices[v1]!.edges.find((e) => kindOf(b, e) === 'coast')!;
    s = must(s, 1, { type: 'buildShip', edge: seaE }).state;
    expect(s.current).toBe(1);
    // the road must touch the keep (it cannot continue the ship)
    for (const e of b.vertices[farEnd(b, seaE, v1)]!.edges) if (e !== seaE) expect(validRoadEdges(s, 1)).not.toContain(e);
    s = must(s, 1, { type: 'buildRoad', edge: coastE }).state;
    expect(s.current).toBe(0);
  });

  it('ship costs timber + wool and stops at 15 pieces', () => {
    expect(COSTS.ship).toEqual({ timber: 1, fiber: 1 });
    expect(PIECE_LIMITS.ship).toBe(15);
    const base = seaMain();
    const b = base.board;
    const v = coastVertex(b, 1);
    const seaE = b.vertices[v]!.edges.find((e) => kindOf(b, e) === 'sea')!;
    const s = withPieces(base, (x) => {
      x.buildings[v] = { owner: 0, kind: 'outpost' };
    });
    const r = must(s, 0, { type: 'buildShip', edge: seaE });
    expect(r.state.players[0]!.resources).toEqual({ ...RICH, timber: RICH.timber - 1, fiber: RICH.fiber - 1 });
    expect(err(edit(s, (x) => (x.players[0]!.resources = bag({ timber: 1 }))), 0, { type: 'buildShip', edge: seaE })).toBe('cannotAfford');
    expect(err(edit(s, (x) => (x.players[0]!.resources = bag({ fiber: 1 }))), 0, { type: 'buildShip', edge: seaE })).toBe('cannotAfford');
    must(edit(s, (x) => (x.players[0]!.resources = bag({ timber: 1, fiber: 1 }))), 0, { type: 'buildShip', edge: seaE });

    // 15 ships placed elsewhere: no more
    const far = b.edges.filter((e) => kindOf(b, e.id) === 'sea' && e.a !== v && e.b !== v).slice(0, 15).map((e) => e.id);
    const full = withPieces(s, (x) => {
      for (const e of far) x.sea!.ships[e] = 0;
    });
    expect(err(full, 0, { type: 'buildShip', edge: seaE })).toBe('noPiecesLeft');
    expect(validShipEdges(full, 0)).toEqual([]);
    expect(err(s, 0, { type: 'buildShip', edge: seaE + 0.5 })).toBe('invalidLocation');
  });

  it('longest route counts ships and changes between road and ship only at own buildings', () => {
    const base = seaMain();
    const b = base.board;
    const { vertices: V, edges: P } = pathToIslet(base);
    // 3 roads inland ending at V[0], then the ships
    const roads: number[] = [];
    let at = V[0]!;
    const seen = new Set<number>([at]);
    while (roads.length < 3) {
      const e = b.vertices[at]!.edges.find((x) => kindOf(b, x) !== 'sea' && !roads.includes(x) && !P.includes(x) && !seen.has(farEnd(b, x, at)));
      if (e === undefined) throw new Error('no inland road');
      roads.push(e);
      at = farEnd(b, e, at);
      seen.add(at);
    }
    const ships = P.slice(0, 2);
    const noJoint = withPieces(base, (x) => {
      for (const e of roads) x.roads[e] = 0;
      for (const e of ships) x.sea!.ships[e] = 0;
    });
    expect(routeLength(noJoint, 0)).toBe(3);
    const joint = withPieces(noJoint, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
    });
    expect(routeLength(joint, 0)).toBe(5);
    // building a ship updates the bonus
    const r = must(withPieces(joint, (x) => delete x.sea!.ships[ships[1]!]), 0, { type: 'buildShip', edge: ships[1]! });
    expect(r.state.longestRoute).toEqual({ owner: 0, length: 5 });
    expect(r.events).toContainEqual({ type: 'bonusChanged', bonus: 'longestRoute', owner: 0 });
    // an opponent building at the joint cuts it
    const cut = withPieces(joint, (x) => {
      x.buildings[V[0]!] = { owner: 1, kind: 'outpost' };
    });
    expect(routeLength(cut, 0)).toBe(3);
  });

  it('the bandit stays on land and the pirate at sea', () => {
    const base = edit(seaMain(), (x) => (x.step = 'moveBandit'));
    const b = base.board;
    expect(base.sea!.pirate).toBeNull(); // the pirate waits off the board until the first move
    const landHex = b.hexes.find((h) => isLand(b, h.id) && h.id !== base.bandit)!.id;
    const seaHex = b.hexes.find((h) => !isLand(b, h.id))!.id;
    const gold = b.hexes.find((h) => h.terrain === 'gold')!.id;
    // choices: every land hex but the bandit's, every sea hex but the pirate's
    const hexes = validBanditHexes(base);
    expect(hexes).toEqual(b.hexes.filter((h) => (isLand(b, h.id) ? h.id !== base.bandit : h.id !== base.sea!.pirate)).map((h) => h.id));
    expect(hexes).toContain(gold);
    expect(hexes).not.toContain(base.bandit);
    expect(b.hexes.filter((h) => !isLand(b, h.id)).every((h) => hexes.includes(h.id))).toBe(true); // any sea hex while it is off the board

    const toLand = must(base, 0, { type: 'moveBandit', hex: landHex });
    expect(toLand.state.bandit).toBe(landHex);
    expect(toLand.state.sea!.pirate).toBeNull();
    expect(toLand.events).toContainEqual({ type: 'banditMoved', seat: 0, hex: landHex });
    expect(toLand.state.step).toBe('actions');

    const toSea = must(base, 0, { type: 'moveBandit', hex: seaHex });
    expect(toSea.state.sea!.pirate).toBe(seaHex);
    expect(toSea.state.bandit).toBe(base.bandit);
    expect(toSea.events).toContainEqual({ type: 'pirateMoved', seat: 0, hex: seaHex });
    expect(toSea.events.some((e) => e.type === 'banditMoved')).toBe(false);
    expect(toSea.state.step).toBe('actions');

    // neither may stay put
    const placed = edit(toSea.state, (x) => (x.step = 'moveBandit'));
    expect(validBanditHexes(placed)).not.toContain(seaHex);
    expect(err(placed, 0, { type: 'moveBandit', hex: seaHex })).toBe('invalidLocation');
    expect(err(base, 0, { type: 'moveBandit', hex: base.bandit })).toBe('invalidLocation');
    expect(err(base, 0, { type: 'moveBandit', hex: -1 })).toBe('invalidLocation');
    expect(err(base, 0, { type: 'moveBandit', hex: b.hexes.length })).toBe('invalidLocation');

    // a raider card may move the pirate instead of the bandit
    const card = edit(seaMain(), (x) => {
      x.step = 'roll';
      x.dice = null;
      x.players[0]!.cards = ['raider'];
    });
    let r = must(card, 0, { type: 'playCard', card: 'raider' });
    expect(r.state.step).toBe('moveBandit');
    r = must(r.state, 0, { type: 'moveBandit', hex: seaHex });
    expect(r.state.sea!.pirate).toBe(seaHex);
    expect(r.state.step).toBe('roll');

    // the pirate blocks neither roads nor outposts: with it on a home-coast sea hex, a road on its edge is fine
    const v = b.vertices.find((x) => x.hexes.length === 3 && x.hexes.some((h) => homeSet(b).has(h)) && x.hexes.some((h) => !isLand(b, h)))!;
    const coast = v.edges.find((e) => kindOf(b, e) === 'coast')!;
    const shoreSea = edgeHexes(b, coast).find((h) => !isLand(b, h))!;
    const s = withPieces(seaMain(), (x) => {
      x.sea!.pirate = shoreSea;
      x.buildings[v.id] = { owner: 0, kind: 'outpost' };
    });
    expect(roadSpotOk(s, 0, coast)).toBe(true);
    expect(must(s, 0, { type: 'buildRoad', edge: coast }).state.roads[coast]).toBe(0);
    expect(shipSpotOk(s, 0, coast)).toBe(false);
  });

  it('the pirate is inactive until first moved: it blocks no ship and robs nobody', () => {
    const base = seaMain();
    const b = base.board;
    expect(base.sea!.pirate).toBeNull();
    for (const e of b.edges) expect(nextToPirate(base, e.id)).toBe(false);
    // a ship on any sea hex edge: moving the pirate off the board start steals only once it lands
    const { vertices: V, edges: P } = pathToIslet(base);
    const s = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
      x.sea!.ships[P[0]!] = 0;
      x.step = 'moveBandit';
    });
    const hex = edgeHexes(b, P[0]!).find((h) => !isLand(b, h))!;
    expect(shipSpotOk(s, 0, P[1]!)).toBe(true);
    const r = must(s, 0, { type: 'moveBandit', hex });
    expect(r.state.sea!.pirate).toBe(hex);
    expect(shipSpotOk(r.state, 0, P[0]!)).toBe(false);
  });

  it('the pirate steals from players with ships on its edges', () => {
    const base = edit(seaMain(), (x) => (x.step = 'moveBandit'));
    const b = base.board;
    // a coastal sea hex (one corner touches land), not the pirate's
    const H = b.hexes.find(
      (h) => !isLand(b, h.id) && h.id !== base.sea!.pirate && h.vertices.some((v) => b.vertices[v]!.hexes.some((x) => isLand(b, x))),
    )!.id;
    const [e1, e2, e0] = hexEdgeIds(b, H);
    const shore = b.hexes[H]!.vertices.find((v) => b.vertices[v]!.hexes.some((x) => isLand(b, x)))!;
    const s = withPieces(base, (x) => {
      x.sea!.ships[e1!] = 1;
      x.sea!.ships[e2!] = 2;
      x.sea!.ships[e0!] = 0;
      x.players[1]!.resources = bag({ ore: 1 });
      x.players[2]!.resources = bag({ grain: 1 });
    });
    const two = must(s, 0, { type: 'moveBandit', hex: H });
    expect(two.state.step).toBe('steal');
    expect(two.state.stealCandidates).toEqual([1, 2]);
    const stolen = must(two.state, 0, { type: 'steal', victim: 1 });
    expect(stolen.events).toContainEqual({ type: 'stole', seat: 0, victim: 1 });
    expect(stolen.state.players[1]!.resources).toEqual(bag({}));
    expect(stolen.state.players[0]!.resources.ore).toBe(RICH.ore + 1);
    expect(stolen.state.step).toBe('actions');

    // one victim with cards: taken at once; an empty hand is skipped
    const one = must(withPieces(s, (x) => (x.players[2]!.resources = bag({}))), 0, { type: 'moveBandit', hex: H });
    expect(one.state.step).toBe('actions');
    expect(one.events).toContainEqual({ type: 'stole', seat: 0, victim: 1 });

    // buildings on the pirate's corners are not robbed: only ships count
    const onlyBuilding = withPieces(base, (x) => {
      x.buildings[shore] = { owner: 1, kind: 'outpost' };
      x.players[1]!.resources = bag({ ore: 1 });
    });
    const none = must(onlyBuilding, 0, { type: 'moveBandit', hex: H });
    expect(none.state.step).toBe('actions');
    expect(none.events.some((e) => e.type === 'stole')).toBe(false);
    // and the bandit ignores ships: a ship on a land hex's coastal edge is not robbed
    const landHex = b.vertices[shore]!.hexes.find((x) => isLand(b, x) && x !== base.bandit)!;
    const coastE = hexEdgeIds(b, landHex).find((e) => kindOf(b, e) === 'coast')!;
    const shipOnly = withPieces(base, (x) => {
      x.sea!.ships[coastE] = 1;
      x.players[1]!.resources = bag({ ore: 1 });
    });
    const banditMove = must(shipOnly, 0, { type: 'moveBandit', hex: landHex });
    expect(banditMove.events.some((e) => e.type === 'stole')).toBe(false);
  });

  it('no ship building or moving next to the pirate', () => {
    const base = seaMain();
    const b = base.board;
    const { vertices: V, edges: P } = pathToIslet(base);
    const s = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
      x.sea!.ships[P[0]!] = 0;
      x.sea!.ships[P[1]!] = 0;
      x.step = 'moveBandit';
    });
    // the pirate moves (by the action) onto a sea hex beside the second ship
    const pirateHex = edgeHexes(b, P[1]!).find((h) => !isLand(b, h) && h !== base.sea!.pirate)!;
    const moved = must(s, 0, { type: 'moveBandit', hex: pirateHex }).state;
    expect(moved.sea!.pirate).toBe(pirateHex);
    const pe = new Set(hexEdgeIds(b, pirateHex));
    for (const e of validShipEdges(moved, 0)) expect(pe.has(e)).toBe(false);
    for (const e of pe) if (moved.sea!.ships[e] === undefined && moved.roads[e] === undefined) expect(err(moved, 0, { type: 'buildShip', edge: e })).toBe('invalidLocation');
    expect(movableShips(moved, 0)).not.toContain(P[1]);
    // a ship already on a pirate edge cannot be lifted, even to an edge that is legal without the pirate
    const unpirated = edit(moved, (x) => (x.sea!.pirate = null));
    const target = [...pe].find((e) => e !== P[1] && shipSpotOk(unpirated, 0, e));
    expect(target).toBeDefined();
    expect(shipSpotOk(moved, 0, target!)).toBe(false);
    expect(shipTargets(moved, 0, P[1]!)).toEqual([]);
    expect(err(moved, 0, { type: 'moveShip', from: P[1]!, to: target! })).toBe('invalidLocation');
  });

  it('gold fields pay a chosen resource: 1 per outpost, 2 per keep', () => {
    const base = edit(seaMain(2), (x) => {
      x.step = 'roll';
      x.dice = null;
    });
    const b = base.board;
    const G = b.hexes.find((h) => h.terrain === 'gold')!;
    const others = b.hexes.filter((h) => h.terrain === 'gold' && h.id !== G.id && h.number === G.number);
    expect(others).toEqual([]); // seed 2: the two gold fields have different numbers
    const s = withPieces(base, (x) => {
      x.buildings[G.vertices[0]!] = { owner: 1, kind: 'outpost' };
      x.buildings[G.vertices[2]!] = { owner: 2, kind: 'keep' };
      for (const p of x.players) p.resources = bag({});
    });
    const r = must(s, 0, { type: 'roll', dice: diceFor(G.number!) });
    expect(r.events).toContainEqual({ type: 'goldOwed', counts: { 1: 1, 2: 2 } });
    expect(r.state.step).toBe('goldPick');
    expect(r.state.sea!.goldPicks).toEqual({ 1: 1, 2: 2 });
    // gold itself hands out nothing until picked
    const produced = r.events.find((e) => e.type === 'produced');
    expect(produced).toBeDefined();
    for (const p of r.state.players) expect(p.resources).toEqual(s.players[p.seat]!.resources);

    // the bandit on the gold field stops it
    const blocked = must(withPieces(s, (x) => (x.bandit = G.id)), 0, { type: 'roll', dice: diceFor(G.number!) });
    expect(blocked.state.step).toBe('actions');
    expect(blocked.state.sea!.goldPicks).toEqual({});
    expect(blocked.events.some((e) => e.type === 'goldOwed')).toBe(false);
    // another number: no gold owed
    const other = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12].find((n) => !b.hexes.some((h) => h.terrain === 'gold' && h.number === n))!;
    const plain = must(s, 0, { type: 'roll', dice: diceFor(other) });
    expect(plain.state.step).toBe('actions');
    expect(plain.state.sea!.goldPicks).toEqual({});
  });

  it('gold picks must match the owed count and block the turn', () => {
    const base = edit(seaMain(2), (x) => {
      x.step = 'roll';
      x.dice = null;
    });
    const b = base.board;
    const G = b.hexes.find((h) => h.terrain === 'gold')!;
    const s0 = withPieces(base, (x) => {
      x.buildings[G.vertices[0]!] = { owner: 1, kind: 'outpost' };
      x.buildings[G.vertices[2]!] = { owner: 2, kind: 'keep' };
    });
    // not before the roll
    expect(err(s0, 1, { type: 'pickGold', resources: bag({ ore: 1 }) })).toBe('wrongStep');
    const s = must(s0, 0, { type: 'roll', dice: diceFor(G.number!) }).state;
    expect(s.step).toBe('goldPick');
    // the turn waits: the current seat can do nothing else
    expect(err(s, 0, { type: 'endTurn' })).toBe('wrongStep');
    expect(err(s, 0, { type: 'buyCard' })).toBe('wrongStep');
    expect(err(s, 0, { type: 'bankTrade', give: 'ore', want: 'grain' })).toBe('wrongStep');
    expect(err(s, 1, { type: 'endTurn' })).toBe('wrongStep');
    // only seats that owe, and exactly what they owe
    expect(err(s, 0, { type: 'pickGold', resources: bag({ ore: 1 }) })).toBe('invalidPick');
    expect(err(s, 1, { type: 'pickGold', resources: bag({ ore: 2 }) })).toBe('invalidPick');
    expect(err(s, 1, { type: 'pickGold', resources: bag({}) })).toBe('invalidPick');
    expect(err(s, 1, { type: 'pickGold', resources: { ore: -1, grain: 2 } })).toBe('invalidPick');
    expect(err(s, 1, { type: 'pickGold', resources: 'ore' })).toBe('invalidPick');
    expect(err(s, 2, { type: 'pickGold', resources: bag({ ore: 1 }) })).toBe('invalidPick');

    const a = must(s, 1, { type: 'pickGold', resources: bag({ ore: 1 }) });
    expect(a.events).toContainEqual({ type: 'goldPicked', seat: 1, resources: bag({ ore: 1 }) });
    expect(a.state.players[1]!.resources.ore).toBe(s.players[1]!.resources.ore + 1);
    expect(a.state.step).toBe('goldPick');
    expect(a.state.sea!.goldPicks).toEqual({ 2: 2 });
    expect(err(a.state, 1, { type: 'pickGold', resources: bag({ ore: 1 }) })).toBe('invalidPick');
    expect(err(a.state, 0, { type: 'endTurn' })).toBe('wrongStep');

    const done = must(a.state, 2, { type: 'pickGold', resources: bag({ grain: 1, stone: 1 }) });
    expect(done.state.step).toBe('actions');
    expect(done.state.sea!.goldPicks).toEqual({});
    expect(done.state.players[2]!.resources.grain).toBe(s.players[2]!.resources.grain + 1);
    expect(done.state.players[2]!.resources.stone).toBe(s.players[2]!.resources.stone + 1);
    must(done.state, 0, { type: 'endTurn' });
    // classic games know no gold picks
    expect(err(edit(newGame(), (x) => ((x.phase = 'main'), (x.setup = null))), 0, { type: 'pickGold', resources: bag({ ore: 1 }) })).toBe('badAction');
  });

  it('island bonus once per seat per island, never on the home island', () => {
    const base = seaMain();
    const b = base.board;
    const islets = b.islands!;
    const verticesOf = (i: number) => b.vertices.filter((v) => v.hexes.some((h) => islets[i]!.includes(h))).map((v) => v.id);
    const A = 1;
    const B = 2;
    const [a1, a2, a3] = (() => {
      const picked: number[] = [];
      for (const v of verticesOf(A)) if (picked.every((p) => p !== v && !b.vertices[p]!.adjacent.includes(v))) picked.push(v);
      return picked;
    })();
    expect(a3).toBeDefined();
    const b1 = verticesOf(B)[0]!;
    const home = b.vertices.find((v) => v.hexes.length === 3 && v.hexes.every((h) => homeSet(b).has(h)))!.id;
    let s = withPieces(base, (x) => {
      for (const v of [a1!, a2!, a3!, b1, home]) link(x, v === a2 ? 1 : 0, v);
    });
    const pts0 = publicPoints(s, 0);

    // first outpost on islet A: +2
    let r = must(s, 0, { type: 'buildOutpost', vertex: a1! });
    expect(r.events).toContainEqual({ type: 'islandBonus', seat: 0, island: A });
    expect(r.state.sea!.islandBonus[0]).toEqual([A]);
    expect(publicPoints(r.state, 0)).toBe(pts0 + 3);
    expect(getView(r.state, 1).players[0]!.publicPoints).toBe(pts0 + 3);
    s = r.state;

    // a second outpost on the same islet: no bonus
    r = must(s, 0, { type: 'buildOutpost', vertex: a3! });
    expect(r.events.some((e) => e.type === 'islandBonus')).toBe(false);
    expect(publicPoints(r.state, 0)).toBe(pts0 + 4);
    s = r.state;

    // upgrading there: no bonus either
    r = must(s, 0, { type: 'upgrade', vertex: a1!, to: 'keep' });
    expect(r.events.some((e) => e.type === 'islandBonus')).toBe(false);
    expect(r.state.sea!.islandBonus[0]).toEqual([A]);
    s = r.state;

    // the home island never pays
    r = must(s, 0, { type: 'buildOutpost', vertex: home });
    expect(r.events.some((e) => e.type === 'islandBonus')).toBe(false);
    s = r.state;

    // another islet pays again
    r = must(s, 0, { type: 'buildOutpost', vertex: b1 });
    expect(r.events).toContainEqual({ type: 'islandBonus', seat: 0, island: B });
    expect(r.state.sea!.islandBonus[0]).toEqual([A, B]);
    s = r.state;

    // another seat earns its own bonus on islet A
    r = must(edit(s, (x) => (x.current = 1)), 1, { type: 'buildOutpost', vertex: a2! });
    expect(r.events).toContainEqual({ type: 'islandBonus', seat: 1, island: A });
    expect(r.state.sea!.islandBonus[1]).toEqual([A]);
    expect(r.state.sea!.islandBonus[0]).toEqual([A, B]);
    expect(publicPoints(r.state, 1)).toBe(publicPoints(s, 1) + 3);
    // classic games: no bonus field at all
    expect(publicPoints(newGame(), 0)).toBe(0);
  });

  it('longest route counts ships and switches only at own buildings', () => {
    const base = seaMain();
    const b = base.board;
    const { vertices: V, edges: P } = pathToIslet(base);
    // a building at V[0], ships P[0], P[1] and a one-ship branch at V[1]
    const branch = b.vertices[V[1]!]!.edges.find(
      (e) => !P.includes(e) && kindOf(b, e) !== 'land' && !edgeHexes(b, e).includes(base.sea!.pirate ?? -1),
    );
    expect(branch).toBeDefined();
    const roads: number[] = [];
    let at = V[0]!;
    const seen = new Set<number>([at]);
    while (roads.length < 3) {
      const e = b.vertices[at]!.edges.find((x) => kindOf(b, x) !== 'sea' && !roads.includes(x) && !P.includes(x) && x !== branch && !seen.has(farEnd(b, x, at)));
      if (e === undefined) throw new Error('no inland road');
      roads.push(e);
      at = farEnd(b, e, at);
      seen.add(at);
    }
    // four pieces are not enough for the bonus, ships included
    const four = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
      for (const e of roads) x.roads[e] = 0;
      x.sea!.ships[P[0]!] = 0;
    });
    expect(routeLength(four, 0)).toBe(4);
    const r4 = must(four, 0, { type: 'buildShip', edge: P[1]! });
    expect(r4.state.longestRoute).toEqual({ owner: 0, length: 5 });

    // seat 1 holds the bonus with 5; seat 0 has 5 (3 roads + 2 ships) plus a side ship
    const mine = new Set<number>([...roads, ...P.slice(0, 3), branch!].flatMap((e) => [b.edges[e]!.a, b.edges[e]!.b]));
    const avoid = new Set<number>([...mine].flatMap((v) => [v, ...b.vertices[v]!.adjacent]));
    const theirs = findPath(b, 5, avoid);
    const tied = withPieces(four, (x) => {
      x.sea!.ships[P[1]!] = 0;
      x.sea!.ships[branch!] = 0;
      for (const e of theirs.edges) x.roads[e] = 1; // placement legality is irrelevant to the count
      x.longestRoute = { owner: 1, length: 5 };
    });
    expect(routeLength(tied, 0)).toBe(5);
    expect(routeLength(tied, 1)).toBe(5);
    // moving the side ship to the end of the chain makes 6 and takes the bonus
    expect(shipTargets(tied, 0, branch!)).toContain(P[2]);
    const moved = must(tied, 0, { type: 'moveShip', from: branch!, to: P[2]! });
    expect(routeLength(moved.state, 0)).toBe(6);
    expect(moved.state.longestRoute).toEqual({ owner: 0, length: 6 });
    expect(moved.events).toContainEqual({ type: 'bonusChanged', bonus: 'longestRoute', owner: 0 });
  });

  it('a ship end at an opponent building counts as open', () => {
    const base = seaMain();
    const { vertices: V, edges: P } = pathToIslet(base);
    const s = withPieces(base, (x) => {
      x.buildings[V[0]!] = { owner: 0, kind: 'outpost' };
      x.sea!.ships[P[0]!] = 0;
      x.buildings[V[1]!] = { owner: 1, kind: 'outpost' };
    });
    // V[1] holds no piece of seat 0, so the ship's end there is open and it may move
    expect(movableShips(s, 0)).toEqual([P[0]]);
    expect(shipTargets(s, 0, P[0]!).length).toBeGreaterThan(0);
  });

  it('caravan builds roads or ships', () => {
    const base = seaMain();
    const b = base.board;
    const v = coastVertex(b, 2);
    const landE = b.vertices[v]!.edges.find((e) => kindOf(b, e) === 'land')!;
    const coastE = b.vertices[v]!.edges.filter((e) => kindOf(b, e) === 'coast');
    const s = withPieces(base, (x) => {
      x.buildings[v] = { owner: 0, kind: 'outpost' };
      x.players[0]!.resources = bag({});
      x.players[0]!.cards = ['caravan'];
    });
    // one ship and one road
    let r = must(s, 0, { type: 'playCard', card: 'caravan' });
    expect(r.state.freeRoads).toBe(2);
    r = must(r.state, 0, { type: 'buildShip', edge: coastE[0]! });
    expect(r.state.freeRoads).toBe(1);
    expect(r.state.sea!.ships[coastE[0]!]).toBe(0);
    r = must(r.state, 0, { type: 'buildRoad', edge: landE });
    expect(r.state.freeRoads).toBe(0);
    expect(r.state.players[0]!.resources).toEqual(bag({}));
    expect(err(r.state, 0, { type: 'buildShip', edge: coastE[1]! })).toBe('cannotAfford');
    // two ships
    r = must(s, 0, { type: 'playCard', card: 'caravan' });
    r = must(r.state, 0, { type: 'buildShip', edge: coastE[0]! });
    r = must(r.state, 0, { type: 'buildShip', edge: coastE[1]! });
    expect(r.state.freeRoads).toBe(0);
    expect(r.state.players[0]!.resources).toEqual(bag({}));
    // no road pieces left: the caravan still gives two ships
    const far = b.edges.filter((e) => kindOf(b, e.id) === 'land' && e.a !== v && e.b !== v).slice(0, PIECE_LIMITS.road).map((e) => e.id);
    const noRoads = withPieces(s, (x) => {
      for (const e of far) x.roads[e] = 0;
    });
    r = must(noRoads, 0, { type: 'playCard', card: 'caravan' });
    expect(r.state.freeRoads).toBe(2);
    r = must(r.state, 0, { type: 'buildShip', edge: coastE[0]! });
    expect(r.state.freeRoads).toBe(1);
  });

  it('the sea state starts with the pirate off the board', () => {
    expect(initialSea(3).pirate).toBeNull();
  });

  it('classic games are unchanged by the sea rules', () => {
    const s = newGame();
    expect(applyAction(s, 0, { type: 'buildShip', edge: 0 }).ok).toBe(false);
    const seat: Seat = 0;
    expect(validShipEdges(s, seat)).toEqual([]);
    expect(movableShips(s, seat)).toEqual([]);
    expect(shipSpotOk(s, seat, 0)).toBe(false);
  });
});

describe('sea playthrough', () => {
  it.each([
    [3, 1],
    [3, 2],
    [3, 3],
    [5, 1],
    [5, 2],
  ])('sea games with random bots finish or run 4000 steps without breaking invariants (%i players, seed %i)', (n, seed) => {
    const rng: Rng = { s: seed * 7919 + 3 };
    let s = deepFreeze(
      createGame({ mapSize: n > 4 ? 'large' : 'standard', seed, targetPoints: 14, variant: 'sea' }, players(n)),
    );
    const seen = new Set<string>();
    let steps = 0;
    for (; steps < 4000 && s.phase !== 'finished'; steps++) {
      const m = botMove(s, rng);
      const r = applyAction(s, m.seat, m.action);
      if (!r.ok) throw new Error(`step ${steps} rejected: ${r.error} ${JSON.stringify(m)}`);
      s = deepFreeze(r.state);
      for (const e of r.events) seen.add(e.type);
      checkInvariants(s);
      if (steps % 20 === 0 || s.phase === 'finished') {
        for (let seat = -1; seat < n; seat++) {
          const v = getView(s, seat < 0 ? null : seat);
          expect(JSON.parse(JSON.stringify(v))).toEqual(v);
          expect(v.sea).toEqual(s.sea); // ships, pirate and bonuses are public
          for (const p of v.players) {
            if (p.seat === v.you) for (const k of RESOURCES) expect(p.resources![k]).toBeGreaterThanOrEqual(0);
            else expect(p.resources).toBeNull();
          }
        }
      }
    }
    expect(seen).toContain('rolled');
    expect(seen).toContain('built');
    if (s.phase === 'finished') expect(s.winner).not.toBeNull();
  });

  it('bots build ships, move ships and move the pirate across games', () => {
    const seen = new Set<string>();
    for (const seed of [1, 2, 3, 4]) {
      const rng: Rng = { s: seed * 104729 + 1 };
      let s = createGame({ mapSize: 'standard', seed, targetPoints: 14, variant: 'sea' }, players(3));
      for (let i = 0; i < 2500 && s.phase !== 'finished'; i++) {
        const m = botMove(s, rng);
        const r = applyAction(s, m.seat, m.action);
        if (!r.ok) throw new Error(r.error);
        s = r.state;
        for (const e of r.events) seen.add(e.type === 'built' ? `built:${e.kind}` : e.type);
      }
    }
    expect(seen).toContain('built:ship');
    expect(seen).toContain('shipMoved');
    expect(seen).toContain('pirateMoved');
  });
});
