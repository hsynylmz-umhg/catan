import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServerMsg } from '@kervan/shared';
import { apiResponse } from './api';
import type { Store } from './db';
import { openStore } from './db-node';
import { RoomManager, type Client } from './rooms';

let dir: string;
let store: Store;
let m: RoomManager;
let code: string;
const q = (s = '') => new URLSearchParams(s);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kervan-api-'));
  store = openStore(dir);
  m = new RoomManager(store, {});
  const sent: ServerMsg[] = [];
  const c: Client = { send: (msg) => void sent.push(msg), close() {} };
  m.handle(c, { t: 'create', name: 'Ayşe' });
  code = (sent.find((x) => x.t === 'joined') as Extract<ServerMsg, { t: 'joined' }>).code;
});
afterEach(() => {
  m.dispose();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('apiResponse', () => {
  it('answers health', () => {
    expect(apiResponse(m, '/health', q())).toEqual({ status: 200, body: { ok: true } });
  });
  it('finds rooms case-insensitively and 404s unknown ones', () => {
    expect(apiResponse(m, `/rooms/${code.toLowerCase()}`, q()).status).toBe(200);
    expect(apiResponse(m, '/rooms/ZZZZZ', q())).toEqual({ status: 404, body: { error: 'roomNotFound' } });
  });
  it('404s unknown paths', () => {
    expect(apiResponse(m, '/nope', q())).toEqual({ status: 404, body: { error: 'notFound' } });
  });
  it('clamps the history limit', () => {
    expect(apiResponse(m, '/history', q('limit=999')).status).toBe(200);
    expect(apiResponse(m, '/history', q('limit=abc')).status).toBe(200);
    expect(apiResponse(m, '/history', q()).body).toEqual([]);
  });
});
