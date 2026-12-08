// Health, content, campaigns, analytics and the dashboard — owner-scoped, Postgres.
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';
import type { AssetType, CampaignDto, ComplianceResult, ContentItemDto, ContentLanguage, ContentStatus, DashboardStats, HealthReport } from '@/lib/types';
import { graph } from './graph';
import { audit } from './audit';
import { notify } from './notifications';
import { tokenForAsset } from './tokens';
import { ownedAssetIds, assertOwnsAsset, grantedScopes } from './scope';
import { getSettings } from './settings';
import { enqueue, PermanentError, WaitError } from './tasks';
import { overallOf, readinessScore, runHealthChecks } from '@/lib/meta/health';
import { checkCompliance } from '@/lib/compliance/engine';
import { canScheduleOnMeta, publishPagePost, verifyPagePost } from '@/lib/meta/publishing';
import * as ads from '@/lib/meta/ads';
import { evaluate } from '@/lib/guardrails';

const nowIso = () => new Date().toISOString();
const noAssets = Symbol('none');
function scopeAsset<T>(ids: number[], col: any, assetId?: number) {
  if (assetId != null) return eq(col, assetId);
  return ids.length ? inArray(col, ids) : eq(col, -1);
}

// ---------- health ----------
export async function checkHealth(ownerId: string, assetId: number): Promise<HealthReport> {
  await assertOwnsAsset(ownerId, assetId);
  const { token, asset, pageToken } = await tokenForAsset(ownerId, assetId).catch(async () => {
    const [a] = await db.select().from(s.assets).where(eq(s.assets.id, assetId)).limit(1);
    if (!a) throw new Error('הנכס לא נמצא');
    return { token: null as unknown as string, asset: a, pageToken: null };
  });
  const [tok] = await db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, asset.connectionId), eq(s.tokens.kind, 'user'))).limit(1);
  const items = await runHealthChecks(graph(), {
    type: asset.type as AssetType, metaId: asset.metaId, userToken: token, pageToken,
    tokenExpiresAt: tok?.expiresAt ?? null, granted: await grantedScopes(asset.connectionId), pageTasks: asset.tasks,
  });
  const overall = overallOf(items); const score = readinessScore(items); const checkedAt = nowIso();
  await db.insert(s.healthChecks).values({ assetId, overall, readinessScore: score, items });
  await db.update(s.assets).set({ healthStatus: overall, readinessScore: score, updatedAt: checkedAt }).where(eq(s.assets.id, assetId));
  if (overall === 'ERROR') await notify(ownerId, 'connection_lost', 'error', `בעיה בנכס ${asset.name}`, items.filter((i) => i.status === 'ERROR').map((i) => `${i.label}: ${i.detail}`).join('\n'), assetId);
  if (asset.type === 'business_portfolio') {
    const v = items.find((i) => i.key === 'verification');
    if (v) {
      await db.delete(s.verificationRequests).where(and(eq(s.verificationRequests.assetId, assetId), eq(s.verificationRequests.kind, 'business')));
      await db.insert(s.verificationRequests).values({ assetId, kind: 'business', status: v.status === 'OK' ? 'verified' : v.status === 'UNVERIFIABLE' ? 'unknown' : 'action_needed', source: 'graph_api', requiredActions: v.status === 'OK' ? [] : [v.detail] });
    }
  }
  await audit(ownerId, 'health.check', { actor: ownerId, target: `asset:${assetId}`, details: { overall, score } });
  return { assetId, checkedAt, overall, readinessScore: score, items };
}

export async function latestHealth(ownerId: string, assetId: number): Promise<HealthReport | null> {
  await assertOwnsAsset(ownerId, assetId);
  const [r] = await db.select().from(s.healthChecks).where(eq(s.healthChecks.assetId, assetId)).orderBy(desc(s.healthChecks.id)).limit(1);
  return r ? { assetId, checkedAt: r.checkedAt, overall: r.overall as HealthReport['overall'], readinessScore: r.readinessScore, items: r.items as HealthReport['items'] } : null;
}

export async function healthBulk(ownerId: string, ids: number[]) {
  const owned = new Set(await ownedAssetIds(ownerId));
  let n = 0;
  for (const id of ids) if (owned.has(id)) { await enqueue(ownerId, { type: 'health_check', label: `בדיקת בריאות לנכס ${id}`, assetId: id, dedupeKey: `health:${id}`, requiredPermissions: [] }); n++; }
  return n;
}

// ---------- content ----------
export interface NewContent { assetId: number | null; title: string; body: string; cta?: string | null; hashtags?: string[]; language?: ContentLanguage; contentType?: string; mediaPath?: string | null; source?: string }

export async function listContent(ownerId: string, assetId?: number): Promise<ContentItemDto[]> {
  const ids = await ownedAssetIds(ownerId);
  if (assetId != null && !ids.includes(assetId)) return [];
  // content with null assetId belongs to the owner only if created by them; we store such drafts globally-less,
  // so scope: assetId in owned OR (assetId is null AND created via this owner) — we keep null drafts visible to all of the owner's views by joining through assets when present.
  const rows = await db.select({ c: s.contentItems, a: s.assets, cal: s.contentCalendar, m: s.mediaFiles })
    .from(s.contentItems)
    .leftJoin(s.assets, eq(s.assets.id, s.contentItems.assetId))
    .leftJoin(s.contentCalendar, eq(s.contentCalendar.contentItemId, s.contentItems.id))
    .leftJoin(s.mediaFiles, eq(s.mediaFiles.id, s.contentItems.mediaFileId))
    .where(assetId != null ? eq(s.contentItems.assetId, assetId) : (ids.length ? inArray(s.contentItems.assetId, ids) : undefined))
    .orderBy(desc(s.contentItems.id));
  const jobs = await db.select().from(s.publishingJobs);
  return rows.map(({ c, a, cal, m }) => {
    const job = jobs.find((j) => j.contentItemId === c.id);
    return {
      id: c.id, assetId: c.assetId, assetName: a?.name ?? null, businessName: a?.businessName ?? null, title: c.title, body: c.body,
      cta: c.cta, hashtags: c.hashtags, language: c.language as ContentLanguage, contentType: c.contentType, mediaPath: m?.path ?? null,
      status: c.status as ContentStatus, scheduledAt: cal?.scheduledAt ?? null, publishedAt: job?.publishedAt ?? null,
      metaPostId: job?.metaPostId ?? null, compliance: (c.compliance as ComplianceResult) ?? null, error: job?.error ?? null,
    };
  });
}

export async function createContent(ownerId: string, i: NewContent) {
  if (i.assetId != null) await assertOwnsAsset(ownerId, i.assetId);
  let mediaFileId: number | null = null;
  if (i.mediaPath) { const [m] = await db.insert(s.mediaFiles).values({ assetId: i.assetId, kind: 'image', path: i.mediaPath, source: 'upload' }).returning(); mediaFileId = m.id; }
  const compliance = checkCompliance({ text: `${i.body}\n${(i.hashtags ?? []).join(' ')}`, headline: i.title, platform: 'facebook_post' });
  const [row] = await db.insert(s.contentItems).values({
    assetId: i.assetId, title: i.title, body: i.body, cta: i.cta ?? null, hashtags: i.hashtags ?? [], language: i.language ?? 'he',
    contentType: i.contentType ?? 'professional', mediaFileId, compliance, source: i.source ?? 'manual',
    status: !compliance.passed || compliance.requiresHumanReview ? 'NEEDS_REVIEW' : 'DRAFT',
  }).returning();
  await audit(ownerId, 'content.create', { actor: ownerId, target: `content:${row.id}`, details: { source: i.source ?? 'manual', compliance: compliance.passed } });
  return row.id;
}

async function ownContent(ownerId: string, id: number) {
  const [c] = await db.select().from(s.contentItems).where(eq(s.contentItems.id, id)).limit(1);
  if (!c) throw new Error('התוכן לא נמצא');
  if (c.assetId != null) await assertOwnsAsset(ownerId, c.assetId);
  return c;
}

export async function updateContent(ownerId: string, id: number, patch: Partial<NewContent> & { status?: ContentStatus }) {
  const cur = await ownContent(ownerId, id);
  if (cur.status === 'PUBLISHED') throw new Error('לא ניתן לערוך תוכן שכבר פורסם');
  if (patch.assetId != null) await assertOwnsAsset(ownerId, patch.assetId);
  const body = patch.body ?? cur.body; const title = patch.title ?? cur.title;
  const compliance = checkCompliance({ text: `${body}\n${(patch.hashtags ?? cur.hashtags).join(' ')}`, headline: title, platform: 'facebook_post' });
  let status = (patch.status ?? cur.status) as ContentStatus;
  if (!compliance.passed && status === 'READY') status = 'NEEDS_REVIEW';
  await db.update(s.contentItems).set({
    title, body, cta: patch.cta ?? cur.cta, hashtags: patch.hashtags ?? cur.hashtags, assetId: patch.assetId ?? cur.assetId,
    language: patch.language ?? cur.language, contentType: patch.contentType ?? cur.contentType, compliance, status, updatedAt: nowIso(),
  }).where(eq(s.contentItems.id, id));
}

export async function removeContent(ownerId: string, id: number) {
  await ownContent(ownerId, id);
  const [job] = await db.select().from(s.publishingJobs).where(eq(s.publishingJobs.contentItemId, id)).limit(1);
  if (job?.status === 'PUBLISHED') throw new Error('תוכן שפורסם נשאר בהיסטוריה');
  await db.delete(s.contentItems).where(eq(s.contentItems.id, id));
}

export async function scheduleContent(ownerId: string, id: number, assetId: number, when: Date, approvedByUser: boolean) {
  const item = await ownContent(ownerId, id);
  await assertOwnsAsset(ownerId, assetId);
  const [asset] = await db.select().from(s.assets).where(eq(s.assets.id, assetId)).limit(1);
  if (asset?.type !== 'facebook_page') throw new Error('פרסום אוטומטי נתמך כרגע לדפי פייסבוק בלבד');
  const compliance = item.compliance as ComplianceResult | null;
  if (compliance && !compliance.passed) throw new Error('התוכן לא עבר את בדיקת המדיניות. יש לתקן לפני תזמון.');
  const st = await getSettings(ownerId);
  const decision = evaluate(st.automationMode, st.guardrails, { kind: 'publish_post', spendToday: 0, spendMonth: 0, activeDailyBudgets: 0, complianceRequiresHuman: compliance?.requiresHumanReview, approved: approvedByUser });
  await db.insert(s.contentCalendar).values({ contentItemId: id, assetId, scheduledAt: when.toISOString() }).onConflictDoUpdate({ target: s.contentCalendar.contentItemId, set: { assetId, scheduledAt: when.toISOString() } });
  await db.update(s.contentItems).set({ assetId, status: 'SCHEDULED', updatedAt: nowIso() }).where(eq(s.contentItems.id, id));
  const native = canScheduleOnMeta(when);
  const task = await enqueue(ownerId, { type: 'publish_post', label: `פרסום: ${item.title}`, assetId, dedupeKey: `publish:${id}:${assetId}`, payload: { contentItemId: id, assetId, scheduleAt: when.toISOString(), native }, runAt: native ? new Date() : when, needsApproval: decision.verdict === 'needs_approval', requiredPermissions: ['pages_manage_posts'] });
  await audit(ownerId, 'content.schedule', { actor: ownerId, target: `content:${id}`, details: { assetId, when: when.toISOString(), native, decision } });
  return { task, decision };
}

/** Publishing task body: publishes once, verifies on Meta before marking PUBLISHED. */
export async function publishJob(ownerId: string, p: { contentItemId: number; assetId: number; scheduleAt: string; native: boolean }, checkpoint: (x: Record<string, unknown>) => Promise<void>, saved: Record<string, unknown>) {
  const [item] = await db.select({ c: s.contentItems, m: s.mediaFiles }).from(s.contentItems).leftJoin(s.mediaFiles, eq(s.mediaFiles.id, s.contentItems.mediaFileId)).where(eq(s.contentItems.id, p.contentItemId)).limit(1);
  if (!item) throw new PermanentError('התוכן נמחק');
  const key = `${p.contentItemId}:${p.assetId}`;
  let [job] = await db.select().from(s.publishingJobs).where(eq(s.publishingJobs.idempotencyKey, key)).limit(1);
  if (job?.status === 'PUBLISHED') return { postId: job.metaPostId, alreadyPublished: true };
  if (!job) [job] = await db.insert(s.publishingJobs).values({ contentItemId: p.contentItemId, assetId: p.assetId, idempotencyKey: key }).returning();
  const { asset, pageToken } = await tokenForAsset(ownerId, p.assetId);
  if (!pageToken) throw new PermanentError('אין Page Token לדף – יש לחבר מחדש עם pages_manage_posts');
  const g = graph();
  let postId = (saved.postId as string) ?? job.metaPostId;
  if (!postId) {
    const text = [item.c.body, item.c.hashtags.join(' ')].filter(Boolean).join('\n\n');
    const r = await publishPagePost(g, { pageId: asset.metaId, pageToken, message: text, imageUrl: item.m?.path ?? undefined, scheduleAt: p.native ? new Date(p.scheduleAt) : undefined });
    postId = r.postId; await checkpoint({ postId });
    await db.update(s.publishingJobs).set({ metaPostId: postId, status: p.native ? 'SCHEDULED' : 'SUBMITTED' }).where(eq(s.publishingJobs.id, job.id));
  }
  const v = await verifyPagePost(g, postId!, pageToken);
  if (!v.isPublished) {
    await db.update(s.contentItems).set({ status: 'SCHEDULED' }).where(eq(s.contentItems.id, p.contentItemId));
    throw new WaitError('WAITING_FOR_META', 'הפוסט מתוזמן ב-Meta וממתין לזמן הפרסום', Math.max(60_000, new Date(p.scheduleAt).getTime() - Date.now() + 120_000));
  }
  const now = nowIso();
  await db.update(s.publishingJobs).set({ status: 'PUBLISHED', verifiedAt: now, publishedAt: v.createdTime ?? now, error: null }).where(eq(s.publishingJobs.id, job.id));
  await db.update(s.contentItems).set({ status: 'PUBLISHED', updatedAt: now }).where(eq(s.contentItems.id, p.contentItemId));
  await audit(ownerId, 'content.published', { actor: 'automation', target: `content:${p.contentItemId}`, details: { postId, permalink: v.permalink } });
  return { postId, permalink: v.permalink };
}

export function checkContent(text: string, headline?: string, platform: 'facebook_post' | 'instagram_post' | 'ad' = 'facebook_post') {
  return checkCompliance({ text, headline, platform });
}

// ---------- campaigns ----------
export async function listCampaigns(ownerId: string): Promise<CampaignDto[]> {
  const ids = await ownedAssetIds(ownerId);
  if (!ids.length) return [];
  const rows = await db.select({ c: s.campaigns, a: s.assets }).from(s.campaigns).innerJoin(s.assets, eq(s.assets.id, s.campaigns.adAccountAssetId)).where(inArray(s.campaigns.adAccountAssetId, ids)).orderBy(desc(s.campaigns.id));
  return rows.map(({ c, a }) => ({ id: c.id, adAccountMetaId: a.metaId, metaId: c.metaId, name: c.name, objective: c.objective, requestedStatus: c.requestedStatus as CampaignDto['requestedStatus'], effectiveStatus: c.effectiveStatus, dailyBudget: c.dailyBudget, lifetimeBudget: c.lifetimeBudget, createdAt: c.createdAt, lastSyncedAt: c.lastSyncedAt }));
}

export async function syncCampaigns(ownerId: string, adAccountAssetId: number) {
  const { token, asset } = await tokenForAsset(ownerId, adAccountAssetId);
  if (asset.type !== 'ad_account') throw new Error('הנכס אינו חשבון מודעות');
  const list = await ads.listCampaigns(graph(), token, asset.metaId);
  const now = nowIso();
  for (const c of list) {
    const values = { adAccountAssetId, metaId: c.id, name: c.name, objective: c.objective, effectiveStatus: c.effective_status, requestedStatus: c.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED', dailyBudget: ads.fromMinorUnits(c.daily_budget), lifetimeBudget: ads.fromMinorUnits(c.lifetime_budget), lastSyncedAt: now };
    const [prev] = await db.select().from(s.campaigns).where(eq(s.campaigns.metaId, c.id)).limit(1);
    if (prev) {
      await db.update(s.campaigns).set({ ...values, requestedStatus: prev.requestedStatus, updatedAt: now }).where(eq(s.campaigns.id, prev.id));
      if (prev.effectiveStatus !== 'DISAPPROVED' && c.effective_status === 'DISAPPROVED') await notify(ownerId, 'ad_rejected', 'error', 'קמפיין נדחה', `הקמפיין "${c.name}" נדחה על ידי Meta.`, adAccountAssetId);
    } else await db.insert(s.campaigns).values(values);
  }
  await audit(ownerId, 'campaigns.sync', { actor: ownerId, target: `asset:${adAccountAssetId}`, details: { count: list.length } });
  return list.length;
}

export async function createCampaign(ownerId: string, i: { adAccountAssetId: number; name: string; objective: ads.Objective; specialAdCategories: string[]; dailyBudget?: number; plan?: unknown }) {
  const { token, asset } = await tokenForAsset(ownerId, i.adAccountAssetId);
  const st = await getSettings(ownerId);
  if (i.dailyBudget && st.guardrails.maxCampaignBudget > 0 && i.dailyBudget > st.guardrails.maxCampaignBudget) throw new Error(`התקציב חורג מהמקסימום לקמפיין (${st.guardrails.maxCampaignBudget})`);
  const r = await ads.createCampaign(graph(), token, { accountId: asset.metaId, name: i.name, objective: i.objective, specialAdCategories: i.specialAdCategories, dailyBudget: i.dailyBudget });
  const [row] = await db.insert(s.campaigns).values({ adAccountAssetId: i.adAccountAssetId, metaId: r.id, name: i.name, objective: i.objective, requestedStatus: 'PAUSED', effectiveStatus: 'PAUSED', dailyBudget: i.dailyBudget ?? null, specialAdCategories: i.specialAdCategories, planJson: i.plan ?? null }).returning();
  await audit(ownerId, 'campaign.create', { actor: ownerId, target: `campaign:${r.id}`, details: { name: i.name, objective: i.objective, dailyBudget: i.dailyBudget, status: 'PAUSED' } });
  return row.id;
}

async function spendContext(ownerId: string) {
  const ids = await ownedAssetIds(ownerId);
  const today = nowIso().slice(0, 10); const month = today.slice(0, 7);
  const scope = ids.length ? inArray(s.analytics.assetId, ids) : eq(s.analytics.assetId, -1);
  const [t] = await db.select({ v: sql<number>`coalesce(sum(spend),0)` }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.date, today), eq(s.analytics.isDemo, false), scope));
  const [m] = await db.select({ v: sql<number>`coalesce(sum(spend),0)` }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), gte(s.analytics.date, `${month}-01`), eq(s.analytics.isDemo, false), scope));
  const [a] = await db.select({ v: sql<number>`coalesce(sum(daily_budget),0)` }).from(s.campaigns).where(and(eq(s.campaigns.requestedStatus, 'ACTIVE'), ids.length ? inArray(s.campaigns.adAccountAssetId, ids) : eq(s.campaigns.adAccountAssetId, -1)));
  return { spendToday: Number(t.v), spendMonth: Number(m.v), activeDailyBudgets: Number(a.v) };
}

async function ownCampaign(ownerId: string, id: number) {
  const ids = await ownedAssetIds(ownerId);
  const [c] = await db.select().from(s.campaigns).where(eq(s.campaigns.id, id)).limit(1);
  if (!c || !ids.includes(c.adAccountAssetId)) throw new Error('הקמפיין לא נמצא');
  return c;
}

export async function setCampaignStatus(ownerId: string, campaignId: number, status: 'ACTIVE' | 'PAUSED', approved: boolean) {
  const c = await ownCampaign(ownerId, campaignId);
  if (!c.metaId) throw new Error('לקמפיין אין מזהה Meta');
  const st = await getSettings(ownerId);
  const decision = evaluate(st.automationMode === 'MANUAL' && approved ? 'ASSISTED' : st.automationMode, st.guardrails, { kind: status === 'PAUSED' ? 'pause' : 'activate', currentBudget: c.dailyBudget, ...(await spendContext(ownerId)), approved });
  await audit(ownerId, 'campaign.status.request', { actor: ownerId, target: `campaign:${c.metaId}`, details: { status, decision } });
  if (decision.verdict === 'deny') throw new Error(decision.reason);
  if (decision.verdict === 'needs_approval') {
    const task = await enqueue(ownerId, { type: 'campaign_status', label: `${status === 'ACTIVE' ? 'הפעלת' : 'השהיית'} קמפיין: ${c.name}`, assetId: c.adAccountAssetId, payload: { campaignId, status }, dedupeKey: `status:${campaignId}:${status}`, needsApproval: true });
    return { applied: false, decision, taskId: task.id };
  }
  await applyCampaignStatus(ownerId, campaignId, status);
  return { applied: true, decision };
}

export async function applyCampaignStatus(ownerId: string, campaignId: number, status: 'ACTIVE' | 'PAUSED') {
  const c = await ownCampaign(ownerId, campaignId);
  if (!c.metaId) throw new PermanentError('לקמפיין אין מזהה Meta');
  const { token } = await tokenForAsset(ownerId, c.adAccountAssetId);
  const g = graph();
  await ads.setStatus(g, token, c.metaId, status);
  const real = await ads.readStatus(g, token, c.metaId);
  await db.update(s.campaigns).set({ requestedStatus: status, effectiveStatus: real.effective_status, lastSyncedAt: nowIso() }).where(eq(s.campaigns.id, campaignId));
  await audit(ownerId, 'campaign.status.applied', { actor: 'automation', target: `campaign:${c.metaId}`, details: { requested: status, effective: real.effective_status } });
  return real.effective_status;
}

export async function syncInsights(ownerId: string, adAccountAssetId: number, days = 30) {
  const { token, asset } = await tokenForAsset(ownerId, adAccountAssetId);
  const g = graph();
  const until = new Date(); const since = new Date(until.getTime() - days * 86_400_000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  let n = 0;
  for (const level of ['account', 'campaign', 'ad'] as const) {
    const rows = await ads.getDailyInsights(g, token, ads.actId(asset.metaId), { level, since: fmt(since), until: fmt(until) });
    for (const r of rows) {
      const objectMetaId = level === 'account' ? asset.metaId : level === 'campaign' ? r.campaign_id! : r.ad_id!;
      const values = { assetId: adAccountAssetId, level, objectMetaId, objectName: level === 'account' ? asset.name : level === 'campaign' ? r.campaign_name ?? null : r.ad_name ?? null, date: r.date_start, spend: Number(r.spend ?? 0), impressions: Number(r.impressions ?? 0), reach: Number(r.reach ?? 0), clicks: Number(r.clicks ?? 0), messages: ads.sumActions(r.actions, ads.MESSAGE_ACTIONS), leads: ads.sumActions(r.actions, ads.LEAD_ACTIONS), conversions: ads.sumActions(r.actions, ['purchase', 'offsite_conversion.fb_pixel_purchase']), purchaseValue: ads.sumActions(r.action_values, ['purchase', 'offsite_conversion.fb_pixel_purchase']) };
      await db.insert(s.analytics).values(values).onConflictDoUpdate({ target: [s.analytics.assetId, s.analytics.level, s.analytics.objectMetaId, s.analytics.date, s.analytics.breakdownKey, s.analytics.breakdownValue], set: { ...values, fetchedAt: nowIso() } });
      n++;
    }
  }
  const regions = await ads.getDailyInsights(g, token, ads.actId(asset.metaId), { level: 'account', since: fmt(since), until: fmt(until), breakdown: 'region' });
  for (const r of regions) {
    const values = { assetId: adAccountAssetId, level: 'account', objectMetaId: asset.metaId, objectName: asset.name, date: r.date_start, breakdownKey: 'region', breakdownValue: r.region ?? 'unknown', spend: Number(r.spend ?? 0), impressions: Number(r.impressions ?? 0), reach: Number(r.reach ?? 0), clicks: Number(r.clicks ?? 0), messages: ads.sumActions(r.actions, ads.MESSAGE_ACTIONS), leads: ads.sumActions(r.actions, ads.LEAD_ACTIONS) };
    await db.insert(s.analytics).values(values).onConflictDoUpdate({ target: [s.analytics.assetId, s.analytics.level, s.analytics.objectMetaId, s.analytics.date, s.analytics.breakdownKey, s.analytics.breakdownValue], set: values });
  }
  await audit(ownerId, 'insights.sync', { actor: ownerId, target: `asset:${adAccountAssetId}`, details: { rows: n, days } });
  return n;
}

// ---------- dashboard / analytics ----------
export async function dashboardStats(ownerId: string): Promise<DashboardStats> {
  const st = await getSettings(ownerId);
  const ids = await ownedAssetIds(ownerId);
  const assetScope = ids.length ? inArray(s.analytics.assetId, ids) : eq(s.analytics.assetId, -1);
  const count = async (type?: AssetType) => {
    const where = type ? and(eq(s.metaConnections.ownerId, ownerId), eq(s.assets.type, type)) : eq(s.metaConnections.ownerId, ownerId);
    return Number((await db.select({ n: sql<number>`count(*)` }).from(s.assets).innerJoin(s.metaConnections, eq(s.assets.connectionId, s.metaConnections.id)).where(where))[0].n);
  };
  const campaignScope = ids.length ? inArray(s.campaigns.adAccountAssetId, ids) : eq(s.campaigns.adAccountAssetId, -1);
  const [campaignsN] = await db.select({ n: sql<number>`count(*)` }).from(s.campaigns).where(campaignScope);
  const [activeTasks] = await db.select({ n: sql<number>`count(*)` }).from(s.automationJobs).where(and(eq(s.automationJobs.ownerId, ownerId), inArray(s.automationJobs.status, ['PENDING', 'RUNNING', 'RETRYING', 'WAITING_FOR_USER', 'WAITING_FOR_META'])));
  const issues = ids.length ? Number((await db.select({ n: sql<number>`count(*)` }).from(s.assets).where(and(inArray(s.assets.id, ids), inArray(s.assets.healthStatus, ['ERROR', 'WARNING']))))[0].n) : 0;
  const pagesReady = ids.length ? Number((await db.select({ n: sql<number>`count(*)` }).from(s.assets).where(and(inArray(s.assets.id, ids), eq(s.assets.type, 'facebook_page'), gte(s.assets.readinessScore, 70))))[0].n) : 0;
  const pages = await count('facebook_page');
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

  const daily = ids.length ? await db.select({ date: s.analytics.date, spend: sql<number>`sum(spend)`, leads: sql<number>`sum(leads)`, messages: sql<number>`sum(messages)` }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''), gte(s.analytics.date, since), assetScope)).groupBy(s.analytics.date).orderBy(s.analytics.date) : [];
  const byCampaign = ids.length ? await db.select({ name: sql<string>`coalesce(object_name, object_meta_id)`, spend: sql<number>`sum(spend)`, results: sql<number>`sum(messages)+sum(leads)` }).from(s.analytics).where(and(eq(s.analytics.level, 'campaign'), gte(s.analytics.date, since), assetScope)).groupBy(s.analytics.objectMetaId).orderBy(sql`sum(spend) desc`).limit(8) : [];
  const byAccount = ids.length ? await db.select({ name: sql<string>`coalesce(object_name, object_meta_id)`, spend: sql<number>`sum(spend)`, results: sql<number>`sum(messages)+sum(leads)` }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''), gte(s.analytics.date, since), assetScope)).groupBy(s.analytics.assetId) : [];

  const spend = daily.reduce((a, d) => a + Number(d.spend), 0);
  const messages = daily.reduce((a, d) => a + Number(d.messages), 0);
  const leads = daily.reduce((a, d) => a + Number(d.leads), 0);
  const real: DashboardStats = {
    connectedAssets: await count(), pages, adAccounts: await count('ad_account'), campaigns: Number(campaignsN.n), activeAds: 0,
    spend, messages, avgCostPerMessage: messages ? spend / messages : null, leads, pagesInSetup: pages - pagesReady, pagesReady,
    activeTasks: Number(activeTasks.n), openIssues: issues, currency: st.guardrails.currency,
    daily: daily.map((d) => ({ date: d.date, spend: Number(d.spend), leads: Number(d.leads), messages: Number(d.messages), costPerLead: Number(d.leads) + Number(d.messages) ? Number(d.spend) / (Number(d.leads) + Number(d.messages)) : null })),
    byCampaign: byCampaign.map((r) => ({ name: r.name, spend: Number(r.spend), results: Number(r.results) })),
    byAccount: byAccount.map((r) => ({ name: r.name, spend: Number(r.spend), results: Number(r.results) })),
    isDemo: false,
  };
  if (st.demoData && real.daily.length === 0) return demoStats(real);
  return real;
}

export async function analyticsRegions(ownerId: string, assetId?: number) {
  const ids = await ownedAssetIds(ownerId);
  if (!ids.length) return [];
  return db.select({ region: s.analytics.breakdownValue, spend: sql<number>`sum(spend)`, messages: sql<number>`sum(messages)`, leads: sql<number>`sum(leads)`, clicks: sql<number>`sum(clicks)`, impressions: sql<number>`sum(impressions)` }).from(s.analytics).where(and(eq(s.analytics.breakdownKey, 'region'), scopeAsset(ids, s.analytics.assetId, assetId))).groupBy(s.analytics.breakdownValue).orderBy(sql`sum(spend) desc`);
}

export async function analyticsAds(ownerId: string, assetId?: number) {
  const ids = await ownedAssetIds(ownerId);
  if (!ids.length) return [];
  return db.select({ id: s.analytics.objectMetaId, name: sql<string>`coalesce(object_name, object_meta_id)`, spend: sql<number>`sum(spend)`, impressions: sql<number>`sum(impressions)`, clicks: sql<number>`sum(clicks)`, messages: sql<number>`sum(messages)`, leads: sql<number>`sum(leads)`, value: sql<number>`sum(purchase_value)` }).from(s.analytics).where(and(eq(s.analytics.level, 'ad'), scopeAsset(ids, s.analytics.assetId, assetId))).groupBy(s.analytics.objectMetaId).orderBy(sql`sum(spend) desc`).limit(100);
}

export async function analyticsSeries(ownerId: string, period: 'day' | 'week' | 'month') {
  const ids = await ownedAssetIds(ownerId);
  if (!ids.length) return [];
  const bucket = period === 'day' ? sql<string>`date` : period === 'week' ? sql<string>`to_char(date::date, 'IYYY-"W"IW')` : sql<string>`substring(date, 1, 7)`;
  return db.select({ bucket: sql<string>`${bucket}`, spend: sql<number>`sum(spend)`, impressions: sql<number>`sum(impressions)`, reach: sql<number>`sum(reach)`, clicks: sql<number>`sum(clicks)`, messages: sql<number>`sum(messages)`, leads: sql<number>`sum(leads)`, conversions: sql<number>`sum(conversions)`, value: sql<number>`sum(purchase_value)` }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''), inArray(s.analytics.assetId, ids))).groupBy(bucket).orderBy(bucket);
}

function demoStats(base: DashboardStats): DashboardStats {
  const daily = Array.from({ length: 30 }, (_, i) => {
    const date = new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10);
    const spend = 40 + Math.round(15 * Math.sin(i / 3)) + i; const messages = Math.round(spend / (2.4 - i * 0.02));
    return { date, spend, leads: Math.round(messages * 0.3), messages, costPerLead: spend / (messages * 1.3) };
  });
  const spend = daily.reduce((a, d) => a + d.spend, 0); const messages = daily.reduce((a, d) => a + d.messages, 0);
  return { ...base, spend, messages, leads: daily.reduce((a, d) => a + d.leads, 0), avgCostPerMessage: spend / messages, daily,
    byCampaign: [{ name: 'הדגמה – הודעות WhatsApp', spend: spend * 0.6, results: messages * 0.65 }, { name: 'הדגמה – לידים', spend: spend * 0.4, results: messages * 0.35 }],
    byAccount: [{ name: 'הדגמה – חשבון מודעות', spend, results: messages }], isDemo: true };
}
