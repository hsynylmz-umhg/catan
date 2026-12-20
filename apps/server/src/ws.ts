// WebSocket transport: JSON text frames on /ws, mapped onto RoomManager clients.
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ServerMsg } from '@kervan/shared';
import type { Client, RoomManager } from './rooms';
import { CLOSE_REPLACED, MAX_FRAME, describeDevice, parseFrame } from './transport';

const HEARTBEAT_MS = 30_000;

export function attachWs(server: Server, manager: RoomManager, log: (line: string) => void): { close(): void } {
  // State frames are 10-30 KB of JSON and shrink ~4x; small frames (pong, chat) skip compression.
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_FRAME, perMessageDeflate: { threshold: 1024 } });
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
      const msg = parseFrame(isBinary ? new Uint8Array(0) : data.toString());
      if (msg === undefined) return client.send({ t: 'error', code: 'badRequest' });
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
