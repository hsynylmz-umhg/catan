// Safe wrappers around the shared engine helpers. If the engine throws (e.g. still a stub),
// a small local approximation is used so the UI keeps working. The server stays authoritative.
import {
  COSTS,
  RESOURCES,
  bankRate as eBankRate,
  canAfford as eCanAfford,
  movableShips as eMovableShips,
  shipTargets as eShipTargets,
  shipsLeft as eShipsLeft,
  validShipEdges as eShipEdges,
  PIECE_LIMITS,
  validBanditHexes as eBanditHexes,
  validOutpostVertices as eOutposts,
  validRoadEdges as eRoads,
  validUpgradeVertices as eUpgrades,
  knightSpots as eKnightSpots,
  promotableKnights as ePromotable,
  activatableKnights as eActivatable,
  knightMoves as eKnightMoves,
  displaceTargets as eDisplace,
  chaseHexes as eChase,
  connectedFreeVertices as eConnectedFree,
  knightCanAct as eKnightCanAct,
  openRoad as eOpenRoad,
  TRACKS,
  type Buyable,
  type Commodity,
  type KnightPiece,
  type Pending,
  type PlayerView,
  type Resource,
  type Seat,
  type Track,
} from '@kervan/shared';

function guard<T>(fn: () => T, fallback: () => T): T {
  try {
    return fn();
  } catch {
    return fallback();
  }
}

function touchesOwnRoad(v: PlayerView, vertex: number, seat: Seat): boolean {
  return v.board.vertices[vertex].edges.some((e) => v.roads[e] === seat);
}

export function outpostVertices(v: PlayerView, seat: Seat): number[] {
  return guard(
    () => eOutposts(v, seat),
    () =>
      v.board.vertices
        .filter(
          (vx) =>
            !v.buildings[vx.id] &&
            vx.adjacent.every((a) => !v.buildings[a]) &&
            (v.phase === 'setup' || touchesOwnRoad(v, vx.id, seat)),
        )
        .map((vx) => vx.id),
  );
}

export function roadEdges(v: PlayerView, seat: Seat): number[] {
  return guard(
    () => eRoads(v, seat),
    () => {
      const free = v.board.edges.filter((e) => v.roads[e.id] === undefined);
      if (v.phase === 'setup') {
        const lv = v.setup?.lastVertex;
        const lr = v.setup?.lastRoad != null ? v.board.edges[v.setup.lastRoad] : null;
        const me = lv != null ? v.buildings[lv]?.owner : undefined;
        // quick start: the second road may also continue from the first road's far end
        const via = (x: number) => lr != null && (x === lr.a || x === lr.b) && (!v.buildings[x] || v.buildings[x].owner === me);
        return free.filter((e) => e.a === lv || e.b === lv || via(e.a) || via(e.b)).map((e) => e.id);
      }
      const ok = (vertex: number) => {
        const b = v.buildings[vertex];
        if (b) return b.owner === seat;
        return touchesOwnRoad(v, vertex, seat);
      };
      return free.filter((e) => ok(e.a) || ok(e.b)).map((e) => e.id);
    },
  );
}

export function upgradeVertices(v: PlayerView, seat: Seat): number[] {
  return guard(
    () => eUpgrades(v, seat),
    () =>
      Object.entries(v.buildings)
        .filter(([, b]) => b.owner === seat && b.kind === 'outpost')
        .map(([id]) => Number(id)),
  );
}

export function banditHexes(v: PlayerView): number[] {
  return guard(
    () => eBanditHexes(v, v.you ?? undefined),
    () => (v.rush && v.rush.banditMover !== v.you ? [] : v.board.hexes.filter((h) => h.id !== v.bandit).map((h) => h.id)),
  );
}

export function bankRate(v: PlayerView, seat: Seat, give: Resource | Commodity): number {
  return guard(
    () => eBankRate(v, seat, give),
    () => {
      if (v.rush ? v.rush.bargain.includes(seat) : v.bargainActive && v.current === seat) return 2;
      let rate = 4;
      for (const h of v.board.harbors ?? []) {
        const e = v.board.edges[h.edge];
        if (!e || (v.buildings[e.a]?.owner !== seat && v.buildings[e.b]?.owner !== seat)) continue;
        if (h.kind === give) return 2;
        if (h.kind === 'any') rate = 3;
      }
      return rate;
    },
  );
}

export function canAfford(v: PlayerView, seat: Seat, item: Buyable): boolean {
  return guard(
    () => eCanAfford(v, seat, item),
    () => {
      const bag = v.players.find((p) => p.seat === seat)?.resources;
      if (!bag) return false;
      return RESOURCES.every((r) => bag[r] >= (COSTS[item][r] ?? 0));
    },
  );
}

// ---- Seferler (sea mode). Without `view.sea` every helper is empty. The fallbacks only keep the UI alive.

/** Edges where `seat` may place a ship now (setup: instead of the road). */
export function shipEdges(v: PlayerView, seat: Seat): number[] {
  return v.sea ? guard(() => eShipEdges(v, seat), () => []) : [];
}

/** Own ships that can move this turn. */
export function movableShips(v: PlayerView, seat: Seat): number[] {
  return v.sea ? guard(() => eMovableShips(v, seat), () => []) : [];
}

/** Edges ship `from` may move to. */
export function shipTargets(v: PlayerView, seat: Seat, from: number): number[] {
  return v.sea ? guard(() => eShipTargets(v, seat, from), () => []) : [];
}

export function shipsLeft(v: PlayerView, seat: Seat): number {
  const sea = v.sea;
  if (!sea) return 0;
  return guard(
    () => eShipsLeft(v, seat),
    () => PIECE_LIMITS.ship - Object.values(sea.ships).filter((o) => o === seat).length,
  );
}

// ---- Muhafızlar (Wardens). Without `view.knights` every helper is empty. The engine decides; these only highlight.

const kn = <T>(v: PlayerView, fn: () => T[]): T[] => (v.knights ? guard(fn, () => []) : []);

/** Empty corners on own roads where a knight may be hired. */
export const knightSpots = (v: PlayerView, seat: Seat): number[] => kn(v, () => eKnightSpots(v, seat));
export const promotableKnights = (v: PlayerView, seat: Seat): number[] => kn(v, () => ePromotable(v, seat));
export const activatableKnights = (v: PlayerView, seat: Seat): number[] => kn(v, () => eActivatable(v, seat));
export const knightMoves = (v: PlayerView, seat: Seat, from: number): number[] => kn(v, () => eKnightMoves(v, seat, from));
export const displaceTargets = (v: PlayerView, seat: Seat, from: number): number[] => kn(v, () => eDisplace(v, seat, from));
export const chaseHexes = (v: PlayerView, seat: Seat, from: number): number[] => kn(v, () => eChase(v, seat, from));
export const connectedFree = (v: PlayerView, seat: Seat, from: number): number[] => kn(v, () => eConnectedFree(v, seat, from));
export const knightCanAct = (v: PlayerView, k: KnightPiece): boolean => guard(() => eKnightCanAct(v, k), () => false);

/** Own knights that can act this turn (move / displace / chase). */
export function actingKnights(v: PlayerView, seat: Seat): number[] {
  const ks = v.knights?.knights ?? {};
  return Object.entries(ks)
    .filter(([, k]) => k.owner === seat && knightCanAct(v, k))
    .map(([id]) => Number(id));
}

/** Edges holding an open-ended road (Envoy targets). */
export function openRoads(v: PlayerView): number[] {
  return kn(v, () => Object.keys(v.roads).map(Number).filter((e) => eOpenRoad(v, e)));
}

/** Owner of `track`'s metropolis, or null (the engine keeps this helper internal). */
export function metropolisOwner(v: PlayerView, track: Track): Seat | null {
  const at = v.knights?.metropolis[track];
  return at === null || at === undefined ? null : (v.buildings[at]?.owner ?? null);
}

/** Own cities without a metropolis. */
export function plainCities(v: PlayerView, seat: Seat): number[] {
  const metro = new Set(TRACKS.map((t) => v.knights?.metropolis[t]));
  return Object.entries(v.buildings)
    .filter(([id, b]) => b.owner === seat && b.kind === 'keep' && !metro.has(Number(id)))
    .map(([id]) => Number(id));
}

/** Own cities that can still take a wall. */
export function wallSpots(v: PlayerView, seat: Seat): number[] {
  const walls = v.knights?.walls ?? [];
  return Object.entries(v.buildings)
    .filter(([id, b]) => b.owner === seat && b.kind === 'keep' && !walls.includes(Number(id)))
    .map(([id]) => Number(id));
}

/** Own walls on the board. */
export function wallCount(v: PlayerView, seat: Seat): number {
  return (v.knights?.walls ?? []).filter((w) => v.buildings[w]?.owner === seat).length;
}

/** Active knight strength of a seat (its share of the defence). */
export function defenceOf(v: PlayerView, seat: Seat): number {
  return Object.values(v.knights?.knights ?? {}).reduce((n, k) => n + (k.owner === seat && k.active ? k.level : 0), 0);
}

/** Barbarian strength: every city on the map, a metropolis city counted once (as the engine counts). */
export function barbarianStrength(v: PlayerView): number {
  return Object.values(v.buildings).filter((b) => b.kind === 'keep').length;
}

/**
 * Wardens: the head decision of the pending queue when it is `seat`'s to answer. Never once the game is over:
 * a win during a roll can leave other seats' decisions queued, and the engine refuses every action then.
 */
export function myPendingHead(v: PlayerView, seat: Seat | null): Pending | undefined {
  const head = v.phase === 'main' && v.step === 'pending' ? v.knights?.pending[0] : undefined;
  return head && seat !== null && head.seat === seat ? head : undefined;
}
