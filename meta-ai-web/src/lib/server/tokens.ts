import { and, eq, isNull } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';
import { encryptSecret, decryptSecret } from '@/lib/crypto';

export async function storeToken(connectionId: number, kind: 'user' | 'page', subjectId: string | null, token: string, expiresAt: string | null, longLived: boolean) {
  const ciphertext = encryptSecret(token);
  const where = and(eq(s.tokens.connectionId, connectionId), eq(s.tokens.kind, kind), subjectId ? eq(s.tokens.subjectId, subjectId) : isNull(s.tokens.subjectId));
  const [found] = await db.select().from(s.tokens).where(where).limit(1);
  if (found) await db.update(s.tokens).set({ ciphertext, expiresAt, isLongLived: longLived }).where(eq(s.tokens.id, found.id));
  else await db.insert(s.tokens).values({ connectionId, kind, subjectId, ciphertext, expiresAt, isLongLived: longLived });
}

export async function userToken(connectionId: number): Promise<string | null> {
  const [t] = await db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, connectionId), eq(s.tokens.kind, 'user'))).limit(1);
  return t ? decryptSecret(t.ciphertext) : null;
}

/** Resolves the right token for an asset (page token for a page, else the user token), verifying ownership. */
export async function tokenForAsset(ownerId: string, assetId: number) {
  const [asset] = await db.select().from(s.assets).where(eq(s.assets.id, assetId)).limit(1);
  if (!asset) throw new Error('הנכס לא נמצא');
  const [conn] = await db.select().from(s.metaConnections).where(and(eq(s.metaConnections.id, asset.connectionId), eq(s.metaConnections.ownerId, ownerId))).limit(1);
  if (!conn) throw new Error('אין הרשאה לנכס זה');
  const token = await userToken(asset.connectionId);
  if (!token) throw new Error('אין Token לחיבור של נכס זה – יש לחבר מחדש');
  let pageToken: string | null = null;
  if (asset.type === 'facebook_page') {
    const [pt] = await db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, asset.connectionId), eq(s.tokens.kind, 'page'), eq(s.tokens.subjectId, asset.metaId))).limit(1);
    pageToken = pt ? decryptSecret(pt.ciphertext) : null;
  }
  return { token, asset, pageToken };
}
