// SQLite through Node's built-in `node:sqlite` (no native addon to rebuild for Electron),
// exposed to Drizzle ORM through its sqlite-proxy driver. All values are bound parameters.
import { DatabaseSync } from 'node:sqlite';
import { drizzle, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import * as schema from './schema';

export type Db = SqliteRemoteDatabase<typeof schema>;

export interface Database {
  raw: DatabaseSync;
  db: Db;
  close(): void;
}

export function openDatabase(file: string): Database {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA busy_timeout = 5000;');

  const db = drizzle(
    async (query, params, method) => {
      const stmt = raw.prepare(query);
      if (method === 'run') {
        stmt.run(...(params as never[]));
        return { rows: [] };
      }
      stmt.setReturnArrays(true);
      if (method === 'get') {
        const row = stmt.get(...(params as never[]));
        return { rows: (row ?? undefined) as unknown as unknown[] };
      }
      return { rows: stmt.all(...(params as never[])) as unknown as unknown[][] };
    },
    { schema },
  );

  return { raw, db, close: () => raw.close() };
}
