// Implementation of every API channel, with argument validation (zod) at the trust boundary.
// Kept free of Electron imports so it can be tested in Node; Electron-specific pieces are injected.
import { z } from 'zod/v4';
import { desc, eq } from 'drizzle-orm';
import { join } from 'node:path';
import type { AppContext } from '../context';
import * as s from '../db/schema';
import type { Api, ApiChannel } from '@shared/api';
import { ASSET_TYPES, AUTOMATION_MODES, CONTENT_LANGUAGES, CONTENT_STATUSES, TASK_STATUSES } from '@shared/types';
import { PERMISSIONS } from '../meta/permissions';
import { CAPABILITIES } from '../meta/capabilities';
import { checkCompliance } from '../compliance/engine';
import { recommendArchitecture } from '../intelligence/architecture';
import { compareVariants } from '../intelligence/creative-testing';
import { recommend } from '../intelligence/optimizer';
import * as ads from '../meta/ads';
import { backupDatabase, listBackups, restoreDatabase } from '../db/backup';

const id = z.number().int().positive();
const str = (max = 2000) => z.string().max(max);
const lang = z.enum(CONTENT_LANGUAGES);

const settingsPatch = z.object({
  setupCompleted: z.boolean(),
  theme: z.enum(['dark', 'light']),
  contentLanguages: z.array(lang).min(1),
  businessCategories: z.array(str(80)).max(30),
  publishingFrequencyPerWeek: z.number().int().min(0).max(50),
  automationMode: z.enum(AUTOMATION_MODES),
  guardrails: z.object({
    dailyBudget: z.number().min(0), monthlyBudget: z.number().min(0), maxCampaignBudget: z.number().min(0),
    targetCostPerMessage: z.number().min(0), maxCostPerLead: z.number().min(0), maxBudgetChangePct: z.number().min(1).max(100),
    minHoursBetweenChanges: z.number().min(0).max(720), checkIntervalMinutes: z.number().min(30).max(10080),
    stopIfCostPerResultAbove: z.number().min(0), requireApprovalForNewSpend: z.boolean(), requireApprovalForPublishing: z.boolean(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }).partial(),
  meta: z.object({
    appId: z.string().regex(/^(\d{5,20})?$/), graphVersion: z.string().regex(/^v\d+\.\d+$/), loginConfigId: z.string().regex(/^(\d{5,25})?$/),
    redirectMode: z.enum(['loopback', 'relay']), loopbackPort: z.number().int().min(1024).max(65535),
    relayUrl: z.string().regex(/^(https:\/\/[^\s]+)?$/, 'כתובת השרת חייבת להתחיל ב-https://'), exchangeMode: z.enum(['pkce', 'relay']),
  }).partial(),
  ai: z.object({ textProvider: z.enum(['anthropic', 'none']), textModel: z.string().regex(/^[a-z0-9.-]{3,60}$/), imageProvider: z.enum(['none', 'openai_compatible']), imageEndpoint: z.string().max(300), videoProvider: z.enum(['none']) }).partial(),
  security: z.object({ autoBackup: z.boolean(), backupKeep: z.number().int().min(1).max(100) }).partial(),
  demoData: z.boolean(),
}).partial().strict();

/** Argument schemas per channel (tuple of parameters). */
const schemas: { [K in ApiChannel]: z.ZodType } = {
  'app.status': z.tuple([]),
  'app.openExternal': z.tuple([z.string().regex(/^https:\/\/([a-z0-9-]+\.)*(facebook\.com|meta\.com|instagram\.com|whatsapp\.com|anthropic\.com|claude\.com)(\/|$)/i, 'מותר לפתוח רק קישורים של Meta ו-Anthropic')]),
  'app.pickImage': z.tuple([]),
  'settings.get': z.tuple([]),
  'settings.update': z.tuple([settingsPatch]),
  'settings.setSecret': z.tuple([z.enum(['anthropic_api_key', 'image_api_key', 'relay_client_key']), str(500)]),
  'settings.secretStatus': z.tuple([]),
  'users.list': z.tuple([]),
  'users.add': z.tuple([str(80).min(1)]),
  'meta.connect': z.tuple([id, z.array(z.enum(PERMISSIONS.map((p) => p.name) as [string, ...string[]])).max(20)]),
  'meta.cancel': z.tuple([]),
  'meta.rediscover': z.tuple([id]),
  'meta.addAssets': z.tuple([id, z.array(z.object({ type: z.enum(ASSET_TYPES), metaId: str(64) })).max(100)]),
  'meta.disconnect': z.tuple([id, z.boolean()]),
  'meta.connections': z.tuple([]),
  'meta.permissionsCatalog': z.tuple([]),
  'meta.capabilities': z.tuple([]),
  'meta.updatePageInfo': z.tuple([id, z.object({ about: str(255).optional(), website: z.string().url().max(300).optional(), phone: str(40).optional() })]),
  'assets.list': z.tuple([]),
  'assets.remove': z.tuple([z.array(id).max(100)]),
  'assets.health': z.tuple([id]),
  'assets.healthLatest': z.tuple([id]),
  'assets.healthBulk': z.tuple([z.array(id).max(100)]),
  'dashboard.stats': z.tuple([]),
  'analytics.series': z.tuple([z.enum(['day', 'week', 'month'])]),
  'analytics.regions': z.tuple([id.optional()]),
  'analytics.ads': z.tuple([id.optional()]),
  'content.list': z.tuple([id.optional()]),
  'content.create': z.tuple([z.object({
    assetId: id.nullable(), title: str(200).min(1), body: str(5000).min(1), cta: str(200).optional(), hashtags: z.array(str(60)).max(30).optional(),
    language: lang.optional(), contentType: str(40).optional(), mediaPath: str(1000).nullable().optional(),
  })]),
  'content.update': z.tuple([id, z.object({ title: str(200).optional(), body: str(5000).optional(), cta: str(200).optional(), hashtags: z.array(str(60)).max(30).optional(), status: z.enum(CONTENT_STATUSES).optional(), assetId: id.nullable().optional() })]),
  'content.remove': z.tuple([id]),
  'content.schedule': z.tuple([id, id, z.string().datetime(), z.boolean()]),
  'content.check': z.tuple([str(10000), str(500).optional(), z.enum(['facebook_post', 'instagram_post', 'ad']).optional()]),
  'ai.director': z.tuple([str(4000).min(5), id.nullable()]),
  'ai.launchPlan': z.tuple([id, z.array(str(1000)).max(10), z.string().max(500)]),
  'ai.branding': z.tuple([id, z.object({ businessName: str(120).min(1), industry: str(120), description: str(2000), audience: str(1000), allowNameSuggestions: z.boolean() })]),
  'ai.getBranding': z.tuple([id]),
  'ai.contentPlan': z.tuple([id, z.object({ language: lang, count: z.number().int().min(1).max(30), focus: str(500) })]),
  'ai.adCopy': z.tuple([str(2000).min(3), lang, z.number().int().min(1).max(8)]),
  'campaigns.list': z.tuple([]),
  'campaigns.sync': z.tuple([id]),
  'campaigns.create': z.tuple([z.object({ adAccountAssetId: id, name: str(200).min(1), objective: z.enum(ads.OBJECTIVES.map((o) => o.value) as [ads.Objective, ...ads.Objective[]]), specialAdCategories: z.array(z.enum(ads.SPECIAL_AD_CATEGORIES)), dailyBudget: z.number().positive().optional() })]),
  'campaigns.setStatus': z.tuple([id, z.enum(['ACTIVE', 'PAUSED'])]),
  'campaigns.syncInsights': z.tuple([id]),
  'campaigns.architecture': z.tuple([z.object({ dailyBudget: z.number().min(0), expectedCostPerResult: z.number().min(0), creativesAvailable: z.number().int().min(0), segmentsRequested: z.number().int().min(1), objectives: z.number().int().min(1) })]),
  'campaigns.searchLocations': z.tuple([id, str(100).min(2)]),
  'campaigns.searchInterests': z.tuple([id, str(100).min(2)]),
  'campaigns.compare': z.tuple([variant(), variant()]),
  'optimizer.preview': z.tuple([]),
  'tasks.list': z.tuple([z.array(z.enum(TASK_STATUSES)).optional()]),
  'tasks.logs': z.tuple([id]),
  'tasks.approve': z.tuple([id]),
  'tasks.cancel': z.tuple([id]),
  'tasks.retry': z.tuple([id]),
  'tasks.counts': z.tuple([]),
  'automation.state': z.tuple([]),
  'automation.start': z.tuple([]),
  'automation.pause': z.tuple([]),
  'automation.resume': z.tuple([]),
  'automation.stop': z.tuple([]),
  'notifications.list': z.tuple([]),
  'notifications.markRead': z.tuple([id.optional()]),
  'audit.list': z.tuple([str(100)]),
  'memory.list': z.tuple([id]),
  'verification.list': z.tuple([]),
  'leads.add': z.tuple([z.object({ assetId: id, channel: str(40), quality: z.enum(['qualified', 'unqualified', 'unknown']), campaignMetaId: str(64).optional(), note: str(500).optional(), converted: z.boolean().optional(), value: z.number().min(0).optional() })]),
  'leads.list': z.tuple([id.optional()]),
  'security.backup': z.tuple([]),
  'security.listBackups': z.tuple([]),
  'security.restore': z.tuple([z.string().regex(/^backup-[\w-]+\.db$/)]),
};

function variant() {
  return z.object({ id: str(64), name: str(120), impressions: z.number().int().min(0), clicks: z.number().int().min(0), results: z.number().int().min(0), spend: z.number().min(0) });
}

export interface ElectronBits {
  openExternal: (url: string) => Promise<void>;
  pickImage: () => Promise<string | null>;
  version: string;
  dataDir: string;
  relaunch: () => void;
}

type Impl = { [K in ApiChannel]: (...args: Parameters<Api[K]>) => ReturnType<Api[K]> };

export function buildHandlers(ctx: AppContext, el: ElectronBits): Impl {
  const SENSITIVE = /(religio|נטייה|sexual|lgbt|health|בריאות|ethnic|political|פוליטי|race)/i;
  return {
    'app.status': async () => {
      const st = await ctx.settings.get();
      const secrets = await ctx.settings.secretStatus();
      return {
        metaConfigured: !!st.meta.appId, aiConfigured: st.ai.textProvider === 'anthropic' && secrets.anthropic_api_key,
        encryptionAvailable: ctx.cipher.isAvailable(), imageConfigured: false, videoConfigured: false,
        version: el.version, dataDir: el.dataDir, graphVersion: st.meta.graphVersion,
      };
    },
    'app.openExternal': (url) => el.openExternal(url),
    'app.pickImage': () => el.pickImage(),

    'settings.get': () => ctx.settings.get(),
    'settings.update': async (patch) => { const r = await ctx.settings.update(patch); await ctx.audit.log('settings.update', { actor: 'user', details: { keys: Object.keys(patch) } }); return r; },
    'settings.setSecret': async (name, value) => { await ctx.settings.setSecret(name, value); await ctx.audit.log('settings.secret', { actor: 'user', target: name, details: { set: !!value } }); },
    'settings.secretStatus': () => ctx.settings.secretStatus(),

    'users.list': async () => (await ctx.connections.listUsers()).map((u) => ({ id: u.id, displayName: u.displayName, role: u.role })),
    'users.add': async (n) => ({ id: (await ctx.connections.addUser(n)).id }),

    'meta.connect': (userId, extra) => ctx.connections.connect(userId, extra),
    'meta.cancel': async () => ctx.connections.cancelLogin(),
    'meta.rediscover': (cid) => ctx.connections.rediscover(cid),
    'meta.addAssets': (cid, picks) => ctx.connections.addAssets(cid, picks),
    'meta.disconnect': (cid, revoke) => ctx.connections.disconnect(cid, revoke),
    'meta.connections': () => ctx.connections.listConnections(),
    'meta.permissionsCatalog': async () => PERMISSIONS,
    'meta.capabilities': async () => CAPABILITIES,
    'meta.updatePageInfo': async (assetId, info) => {
      const { asset, pageToken } = await ctx.connections.tokenForAsset(assetId);
      if (asset.type !== 'facebook_page' || !pageToken) throw new Error('נדרש דף פייסבוק עם Page Token');
      await (await ctx.connections.graph()).post(asset.metaId, { token: pageToken, body: info });
      await ctx.db.update(s.facebookPages).set(info).where(eq(s.facebookPages.assetId, assetId));
      await ctx.audit.log('page.update_info', { actor: 'user', target: `asset:${assetId}`, details: info });
    },

    'assets.list': () => ctx.connections.listAssets(),
    'assets.remove': (ids) => ctx.connections.removeAssets(ids),
    'assets.health': (aid) => ctx.health.check(aid),
    'assets.healthLatest': (aid) => ctx.health.latest(aid),
    'assets.healthBulk': async (ids) => {
      for (const a of ids) await ctx.tasks.enqueue({ type: 'health_check', label: `בדיקת תקינות לנכס ${a}`, assetId: a, payload: { assetId: a }, dedupeKey: `health:${a}`, maxAttempts: 3 });
      return ids.length;
    },

    'dashboard.stats': () => ctx.dashboard.stats(),
    'analytics.series': (p) => ctx.dashboard.series(p) as never,
    'analytics.regions': (a) => ctx.dashboard.regions(a) as never,
    'analytics.ads': (a) => ctx.dashboard.ads(a) as never,

    'content.list': (a) => ctx.content.list(a),
    'content.create': (i) => ctx.content.create(i),
    'content.update': (cid, patch) => ctx.content.update(cid, patch),
    'content.remove': (cid) => ctx.content.remove(cid),
    'content.schedule': async (cid, aid, when, approved) => {
      const r = await ctx.content.schedule(cid, aid, new Date(when), approved);
      return { taskId: r.task.id, verdict: r.decision.verdict, reason: r.decision.reason };
    },
    'content.check': async (text, headline, platform) => checkCompliance({ text, headline, platform }),

    'ai.director': (idea, aid) => ctx.ai.direct(idea, aid),
    'ai.launchPlan': async (draftId, imagePaths, link) => {
      const t = await ctx.tasks.enqueue({ type: 'launch_plan', label: `השקת תוכנית AI #${draftId}`, payload: { campaignDraftId: draftId, imagePaths, link, approved: true }, dedupeKey: `launch:${draftId}`, maxAttempts: 4, requiredPermissions: ['ads_management'] });
      await ctx.audit.log('director.launch', { actor: 'user', target: `draft:${draftId}` });
      return { taskId: t.id };
    },
    'ai.branding': (aid, input) => ctx.ai.branding(aid, input),
    'ai.getBranding': (aid) => ctx.ai.getBranding(aid),
    'ai.contentPlan': (aid, opts) => ctx.ai.contentPlan(aid, opts),
    'ai.adCopy': (brief, l, n) => ctx.ai.adCopy(brief, l, n),

    'campaigns.list': () => ctx.campaigns.list(),
    'campaigns.sync': (aid) => ctx.campaigns.sync(aid),
    'campaigns.create': (i) => ctx.campaigns.create({ ...i, objective: i.objective as ads.Objective }),
    'campaigns.setStatus': async (cid, st) => {
      const r = await ctx.campaigns.setStatus(cid, st, false);
      return { applied: r.applied, reason: r.decision.reason, taskId: 'taskId' in r ? r.taskId : undefined };
    },
    'campaigns.syncInsights': (aid) => ctx.campaigns.syncInsights(aid),
    'campaigns.architecture': async (i) => recommendArchitecture({ ...i, costFromHistory: false }),
    'campaigns.searchLocations': async (aid, q) => {
      const { token } = await ctx.connections.tokenForAsset(aid);
      return ads.searchLocations(await ctx.connections.graph(), token, q);
    },
    'campaigns.searchInterests': async (aid, q) => {
      const { token } = await ctx.connections.tokenForAsset(aid);
      const list = await ads.searchInterests(await ctx.connections.graph(), token, q);
      return list.map((i) => ({ ...i, sensitive: SENSITIVE.test(`${i.name} ${(i.path ?? []).join(' ')}`) }));
    },
    'campaigns.compare': async (a, b) => compareVariants(a, b),
    'optimizer.preview': async () => recommend(await ctx.optimizerInput(), (await ctx.settings.get()).guardrails),

    'tasks.list': (st) => ctx.tasks.list(300, st),
    'tasks.logs': async (tid) => (await ctx.tasks.logs(tid)).map((l) => ({ at: l.at, level: l.level, message: l.message })),
    'tasks.approve': async (tid) => { await ctx.tasks.approve(tid); await ctx.audit.log('task.approve', { actor: 'user', target: `task:${tid}` }); },
    'tasks.cancel': async (tid) => { await ctx.tasks.cancel(tid); await ctx.audit.log('task.cancel', { actor: 'user', target: `task:${tid}` }); },
    'tasks.retry': (tid) => ctx.tasks.retryNow(tid),
    'tasks.counts': () => ctx.tasks.counts(),

    'automation.state': () => ctx.automation.state(),
    'automation.start': () => ctx.automation.start(),
    'automation.pause': () => ctx.automation.pause(),
    'automation.resume': () => ctx.automation.resume(),
    'automation.stop': () => ctx.automation.stop(),

    'notifications.list': () => ctx.notifications.list(),
    'notifications.markRead': (nid) => ctx.notifications.markRead(nid),
    'audit.list': (q) => ctx.audit.list(300, q),
    'memory.list': async (aid) => (await ctx.db.select().from(s.marketingMemory).where(eq(s.marketingMemory.assetId, aid)).orderBy(desc(s.marketingMemory.id)).limit(200))
      .map((m) => ({ id: m.id, kind: m.kind, subject: m.subject, insight: m.insight, createdAt: m.createdAt })),
    'verification.list': async () => (await ctx.db.select({ v: s.verificationRequests, a: s.assets }).from(s.verificationRequests).innerJoin(s.assets, eq(s.assets.id, s.verificationRequests.assetId)))
      .map(({ v, a }) => ({ id: v.id, assetId: v.assetId, assetName: a.name, kind: v.kind, status: v.status, requiredActions: v.requiredActions, updatedAt: v.updatedAt })),
    'leads.add': async (i) => {
      const [r] = await ctx.db.insert(s.leadRecords).values({ ...i, receivedAt: new Date().toISOString(), converted: i.converted ?? false }).returning();
      return r.id;
    },
    'leads.list': async (aid) => (await ctx.db.select().from(s.leadRecords).where(aid ? eq(s.leadRecords.assetId, aid) : undefined).orderBy(desc(s.leadRecords.id)).limit(500))
      .map((l) => ({ id: l.id, assetId: l.assetId, channel: l.channel, quality: l.quality, receivedAt: l.receivedAt, converted: l.converted, note: l.note, campaignMetaId: l.campaignMetaId })),

    'security.backup': async () => {
      const f = await backupDatabase(ctx.database.raw, ctx.paths.backupDir, (await ctx.settings.get()).security.backupKeep);
      await ctx.audit.log('security.backup', { actor: 'user' });
      return f;
    },
    'security.listBackups': async () => listBackups(ctx.paths.backupDir),
    'security.restore': async (file) => {
      await ctx.audit.log('security.restore', { actor: 'user', target: file });
      await ctx.tasks.stop();
      ctx.database.close();
      restoreDatabase(join(ctx.paths.backupDir, file), ctx.paths.dbFile);
      el.relaunch();
    },
  };
}

export class ValidationError extends Error {}

/** Validates the arguments for a channel and calls its implementation. */
export async function dispatch(impl: Impl, channel: string, args: unknown[]): Promise<unknown> {
  if (!(channel in schemas)) throw new ValidationError(`ערוץ לא מוכר: ${channel}`);
  const schema = schemas[channel as ApiChannel];
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw new ValidationError(`קלט לא תקין: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const fn = impl[channel as ApiChannel] as (...a: unknown[]) => Promise<unknown>;
  return fn(...(parsed.data as unknown[]));
}
