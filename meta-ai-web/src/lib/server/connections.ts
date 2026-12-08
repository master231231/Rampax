// Connecting Meta accounts and managing up to 50 assets, per signed-in app user (ownerId).
// Stateless: adding assets re-runs discovery with the stored token (no in-memory pending state),
// which suits serverless. Tokens are stored encrypted; discovery details never leave the server.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';
import type { AssetDto, AssetType, ConnectionDto, ConnectionStatus, DiscoveredAsset, HealthStatus } from '@/lib/types';
import { graph } from './graph';
import { audit } from './audit';
import { notify } from './notifications';
import { storeToken, userToken } from './tokens';
import { discoverAssets, type DiscoveryResult } from '@/lib/meta/discovery';
import { missingFor } from '@/lib/meta/permissions';

export const MAX_ASSETS = 50;

async function ownConnection(ownerId: string, connectionId: number) {
  const [c] = await db.select().from(s.metaConnections).where(and(eq(s.metaConnections.id, connectionId), eq(s.metaConnections.ownerId, ownerId))).limit(1);
  if (!c) throw new Error('החיבור לא נמצא');
  return c;
}

async function savePermissions(connectionId: number, granted: string[], declined: string[]) {
  await db.delete(s.permissions).where(eq(s.permissions.connectionId, connectionId));
  const rows = [...granted.map((name) => ({ connectionId, name, status: 'granted' })), ...declined.map((name) => ({ connectionId, name, status: 'declined' }))];
  if (rows.length) await db.insert(s.permissions).values(rows);
}

async function markDuplicates(ownerId: string, list: DiscoveryResult['assets']): Promise<DiscoveredAsset[]> {
  const rows = await db.select({ type: s.assets.type, metaId: s.assets.metaId })
    .from(s.assets).innerJoin(s.metaConnections, eq(s.assets.connectionId, s.metaConnections.id))
    .where(eq(s.metaConnections.ownerId, ownerId));
  return list.map((a) => {
    const { pageAccessToken: _t, details: _d, ...pub } = a;
    return { ...pub, alreadyAdded: rows.some((r) => r.type === a.type && r.metaId === a.metaId) };
  });
}

/** Stores a token obtained through OAuth, runs discovery, and returns the assets to choose from. */
export async function saveConnection(ownerId: string, accessToken: string, expiresIn: number | null, longLived: boolean) {
  const g = graph();
  const discovery = await discoverAssets(g, accessToken);
  const expiresAt = expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;
  const now = new Date().toISOString();

  const [existing] = await db.select().from(s.metaConnections).where(and(eq(s.metaConnections.ownerId, ownerId), eq(s.metaConnections.fbUserId, discovery.me.id))).limit(1);
  let connectionId: number;
  if (existing) {
    connectionId = existing.id;
    await db.update(s.metaConnections).set({ status: 'connected', fbUserName: discovery.me.name, lastError: null, lastCheckedAt: now, updatedAt: now }).where(eq(s.metaConnections.id, existing.id));
  } else {
    const [row] = await db.insert(s.metaConnections).values({ ownerId, fbUserId: discovery.me.id, fbUserName: discovery.me.name, lastCheckedAt: now }).returning();
    connectionId = row.id;
  }
  await storeToken(connectionId, 'user', null, accessToken, expiresAt, longLived);
  await savePermissions(connectionId, discovery.granted, discovery.declined);
  await audit(ownerId, 'meta.connect', { actor: ownerId, target: `fb:${discovery.me.id}`, details: { granted: discovery.granted, declined: discovery.declined, assets: discovery.assets.length, longLived } });
  return { connectionId, discovered: await markDuplicates(ownerId, discovery.assets), warnings: discovery.warnings, granted: discovery.granted, declined: discovery.declined };
}

export async function rediscover(ownerId: string, connectionId: number) {
  await ownConnection(ownerId, connectionId);
  const token = await userToken(connectionId);
  if (!token) throw new Error('אין Token לחיבור זה – יש לחבר מחדש');
  const discovery = await discoverAssets(graph(), token);
  await savePermissions(connectionId, discovery.granted, discovery.declined);
  return { connectionId, discovered: await markDuplicates(ownerId, discovery.assets), warnings: discovery.warnings, granted: discovery.granted, declined: discovery.declined };
}

export async function addAssets(ownerId: string, connectionId: number, picks: Array<{ type: AssetType; metaId: string }>) {
  await ownConnection(ownerId, connectionId);
  const token = await userToken(connectionId);
  if (!token) throw new Error('אין Token לחיבור זה – יש לחבר מחדש');
  const discovery = await discoverAssets(graph(), token); // re-discover for fresh details + page tokens

  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(s.assets).innerJoin(s.metaConnections, eq(s.assets.connectionId, s.metaConnections.id)).where(eq(s.metaConnections.ownerId, ownerId));
  const toAdd = picks.filter((p) => discovery.assets.some((a) => a.type === p.type && a.metaId === p.metaId));
  const existing = await db.select({ type: s.assets.type, metaId: s.assets.metaId }).from(s.assets).where(eq(s.assets.connectionId, connectionId));
  const fresh = toAdd.filter((p) => !existing.some((e) => e.type === p.type && e.metaId === p.metaId));
  if (Number(n) + fresh.length > MAX_ASSETS) throw new Error(`המערכת מנהלת עד ${MAX_ASSETS} נכסים. נבחרו ${fresh.length}, וקיימים ${n}.`);

  const added: number[] = [];
  for (const p of fresh) {
    const a = discovery.assets.find((x) => x.type === p.type && x.metaId === p.metaId)!;
    const [row] = await db.insert(s.assets).values({ connectionId, type: a.type, metaId: a.metaId, name: a.name, pictureUrl: a.pictureUrl, businessId: a.businessId, businessName: a.businessName, linkedAdAccountId: a.linkedAdAccountId, tasks: a.tasks }).returning();
    added.push(row.id);
    const d = (a.details ?? {}) as Record<string, any>;
    if (a.type === 'facebook_page') {
      await db.insert(s.facebookPages).values({ assetId: row.id, category: d.category, about: d.about, website: d.website, phone: d.phone, followers: d.followers, isPublished: d.isPublished, instagramMetaId: d.instagramId });
      if (a.pageAccessToken) {
        const [userTok] = await db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, connectionId), eq(s.tokens.kind, 'user'))).limit(1);
        await storeToken(connectionId, 'page', a.metaId, a.pageAccessToken, userTok?.isLongLived ? null : userTok?.expiresAt ?? null, !!userTok?.isLongLived);
      }
    } else if (a.type === 'ad_account') {
      await db.insert(s.adAccounts).values({ assetId: row.id, currency: d.currency, timezone: d.timezone, accountStatus: d.accountStatus, disableReason: d.disableReason, amountSpent: d.amountSpent, spendCap: d.spendCap });
    } else if (a.type === 'instagram_account') {
      await db.insert(s.instagramAccounts).values({ assetId: row.id, username: d.username, followers: d.followers, pageMetaId: d.pageMetaId });
    } else if (a.type === 'whatsapp_account') {
      await db.insert(s.whatsappAccounts).values({ assetId: row.id, phoneNumbers: d.phoneNumbers ?? [], reviewStatus: d.reviewStatus });
    } else if (a.type === 'business_portfolio') {
      await db.insert(s.businessPortfolios).values({ connectionId, metaId: a.metaId, name: a.name, verificationStatus: d.verificationStatus }).onConflictDoNothing();
    }
  }
  await audit(ownerId, 'assets.add', { actor: ownerId, target: `connection:${connectionId}`, details: { count: added.length } });
  return added;
}

export async function removeAssets(ownerId: string, ids: number[]) {
  if (!ids.length) return;
  const owned = await db.select({ id: s.assets.id }).from(s.assets).innerJoin(s.metaConnections, eq(s.assets.connectionId, s.metaConnections.id)).where(and(eq(s.metaConnections.ownerId, ownerId), inArray(s.assets.id, ids)));
  const ok = owned.map((r) => r.id);
  if (ok.length) await db.delete(s.assets).where(inArray(s.assets.id, ok));
  await audit(ownerId, 'assets.remove', { actor: ownerId, details: { ids: ok } });
}

export async function disconnect(ownerId: string, connectionId: number, revoke: boolean) {
  await ownConnection(ownerId, connectionId);
  let revoked = false;
  if (revoke) {
    const tok = await userToken(connectionId).catch(() => null);
    if (tok) { try { await graph().delete('me/permissions', { token: tok }); revoked = true; } catch { /* still remove locally */ } }
  }
  await db.delete(s.metaConnections).where(eq(s.metaConnections.id, connectionId));
  await audit(ownerId, 'meta.disconnect', { actor: ownerId, target: `connection:${connectionId}`, details: { revokeRequested: revoke, revoked } });
  return { revoked };
}

export async function listConnections(ownerId: string): Promise<ConnectionDto[]> {
  const conns = await db.select().from(s.metaConnections).where(eq(s.metaConnections.ownerId, ownerId));
  const out: ConnectionDto[] = [];
  for (const c of conns) {
    const perms = await db.select().from(s.permissions).where(eq(s.permissions.connectionId, c.id));
    const [t] = await db.select({ expiresAt: s.tokens.expiresAt }).from(s.tokens).where(and(eq(s.tokens.connectionId, c.id), eq(s.tokens.kind, 'user'))).limit(1);
    out.push({
      id: c.id, userId: 0, fbUserId: c.fbUserId, fbUserName: c.fbUserName, status: c.status as ConnectionStatus,
      grantedScopes: perms.filter((p) => p.status === 'granted').map((p) => p.name),
      declinedScopes: perms.filter((p) => p.status !== 'granted').map((p) => p.name),
      tokenExpiresAt: t?.expiresAt ?? null, connectedAt: c.createdAt, lastCheckedAt: c.lastCheckedAt,
    });
  }
  return out;
}

export async function listAssets(ownerId: string): Promise<AssetDto[]> {
  const rows = await db.select({ a: s.assets }).from(s.assets).innerJoin(s.metaConnections, eq(s.assets.connectionId, s.metaConnections.id)).where(eq(s.metaConnections.ownerId, ownerId));
  const conns = new Map((await listConnections(ownerId)).map((c) => [c.id, c]));
  return rows.map(({ a }) => {
    const c = conns.get(a.connectionId);
    const missing = missingFor(a.type as AssetType, c?.grantedScopes ?? []);
    return {
      id: a.id, connectionId: a.connectionId, type: a.type as AssetType, metaId: a.metaId, name: a.name, pictureUrl: a.pictureUrl,
      businessId: a.businessId, businessName: a.businessName, linkedAdAccountId: a.linkedAdAccountId, selected: true,
      connectionStatus: (c?.status ?? 'disconnected') as ConnectionStatus,
      permissionStatus: missing.length === 0 ? 'full' : missing.length < 2 ? 'partial' : 'missing',
      missingPermissions: missing, connectedAt: a.createdAt, tokenExpiresAt: c?.tokenExpiresAt ?? null,
      healthStatus: a.healthStatus as HealthStatus, readinessScore: a.readinessScore, tasks: a.tasks,
    };
  });
}

export async function watchTokens(ownerId: string) {
  const conns = await db.select().from(s.metaConnections).where(and(eq(s.metaConnections.ownerId, ownerId), eq(s.metaConnections.status, 'connected')));
  let expired = 0;
  for (const c of conns) {
    const [t] = await db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, c.id), eq(s.tokens.kind, 'user'))).limit(1);
    if (t?.expiresAt && new Date(t.expiresAt).getTime() < Date.now()) {
      expired++;
      await db.update(s.metaConnections).set({ status: 'expired' }).where(eq(s.metaConnections.id, c.id));
      await notify(ownerId, 'permissions_expired', 'warning', 'פג תוקף החיבור ל-Meta', `החיבור של ${c.fbUserName} פג. יש להתחבר מחדש.`);
    }
  }
  return { checked: conns.length, expired };
}
