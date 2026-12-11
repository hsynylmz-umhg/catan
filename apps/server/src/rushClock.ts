// RUSH timers: one dice timer and one bandit-deadline timer per room. Pure scheduling; the manager decides
// what each timer wants (see RoomManager.syncClock) and what firing means.

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const defaultTimers: Timers = {
  set: (fn, ms) => {
    const h = setTimeout(fn, ms);
    h.unref?.();
    return h;
  },
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

interface Slot {
  handle: unknown;
  at: number;
}

export interface ClockWant {
  /** ms until the next dice roll; null when no roll should be scheduled. */
  rollInMs: number | null;
  /** ms until the bandit mover times out; null when no deadline should run. */
  banditInMs: number | null;
}

export interface ClockDeadlines {
  nextRollAt: number | null;
  banditDeadline: number | null;
}

export class RushClock {
  private rolls = new Map<string, Slot>();
  private bandits = new Map<string, Slot>();

  constructor(
    private timers: Timers,
    private now: () => number,
  ) {}

  /**
   * Make the timers for `key` match `want`: a wanted timer that already runs keeps its deadline (it is NOT
   * restarted), an unwanted one is cleared, a missing wanted one starts now.
   */
  sync(key: string, want: ClockWant, onRoll: () => void, onBandit: () => void): ClockDeadlines {
    return {
      nextRollAt: this.slot(this.rolls, key, want.rollInMs, onRoll),
      banditDeadline: this.slot(this.bandits, key, want.banditInMs, onBandit),
    };
  }

  clear(key: string): void {
    this.slot(this.rolls, key, null, () => {});
    this.slot(this.bandits, key, null, () => {});
  }

  /** Clear every timer (shutdown / tests). */
  clearAll(): void {
    for (const key of [...this.rolls.keys(), ...this.bandits.keys()]) this.clear(key);
  }

  private slot(map: Map<string, Slot>, key: string, inMs: number | null, fn: () => void): number | null {
    const cur = map.get(key);
    if (inMs === null) {
      if (cur) {
        this.timers.clear(cur.handle);
        map.delete(key);
      }
      return null;
    }
    if (cur) return cur.at;
    const at = this.now() + inMs;
    const handle = this.timers.set(() => {
      if (map.get(key)?.handle === handle) map.delete(key);
      fn();
    }, inMs);
    map.set(key, { handle, at });
    return at;
  }
}
