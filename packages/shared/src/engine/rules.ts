// Read-only rule helpers. They only look at public fields (plus the given seat's own resources),
// so they work on both the full GameState and a redacted PlayerView.
import {
  type Buyable,
  COMMODITIES,
  COSTS,
  type Commodity,
  type GameState,
  KNIGHTS_COSTS,
  PIECE_LIMITS,
  type PlayerView,
  RESOURCES,
  type Resource,
  type ResourceBag,
  type Seat,
  TERRAIN_RESOURCE,
  TRACKS,
  type Track,
} from '../types';
import { setupKeep } from './knights/setupRules';
import { edgeKind, setupShipSpotOk, touchesOwnShip, vertexOnHome, vertexOnLand } from './sea/rules';

/** Any object carrying the public board situation: works with both GameState and PlayerView. */
export type Situation = GameState | PlayerView;

export interface PieceCounts {
  road: number;
  outpost: number;
  keep: number;
}

export function pieceCounts(s: Situation, seat: Seat): PieceCounts {
  const c: PieceCounts = { road: 0, outpost: 0, keep: 0 };
  for (const k in s.roads) if (s.roads[k] === seat) c.road++;
  for (const k in s.buildings) {
    const b = s.buildings[k]!;
    if (b.owner === seat) c[b.kind]++;
  }
  return c;
}

/** Pieces still in the supply (never below 0: knights, a city lost with every village out adds one over the limit). */
export function piecesLeft(s: Situation, seat: Seat): PieceCounts {
  const c = pieceCounts(s, seat);
  return {
    road: Math.max(0, PIECE_LIMITS.road - c.road),
    outpost: Math.max(0, PIECE_LIMITS.outpost - c.outpost),
    keep: Math.max(0, PIECE_LIMITS.keep - c.keep),
  };
}

/**
 * Points everyone can see: buildings + bonuses (sea: +2 per island bonus; knights: +2 per metropolis, saviour
 * cards, revealed VP progress cards and +1 for the merchant).
 */
export function publicPoints(s: Situation, seat: Seat): number {
  const c = pieceCounts(s, seat);
  let p = c.outpost + c.keep * 2;
  if (s.longestRoute.owner === seat) p += 2;
  if (s.strongestGuard.owner === seat) p += 2;
  if (s.sea) p += 2 * (s.sea.islandBonus[seat]?.length ?? 0);
  const k = s.knights;
  if (k) {
    p += 2 * TRACKS.filter((t) => metropolisOwner(s, t) === seat).length;
    const vp = k.vp[seat];
    if (vp) p += vp.saviour + vp.cards;
    if (k.merchant?.owner === seat) p += 1;
  }
  return p;
}

/** Knights: the seat holding `track`'s metropolis, or null. */
export function metropolisOwner(s: Situation, track: Track): Seat | null {
  const v = s.knights?.metropolis[track];
  return v === null || v === undefined ? null : (s.buildings[v]?.owner ?? null);
}

/** Knights: own cities that carry no metropolis (they can take one, and the barbarians can take them). */
export function plainCities(s: Situation, seat: Seat): number[] {
  const metro = new Set(TRACKS.map((t) => s.knights?.metropolis[t]));
  const out: number[] = [];
  for (const k in s.buildings) {
    const b = s.buildings[k]!;
    if (b.owner === seat && b.kind === 'keep' && !metro.has(Number(k))) out.push(Number(k));
  }
  return out.sort((a, b) => a - b);
}

export function hasBag(have: ResourceBag, cost: Partial<ResourceBag>): boolean {
  for (const r of RESOURCES) if (have[r] < (cost[r] ?? 0)) return false;
  return true;
}

function validVertex(s: Situation, v: number): boolean {
  return Number.isInteger(v) && v >= 0 && v < s.board.vertices.length;
}
function validEdge(s: Situation, e: number): boolean {
  return Number.isInteger(e) && e >= 0 && e < s.board.edges.length;
}

/**
 * Distance rule: vertex is empty and so are all its neighbours. Knights: a vertex holding a knight (own or rival)
 * counts as taken; a knight on a neighbour does not matter.
 */
export function distanceOk(s: Situation, v: number): boolean {
  if (!validVertex(s, v) || s.buildings[v] || s.knights?.knights[v]) return false;
  for (const n of s.board.vertices[v]!.adjacent) if (s.buildings[n]) return false;
  return true;
}

export function touchesOwnRoad(s: Situation, seat: Seat, v: number): boolean {
  for (const e of s.board.vertices[v]!.edges) if (s.roads[e] === seat) return true;
  return false;
}

/** Sea: the edge holds a ship or has water on both sides, so no road can go there. */
function noRoadAtSea(s: Situation, e: number): boolean {
  return !!s.sea && (s.sea.ships[e] !== undefined || edgeKind(s.board, e) === 'sea');
}

/**
 * Main-phase outpost spot: distance rule + touches an own road (sea: or an own ship, and the vertex
 * touches land). Ignores turn, cost and piece limits.
 */
export function outpostSpotOk(s: Situation, seat: Seat, v: number): boolean {
  if (!distanceOk(s, v)) return false;
  if (!s.sea) return touchesOwnRoad(s, seat, v);
  return vertexOnLand(s.board, v) && (touchesOwnRoad(s, seat, v) || touchesOwnShip(s, seat, v));
}

/** Knights: a rival knight stands on `v` (it cuts `seat`'s roads and routes there like a rival building). */
function rivalKnightAt(s: Situation, seat: Seat, v: number): boolean {
  const k = s.knights?.knights[v];
  return !!k && k.owner !== seat;
}

/**
 * Main-phase road spot: empty edge connected to own building / own road (not through an opponent building or,
 * knights, an opponent knight).
 * Sea: not on a ship or an all-water edge; a ship never connects a road (only a building joins the two).
 */
export function roadSpotOk(s: Situation, seat: Seat, e: number): boolean {
  if (!validEdge(s, e) || s.roads[e] !== undefined || noRoadAtSea(s, e)) return false;
  const edge = s.board.edges[e]!;
  for (const v of [edge.a, edge.b]) {
    const b = s.buildings[v];
    if (b) {
      if (b.owner === seat) return true;
      continue; // opponent building blocks connection through this vertex
    }
    if (rivalKnightAt(s, seat, v)) continue;
    if (touchesOwnRoad(s, seat, v)) return true;
  }
  return false;
}

/**
 * Setup piece spot after the building: edge `e` touches the just-placed building, or (quick start second
 * piece) continues the first piece `setup.lastRoad` when `sameKind(lastRoad)` (a road never continues a
 * ship and vice versa). The caller checks the edge itself is free and of the right kind.
 */
export function setupPieceLinks(s: Situation, e: number, sameKind: (edge: number) => boolean): boolean {
  if (!s.setup || s.setup.lastVertex === null) return false;
  const edge = s.board.edges[e]!;
  if (edge.a === s.setup.lastVertex || edge.b === s.setup.lastVertex) return true;
  const lr = s.setup.lastRoad;
  if (lr === null || lr === undefined || !sameKind(lr)) return false;
  const prev = s.board.edges[lr]!;
  const me = s.buildings[s.setup.lastVertex]?.owner;
  for (const v of [prev.a, prev.b]) {
    if (v !== edge.a && v !== edge.b) continue;
    const b = s.buildings[v];
    // guard only: the distance rule means an opponent building can never sit next to the new keep's piece end
    if (!b || b.owner === me) return true; // an opponent building blocks the way through
  }
  return false;
}

/** Setup-phase road spot: empty edge touching the just-placed building (or, for a quick start second road, the first road's far end). */
export function setupRoadSpotOk(s: Situation, e: number): boolean {
  if (!validEdge(s, e) || s.roads[e] !== undefined || noRoadAtSea(s, e)) return false;
  return setupPieceLinks(s, e, (lr) => s.roads[lr] !== undefined);
}

/** Setup piece after the building: a road, or (sea) a ship instead. */
export function setupPieceSpotOk(s: Situation, e: number): boolean {
  return setupRoadSpotOk(s, e) || (!!s.sea && setupShipSpotOk(s, e));
}

/**
 * Setup vertex: distance rule (sea: on the home island), and the road(s) or ship(s) that must follow can
 * actually be placed (no soft-lock).
 */
export function setupVertexOk(s: Situation, seat: Seat, v: number): boolean {
  if (!s.setup || !distanceOk(s, v)) return false;
  if (s.sea && !vertexOnHome(s.board, v)) return false;
  // Gizli + sea: placing blind, a corner with water on two sides (one land tile) is closed
  if (s.sea && mapHidden(s) && s.board.vertices[v]!.hexes.filter((h) => s.board.hexes[h]!.terrain !== 'sea').length < 2) return false;
  const keep = s.setup.expecting === 'keep';
  const sim: Situation = {
    ...s,
    buildings: { ...s.buildings, [v]: { owner: seat, kind: keep ? 'keep' : 'outpost' } },
    setup: { ...s.setup, lastVertex: v, lastRoad: null },
  };
  const first = sim.board.edges.filter((e) => setupPieceSpotOk(sim, e.id));
  if (!keep || setupKeep(s.config).roads === 1) return first.length > 0; // knights: a keep with one road
  return first.some((e) => {
    const setup = { ...sim.setup!, lastRoad: e.id };
    const asRoad: Situation = { ...sim, roads: { ...sim.roads, [e.id]: seat }, setup };
    const asShip: Situation | null = sim.sea ? { ...sim, sea: { ...sim.sea, ships: { ...sim.sea.ships, [e.id]: seat } }, setup } : null;
    const options = [setupRoadSpotOk(sim, e.id) ? asRoad : null, asShip && setupShipSpotOk(sim, e.id) ? asShip : null];
    return options.some((next) => next !== null && next.board.edges.some((x) => setupPieceSpotOk(next, x.id)));
  });
}

/** Gizli: the map is hidden from the views (and placing is blind) until setup is over. */
export function mapHidden(s: Pick<Situation, 'config' | 'phase'>): boolean {
  return s.config.hidden === true && s.phase === 'setup';
}

/** Whether `seat` may build / buy / trade right now (classic: own turn after rolling; rush: any seat while running). */
export function inActions(s: Situation, seat: Seat): boolean {
  if (s.phase !== 'main') return false;
  if (s.rush) return s.step === 'running';
  return s.current === seat && s.step === 'actions';
}

/** Vertices where `seat` may place an outpost right now (setup: anywhere legal; main: connected to own road). Ignores cost. */
export function validOutpostVertices(s: Situation, seat: Seat): number[] {
  const out: number[] = [];
  if (s.phase === 'setup') {
    if (s.current !== seat || !s.setup || (s.setup.expecting !== 'outpost' && s.setup.expecting !== 'keep')) return out;
    for (const v of s.board.vertices) if (setupVertexOk(s, seat, v.id)) out.push(v.id);
    return out;
  }
  if (!inActions(s, seat) || piecesLeft(s, seat).outpost <= 0) return out;
  for (const v of s.board.vertices) if (outpostSpotOk(s, seat, v.id)) out.push(v.id);
  return out;
}

/** Edges where `seat` may place a road right now (setup: touching the just-placed outpost). Ignores cost. */
export function validRoadEdges(s: Situation, seat: Seat): number[] {
  const out: number[] = [];
  if (s.phase === 'setup') {
    if (s.current !== seat || !s.setup || s.setup.expecting !== 'road') return out;
    for (const e of s.board.edges) if (setupRoadSpotOk(s, e.id)) out.push(e.id);
    return out;
  }
  if (!inActions(s, seat) || piecesLeft(s, seat).road <= 0) return out;
  for (const e of s.board.edges) if (roadSpotOk(s, seat, e.id)) out.push(e.id);
  return out;
}

/** Own villages that can become cities (at least one city piece left). Ignores cost. */
export function validUpgradeVertices(s: Situation, seat: Seat): number[] {
  const out: number[] = [];
  if (!inActions(s, seat)) return out;
  const left = piecesLeft(s, seat);
  if (left.keep <= 0) return out;
  for (const k in s.buildings) {
    const b = s.buildings[k]!;
    if (b.owner === seat && b.kind === 'outpost') out.push(Number(k));
  }
  return out.sort((a, b) => a - b);
}

/**
 * Hexes the bandit may move to (every hex except its current one); [] unless a bandit move is pending
 * (RUSH: `rush.banditStep === 'moveBandit'` and nobody is discarding; with a `seat`, [] unless it is `rush.banditMover`).
 * Sea: land hexes but the bandit's (bandit) plus sea hexes but the pirate's (pirate).
 */
export function validBanditHexes(s: Situation, seat?: Seat): number[] {
  if (s.phase !== 'main') return [];
  if (s.rush && seat !== undefined && s.rush.banditMover !== seat) return [];
  const pending = s.rush ? s.step === 'running' && s.rush.banditStep === 'moveBandit' : s.step === 'moveBandit';
  if (!pending) return [];
  const sea = s.sea;
  if (sea) return s.board.hexes.filter((h) => h.id !== (h.terrain === 'sea' ? (sea.pirate ?? -1) : s.bandit)).map((h) => h.id);
  return s.board.hexes.filter((h) => h.id !== s.bandit).map((h) => h.id);
}

/**
 * How many `give` the bank asks for one card: 4, 3 or 2 (see RULES.md).
 * Knights: `give` may be a commodity (4:1, generic harbour 3:1, special harbours never; trade level 3: 2:1 for
 * every commodity); Merchant Fleet makes each chosen card 2:1 and the merchant its hex's resource for its owner.
 */
export function bankRate(s: Situation, seat: Seat, give: Resource | Commodity): number {
  if (s.rush ? s.rush.bargain.includes(seat) : s.bargainActive && s.current === seat) return 2;
  const k = s.knights;
  if (k) {
    if (k.turnFx.fleet.includes(give) && s.current === seat) return 2;
    if (k.merchant?.owner === seat && TERRAIN_RESOURCE[s.board.hexes[k.merchant.hex]?.terrain ?? 'sea'] === give) return 2;
  }
  const commodity = (COMMODITIES as readonly string[]).includes(give);
  if (commodity && (k?.levels[seat]?.trade ?? 0) >= 3) return 2;
  let rate = 4;
  for (const h of s.board.harbors ?? []) {
    const e = s.board.edges[h.edge];
    if (!e) continue;
    const owns = [e.a, e.b].some((v) => s.buildings[v]?.owner === seat);
    if (!owns) continue;
    if (h.kind === give) return 2;
    if (h.kind === 'any') rate = Math.min(rate, 3);
  }
  return rate;
}

/** Harbours seat can use (has a building on either end of the harbour edge). */
export function harborsOf(s: Situation, seat: Seat) {
  return (s.board.harbors ?? []).filter((h) => {
    const e = s.board.edges[h.edge];
    return !!e && [e.a, e.b].some((v) => s.buildings[v]?.owner === seat);
  });
}

/** Whether seat holds the cost. For a PlayerView only meaningful for the viewer's own seat. */
export function canAfford(s: Situation, seat: Seat, item: Buyable): boolean {
  const res = s.players[seat]?.resources;
  const cost = item === 'keep' && s.knights?.turnFx.medicine ? KNIGHTS_COSTS.medicine : COSTS[item]; // knights: Medicine
  if (!res || !cost) return false;
  return hasBag(res, cost);
}

/**
 * Length of seat's longest continuous route (no edge reused; opponent buildings, and knights' opponent knights,
 * cut the route at their vertex).
 * Sea: roads and ships form one route, but it changes between road and ship only at an own building.
 */
export function routeLength(s: Situation, seat: Seat): number {
  const at = new Map<number, { id: number; ship: boolean }[]>();
  const add = (k: string, ship: boolean) => {
    const e = s.board.edges[Number(k)]!;
    for (const v of [e.a, e.b]) {
      const list = at.get(v);
      if (list) list.push({ id: e.id, ship });
      else at.set(v, [{ id: e.id, ship }]);
    }
  };
  for (const k in s.roads) if (s.roads[k] === seat) add(k, false);
  if (s.sea) for (const k in s.sea.ships) if (s.sea.ships[k] === seat) add(k, true);
  const blocked = (v: number) => {
    const b = s.buildings[v];
    return (!!b && b.owner !== seat) || rivalKnightAt(s, seat, v);
  };
  const used = new Set<number>();
  const walk = (v: number, cameByShip: boolean | null): number => {
    let best = 0;
    const own = s.buildings[v]?.owner === seat;
    for (const { id: e, ship } of at.get(v) ?? []) {
      if (used.has(e)) continue;
      if (cameByShip !== null && cameByShip !== ship && !own) continue;
      used.add(e);
      const edge = s.board.edges[e]!;
      const other = edge.a === v ? edge.b : edge.a;
      const len = 1 + (blocked(other) ? 0 : walk(other, ship));
      used.delete(e);
      if (len > best) best = len;
    }
    return best;
  };
  let best = 0;
  for (const v of at.keys()) best = Math.max(best, walk(v, null));
  return best;
}
