import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAYER_COLORS, applyAction, createGame, decide, getView, rushAutoBandit, rushPaused, rushRoll, safeMove } from '@kervan/shared';
import type { ClientMsg, GameState, LobbyConfig, PlayerView, ServerMsg } from '@kervan/shared';
import { bag, blankMain, edit } from '../../../packages/shared/src/engine/testkit';
import type { Store } from './db';
import { openStore } from './db-node';
import { type Client, type ManagerOptions, OFFER_MS, RoomManager } from './rooms';

class FakeClient implements Client {
  sent: ServerMsg[] = [];
  code?: string;
  seat?: number;
  view: PlayerView | null = null;
  send(msg: ServerMsg) {
    this.sent.push(msg);
    if (msg.t === 'state' || msg.t === 'joined') this.view = msg.view;
  }
  close() {}
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> {
    return this.sent.filter((m) => m.t === t).at(-1) as Extract<ServerMsg, { t: T }>;
  }
}

const T0 = 1_700_000_000_000;
let dir: string;
let store: Store;
let mgr: RoomManager;
let logs: string[];
const manager = (opts: ManagerOptions = {}) => new RoomManager(store, { now: () => Date.now(), log: (l) => logs.push(l), turnOrder: (m) => m, ...opts });
const say = (c: Client, msg: ClientMsg) => mgr.handle(c, msg);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  logs = [];
  dir = mkdtempSync(join(tmpdir(), 'kervan-bots-'));
  store = openStore(dir);
  mgr = manager();
});
afterEach(() => {
  mgr.dispose();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function host(bots = 0, config: Partial<LobbyConfig> = {}) {
  const c = new FakeClient();
  say(c, { t: 'create', name: 'Ayşe' });
  if (Object.keys(config).length) say(c, { t: 'config', config });
  for (let i = 0; i < bots; i++) say(c, { t: 'addBot' });
  return { c, code: c.last('joined').code, token: c.last('joined').token };
}
function guest(h: FakeClient, code: string, name = 'Can') {
  const c = new FakeClient();
  say(c, { t: 'join', code, name });
  say(h, { t: 'approve', id: h.last('room').room.requests![0]!.id });
  return c;
}
const members = (c: FakeClient) => c.last('room').room.members;
const stateOf = (code: string) => store.loadRoom(code)!.state!;
const actionsOf = (code: string) => store.actions(code).length;
/** Lets time pass; the human in `c` plays the first legal thing whenever it is asked. */
function playOn(c: FakeClient, code: string, ms: number, until: (s: GameState) => boolean = () => false) {
  for (let t = 0; t < ms; t += 500) {
    const a = c.view && c.code ? safeMove(c.view) : null;
    if (a) say(c, { t: 'action', action: a });
    vi.advanceTimersByTime(500);
    if (until(stateOf(code))) return;
  }
}

/** A bot is about to move. */
const botTurn = (s: GameState) => s.phase === 'main' && s.current !== 0 && s.step !== 'discard' && !s.trade;

/** A saved game: seat 0 is a human (`tok0`), the others are bots. */
function saved(state: GameState, humans = 1): string {
  const code = 'BTSAV';
  store.saveRoom({
    code,
    status: 'playing',
    hostSeat: 0,
    config: { mapSize: 'standard', targetPoints: 10, theme: 'anatolia', dice: 'digital', quickStart: false, hidden: false, variant: 'classic', rush: { intervalSec: 10, discardOver: 9 } },
    targetTouched: false,
    members: state.players.map((p) => ({ seat: p.seat, name: p.name, color: PLAYER_COLORS[p.seat]!, token: p.seat < humans ? `tok${p.seat}` : '', ...(p.seat < humans ? {} : { bot: 'v0' }) })),
    state,
    createdAt: T0,
    updatedAt: T0,
  });
  return code;
}
function resume(code: string, token = 'tok0') {
  const c = new FakeClient();
  say(c, { t: 'resume', code, token });
  return c;
}

describe('bots in the lobby', () => {
  it('the host adds and removes them; they are marked and named apart', () => {
    const { c, code } = host(3);
    expect(members(c)).toHaveLength(4);
    expect(members(c)[0]).not.toHaveProperty('bot');
    expect(members(c).slice(1).every((m) => m.bot === 'v0' && m.connected)).toBe(true);
    expect(new Set(members(c).map((m) => m.name)).size).toBe(4);
    expect(new Set(members(c).map((m) => m.color)).size).toBe(4);
    say(c, { t: 'addBot' });
    expect(c.last('error').code).toBe('roomFull');
    say(c, { t: 'removeBot', seat: 2 });
    expect(members(c).map((m) => m.seat)).toEqual([0, 1, 3]);
    say(c, { t: 'removeBot', seat: 0 });
    expect(c.last('error').code).toBe('badRequest');
    expect(store.loadRoom(code)!.members).toHaveLength(3);
  });

  it('only the host, only before the game', () => {
    const { c, code } = host(1);
    const g = guest(c, code);
    say(g, { t: 'addBot' });
    expect(g.last('error').code).toBe('notHost');
    say(g, { t: 'removeBot', seat: 1 });
    expect(g.last('error').code).toBe('notHost');
    say(c, { t: 'start' });
    say(c, { t: 'addBot' });
    expect(c.last('error').code).toBe('gameAlreadyStarted');
    say(c, { t: 'removeBot', seat: 1 });
    expect(members(c)).toHaveLength(3);
  });

  it.each([{ variant: 'rush' }, { variant: 'sea' }, { variant: 'knights' }, { dice: 'tabletop' }, { targetPoints: 13 }] as Partial<LobbyConfig>[])('not with %o, and that cannot be chosen while a bot sits', (config) => {
    const other = host(0, config);
    say(other.c, { t: 'addBot' });
    expect(other.c.last('error').code).toBe('botsClassicOnly');
    const { c } = host(1);
    say(c, { t: 'config', config });
    expect(c.last('error').code).toBe('botsFirst');
    say(c, { t: 'config', config: { hidden: true, quickStart: true, mapSize: 'large' } });
    expect(c.last('room').room.config).toMatchObject({ hidden: true, quickStart: true, mapSize: 'large', variant: 'classic', dice: 'digital' });
  });

  it('a map too small for everybody blocks the start', () => {
    const { c } = host(5, { mapSize: 'large' });
    expect(members(c)).toHaveLength(6);
    say(c, { t: 'config', config: { mapSize: 'standard' } });
    say(c, { t: 'start' });
    expect(c.last('error').code).toBe('tooManyPlayers');
  });

  it('nobody can take over the seat of a bot', () => {
    const { c, code } = host(1);
    expect(store.loadRoom(code)!.members[1]!.token).toBe('');
    const thief = resume(code, '');
    expect(thief.last('error').code).toBe('badToken');
    expect(members(c)).toHaveLength(2);
  });

  it('a human becomes the next host; a lobby of bots alone is deleted', () => {
    const { c, code } = host(2);
    const g = guest(c, code);
    say(c, { t: 'leave' });
    expect(g.last('room').room.hostSeat).toBe(3);
    say(g, { t: 'leave' });
    expect(store.loadRoom(code)).toBeNull();
  });
});

describe('bots in a game', () => {
  it('one human and three bots play to the end, nothing refused', () => {
    const { c, code } = host(3, { targetPoints: 8 });
    say(c, { t: 'start' });
    playOn(c, code, 3 * 3600_000, (s) => s.phase === 'finished');
    expect(stateOf(code).phase).toBe('finished');
    expect(logs.filter((l) => l.includes('bot'))).toEqual([]);
    expect(store.history(1)).toHaveLength(1);
  });

  it('answer an offer, once each, without a hurry', () => {
    const s = edit(blankMain(3), (x) => {
      for (const p of x.players) p.resources = bag({ timber: 2, ore: 2 });
    });
    const c = resume(saved(s));
    say(c, { t: 'action', action: { type: 'offerTrade', give: bag({ timber: 1 }), want: bag({ ore: 1 }) } });
    vi.advanceTimersByTime(1400);
    expect(c.view!.trade!.responses).toEqual({});
    vi.advanceTimersByTime(2200);
    expect(Object.keys(c.view!.trade!.responses)).toEqual(['1', '2']);
    const n = actionsOf('BTSAV');
    vi.advanceTimersByTime(60_000);
    expect(actionsOf('BTSAV')).toBe(n);
  });

  it('close an own offer that somebody leaves unanswered', () => {
    const s = edit(blankMain(3), (x) => {
      x.current = 2;
      x.players[2]!.resources = bag({ timber: 1 });
      x.trade = { from: 2, give: bag({ timber: 1 }), want: bag({ ore: 1 }), responses: { 1: 'decline' } };
    });
    const c = resume(saved(s, 2));
    vi.advanceTimersByTime(OFFER_MS - 100);
    expect(c.view!.trade).not.toBeNull();
    vi.advanceTimersByTime(200);
    expect(c.view!.trade).toBeNull();
  });

  it('stop while paused and while no human is connected, then go on', () => {
    const { c, code, token } = host(3);
    say(c, { t: 'start' });
    playOn(c, code, 120_000);
    expect(actionsOf(code)).toBeGreaterThan(20);
    playOn(c, code, 60_000, botTurn);

    say(c, { t: 'pause' });
    expect(vi.getTimerCount()).toBe(0);
    let n = actionsOf(code);
    vi.advanceTimersByTime(60_000);
    expect(actionsOf(code)).toBe(n);
    say(c, { t: 'unpause' });
    vi.advanceTimersByTime(2100);
    expect(actionsOf(code)).toBeGreaterThan(n);

    playOn(c, code, 60_000, botTurn);
    mgr.disconnect(c);
    expect(vi.getTimerCount()).toBe(0);
    n = actionsOf(code);
    vi.advanceTimersByTime(3600_000);
    expect(actionsOf(code)).toBe(n);
    resume(code, token);
    vi.advanceTimersByTime(2100);
    expect(actionsOf(code)).toBeGreaterThan(n);
  });

  it('go on after a restart, also in the middle of a discard', () => {
    const { c, code, token } = host(3);
    say(c, { t: 'start' });
    playOn(c, code, 300_000);
    mgr.dispose();
    const mid = store.loadRoom(code)!;
    const crowded = edit(mid.state!, (x) => {
      x.players[1]!.resources = bag({ timber: 9 });
      x.current = 2;
      x.step = 'discard';
      x.trade = null;
      x.discards = { 1: 4 };
    });
    store.saveRoom({ ...mid, state: crowded });
    mgr = manager(); // the old manager's memory of the game is gone
    const again = resume(code, token);
    vi.advanceTimersByTime(2100);
    expect(stateOf(code).players[1]!.resources.timber).toBe(5);
    playOn(again, code, 3 * 3600_000, (s) => s.phase === 'finished');
    expect(stateOf(code).phase).toBe('finished');
    expect(logs.filter((l) => l.includes('bot'))).toEqual([]);
  });

  it('a failing or cheating brain is logged and a safe move is played instead', () => {
    let calls = 0;
    mgr = manager({
      decide: () => {
        if (++calls % 2) throw new Error('no idea');
        return { action: { type: 'buildRoad', edge: 9999 }, why: { goal: 'road', score: 0, parts: {}, top: [] } };
      },
    });
    const { c, code } = host(2);
    say(c, { t: 'start' });
    playOn(c, code, 300_000);
    expect(stateOf(code).turn).toBeGreaterThan(5);
    expect(logs.some((l) => l.includes('no idea'))).toBe(true);
    expect(logs.some((l) => l.includes('refused'))).toBe(true);
  });

  it('a brain that never ends its turn is stopped', () => {
    const rich = edit(blankMain(2), (x) => {
      x.current = 1;
      x.players[1]!.resources = bag({ timber: 8, ore: 8 });
    });
    let flip = false;
    mgr = manager({
      decide: (view) => {
        if (view.trade) return { action: { type: 'cancelTrade' }, why: {} as never };
        flip = !flip;
        return { action: { type: 'offerTrade', give: bag(flip ? { timber: 1 } : { ore: 1 }), want: bag({ grain: 1 }) }, why: {} as never };
      },
    });
    const code = saved(rich);
    const c = resume(code);
    for (let t = 0; t < 600_000 && stateOf(code).current === 1; t += 1000) {
      if (c.view!.trade && !c.view!.trade.responses[0]) say(c, { t: 'action', action: { type: 'respondTrade', accept: false } });
      vi.advanceTimersByTime(1000);
    }
    expect(stateOf(code).current).toBe(0);
  });

  it('a pause or resume that cannot be saved changes nothing: the bots go on, and it can be tried again', () => {
    const { c, code } = host(1);
    say(c, { t: 'start' });
    playOn(c, code, 60_000, (s) => s.current === 1);
    say(c, { t: 'pause' });
    vi.spyOn(store, 'saveRoom').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    say(c, { t: 'unpause' });
    expect(c.last('error').code).toBe('internal');
    say(c, { t: 'unpause' });
    expect(c.last('room').room.status).toBe('playing');
    const n = actionsOf(code);
    vi.advanceTimersByTime(12_100);
    expect(actionsOf(code)).toBeGreaterThan(n);
  });

  it('a failed write changes nothing and is tried again', () => {
    const { c, code } = host(1);
    say(c, { t: 'start' });
    playOn(c, code, 60_000, (s) => s.current === 1);
    const n = actionsOf(code);
    const add = vi.spyOn(store, 'addAction').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    vi.advanceTimersByTime(2100);
    expect(add).toHaveBeenCalledTimes(1);
    expect(actionsOf(code)).toBe(n);
    expect(logs.some((l) => l.includes('disk full'))).toBe(true);
    vi.advanceTimersByTime(12_100);
    expect(actionsOf(code)).toBeGreaterThan(n);
    expect(store.actions(code).map((a) => a.seq)).toEqual(store.actions(code).map((_, i) => i + 1));
  });

  it('decides from the redacted view and events only', () => {
    const seen: string[] = [];
    const strict = manager({
      decide: (view, memory, w, seed, opts) => {
        seen.push(view.step);
        expect(view.config.seed).toBe(0);
        expect(view).not.toHaveProperty('deck');
        expect(view).not.toHaveProperty('rng');
        for (const p of view.players) if (p.seat !== view.you) expect([p.resources, p.cards, p.newCards, p.totalPoints]).toEqual([null, null, null, null]);
        return decide(view, memory, w, seed, opts);
      },
      engine: { createGame, applyAction, getView, rushRoll, rushAutoBandit, rushPaused },
    });
    mgr = strict;
    const { c, code } = host(3);
    say(c, { t: 'start' });
    playOn(c, code, 200_000);
    expect(seen.length).toBeGreaterThan(20);
  });
});
