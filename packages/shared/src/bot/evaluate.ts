// How good a position is for a seat: estimated rounds until it reaches the target. Works on a PlayerView only.
import { bankRate, distanceOk, routeLength } from '../engine/rules';
import {
  type Board,
  COSTS,
  MIN_RAIDERS_FOR_BONUS,
  MIN_ROUTE_FOR_BONUS,
  type PlayerView,
  RESOURCES,
  type ResourceBag,
  type Seat,
  TERRAIN_RESOURCE,
} from '../types';
import type { Weights } from './weights.v0';

/** Cards per kind, in RESOURCES order. */
export type Vec = number[];
export const vec = (b: Partial<ResourceBag>): Vec => RESOURCES.map((r) => b[r] ?? 0);
export const sum = (v: Vec): number => v[0]! + v[1]! + v[2]! + v[3]! + v[4]!;
export const plus = (a: Vec, b: Vec, k = 1): Vec => a.map((x, i) => x + k * b[i]!);
export const covers = (hand: Vec, cost: Vec): boolean => hand.every((x, i) => x >= cost[i]! - 1e-9);
export const COST = { road: vec(COSTS.road), outpost: vec(COSTS.outpost), keep: vec(COSTS.keep), card: vec(COSTS.card) };
/** Estimates stop here: a seat that far away is simply "not winning". */
export const FAR = 60;

export const pips = (n: number | null): number => (n === null ? 0 : 6 - Math.abs(7 - n));

interface Geo {
  /** Resource index of a hex, -1 for none. */
  kind: number[];
  pips: number[];
  /** Harbour a vertex opens: resource index, 5 = any, -1 = none. */
  port: number[];
}
const geos = new WeakMap<Board, Geo>();
export function geo(b: Board): Geo {
  let g = geos.get(b);
  if (!g) {
    const port = b.vertices.map(() => -1);
    for (const h of b.harbors ?? []) {
      const e = b.edges[h.edge]!;
      port[e.a] = port[e.b] = h.kind === 'any' ? 5 : RESOURCES.indexOf(h.kind);
    }
    g = {
      kind: b.hexes.map((h) => {
        const r = TERRAIN_RESOURCE[h.terrain];
        return r ? RESOURCES.indexOf(r) : -1;
      }),
      pips: b.hexes.map((h) => pips(h.number)),
      port,
    };
    geos.set(b, g);
  }
  return g;
}

/** Cards per round an outpost on `v` makes (`blocked` of the bandit's hex). */
export function yieldAt(view: PlayerView, v: number, blocked: number): Vec {
  const g = geo(view.board);
  const out = [0, 0, 0, 0, 0];
  for (const h of view.board.vertices[v]!.hexes) {
    if (g.kind[h]! >= 0) out[g.kind[h]!]! += (g.pips[h]! / 36) * view.players.length * (h === view.bandit ? blocked : 1);
  }
  return out;
}

/** Roads `seat` needs to reach each vertex (0 = there already, 99 = out of reach), at most `max`. */
export function roadDistances(view: PlayerView, seat: Seat, max: number): number[] {
  const { vertices, edges } = view.board;
  const dist = vertices.map(() => 99);
  let front: number[] = [];
  const start = (v: number) => {
    const b = view.buildings[v];
    if (dist[v] === 0 || (b && b.owner !== seat)) return;
    dist[v] = 0;
    front.push(v);
  };
  for (const e in view.roads) {
    if (view.roads[e] !== seat) continue;
    start(edges[Number(e)]!.a);
    start(edges[Number(e)]!.b);
  }
  for (const v in view.buildings) if (view.buildings[v]!.owner === seat) start(Number(v));
  for (let d = 1; d <= max && front.length; d++) {
    const next: number[] = [];
    for (const v of front) {
      for (const e of vertices[v]!.edges) {
        if (view.roads[e] !== undefined) continue;
        const u = edges[e]!.a === v ? edges[e]!.b : edges[e]!.a;
        if (dist[u]! <= d) continue;
        dist[u] = d;
        const b = view.buildings[u];
        if (!b || b.owner === seat) next.push(u);
      }
    }
    front = next;
  }
  return dist;
}

/** Fewest roads any rival of `seat` needs to each vertex. */
export function rivalDistances(view: PlayerView, seat: Seat): number[] {
  const out = view.board.vertices.map(() => 99);
  for (const p of view.players) {
    if (p.seat === seat || p.piecesLeft.outpost <= 0) continue;
    roadDistances(view, p.seat, 3).forEach((d, v) => {
      if (d < out[v]!) out[v] = d;
    });
  }
  return out;
}

interface Spot {
  vertex: number;
  roads: number;
  gain: Vec;
  port: number;
}

/** Everything the race estimate needs about a seat. */
export interface Race {
  points: number;
  hand: Vec;
  income: Vec;
  rates: Vec;
  /** Production an upgrade would add, per own outpost. */
  ups: Vec[];
  spots: Spot[];
  left: { road: number; outpost: number; keep: number };
  /** Roads missing to the longest road bonus (0: owned already or hopeless). */
  route: number;
  /** Raiders still to play for the guard bonus (0: owned already), and raiders in hand. */
  guard: number;
  raiders: number;
  cards: number;
}

export interface Extra {
  points?: number;
  raiders?: number;
  raidersPlayed?: number;
  hand: Vec;
}

/** Reads `seat`'s race out of the (possibly imagined) view. `reach` = rivalDistances. */
export function raceOf(view: PlayerView, seat: Seat, x: Extra, w: Weights, reach?: number[]): Race {
  const me = view.players[seat]!;
  const g = geo(view.board);
  const income = [0, 0, 0, 0, 0];
  const ups: Vec[] = [];
  let outposts = 0;
  let keeps = 0;
  for (const k in view.buildings) {
    const b = view.buildings[k]!;
    if (b.owner !== seat) continue;
    const y = yieldAt(view, Number(k), w.blocked);
    const n = b.kind === 'keep' ? 2 : 1;
    for (let i = 0; i < 5; i++) income[i]! += n * y[i]!;
    if (n === 1) {
      ups.push(y);
      outposts++;
    } else keeps++;
  }
  ups.sort((a, b) => sum(b) - sum(a));
  let roads = 0;
  for (const k in view.roads) if (view.roads[k] === seat) roads++;

  const dist = roadDistances(view, seat, 3);
  const spots: Spot[] = [];
  for (let v = 0; v < dist.length; v++) {
    const d = dist[v]!;
    if (d > 3 || !distanceOk(view, v)) continue;
    const rival = reach ? reach[v]! : 99;
    if (rival < d) continue;
    const y = yieldAt(view, v, 1);
    spots.push({ vertex: v, roads: d, gain: rival === d && d > 0 ? y.map((q) => q * w.contested) : y, port: g.port[v]! });
  }
  spots.sort((a, b) => (sum(b.gain) + 0.3) / (b.roads + 2) - (sum(a.gain) + 0.3) / (a.roads + 2));
  // an outpost closes the corners next to it: of two neighbours only the better one can still be had
  const open: Spot[] = [];
  for (const s of spots) {
    if (open.length < 5 && !open.some((o) => view.board.vertices[s.vertex]!.adjacent.includes(o.vertex))) open.push(s);
  }

  const own = view.longestRoute.owner === seat;
  let route = 0;
  let points = x.points ?? 0;
  const len = routeLength(view, seat);
  const beat = Math.max(MIN_ROUTE_FOR_BONUS, own ? 0 : view.longestRoute.length + 1);
  if (!own) {
    if (len >= beat) points += 2;
    else route = beat - len;
  }
  const played = me.raidersPlayed + (x.raidersPlayed ?? 0);
  let guard = 0;
  if (view.strongestGuard.owner !== seat) {
    const need = Math.max(MIN_RAIDERS_FOR_BONUS, view.strongestGuard.owner === null ? 0 : view.strongestGuard.count + 1);
    if (played >= need) points += 2;
    else guard = need - played;
  }
  return {
    points,
    hand: x.hand,
    income,
    rates: RESOURCES.map((r) => bankRate(view, seat, r)),
    ups,
    spots: open,
    left: { road: 15 - roads, outpost: 5 - outposts, keep: 4 - keeps },
    route,
    guard,
    raiders: x.raiders ?? 0,
    cards: view.deckCount,
  };
}

/** Rounds until `cost` can be paid from hand and production, surplus traded at the bank. */
function roundsTo(cost: Vec, hand: Vec, income: Vec, rates: Vec): number {
  let t = 0;
  // the shortfall falls ever slower as kinds are filled, so Newton steps from the left never overshoot
  for (let k = 0; k < 8; k++) {
    let f = 0;
    let slope = 0;
    for (let i = 0; i < 5; i++) {
      const x = hand[i]! + income[i]! * t - cost[i]!;
      const q = x < -1e-9 ? 1 : 1 / rates[i]!;
      f += x * q;
      slope += income[i]! * q;
    }
    if (f >= -1e-6) return t;
    if (slope <= 1e-9) return FAR;
    t -= f / slope;
    if (t > FAR) return FAR;
  }
  return t;
}

/** Hand after waiting `t` rounds and paying `cost`, what is missing traded in. */
function after(cost: Vec, hand: Vec, income: Vec, rates: Vec, t: number): Vec {
  const out = hand.map((x, i) => x + income[i]! * t - cost[i]!);
  let short = 0;
  for (let i = 0; i < 5; i++) {
    if (out[i]! < 0) {
      short -= out[i]!;
      out[i] = 0;
    }
  }
  while (short > 1e-6) {
    let best = -1;
    for (let i = 0; i < 5; i++) if (out[i]! > 1e-6 && (best < 0 || out[i]! / rates[i]! > out[best]! / rates[best]!)) best = i;
    if (best < 0) break;
    const n = Math.min(short, out[best]! / rates[best]!);
    out[best]! -= n * rates[best]!;
    short -= n;
  }
  return out;
}

const ADD = { points: 0.2, raider: 0.56 };

/**
 * Estimated rounds until the seat reaches `target`: again and again takes the aim with the best points (and
 * growth) per round, waits for it, pays it.
 */
export function rounds(r: Race, target: number, w: Weights): number {
  let { points, hand, income, rates, route, guard, raiders, cards } = r;
  const left = { ...r.left };
  const ups = r.ups.slice();
  const spots = r.spots.slice();
  let t = 0;
  for (let n = 0; n < 14 && points < target - 1e-6; n++) {
    const missing = target - points;
    const grow = w.growth * Math.min(1, missing / 5);
    let best = 0;
    let take: (() => void) | null = null;
    let cost: Vec = [];
    let wait = 0;
    const offer = (c: Vec, pts: number, more: number, least: number, f: () => void) => {
      const dt = Math.max(least, roundsTo(c, hand, income, rates));
      if (dt >= FAR) return;
      const value = (Math.min(pts, missing) + grow * more) / (dt + w.step);
      if (value > best) {
        best = value;
        take = f;
        cost = c;
        wait = dt;
      }
    };
    if (ups.length && left.keep > 0) {
      const y = ups[0]!;
      offer(COST.keep, 1, sum(y), 0, () => {
        ups.shift();
        income = plus(income, y);
        points += 1;
        left.keep--;
        left.outpost++;
      });
    }
    if (left.outpost > 0) {
      for (let i = 0; i < spots.length && i < 3; i++) {
        const s = spots[i]!;
        if (s.roads > left.road) continue;
        offer(s.roads ? plus(COST.outpost, COST.road, s.roads) : COST.outpost, 1, sum(s.gain), 0, () => {
          spots.splice(i, 1);
          income = plus(income, s.gain);
          ups.push(s.gain);
          points += 1;
          left.outpost--;
          left.road -= s.roads;
          if (s.port >= 0) rates = rates.map((q, k) => (s.port === k ? 2 : s.port === 5 ? Math.min(q, 3) : q));
        });
      }
    }
    if (route > 0 && route <= left.road) {
      offer(COST.road.map((q) => q * route * w.routeDoubt), 2, 0, 0, () => {
        points += 2;
        left.road -= route;
        route = 0;
      });
    }
    if (guard > 0) {
      const buy = Math.max(0, guard - raiders) / ADD.raider;
      if (buy <= cards) {
        offer(COST.card.map((q) => q * buy), 2 + buy * ADD.points, 0, guard, () => {
          points += 2 + buy * ADD.points;
          cards -= buy;
          guard = 0;
        });
      }
    }
    if (cards >= 1) {
      offer(COST.card, ADD.points, 0, 0, () => {
        points += ADD.points;
        raiders += ADD.raider;
        cards--;
      });
    }
    // out of reach, but a point more still counts: otherwise taking the last corner would look like a loss
    if (!take) return FAR + missing;
    hand = after(cost, hand, income, rates, wait);
    t += wait;
    (take as () => void)();
    if (t >= FAR) return FAR + target - points;
  }
  return points < target - 1e-6 ? Math.min(FAR, t + 4 * (target - points)) : t;
}

/** Rounds a seat needs from here with this hand (rivals: expected hand and cards). */
export function turnsToWin(view: PlayerView, seat: Seat, hand: ResourceBag, w: Weights, reach?: number[]): number {
  return rounds(raceOf(view, seat, seatExtra(view, seat, vec(hand)), w, reach), view.config.targetPoints, w);
}

/** Points and raiders of a seat beyond the board: exact for the viewer, expected for the rest. */
export function seatExtra(view: PlayerView, seat: Seat, hand: Vec): Extra {
  const p = view.players[seat]!;
  if (p.totalPoints !== null && p.cards && p.newCards) {
    return { points: p.totalPoints, raiders: [...p.cards, ...p.newCards].filter((c) => c === 'raider').length, hand };
  }
  return { points: p.publicPoints + ADD.points * p.cardCount, raiders: ADD.raider * p.cardCount, hand };
}

/** Worth of settling on `v` during setup, next to what the seat already produces (`have`, cards per round). */
export function spotValue(view: PlayerView, v: number, have: Vec, w: Weights): number {
  const y = yieldAt(view, v, 1);
  const scale = 36 / view.players.length; // back to pips
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const p = w.pip[RESOURCES[i]!];
    value += p * 3 * (Math.pow(((have[i]! + y[i]!) * scale) / 3, w.variety) - Math.pow((have[i]! * scale) / 3, w.variety));
  }
  const port = geo(view.board).port[v]!;
  if (port === 5) value += w.portAny;
  else if (port >= 0) value += w.portOwn * (have[port]! + y[port]!) * scale;
  // Gizli: nothing is shown, so count the land around instead
  return value + 0.01 * view.board.vertices[v]!.hexes.length;
}
