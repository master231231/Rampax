// Database backup and restore. Uses SQLite's online backup API, so it is safe while the app runs.
import { backup, type DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export async function backupDatabase(raw: DatabaseSync, dir: string, keep = 10): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  await backup(raw, file);
  const all = listBackups(dir);
  for (const old of all.slice(keep)) rmSync(join(dir, old), { force: true });
  return file;
}

export function listBackups(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.startsWith('backup-') && f.endsWith('.db')).sort().reverse();
}

/** Restore replaces the database file; the caller must close the DB first and restart the app. */
export function restoreDatabase(backupFile: string, dbFile: string): void {
  if (!existsSync(backupFile)) throw new Error('קובץ הגיבוי לא נמצא');
  for (const suffix of ['-wal', '-shm']) rmSync(dbFile + suffix, { force: true });
  copyFileSync(backupFile, dbFile);
}
