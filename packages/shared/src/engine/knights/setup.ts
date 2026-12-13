// Muhafızlar (Wardens): initial state and the setup rules that differ from classic.
import {
  type GameConfig,
  type KnightsState,
  PROGRESS_DECKS,
  type ProgressCard,
  type Seat,
  TRACKS,
  type Track,
  emptyCommodities,
  variantOf,
} from '../../types';
import { type Rng, shuffle } from '../rng';

/** Fresh knights state: three shuffled 18-card progress decks, nothing else in play. */
export function initialKnights(players: number, rng: Rng): KnightsState {
  const decks = {} as Record<Track, ProgressCard[]>;
  for (const track of TRACKS) {
    const pool: ProgressCard[] = [];
    for (const [card, n] of Object.entries(PROGRESS_DECKS[track]) as [ProgressCard, number][]) {
      for (let i = 0; i < n; i++) pool.push(card);
    }
    decks[track] = shuffle(rng, pool);
  }
  const commodities: KnightsState['commodities'] = {};
  const levels: KnightsState['levels'] = {};
  const hands: KnightsState['hands'] = {};
  const vp: KnightsState['vp'] = {};
  for (let seat: Seat = 0; seat < players; seat++) {
    commodities[seat] = emptyCommodities();
    levels[seat] = { trade: 0, politics: 0, science: 0 };
    hands[seat] = [];
    vp[seat] = { saviour: 0, cards: 0 };
  }
  return {
    event: null,
    barbarian: 0,
    attacks: 0,
    commodities,
    levels,
    metropolis: { trade: null, politics: null, science: null },
    walls: [],
    knights: {},
    decks,
    hands,
    vp,
    merchant: null,
    turnFx: { crane: false, fleet: null, medicine: false, freeRoads: 0, freeWalls: 0, freePromotions: 0, fixedDice: null },
    pending: [],
  };
}

/**
 * What a round-2 setup keep brings: resources per adjacent productive hex and setup roads after it.
 * Knights: the official setup (a city, 1 per hex, one road). Quick start (other variants): 2 per hex, two roads.
 */
export function setupKeep(config: Pick<GameConfig, 'variant'>): { per: number; roads: number } {
  return variantOf(config) === 'knights' ? { per: 1, roads: 1 } : { per: 2, roads: 2 };
}

/** Round 2 of setup places a keep: knights always, other variants with quick start. */
export function roundTwoKeep(config: Pick<GameConfig, 'variant' | 'quickStart'>): boolean {
  return variantOf(config) === 'knights' || config.quickStart === true;
}
