import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDatabase } from '../src/main/db/client';
import { runMigrations } from '../src/main/db/migrate';
import * as s from '../src/main/db/schema';

describe('database', () => {
  it('applies migrations once and creates all 31 tables', () => {
    const { raw } = openDatabase(':memory:');
    expect(runMigrations(raw, 'drizzle')).toEqual(['0000_init']);
    expect(runMigrations(raw, 'drizzle')).toEqual([]);
    const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> '__migrations'").all();
    expect(tables.length).toBe(31);
  });

  it('enforces foreign keys and cascades', async () => {
    const { raw, db } = openDatabase(':memory:');
    runMigrations(raw, 'drizzle');
    await expect(db.insert(s.metaConnections).values({ userId: 999, fbUserId: 'x', fbUserName: 'x' })).rejects.toThrow();
    const [u] = await db.insert(s.users).values({ displayName: 'בעלים' }).returning();
    const [c] = await db.insert(s.metaConnections).values({ userId: u.id, fbUserId: '1', fbUserName: 'דנה' }).returning();
    await db.insert(s.assets).values({ connectionId: c.id, type: 'facebook_page', metaId: '10', name: 'דף' });
    await db.delete(s.metaConnections).where(eq(s.metaConnections.id, c.id));
    expect(await db.select().from(s.assets)).toHaveLength(0);
  });

  it('round-trips JSON columns and Hebrew text', async () => {
    const { raw, db } = openDatabase(':memory:');
    runMigrations(raw, 'drizzle');
    await db.insert(s.settings).values({ key: 'k', value: { a: [1, 'שלום'] } });
    const row = await db.select().from(s.settings).where(eq(s.settings.key, 'k')).get();
    expect(row?.value).toEqual({ a: [1, 'שלום'] });
  });
});
