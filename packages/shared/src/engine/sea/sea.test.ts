import { describe, expect, it } from 'vitest';
import { type Board, COSTS, DEFAULT_RUSH, type GameState, PIECE_LIMITS, PLAYER_COLORS, type Seat } from '../../types';
import { applyAction, createGame } from '../game';
import { RICH, bag, edit, err, must, newGame } from '../testkit';
import { outpostSpotOk, roadSpotOk, routeLength, validOutpostVertices, validRoadEdges } from '../rules';
import { edgeKind, movableShips, shipSpotOk, shipTargets, validShipEdges } from './rules';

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
  const pirate = s.sea!.pirate;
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

// ---------- tests ----------

describe('sea games', () => {
  it('createGame accepts the sea variant with its own map and state', () => {
    const s = seaGame(4, 3);
    expect(s.config.variant).toBe('sea');
    expect(s.board.islands).toBeDefined();
    expect(s.board.hexes.length).toBe(61);
    expect(s.sea).toEqual({
      ships: {},
      pirate: s.board.pirateStart,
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
      (e) => !P.includes(e) && kindOf(b, e) !== 'land' && !edgeHexes(b, e).includes(base.sea!.pirate) && closed.roads[e] === undefined,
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

  it('classic games are unchanged by the sea rules', () => {
    const s = newGame();
    expect(applyAction(s, 0, { type: 'buildShip', edge: 0 }).ok).toBe(false);
    const seat: Seat = 0;
    expect(validShipEdges(s, seat)).toEqual([]);
    expect(movableShips(s, seat)).toEqual([]);
    expect(shipSpotOk(s, seat, 0)).toBe(false);
  });
});
