import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openStore } from './db-node';

describe('node sqlite adapter', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kervan-dbnode-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('tx rolls back when fn throws', () => {
    const store = openStore(dir);
    expect(() =>
      store.tx(() => {
        store.addChat('ABCDE', { seat: 0, name: 'a', text: 'x', ts: 1 });
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(store.chat('ABCDE')).toEqual([]);
    store.close();
  });

  it('label is the db file path', () => {
    const s = openStore(dir);
    expect(s.file.endsWith('kervan.db')).toBe(true);
    s.close();
  });

  it('db.ts imports nothing node-only', () => {
    const src = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/from 'node:|require\(/);
  });
});
