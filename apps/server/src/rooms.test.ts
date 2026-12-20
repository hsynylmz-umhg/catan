import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_RUSH, PLAYER_COLORS } from '@kervan/shared';
import type { GameState, PlayerView, ServerMsg } from '@kervan/shared';
import type { Store } from './db';
import { openStore } from './db-node';
import { EVICT_MS, LOBBY_TTL_MS, RoomManager, type Client, type Engine } from './rooms';

// Minimal fake engine: 'roll' succeeds with one event, 'endTurn' finishes the game, 'boom' throws, anything else is rejected.
const fakeEngine: Engine = {
  createGame: (config, players) =>
    ({ config, players: players.map((p, seat) => ({ ...p, seat })), phase: 'setup', current: 0, turn: 0, winner: null }) as unknown as GameState,
  applyAction: (state, seat, action) => {
    if ((action as { type: string }).type === 'boom') throw new Error('boom');
    if (action.type === 'roll') {
      return { ok: true, state: { ...state, turn: state.turn + 1 }, events: [{ type: 'rolled', seat, dice: [1, 2] }] };
    }
    if (action.type === 'endTurn') {
      return { ok: true, state: { ...state, phase: 'finished', winner: seat }, events: [{ type: 'gameWon', seat, points: 10 }] };
    }
    return { ok: false, error: 'badAction' };
  },
  rushRoll: () => ({ ok: false, error: 'wrongPhase' }),
  rushAutoBandit: () => ({ ok: false, error: 'wrongPhase' }),
  rushPaused: () => false,
  getView: (state, seat) =>
    ({ ...state, you: seat, players: state.players.map((p) => ({ ...p, publicPoints: 3, totalPoints: seat === null ? 4 : null })) }) as unknown as PlayerView,
};

class FakeClient implements Client {
  sent: ServerMsg[] = [];
  closed = false;
  code?: string;
  seat?: number;
  send(msg: ServerMsg) {
    this.sent.push(msg);
  }
  close() {
    this.closed = true;
  }
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> {
    const m = [...this.sent].reverse().find((x) => x.t === t);
    if (!m) throw new Error(`no ${t} message; got ${this.sent.map((x) => x.t).join(',')}`);
    return m as Extract<ServerMsg, { t: T }>;
  }
  lastError(): string | undefined {
    const m = this.sent[this.sent.length - 1];
    return m?.t === 'error' ? m.code : undefined;
  }
}

let dir: string;
let store: Store;
let clock: number;
let mgr: RoomManager;
const newManager = (turnOrder = <T,>(m: T[]) => m) => new RoomManager(store, { turnOrder, engine: fakeEngine, now: () => clock });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kervan-test-'));
  store = openStore(dir);
  clock = 1_000_000;
  mgr = newManager();
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function create(name = 'Ayşe') {
  const c = new FakeClient();
  mgr.handle(c, { t: 'create', name });
  return { c, joined: c.last('joined') };
}
/** Ask to join, then let the room's host approve (every join now needs the host's OK). */
function join_(code: string, name: string, approve = true) {
  const c = new FakeClient();
  mgr.handle(c, { t: 'join', code, name });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const room = (mgr as any).rooms.get(String(code).trim().toUpperCase());
  const req = room && [...room.requests.values()].find((r: { client: FakeClient }) => r.client === c);
  const host = room?.clients.get(room.hostSeat);
  if (approve && req && host) mgr.handle(host, { t: 'approve', id: req.id });
  return c;
}

describe('create / join / resume', () => {
  it('creates a room with a 5-char code, host seat 0 and a secret token', () => {
    const { c, joined } = create('  Ayşe  ');
    expect(joined.code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);
    expect(joined.seat).toBe(0);
    expect(joined.token.length).toBeGreaterThanOrEqual(24);
    expect(joined.view).toBeNull();
    expect(joined.room).toMatchObject({ status: 'lobby', hostSeat: 0, maxPlayers: 4, config: { mapSize: 'standard', targetPoints: 10 } });
    expect(joined.room.members).toEqual([{ seat: 0, name: 'Ayşe', color: PLAYER_COLORS[0], connected: true }]);
    expect(c.seat).toBe(0);
  });

  it('joins with lowest free seat, first free color and unique names', () => {
    const { c: host, joined } = create('Ali');
    const b = join_(joined.code.toLowerCase(), 'Ali');
    const j = b.last('joined');
    expect(j.seat).toBe(1);
    expect(j.token).not.toBe(joined.token);
    expect(j.room.members.map((m) => m.name)).toEqual(['Ali', 'Ali 2']);
    expect(j.room.members[1].color).toBe(PLAYER_COLORS[1]);
    expect(host.last('room').room.members).toHaveLength(2);
  });

  it('rejects bad joins', () => {
    const { joined } = create();
    expect(join_('ZZZZZ', 'x').lastError()).toBe('roomNotFound');
    expect(join_(joined.code, '   ').lastError()).toBe('badRequest');
    for (let i = 1; i < 6; i++) expect(join_(joined.code, `p${i}`).last('joined').seat).toBe(i);
    expect(join_(joined.code, 'seventh').lastError()).toBe('roomFull');
  });

  it('resume checks the token and replaces the older socket', () => {
    const { c: host, joined } = create();
    const bad = new FakeClient();
    mgr.handle(bad, { t: 'resume', code: joined.code, token: 'nope' });
    expect(bad.lastError()).toBe('badToken');

    const again = new FakeClient();
    mgr.handle(again, { t: 'resume', code: joined.code, token: joined.token });
    expect(again.last('joined').seat).toBe(0);
    expect(host.closed).toBe(true);
    mgr.disconnect(host); // late close event of the replaced socket must not mark the seat disconnected
    mgr.handle(again, { t: 'chat', text: 'hi' });
    expect(again.last('chat').msg.text).toBe('hi');
    expect(again.last('room').room.members[0].connected).toBe(true);
  });

  it('marks members disconnected on socket close', () => {
    const { c: host, joined } = create();
    const b = join_(joined.code, 'Bora');
    mgr.disconnect(b);
    expect(host.last('room').room.members[1]).toMatchObject({ name: 'Bora', connected: false });
  });
});

describe('lobby', () => {
  it('config is host-only and validated; default target follows map size until touched', () => {
    const { c: host, joined } = create();
    const b = join_(joined.code, 'Bora');
    mgr.handle(b, { t: 'config', config: { mapSize: 'large' } });
    expect(b.lastError()).toBe('notHost');
    mgr.handle(host, { t: 'config', config: { targetPoints: 20 } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { mapSize: 'large', theme: 'space' } });
    expect(host.last('room').room).toMatchObject({ maxPlayers: 6, config: { mapSize: 'large', targetPoints: 11, theme: 'space' } });
    mgr.handle(host, { t: 'config', config: { targetPoints: 9 } });
    mgr.handle(host, { t: 'config', config: { mapSize: 'standard' } });
    expect(host.last('room').room.config).toEqual({ mapSize: 'standard', targetPoints: 9, theme: 'space', dice: 'digital', quickStart: false, hidden: false, variant: 'classic', rush: DEFAULT_RUSH });
  });

  it('color must be a free palette entry', () => {
    const { c: host, joined } = create();
    const b = join_(joined.code, 'Bora');
    mgr.handle(b, { t: 'color', color: PLAYER_COLORS[0] });
    expect(b.lastError()).toBe('colorTaken');
    mgr.handle(b, { t: 'color', color: '#123456' });
    expect(b.lastError()).toBe('colorTaken');
    mgr.handle(b, { t: 'color', color: PLAYER_COLORS[4] });
    expect(host.last('room').room.members[1].color).toBe(PLAYER_COLORS[4]);
  });

  it('leave frees the seat, transfers host, and deletes an empty lobby', () => {
    const { c: host, joined } = create();
    const b = join_(joined.code, 'Bora');
    const c = join_(joined.code, 'Cem');
    mgr.handle(host, { t: 'leave' });
    const room = c.last('room').room;
    expect(room.hostSeat).toBe(1);
    expect(room.members.map((m) => m.seat)).toEqual([1, 2]);
    expect(join_(joined.code, 'Deniz').last('joined').seat).toBe(0); // freed seat is reused
    mgr.handle(host, { t: 'chat', text: 'x' });
    expect(host.lastError()).toBe('notInRoom');

    const solo = create('Solo');
    mgr.handle(solo.c, { t: 'leave' });
    expect(mgr.summary(solo.joined.code)).toBeNull();
    expect(store.loadRoom(solo.joined.code)).toBeNull();
    void b;
  });
});

describe('start', () => {
  it('enforces host and player counts', () => {
    const { c: host, joined } = create();
    mgr.handle(host, { t: 'start' });
    expect(host.lastError()).toBe('needMorePlayers');
    const others = [1, 2, 3, 4].map((i) => join_(joined.code, `p${i}`));
    mgr.handle(others[0], { t: 'start' });
    expect(others[0].lastError()).toBe('notHost');
    mgr.handle(host, { t: 'start' });
    expect(host.lastError()).toBe('tooManyPlayers');
    mgr.handle(host, { t: 'config', config: { mapSize: 'large' } });
    mgr.handle(host, { t: 'start' });
    expect(host.last('room').room.status).toBe('playing');
    expect(join_(joined.code, 'late').lastError()).toBe('gameAlreadyStarted');
  });

  it('compacts seats and tells every client its new seat', () => {
    const { c: a, joined } = create('A');
    const b = join_(joined.code, 'B');
    const c = join_(joined.code, 'C');
    const d = join_(joined.code, 'D');
    const tokenD = d.last('joined').token;
    mgr.handle(c, { t: 'chat', text: 'from seat 2' });
    mgr.handle(a, { t: 'leave' }); // host leaves -> B (seat 1) becomes host
    mgr.handle(c, { t: 'leave' });
    mgr.handle(b, { t: 'start' });

    const jb = b.last('joined');
    const jd = d.last('joined');
    expect([jb.seat, jd.seat]).toEqual([0, 1]);
    expect(jd.token).toBe(tokenD);
    expect(jd.room).toMatchObject({ status: 'playing', hostSeat: 0 });
    expect(jd.room.members.map((m) => [m.seat, m.name])).toEqual([[0, 'B'], [1, 'D']]);
    expect(jd.view).toMatchObject({ you: 1, players: [{ name: 'B' }, { name: 'D' }] });
    expect(d.seat).toBe(1);

    // the remapped seat is the one that acts
    mgr.handle(d, { t: 'action', action: { type: 'roll' } });
    expect(b.last('state').events).toEqual([{ type: 'rolled', seat: 1, dice: [1, 2] }]);
    expect(b.last('state').view.you).toBe(0);
    expect(d.last('state').view.you).toBe(1);
  });
});

describe('turn order', () => {
  it('plays in the shuffled order: seats, host, chat lines and actions follow it', () => {
    mgr = newManager(<T,>(m: T[]) => [...m].reverse());
    const { c: a, joined } = create('A');
    const b = join_(joined.code, 'B');
    const c = join_(joined.code, 'C');
    mgr.handle(a, { t: 'chat', text: 'from A' });
    mgr.handle(c, { t: 'chat', text: 'from C' });
    mgr.handle(a, { t: 'start' });

    expect([a.last('joined').seat, b.last('joined').seat, c.last('joined').seat]).toEqual([2, 1, 0]);
    const room = c.last('joined').room;
    expect(room.hostSeat).toBe(2); // A is still the host
    expect(room.members.map((m) => [m.seat, m.name])).toEqual([[0, 'C'], [1, 'B'], [2, 'A']]);
    expect(store.chat(joined.code).map((m) => [m.seat, m.text])).toEqual([[2, 'from A'], [0, 'from C']]);
    mgr.handle(c, { t: 'action', action: { type: 'roll' } });
    expect(a.last('state').events).toEqual([{ type: 'rolled', seat: 0, dice: [1, 2] }]);
  });

  it('the default order is a permutation of the members', async () => {
    const { shuffleOrder } = await import('./rooms');
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const o = shuffleOrder([0, 1, 2]);
      expect([...o].sort()).toEqual([0, 1, 2]);
      seen.add(o.join(''));
    }
    expect(seen.size).toBe(6); // every order turns up
  });
});

describe('game', () => {
  function started() {
    const { c: host, joined } = create('A');
    const b = join_(joined.code, 'B');
    mgr.handle(host, { t: 'start' });
    return { host, b, code: joined.code, token: joined.token };
  }

  it('validates the transport shape and forwards engine errors', () => {
    const { host, b } = started();
    for (const bad of [null, 5, 'x', [], {}, { t: 7 }, { t: 'nope' }]) {
      mgr.handle(host, bad);
      expect(host.lastError()).toBe('badRequest');
    }
    mgr.handle(host, { t: 'action', action: 'roll' });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'action', action: { type: 'buyCard' } });
    expect(host.lastError()).toBe('badAction');
    mgr.handle(host, { t: 'action', action: { type: 'boom' } }); // engine throws -> no crash
    expect(host.lastError()).toBe('badAction');
    mgr.handle(new FakeClient(), { t: 'ping' });
    const stranger = new FakeClient();
    mgr.handle(stranger, { t: 'action', action: { type: 'roll' } });
    expect(stranger.lastError()).toBe('notInRoom');
    void b;
  });

  it('pause blocks actions; only the host may pause', () => {
    const { host, b } = started();
    mgr.handle(b, { t: 'pause' });
    expect(b.lastError()).toBe('notHost');
    mgr.handle(host, { t: 'pause' });
    expect(b.last('room').room.status).toBe('paused');
    mgr.handle(b, { t: 'action', action: { type: 'roll' } });
    expect(b.lastError()).toBe('paused');
    mgr.handle(host, { t: 'unpause' });
    mgr.handle(b, { t: 'action', action: { type: 'roll' } });
    expect(host.last('state').view.turn).toBe(1);
  });

  it('leave in game keeps the seat', () => {
    const { host, b, code, token } = started();
    mgr.handle(host, { t: 'leave' });
    expect(b.last('room').room.members[0]).toMatchObject({ name: 'A', connected: false });
    const back = new FakeClient();
    mgr.handle(back, { t: 'resume', code, token });
    expect(back.last('joined')).toMatchObject({ seat: 0, room: { status: 'playing' } });
  });

  it('finishing writes a history record', () => {
    const { host, b, code } = started();
    mgr.handle(b, { t: 'action', action: { type: 'roll' } });
    mgr.handle(b, { t: 'action', action: { type: 'endTurn' } });
    expect(host.last('room').room.status).toBe('finished');
    expect(mgr.history(20)).toEqual([
      { code, finishedAt: clock, mapSize: 'standard', turns: 1, winner: 'B', players: [{ name: 'A', points: 4 }, { name: 'B', points: 4 }] },
    ]);
    mgr.handle(b, { t: 'action', action: { type: 'roll' } });
    expect(b.lastError()).toBe('wrongPhase');
    expect(mgr.summary(code)).toMatchObject({ status: 'finished', players: ['A', 'B'], turn: 1 });
  });
});

describe('chat', () => {
  it('trims, caps at 300 chars, drops empty and rate-limits', () => {
    const { c: host, joined } = create('A');
    const b = join_(joined.code, 'B');
    mgr.handle(host, { t: 'chat', text: '   ' });
    expect(b.sent.some((m) => m.t === 'chat')).toBe(false);
    mgr.handle(host, { t: 'chat', text: `  ${'x'.repeat(400)}  ` });
    expect(b.last('chat').msg).toMatchObject({ seat: 0, name: 'A', text: 'x'.repeat(300) });
    for (let i = 0; i < 4; i++) mgr.handle(host, { t: 'chat', text: `m${i}` });
    mgr.handle(host, { t: 'chat', text: 'too fast' });
    expect(host.lastError()).toBe('rateLimited');
    expect(b.last('chat').msg.text).toBe('m3');
    clock += 3_001;
    mgr.handle(host, { t: 'chat', text: 'later' });
    expect(b.last('chat').msg.text).toBe('later');
    mgr.handle(host, { t: 'chat', text: 42 });
    expect(host.lastError()).toBe('badRequest');
  });
});

describe('persistence', () => {
  it('a fresh manager reloads the room, chat, log and state from the DB', () => {
    const { c: host, joined } = create('A');
    const b = join_(joined.code, 'B');
    mgr.handle(host, { t: 'chat', text: 'merhaba' });
    mgr.handle(host, { t: 'start' });
    mgr.handle(b, { t: 'action', action: { type: 'roll' } });
    mgr.handle(host, { t: 'pause' });
    const tokenB = b.last('joined').token;

    // "restart": new DB handle + new manager on the same folder
    store.close();
    store = openStore(dir);
    mgr = newManager();
    expect(mgr.loadedRooms).toBe(0);
    expect(mgr.summary(joined.code)).toMatchObject({ status: 'paused', players: ['A', 'B'], turn: 1 });

    const back = new FakeClient();
    mgr.handle(back, { t: 'resume', code: joined.code, token: tokenB });
    const j = back.last('joined');
    expect(j.seat).toBe(1);
    expect(j.room).toMatchObject({ status: 'paused', hostSeat: 0 });
    expect(j.room.members.map((m) => m.connected)).toEqual([false, true]);
    expect(j.chat.map((m) => m.text)).toEqual(['merhaba']);
    expect(j.log.map((e) => e.event)).toEqual([{ type: 'rolled', seat: 1, dice: [1, 2] }]);
    expect(j.view).toMatchObject({ you: 1, turn: 1 });

    // host resumes, unpauses, play continues; action/log sequences continue after the reload
    const hostBack = new FakeClient();
    mgr.handle(hostBack, { t: 'resume', code: joined.code, token: joined.token });
    mgr.handle(hostBack, { t: 'unpause' });
    mgr.handle(hostBack, { t: 'action', action: { type: 'roll' } });
    expect(back.last('state').view.turn).toBe(2);
    expect(store.actions(joined.code).map((a) => [a.seq, a.seat, a.action.type])).toEqual([[1, 1, 'roll'], [2, 0, 'roll']]);
    expect(store.log(joined.code)).toHaveLength(2);
  });

  it('sweep evicts idle rooms from memory and deletes only stale lobbies', () => {
    const lobby = create('L');
    const { c: host, joined } = create('A');
    const b = join_(joined.code, 'B');
    mgr.handle(host, { t: 'start' });
    for (const c of [lobby.c, host, b]) mgr.disconnect(c);

    clock += EVICT_MS + 1;
    mgr.sweep();
    expect(mgr.loadedRooms).toBe(0);
    expect(store.loadRoom(lobby.joined.code)).not.toBeNull(); // still resumable

    clock += LOBBY_TTL_MS;
    mgr.sweep();
    expect(store.loadRoom(lobby.joined.code)).toBeNull();
    expect(store.loadRoom(joined.code)?.status).toBe('playing');
  });
});

describe('host approval', () => {
  it('a join waits for the host; approve gives a seat, reject turns it away', () => {
    const { c: host, joined } = create('Ayşe');
    const a = join_(joined.code, 'Bora', false);
    expect(a.last('pending')).toMatchObject({ code: joined.code, name: 'Bora' });
    expect(a.sent.some((m) => m.t === 'joined')).toBe(false);
    const room1 = host.last('room').room;
    expect(room1.members).toHaveLength(1);
    expect(room1.requests).toHaveLength(1);
    const id = room1.requests![0]!.id;
    expect(room1.requests![0]!.name).toBe('Bora');

    // only the host may decide
    const b = join_(joined.code, 'Cem', false);
    mgr.handle(b, { t: 'approve', id });
    expect(b.last('error').code).toBe('notInRoom');

    mgr.handle(host, { t: 'approve', id });
    expect(a.last('joined').seat).toBe(1);
    const idB = host.last('room').room.requests!.find((r) => r.name === 'Cem')!.id;
    mgr.handle(host, { t: 'reject', id: idB });
    expect(b.last('error').code).toBe('rejected');
    expect(host.last('room').room.members.map((m: { name: string }) => m.name)).toEqual(['Ayşe', 'Bora']);
    expect(host.last('room').room.requests).toEqual([]);
    mgr.handle(host, { t: 'approve', id: idB });
    expect(host.last('error').code).toBe('requestGone');
  });

  it('a waiting device that disconnects or leaves drops its request', () => {
    const { c: host, joined } = create('Ayşe');
    const a = join_(joined.code, 'Bora', false);
    expect(host.last('room').room.requests).toHaveLength(1);
    mgr.disconnect(a);
    expect(host.last('room').room.requests).toHaveLength(0);
    const b = join_(joined.code, 'Cem', false);
    mgr.handle(b, { t: 'leave' });
    expect(host.last('room').room.requests).toHaveLength(0);
  });
});


describe('dice', () => {
  function withRecorder() {
    const calls: { seat: number; action: { type: string; dice?: number[] } }[] = [];
    const engine: Engine = {
      ...fakeEngine,
      applyAction: (state, seat, action) => {
        calls.push({ seat, action: action as { type: string; dice?: number[] } });
        return fakeEngine.applyAction(state, seat, action);
      },
    };
    mgr = new RoomManager(store, { turnOrder: (m) => m, engine, now: () => clock });
    return calls;
  }
  function room(dice?: 'digital' | 'tabletop') {
    const { c: host, joined } = create('A');
    const b = join_(joined.code, 'B');
    if (dice) mgr.handle(host, { t: 'config', config: { dice } });
    mgr.handle(host, { t: 'start' });
    return { host, b };
  }

  it('digital: the server rolls with a CSPRNG and ignores dice sent by a player', () => {
    const calls = withRecorder();
    const { host } = room();
    expect(host.last('room').room.config.dice).toBe('digital');
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      mgr.handle(host, { t: 'action', action: { type: 'roll', dice: [6, 6] } });
      const d = calls[calls.length - 1]!.action.dice!;
      expect(d).toHaveLength(2);
      for (const x of d) expect(Number.isInteger(x) && x >= 1 && x <= 6).toBe(true);
      seen.add(d.join(','));
    }
    expect(seen.size).toBeGreaterThan(20); // not stuck on the cheater's 6+6
  });

  it('tabletop: only the host enters the roll, applied for the current player', () => {
    const calls = withRecorder();
    const { host, b } = room('tabletop');
    expect(host.last('room').room.config.dice).toBe('tabletop');
    mgr.handle(b, { t: 'action', action: { type: 'roll', dice: [3, 4] } });
    expect(b.lastError()).toBe('notHost');
    mgr.handle(host, { t: 'action', action: { type: 'roll' } });
    expect(host.lastError()).toBe('badAction');
    mgr.handle(host, { t: 'action', action: { type: 'roll', dice: [3, 4] } });
    expect(calls[calls.length - 1]).toEqual({ seat: 0, action: { type: 'roll', dice: [3, 4] } });
  });

  it('rejects an unknown dice mode', () => {
    const { c: host } = create('A');
    mgr.handle(host, { t: 'config', config: { dice: 'loaded' } });
    expect(host.lastError()).toBe('badRequest');
  });
});

describe('hidden map (Gizli)', () => {
  it('defaults to false, accepts booleans in every variant, rejects other values', () => {
    const { c: host, joined } = create('A');
    expect(joined.room.config.hidden).toBe(false);
    mgr.handle(host, { t: 'config', config: { hidden: 'yes' } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { variant: 'knights', hidden: true } });
    expect(host.last('room').room.config).toMatchObject({ variant: 'knights', hidden: true });
  });

  it('onStart passes hidden to the engine', () => {
    const seen: unknown[] = [];
    mgr = new RoomManager(store, {
      engine: { ...fakeEngine, createGame: (config, players) => (seen.push(config), fakeEngine.createGame(config, players)) },
      now: () => clock,
    });
    const { c: host, joined } = create('A');
    join_(joined.code, 'B');
    mgr.handle(host, { t: 'config', config: { hidden: true } });
    mgr.handle(host, { t: 'start' });
    expect(seen[0]).toMatchObject({ hidden: true });
  });

  it('an old stored room without hidden loads as false', () => {
    const { joined } = create('A');
    const stored = store.loadRoom(joined.code)!;
    const { hidden: _h, ...old } = stored.config as typeof stored.config & { hidden?: boolean };
    store.saveRoom({ ...stored, config: old as typeof stored.config });
    mgr = newManager();
    const h2 = new FakeClient();
    mgr.handle(h2, { t: 'resume', code: joined.code, token: joined.token });
    expect(h2.last('room').room.config.hidden).toBe(false);
  });
});

describe('quick start', () => {
  it('defaults to false, accepts booleans, rejects other values', () => {
    const { c: host } = create('A');
    mgr.handle(host, { t: 'config', config: { quickStart: 'x' } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { quickStart: true } });
    expect(host.last('room').room.config.quickStart).toBe(true);
    mgr.handle(host, { t: 'config', config: { quickStart: false } });
    expect(host.last('room').room.config.quickStart).toBe(false);
  });

  it('onStart passes quickStart to the engine', () => {
    const seen: unknown[] = [];
    mgr = new RoomManager(store, { turnOrder: (m) => m,
      engine: { ...fakeEngine, createGame: (config, players) => (seen.push(config), fakeEngine.createGame(config, players)) },
      now: () => clock,
    });
    const { c: host, joined } = create('A');
    join_(joined.code, 'B');
    mgr.handle(host, { t: 'config', config: { quickStart: true } });
    mgr.handle(host, { t: 'start' });
    expect(seen[0]).toMatchObject({ quickStart: true });
  });

  it('an old stored room without quickStart loads as false', () => {
    const { c: host, joined } = create('A');
    const stored = store.loadRoom(joined.code)!;
    const { quickStart: _q, ...old } = stored.config as typeof stored.config & { quickStart?: boolean };
    store.saveRoom({ ...stored, config: old as typeof stored.config });
    mgr = newManager();
    const h2 = new FakeClient();
    mgr.handle(h2, { t: 'resume', code: joined.code, token: joined.token });
    expect(h2.last('room').room.config.quickStart).toBe(false);
    void host;
  });
});

describe('variant and rush options', () => {
  it('defaults to classic and accepts rush, forcing digital dice', () => {
    const { c: host } = create('A');
    expect(host.last('joined').room.config).toMatchObject({ variant: 'classic', rush: DEFAULT_RUSH });
    mgr.handle(host, { t: 'config', config: { variant: 'bogus' } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { dice: 'tabletop' } });
    mgr.handle(host, { t: 'config', config: { variant: 'rush' } });
    expect(host.last('room').room.config).toMatchObject({ variant: 'rush', dice: 'digital' });
  });
  it('rush rooms reject tabletop and bad rush values', () => {
    const { c: host } = create('A');
    mgr.handle(host, { t: 'config', config: { variant: 'rush' } });
    mgr.handle(host, { t: 'config', config: { dice: 'tabletop' } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { rush: { intervalSec: 7 } } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { rush: { discardOver: 8 } } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { rush: { intervalSec: 30, discardOver: 7 } } });
    expect(host.last('room').room.config.rush).toEqual({ intervalSec: 30, discardOver: 7 });
    mgr.handle(host, { t: 'config', config: { rush: { intervalSec: 5 } } });
    expect(host.last('room').room.config.rush).toEqual({ intervalSec: 5, discardOver: 7 });
  });
  it('onStart passes variant and rush to the engine; classic omits rush', () => {
    const seen: unknown[] = [];
    mgr = new RoomManager(store, { turnOrder: (m) => m,
      engine: { ...fakeEngine, createGame: (config, players) => (seen.push(config), fakeEngine.createGame(config, players)) },
      now: () => clock,
    });
    const { c: host, joined } = create('A');
    join_(joined.code, 'B');
    mgr.handle(host, { t: 'config', config: { variant: 'rush', rush: { intervalSec: 15 } } });
    mgr.handle(host, { t: 'start' });
    expect(seen[0]).toMatchObject({ variant: 'rush', rush: { intervalSec: 15, discardOver: 9 } });
  });
  it('sea defaults target to 14 and accepts 16', () => {
    const { c: host } = create('A');
    mgr.handle(host, { t: 'config', config: { variant: 'sea' } });
    expect(host.last('room').room.config).toMatchObject({ variant: 'sea', targetPoints: 14 });
    mgr.handle(host, { t: 'config', config: { targetPoints: 16 } });
    expect(host.last('room').room.config.targetPoints).toBe(16);
    mgr.handle(host, { t: 'config', config: { targetPoints: 17 } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { targetPoints: 9 } });
    expect(host.lastError()).toBe('badRequest');
    // leaving sea with a target that classic rejects falls back to the default
    mgr.handle(host, { t: 'config', config: { variant: 'classic' } });
    expect(host.last('room').room.config).toMatchObject({ variant: 'classic', targetPoints: 10 });
    mgr.handle(host, { t: 'config', config: { targetPoints: 16 } });
    expect(host.lastError()).toBe('badRequest');
    // a touched target is kept when it is valid in both
    mgr.handle(host, { t: 'config', config: { targetPoints: 12 } });
    mgr.handle(host, { t: 'config', config: { variant: 'sea' } });
    expect(host.last('room').room.config.targetPoints).toBe(12);
  });
  it('a map-size change alone keeps the per-variant target defaults', () => {
    const { c: host } = create('A');
    mgr.handle(host, { t: 'config', config: { mapSize: 'large' } });
    expect(host.last('room').room.config).toMatchObject({ mapSize: 'large', targetPoints: 11 });
    mgr.handle(host, { t: 'config', config: { mapSize: 'standard' } });
    expect(host.last('room').room.config).toMatchObject({ mapSize: 'standard', targetPoints: 10 });
    mgr.handle(host, { t: 'config', config: { mapSize: 'large' } });
    mgr.handle(host, { t: 'config', config: { variant: 'sea' } });
    expect(host.last('room').room.config).toMatchObject({ variant: 'sea', mapSize: 'large', targetPoints: 14 });
    mgr.handle(host, { t: 'config', config: { mapSize: 'standard' } });
    expect(host.last('room').room.config).toMatchObject({ mapSize: 'standard', targetPoints: 14 });
  });
  it('sea and rush cannot be combined', () => {
    const { c: host } = create('A');
    mgr.handle(host, { t: 'config', config: { variant: 'sea', rush: { intervalSec: 15 } } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { variant: 'rush' } });
    mgr.handle(host, { t: 'config', config: { variant: 'sea' } });
    expect(host.last('room').room.config).toMatchObject({ variant: 'sea', targetPoints: 14 });
    mgr.handle(host, { t: 'config', config: { rush: { intervalSec: 15 } } });
    expect(host.lastError()).toBe('badRequest');
  });
  it('onStart passes the sea variant (without rush) to the engine', () => {
    const seen: unknown[] = [];
    mgr = new RoomManager(store, { turnOrder: (m) => m,
      engine: { ...fakeEngine, createGame: (config, players) => (seen.push(config), fakeEngine.createGame(config, players)) },
      now: () => clock,
    });
    const { c: host, joined } = create('A');
    join_(joined.code, 'B');
    mgr.handle(host, { t: 'config', config: { variant: 'sea' } });
    mgr.handle(host, { t: 'start' });
    expect(seen[0]).toMatchObject({ variant: 'sea', targetPoints: 14 });
    expect(seen[0]).not.toHaveProperty('rush');
  });
  it('knights target defaults to 13', () => {
    const { c: host } = create('A');
    mgr.handle(host, { t: 'config', config: { variant: 'knights' } });
    expect(host.last('room').room.config).toMatchObject({ variant: 'knights', targetPoints: 13 });
    // a map-size change alone keeps the knights default
    mgr.handle(host, { t: 'config', config: { mapSize: 'large' } });
    expect(host.last('room').room.config).toMatchObject({ mapSize: 'large', targetPoints: 13 });
    mgr.handle(host, { t: 'config', config: { targetPoints: 16 } });
    expect(host.last('room').room.config.targetPoints).toBe(16);
    mgr.handle(host, { t: 'config', config: { targetPoints: 9 } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { targetPoints: 17 } });
    expect(host.lastError()).toBe('badRequest');
    // leaving knights with a target classic rejects falls back to the default
    mgr.handle(host, { t: 'config', config: { variant: 'classic' } });
    expect(host.last('room').room.config).toMatchObject({ variant: 'classic', targetPoints: 11 });
  });
  it('knights cannot be combined with rush or sea', () => {
    const { c: host } = create('A');
    mgr.handle(host, { t: 'config', config: { variant: 'knights', rush: { intervalSec: 15 } } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { quickStart: true } });
    mgr.handle(host, { t: 'config', config: { variant: 'knights' } });
    // knights uses its own setup: quick start is switched off and cannot be switched on
    expect(host.last('room').room.config).toMatchObject({ variant: 'knights', quickStart: false });
    mgr.handle(host, { t: 'config', config: { quickStart: true } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { rush: { intervalSec: 15 } } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { variant: 'knights', quickStart: true } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { variant: 'sea' } });
    expect(host.last('room').room.config.variant).toBe('sea');
  });
  it('knights rooms use digital dice only', () => {
    const { c: host } = create('A');
    mgr.handle(host, { t: 'config', config: { dice: 'tabletop' } });
    expect(host.last('room').room.config.dice).toBe('tabletop');
    mgr.handle(host, { t: 'config', config: { variant: 'knights' } });
    expect(host.last('room').room.config).toMatchObject({ variant: 'knights', dice: 'digital' });
    mgr.handle(host, { t: 'config', config: { dice: 'tabletop' } });
    expect(host.lastError()).toBe('badRequest');
    mgr.handle(host, { t: 'config', config: { variant: 'knights', dice: 'tabletop' } });
    expect(host.lastError()).toBe('badRequest');
    expect(host.last('room').room.config.dice).toBe('digital');
  });
  it('onStart passes the knights variant without rush or quick start', () => {
    const seen: unknown[] = [];
    mgr = new RoomManager(store, { turnOrder: (m) => m,
      engine: { ...fakeEngine, createGame: (config, players) => (seen.push(config), fakeEngine.createGame(config, players)) },
      now: () => clock,
    });
    const { c: host, joined } = create('A');
    join_(joined.code, 'B');
    mgr.handle(host, { t: 'config', config: { variant: 'knights' } });
    mgr.handle(host, { t: 'start' });
    expect(seen[0]).toMatchObject({ variant: 'knights', targetPoints: 13, quickStart: false });
    expect(seen[0]).not.toHaveProperty('rush');
  });
  it('an old stored room without variant loads as classic with default rush', () => {
    const { joined } = create('A');
    const stored = store.loadRoom(joined.code)!;
    const { variant: _v, rush: _r, ...old } = stored.config as typeof stored.config & { variant?: string; rush?: unknown };
    store.saveRoom({ ...stored, config: old as typeof stored.config });
    mgr = newManager();
    const h2 = new FakeClient();
    mgr.handle(h2, { t: 'resume', code: joined.code, token: joined.token });
    expect(h2.last('room').room.config).toMatchObject({ variant: 'classic', rush: DEFAULT_RUSH });
  });
});

describe('knights', () => {
  type Recorded = { seat: number; action: { type: string; dice?: number[]; event?: string } };
  /** A knights room on a fake engine whose `roll` records the action and reports a hidden draw. */
  function knightsRoom() {
    const calls: Recorded[] = [];
    const engine: Engine = {
      ...fakeEngine,
      createGame: (config, players) =>
        ({ ...(fakeEngine.createGame(config, players) as object), knights: { turnFx: { fixedDice: null } } }) as unknown as GameState,
      applyAction: (state, seat, action) => {
        calls.push({ seat, action: action as Recorded['action'] });
        if (action.type !== 'roll') return fakeEngine.applyAction(state, seat, action);
        return {
          ok: true,
          state: { ...state, turn: state.turn + 1 },
          events: [
            { type: 'rolled', seat, dice: [1, 2] },
            { type: 'progressDrawn', seat: 1, track: 'science', card: 'smith' },
            { type: 'progressDrawn', seat: 0, track: 'politics', card: 'constitution' },
            { type: 'progressTaken', seat: 0, from: 1, card: 'spy' },
          ],
        };
      },
    };
    mgr = new RoomManager(store, { turnOrder: (m) => m, engine, now: () => clock });
    const { c: host, joined } = create('A');
    const b = join_(joined.code, 'B');
    const c = join_(joined.code, 'C');
    mgr.handle(host, { t: 'config', config: { variant: 'knights' } });
    mgr.handle(host, { t: 'start' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const room = (mgr as any).rooms.get(joined.code) as { state: GameState };
    return { calls, host, b, c, room, joined };
  }

  it('the server rolls the event die and honours alchemy', () => {
    const { calls, host, room } = knightsRoom();
    const faces = new Set<string>();
    let sixes = 0; // rolls whose dice equal the client's [6, 6]
    let science = 0; // rolls whose event face equals the client's 'science'
    for (let i = 0; i < 200; i++) {
      // the client always sends double six and a science gate: the server must ignore both
      mgr.handle(host, { t: 'action', action: { type: 'roll', dice: [6, 6], event: 'science' } });
      const a = calls[calls.length - 1]!.action;
      expect(a.dice).toHaveLength(2);
      for (const x of a.dice!) expect(Number.isInteger(x) && x >= 1 && x <= 6).toBe(true);
      expect(['barbarian', 'trade', 'politics', 'science']).toContain(a.event);
      if (a.dice![0] === 6 && a.dice![1] === 6) sixes++;
      if (a.event === 'science') science++;
      faces.add(a.event!);
    }
    expect(sixes).toBeLessThan(200); // the production dice are the server's, not the client's
    expect(science).toBeLessThan(200); // so is the event face
    expect(faces.size).toBe(4); // not stuck on the cheater's face
    // after Alchemy the production dice are the card's: only the event die is rolled
    room.state = { ...room.state, knights: { turnFx: { fixedDice: [2, 3] } } } as unknown as GameState;
    mgr.handle(host, { t: 'action', action: { type: 'roll', dice: [6, 6], event: 'science' } });
    const a = calls[calls.length - 1]!.action;
    expect(a.dice).toBeUndefined();
    expect(['barbarian', 'trade', 'politics', 'science']).toContain(a.event);
  });

  it('progress card names reach only the seats allowed to see them, live and in the log', () => {
    const { host, b, c, joined } = knightsRoom();
    mgr.handle(host, { t: 'action', action: { type: 'roll' } });
    const drawn = (cl: FakeClient) => cl.last('state').events.filter((e) => e.type === 'progressDrawn' || e.type === 'progressTaken');
    expect(drawn(b)).toEqual([
      { type: 'progressDrawn', seat: 1, track: 'science', card: 'smith' },
      { type: 'progressDrawn', seat: 0, track: 'politics', card: 'constitution' },
      { type: 'progressTaken', seat: 0, from: 1, card: 'spy' },
    ]);
    expect(drawn(host)).toEqual([
      { type: 'progressDrawn', seat: 1, track: 'science', card: null },
      { type: 'progressDrawn', seat: 0, track: 'politics', card: 'constitution' },
      { type: 'progressTaken', seat: 0, from: 1, card: 'spy' },
    ]);
    expect(drawn(c)).toEqual([
      { type: 'progressDrawn', seat: 1, track: 'science', card: null },
      { type: 'progressDrawn', seat: 0, track: 'politics', card: 'constitution' },
      { type: 'progressTaken', seat: 0, from: 1, card: null },
    ]);
    // the stored log keeps everything; a seat that comes back gets its own reading of it
    expect(store.log(joined.code).map((e) => e.event)).toContainEqual({ type: 'progressDrawn', seat: 1, track: 'science', card: 'smith' });
    const tokenC = c.last('joined').token;
    mgr.disconnect(c);
    const back = new FakeClient();
    mgr.handle(back, { t: 'resume', code: joined.code, token: tokenC });
    const log = back.last('joined').log.map((e) => e.event);
    expect(log).toContainEqual({ type: 'progressDrawn', seat: 1, track: 'science', card: null });
    expect(log).toContainEqual({ type: 'progressTaken', seat: 0, from: 1, card: null });
    expect(JSON.stringify(back.sent)).not.toMatch(/smith|"spy"/);
  });
});
