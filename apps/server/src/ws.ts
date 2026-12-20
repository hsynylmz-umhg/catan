// WebSocket transport: JSON text frames on /ws, mapped onto RoomManager clients.
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ServerMsg } from '@kervan/shared';
import type { Client, RoomManager } from './rooms';

const HEARTBEAT_MS = 30_000;
/** Close code sent to a socket whose seat was taken over by a newer connection (client should NOT auto-reconnect). */
export const CLOSE_REPLACED = 4000;

export function attachWs(server: Server, manager: RoomManager, log: (line: string) => void): { close(): void } {
  // State frames are 10-30 KB of JSON and shrink ~4x; small frames (pong, chat) skip compression.
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024, perMessageDeflate: { threshold: 1024 } });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on('connection', (ws, req) => {
    alive.set(ws, true);
    const client: Client = {
      device: describeDevice(String(req.headers['user-agent'] ?? '')),
      send(msg: ServerMsg) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      },
      close() {
        ws.close(CLOSE_REPLACED, 'replaced');
      },
    };
    ws.on('pong', () => alive.set(ws, true));
    ws.on('message', (data, isBinary) => {
      let msg: unknown;
      try {
        if (isBinary) throw new Error('binary frame');
        msg = JSON.parse(data.toString());
      } catch {
        return client.send({ t: 'error', code: 'badRequest' });
      }
      manager.handle(client, msg);
    });
    ws.on('close', () => manager.disconnect(client));
    ws.on('error', (e) => log(`ws error: ${e.message}`));
  });
  wss.on('error', (e) => log(`wss error: ${e.message}`));

  const timer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, HEARTBEAT_MS);
  timer.unref();

  return {
    close() {
      clearInterval(timer);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}

/** Rough, privacy-friendly device label for the host's approval list (no version numbers or IDs). */
export function describeDevice(ua: string): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android telefon' : 'Android tablet')
    : /Windows/.test(ua) ? 'Windows bilgisayar' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Bilinmeyen cihaz';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}
