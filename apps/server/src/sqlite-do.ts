// Durable Object SQLite storage behind the Store's small Sql interface.
import type { Sql } from './db';

export function doSql(storage: DurableObjectStorage): Sql {
  return {
    label: 'durable-object',
    exec(sql) {
      storage.sql.exec(sql);
    },
    all(sql, ...params) {
      return storage.sql.exec(sql, ...(params as SqlStorageValue[])).toArray() as ReturnType<Sql['all']>;
    },
    run(sql, ...params) {
      // Consume the cursor so the statement is fully executed.
      storage.sql.exec(sql, ...(params as SqlStorageValue[])).toArray();
    },
    tx(fn) {
      return storage.transactionSync(fn);
    },
    close() {},
  };
}
