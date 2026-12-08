import { eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';

/** Ids of all assets owned by this app user. Returns [] when none (callers must guard inArray). */
export async function ownedAssetIds(ownerId: string): Promise<number[]> {
  const rows = await db.select({ id: s.assets.id }).from(s.assets).innerJoin(s.metaConnections, eq(s.assets.connectionId, s.metaConnections.id)).where(eq(s.metaConnections.ownerId, ownerId));
  return rows.map((r) => r.id);
}

export async function assertOwnsAsset(ownerId: string, assetId: number) {
  const ids = await ownedAssetIds(ownerId);
  if (!ids.includes(assetId)) throw new Error('אין הרשאה לנכס זה');
}

export async function grantedScopes(connectionId: number): Promise<string[]> {
  const rows = await db.select().from(s.permissions).where(inArray(s.permissions.connectionId, [connectionId]));
  return rows.filter((r) => r.status === 'granted').map((r) => r.name);
}
