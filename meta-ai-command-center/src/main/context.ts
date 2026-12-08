// Composition root: builds every service once and registers the task handlers.
import { join } from 'node:path';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { openDatabase, type Database } from './db/client';
import { runMigrations } from './db/migrate';
import { backupDatabase } from './db/backup';
import * as s from './db/schema';
import type { Cipher } from './security/cipher';
import type { FetchLike } from './meta/graph-client';
import { AuditLog } from './services/audit';
import { Notifications } from './services/notifications';
import { SettingsService } from './services/settings';
import { ConnectionService } from './services/connections';
import { CampaignService, ContentService, DashboardService, HealthService } from './services/operations';
import { AIServices } from './services/ai-services';
import { PermanentError, TaskManager, WaitError } from './tasks/task-manager';
import * as ads from './meta/ads';
import { recommend, type AdSetPerformance } from './intelligence/optimizer';
import { evaluate } from './autopilot/guardrails';
import type { AutomationState, MarketingPlan } from '@shared/types';

export interface ContextOptions {
  dbFile: string;
  migrationsDir: string;
  backupDir: string;
  cipher: Cipher;
  fetchImpl?: FetchLike;
  openExternal?: (url: string) => Promise<void>;
}

export type AppContext = Awaited<ReturnType<typeof createContext>>;

export async function createContext(o: ContextOptions) {
  const database: Database = openDatabase(o.dbFile);
  runMigrations(database.raw, o.migrationsDir);
  const db = database.db;
  const fetchImpl = o.fetchImpl ?? fetch;
  const audit = new AuditLog(db);
  const notifications = new Notifications(db);
  const settings = new SettingsService(db, o.cipher);
  const tasks = new TaskManager(db);
  const connections = new ConnectionService(db, o.cipher, settings, audit, notifications, fetchImpl, o.openExternal ?? (async () => undefined));
  const health = new HealthService(db, connections, notifications, audit);
  const content = new ContentService(db, connections, tasks, settings, audit, notifications);
  const campaigns = new CampaignService(db, connections, settings, audit, notifications, tasks);
  const dashboard = new DashboardService(db, settings);
  const ai = new AIServices(db, settings, audit, content);
  await connections.ensureDefaultUser();

  // ---------------- automation controller ----------------
  // Jobs created by the automation carry origin 'automation' and run only while it is RUNNING.
  // Jobs the user started (scheduled posts, approvals, manual checks) always run.
  const AUTO = { origin: 'automation' } as const;
  const automation = {
    async state(): Promise<AutomationState> {
      const row = await db.select().from(s.settings).where(eq(s.settings.key, 'automation_state')).get();
      return (row?.value as AutomationState) ?? 'STOPPED';
    },
    running: false,
    async setState(v: AutomationState) {
      this.running = v === 'RUNNING';
      if (this.running) void tasks.tick();
      await db.insert(s.settings).values({ key: 'automation_state', value: v }).onConflictDoUpdate({ target: s.settings.key, set: { value: v } });
      await audit.log(`automation.${v.toLowerCase()}`, { actor: 'user' });
    },
    async start() {
      const st = await settings.get();
      const every = Math.max(30, st.guardrails.checkIntervalMinutes);
      await tasks.enqueue({ type: 'token_watch', label: 'בדיקת תוקף הרשאות', dedupeKey: 'rec:token_watch', repeatMinutes: 720, payload: AUTO });
      await tasks.enqueue({ type: 'health_all', label: 'בדיקות תקינות לכל הנכסים', dedupeKey: 'rec:health_all', repeatMinutes: 360, payload: AUTO });
      await tasks.enqueue({ type: 'insights_all', label: 'עדכון נתוני ביצועים', dedupeKey: 'rec:insights_all', repeatMinutes: every, payload: AUTO });
      await tasks.enqueue({ type: 'optimize', label: 'אופטימיזציה', dedupeKey: 'rec:optimize', repeatMinutes: every, runAt: new Date(Date.now() + 10 * 60_000), payload: AUTO });
      if (st.security.autoBackup) await tasks.enqueue({ type: 'backup', label: 'גיבוי מסד נתונים', dedupeKey: 'rec:backup', repeatMinutes: 1440, payload: AUTO });
      await this.setState('RUNNING');
    },
    async pause() { await this.setState('PAUSED'); },
    async resume() { await this.setState('RUNNING'); },
    async stop() {
      const recurring = await db.select().from(s.automationJobs).where(and(sql`dedupe_key LIKE 'rec:%'`, inArray(s.automationJobs.status, ['PENDING', 'RETRYING', 'WAITING_FOR_META'])));
      for (const j of recurring) await tasks.cancel(j.id);
      await this.setState('STOPPED');
    },
  };

  // ---------------- task handlers ----------------
  tasks.register('publish_post', async (ctx) => {
    const p = ctx.payload as { contentItemId: number; assetId: number; scheduleAt: string; native: boolean; approved?: boolean };
    if (!p.approved) throw new WaitError('WAITING_FOR_USER', 'הפרסום ממתין לאישור');
    try {
      return await content.publishJob(p, ctx.checkpoint, ctx.payload);
    } catch (err) {
      if (!(err instanceof WaitError) && (err instanceof PermanentError || ctx.job.attempts >= ctx.job.maxAttempts)) {
        await content.markFailed(p.contentItemId, p.assetId, (err as Error).message);
      }
      throw err;
    }
  });

  tasks.register('campaign_status', async (ctx) => {
    const p = ctx.payload as { campaignId: number; status: 'ACTIVE' | 'PAUSED'; approved?: boolean };
    if (!p.approved) throw new WaitError('WAITING_FOR_USER', 'ממתין לאישור');
    const r = await campaigns.setStatus(p.campaignId, p.status, true);
    if (!r.applied) throw new PermanentError(r.decision.reason);
    return r;
  });

  tasks.register('health_check', async (ctx) => health.check((ctx.payload as { assetId: number }).assetId));
  tasks.register('health_all', async (ctx) => {
    const list = await db.select({ id: s.assets.id }).from(s.assets);
    for (const [i, a] of list.entries()) {
      await tasks.enqueue({ type: 'health_check', label: `בדיקת תקינות לנכס ${a.id}`, assetId: a.id, payload: { assetId: a.id, ...AUTO }, dedupeKey: `health:${a.id}`, maxAttempts: 3 });
      await ctx.progress(((i + 1) / list.length) * 100);
    }
    return { queued: list.length };
  });
  tasks.register('token_watch', async () => connections.watchTokens());
  tasks.register('insights_sync', async (ctx) => campaigns.syncInsights((ctx.payload as { assetId: number }).assetId, 30));
  tasks.register('insights_all', async () => {
    const accounts = await db.select({ id: s.assets.id }).from(s.assets).where(eq(s.assets.type, 'ad_account'));
    for (const a of accounts) {
      await tasks.enqueue({ type: 'campaign_sync', label: `סנכרון קמפיינים ${a.id}`, assetId: a.id, payload: { assetId: a.id, ...AUTO }, dedupeKey: `csync:${a.id}`, maxAttempts: 4 });
      await tasks.enqueue({ type: 'insights_sync', label: `נתוני ביצועים ${a.id}`, assetId: a.id, payload: { assetId: a.id, ...AUTO }, dedupeKey: `insights:${a.id}`, maxAttempts: 4 });
    }
    return { accounts: accounts.length };
  });
  tasks.register('campaign_sync', async (ctx) => campaigns.sync((ctx.payload as { assetId: number }).assetId));
  tasks.register('backup', async () => {
    const st = await settings.get();
    return { file: await backupDatabase(database.raw, o.backupDir, st.security.backupKeep) };
  });

  /** Optimizer: reads ad-level insights, recommends, and acts only within guardrails and mode. */
  tasks.register('optimize', async (ctx) => {
    const st = await settings.get();
    const perf = await optimizerInput();
    const recs = recommend(perf, st.guardrails);
    let executed = 0;
    let queued = 0;
    for (const r of recs) {
      if (r.action === 'hold') continue;
      await ctx.log(`${r.objectName}: ${r.reason}`);
      if (r.action !== 'pause' && r.action !== 'increase_budget' && r.action !== 'decrease_budget') {
        await notifications.push('performance_drop', 'warning', `המלצה: ${r.objectName}`, r.reason);
        continue;
      }
      const spend = await campaignSpendContext();
      const decision = evaluate(st.automationMode, st.guardrails, {
        kind: r.action === 'pause' ? 'pause' : 'set_budget', currentBudget: perf.find((p) => p.metaId === r.objectId)?.dailyBudget ?? null,
        newBudget: r.newBudget ?? null, hoursSinceLastChange: perf.find((p) => p.metaId === r.objectId)?.hoursSinceLastChange ?? null, ...spend,
      });
      await audit.log('optimizer.decision', { target: r.objectId, details: { recommendation: r, decision } });
      if (decision.verdict === 'allow') {
        await tasks.enqueue({ type: 'apply_optimization', label: `אופטימיזציה: ${r.objectName}`, payload: { ...r, approved: true, ...AUTO }, dedupeKey: `opt:${r.objectId}:${r.action}` });
        executed++;
      } else if (decision.verdict === 'needs_approval') {
        await tasks.enqueue({ type: 'apply_optimization', label: `המלצה לאישור: ${r.objectName} – ${r.reason}`, payload: { ...r }, dedupeKey: `opt:${r.objectId}:${r.action}`, needsApproval: true });
        queued++;
      }
    }
    return { recommendations: recs.length, executed, awaitingApproval: queued };
  });

  tasks.register('apply_optimization', async (ctx) => {
    const r = ctx.payload as { objectId: string; action: string; newBudget?: number; approved?: boolean };
    if (!r.approved) throw new WaitError('WAITING_FOR_USER', 'ממתין לאישור');
    const adSet = await db.select({ a: s.adSets, c: s.campaigns }).from(s.adSets).innerJoin(s.campaigns, eq(s.campaigns.id, s.adSets.campaignId)).where(eq(s.adSets.metaId, r.objectId)).get();
    if (!adSet) throw new PermanentError('קבוצת המודעות לא נמצאה במסד הנתונים');
    const { token } = await connections.tokenForAsset(adSet.c.adAccountAssetId);
    const graph = await connections.graph();
    if (r.action === 'pause') await ads.setStatus(graph, token, r.objectId, 'PAUSED');
    else if (r.newBudget) await ads.setDailyBudget(graph, token, r.objectId, r.newBudget);
    const real = await ads.readStatus(graph, token, r.objectId);
    await db.update(s.adSets).set({ lastChangedAt: new Date().toISOString(), effectiveStatus: real.effective_status, ...(r.newBudget ? { dailyBudget: r.newBudget } : {}), ...(r.action === 'pause' ? { requestedStatus: 'PAUSED' } : {}) }).where(eq(s.adSets.id, adSet.a.id));
    await db.insert(s.marketingMemory).values({ assetId: adSet.c.adAccountAssetId, kind: 'optimization', subject: r.objectId, insight: `${r.action}${r.newBudget ? ` → ${r.newBudget}` : ''}`, evidence: ctx.payload });
    await audit.log('optimizer.applied', { target: r.objectId, details: { action: r.action, newBudget: r.newBudget, effective: real.effective_status } });
    return { effective: real.effective_status };
  });

  /**
   * Launches an approved AI plan step by step: geo → campaign → ad sets → creatives → ads, all PAUSED.
   * Each step is checkpointed so a restart resumes where it stopped. Activation is a separate guarded step.
   */
  tasks.register('launch_plan', async (ctx) => {
    const p = ctx.payload as { campaignDraftId: number; approved?: boolean; step?: number; geo?: ads.GeoTarget[]; campaignMetaId?: string; adSetIds?: string[]; creativeIds?: string[]; adIds?: string[]; imagePaths?: string[]; link?: string };
    if (!p.approved) throw new WaitError('WAITING_FOR_USER', 'השקת התוכנית ממתינה לאישור');
    const draft = await db.select().from(s.campaigns).where(eq(s.campaigns.id, p.campaignDraftId)).get();
    if (!draft) throw new PermanentError('טיוטת הקמפיין נמחקה');
    const meta = draft.planJson as { plan: MarketingPlan; pageAssetId: number; architecture: { adSetsPerCampaign: number; budgetLevel: string } };
    const plan = meta.plan;
    const { token, asset: account } = await connections.tokenForAsset(draft.adAccountAssetId);
    const page = await db.select().from(s.assets).where(eq(s.assets.id, meta.pageAssetId)).get();
    if (!page || page.type !== 'facebook_page') throw new PermanentError('התוכנית דורשת דף פייסבוק כנכס מקור');
    const graph = await connections.graph();
    const step = p.step ?? 0;

    if (step < 1) {
      const geo: ads.GeoTarget[] = [];
      const pickFirst = async (q: string, types: string[]) => (await ads.searchLocations(graph, token, q, types))[0];
      const country = await pickFirst(plan.geo.country, ['country']);
      for (const name of [...plan.geo.cities, ...plan.geo.areas]) {
        const hit = await pickFirst(name, ['city', 'neighborhood', 'region']);
        if (hit) geo.push({ kind: hit.type as ads.GeoTarget['kind'], key: hit.key, name: hit.name });
        else await ctx.log(`לא נמצא מיקום ב-Meta עבור "${name}" – דולג`, 'warn');
      }
      if (!geo.length && country) geo.push({ kind: 'country', key: (country as { country_code?: string }).country_code ?? country.key, name: country.name });
      if (!geo.length) throw new PermanentError('לא נמצאו מיקומים תקפים לפילוח');
      for (const g of geo) await db.insert(s.geographicTargets).values({ assetId: draft.adAccountAssetId, kind: g.kind, key: g.key, name: g.name });
      await ctx.checkpoint({ step: 1, geo });
      await ctx.progress(15);
    }
    const geo = (ctx.payload as typeof p).geo!;
    if (step < 2) {
      const campaignBudget = meta.architecture.budgetLevel === 'campaign' ? plan.budget.dailyBudget : undefined;
      const r = await ads.createCampaign(graph, token, { accountId: account.metaId, name: draft.name, objective: plan.objective as ads.Objective, specialAdCategories: draft.specialAdCategories, dailyBudget: campaignBudget });
      await db.update(s.campaigns).set({ metaId: r.id, requestedStatus: 'PAUSED', effectiveStatus: 'PAUSED' }).where(eq(s.campaigns.id, draft.id));
      await ctx.checkpoint({ step: 2, campaignMetaId: r.id });
      await ctx.progress(30);
    }
    const campaignMetaId = (ctx.payload as typeof p).campaignMetaId!;
    if (step < 3) {
      const n = Math.max(1, meta.architecture.adSetsPerCampaign);
      const groups: ads.GeoTarget[][] = n >= geo.length ? geo.map((g) => [g]) : [geo];
      const ids: string[] = [];
      const perSet = meta.architecture.budgetLevel === 'ad_set' ? plan.budget.dailyBudget / groups.length : undefined;
      for (const [i, grp] of groups.entries()) {
        const destination = plan.conversionChannel === 'MESSENGER' ? 'MESSENGER' : plan.conversionChannel === 'INSTAGRAM_DIRECT' ? 'INSTAGRAM_DIRECT' : 'WHATSAPP';
        const r = await ads.createMessagingAdSet(graph, token, {
          accountId: account.metaId, campaignId: campaignMetaId, name: `${draft.name} – ${grp.map((g) => g.name).join(', ')}`.slice(0, 200), pageId: page.metaId,
          destination, dailyBudget: perSet, targeting: ads.buildTargeting({ geo: grp, ageMin: plan.audience.ageMin, ageMax: plan.audience.ageMax }),
        });
        ids.push(r.id);
        await db.insert(s.adSets).values({ campaignId: draft.id, metaId: r.id, name: `סט ${i + 1}`, requestedStatus: 'PAUSED', dailyBudget: perSet ?? null, optimizationGoal: 'CONVERSATIONS', destinationType: destination, targeting: grp });
      }
      await ctx.checkpoint({ step: 3, adSetIds: ids });
      await ctx.progress(55);
    }
    const adSetIds = (ctx.payload as typeof p).adSetIds!;
    if (step < 4) {
      const ids: string[] = [];
      const creatives = plan.creatives.slice(0, Math.max(1, meta.architecture.adSetsPerCampaign ? plan.creatives.length : 1));
      for (const [i, c] of creatives.entries()) {
        const imagePath = p.imagePaths?.[i % Math.max(1, p.imagePaths?.length ?? 0)];
        let imageHash: string | undefined;
        if (imagePath) {
          const { readFile } = await import('node:fs/promises');
          imageHash = await ads.uploadAdImage(graph, token, account.metaId, await readFile(imagePath), imagePath.split(/[\\/]/).pop()!);
        }
        const r = await ads.createLinkCreative(graph, token, {
          accountId: account.metaId, name: `${draft.name} – קריאייטיב ${i + 1}`, pageId: page.metaId, message: c.primaryText, headline: c.headline,
          link: p.link || 'https://api.whatsapp.com/send', imageHash, cta: plan.conversionChannel === 'WHATSAPP' ? 'WHATSAPP_MESSAGE' : 'MESSAGE_PAGE',
        });
        ids.push(r.id);
        await db.insert(s.creatives).values({ adAccountAssetId: draft.adAccountAssetId, metaId: r.id, name: `קריאייטיב ${i + 1}`, headline: c.headline, primaryText: c.primaryText, cta: c.cta });
      }
      await ctx.checkpoint({ step: 4, creativeIds: ids });
      await ctx.progress(75);
    }
    const creativeIds = (ctx.payload as typeof p).creativeIds!;
    if (step < 5) {
      const ids: string[] = [];
      for (const adSetId of adSetIds) {
        const local = await db.select().from(s.adSets).where(eq(s.adSets.metaId, adSetId)).get();
        for (const creativeId of creativeIds.slice(0, Math.max(1, (meta.plan.structure.adsPerAdSet)))) {
          const r = await ads.createAd(graph, token, { accountId: account.metaId, adSetId, creativeId, name: `${draft.name} – מודעה ${ids.length + 1}` });
          ids.push(r.id);
          const cr = await db.select().from(s.creatives).where(eq(s.creatives.metaId, creativeId)).get();
          await db.insert(s.ads).values({ adSetId: local!.id, creativeId: cr?.id ?? null, metaId: r.id, name: `מודעה ${ids.length}`, requestedStatus: 'PAUSED' });
        }
      }
      await ctx.checkpoint({ step: 5, adIds: ids });
      await ctx.progress(90);
    }
    // Activation is never automatic here: it goes through the guardrails (approval in most setups).
    const activation = await campaigns.setStatus(draft.id, 'ACTIVE', false).catch((e: Error) => ({ applied: false, decision: { verdict: 'deny', reason: e.message } }));
    await notifications.push('task_completed', 'success', 'הקמפיין נוצר ב-Meta (מושהה)', `"${draft.name}" נוצר עם ${adSetIds.length} קבוצות מודעות. הפעלה: ${activation.decision.reason}`, draft.adAccountAssetId);
    return { campaignMetaId, adSets: adSetIds.length, ads: ((ctx.payload as typeof p).adIds ?? []).length, activation };
  });

  async function optimizerInput(): Promise<AdSetPerformance[]> {
    const sets = await db.select().from(s.adSets).where(eq(s.adSets.requestedStatus, 'ACTIVE'));
    const out: AdSetPerformance[] = [];
    const d = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    for (const set of sets) {
      if (!set.metaId) continue;
      const adIds = (await db.select({ m: s.ads.metaId }).from(s.ads).where(eq(s.ads.adSetId, set.id))).map((x) => x.m).filter(Boolean) as string[];
      if (!adIds.length) continue;
      const sum = async (from: string, to?: string) => {
        const [r] = await db.select({ spend: sql<number>`coalesce(sum(spend),0)`, impressions: sql<number>`coalesce(sum(impressions),0)`, clicks: sql<number>`coalesce(sum(clicks),0)`, results: sql<number>`coalesce(sum(messages)+sum(leads),0)` })
          .from(s.analytics).where(and(eq(s.analytics.level, 'ad'), inArray(s.analytics.objectMetaId, adIds), gte(s.analytics.date, from), to ? sql`date < ${to}` : undefined));
        return { spend: Number(r.spend), impressions: Number(r.impressions), clicks: Number(r.clicks), results: Number(r.results) };
      };
      out.push({
        metaId: set.metaId, name: set.name, dailyBudget: set.dailyBudget,
        hoursSinceLastChange: set.lastChangedAt ? (Date.now() - new Date(set.lastChangedAt).getTime()) / 3_600_000 : (Date.now() - new Date(set.createdAt).getTime()) / 3_600_000,
        last3: await sum(d(3)), prev7: await sum(d(10), d(3)), lifetime: await sum('0000'), qualifiedShare: null,
      });
    }
    return out;
  }

  async function campaignSpendContext() {
    const today = new Date().toISOString().slice(0, 10);
    const [t] = await db.select({ v: sql<number>`coalesce(sum(spend),0)` }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''), eq(s.analytics.date, today)));
    const [m] = await db.select({ v: sql<number>`coalesce(sum(spend),0)` }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''), gte(s.analytics.date, today.slice(0, 8) + '01')));
    const [a] = await db.select({ v: sql<number>`coalesce(sum(daily_budget),0)` }).from(s.campaigns).where(eq(s.campaigns.requestedStatus, 'ACTIVE'));
    return { spendToday: Number(t.v), spendMonth: Number(m.v), activeDailyBudgets: Number(a.v) };
  }

  // Startup: recover interrupted jobs and restore the automation state from before the restart.
  const recovered = await tasks.recover();
  if (recovered) await audit.log('tasks.recovered', { details: { count: recovered } });
  automation.running = (await automation.state()) === 'RUNNING';
  tasks.setGate((job) => (job.payload as { origin?: string } | null)?.origin !== 'automation' || automation.running);

  return {
    database, db, audit, notifications, settings, tasks, connections, health, content, campaigns, dashboard, ai, automation,
    optimizerInput,
    paths: { dbFile: o.dbFile, backupDir: o.backupDir, mediaDir: join(o.backupDir, '..', 'media') },
    cipher: o.cipher,
  };
}
