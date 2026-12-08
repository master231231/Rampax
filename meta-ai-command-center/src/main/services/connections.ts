// Connecting Meta accounts and managing up to 50 assets.
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import * as s from '../db/schema';
import type { AssetDto, AssetType, ConnectionDto, ConnectionStatus, DiscoveredAsset, HealthStatus } from '@shared/types';
import type { Cipher } from '../security/cipher';
import { EncryptionUnavailableError } from '../security/cipher';
import type { SettingsService, SecretName } from './settings';
import type { AuditLog } from './audit';
import type { Notifications } from './notifications';
import { GraphClient, type FetchLike } from '../meta/graph-client';
import { buildAuthUrl, createPkce, createState, exchangeCodePkce, exchangeCodeViaRelay, loopbackRedirectUri, waitForCallback } from '../meta/oauth';
import { DEFAULT_SCOPES, missingFor } from '../meta/permissions';
import { discoverAssets, type DiscoveryResult } from '../meta/discovery';

export const MAX_ASSETS = 50;

export class ConnectionService {
  private pendingDiscovery = new Map<number, DiscoveryResult>();
  private activeLogin: { close: () => void } | null = null;

  constructor(
    private db: Db,
    private cipher: Cipher,
    private settings: SettingsService,
    private audit: AuditLog,
    private notify: Notifications,
    private fetchImpl: FetchLike,
    private openExternal: (url: string) => Promise<void>,
  ) {}

  async graph() {
    const st = await this.settings.get();
    return new GraphClient(st.meta.graphVersion, this.fetchImpl);
  }

  // ---------- local users (operators) ----------
  async ensureDefaultUser() {
    const u = await this.db.select().from(s.users).limit(1).get();
    if (u) return u;
    const [row] = await this.db.insert(s.users).values({ displayName: 'בעלים', role: 'owner' }).returning();
    return row;
  }
  listUsers() { return this.db.select().from(s.users); }
  async addUser(displayName: string) {
    const [row] = await this.db.insert(s.users).values({ displayName, role: 'member' }).returning();
    await this.audit.log('user.add', { target: displayName });
    return row;
  }

  // ---------- OAuth ----------
  cancelLogin() { this.activeLogin?.close(); this.activeLogin = null; }

  /**
   * Opens the official Meta login page in the system browser and waits for the callback.
   * Returns the new connection and the assets Meta reports, for the user to choose from.
   */
  async connect(localUserId: number, extraScopes: string[] = []) {
    if (!this.cipher.isAvailable()) throw new EncryptionUnavailableError();
    const st = await this.settings.get();
    if (!st.meta.appId) throw new Error('יש להגדיר Meta App ID בהגדרות לפני החיבור');
    const pkce = createPkce();
    const state = createState();
    const redirectUri = st.meta.redirectMode === 'relay'
      ? `${st.meta.relayUrl.replace(/\/$/, '')}/oauth/callback`
      : loopbackRedirectUri(st.meta.loopbackPort);
    const url = buildAuthUrl({
      appId: st.meta.appId, version: st.meta.graphVersion, redirectUri, state, pkce,
      scopes: [...new Set([...DEFAULT_SCOPES, ...extraScopes])], configId: st.meta.loginConfigId || undefined,
    });

    this.cancelLogin();
    const wait = waitForCallback(st.meta.loopbackPort, state);
    this.activeLogin = wait;
    await this.audit.log('meta.oauth.start', { actor: `user:${localUserId}`, details: { redirectMode: st.meta.redirectMode, exchangeMode: st.meta.exchangeMode } });
    await this.openExternal(url);
    let code: string;
    try {
      ({ code } = await wait.promise);
    } catch (err) {
      await this.audit.log('meta.oauth.callback', { outcome: 'failure', details: { error: (err as Error).message } });
      throw err;
    } finally {
      this.activeLogin = null;
    }

    const token = st.meta.exchangeMode === 'relay'
      ? await exchangeCodeViaRelay(this.fetchImpl, st.meta.relayUrl, (await this.settings.getSecret('relay_client_key' as SecretName)) ?? '', { code, verifier: pkce.verifier, redirectUri })
      : await exchangeCodePkce(this.fetchImpl, { version: st.meta.graphVersion, appId: st.meta.appId, redirectUri, code, verifier: pkce.verifier });

    return this.saveConnection(localUserId, token.accessToken, token.expiresIn, token.longLived);
  }

  /** Stores a token obtained through OAuth and runs discovery. Separate from connect() for testing. */
  async saveConnection(localUserId: number, accessToken: string, expiresIn: number | null, longLived: boolean) {
    const graph = await this.graph();
    const discovery = await discoverAssets(graph, accessToken);
    const expiresAt = expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;

    const existing = await this.db.select().from(s.metaConnections)
      .where(and(eq(s.metaConnections.userId, localUserId), eq(s.metaConnections.fbUserId, discovery.me.id))).get();
    let connectionId: number;
    if (existing) {
      connectionId = existing.id;
      await this.db.update(s.metaConnections).set({ status: 'connected', fbUserName: discovery.me.name, lastError: null, lastCheckedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
        .where(eq(s.metaConnections.id, existing.id));
    } else {
      const [row] = await this.db.insert(s.metaConnections).values({ userId: localUserId, fbUserId: discovery.me.id, fbUserName: discovery.me.name, lastCheckedAt: new Date().toISOString() }).returning();
      connectionId = row.id;
    }
    await this.storeToken(connectionId, 'user', null, accessToken, expiresAt, longLived);
    await this.savePermissions(connectionId, discovery.granted, discovery.declined);
    this.pendingDiscovery.set(connectionId, discovery);
    await this.audit.log('meta.connect', { actor: `user:${localUserId}`, target: `fb:${discovery.me.id}`, details: { granted: discovery.granted, declined: discovery.declined, assets: discovery.assets.length, longLived } });
    return { connectionId, discovered: await this.markDuplicates(connectionId, discovery.assets), warnings: discovery.warnings, granted: discovery.granted, declined: discovery.declined };
  }

  /** Strips tokens/details and flags assets already managed (through this or another connection). */
  private async markDuplicates(_connectionId: number, list: DiscoveryResult['assets']): Promise<DiscoveredAsset[]> {
    const rows = await this.db.select({ type: s.assets.type, metaId: s.assets.metaId }).from(s.assets);
    return list.map((a) => {
      const { pageAccessToken: _t, details: _d, ...pub } = a;
      return { ...pub, alreadyAdded: rows.some((r) => r.type === a.type && r.metaId === a.metaId) };
    });
  }

  async rediscover(connectionId: number) {
    const token = await this.userToken(connectionId);
    if (!token) throw new Error('אין Token לחיבור זה – יש לחבר מחדש');
    const discovery = await discoverAssets(await this.graph(), token);
    await this.savePermissions(connectionId, discovery.granted, discovery.declined);
    this.pendingDiscovery.set(connectionId, discovery);
    return { connectionId, discovered: await this.markDuplicates(connectionId, discovery.assets), warnings: discovery.warnings, granted: discovery.granted, declined: discovery.declined };
  }

  /** Adds the assets the user picked from the last discovery of this connection. */
  async addAssets(connectionId: number, picks: Array<{ type: AssetType; metaId: string }>) {
    const discovery = this.pendingDiscovery.get(connectionId);
    if (!discovery) throw new Error('יש לרענן את רשימת הנכסים לפני ההוספה');
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)` }).from(s.assets);
    const toAdd = picks.filter((p) => discovery.assets.some((a) => a.type === p.type && a.metaId === p.metaId));
    const existing = await this.db.select({ type: s.assets.type, metaId: s.assets.metaId }).from(s.assets).where(eq(s.assets.connectionId, connectionId));
    const fresh = toAdd.filter((p) => !existing.some((e) => e.type === p.type && e.metaId === p.metaId));
    if (Number(n) + fresh.length > MAX_ASSETS) throw new Error(`המערכת מנהלת עד ${MAX_ASSETS} נכסים. נבחרו ${fresh.length}, וקיימים ${n}.`);

    const added: number[] = [];
    for (const p of fresh) {
      const a = discovery.assets.find((x) => x.type === p.type && x.metaId === p.metaId)!;
      const [row] = await this.db.insert(s.assets).values({
        connectionId, type: a.type, metaId: a.metaId, name: a.name, pictureUrl: a.pictureUrl, businessId: a.businessId,
        businessName: a.businessName, linkedAdAccountId: a.linkedAdAccountId, tasks: a.tasks,
      }).returning();
      added.push(row.id);
      const d = (a.details ?? {}) as Record<string, any>;
      if (a.type === 'facebook_page') {
        await this.db.insert(s.facebookPages).values({ assetId: row.id, category: d.category, about: d.about, website: d.website, phone: d.phone, followers: d.followers, isPublished: d.isPublished, instagramMetaId: d.instagramId });
        if (a.pageAccessToken) {
          const userTok = await this.db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, connectionId), eq(s.tokens.kind, 'user'))).get();
          await this.storeToken(connectionId, 'page', a.metaId, a.pageAccessToken, userTok?.isLongLived ? null : userTok?.expiresAt ?? null, !!userTok?.isLongLived);
        }
      } else if (a.type === 'ad_account') {
        await this.db.insert(s.adAccounts).values({ assetId: row.id, currency: d.currency, timezone: d.timezone, accountStatus: d.accountStatus, disableReason: d.disableReason, amountSpent: d.amountSpent, spendCap: d.spendCap });
      } else if (a.type === 'instagram_account') {
        await this.db.insert(s.instagramAccounts).values({ assetId: row.id, username: d.username, followers: d.followers, pageMetaId: d.pageMetaId });
      } else if (a.type === 'whatsapp_account') {
        await this.db.insert(s.whatsappAccounts).values({ assetId: row.id, phoneNumbers: d.phoneNumbers ?? [], reviewStatus: d.reviewStatus });
      } else if (a.type === 'business_portfolio') {
        await this.db.insert(s.businessPortfolios).values({ connectionId, metaId: a.metaId, name: a.name, verificationStatus: d.verificationStatus }).onConflictDoNothing();
      }
    }
    await this.audit.log('assets.add', { target: `connection:${connectionId}`, details: { count: added.length } });
    return added;
  }

  async removeAssets(ids: number[]) {
    if (!ids.length) return;
    await this.db.delete(s.assets).where(inArray(s.assets.id, ids));
    await this.audit.log('assets.remove', { details: { ids } });
  }

  /** Removes the connection and its tokens. With revoke, also asks Meta to revoke the app's permissions. */
  async disconnect(connectionId: number, revoke: boolean) {
    let revoked = false;
    if (revoke) {
      const tok = await this.userToken(connectionId).catch(() => null);
      if (tok) {
        try { await (await this.graph()).delete('me/permissions', { token: tok }); revoked = true; } catch { /* still remove locally */ }
      }
    }
    await this.db.delete(s.metaConnections).where(eq(s.metaConnections.id, connectionId));
    this.pendingDiscovery.delete(connectionId);
    await this.audit.log('meta.disconnect', { target: `connection:${connectionId}`, details: { revokeRequested: revoke, revoked } });
    return { revoked };
  }

  // ---------- tokens ----------
  private async storeToken(connectionId: number, kind: 'user' | 'page', subjectId: string | null, token: string, expiresAt: string | null, longLived: boolean) {
    const ciphertext = this.cipher.encrypt(token);
    const where = and(eq(s.tokens.connectionId, connectionId), eq(s.tokens.kind, kind), subjectId ? eq(s.tokens.subjectId, subjectId) : isNull(s.tokens.subjectId));
    const found = await this.db.select().from(s.tokens).where(where).get();
    if (found) await this.db.update(s.tokens).set({ ciphertext, expiresAt, isLongLived: longLived }).where(eq(s.tokens.id, found.id));
    else await this.db.insert(s.tokens).values({ connectionId, kind, subjectId, ciphertext, expiresAt, isLongLived: longLived });
  }

  async userToken(connectionId: number): Promise<string | null> {
    const t = await this.db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, connectionId), eq(s.tokens.kind, 'user'))).get();
    return t ? this.cipher.decrypt(t.ciphertext) : null;
  }

  async tokenForAsset(assetId: number): Promise<{ token: string; asset: typeof s.assets.$inferSelect; pageToken: string | null }> {
    const asset = await this.db.select().from(s.assets).where(eq(s.assets.id, assetId)).get();
    if (!asset) throw new Error('הנכס לא נמצא');
    const token = await this.userToken(asset.connectionId);
    if (!token) throw new Error('אין Token לחיבור של נכס זה – יש לחבר מחדש');
    let pageToken: string | null = null;
    const pageMetaId = asset.type === 'facebook_page' ? asset.metaId : null;
    if (pageMetaId) {
      const pt = await this.db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, asset.connectionId), eq(s.tokens.kind, 'page'), eq(s.tokens.subjectId, pageMetaId))).get();
      pageToken = pt ? this.cipher.decrypt(pt.ciphertext) : null;
    }
    return { token, asset, pageToken };
  }

  private async savePermissions(connectionId: number, granted: string[], declined: string[]) {
    await this.db.delete(s.permissions).where(eq(s.permissions.connectionId, connectionId));
    const rows = [...granted.map((name) => ({ connectionId, name, status: 'granted' })), ...declined.map((name) => ({ connectionId, name, status: 'declined' }))];
    if (rows.length) await this.db.insert(s.permissions).values(rows);
  }

  async grantedScopes(connectionId: number) {
    const rows = await this.db.select().from(s.permissions).where(and(eq(s.permissions.connectionId, connectionId), eq(s.permissions.status, 'granted')));
    return rows.map((r) => r.name);
  }

  /** Marks connections whose token expired and notifies once. */
  async watchTokens() {
    const conns = await this.db.select().from(s.metaConnections).where(eq(s.metaConnections.status, 'connected'));
    let expired = 0;
    for (const c of conns) {
      const t = await this.db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, c.id), eq(s.tokens.kind, 'user'))).get();
      if (t?.expiresAt && new Date(t.expiresAt).getTime() < Date.now()) {
        expired++;
        await this.db.update(s.metaConnections).set({ status: 'expired' }).where(eq(s.metaConnections.id, c.id));
        await this.notify.push('permissions_expired', 'warning', 'פג תוקף החיבור ל-Meta', `החיבור של ${c.fbUserName} פג. יש להתחבר מחדש כדי להמשיך לנהל את הנכסים שלו.`);
        await this.audit.log('meta.token.expired', { target: `connection:${c.id}` });
      }
    }
    return { checked: conns.length, expired };
  }

  // ---------- listing ----------
  async listConnections(): Promise<ConnectionDto[]> {
    const conns = await this.db.select().from(s.metaConnections);
    const out: ConnectionDto[] = [];
    for (const c of conns) {
      const perms = await this.db.select().from(s.permissions).where(eq(s.permissions.connectionId, c.id));
      const t = await this.db.select({ expiresAt: s.tokens.expiresAt }).from(s.tokens).where(and(eq(s.tokens.connectionId, c.id), eq(s.tokens.kind, 'user'))).get();
      out.push({
        id: c.id, userId: c.userId, fbUserId: c.fbUserId, fbUserName: c.fbUserName, status: c.status as ConnectionStatus,
        grantedScopes: perms.filter((p) => p.status === 'granted').map((p) => p.name),
        declinedScopes: perms.filter((p) => p.status !== 'granted').map((p) => p.name),
        tokenExpiresAt: t?.expiresAt ?? null, connectedAt: c.createdAt, lastCheckedAt: c.lastCheckedAt,
      });
    }
    return out;
  }

  async listAssets(): Promise<AssetDto[]> {
    const rows = await this.db.select().from(s.assets);
    const conns = new Map((await this.listConnections()).map((c) => [c.id, c]));
    return rows.map((a) => {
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
}
