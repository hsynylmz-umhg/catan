// Cloudflare entry: static client via the assets binding, /ws and /api/* routed to the single GameServer Durable Object.
import { DurableObject } from 'cloudflare:workers';
import type { ServerMsg } from '@kervan/shared';
import { apiResponse } from './api';
import { Store } from './db';
import { type Client, RoomManager } from './rooms';
import { doSql } from './sqlite-do';
import { CLOSE_REPLACED, describeDevice, parseFrame } from './transport';

export interface Env {
  GAME: DurableObjectNamespace<GameServer>;
  ASSETS: Fetcher;
}

const SWEEP_MS = 60_000;
// Hidden tabs may throttle timers to once a minute, so only sockets silent for 2 minutes count as dead.
const SILENT_MS = 120_000;

interface Live {
  lastSeen: number;
  leave: () => void;
  server: WebSocket;
}

export class GameServer extends DurableObject<Env> {
  private manager: RoomManager;
  private live = new Set<Live>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.manager = new RoomManager(new Store(doSql(ctx.storage)), { log: console.log });
    const sweep = () => {
      try {
        this.manager.sweep();
      } catch (e) {
        console.log(`sweep failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    sweep();
    setInterval(sweep, SWEEP_MS);
    setInterval(() => this.dropSilent(), SWEEP_MS);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/ws') return this.openSocket(req);
    if (url.pathname.startsWith('/api/')) {
      const { status, body } = apiResponse(this.manager, url.pathname.slice(4), url.searchParams);
      return Response.json(body, { status });
    }
    return new Response('not found', { status: 404 });
  }

  // Node's ws.ts pings and terminates silent sockets; here the client's own 25 s ping keeps lastSeen fresh.
  private dropSilent(): void {
    const now = Date.now();
    for (const l of [...this.live]) {
      if (now - l.lastSeen <= SILENT_MS) continue;
      this.live.delete(l);
      l.leave();
      try {
        l.server.close(1001, 'timeout');
      } catch {}
    }
  }

  private openSocket(req: Request): Response {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const manager = this.manager;
    const c: Client = {
      device: describeDevice(req.headers.get('user-agent') ?? ''),
      send(msg: ServerMsg) {
        if (server.readyState === 1) server.send(JSON.stringify(msg));
      },
      close() {
        try {
          server.close(CLOSE_REPLACED, 'replaced');
        } catch {}
      },
    };
    let gone = false;
    const leave = () => {
      if (gone) return;
      gone = true;
      manager.disconnect(c);
    };
    const live: Live = { lastSeen: Date.now(), leave, server };
    this.live.add(live);
    server.addEventListener('message', (ev) => {
      live.lastSeen = Date.now();
      const msg = parseFrame(ev.data as string | ArrayBuffer);
      if (msg === undefined) return c.send({ t: 'error', code: 'badRequest' });
      manager.handle(c, msg);
    });
    server.addEventListener('close', () => {
      this.live.delete(live);
      leave();
    });
    server.addEventListener('error', (ev) => {
      console.log(`ws error: ${(ev as { message?: string }).message ?? 'unknown'}`);
      this.live.delete(live);
      leave();
    });
    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname === '/ws' || pathname.startsWith('/api/')) {
      return env.GAME.get(env.GAME.idFromName('main'), { locationHint: 'eeur' }).fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};
