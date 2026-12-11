// RUSH helpers: derived state and the countdown hooks (no turns; the server clock rolls the dice).
import { useEffect, useState } from 'react';
import type { PlayerView, Seat } from '@kervan/shared';
import { useStore } from './store';

/** True once a RUSH game has left setup. */
export const isRush = (v: PlayerView | null | undefined): boolean => !!v && !!v.rush && v.phase === 'main';

/** Cards this seat still has to throw away (0 outside a discard lock). */
export const discardDebt = (v: PlayerView, seat: Seat): number => (v.phase === 'main' && v.step === 'discard' ? v.discards?.[seat] ?? 0 : 0);

/** RUSH: a discard lock is on and this seat does not owe cards, so it may not act. */
export const isLocked = (v: PlayerView, seat: Seat | null): boolean => isRush(v) && v.step === 'discard' && (seat === null || discardDebt(v, seat) === 0);

/** Free roads available to `seat` (classic: only the current player has any). */
export const freeRoadsOf = (v: PlayerView, seat: Seat): number => (v.rush ? v.rush.freeRoads[seat] ?? 0 : v.current === seat ? v.freeRoads : 0);

export const hasBargain = (v: PlayerView, seat: Seat): boolean => (v.rush ? v.rush.bargain.includes(seat) : v.current === seat && v.bargainActive);

/** Whole seconds left until `at` (a server timestamp), refreshed 4x a second; null when there is no deadline. */
export function useCountdown(at: number | null | undefined): number | null {
  const offset = useStore((s) => s.rushClock?.offset ?? 0);
  const calc = () => (at == null ? null : Math.max(0, (at - (Date.now() + offset)) / 1000));
  const [secs, setSecs] = useState(calc);
  useEffect(() => {
    setSecs(calc());
    if (at == null) return;
    const id = setInterval(() => setSecs(calc()), 250);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, offset]);
  return secs;
}
