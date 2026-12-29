// Kervan Yolu — shared game types. This file is the CONTRACT between engine, server and client.
// Do not change shapes here without updating docs/RULES.md and all three consumers.
import type { Commodity, CommodityBag, EventFace, KnightsState, KnightsView, ProgressArgs, ProgressCard, ResolveChoice, Track } from './knights';

export * from './knights';

export type Resource = 'timber' | 'stone' | 'grain' | 'fiber' | 'ore';
export const RESOURCES: readonly Resource[] = ['timber', 'stone', 'grain', 'fiber', 'ore'];
export type ResourceBag = Record<Resource, number>;

export type Terrain = 'forest' | 'quarry' | 'field' | 'pasture' | 'mine' | 'barren' | 'sea' | 'gold';
/** Which resource a terrain yields (barren yields nothing). */
export const TERRAIN_RESOURCE: Record<Terrain, Resource | null> = {
  forest: 'timber',
  quarry: 'stone',
  field: 'grain',
  pasture: 'fiber',
  mine: 'ore',
  barren: null,
  sea: null,
  gold: null,
};

export type MapSize = 'standard' | 'large'; // standard: 2-4 players (19 hexes), large: 5-6 players (37 hexes)
export type ThemeId = 'anatolia' | 'archipelago' | 'space';
/** outpost = village (köy, 1 point), keep = city (şehir, 2 points, double production). */
export type BuildingKind = 'outpost' | 'keep';
export type DecreeCard = 'raider' | 'caravan' | 'bounty' | 'bargain' | 'glory' | 'levy';

/** Seat index 0..5. In the lobby seats follow join order; when the game starts the server deals them in a random turn order. */
export type Seat = number;

// ---------- Board ----------
// Pointy-top hexes, axial coords (q, r). x/y are 2D layout coordinates with hex "size" (center to corner) = 1.
// The client renders both 2D and 3D from x/y (3D: x -> X, y -> Z).
export interface Hex {
  id: number;
  q: number;
  r: number;
  x: number;
  y: number;
  terrain: Terrain;
  /** Production number 2..12 (never 7); null for barren. */
  number: number | null;
  /** The 6 corner vertex ids, clockwise starting from the top corner. */
  vertices: number[];
}
export interface Vertex {
  id: number;
  x: number;
  y: number;
  hexes: number[]; // 1..3 adjacent hex ids
  edges: number[]; // 2..3 incident edge ids
  adjacent: number[]; // 2..3 neighbouring vertex ids
}
export interface Edge {
  id: number;
  a: number; // vertex id
  b: number; // vertex id
}
/**
 * Harbour on a coastal edge. A player with a building on either end of `edge` trades with the bank at
 * 3:1 for any resource (`kind: 'any'`) or 2:1 for the named resource.
 */
export interface Harbor {
  edge: number;
  kind: Resource | 'any';
}
export interface Board {
  size: MapSize;
  hexes: Hex[];
  vertices: Vertex[];
  edges: Edge[];
  /** Coastal trade harbours. Optional only for boards saved before harbours existed. */
  harbors?: Harbor[];
  /** Sea mode: land hex ids per island; index 0 is the home island. */
  islands?: number[][];
}

// ---------- Game state ----------
export interface GameConfig {
  mapSize: MapSize;
  /** Points needed to win. Allowed 8..14 (sea, knights: 10..16). Default 10 (standard) / 11 (large); sea 14; knights 13. */
  targetPoints: number;
  /** Seed for board generation, deck shuffle and dice. Always 0 in a PlayerView. */
  seed: number;
  /** Quick start: round 2 of setup places a keep and two roads instead of an outpost and one. Missing = false. Always false in knights. */
  quickStart?: boolean;
  /** Game variant. Missing = 'classic'. */
  variant?: Variant;
  /** Gizli (hidden map): during setup views show no terrain, numbers, harbours or bandit. Missing = false. Any variant. */
  hidden?: boolean;
  /** RUSH options; required when variant is 'rush'. */
  rush?: RushConfig;
}

export type Variant = 'classic' | 'rush' | 'sea' | 'knights';
export interface RushConfig {
  /** Seconds between automatic dice rolls. One of RUSH_INTERVALS. */
  intervalSec: number;
  /** A player holding more than this many cards must discard. One of RUSH_DISCARD_OVER. */
  discardOver: number;
}
export const RUSH_INTERVALS = [5, 10, 15, 20, 30, 45, 60] as const;
export const RUSH_DISCARD_OVER = [7, 9, 11] as const;
export const DEFAULT_RUSH: RushConfig = { intervalSec: 10, discardOver: 9 };
export function variantOf(c: { variant?: Variant }): Variant {
  return c.variant ?? 'classic';
}

export interface PlayerState {
  seat: Seat;
  name: string;
  color: string; // one of PLAYER_COLORS
  resources: ResourceBag;
  /** Decree cards playable this turn. */
  cards: DecreeCard[];
  /** Decree cards bought this turn (become playable next turn). */
  newCards: DecreeCard[];
  raidersPlayed: number;
  /** True once a (non-glory) decree card has been played this turn. Max one per turn. */
  playedCardThisTurn: boolean;
}

export interface Building {
  owner: Seat;
  kind: BuildingKind;
}

/** Goods of a player trade: resources, plus (knights only, always all three keys there) commodities. */
export type TradeBag = ResourceBag & Partial<CommodityBag>;

export interface TradeOffer {
  from: Seat;
  give: TradeBag; // what `from` gives
  want: TradeBag; // what `from` receives
  /** Responses from the other seats. Missing = not answered yet. */
  responses: Record<Seat, 'accept' | 'decline'>;
}

export type Phase = 'setup' | 'main' | 'finished';
/**
 * What the current player must do next (main phase):
 *  roll        -> must send `roll`
 *  discard     -> rolled a 7: every seat listed in `discards` must send `discard` (any order, not only current)
 *  moveBandit  -> must send `moveBandit`
 *  steal       -> must send `steal` (only when 2+ possible victims; engine auto-resolves 0 or 1)
 *  goldPick    -> sea: a gold field produced; every seat in `sea.goldPicks` sends `pickGold` (any order), then `actions`
 *  actions     -> free build / trade / card actions, then `endTurn`
 *  running     -> RUSH only: no turns; every seat builds / buys / trades whenever it likes
 *  pending     -> knights only: `knights.pending` is not empty; only its head seat may act, with `resolve`
 * In RUSH `discard` locks everyone except the seats listed in `discards`.
 */
export type Step = 'roll' | 'discard' | 'moveBandit' | 'steal' | 'goldPick' | 'actions' | 'running' | 'pending';

/** RUSH-only state (present only once a rush game left setup). `current`/`turn` are meaningless in rush. */
export interface RushState {
  /** Dice rolls so far (replaces the turn counter). */
  rolls: number;
  /** Seat that moves the bandit on the next 7 (shown with a bandit marker). */
  banditNext: Seat;
  /** Seat that has to move the bandit right now, or null. */
  banditMover: Seat | null;
  banditStep: 'moveBandit' | 'steal' | null;
  /** At most one open offer per seat. */
  offers: Partial<Record<Seat, TradeOffer>>;
  /** Free roads per seat from a caravan card (until the next roll). */
  freeRoads: Record<Seat, number>;
  /** Seats whose bargain (2:1 bank) is active until the next roll. */
  bargain: Seat[];
}

/** Sea variant state (present from createGame on in a sea game). */
export interface SeaState {
  /** edge id -> owner seat. An edge holds a road or a ship, never both. */
  ships: Record<number, Seat>;
  /** Hex id of the sea hex the pirate stands on; null until the first 7 / knight moves it onto the sea (rulebook:
   * it starts off the board, inactive). Ships cannot be built on, moved to or moved away from its edges. */
  pirate: number | null;
  /** A ship was already moved this turn (one move per turn). */
  shipMoved: boolean;
  /** Edges of ships built this turn (they cannot move until the next turn). */
  builtShips: number[];
  /** Island indices (into board.islands) for which each seat already got the island bonus. */
  islandBonus: Record<Seat, number[]>;
  /** Gold field picks each seat still owes (only while step === 'goldPick'). */
  goldPicks: Record<Seat, number>;
}

export interface SetupState {
  /** 1 = seats ascending, 2 = seats descending (snake). */
  round: 1 | 2;
  /** 'keep' only in round 2 of a quick start game (the building placed is a keep). */
  expecting: 'outpost' | 'keep' | 'road';
  /** Vertex of the building just placed (the road must touch it). */
  lastVertex: number | null;
  /** Setup roads still to place for the building just placed (1, or 2 after a quick start keep). Missing = 1. */
  roadsLeft: number;
  /** Edge of the first road of a two-road turn (the second may also touch its far end). Missing = null. */
  lastRoad: number | null;
}

export interface GameState {
  config: GameConfig;
  board: Board;
  players: PlayerState[];
  phase: Phase;
  /** Seat whose turn it is. */
  current: Seat;
  /** Turn counter, starts at 1 when the main phase begins. */
  turn: number;
  setup: SetupState | null; // non-null only in setup phase
  step: Step; // meaningful only in main phase
  dice: [number, number] | null; // last roll
  /** vertex id -> building */
  buildings: Record<number, Building>;
  /** edge id -> owner seat */
  roads: Record<number, Seat>;
  /** Hex id the bandit stands on (starts on a barren hex). */
  bandit: number;
  /** Seats that can be stolen from while step === 'steal'. */
  stealCandidates: Seat[];
  /** Cards each seat still has to throw away after a 7 (only while step === 'discard'). */
  discards: Record<Seat, number>;
  /** Free roads remaining from a caravan card. */
  freeRoads: number;
  /** Bargain card active: bank rate is 2:1 for everything until end of turn. */
  bargainActive: boolean;
  trade: TradeOffer | null;
  /** Draw pile, top = last element. Hidden from players. */
  deck: DecreeCard[];
  longestRoute: { owner: Seat | null; length: number };
  strongestGuard: { owner: Seat | null; count: number };
  winner: Seat | null;
  /** Internal PRNG state (mulberry32). Hidden from players. */
  rng: number;
  /** RUSH variant only, from the end of setup on. */
  rush?: RushState;
  /** Sea variant only. */
  sea?: SeaState;
  /** Knights (Wardens) variant only, from createGame on. */
  knights?: KnightsState;
}

// ---------- Actions ----------
export type Action =
  /**
   * Dice are supplied by the server (crypto RNG, or entered by the host in tabletop mode). Without them the engine's PRNG rolls.
   * Knights: `dice[0]` is the red die; `event` is the event die face (PRNG when missing). After Alchemy
   * (`knights.turnFx.fixedDice`) the chosen dice are used and `dice` is ignored.
   */
  | { type: 'roll'; dice?: [number, number]; event?: EventFace }
  /** After a 7: a seat owing cards throws away exactly `discards[seat]` of them (knights: resources + `commodities`). */
  | { type: 'discard'; resources: ResourceBag; commodities?: CommodityBag }
  /** Sea: a land hex moves the bandit, a sea hex moves the pirate. */
  | { type: 'moveBandit'; hex: number }
  | { type: 'steal'; victim: Seat }
  | { type: 'buildRoad'; edge: number } // setup (free), main (cost or freeRoads)
  | { type: 'buildOutpost'; vertex: number } // setup (free), main (cost)
  /** Sea: setup (instead of the road, free, at a coastal building), main (cost). */
  | { type: 'buildShip'; edge: number }
  /** Sea: move one open-ended own ship (not built this turn) to another legal ship edge, once per turn. */
  | { type: 'moveShip'; from: number; to: number }
  /** Sea: after a gold field produced, a seat owing picks takes exactly `sea.goldPicks[seat]` resources of its choice. */
  | { type: 'pickGold'; resources: ResourceBag }
  | { type: 'upgrade'; vertex: number; to?: 'keep' } // village -> city
  | { type: 'buyCard' }
  | { type: 'playCard'; card: 'raider' }
  | { type: 'playCard'; card: 'caravan' }
  | { type: 'playCard'; card: 'bounty'; resources: [Resource, Resource] }
  | { type: 'playCard'; card: 'bargain' }
  | { type: 'playCard'; card: 'levy'; resource: Resource } // takes ALL of `resource` from every other player
  /** Gives bankRate(give) of `give` for 1 `want`. Commodities only in knights (either side). */
  | { type: 'bankTrade'; give: Resource | Commodity; want: Resource | Commodity }
  /** Current player only; replaces any open offer. Knights: the bags may hold commodities too. */
  | { type: 'offerTrade'; give: TradeBag; want: TradeBag }
  /** Classic: any NON-current player answers the open trade. RUSH: `from` names whose offer is answered (required). */
  | { type: 'respondTrade'; accept: boolean; from?: Seat }
  | { type: 'confirmTrade'; with: Seat } // current player picks an accepter
  | { type: 'cancelTrade' } // current player
  | { type: 'endTurn' }
  // ---- knights (Wardens); engine support arrives task by task, until then `badAction` ----
  /**
   * Answer the head of `knights.pending` (only that seat). Also, with no decision pending, the current seat in
   * `actions` may drop a progress card (`{ card }`, under its deck) while it holds more than PROGRESS_HAND_LIMIT.
   */
  | { type: 'resolve'; choice: ResolveChoice }
  | { type: 'improve'; track: Track }
  | { type: 'buildWall'; vertex: number }
  | { type: 'buildKnight'; vertex: number }
  | { type: 'promoteKnight'; vertex: number }
  | { type: 'activateKnight'; vertex: number }
  | { type: 'moveKnight'; from: number; to: number }
  /** The knight on `from` pushes the weaker rival knight on `target` away and takes its vertex. */
  | { type: 'displaceKnight'; from: number; target: number }
  | { type: 'chaseBandit'; from: number; hex: number }
  | { type: 'playProgress'; card: ProgressCard; args?: ProgressArgs };

/** Error codes returned by applyAction. The client maps them to localized messages. */
export type ActionError =
  | 'notYourTurn'
  | 'wrongPhase'
  | 'wrongStep'
  | 'invalidLocation'
  | 'cannotAfford'
  | 'noPiecesLeft'
  | 'deckEmpty'
  | 'noSuchCard'
  | 'cardAlreadyPlayed'
  | 'invalidTrade'
  | 'noOpenTrade'
  | 'invalidDiscard'
  | 'invalidTarget'
  /** Sea: a gold pick from a seat that owes none, or of the wrong size. */
  | 'invalidPick'
  /** RUSH: someone else must discard first; everyone else waits. */
  | 'locked'
  | 'badAction';

// ---------- Events (for the game log and animations) ----------
export type GameEvent =
  /** `seat: -1` = rolled by the server clock (RUSH). */
  | { type: 'rolled'; seat: Seat; dice: [number, number] }
  | { type: 'produced'; gains: Record<Seat, Partial<ResourceBag>> }
  /** Gizli setup: `seat` took `count` starting resources (their kinds would give the hidden tiles away). */
  | { type: 'startingGoods'; seat: Seat; count: number }
  /** A 7 was rolled: these seats must discard this many cards. */
  | { type: 'mustDiscard'; counts: Record<Seat, number> }
  /** RUSH: a 7 made `seat` the bandit mover. */
  | { type: 'banditTurn'; seat: Seat }
  | { type: 'banditMoved'; seat: Seat; hex: number }
  | { type: 'pirateMoved'; seat: Seat; hex: number }
  /** Sea: a gold field produced; these seats pick this many resources each. */
  | { type: 'goldOwed'; counts: Record<Seat, number> }
  | { type: 'goldPicked'; seat: Seat; resources: ResourceBag }
  /** Sea: `seat` founded its first outpost on small island `island` (index into board.islands): +2 points. */
  | { type: 'islandBonus'; seat: Seat; island: number }
  | { type: 'stole'; seat: Seat; victim: Seat } // stolen resource is NOT revealed
  | { type: 'built'; seat: Seat; kind: 'road' | 'ship'; edge: number }
  | { type: 'shipMoved'; seat: Seat; from: number; to: number }
  | { type: 'built'; seat: Seat; kind: BuildingKind; vertex: number }
  | { type: 'boughtCard'; seat: Seat }
  | { type: 'playedCard'; seat: Seat; card: DecreeCard }
  | { type: 'levied'; seat: Seat; resource: Resource; total: number; from: Record<Seat, number> }
  | { type: 'bankTraded'; seat: Seat; give: Resource | Commodity; giveCount: number; want: Resource | Commodity }
  | { type: 'tradeOffered'; seat: Seat }
  | { type: 'tradeCompleted'; seat: Seat; with: Seat; give: TradeBag; want: TradeBag }
  | { type: 'tradeCancelled'; seat: Seat }
  | { type: 'discarded'; seat: Seat; count: number }
  | { type: 'bonusChanged'; bonus: 'longestRoute' | 'strongestGuard'; owner: Seat | null }
  | { type: 'turnStarted'; seat: Seat; turn: number }
  | { type: 'gameWon'; seat: Seat; points: number }
  // ---- knights (Wardens) ----
  | { type: 'eventDie'; seat: Seat; face: EventFace }
  /** The barbarian ship advanced to `position` (1..BARBARIAN_TRACK). */
  | { type: 'barbarianMoved'; position: number }
  /** `won`: the defenders held (defense >= strength). `losers` lose a city; `saviour` gets a saviour card (null: none). */
  | { type: 'barbarianAttack'; strength: number; defense: number; won: boolean; losers: Seat[]; saviour: Seat | null }
  /** A seat chose the city it loses to the barbarians (it becomes an outpost; its wall goes). */
  | { type: 'cityLost'; seat: Seat; vertex: number }
  | { type: 'commodityProduced'; gains: Record<Seat, Partial<CommodityBag>> }
  | { type: 'aqueduct'; seat: Seat; resource: Resource }
  | { type: 'improved'; seat: Seat; track: Track; level: number }
  /** `from`: the seat it was taken from, null when newly placed. */
  | { type: 'metropolis'; seat: Seat; track: Track; vertex: number; from: Seat | null }
  | { type: 'wallBuilt'; seat: Seat; vertex: number }
  | { type: 'knightBuilt'; seat: Seat; vertex: number }
  | { type: 'knightPromoted'; seat: Seat; vertex: number; level: 1 | 2 | 3 }
  | { type: 'knightActivated'; seat: Seat; vertex: number }
  | { type: 'knightMoved'; seat: Seat; from: number; to: number }
  /** `seat`'s knight moved from `from` to `to`, pushing away `victim`'s knight that stood on `to`. */
  | { type: 'knightDisplaced'; seat: Seat; from: number; to: number; victim: Seat }
  /** `seat` = the knight's owner. */
  | { type: 'knightRemoved'; seat: Seat; vertex: number }
  | { type: 'banditChased'; seat: Seat; from: number; hex: number }
  /** `card` is shown only to the drawer (null for everyone else), except victory point cards, which are public. */
  | { type: 'progressDrawn'; seat: Seat; track: Track; card: ProgressCard | null }
  /** A card went back under its deck unplayed (hand over the limit). The card stays hidden. */
  | { type: 'progressDiscarded'; seat: Seat }
  | { type: 'progressPlayed'; seat: Seat; card: ProgressCard }
  /** Irrigation / Mining: what the card gave. */
  | { type: 'progressGained'; seat: Seat; resources: Partial<ResourceBag> }
  /** Inventor: the number tokens of these two hexes changed places (`board` changed). */
  | { type: 'numbersSwapped'; seat: Seat; hexes: [number, number] }
  | { type: 'merchantPlaced'; seat: Seat; hex: number }
  /** `count` cards (resources / commodities, which ones stays hidden) went from `from` to `to` (Commercial Harbour, Master Merchant, Wedding). */
  | { type: 'cardsMoved'; from: Seat; to: Seat; count: number }
  /** Envoy: `seat` removed `owner`'s road on `edge` (an own road placed again follows as `built`). */
  | { type: 'roadRemoved'; seat: Seat; owner: Seat; edge: number }
  /** Spy: `seat` took `card` from `from`'s hand. `card` is for those two seats only (null for everyone else). */
  | { type: 'progressTaken'; seat: Seat; from: Seat; card: ProgressCard | null }
  /** Resource / Trade Monopoly: `seat` named `good` and got `from[s]` of it from each giving seat. */
  | { type: 'monopolized'; seat: Seat; good: Resource | Commodity; total: number; from: Record<Seat, number> };

// ---------- Player view (what a client is allowed to see) ----------
export interface PublicPlayer {
  seat: Seat;
  name: string;
  color: string;
  /** Own seat: full bag. Other seats: null. */
  resources: ResourceBag | null;
  resourceCount: number;
  /** Own seat: playable cards. Others: null. */
  cards: DecreeCard[] | null;
  /** Own seat: cards bought this turn. Others: null. */
  newCards: DecreeCard[] | null;
  cardCount: number; // cards + newCards
  raidersPlayed: number;
  playedCardThisTurn: boolean;
  /** Points everyone can see (buildings + bonuses, sea island bonuses included). */
  publicPoints: number;
  /** Own seat (and everyone once the game is finished): publicPoints + glory cards. Others: null. */
  totalPoints: number | null;
  piecesLeft: { road: number; outpost: number; keep: number };
}

export interface PlayerView extends Omit<GameState, 'players' | 'deck' | 'rng' | 'knights'> {
  players: PublicPlayer[];
  /** Knights only: hidden parts redacted (see KnightsView). */
  knights?: KnightsView;
  /** Viewer's seat, or null for a spectator. */
  you: Seat | null;
  deckCount: number;
}

// ---------- Constants ----------
export const PLAYER_COLORS = ['#c0392b', '#2471a3', '#d4a017', '#1e8449', '#7d3c98', '#d35400'] as const;
export const PIECE_LIMITS = { road: 15, outpost: 5, keep: 4, ship: 15 } as const;
/** On a 7, a player holding MORE than this many resource cards discards half of them, rounded down. */
export const DISCARD_OVER = 7;
export function discardCount(handSize: number, over: number = DISCARD_OVER): number {
  return handSize > over ? Math.floor(handSize / 2) : 0;
}
export const MIN_ROUTE_FOR_BONUS = 5;
export const MIN_RAIDERS_FOR_BONUS = 3;
/** Harbours per map: one 2:1 per resource (+1 extra on large) and the rest 3:1. */
export const HARBOR_COUNTS = { standard: { any: 4, specific: 5 }, large: { any: 5, specific: 6 } } as const;

export type Buyable = 'road' | 'outpost' | 'keep' | 'card' | 'ship';
export const COSTS: Record<Buyable, Partial<ResourceBag>> = {
  road: { timber: 1, stone: 1 },
  outpost: { timber: 1, stone: 1, grain: 1, fiber: 1 },
  keep: { grain: 2, ore: 3 },
  card: { grain: 1, fiber: 1, ore: 1 },
  ship: { timber: 1, fiber: 1 },
};

export function emptyBag(): ResourceBag {
  return { timber: 0, stone: 0, grain: 0, fiber: 0, ore: 0 };
}
export function bagTotal(bag: Partial<ResourceBag>): number {
  let n = 0;
  for (const r of RESOURCES) n += bag[r] ?? 0;
  return n;
}
