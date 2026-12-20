// Engine public API. SIGNATURES ARE FIXED (server and client code against them).
// All functions are pure: they never mutate their inputs.
//
//   board.ts  — generateBoard (geometry, terrain, number tokens)
//   game.ts   — createGame, applyAction (the rules state machine)
//   rush.ts   — rushRoll, rushAutoBandit, rushPaused (RUSH dice clock, called by the server)
//   rules.ts  — read-only helpers that work on GameState and PlayerView
//   sea/      — Seferler (sea mode): island maps, ship placement and moving helpers
//   view.ts   — getView (redaction), totalPoints
//   rng.ts    — mulberry32 PRNG (state lives in GameState.rng)

export type { Situation } from './rules';
export type { ApplyResult } from './game';

export { generateBoard, coastalEdges, landCoastEdges, placeHarbors } from './board';
export { generateSeaBoard } from './sea/maps';
export { validShipEdges, movableShips, shipTargets, shipsLeft, edgeKind, hexEdges } from './sea/rules';
export { createGame, applyAction } from './game';
export { rushRoll, rushAutoBandit, rushPaused } from './rush';
export { eventsFor, getView, totalPoints } from './view';
export {
  knightSpots,
  promotableKnights,
  activatableKnights,
  knightMoves,
  displaceTargets,
  chaseHexes,
  connectedFreeVertices,
  knightCanAct,
  knightCount,
} from './knights/knights';
export { openRoad } from './knights/progress';
export {
  validOutpostVertices,
  mapHidden,
  validRoadEdges,
  validUpgradeVertices,
  validBanditHexes,
  bankRate,
  canAfford,
  routeLength,
  harborsOf,
  piecesLeft,
  publicPoints,
} from './rules';
