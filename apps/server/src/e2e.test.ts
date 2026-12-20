// Integration: real HTTP + WebSocket server on an ephemeral port, real engine.
// Skips itself while the shared engine is still a stub.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { RESOURCES, bagTotal, createGame, validBanditHexes, validOutpostVertices, validRoadEdges } from '@kervan/shared';
import type { ClientMsg, GameState, PlayerView, ResourceBag, ServerMsg } from '@kervan/shared';
import { startServer, type RunningServer } from './app';

// Dice come from crypto.randomInt; queue values for a test, otherwise the real thing.
const dice: number[] = [];
vi.mock('node:crypto', async (orig) => {
  const actual = await orig<typeof import('node:crypto')>();
  return { ...actual, randomInt: ((...a: unknown[]) => (dice.length ? dice.shift()! : (actual.randomInt as (...x: unknown[]) => number)(...a))) as typeof actual.randomInt };
});

// Hand-driven RUSH timers: nothing fires until a test says so.
const pending = new Map<number, { fn: () => void; ms: number }>();
let nextHandle = 1;
const fakeTimers = {
  set: (fn: () => void, ms: number) => {
    pending.set(nextHandle, { fn, ms });
    return nextHandle++;
  },
  clear: (h: unknown) => void pending.delete(h as number),
};
/** Fire the pending timer that was set for `ms` (10 s dice, 30 s bandit deadline). */
function fire(ms: number): void {
  const [h, t] = [...pending].find(([, v]) => v.ms === ms) ?? [];
  if (h === undefined || !t) throw new Error(`no timer pending for ${ms} ms; have ${[...pending.values()].map((v) => v.ms)}`);
  pending.delete(h);
  t.fn();
}

function engineReady(): boolean {
  try {
    createGame({ mapSize: 'standard', targetPoints: 10, seed: 1 }, [
      { name: 'a', color: '#c0392b' },
      { name: 'b', color: '#2471a3' },
    ]);
    return true;
  } catch (e) {
    if (String((e as Error)?.message).includes('not implemented')) return false;
    throw e;
  }
}

/** Tiny test client: queues incoming messages and lets a test await the next one of a type. */
class Conn {
  private queue: ServerMsg[] = [];
  private waiters: (() => void)[] = [];
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => {
      this.queue.push(JSON.parse(data.toString()));
      this.waiters.splice(0).forEach((w) => w());
    });
  }
  static open(port: number): Promise<Conn> {
    return new Promise((ok, fail) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const conn = new Conn(ws);
      ws.once('open', () => ok(conn));
      ws.once('error', fail);
    });
  }
  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }
  raw(text: string): void {
    this.ws.send(text);
  }
  async next<T extends ServerMsg['t']>(t: T, timeoutMs = 3000): Promise<Extract<ServerMsg, { t: T }>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const i = this.queue.findIndex((m) => m.t === t);
      if (i >= 0) return this.queue.splice(i, 1)[0] as Extract<ServerMsg, { t: T }>;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timeout waiting for "${t}"; queued: ${JSON.stringify(this.queue).slice(0, 400)}`);
      await new Promise<void>((ok) => {
        const timer = setTimeout(ok, left);
        this.waiters.push(() => {
          clearTimeout(timer);
          ok();
        });
      });
    }
  }
  close(): void {
    this.ws.close();
  }
}

let dir: string;
let server: RunningServer;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kervan-e2e-'));
  server = await startServer({ port: 0, dataDir: dir, quiet: true, clientDist: join(dir, 'no-client'), clock: { timers: fakeTimers, turnOrder: (m) => m } });
});
afterAll(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('http + ws transport', () => {
  it('serves health, history and 404s', async () => {
    const base = `http://127.0.0.1:${server.port}`;
    expect(await (await fetch(`${base}/api/health`)).json()).toEqual({ ok: true });
    expect(await (await fetch(`${base}/api/history?limit=5`)).json()).toEqual([]);
    expect((await fetch(`${base}/api/rooms/ZZZZZ`)).status).toBe(404);
    expect((await fetch(`${base}/api//?a=1`)).status).toBe(404);
  });

  it('survives garbage, answers ping, exposes the room over REST', async () => {
    const a = await Conn.open(server.port);
    a.raw('{not json');
    expect((await a.next('error')).code).toBe('badRequest');
    a.raw('[1,2,3]');
    expect((await a.next('error')).code).toBe('badRequest');
    a.send({ t: 'ping' });
    await a.next('pong');
    a.send({ t: 'create', name: 'Ada' });
    const joined = await a.next('joined');
    const summary = await (await fetch(`http://127.0.0.1:${server.port}/api/rooms/${joined.code}`)).json();
    expect(summary).toMatchObject({ code: joined.code, status: 'lobby', players: ['Ada'], turn: 0 });

    // a second socket resuming the seat replaces the first one
    const b = await Conn.open(server.port);
    const closed = new Promise<number>((ok) => a.ws.once('close', (code) => ok(code)));
    b.send({ t: 'resume', code: joined.code, token: joined.token });
    expect((await b.next('joined')).seat).toBe(0);
    expect(await closed).toBe(4000);
    b.close();
  });
});

describe('latency', () => {
  it('compresses websocket frames (state messages are ~10 KB of JSON)', async () => {
    const a = await Conn.open(server.port);
    expect(a.ws.extensions).toContain('permessage-deflate');
    a.close();
  });

  it('lets browsers keep hashed assets and always revalidate index.html', async () => {
    const dist = join(dir, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<!doctype html>');
    writeFileSync(join(dist, 'assets', 'app-1a2b.js'), 'x');
    const web = await startServer({ port: 0, dataDir: join(dir, 'web'), quiet: true, clientDist: dist });
    try {
      const base = `http://127.0.0.1:${web.port}`;
      expect((await fetch(`${base}/assets/app-1a2b.js`)).headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect((await fetch(`${base}/`)).headers.get('cache-control')).toBe('no-cache');
      expect((await fetch(`${base}/room/ABCDE`)).headers.get('cache-control')).toBe('no-cache');
    } finally {
      await web.close();
    }
  });
});

describe.skipIf(!engineReady())('real engine over websockets', () => {
  it('plays the first setup placements and resumes with the same state', async () => {
    const a = await Conn.open(server.port);
    const b = await Conn.open(server.port);
    a.send({ t: 'create', name: 'Ada' });
    const ja = await a.next('joined');
    b.send({ t: 'join', code: ja.code, name: 'Bora' });
    await b.next('pending');
    let req = null as null | { id: string };
    while (!req) req = (await a.next('room')).room.requests?.[0] ?? null;
    a.send({ t: 'approve', id: req.id });
    const jb = await b.next('joined');
    expect(jb.seat).toBe(1);

    a.send({ t: 'start' });
    const conns = [a, b];
    const views: PlayerView[] = [(await a.next('joined')).view!, (await b.next('joined')).view!];
    expect(views[0]).toMatchObject({ phase: 'setup', you: 0 });
    expect(views[1].you).toBe(1);
    expect(views[1].players[0].resources).toBeNull(); // redacted view

    // out-of-turn action is rejected by the engine and forwarded verbatim
    const other = 1 - views[0].current;
    conns[other].send({ t: 'action', action: { type: 'buildOutpost', vertex: validOutpostVertices(views[other], views[0].current)[0] } });
    expect((await conns[other].next('error')).code).toBe('notYourTurn');

    // first two placements (outpost + road) of the snake draft
    let events = 0;
    for (let i = 0; i < 2; i++) {
      const seat = views[0].current;
      const me = conns[seat];
      me.send({ t: 'action', action: { type: 'buildOutpost', vertex: validOutpostVertices(views[seat], seat)[0] } });
      for (const s of [0, 1]) {
        const st = await conns[s].next('state');
        views[s] = st.view;
        if (s === 0) events += st.events.length;
      }
      me.send({ t: 'action', action: { type: 'buildRoad', edge: validRoadEdges(views[seat], seat)[0] } });
      for (const s of [0, 1]) {
        const st = await conns[s].next('state');
        views[s] = st.view;
        if (s === 0) events += st.events.length;
      }
    }
    expect(Object.keys(views[0].buildings)).toHaveLength(2);
    expect(Object.keys(views[0].roads)).toHaveLength(2);
    expect(events).toBeGreaterThanOrEqual(4);

    // reconnect: same view and the log history
    b.close();
    const b2 = await Conn.open(server.port);
    b2.send({ t: 'resume', code: ja.code, token: jb.token });
    const again = await b2.next('joined');
    expect(again.seat).toBe(1);
    expect(again.view).toEqual(views[1]);
    expect(again.log).toHaveLength(events);
    a.close();
    b2.close();
  });
});

describe.skipIf(!engineReady())('rush room over websockets', () => {
  it('rolls on the server clock, locks everyone but the debtors after a 7 and auto-moves the bandit', async () => {
    const a = await Conn.open(server.port);
    const b = await Conn.open(server.port);
    a.send({ t: 'create', name: 'Ada' });
    const ja = await a.next('joined');
    a.send({ t: 'config', config: { variant: 'rush', rush: { intervalSec: 10, discardOver: 7 } } });
    b.send({ t: 'join', code: ja.code, name: 'Bora' });
    await b.next('pending');
    let req = null as null | { id: string };
    while (!req) req = (await a.next('room')).room.requests?.[0] ?? null;
    a.send({ t: 'approve', id: req.id });
    await b.next('joined');
    a.send({ t: 'start' });
    const conns = [a, b];
    const views: PlayerView[] = [(await a.next('joined')).view!, (await b.next('joined')).view!];
    expect(views[0].config.variant).toBe('rush');

    // setup is still turn-based
    while (views[0].phase === 'setup') {
      const seat = views[0].current;
      const act = views[0].setup!.expecting === 'road'
        ? ({ type: 'buildRoad', edge: validRoadEdges(views[seat], seat)[0] } as const)
        : ({ type: 'buildOutpost', vertex: validOutpostVertices(views[seat], seat)[0] } as const);
      conns[seat].send({ t: 'action', action: act });
      for (const s of [0, 1]) views[s] = (await conns[s].next('state')).view;
    }
    expect(views[0].phase).toBe('main');
    expect(views[0].rush).toBeTruthy();
    const clock = await a.next('clock');
    expect(clock.nextRollAt).not.toBeNull();
    expect(clock.banditDeadline).toBeNull();

    // three dice ticks, none of them a 7
    const rolls: number[][] = [[1, 2], [2, 2], [3, 3]];
    for (const [i, d] of rolls.entries()) {
      dice.push(...d);
      fire(10_000);
      for (const s of [0, 1]) {
        const st = await conns[s].next('state');
        views[s] = st.view;
        expect(st.events.find((e) => e.type === 'rolled')).toMatchObject({ seat: -1 });
      }
      expect(views[0].rush!.rolls).toBe(i + 1);
    }

    // give seat 0 a fat hand (through the manager: the e2e has no other way to stock cards)
    const room = (server.manager as unknown as { rooms: Map<string, { state: GameState }> }).rooms.get(ja.code)!;
    const fat: ResourceBag = { timber: 3, stone: 3, grain: 3, fiber: 3, ore: 0 };
    room.state = { ...room.state, players: room.state.players.map((p) => (p.seat === 0 ? { ...p, resources: fat } : p)) };

    // a 7: seat 0 owes cards (12 over a limit of 7 -> half), the rest of the table is locked out
    dice.push(3, 4);
    fire(10_000);
    for (const s of [0, 1]) views[s] = (await conns[s].next('state')).view;
    expect(views[0].step).toBe('discard');
    const owed = views[0].discards![0];
    expect(owed).toBe(6);
    expect(views[1].discards?.[1] ?? 0).toBe(0);
    b.send({ t: 'action', action: { type: 'buildRoad', edge: validRoadEdges(views[1], 1)[0] } });
    expect((await b.next('error')).code).toBe('locked');
    a.send({ t: 'action', action: { type: 'buyCard' } }); // a debtor may only discard
    expect((await a.next('error')).code).toBe('locked');

    // seat 0 pays; the lock lifts and the bandit mover is named
    const pay = { timber: 0, stone: 0, grain: 0, fiber: 0, ore: 0 } as ResourceBag;
    for (let n = 0; n < owed; n++) pay[RESOURCES[n % 4]]++;
    a.send({ t: 'action', action: { type: 'discard', resources: pay } });
    for (const s of [0, 1]) views[s] = (await conns[s].next('state')).view;
    expect(views[0].step).toBe('running');
    expect(bagTotal(views[0].players[0].resources!)).toBe(12 - owed);
    const mover = views[0].rush!.banditMover;
    expect(mover).not.toBeNull();
    expect(views[0].rush!.banditStep).toBe('moveBandit');
    let c2 = await a.next('clock'); // earlier ticks queued clock updates too: read up to the bandit deadline
    while (c2.banditDeadline === null) c2 = await a.next('clock');
    expect(c2.banditDeadline).toBeGreaterThan(c2.now);
    expect(validBanditHexes(views[mover!], mover!).length).toBeGreaterThan(0);

    // nobody moves it: the 30 s deadline does
    const before = views[0].bandit;
    fire(30_000);
    for (const s of [0, 1]) views[s] = (await conns[s].next('state')).view;
    expect(views[0].rush!.banditMover).toBeNull();
    expect(views[0].bandit).not.toBe(before);
    a.close();
    b.close();
  });
});
