// The /api answers, shared by the Express app and the Cloudflare Worker. No node:* imports.
import type { RoomManager } from './rooms';

/** `path` comes without the /api prefix: /health, /rooms/ABCDE, /history. */
export function apiResponse(manager: RoomManager, path: string, params: URLSearchParams): { status: number; body: unknown } {
  if (path === '/health') return { status: 200, body: { ok: true } };
  const room = /^\/rooms\/([^/]+)$/.exec(path);
  if (room) {
    let code = room[1];
    try {
      code = decodeURIComponent(code);
    } catch {
      /* malformed escape: look it up as-is (it will not match) */
    }
    const summary = manager.summary(code);
    return summary ? { status: 200, body: summary } : { status: 404, body: { error: 'roomNotFound' } };
  }
  if (path === '/history') {
    const n = Number.parseInt(params.get('limit') ?? '', 10);
    return { status: 200, body: manager.history(Number.isFinite(n) ? Math.min(Math.max(n, 1), 100) : 20) };
  }
  return { status: 404, body: { error: 'notFound' } };
}
