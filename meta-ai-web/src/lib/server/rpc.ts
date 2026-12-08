// Single RPC surface for the browser client — the web port of the desktop IPC handlers.
// One authenticated endpoint dispatches {channel, args}; ownerId comes from the Supabase session,
// never from the client, so every data access is tenant-scoped on the server.
import { z } from 'zod';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';
import { ASSET_TYPES, AUTOMATION_MODES, CONTENT_LANGUAGES, CONTENT_STATUSES, TASK_STATUSES } from '@/lib/types';
import { PERMISSIONS } from '@/lib/meta/permissions';
import { CAPABILITIES } from '@/lib/meta/capabilities';
import { checkCompliance } from '@/lib/compliance/engine';
import { recommendArchitecture } from '@/lib/intelligence/architecture';
import { compareVariants } from '@/lib/intelligence/creative-testing';
import { recommend } from '@/lib/intelligence/optimizer';
import * as ads from '@/lib/meta/ads';
import { graph } from './graph';
import { integrationStatus, META, APP_URL } from './env';
import { tokenForAsset } from './tokens';
import { assertOwnsAsset, ownedAssetIds } from './scope';
import { audit, listAudit } from './audit';
import { listNotifications, markNotificationsRead } from './notifications';
import { getSettings, updateSettings } from './settings';
import { listConnections, listAssets, rediscover, addAssets, removeAssets, disconnect } from './connections';
import {
  checkHealth, latestHealth, healthBulk, listContent, createContent, updateContent, removeContent, scheduleContent,
  listCampaigns, syncCampaigns, createCampaign, setCampaignStatus, syncInsights,
  dashboardStats, analyticsRegions, analyticsAds, analyticsSeries,
} from './operations';
import { director, launchPlan, branding, getBranding, contentPlan, adCopy } from './ai';
import { listTasks, taskLogs, approveTask, cancelTask, retryTask, taskCounts, enqueue } from './tasks';
import { automationState, startAutomation, pauseAutomation, resumeAutomation, stopAutomation } from './automation';
import { optimizerInput } from './optimizer-input';

const id = z.number().int().positive();
const str = (max = 2000) => z.string().max(max);
const lang = z.enum(CONTENT_LANGUAGES);
const SENSITIVE = /(religio|נטייה|sexual|lgbt|health|בריאות|ethnic|political|פוליטי|race)/i;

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
  meta: z.object({ graphVersion: z.string().regex(/^v\d+\.\d+$/), loginConfigId: z.string().regex(/^(\d{5,25})?$/) }).partial(),
  ai: z.object({ textProvider: z.enum(['anthropic', 'none']), textModel: z.string().regex(/^[a-z0-9.-]{3,60}$/) }).partial(),
  security: z.object({ autoBackup: z.boolean(), backupKeep: z.number().int().min(1).max(100) }).partial(),
  demoData: z.boolean(),
}).partial().strict();

function variant() {
  return z.object({ id: str(64), name: str(120), impressions: z.number().int().min(0), clicks: z.number().int().min(0), results: z.number().int().min(0), spend: z.number().min(0) });
}

export type Channel = keyof typeof schemas;

const schemas = {
  'app.status': z.tuple([]),
  'app.openExternal': z.tuple([z.string().regex(/^https:\/\/([a-z0-9-]+\.)*(facebook\.com|meta\.com|instagram\.com|whatsapp\.com|anthropic\.com|claude\.com)(\/|$)/i, 'מותר לפתוח רק קישורים של Meta ו-Anthropic')]),
  'settings.get': z.tuple([]),
  'settings.update': z.tuple([settingsPatch]),
  'settings.secretStatus': z.tuple([]),
  'settings.setSecret': z.tuple([z.enum(['anthropic_api_key', 'image_api_key', 'relay_client_key']), str(500)]),
  'users.list': z.tuple([]),
  'users.add': z.tuple([str(80).min(1)]),
  'security.backup': z.tuple([]),
  'security.listBackups': z.tuple([]),
  'security.restore': z.tuple([z.string().max(200)]),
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
} satisfies Record<string, z.ZodTypeAny>;

export class ValidationError extends Error {}

type Ctx = { ownerId: string; email: string };

function buildImpl(ctx: Ctx): Record<Channel, (...a: any[]) => Promise<unknown> | unknown> {
  const o = ctx.ownerId;
  return {
    'app.status': async () => { const st = await getSettings(o); return { ...integrationStatus(), version: 'web', dataDir: 'supabase', graphVersion: st.meta.graphVersion }; },
    'app.openExternal': (url: string) => ({ url }),

    'settings.get': () => getSettings(o),
    'settings.update': async (patch: any) => { const r = await updateSettings(o, patch); await audit(o, 'settings.update', { actor: o, details: { keys: Object.keys(patch) } }); return r; },
    'settings.secretStatus': () => ({ anthropic_api_key: integrationStatus().aiConfigured, image_api_key: false, relay_client_key: false }),
    'settings.setSecret': () => { throw new Error('מפתחות ה-API מנוהלים בצד השרת (הגדרות הסביבה ב-Vercel) ולא נשמרים לכל משתמש'); },

    'users.list': () => [{ id: 1, displayName: ctx.email, role: 'owner' }],
    'users.add': () => { throw new Error('הוספת משתמשים מתבצעת דרך מסך ההרשמה של המערכת'); },

    'security.backup': () => { throw new Error('הגיבוי מנוהל אוטומטית על ידי Supabase (Point-in-Time Recovery)'); },
    'security.listBackups': async () => [] as string[],
    'security.restore': () => { throw new Error('שחזור מסד הנתונים מתבצע מלוח הבקרה של Supabase'); },

    'meta.connect': async (_userId: number, extra: string[]) => {
      const q = new URLSearchParams(); if (extra?.length) q.set('scopes', extra.join(','));
      return { url: `${APP_URL}/api/meta/login${q.toString() ? `?${q}` : ''}` };
    },
    'meta.cancel': async () => undefined,
    'meta.rediscover': (cid: number) => rediscover(o, cid),
    'meta.addAssets': (cid: number, picks: any[]) => addAssets(o, cid, picks),
    'meta.disconnect': (cid: number, revoke: boolean) => disconnect(o, cid, revoke),
    'meta.connections': () => listConnections(o),
    'meta.permissionsCatalog': async () => PERMISSIONS,
    'meta.capabilities': async () => CAPABILITIES,
    'meta.updatePageInfo': async (assetId: number, info: Record<string, string>) => {
      const { asset, pageToken } = await tokenForAsset(o, assetId);
      if (asset.type !== 'facebook_page' || !pageToken) throw new Error('נדרש דף פייסבוק עם Page Token');
      await graph().post(asset.metaId, { token: pageToken, body: info });
      await db.update(s.facebookPages).set(info).where(eq(s.facebookPages.assetId, assetId));
      await audit(o, 'page.update_info', { actor: o, target: `asset:${assetId}`, details: info });
    },

    'assets.list': () => listAssets(o),
    'assets.remove': (ids: number[]) => removeAssets(o, ids),
    'assets.health': (aid: number) => checkHealth(o, aid),
    'assets.healthLatest': (aid: number) => latestHealth(o, aid),
    'assets.healthBulk': async (ids: number[]) => {
      for (const a of ids) { await assertOwnsAsset(o, a); await enqueue(o, { type: 'health_check', label: `בדיקת תקינות לנכס ${a}`, assetId: a, payload: { assetId: a }, dedupeKey: `health:${a}`, maxAttempts: 3 }); }
      return ids.length;
    },

    'dashboard.stats': () => dashboardStats(o),
    'analytics.series': (p: 'day' | 'week' | 'month') => analyticsSeries(o, p),
    'analytics.regions': (a?: number) => analyticsRegions(o, a),
    'analytics.ads': (a?: number) => analyticsAds(o, a),

    'content.list': (a?: number) => listContent(o, a),
    'content.create': (i: any) => createContent(o, i),
    'content.update': (cid: number, patch: any) => updateContent(o, cid, patch),
    'content.remove': (cid: number) => removeContent(o, cid),
    'content.schedule': async (cid: number, aid: number, when: string, approved: boolean) => {
      const r = await scheduleContent(o, cid, aid, new Date(when), approved);
      return { taskId: r.task.id, verdict: r.decision.verdict, reason: r.decision.reason };
    },
    'content.check': async (text: string, headline?: string, platform: 'facebook_post' | 'instagram_post' | 'ad' = 'facebook_post') => checkCompliance({ text, headline, platform }),

    'ai.director': (idea: string, aid: number | null) => director(o, idea, aid),
    'ai.launchPlan': async (draftId: number, imageUrls: string[], link: string) => {
      const t = await launchPlan(o, draftId, imageUrls, link);
      await audit(o, 'director.launch', { actor: o, target: `draft:${draftId}` });
      return t;
    },
    'ai.branding': (aid: number, input: any) => branding(o, aid, input),
    'ai.getBranding': (aid: number) => getBranding(o, aid),
    'ai.contentPlan': (aid: number, opts: any) => contentPlan(o, aid, opts),
    'ai.adCopy': (brief: string, l: any, n: number) => adCopy(l, brief, n),

    'campaigns.list': () => listCampaigns(o),
    'campaigns.sync': (aid: number) => syncCampaigns(o, aid),
    'campaigns.create': (i: any) => createCampaign(o, { ...i, objective: i.objective as ads.Objective }),
    'campaigns.setStatus': async (cid: number, st: 'ACTIVE' | 'PAUSED') => {
      const r = await setCampaignStatus(o, cid, st, false);
      return { applied: r.applied, reason: r.decision.reason, taskId: 'taskId' in r ? (r as any).taskId : undefined };
    },
    'campaigns.syncInsights': (aid: number) => syncInsights(o, aid),
    'campaigns.architecture': async (i: any) => recommendArchitecture({ ...i, costFromHistory: false }),
    'campaigns.searchLocations': async (aid: number, q: string) => { const { token } = await tokenForAsset(o, aid); return ads.searchLocations(graph(), token, q); },
    'campaigns.searchInterests': async (aid: number, q: string) => {
      const { token } = await tokenForAsset(o, aid);
      const list = await ads.searchInterests(graph(), token, q);
      return list.map((i) => ({ ...i, sensitive: SENSITIVE.test(`${i.name} ${(i.path ?? []).join(' ')}`) }));
    },
    'campaigns.compare': async (a: any, b: any) => compareVariants(a, b),
    'optimizer.preview': async () => recommend(await optimizerInput(o), (await getSettings(o)).guardrails),

    'tasks.list': (st?: any) => listTasks(o, st, 300),
    'tasks.logs': async (tid: number) => (await taskLogs(o, tid)).map((l: any) => ({ at: l.createdAt ?? l.at, level: l.level, message: l.message })),
    'tasks.approve': async (tid: number) => { await approveTask(o, tid); await audit(o, 'task.approve', { actor: o, target: `task:${tid}` }); },
    'tasks.cancel': async (tid: number) => { await cancelTask(o, tid); await audit(o, 'task.cancel', { actor: o, target: `task:${tid}` }); },
    'tasks.retry': (tid: number) => retryTask(o, tid),
    'tasks.counts': () => taskCounts(o),

    'automation.state': () => automationState(o),
    'automation.start': () => startAutomation(o),
    'automation.pause': () => pauseAutomation(o),
    'automation.resume': () => resumeAutomation(o),
    'automation.stop': () => stopAutomation(o),

    'notifications.list': () => listNotifications(o),
    'notifications.markRead': (nid?: number) => markNotificationsRead(o, nid),
    'audit.list': (q: string) => listAudit(o, q, 300),
    'memory.list': async (aid: number) => {
      await assertOwnsAsset(o, aid);
      return (await db.select().from(s.marketingMemory).where(eq(s.marketingMemory.assetId, aid)).orderBy(desc(s.marketingMemory.id)).limit(200))
        .map((m) => ({ id: m.id, kind: m.kind, subject: m.subject, insight: m.insight, createdAt: m.createdAt }));
    },
    'verification.list': async () => {
      const owned = await ownedAssetIds(o);
      if (!owned.length) return [];
      return (await db.select({ v: s.verificationRequests, a: s.assets }).from(s.verificationRequests).innerJoin(s.assets, eq(s.assets.id, s.verificationRequests.assetId)).where(inArray(s.verificationRequests.assetId, owned)))
        .map(({ v, a }) => ({ id: v.id, assetId: v.assetId, assetName: a.name, kind: v.kind, status: v.status, requiredActions: v.requiredActions, updatedAt: v.updatedAt }));
    },
    'leads.add': async (i: any) => {
      await assertOwnsAsset(o, i.assetId);
      const [r] = await db.insert(s.leadRecords).values({ ...i, receivedAt: new Date().toISOString(), converted: i.converted ?? false }).returning();
      return r.id;
    },
    'leads.list': async (aid?: number) => {
      const owned = await ownedAssetIds(o);
      if (!owned.length) return [];
      if (aid != null) await assertOwnsAsset(o, aid);
      return (await db.select().from(s.leadRecords).where(aid != null ? eq(s.leadRecords.assetId, aid) : inArray(s.leadRecords.assetId, owned)).orderBy(desc(s.leadRecords.id)).limit(500))
        .map((l) => ({ id: l.id, assetId: l.assetId, channel: l.channel, quality: l.quality, receivedAt: l.receivedAt, converted: l.converted, note: l.note, campaignMetaId: l.campaignMetaId }));
    },
  };
}

export async function dispatch(ctx: Ctx, channel: string, args: unknown[]): Promise<unknown> {
  if (!(channel in schemas)) throw new ValidationError(`ערוץ לא מוכר: ${channel}`);
  const schema = (schemas as Record<string, z.ZodTypeAny>)[channel];
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw new ValidationError(`קלט לא תקין: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const impl = buildImpl(ctx);
  return impl[channel as Channel](...(parsed.data as unknown[]));
}
