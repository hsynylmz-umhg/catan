// Muhafızlar (Wardens, `variant: 'knights'`) — shared types and constants. Re-exported by types.ts.
// This is the state CONTRACT for every knights engine module; rule rulings come from the rulebook
// cross-check (docs/RULES.md → Muhafızlar, plan → "Doğrulama notları").
import type { Resource, ResourceBag, Seat, Terrain } from './types';

/** Commodities a city makes instead of its second resource: forest → paper, pasture → cloth, mine → coin. */
export type Commodity = 'paper' | 'cloth' | 'coin';
export const COMMODITIES: readonly Commodity[] = ['paper', 'cloth', 'coin'];
export type CommodityBag = Record<Commodity, number>;
/** Terrains on which a city yields a commodity (fields and hills give two resources instead). */
export const TERRAIN_COMMODITY: Partial<Record<Terrain, Commodity>> = { forest: 'paper', pasture: 'cloth', mine: 'coin' };

/** The three city improvement tracks; each is paid with one commodity. */
export type Track = 'trade' | 'politics' | 'science';
export const TRACKS: readonly Track[] = ['trade', 'politics', 'science'];
export const TRACK_COMMODITY: Record<Track, Commodity> = { trade: 'cloth', politics: 'coin', science: 'paper' };

/** Event die faces: the barbarian ship on three faces, one gate per track on the others. */
export type EventFace = 'barbarian' | Track;
export const EVENT_FACES: readonly EventFace[] = ['barbarian', 'barbarian', 'barbarian', 'trade', 'politics', 'science'];

export type ProgressCard =
  // science (green)
  | 'alchemy' | 'inventor' | 'crane' | 'engineer' | 'irrigation' | 'medicine' | 'mining' | 'printing' | 'roadwork' | 'smith'
  // trade (yellow)
  | 'harborTrade' | 'masterMerchant' | 'merchant' | 'merchantFleet' | 'resourceMonopoly' | 'commodityMonopoly'
  // politics (blue)
  | 'judge' | 'constitution' | 'deserter' | 'envoy' | 'intrigue' | 'saboteur' | 'spy' | 'commander' | 'wedding';

/** Cards per deck (spec F; 18 each, 54 in all). The same decks are used with 5–6 players. */
export const PROGRESS_DECKS: Record<Track, Partial<Record<ProgressCard, number>>> = {
  science: { alchemy: 2, inventor: 2, crane: 2, engineer: 1, irrigation: 2, medicine: 2, mining: 2, printing: 1, roadwork: 2, smith: 2 },
  trade: { harborTrade: 2, masterMerchant: 2, merchant: 6, merchantFleet: 2, resourceMonopoly: 4, commodityMonopoly: 2 },
  politics: { judge: 2, constitution: 1, deserter: 2, envoy: 2, intrigue: 2, saboteur: 2, spy: 3, commander: 2, wedding: 2 },
};
/** Victory point cards: revealed the moment they are drawn (even on another player's turn), never in the hand. */
export const PROGRESS_VP_CARDS: readonly ProgressCard[] = ['printing', 'constitution'];

/**
 * A knight on a vertex. `level` 1 basic, 2 strong, 3 mighty.
 * `activatedTurn`: turn it was last activated — a knight whose `activatedTurn === state.turn` may not act this
 * turn. A knight placed active by a Deserter card also gets `activatedTurn = turn` (ruling: it cannot act the
 * turn it is placed). `promotedTurn`: turn it was last promoted (one promotion per knight per turn).
 */
export interface KnightPiece {
  owner: Seat;
  level: 1 | 2 | 3;
  active: boolean;
  activatedTurn: number | null;
  promotedTurn: number | null;
}

/** A decision some seat must make before anything else happens; the head of `KnightsState.pending` acts first. */
export type Pending =
  | { seat: Seat; kind: 'discardProgress' } // over 4 progress cards on someone else's turn: drop one
  | { seat: Seat; kind: 'pickDeck' } // saviour tie: draw from a deck of choice
  | { seat: Seat; kind: 'aqueduct' } // pick 1 resource
  | { seat: Seat; kind: 'loseCity' } // barbarians won: pick an own (non-metropolis) city to lose
  | { seat: Seat; kind: 'placeMetropolis'; track: Track }
  | { seat: Seat; kind: 'takeFromHand'; from: Seat; count: number } // Master Merchant
  | { seat: Seat; kind: 'giveCards'; to: Seat; count: number } // Wedding
  | { seat: Seat; kind: 'giveCommodity'; to: Seat } // Commercial Harbour
  | { seat: Seat; kind: 'removeKnight'; for: Seat } // Deserter: the rival removes a knight of its choice
  | { seat: Seat; kind: 'placeKnight'; level: 1 | 2 | 3; active: boolean } // Deserter: the player places its free knight
  // displaced knight (status and activation turn kept)
  | { seat: Seat; kind: 'relocateKnight'; level: 1 | 2 | 3; from: number; active: boolean; activatedTurn: number | null }
  | { seat: Seat; kind: 'halveHand'; count: number } // Saboteur
  | { seat: Seat; kind: 'takeProgress'; from: Seat }; // Spy: `seat` sees `from`'s progress hand and takes one

/**
 * Effects of progress cards that last until the end of the turn. Each is one-shot per card played.
 * Road Building uses the turn's `GameState.freeRoads` (as the caravan decree does).
 */
export interface TurnFx {
  /** Crane: the next improvement costs one commodity less (two Cranes do not stack). */
  crane: boolean;
  /** Merchant Fleet: these resources / commodities trade 2:1 with the bank (one per card played). */
  fleet: (Resource | Commodity)[];
  /** Medicine: the next city upgrade costs 2 ore + 1 grain (one city). */
  medicine: boolean;
  /** Engineer: free walls left. */
  freeWalls: number;
  /** Smith: free knight promotions left (strong → mighty still needs politics 3). */
  freePromotions: number;
  /** Alchemy: production dice chosen before rolling; the red value also decides gates. */
  fixedDice: [number, number] | null;
}

export interface KnightsState {
  /** Last event die face (null before the first roll). */
  event: EventFace | null;
  /** Barbarian ship position 0..BARBARIAN_TRACK; reaching BARBARIAN_TRACK attacks. */
  barbarian: number;
  /** Attacks so far; the bandit (and Judge / knight chases) stays still while 0. */
  attacks: number;
  commodities: Record<Seat, CommodityBag>;
  /** Improvement level per track, 0..5. */
  levels: Record<Seat, Record<Track, number>>;
  /** Metropolis vertex per track, or null. */
  metropolis: Record<Track, number | null>;
  /** Vertices of walled cities. */
  walls: number[];
  /** vertex -> knight. */
  knights: Record<number, KnightPiece>;
  /** Draw piles, top = last element. Hidden from players. */
  decks: Record<Track, ProgressCard[]>;
  /** Progress cards in hand (VP cards never stay here). Visible to the owner only. */
  hands: Record<Seat, ProgressCard[]>;
  /** Public points from saviour cards and revealed VP progress cards. */
  vp: Record<Seat, { saviour: number; cards: number }>;
  merchant: { hex: number; owner: Seat } | null;
  turnFx: TurnFx;
  pending: Pending[];
  /**
   * Where the turn continues once `pending` drains (step is `'pending'` while it is non-empty):
   * `'produce'` = the rest of a roll (production or the 7: discards, bandit), `'actions'` = back to actions.
   * null while nothing is pending.
   */
  resume: KnightsResume | null;
}

export type KnightsResume = 'produce' | 'actions';

/**
 * What a seat sees of `KnightsState` (`PlayerView.knights`): deck order and contents, other seats' progress cards
 * and other seats' commodities are hidden; their counts are public. The head of a `takeProgress` pending (Spy)
 * also sees `hands[from]`; the head of a `takeFromHand` pending (Master Merchant) also sees `commodities[from]`.
 */
export interface KnightsView extends Omit<KnightsState, 'decks' | 'hands' | 'commodities'> {
  /** Cards left per draw pile. */
  deckCounts: Record<Track, number>;
  /** Own progress cards (and a Spy target's, see above); null for everyone else. */
  hands: Record<Seat, ProgressCard[] | null>;
  handCounts: Record<Seat, number>;
  /** Own commodities (and a Master Merchant target's, see above); null for everyone else. */
  commodities: Record<Seat, CommodityBag | null>;
  commodityCounts: Record<Seat, number>;
}

/** Answer to the head of `pending` (`{ type: 'resolve'; choice }`); which shape fits depends on the pending kind. */
export type ResolveChoice =
  | { card: ProgressCard }
  | { track: Track }
  | { resources: ResourceBag; commodities: CommodityBag }
  | { vertex: number }
  | { commodity: Commodity }
  | { resource: Resource };

/** Arguments of `playProgress`; each card reads the fields it needs. */
export interface ProgressArgs {
  dice?: [number, number];
  hexes?: [number, number];
  resource?: Resource;
  commodity?: Commodity;
  seat?: Seat;
  hex?: number;
  edge?: number;
  /** Envoy: where an own removed road goes again (optional). */
  to?: number;
  vertex?: number;
  track?: Track;
  give?: Partial<Record<Seat, Resource>>;
}

// ---------- constants (spec F + rulebook cross-check) ----------
export const KNIGHTS_TARGET = 13;
export const KNIGHTS_TARGETS = [10, 16] as const;
export const BARBARIAN_TRACK = 7;
/** Progress cards a hand may keep (VP cards excluded). */
export const PROGRESS_HAND_LIMIT = 4;
export const KNIGHTS_PER_LEVEL = 2;
export const WALL_LIMIT = 3;
/** Each wall raises the 7 discard limit by this much. */
export const WALL_HAND_BONUS = 2;
export const MAX_LEVEL = 5;
/** Saviour (Defender) cards in the box: 6, or 8 with 5–6 players. Once all are out, nobody gets one. */
export function saviourCap(players: number): number {
  return players >= 5 ? 8 : 6;
}
export const KNIGHTS_COSTS: Record<'knight' | 'promote' | 'activate' | 'wall' | 'medicine', Partial<ResourceBag>> = {
  knight: { fiber: 1, ore: 1 },
  promote: { fiber: 1, ore: 1 },
  activate: { grain: 1 },
  wall: { stone: 2 },
  /** A village → city upgrade after Medicine. */
  medicine: { grain: 1, ore: 2 },
};

/** The deck a progress card belongs to (played and discarded cards go back under it). */
export function progressTrack(card: ProgressCard): Track {
  return TRACKS.find((t) => Object.prototype.hasOwnProperty.call(PROGRESS_DECKS[t], card))!;
}

export function emptyCommodities(): CommodityBag {
  return { paper: 0, cloth: 0, coin: 0 };
}
