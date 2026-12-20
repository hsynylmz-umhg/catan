import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RUSH, PLAYER_COLORS, createGame } from '@kervan/shared';
import type { GameState, LobbyConfig, RoomStatus, ServerMsg } from '@kervan/shared';
import { bag, edit, runSetup } from '../../../packages/shared/src/engine/testkit';
import type { Store } from './db';
import { openStore } from './db-node';
import { RoomManager, type Client } from './rooms';
import { RushClock } from './rushClock';

// dice come from crypto.randomInt: queue values, default 1 (a 2)
const dice: number[] = [];
vi.mock('node:crypto', async (orig) => {
  const actual = await orig<typeof import('node:crypto')>();
  return { ...actual, randomInt: () => dice.shift() ?? 1 };
});

class FakeClient implements Client {
  sent: ServerMsg[] = [];
  code?: string;
  seat?: number;
  send(msg: ServerMsg) {
    this.sent.push(msg);
  }
  close() {}
  of<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[] {
    return this.sent.filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[];
  }
  lastClock() {
    return this.of('clock').at(-1)!;
  }
}

const T0 = 1_700_000_000_000;
const INTERVAL = DEFAULT_RUSH.intervalSec * 1000;
let dir: string;
let store: Store;
let mgr: RoomManager;

const players = [0, 1, 2].map((i) => ({ name: `P${i}`, color: PLAYER_COLORS[i]! }));
const config: LobbyConfig = { mapSize: 'standard', targetPoints: 10, theme: 'anatolia', dice: 'digital', quickStart: false, hidden: false, variant: 'rush', rush: { ...DEFAULT_RUSH } };
const rushGame = (): GameState =>
  runSetup(createGame({ mapSize: 'standard', seed: 1, targetPoints: 10, variant: 'rush', rush: DEFAULT_RUSH }, players));

let n = 0;
function seed(state: GameState, status: RoomStatus = 'playing'): string {
  const code = `RUSH${String.fromCharCode(64 + ++n)}`;
  store.saveRoom({
    code,
    status,
    hostSeat: 0,
    config,
    targetTouched: false,
    members: players.map((p, seat) => ({ seat, name: p.name, color: p.color, token: `tok${seat}` })),
    state,
    createdAt: T0,
    updatedAt: T0,
  });
  return code;
}
function connect(code: string, seat = 0): FakeClient {
  const c = new FakeClient();
  mgr.handle(c, { t: 'resume', code, token: `tok${seat}` });
  return c;
}
const stateOf = (code: string) => store.loadRoom(code)!.state!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  dice.length = 0;
  dir = mkdtempSync(join(tmpdir(), 'kervan-rush-'));
  store = openStore(dir);
  mgr = new RoomManager(store, { now: () => Date.now() });
});
afterEach(() => {
  mgr.dispose();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('RushClock', () => {
  it('keeps a running timer, clears unwanted ones and reports deadlines', () => {
    const clock = new RushClock({ set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as never) }, () => Date.now());
    const roll = vi.fn();
    const first = clock.sync('a', { rollInMs: 1000, banditInMs: null }, roll, vi.fn());
    expect(first).toEqual({ nextRollAt: T0 + 1000, banditDeadline: null });
    vi.advanceTimersByTime(400);
    expect(clock.sync('a', { rollInMs: 1000, banditInMs: null }, roll, vi.fn()).nextRollAt).toBe(T0 + 1000);
    vi.advanceTimersByTime(600);
    expect(roll).toHaveBeenCalledTimes(1);
    expect(clock.sync('a', { rollInMs: null, banditInMs: 500 }, roll, vi.fn()).nextRollAt).toBeNull();
    clock.clear('a');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('server rush clock', () => {
  it('rolls every interval while running', () => {
    const code = seed(rushGame());
    const c = connect(code);
    expect(c.lastClock()).toEqual({ t: 'clock', nextRollAt: T0 + INTERVAL, banditDeadline: null, now: T0 });
    vi.advanceTimersByTime(INTERVAL);
    expect(stateOf(code).rush!.rolls).toBe(1);
    expect(c.lastClock().nextRollAt).toBe(T0 + 2 * INTERVAL);
    vi.advanceTimersByTime(INTERVAL);
    expect(stateOf(code).rush!.rolls).toBe(2);
    const acts = store.actions(code);
    expect(acts.map((a) => [a.seat, a.action.type])).toEqual([[-1, 'roll'], [-1, 'roll']]);
    expect(c.of('state').at(-1)!.events[0]).toMatchObject({ type: 'rolled', seat: -1 });
  });

  it('stops during discards and restarts the full interval afterwards', () => {
    const crowded = edit(rushGame(), (s) => {
      s.players[0]!.resources = bag({ timber: 14 });
    });
    const code = seed(crowded);
    const c = connect(code);
    dice.push(3, 4); // a 7
    vi.advanceTimersByTime(INTERVAL);
    const s = stateOf(code);
    expect(s.step).toBe('discard');
    expect(c.lastClock()).toMatchObject({ nextRollAt: null, banditDeadline: null });
    vi.advanceTimersByTime(5 * INTERVAL);
    expect(stateOf(code).rush!.rolls).toBe(1);
    // seat 0 discards after waiting five intervals
    mgr.handle(c, { t: 'action', action: { type: 'discard', resources: bag({ timber: 7 }) } });
    expect(stateOf(code).step).toBe('running');
    expect(stateOf(code).rush!.banditMover).toBe(0);
    // bandit pending: still no dice, but the 30 s deadline runs
    expect(c.lastClock()).toMatchObject({ nextRollAt: null, banditDeadline: Date.now() + 30_000 });
  });

  it('auto-resolves the bandit after 30 s and restarts the clock', () => {
    const code = seed(rushGame());
    const c = connect(code);
    dice.push(3, 4);
    vi.advanceTimersByTime(INTERVAL);
    expect(stateOf(code).rush!.banditMover).toBe(0);
    const deadline = c.lastClock().banditDeadline;
    expect(deadline).toBe(Date.now() + 30_000);
    vi.advanceTimersByTime(29_999);
    expect(stateOf(code).rush!.banditMover).toBe(0);
    vi.advanceTimersByTime(1);
    expect(stateOf(code).rush!.banditMover).toBeNull();
    expect(c.lastClock()).toMatchObject({ nextRollAt: Date.now() + INTERVAL, banditDeadline: null });
    vi.advanceTimersByTime(INTERVAL);
    expect(stateOf(code).rush!.rolls).toBe(2);
  });

  it('pausing stops the dice and unpausing restarts the full interval', () => {
    const code = seed(rushGame());
    const c = connect(code);
    vi.advanceTimersByTime(INTERVAL - 1000);
    mgr.handle(c, { t: 'pause' });
    expect(c.lastClock()).toMatchObject({ nextRollAt: null, banditDeadline: null });
    vi.advanceTimersByTime(5 * INTERVAL);
    expect(stateOf(code).rush!.rolls).toBe(0);
    mgr.handle(c, { t: 'unpause' });
    expect(c.lastClock().nextRollAt).toBe(Date.now() + INTERVAL);
    vi.advanceTimersByTime(INTERVAL - 1);
    expect(stateOf(code).rush!.rolls).toBe(0);
    vi.advanceTimersByTime(1);
    expect(stateOf(code).rush!.rolls).toBe(1);
  });

  it('a reloaded rush room waits for a player before it schedules a roll', () => {
    const code = seed(rushGame());
    // an evicted room read from the DB (e.g. the Home screen) must not start rolling unattended
    expect(mgr.summary(code)).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(3 * INTERVAL);
    expect(stateOf(code).rush!.rolls).toBe(0);
    // the first player coming back starts a full interval
    const c = connect(code);
    expect(c.lastClock().nextRollAt).toBe(Date.now() + INTERVAL);
    vi.advanceTimersByTime(INTERVAL);
    expect(stateOf(code).rush!.rolls).toBe(1);
    // a paused room loaded from the DB stays quiet
    const code2 = seed(rushGame(), 'paused');
    expect(mgr.summary(code2)).not.toBeNull();
    vi.advanceTimersByTime(3 * INTERVAL);
    expect(stateOf(code2).rush!.rolls).toBe(0);
  });

  it('a room with no connected client has no timers; the last disconnect clears them', () => {
    const code = seed(rushGame());
    expect(mgr.summary(code)).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    const a = connect(code, 0);
    const b = connect(code, 1);
    expect(vi.getTimerCount()).toBe(1);
    mgr.disconnect(a);
    expect(vi.getTimerCount()).toBe(1); // seat 1 is still here
    mgr.disconnect(b);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(3 * INTERVAL);
    expect(stateOf(code).rush!.rolls).toBe(0);
  });

  it('pausing with a bandit pending freezes the deadline; unpausing restarts the 30 s', () => {
    const code = seed(rushGame());
    const c = connect(code);
    dice.push(3, 4);
    vi.advanceTimersByTime(INTERVAL);
    expect(stateOf(code).rush!.banditMover).toBe(0);
    mgr.handle(c, { t: 'pause' });
    expect(c.lastClock()).toMatchObject({ nextRollAt: null, banditDeadline: null });
    vi.advanceTimersByTime(60_000);
    expect(stateOf(code).rush!.banditMover).toBe(0); // no auto-move while paused
    mgr.handle(c, { t: 'unpause' });
    expect(c.lastClock().banditDeadline).toBe(Date.now() + 30_000);
  });

  it('a finished rush game stops the clock', () => {
    const won = edit(rushGame(), (s) => {
      s.phase = 'finished';
      s.winner = 0;
    });
    const code = seed(won, 'finished');
    expect(mgr.summary(code)).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    // a running clock stops when the roll itself wins the game
    const code2 = seed(edit(rushGame(), (s) => void (s.config.targetPoints = 2)));
    const c = connect(code2);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(INTERVAL);
    expect(stateOf(code2).phase).toBe('finished');
    expect(vi.getTimerCount()).toBe(0);
    expect(c.lastClock()).toMatchObject({ nextRollAt: null, banditDeadline: null });
  });
});
