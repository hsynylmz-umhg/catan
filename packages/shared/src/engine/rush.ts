// RUSH variant: no turns. Every seat acts whenever it likes; a pending discard locks everyone else.
// Dice, the bandit rotation, parallel offers and decree cards come with the rush clock (not here yet).
import type { Action, ActionError, GameEvent, GameState, RushState, Seat } from '../types';
import { bankTradeFor, buildOutpostFor, buildRoadFor, buyCardFor, discardFor, upgradeFor } from './build';

/** Rush state at the moment setup ends. */
export function initialRush(): RushState {
  return { rolls: 0, banditNext: 0, banditMover: null, banditStep: null, offers: {}, freeRoads: {}, bargain: [] };
}

/** Main-phase action in a rush game. `seat` is any seat; `current` is ignored. */
export function applyRush(st: GameState, seat: Seat, action: Action, ev: GameEvent[]): ActionError | null {
  if (st.step === 'discard') {
    // Only seats that still owe cards may act, and only by discarding.
    if ((st.discards[seat] ?? 0) <= 0 || action.type !== 'discard') return 'locked';
    const e = discardFor(st, seat, action.resources, ev);
    if (e) return e;
    if (Object.keys(st.discards).length === 0) st.step = 'running';
    return null;
  }
  if (st.step !== 'running') return 'wrongStep';

  switch (action.type) {
    case 'buildRoad':
      return buildRoadFor(st, seat, action.edge, ev);
    case 'buildOutpost':
      return buildOutpostFor(st, seat, action.vertex, ev);
    case 'upgrade':
      return upgradeFor(st, seat, action.vertex, action.to ?? 'keep', ev);
    case 'buyCard':
      return buyCardFor(st, seat, ev);
    case 'bankTrade':
      return bankTradeFor(st, seat, action.give, action.want, ev);
    case 'discard':
      return 'wrongStep';
    case 'moveBandit':
    case 'steal':
      return 'wrongStep'; // no bandit move pending
    default:
      // roll / endTurn have no meaning in rush; cards and offers arrive with the rush clock.
      return 'badAction';
  }
}
