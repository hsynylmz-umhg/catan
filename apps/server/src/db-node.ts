// node:sqlite adapter for Store (local dev, tests, self-hosting). One file: <DATA_DIR>/kervan.db
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import type { StatementSync } from 'node:sqlite';
import { type Row, type Sql, Store } from './db';

// Loaded through require so bundlers / vite never try to resolve the `node:sqlite` builtin themselves.
const sqlite = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export function nodeSql(dataDir: string): Sql {
  const dir = resolve(dataDir);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'kervan.db');
  const db = new sqlite.DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  const stmts = new Map<string, StatementSync>();
  const q = (sql: string): StatementSync => {
    let s = stmts.get(sql);
    if (!s) stmts.set(sql, (s = db.prepare(sql)));
    return s;
  };
  return {
    label: file,
    exec: (sql) => db.exec(sql),
    all: (sql, ...params) => q(sql).all(...(params as never[])) as Row[],
    run: (sql, ...params) => {
      q(sql).run(...(params as never[]));
    },
    tx<T>(fn: () => T): T {
      db.exec('BEGIN');
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    close() {
      stmts.clear();
      db.close();
    },
  };
}

export function openStore(dataDir: string): Store {
  return new Store(nodeSql(dataDir));
}
