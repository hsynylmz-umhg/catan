// Muhafızlar (Wardens): knights. Hire (fiber + ore, basic, inactive) on an empty vertex touching an own road (no
// distance rule), promote (fiber + ore, once per knight per turn; strong → mighty needs politics 3), activate (grain).
// An active knight that was not activated this turn may act once, then is inactive: move along own roads, displace
// a weaker rival knight, or chase the bandit (after the first barbarian attack). Two knights per level per seat.
// The `actions`-step actions take the current seat (the caller checks turn and step); the helpers ignore turn and cost.
import {
  type ActionError,
  type GameEvent,
  type GameState,
  KNIGHTS_COSTS,
  KNIGHTS_PER_LEVEL,
  type KnightPiece,
  type Seat,
} from '../../types';
import { moveBanditFor, pay, updateLongestRoute } from '../build';
import { type Situation, hasBag, touchesOwnRoad } from '../rules';
import { waitFor } from './pending';

type Level = KnightPiece['level'];

const isVertex = (s: Situation, v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < s.board.vertices.length;

/** Nothing (building or knight) stands on `v`. */
function vertexFree(s: Situation, v: number): boolean {
  return !s.buildings[v] && !s.knights?.knights[v];
}

/** `seat`'s knights of `level` on the board. */
export function knightCount(s: Situation, seat: Seat, level: Level): number {
  return Object.values(s.knights?.knights ?? {}).filter((k) => k.owner === seat && k.level === level).length;
}

/** The knight may act now: active, and not activated this turn. */
export function knightCanAct(s: Situation, k: KnightPiece): boolean {
  return k.active && k.activatedTurn !== s.turn;
}

function ownKnight(s: Situation, seat: Seat, v: unknown): KnightPiece | null {
  if (!isVertex(s, v)) return null;
  const k = s.knights?.knights[v];
  return k && k.owner === seat ? k : null;
}

/**
 * What `seat` reaches from `from` over its own roads: `free` empty vertices and `rivals` vertices holding a rival
 * knight (the way ends there). Own buildings and own knights may be passed; rival pieces may not. `from` itself
 * is never in the result.
 */
function reach(s: Situation, seat: Seat, from: number): { free: number[]; rivals: number[] } {
  const free: number[] = [];
  const rivals: number[] = [];
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length > 0) {
    const v = queue.shift()!;
    for (const e of s.board.vertices[v]!.edges) {
      if (s.roads[e] !== seat) continue;
      const edge = s.board.edges[e]!;
      const n = edge.a === v ? edge.b : edge.a;
      if (seen.has(n)) continue;
      seen.add(n);
      const b = s.buildings[n];
      const k = s.knights?.knights[n];
      if (k && k.owner !== seat) {
        rivals.push(n);
        continue;
      }
      if (b && b.owner !== seat) continue;
      if (!b && !k) free.push(n);
      queue.push(n);
    }
  }
  return { free: free.sort((a, b) => a - b), rivals: rivals.sort((a, b) => a - b) };
}

/** Empty vertices joined to `from` by `seat`'s roads (displaced knights, Intrigue). */
export function connectedFreeVertices(s: Situation, seat: Seat, from: number): number[] {
  return isVertex(s, from) ? reach(s, seat, from).free : [];
}

/** Empty vertices touching an own road: where `seat` may hire a knight (ignores turn, cost and limits). */
export function knightSpots(s: Situation, seat: Seat): number[] {
  return s.board.vertices.filter((v) => vertexFree(s, v.id) && touchesOwnRoad(s, seat, v.id)).map((v) => v.id);
}

/** Why the own knight `k` cannot be promoted, or null (ignores cost). */
function promoteBlock(s: Situation, seat: Seat, k: KnightPiece): ActionError | null {
  if (k.level >= 3 || k.promotedTurn === s.turn) return 'invalidTarget';
  if (k.level === 2 && (s.knights!.levels[seat]?.politics ?? 0) < 3) return 'invalidTarget';
  if (knightCount(s, seat, (k.level + 1) as Level) >= KNIGHTS_PER_LEVEL) return 'noPiecesLeft';
  return null;
}

/** Own knights that may be promoted now (ignores cost and turn). */
export function promotableKnights(s: Situation, seat: Seat): number[] {
  const out: number[] = [];
  for (const [v, k] of Object.entries(s.knights?.knights ?? {})) if (k.owner === seat && !promoteBlock(s, seat, k)) out.push(Number(v));
  return out.sort((a, b) => a - b);
}

/** Own inactive knights (ignores cost and turn). */
export function activatableKnights(s: Situation, seat: Seat): number[] {
  const out: number[] = [];
  for (const [v, k] of Object.entries(s.knights?.knights ?? {})) if (k.owner === seat && !k.active) out.push(Number(v));
  return out.sort((a, b) => a - b);
}

/** Where `seat`'s knight on `from` may move now ([] unless it can act). */
export function knightMoves(s: Situation, seat: Seat, from: number): number[] {
  const k = ownKnight(s, seat, from);
  return k && knightCanAct(s, k) ? reach(s, seat, from).free : [];
}

/** Rival knights `seat`'s knight on `from` may displace now: reachable over own roads and weaker. */
export function displaceTargets(s: Situation, seat: Seat, from: number): number[] {
  const k = ownKnight(s, seat, from);
  if (!k || !knightCanAct(s, k)) return [];
  return reach(s, seat, from).rivals.filter((v) => s.knights!.knights[v]!.level < k.level);
}

/** Hexes `seat`'s knight on `from` may chase the bandit to: any other land hex, once it stands next to the bandit. */
export function chaseHexes(s: Situation, seat: Seat, from: number): number[] {
  const k = ownKnight(s, seat, from);
  if (!k || !knightCanAct(s, k) || s.knights!.attacks === 0) return [];
  if (!s.board.vertices[from]!.hexes.includes(s.bandit)) return [];
  return s.board.hexes.filter((h) => h.id !== s.bandit && h.terrain !== 'sea').map((h) => h.id);
}

// ---------- actions ----------

export function buildKnightFor(st: GameState, seat: Seat, vertex: unknown, ev: GameEvent[]): ActionError | null {
  if (!isVertex(st, vertex) || !vertexFree(st, vertex) || !touchesOwnRoad(st, seat, vertex)) return 'invalidLocation';
  if (knightCount(st, seat, 1) >= KNIGHTS_PER_LEVEL) return 'noPiecesLeft';
  const me = st.players[seat]!;
  if (!hasBag(me.resources, KNIGHTS_COSTS.knight)) return 'cannotAfford';
  pay(me.resources, KNIGHTS_COSTS.knight);
  st.knights!.knights[vertex] = { owner: seat, level: 1, active: false, activatedTurn: null, promotedTurn: null };
  ev.push({ type: 'knightBuilt', seat, vertex });
  updateLongestRoute(st, ev); // a knight cuts rival routes
  return null;
}

/** One level up, active status kept. Smith's free promotions are used first. */
export function promoteKnightFor(st: GameState, seat: Seat, vertex: unknown, ev: GameEvent[]): ActionError | null {
  const k = ownKnight(st, seat, vertex);
  if (!k) return 'invalidLocation';
  const block = promoteBlock(st, seat, k);
  if (block) return block;
  const fx = st.knights!.turnFx;
  const me = st.players[seat]!;
  if (fx.freePromotions > 0) {
    fx.freePromotions -= 1;
  } else {
    if (!hasBag(me.resources, KNIGHTS_COSTS.promote)) return 'cannotAfford';
    pay(me.resources, KNIGHTS_COSTS.promote);
  }
  k.level = (k.level + 1) as Level;
  k.promotedTurn = st.turn;
  ev.push({ type: 'knightPromoted', seat, vertex: vertex as number, level: k.level });
  return null;
}

/** Activated knights may act from the next turn on. */
export function activateKnightFor(st: GameState, seat: Seat, vertex: unknown, ev: GameEvent[]): ActionError | null {
  const k = ownKnight(st, seat, vertex);
  if (!k) return 'invalidLocation';
  if (k.active) return 'invalidTarget';
  const me = st.players[seat]!;
  if (!hasBag(me.resources, KNIGHTS_COSTS.activate)) return 'cannotAfford';
  pay(me.resources, KNIGHTS_COSTS.activate);
  k.active = true;
  k.activatedTurn = st.turn;
  ev.push({ type: 'knightActivated', seat, vertex: vertex as number });
  return null;
}

/** The own knight on `from` that may act now, or the error. */
function actor(st: GameState, seat: Seat, from: unknown): KnightPiece | ActionError {
  const k = ownKnight(st, seat, from);
  if (!k) return 'invalidLocation';
  return knightCanAct(st, k) ? k : 'invalidTarget';
}

export function moveKnightFor(st: GameState, seat: Seat, from: unknown, to: unknown, ev: GameEvent[]): ActionError | null {
  const k = actor(st, seat, from);
  if (typeof k === 'string') return k;
  const f = from as number;
  if (!isVertex(st, to) || !reach(st, seat, f).free.includes(to)) return 'invalidLocation';
  const kn = st.knights!.knights;
  delete kn[f];
  kn[to] = { ...k, active: false };
  ev.push({ type: 'knightMoved', seat, from: f, to });
  updateLongestRoute(st, ev);
  return null;
}

/**
 * The rival knight on `vertex` is pushed off: its owner must put it (same level, same status) on an empty vertex
 * joined to `vertex` by its own roads (`relocateKnight`, the caller calls `waitFor`); with no such vertex it is
 * removed at once. Call after the displacing piece has taken `vertex` (Intrigue: with nothing taking it).
 */
export function pushAway(st: GameState, vertex: number, ev: GameEvent[], taker?: KnightPiece): void {
  const k = st.knights!;
  const victim = k.knights[vertex]!;
  delete k.knights[vertex];
  if (taker) k.knights[vertex] = taker;
  if (reach(st, victim.owner, vertex).free.length > 0) {
    k.pending.push({
      seat: victim.owner,
      kind: 'relocateKnight',
      level: victim.level,
      from: vertex,
      active: victim.active,
      activatedTurn: victim.activatedTurn,
    });
  } else {
    ev.push({ type: 'knightRemoved', seat: victim.owner, vertex });
  }
}

/** The knight on `from` takes the weaker rival knight's vertex `target` and becomes inactive; the rival is pushed off. */
export function displaceKnightFor(st: GameState, seat: Seat, from: unknown, target: unknown, ev: GameEvent[]): ActionError | null {
  const k = actor(st, seat, from);
  if (typeof k === 'string') return k;
  const f = from as number;
  if (!isVertex(st, target) || !reach(st, seat, f).rivals.includes(target)) return 'invalidLocation';
  const victim = st.knights!.knights[target]!;
  if (victim.level >= k.level) return 'invalidTarget';
  delete st.knights!.knights[f];
  ev.push({ type: 'knightDisplaced', seat, from: f, to: target, victim: victim.owner });
  pushAway(st, target, ev, { ...k, active: false });
  updateLongestRoute(st, ev);
  waitFor(st, 'actions');
  return null;
}

/** `relocateKnight` answer: the displaced knight goes to `vertex`. The caller removes the pending. */
export function relocateFor(
  st: GameState,
  seat: Seat,
  head: { level: Level; from: number; active: boolean; activatedTurn: number | null },
  vertex: unknown,
  ev: GameEvent[],
): ActionError | null {
  if (vertex === undefined) return 'badAction';
  if (!isVertex(st, vertex) || !reach(st, seat, head.from).free.includes(vertex)) return 'invalidLocation';
  st.knights!.knights[vertex] = { owner: seat, level: head.level, active: head.active, activatedTurn: head.activatedTurn, promotedTurn: null };
  ev.push({ type: 'knightMoved', seat, from: head.from, to: vertex });
  updateLongestRoute(st, ev);
  return null;
}

// ---------- Deserter ----------

/**
 * `removeKnight` answer: `seat` takes its own knight on `vertex` off the board. The Deserter's player (`to`) then
 * gets a `placeKnight` pending for a knight of the same level and status — a basic one when it has no piece of that
 * level left (a mighty one needs no politics 3 here) — unless it has no such piece or no free spot on its roads.
 */
export function removeForDeserter(st: GameState, seat: Seat, to: Seat, vertex: unknown, ev: GameEvent[]): ActionError | null {
  if (vertex === undefined) return 'badAction';
  const gone = ownKnight(st, seat, vertex);
  if (!gone) return 'invalidTarget';
  const k = st.knights!;
  delete k.knights[vertex as number];
  ev.push({ type: 'knightRemoved', seat, vertex: vertex as number });
  updateLongestRoute(st, ev); // the knight no longer cuts routes
  const level = ([gone.level, 1] as Level[]).find((l) => knightCount(st, to, l) < KNIGHTS_PER_LEVEL);
  if (level !== undefined && knightSpots(st, to).length > 0) k.pending.push({ seat: to, kind: 'placeKnight', level, active: gone.active });
  return null;
}

/** `placeKnight` answer: the free knight goes to an empty vertex touching an own road; it cannot act this turn. */
export function placeForDeserter(
  st: GameState,
  seat: Seat,
  head: { level: Level; active: boolean },
  vertex: unknown,
  ev: GameEvent[],
): ActionError | null {
  if (vertex === undefined) return 'badAction';
  if (!isVertex(st, vertex) || !vertexFree(st, vertex) || !touchesOwnRoad(st, seat, vertex)) return 'invalidLocation';
  st.knights!.knights[vertex] = { owner: seat, level: head.level, active: head.active, activatedTurn: st.turn, promotedTurn: null };
  ev.push({ type: 'knightBuilt', seat, vertex });
  updateLongestRoute(st, ev);
  return null;
}

/** A knight next to the bandit's hex sends it to `hex` and robs there (only after the first barbarian attack). */
export function chaseBanditFor(st: GameState, seat: Seat, from: unknown, hex: unknown, ev: GameEvent[]): ActionError | null {
  const k = actor(st, seat, from);
  if (typeof k === 'string') return k;
  if (st.knights!.attacks === 0) return 'wrongStep';
  const f = from as number;
  if (!st.board.vertices[f]!.hexes.includes(st.bandit) || typeof hex !== 'number') return 'invalidLocation';
  const at = ev.length;
  const e = moveBanditFor(st, seat, hex, ev); // checks the hex (another land hex) before changing anything
  if (e) return e;
  ev.splice(at, 0, { type: 'banditChased', seat, from: f, hex });
  k.active = false;
  if (st.stealCandidates.length > 0) st.step = 'steal';
  return null;
}
