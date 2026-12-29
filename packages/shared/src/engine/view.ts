import type { Board, GameEvent, GameState, KnightsState, KnightsView, PlayerState, PlayerView, PublicPlayer, Seat } from '../types';
import { PROGRESS_VP_CARDS, TRACKS, bagTotal } from '../types';
import { mapHidden, piecesLeft, publicPoints } from './rules';

/** publicPoints + glory cards held (playable or bought this turn). */
export function totalPoints(state: GameState, seat: Seat): number {
  const p = state.players[seat]!;
  const glory = p.cards.filter((c) => c === 'glory').length + p.newCards.filter((c) => c === 'glory').length;
  return publicPoints(state, seat) + glory;
}

/** The seat whose hidden goods / progress cards the head of a pending of `kind` shows to `you` (null: none). */
function revealedTo(state: GameState, you: Seat | null, kind: 'takeFromHand' | 'takeProgress'): Seat | null {
  const head = state.knights?.pending[0];
  return state.phase === 'main' && you !== null && head?.kind === kind && head.seat === you ? head.from : null;
}

/** Knights state as `you` may see it: counts for decks, other hands and other commodities (see KnightsView). */
function knightsView(state: GameState, k: KnightsState, you: Seat | null): KnightsView {
  const { decks, hands, commodities, ...rest } = k;
  const spied = revealedTo(state, you, 'takeProgress'); // Spy: the player choosing sees the rival's cards
  const shown = revealedTo(state, you, 'takeFromHand'); // Master Merchant: … and the rival's commodities
  const view: KnightsView = { ...structuredClone(rest), deckCounts: {} as KnightsView['deckCounts'], hands: {}, handCounts: {}, commodities: {}, commodityCounts: {} };
  for (const t of TRACKS) view.deckCounts[t] = decks[t].length;
  for (const p of state.players) {
    const s = p.seat;
    const hand = hands[s]!;
    const goods = commodities[s]!;
    view.hands[s] = s === you || s === spied ? hand.slice() : null;
    view.handCounts[s] = hand.length;
    view.commodities[s] = s === you || s === shown ? { ...goods } : null;
    view.commodityCounts[s] = goods.paper + goods.cloth + goods.coin;
  }
  return view;
}

/** Redacted view for a seat (null = spectator). */
export function getView(state: GameState, seat: Seat | null): PlayerView {
  const { players, deck, rng: _rng, board, knights, ...rest } = state;
  const you = seat !== null && Number.isInteger(seat) && seat >= 0 && seat < players.length ? seat : null;
  const finished = state.phase === 'finished';
  // knights Master Merchant: the player choosing cards sees the rival's resources (commodities: knightsView)
  const shown = revealedTo(state, you, 'takeFromHand');
  const pub = (p: PlayerState): PublicPlayer => {
    const own = p.seat === you;
    return {
      seat: p.seat,
      name: p.name,
      color: p.color,
      resources: own || p.seat === shown ? { ...p.resources } : null,
      resourceCount: bagTotal(p.resources),
      cards: own ? p.cards.slice() : null,
      newCards: own ? p.newCards.slice() : null,
      cardCount: p.cards.length + p.newCards.length,
      raidersPlayed: p.raidersPlayed,
      playedCardThisTurn: p.playedCardThisTurn,
      publicPoints: publicPoints(state, p.seat),
      totalPoints: own || finished ? totalPoints(state, p.seat) : null,
      piecesLeft: piecesLeft(state, p.seat),
    };
  };
  // The board is shared by reference: the engine never changes it in place (knights Inventor replaces it with a
  // new object), so a client must not keep the board of an earlier view either.
  const hidden = mapHidden(state);
  return {
    ...structuredClone(rest),
    // the map and the deck order can be computed from the seed
    config: { ...rest.config, seed: 0 },
    board: hidden ? hiddenBoard(board) : board,
    ...(hidden ? { bandit: -1 } : {}),
    players: players.map(pub),
    you,
    deckCount: deck.length,
    ...(knights ? { knights: knightsView(state, knights, you) } : {}),
  };
}

const hiddenBoards = new WeakMap<Board, Board>();
/** Gizli: the board with every land tile blank (no terrain, no number) and no harbours; the sea keeps its shape. */
function hiddenBoard(board: Board): Board {
  let out = hiddenBoards.get(board);
  if (!out) {
    out = { ...board, hexes: board.hexes.map((h) => (h.terrain === 'sea' ? h : { ...h, terrain: 'barren', number: null })), harbors: [] };
    hiddenBoards.set(board, out);
  }
  return out;
}

/**
 * Events as `seat` (null = spectator) may receive them: a drawn progress card is named to the drawer only (victory
 * point cards are revealed to everyone), a card taken by Spy to the two seats involved. The input is not changed.
 */
export function eventsFor(events: readonly GameEvent[], seat: Seat | null): GameEvent[] {
  return events.map((e) => {
    if (e.type === 'progressDrawn' && e.card !== null && e.seat !== seat && !PROGRESS_VP_CARDS.includes(e.card)) return { ...e, card: null };
    if (e.type === 'progressTaken' && e.card !== null && e.seat !== seat && e.from !== seat) return { ...e, card: null };
    return e;
  });
}
