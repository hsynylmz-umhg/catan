// Muhafızlar (Wardens): city improvements (and the metropolis they bring) and city walls.
// Both are `actions`-step actions of the current seat; the caller checks turn and step.
import {
  type ActionError,
  type GameEvent,
  type GameState,
  KNIGHTS_COSTS,
  MAX_LEVEL,
  type Seat,
  TRACKS,
  TRACK_COMMODITY,
  type Track,
  WALL_LIMIT,
} from '../../types';
import { pay } from '../build';
import { hasBag, metropolisOwner, plainCities } from '../rules';
import { waitFor } from './pending';

/**
 * `seat` raises `track` one level, paying as many of the track's commodity as the new level (Crane: one less,
 * used up). Levels 1–3 need a city; 4–5 need a city without a metropolis unless the seat already holds this
 * track's metropolis. The first to level 4 places the metropolis; reaching 5 takes it from a holder below 5.
 */
export function improveFor(st: GameState, seat: Seat, track: unknown, ev: GameEvent[]): ActionError | null {
  const k = st.knights!;
  if (typeof track !== 'string' || !(TRACKS as readonly string[]).includes(track)) return 'badAction';
  const t = track as Track;
  const level = k.levels[seat]![t] + 1;
  if (level > MAX_LEVEL) return 'invalidTarget';
  const holder = metropolisOwner(st, t);
  const anyCity = Object.values(st.buildings).some((b) => b.owner === seat && b.kind === 'keep');
  const cityOk = level <= 3 ? anyCity : holder === seat || plainCities(st, seat).length > 0;
  if (!cityOk) return 'invalidLocation';
  const cost = Math.max(0, level - (k.turnFx.crane ? 1 : 0));
  const goods = k.commodities[seat]!;
  const commodity = TRACK_COMMODITY[t];
  if (goods[commodity] < cost) return 'cannotAfford';
  goods[commodity] -= cost;
  k.turnFx.crane = false;
  k.levels[seat]![t] = level;
  ev.push({ type: 'improved', seat, track: t, level });
  const placeIt = level === 4 ? holder === null : level === 5 && holder !== seat && (holder === null || k.levels[holder]![t] < MAX_LEVEL);
  if (placeIt) {
    k.pending.push({ seat, kind: 'placeMetropolis', track: t });
    waitFor(st, 'actions');
  }
  return null;
}

/** `seat` puts a wall under an own city (one per city, WALL_LIMIT per seat). Engineer: free, one per wall. */
export function buildWallFor(st: GameState, seat: Seat, vertex: unknown, ev: GameEvent[]): ActionError | null {
  const k = st.knights!;
  if (typeof vertex !== 'number' || !Number.isInteger(vertex)) return 'invalidLocation';
  const b = st.buildings[vertex];
  if (!b || b.owner !== seat || b.kind !== 'keep' || k.walls.includes(vertex)) return 'invalidLocation';
  if (k.walls.filter((w) => st.buildings[w]?.owner === seat).length >= WALL_LIMIT) return 'noPiecesLeft';
  const me = st.players[seat]!;
  if (k.turnFx.freeWalls > 0) {
    k.turnFx.freeWalls -= 1;
  } else {
    if (!hasBag(me.resources, KNIGHTS_COSTS.wall)) return 'cannotAfford';
    pay(me.resources, KNIGHTS_COSTS.wall);
  }
  k.walls.push(vertex);
  ev.push({ type: 'wallBuilt', seat, vertex });
  return null;
}
