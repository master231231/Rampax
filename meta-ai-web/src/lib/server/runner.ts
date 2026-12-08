// Task handler map for runDueJobs — the web port of the desktop context.ts handlers.
// Stateless: checkpoint data lives in ctx.saved, image bytes are fetched from public URLs.
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';
import type { Handler } from './tasks';
import { enqueue, log as logTask, PermanentError, WaitError } from './tasks';
import { graph } from './graph';
import { tokenForAsset } from './tokens';
import { audit } from './audit';
import { notify } from './notifications';
import { getSettings } from './settings';
import { automationState } from './automation';
import { checkHealth, publishJob, setCampaignStatus, syncCampaigns, syncInsights } from './operations';
import { watchTokens } from './connections';
import { optimizerInput } from './optimizer-input';
import { recommend } from '@/lib/intelligence/optimizer';
import { evaluate } from '@/lib/guardrails';
import * as ads from '@/lib/meta/ads';
import type { MarketingPlan } from '@/lib/types';

const AUTO = { origin: 'automation' as const };
const nowIso = () => new Date().toISOString();
const setProgress = (jobId: number, p: number) => db.update(s.automationJobs).set({ progress: Math.round(p) }).where(eq(s.automationJobs.id, jobId));

async function fetchImageBytes(url: string): Promise<{ bytes: Buffer; filename: string }> {
  const res = await fetch(url);
  if (!res.ok) throw new PermanentError(`הורדת התמונה נכשלה (${res.status}) עבור ${url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const filename = (url.split('?')[0].split('/').pop() || 'image') + (/\.(jpe?g|png|webp|gif)$/i.test(url) ? '' : '.jpg');
  return { bytes, filename };
}

async function ownedAccountIds(ownerId: string): Promise<number[]> {
  const rows = await db.select({ id: s.assets.id }).from(s.assets).innerJoin(s.metaConnections, eq(s.assets.connectionId, s.metaConnections.id)).where(and(eq(s.metaConnections.ownerId, ownerId), eq(s.assets.type, 'ad_account')));
  return rows.map((r) => r.id);
}
async function ownedAssetIdsAll(ownerId: string): Promise<number[]> {
  const rows = await db.select({ id: s.assets.id }).from(s.assets).innerJoin(s.metaConnections, eq(s.assets.connectionId, s.metaConnections.id)).where(eq(s.metaConnections.ownerId, ownerId));
  return rows.map((r) => r.id);
}

async function spendContext(ownerId: string) {
  const accounts = await ownedAccountIds(ownerId);
  const today = nowIso().slice(0, 10);
  if (!accounts.length) return { spendToday: 0, spendMonth: 0, activeDailyBudgets: 0 };
  const accMetaIds = (await db.select({ m: s.assets.metaId }).from(s.assets).where(inArray(s.assets.id, accounts))).map((r) => r.m);
  const acctWhere = (extra?: ReturnType<typeof and>) => and(eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''), inArray(s.analytics.objectMetaId, accMetaIds), extra);
  const [t] = await db.select({ v: sql<number>`coalesce(sum(spend),0)` }).from(s.analytics).where(acctWhere(eq(s.analytics.date, today)));
  const [m] = await db.select({ v: sql<number>`coalesce(sum(spend),0)` }).from(s.analytics).where(acctWhere(gte(s.analytics.date, today.slice(0, 8) + '01')));
  const [a] = await db.select({ v: sql<number>`coalesce(sum(daily_budget),0)` }).from(s.campaigns).where(and(eq(s.campaigns.requestedStatus, 'ACTIVE'), inArray(s.campaigns.adAccountAssetId, accounts)));
  return { spendToday: Number(t.v), spendMonth: Number(m.v), activeDailyBudgets: Number(a.v) };
}

export const HANDLERS: Record<string, Handler> = {
  publish_post: async (ctx) => {
    const p = ctx.payload as { contentItemId: number; assetId: number; scheduleAt: string; native: boolean; approved?: boolean };
    if (!p.approved) throw new WaitError('WAITING_FOR_USER', 'הפרסום ממתין לאישור');
    try {
      return await publishJob(ctx.ownerId, p, ctx.checkpoint, ctx.saved);
    } catch (err) {
      if (!(err instanceof WaitError) && (err instanceof PermanentError || ctx.job.attempts >= ctx.job.maxAttempts)) {
        await db.update(s.contentItems).set({ status: 'FAILED', updatedAt: nowIso() }).where(eq(s.contentItems.id, p.contentItemId));
      }
      throw err;
    }
  },

  campaign_status: async (ctx) => {
    const p = ctx.payload as { campaignId: number; status: 'ACTIVE' | 'PAUSED'; approved?: boolean };
    if (!p.approved) throw new WaitError('WAITING_FOR_USER', 'ממתין לאישור');
    const r = await setCampaignStatus(ctx.ownerId, p.campaignId, p.status, true);
    if (!r.applied) throw new PermanentError(r.decision.reason);
    return r;
  },

  health_check: async (ctx) => checkHealth(ctx.ownerId, (ctx.payload as { assetId: number }).assetId),
  health_all: async (ctx) => {
    const ids = await ownedAssetIdsAll(ctx.ownerId);
    for (const [i, id] of ids.entries()) {
      await enqueue(ctx.ownerId, { type: 'health_check', label: `בדיקת תקינות לנכס ${id}`, assetId: id, payload: { assetId: id, ...AUTO }, dedupeKey: `health:${id}`, maxAttempts: 3, origin: 'automation' });
      await setProgress(ctx.job.id, ((i + 1) / Math.max(1, ids.length)) * 100);
    }
    return { queued: ids.length };
  },

  token_watch: async (ctx) => watchTokens(ctx.ownerId),

  insights_sync: async (ctx) => syncInsights(ctx.ownerId, (ctx.payload as { assetId: number }).assetId, 30),
  insights_all: async (ctx) => {
    const accounts = await ownedAccountIds(ctx.ownerId);
    for (const id of accounts) {
      await enqueue(ctx.ownerId, { type: 'campaign_sync', label: `סנכרון קמפיינים ${id}`, assetId: id, payload: { assetId: id, ...AUTO }, dedupeKey: `csync:${id}`, maxAttempts: 4, origin: 'automation' });
      await enqueue(ctx.ownerId, { type: 'insights_sync', label: `נתוני ביצועים ${id}`, assetId: id, payload: { assetId: id, ...AUTO }, dedupeKey: `insights:${id}`, maxAttempts: 4, origin: 'automation' });
    }
    return { accounts: accounts.length };
  },
  campaign_sync: async (ctx) => syncCampaigns(ctx.ownerId, (ctx.payload as { assetId: number }).assetId),

  optimize: async (ctx) => {
    const st = await getSettings(ctx.ownerId);
    const perf = await optimizerInput(ctx.ownerId);
    const recs = recommend(perf, st.guardrails);
    let executed = 0, queued = 0;
    for (const r of recs) {
      if (r.action === 'hold') continue;
      await ctx.log('info', `${r.objectName}: ${r.reason}`);
      if (r.action !== 'pause' && r.action !== 'increase_budget' && r.action !== 'decrease_budget') {
        await notify(ctx.ownerId, 'performance_drop', 'warning', `המלצה: ${r.objectName}`, r.reason);
        continue;
      }
      const spend = await spendContext(ctx.ownerId);
      const cur = perf.find((p) => p.metaId === r.objectId);
      const decision = evaluate(st.automationMode, st.guardrails, {
        kind: r.action === 'pause' ? 'pause' : 'set_budget', currentBudget: cur?.dailyBudget ?? null,
        newBudget: r.newBudget ?? null, hoursSinceLastChange: cur?.hoursSinceLastChange ?? null, ...spend,
      });
      await audit(ctx.ownerId, 'optimizer.decision', { target: r.objectId, details: { recommendation: r, decision } });
      if (decision.verdict === 'allow') {
        await enqueue(ctx.ownerId, { type: 'apply_optimization', label: `אופטימיזציה: ${r.objectName}`, payload: { ...r, approved: true, ...AUTO }, dedupeKey: `opt:${r.objectId}:${r.action}`, origin: 'automation' });
        executed++;
      } else if (decision.verdict === 'needs_approval') {
        await enqueue(ctx.ownerId, { type: 'apply_optimization', label: `המלצה לאישור: ${r.objectName} – ${r.reason}`, payload: { ...r }, dedupeKey: `opt:${r.objectId}:${r.action}`, needsApproval: true, origin: 'automation' });
        queued++;
      }
    }
    return { recommendations: recs.length, executed, awaitingApproval: queued };
  },

  apply_optimization: async (ctx) => {
    const r = ctx.payload as { objectId: string; action: string; newBudget?: number; approved?: boolean };
    if (!r.approved) throw new WaitError('WAITING_FOR_USER', 'ממתין לאישור');
    const [row] = await db.select({ a: s.adSets, c: s.campaigns }).from(s.adSets).innerJoin(s.campaigns, eq(s.campaigns.id, s.adSets.campaignId)).where(eq(s.adSets.metaId, r.objectId)).limit(1);
    if (!row) throw new PermanentError('קבוצת המודעות לא נמצאה במסד הנתונים');
    const { token } = await tokenForAsset(ctx.ownerId, row.c.adAccountAssetId);
    const g = graph();
    if (r.action === 'pause') await ads.setStatus(g, token, r.objectId, 'PAUSED');
    else if (r.newBudget) await ads.setDailyBudget(g, token, r.objectId, r.newBudget);
    const real = await ads.readStatus(g, token, r.objectId);
    await db.update(s.adSets).set({ lastChangedAt: nowIso(), effectiveStatus: real.effective_status, ...(r.newBudget ? { dailyBudget: r.newBudget } : {}), ...(r.action === 'pause' ? { requestedStatus: 'PAUSED' } : {}) }).where(eq(s.adSets.id, row.a.id));
    await db.insert(s.marketingMemory).values({ assetId: row.c.adAccountAssetId, kind: 'optimization', subject: r.objectId, insight: `${r.action}${r.newBudget ? ` → ${r.newBudget}` : ''}`, evidence: ctx.payload as Record<string, unknown> });
    await audit(ctx.ownerId, 'optimizer.applied', { target: r.objectId, details: { action: r.action, newBudget: r.newBudget, effective: real.effective_status } });
    return { effective: real.effective_status };
  },

  launch_plan: async (ctx) => {
    const p = ctx.payload as { campaignDraftId: number; approved?: boolean; imageUrls?: string[]; link?: string };
    const saved = ctx.saved as { step?: number; geo?: ads.GeoTarget[]; campaignMetaId?: string; adSetIds?: string[]; creativeIds?: string[]; adIds?: string[] };
    if (!p.approved) throw new WaitError('WAITING_FOR_USER', 'השקת התוכנית ממתינה לאישור');
    const [draft] = await db.select().from(s.campaigns).where(eq(s.campaigns.id, p.campaignDraftId)).limit(1);
    if (!draft) throw new PermanentError('טיוטת הקמפיין נמחקה');
    const meta = draft.planJson as { plan: MarketingPlan; pageAssetId: number; architecture: { adSetsPerCampaign: number; budgetLevel: string } };
    const plan = meta.plan;
    const { token, asset: account } = await tokenForAsset(ctx.ownerId, draft.adAccountAssetId);
    const [page] = await db.select().from(s.assets).where(eq(s.assets.id, meta.pageAssetId)).limit(1);
    if (!page || page.type !== 'facebook_page') throw new PermanentError('התוכנית דורשת דף פייסבוק כנכס מקור');
    const g = graph();
    const step = saved.step ?? 0;

    if (step < 1) {
      const geo: ads.GeoTarget[] = [];
      const pickFirst = async (q: string, types: string[]) => (await ads.searchLocations(g, token, q, types))[0];
      const country = await pickFirst(plan.geo.country, ['country']);
      for (const name of [...plan.geo.cities, ...plan.geo.areas]) {
        const hit = await pickFirst(name, ['city', 'neighborhood', 'region']);
        if (hit) geo.push({ kind: hit.type as ads.GeoTarget['kind'], key: hit.key, name: hit.name });
        else await ctx.log('warn', `לא נמצא מיקום ב-Meta עבור "${name}" – דולג`);
      }
      if (!geo.length && country) geo.push({ kind: 'country', key: (country as { country_code?: string }).country_code ?? country.key, name: country.name });
      if (!geo.length) throw new PermanentError('לא נמצאו מיקומים תקפים לפילוח');
      for (const gt of geo) await db.insert(s.geographicTargets).values({ assetId: draft.adAccountAssetId, kind: gt.kind, key: gt.key, name: gt.name });
      await ctx.checkpoint({ step: 1, geo }); await setProgress(ctx.job.id, 15);
      saved.step = 1; saved.geo = geo;
    }
    const geo = saved.geo!;
    if (step < 2) {
      const campaignBudget = meta.architecture.budgetLevel === 'campaign' ? plan.budget.dailyBudget : undefined;
      const r = await ads.createCampaign(g, token, { accountId: account.metaId, name: draft.name, objective: plan.objective as ads.Objective, specialAdCategories: draft.specialAdCategories, dailyBudget: campaignBudget });
      await db.update(s.campaigns).set({ metaId: r.id, requestedStatus: 'PAUSED', effectiveStatus: 'PAUSED' }).where(eq(s.campaigns.id, draft.id));
      await ctx.checkpoint({ step: 2, campaignMetaId: r.id }); await setProgress(ctx.job.id, 30);
      saved.step = 2; saved.campaignMetaId = r.id;
    }
    const campaignMetaId = saved.campaignMetaId!;
    if (step < 3) {
      const n = Math.max(1, meta.architecture.adSetsPerCampaign);
      const groups: ads.GeoTarget[][] = n >= geo.length ? geo.map((gt) => [gt]) : [geo];
      const ids: string[] = [];
      const perSet = meta.architecture.budgetLevel === 'ad_set' ? plan.budget.dailyBudget / groups.length : undefined;
      for (const [i, grp] of groups.entries()) {
        const destination = plan.conversionChannel === 'MESSENGER' ? 'MESSENGER' : plan.conversionChannel === 'INSTAGRAM_DIRECT' ? 'INSTAGRAM_DIRECT' : 'WHATSAPP';
        const r = await ads.createMessagingAdSet(g, token, {
          accountId: account.metaId, campaignId: campaignMetaId, name: `${draft.name} – ${grp.map((x) => x.name).join(', ')}`.slice(0, 200), pageId: page.metaId,
          destination, dailyBudget: perSet, targeting: ads.buildTargeting({ geo: grp, ageMin: plan.audience.ageMin, ageMax: plan.audience.ageMax }),
        });
        ids.push(r.id);
        await db.insert(s.adSets).values({ campaignId: draft.id, metaId: r.id, name: `סט ${i + 1}`, requestedStatus: 'PAUSED', dailyBudget: perSet ?? null, optimizationGoal: 'CONVERSATIONS', destinationType: destination, targeting: grp });
      }
      await ctx.checkpoint({ step: 3, adSetIds: ids }); await setProgress(ctx.job.id, 55);
      saved.step = 3; saved.adSetIds = ids;
    }
    const adSetIds = saved.adSetIds!;
    if (step < 4) {
      const ids: string[] = [];
      const creatives = plan.creatives.slice(0, Math.max(1, meta.architecture.adSetsPerCampaign ? plan.creatives.length : 1));
      for (const [i, c] of creatives.entries()) {
        const url = p.imageUrls?.[i % Math.max(1, p.imageUrls?.length ?? 0)];
        let imageHash: string | undefined;
        if (url) { const { bytes, filename } = await fetchImageBytes(url); imageHash = await ads.uploadAdImage(g, token, account.metaId, bytes, filename); }
        const r = await ads.createLinkCreative(g, token, {
          accountId: account.metaId, name: `${draft.name} – קריאייטיב ${i + 1}`, pageId: page.metaId, message: c.primaryText, headline: c.headline,
          link: p.link || 'https://api.whatsapp.com/send', imageHash, cta: plan.conversionChannel === 'WHATSAPP' ? 'WHATSAPP_MESSAGE' : 'MESSAGE_PAGE',
        });
        ids.push(r.id);
        await db.insert(s.creatives).values({ adAccountAssetId: draft.adAccountAssetId, metaId: r.id, name: `קריאייטיב ${i + 1}`, headline: c.headline, primaryText: c.primaryText, cta: c.cta });
      }
      await ctx.checkpoint({ step: 4, creativeIds: ids }); await setProgress(ctx.job.id, 75);
      saved.step = 4; saved.creativeIds = ids;
    }
    const creativeIds = saved.creativeIds!;
    if (step < 5) {
      const ids: string[] = [];
      for (const adSetId of adSetIds) {
        const [local] = await db.select().from(s.adSets).where(eq(s.adSets.metaId, adSetId)).limit(1);
        for (const creativeId of creativeIds.slice(0, Math.max(1, meta.plan.structure.adsPerAdSet))) {
          const r = await ads.createAd(g, token, { accountId: account.metaId, adSetId, creativeId, name: `${draft.name} – מודעה ${ids.length + 1}` });
          ids.push(r.id);
          const [cr] = await db.select().from(s.creatives).where(eq(s.creatives.metaId, creativeId)).limit(1);
          await db.insert(s.ads).values({ adSetId: local!.id, creativeId: cr?.id ?? null, metaId: r.id, name: `מודעה ${ids.length}`, requestedStatus: 'PAUSED' });
        }
      }
      await ctx.checkpoint({ step: 5, adIds: ids }); await setProgress(ctx.job.id, 90);
      saved.step = 5; saved.adIds = ids;
    }
    const activation = await setCampaignStatus(ctx.ownerId, draft.id, 'ACTIVE', false).catch((e: Error) => ({ applied: false, decision: { verdict: 'deny' as const, reason: e.message } }));
    await notify(ctx.ownerId, 'task_completed', 'success', 'הקמפיין נוצר ב-Meta (מושהה)', `"${draft.name}" נוצר עם ${adSetIds.length} קבוצות מודעות. הפעלה: ${activation.decision.reason}`, draft.adAccountAssetId);
    return { campaignMetaId, adSets: adSetIds.length, ads: (saved.adIds ?? []).length, activation };
  },
};

/** Gate: automation-origin jobs run only while the owner's automation is RUNNING. User jobs always run. */
export async function automationGate(job: typeof s.automationJobs.$inferSelect): Promise<boolean> {
  if (job.origin !== 'automation') return true;
  return (await automationState(job.ownerId)) === 'RUNNING';
}

export { logTask };
