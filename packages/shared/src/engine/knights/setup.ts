// Muhafızlar (Wardens): initial state. The setup rules that differ from classic live in setupRules.ts.
import {
  type KnightsState,
  PROGRESS_DECKS,
  type ProgressCard,
  type Seat,
  TRACKS,
  type Track,
  emptyCommodities,
} from '../../types';
import { type Rng, shuffle } from '../rng';
import { freshTurnFx } from './roll';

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
    turnFx: freshTurnFx(),
    pending: [],
    resume: null,
  };
}

