// Whole games in one process, for the tests and `npm run bots`. Not exported: it holds the full game state, the bots do not.
import { type ApplyResult, applyAction, createGame } from '../engine/game';
import { type Rng, nextDie, nextFloat, nextInt } from '../engine/rng';
import { canAfford, validOutpostVertices, validRoadEdges, validUpgradeVertices } from '../engine/rules';
import { botMove } from '../engine/testkit';
import { eventsFor, getView } from '../engine/view';
import { type Action, type GameConfig, type GameEvent, type GameState, PLAYER_COLORS, type PlayerView, RESOURCES, type Seat } from '../types';
import { type Why, decide, duty, safeMove } from './decide';
import { type BotMemory, newMemory, observe } from './memory';
import type { Weights } from './weights.v0';

export interface Move {
  action: Action;
  why?: Why;
}
/** One seat's player for one game. */
export interface Brain {
  move(state: GameState, seat: Seat, seed: number): Move | null;
  see?(view: PlayerView, events: GameEvent[]): void;
}
export type BrainMaker = (players: number) => Brain;

export const expert =
  (w: Weights): BrainMaker =>
  (players) => {
    let memory: BotMemory = newMemory(players);
    return {
      see: (view, events) => (memory = observe(memory, view, events)),
      // everyone answers at once here, so an offer still open for this seat has nobody left to wait for
      move: (state, seat, seed) => decide(getView(state, seat), memory, w, seed),
    };
  };

const answer = (s: GameState, seat: Seat, rng: Rng): Action => {
  const can = RESOURCES.every((r) => s.players[seat]!.resources[r] >= s.trade!.want[r]);
  return { type: 'respondTrade', accept: can && nextFloat(rng) < 0.7 };
};

/** The engine tests' random player. */
export const random: BrainMaker = () => ({
  move: (s, seat, seed) => {
    const rng = { s: seed };
    if (duty(s, seat) === 'respond') return { action: answer(s, seat, rng) };
    const own = s.step === 'discard' && s.phase === 'main' ? { ...s, discards: { [seat]: s.discards[seat]! } } : s;
    return { action: botMove(own, rng).action };
  },
});

/** Buys the most valuable thing it can pay for, at a random legal spot. Yardstick between random and the expert. */
export const greedy: BrainMaker = () => ({
  move: (s, seat, seed) => {
    const rng = { s: seed };
    const pick = <T>(xs: T[]): T => xs[nextInt(rng, xs.length)]!;
    const pips = (v: number) => s.board.vertices[v]!.hexes.reduce((n, h) => n + (s.board.hexes[h]!.number ? 6 - Math.abs(7 - s.board.hexes[h]!.number!) : 0), 0);
    const best = (vs: number[]) => vs.reduce((a, b) => (pips(b) > pips(a) ? b : a));
    const view = getView(s, seat);
    if (duty(s, seat) === 'respond') return { action: { type: 'respondTrade', accept: false } };
    if (s.phase === 'setup') {
      return s.setup!.expecting === 'road'
        ? { action: { type: 'buildRoad', edge: pick(validRoadEdges(view, seat)) } }
        : { action: { type: 'buildOutpost', vertex: best(validOutpostVertices(view, seat)) } };
    }
    if (s.step === 'moveBandit') {
      const rich = s.board.hexes.filter((h) => h.id !== s.bandit && h.vertices.some((v) => s.buildings[v]) && !h.vertices.some((v) => s.buildings[v]?.owner === seat));
      if (rich.length) return { action: { type: 'moveBandit', hex: pick(rich).id } };
    }
    if (s.step === 'actions') {
      const own = s.players[seat]!;
      const [ups, spots, roads] = [validUpgradeVertices(view, seat), validOutpostVertices(view, seat), validRoadEdges(view, seat)];
      if (ups.length && canAfford(view, seat, 'keep')) return { action: { type: 'upgrade', vertex: best(ups), to: 'keep' } };
      if (spots.length && canAfford(view, seat, 'outpost')) return { action: { type: 'buildOutpost', vertex: best(spots) } };
      if (!own.playedCardThisTurn && own.cards.includes('raider')) return { action: { type: 'playCard', card: 'raider' } };
      if (!spots.length && roads.length && (s.freeRoads > 0 || canAfford(view, seat, 'road'))) return { action: { type: 'buildRoad', edge: pick(roads) } };
      if (s.deck.length && canAfford(view, seat, 'card')) return { action: { type: 'buyCard' } };
      const rich = RESOURCES.find((r) => own.resources[r] >= 5);
      if (rich) return { action: { type: 'bankTrade', give: rich, want: RESOURCES.reduce((a, b) => (own.resources[b] < own.resources[a] ? b : a)) } };
    }
    return { action: safeMove(view)! };
  },
});

export interface PlayOptions {
  config: GameConfig;
  brains: BrainMaker[];
  /** Turns after which the game counts as stuck. */
  maxTurns?: number;
  /** Called for every accepted action. */
  onMove?: (seat: Seat, move: Move, events: GameEvent[], ms: number, state: GameState) => void;
  /** Called before every decision (tests). */
  onAsk?: (state: GameState, seat: Seat) => void;
}
export interface GameResult {
  state: GameState;
  stuck: boolean;
  /** Actions the engine refused, with the reason. */
  refused: string[];
}

/** Plays one game. The dice depend only on the seed and the turn, so a rematch with other seats sees the same dice. */
export function playGame({ config, brains, maxTurns = 500, onMove, onAsk }: PlayOptions): GameResult {
  let state = createGame(config, brains.map((_, i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! })));
  const seats = brains.map((make) => make(brains.length));
  const seeds: Rng = { s: (config.seed ^ 0x5bd1e995) >>> 0 };
  const refused: string[] = [];
  const act = (seat: Seat, action: Action): ApplyResult => {
    const rng: Rng = { s: (Math.imul(config.seed + 1, 0x9e3779b1) ^ Math.imul(state.turn, 0x85ebca6b)) >>> 0 };
    return applyAction(state, seat, action.type === 'roll' ? { type: 'roll', dice: [nextDie(rng), nextDie(rng)] } : action);
  };
  while (state.phase !== 'finished' && state.turn <= maxTurns) {
    const seat = state.players.findIndex((p) => ['move', 'respond'].includes(duty(state, p.seat)!));
    onAsk?.(state, seat);
    const seed = nextInt(seeds, 2 ** 31);
    const t0 = performance.now();
    let move = seats[seat]!.move(state, seat, seed);
    const ms = performance.now() - t0;
    let r = move ? act(seat, move.action) : null;
    if (!r?.ok) {
      refused.push(`${JSON.stringify(move?.action ?? null)}: ${r ? (r as { error: string }).error : 'no move'}`);
      move = { action: safeMove(getView(state, seat))! };
      r = act(seat, move.action);
      if (!r.ok) throw new Error(`safe move refused: ${JSON.stringify(move.action)} ${r.error}`);
    }
    state = r.state;
    const events = r.events;
    onMove?.(seat, move!, events, ms, state);
    seats.forEach((b, i) => b.see?.(getView(state, i), eventsFor(events, i)));
  }
  return { state, stuck: state.phase !== 'finished', refused };
}
