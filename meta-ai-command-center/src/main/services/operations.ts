// Health checks, content, publishing, campaigns, analytics and the dashboard.
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import * as s from '../db/schema';
import type {
  AssetType, CampaignDto, ComplianceResult, ContentItemDto, ContentLanguage, ContentStatus, DashboardStats, HealthReport,
} from '@shared/types';
import type { ConnectionService } from './connections';
import type { SettingsService } from './settings';
import type { AuditLog } from './audit';
import type { Notifications } from './notifications';
import type { TaskManager } from '../tasks/task-manager';
import { WaitError, PermanentError } from '../tasks/task-manager';
import { overallOf, readinessScore, runHealthChecks } from '../meta/health';
import { checkCompliance } from '../compliance/engine';
import { canScheduleOnMeta, publishPagePost, verifyPagePost } from '../meta/publishing';
import * as ads from '../meta/ads';
import { evaluate } from '../autopilot/guardrails';

export class HealthService {
  constructor(private db: Db, private conns: ConnectionService, private notify: Notifications, private audit: AuditLog) {}

  async check(assetId: number): Promise<HealthReport> {
    const { token, asset, pageToken } = await this.conns.tokenForAsset(assetId).catch(async () => {
      const a = await this.db.select().from(s.assets).where(eq(s.assets.id, assetId)).get();
      if (!a) throw new Error('הנכס לא נמצא');
      return { token: null as unknown as string, asset: a, pageToken: null };
    });
    const tok = await this.db.select().from(s.tokens).where(and(eq(s.tokens.connectionId, asset.connectionId), eq(s.tokens.kind, 'user'))).get();
    const items = await runHealthChecks(await this.conns.graph(), {
      type: asset.type as AssetType, metaId: asset.metaId, userToken: token, pageToken,
      tokenExpiresAt: tok?.expiresAt ?? null, granted: await this.conns.grantedScopes(asset.connectionId), pageTasks: asset.tasks,
    });
    const overall = overallOf(items);
    const score = readinessScore(items);
    const checkedAt = new Date().toISOString();
    await this.db.insert(s.healthChecks).values({ assetId, overall, readinessScore: score, items });
    await this.db.update(s.assets).set({ healthStatus: overall, readinessScore: score, updatedAt: checkedAt }).where(eq(s.assets.id, assetId));
    if (overall === 'ERROR') {
      await this.notify.push('connection_lost', 'error', `בעיה בנכס ${asset.name}`, items.filter((i) => i.status === 'ERROR').map((i) => `${i.label}: ${i.detail}`).join('\n'), assetId);
    }
    if (asset.type === 'business_portfolio') {
      const v = items.find((i) => i.key === 'verification');
      if (v) {
        await this.db.delete(s.verificationRequests).where(and(eq(s.verificationRequests.assetId, assetId), eq(s.verificationRequests.kind, 'business')));
        await this.db.insert(s.verificationRequests).values({ assetId, kind: 'business', status: v.status === 'OK' ? 'verified' : v.status === 'UNVERIFIABLE' ? 'unknown' : 'action_needed', source: 'graph_api', requiredActions: v.status === 'OK' ? [] : [v.detail] });
      }
    }
    await this.audit.log('health.check', { target: `asset:${assetId}`, details: { overall, score } });
    return { assetId, checkedAt, overall, readinessScore: score, items };
  }

  async latest(assetId: number): Promise<HealthReport | null> {
    const r = await this.db.select().from(s.healthChecks).where(eq(s.healthChecks.assetId, assetId)).orderBy(desc(s.healthChecks.id)).limit(1).get();
    return r ? { assetId, checkedAt: r.checkedAt, overall: r.overall as HealthReport['overall'], readinessScore: r.readinessScore, items: r.items as HealthReport['items'] } : null;
  }
}

export interface NewContent {
  assetId: number | null; title: string; body: string; cta?: string | null; hashtags?: string[];
  language?: ContentLanguage; contentType?: string; mediaPath?: string | null; source?: string;
}

export class ContentService {
  constructor(
    private db: Db, private conns: ConnectionService, private tasks: TaskManager,
    private settings: SettingsService, private audit: AuditLog, private notify: Notifications,
  ) {}

  async list(assetId?: number): Promise<ContentItemDto[]> {
    const rows = await this.db.select({ c: s.contentItems, a: s.assets, cal: s.contentCalendar, m: s.mediaFiles })
      .from(s.contentItems)
      .leftJoin(s.assets, eq(s.assets.id, s.contentItems.assetId))
      .leftJoin(s.contentCalendar, eq(s.contentCalendar.contentItemId, s.contentItems.id))
      .leftJoin(s.mediaFiles, eq(s.mediaFiles.id, s.contentItems.mediaFileId))
      .where(assetId ? eq(s.contentItems.assetId, assetId) : undefined)
      .orderBy(desc(s.contentItems.id));
    const jobs = await this.db.select().from(s.publishingJobs);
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

  async create(i: NewContent) {
    let mediaFileId: number | null = null;
    if (i.mediaPath) {
      const [m] = await this.db.insert(s.mediaFiles).values({ assetId: i.assetId, kind: 'image', path: i.mediaPath, source: 'upload' }).returning();
      mediaFileId = m.id;
    }
    const compliance = checkCompliance({ text: `${i.body}\n${(i.hashtags ?? []).join(' ')}`, headline: i.title, platform: 'facebook_post' });
    const [row] = await this.db.insert(s.contentItems).values({
      assetId: i.assetId, title: i.title, body: i.body, cta: i.cta ?? null, hashtags: i.hashtags ?? [], language: i.language ?? 'he',
      contentType: i.contentType ?? 'professional', mediaFileId, compliance, source: i.source ?? 'manual',
      status: !compliance.passed || compliance.requiresHumanReview ? 'NEEDS_REVIEW' : 'DRAFT',
    }).returning();
    await this.audit.log('content.create', { target: `content:${row.id}`, details: { source: i.source ?? 'manual', compliance: compliance.passed } });
    return row.id;
  }

  async update(id: number, patch: Partial<NewContent> & { status?: ContentStatus }) {
    const cur = await this.db.select().from(s.contentItems).where(eq(s.contentItems.id, id)).get();
    if (!cur) throw new Error('התוכן לא נמצא');
    if (cur.status === 'PUBLISHED') throw new Error('לא ניתן לערוך תוכן שכבר פורסם');
    const body = patch.body ?? cur.body;
    const title = patch.title ?? cur.title;
    const compliance = checkCompliance({ text: `${body}\n${(patch.hashtags ?? cur.hashtags).join(' ')}`, headline: title, platform: 'facebook_post' });
    let status = (patch.status ?? cur.status) as ContentStatus;
    if (!compliance.passed && status === 'READY') status = 'NEEDS_REVIEW';
    await this.db.update(s.contentItems).set({
      title, body, cta: patch.cta ?? cur.cta, hashtags: patch.hashtags ?? cur.hashtags, assetId: patch.assetId ?? cur.assetId,
      language: patch.language ?? cur.language, contentType: patch.contentType ?? cur.contentType, compliance, status, updatedAt: new Date().toISOString(),
    }).where(eq(s.contentItems.id, id));
  }

  async remove(id: number) {
    const job = await this.db.select().from(s.publishingJobs).where(eq(s.publishingJobs.contentItemId, id)).get();
    if (job?.status === 'PUBLISHED') throw new Error('תוכן שפורסם נשאר בהיסטוריה');
    await this.db.delete(s.contentItems).where(eq(s.contentItems.id, id));
  }

  /** Puts a post on the calendar and queues the publishing task (approval per settings). */
  async schedule(id: number, assetId: number, when: Date, approvedByUser: boolean) {
    const item = await this.db.select().from(s.contentItems).where(eq(s.contentItems.id, id)).get();
    if (!item) throw new Error('התוכן לא נמצא');
    const asset = await this.db.select().from(s.assets).where(eq(s.assets.id, assetId)).get();
    if (asset?.type !== 'facebook_page') throw new Error('פרסום אוטומטי נתמך כרגע לדפי פייסבוק בלבד');
    const compliance = item.compliance as ComplianceResult | null;
    if (compliance && !compliance.passed) throw new Error('התוכן לא עבר את בדיקת המדיניות. יש לתקן לפני תזמון.');
    const st = await this.settings.get();
    const decision = evaluate(st.automationMode, st.guardrails, { kind: 'publish_post', spendToday: 0, spendMonth: 0, activeDailyBudgets: 0, complianceRequiresHuman: compliance?.requiresHumanReview, approved: approvedByUser });

    await this.db.insert(s.contentCalendar).values({ contentItemId: id, assetId, scheduledAt: when.toISOString() })
      .onConflictDoUpdate({ target: s.contentCalendar.contentItemId, set: { assetId, scheduledAt: when.toISOString() } });
    await this.db.update(s.contentItems).set({ assetId, status: 'SCHEDULED', updatedAt: new Date().toISOString() }).where(eq(s.contentItems.id, id));
    // Native Meta scheduling when the time is inside Meta's window; otherwise the local scheduler publishes at the time.
    const native = canScheduleOnMeta(when);
    const task = await this.tasks.enqueue({
      type: 'publish_post', label: `פרסום: ${item.title}`, assetId, dedupeKey: `publish:${id}:${assetId}`,
      payload: { contentItemId: id, assetId, scheduleAt: when.toISOString(), native, approved: decision.verdict === 'allow' },
      runAt: native ? new Date() : when, needsApproval: decision.verdict === 'needs_approval', requiredPermissions: ['pages_manage_posts'],
    });
    await this.audit.log('content.schedule', { target: `content:${id}`, details: { assetId, when, native, decision } });
    return { task, decision };
  }

  /** Task handler body: publishes once, then verifies on Meta before marking PUBLISHED. */
  async publishJob(p: { contentItemId: number; assetId: number; scheduleAt: string; native: boolean }, checkpoint: (x: Record<string, unknown>) => Promise<void>, saved: Record<string, unknown>) {
    const item = await this.db.select({ c: s.contentItems, m: s.mediaFiles }).from(s.contentItems)
      .leftJoin(s.mediaFiles, eq(s.mediaFiles.id, s.contentItems.mediaFileId)).where(eq(s.contentItems.id, p.contentItemId)).get();
    if (!item) throw new PermanentError('התוכן נמחק');
    const key = `${p.contentItemId}:${p.assetId}`;
    let job = await this.db.select().from(s.publishingJobs).where(eq(s.publishingJobs.idempotencyKey, key)).get();
    if (job?.status === 'PUBLISHED') return { postId: job.metaPostId, alreadyPublished: true };
    if (!job) [job] = await this.db.insert(s.publishingJobs).values({ contentItemId: p.contentItemId, assetId: p.assetId, idempotencyKey: key }).returning();

    const { asset, pageToken } = await this.conns.tokenForAsset(p.assetId);
    if (!pageToken) throw new PermanentError('אין Page Token לדף – יש לחבר מחדש עם pages_manage_posts');
    const graph = await this.conns.graph();
    let postId = (saved.postId as string) ?? job.metaPostId;
    if (!postId) {
      const text = [item.c.body, item.c.hashtags.join(' ')].filter(Boolean).join('\n\n');
      const r = await publishPagePost(graph, {
        pageId: asset.metaId, pageToken, message: text, imagePath: item.m?.path ?? undefined,
        scheduleAt: p.native ? new Date(p.scheduleAt) : undefined,
      });
      postId = r.postId;
      await checkpoint({ postId });
      await this.db.update(s.publishingJobs).set({ metaPostId: postId, status: p.native ? 'SCHEDULED' : 'SUBMITTED' }).where(eq(s.publishingJobs.id, job.id));
    }
    const v = await verifyPagePost(graph, postId, pageToken);
    if (!v.isPublished) {
      await this.db.update(s.contentItems).set({ status: 'SCHEDULED' }).where(eq(s.contentItems.id, p.contentItemId));
      const wait = Math.max(60_000, new Date(p.scheduleAt).getTime() - Date.now() + 120_000);
      throw new WaitError('WAITING_FOR_META', 'הפוסט מתוזמן ב-Meta וממתין לזמן הפרסום', wait);
    }
    const now = new Date().toISOString();
    await this.db.update(s.publishingJobs).set({ status: 'PUBLISHED', verifiedAt: now, publishedAt: v.createdTime ?? now, error: null }).where(eq(s.publishingJobs.id, job.id));
    await this.db.update(s.contentItems).set({ status: 'PUBLISHED', updatedAt: now }).where(eq(s.contentItems.id, p.contentItemId));
    await this.audit.log('content.published', { target: `content:${p.contentItemId}`, details: { postId, permalink: v.permalink } });
    return { postId, permalink: v.permalink };
  }

  async markFailed(contentItemId: number, assetId: number, error: string) {
    await this.db.update(s.contentItems).set({ status: 'FAILED' }).where(eq(s.contentItems.id, contentItemId));
    await this.db.update(s.publishingJobs).set({ status: 'FAILED', error }).where(eq(s.publishingJobs.idempotencyKey, `${contentItemId}:${assetId}`));
    await this.notify.push('publish_failed', 'error', 'פרסום נכשל', error, assetId);
  }
}

export class CampaignService {
  constructor(private db: Db, private conns: ConnectionService, private settings: SettingsService, private audit: AuditLog, private notify: Notifications, private tasks: TaskManager) {}

  async list(): Promise<CampaignDto[]> {
    const rows = await this.db.select({ c: s.campaigns, a: s.assets }).from(s.campaigns).innerJoin(s.assets, eq(s.assets.id, s.campaigns.adAccountAssetId)).orderBy(desc(s.campaigns.id));
    return rows.map(({ c, a }) => ({
      id: c.id, adAccountMetaId: a.metaId, metaId: c.metaId, name: c.name, objective: c.objective,
      requestedStatus: c.requestedStatus as CampaignDto['requestedStatus'], effectiveStatus: c.effectiveStatus,
      dailyBudget: c.dailyBudget, lifetimeBudget: c.lifetimeBudget, createdAt: c.createdAt, lastSyncedAt: c.lastSyncedAt,
    }));
  }

  /** Pulls campaigns of an ad account from Meta into the local table (real statuses). */
  async sync(adAccountAssetId: number) {
    const { token, asset } = await this.conns.tokenForAsset(adAccountAssetId);
    if (asset.type !== 'ad_account') throw new Error('הנכס אינו חשבון מודעות');
    const list = await ads.listCampaigns(await this.conns.graph(), token, asset.metaId);
    const now = new Date().toISOString();
    for (const c of list) {
      const values = {
        adAccountAssetId, metaId: c.id, name: c.name, objective: c.objective, effectiveStatus: c.effective_status,
        requestedStatus: c.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED', dailyBudget: ads.fromMinorUnits(c.daily_budget), lifetimeBudget: ads.fromMinorUnits(c.lifetime_budget), lastSyncedAt: now,
      };
      const prev = await this.db.select().from(s.campaigns).where(eq(s.campaigns.metaId, c.id)).get();
      if (prev) {
        await this.db.update(s.campaigns).set({ ...values, requestedStatus: prev.requestedStatus, updatedAt: now }).where(eq(s.campaigns.id, prev.id));
        if (prev.effectiveStatus !== 'DISAPPROVED' && c.effective_status === 'DISAPPROVED') {
          await this.notify.push('ad_rejected', 'error', 'קמפיין נדחה', `הקמפיין "${c.name}" נדחה על ידי Meta. ניתן לערער ב-Account Quality.`, adAccountAssetId);
        }
      } else await this.db.insert(s.campaigns).values(values);
    }
    await this.audit.log('campaigns.sync', { target: `asset:${adAccountAssetId}`, details: { count: list.length } });
    return list.length;
  }

  async create(i: { adAccountAssetId: number; name: string; objective: ads.Objective; specialAdCategories: string[]; dailyBudget?: number; plan?: unknown }) {
    const { token, asset } = await this.conns.tokenForAsset(i.adAccountAssetId);
    const st = await this.settings.get();
    if (i.dailyBudget && st.guardrails.maxCampaignBudget > 0 && i.dailyBudget > st.guardrails.maxCampaignBudget) {
      throw new Error(`התקציב חורג מהמקסימום לקמפיין (${st.guardrails.maxCampaignBudget})`);
    }
    const r = await ads.createCampaign(await this.conns.graph(), token, { accountId: asset.metaId, name: i.name, objective: i.objective, specialAdCategories: i.specialAdCategories, dailyBudget: i.dailyBudget });
    const [row] = await this.db.insert(s.campaigns).values({
      adAccountAssetId: i.adAccountAssetId, metaId: r.id, name: i.name, objective: i.objective, requestedStatus: 'PAUSED',
      effectiveStatus: 'PAUSED', dailyBudget: i.dailyBudget ?? null, specialAdCategories: i.specialAdCategories, planJson: i.plan ?? null,
    }).returning();
    await this.audit.log('campaign.create', { target: `campaign:${r.id}`, details: { name: i.name, objective: i.objective, dailyBudget: i.dailyBudget, status: 'PAUSED' } });
    return row.id;
  }

  private async spendContext() {
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const [t] = await this.db.select({ v: sql<number>`coalesce(sum(spend),0)` }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.date, today), eq(s.analytics.isDemo, false)));
    const [m] = await this.db.select({ v: sql<number>`coalesce(sum(spend),0)` }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), gte(s.analytics.date, `${month}-01`), eq(s.analytics.isDemo, false)));
    const [a] = await this.db.select({ v: sql<number>`coalesce(sum(daily_budget),0)` }).from(s.campaigns).where(eq(s.campaigns.requestedStatus, 'ACTIVE'));
    return { spendToday: Number(t.v), spendMonth: Number(m.v), activeDailyBudgets: Number(a.v) };
  }

  /** Requests a status change. Activation is checked against the guardrails; it may become an approval task. */
  async setStatus(campaignId: number, status: 'ACTIVE' | 'PAUSED', approved: boolean) {
    const c = await this.db.select().from(s.campaigns).where(eq(s.campaigns.id, campaignId)).get();
    if (!c?.metaId) throw new Error('לקמפיין אין מזהה Meta');
    const st = await this.settings.get();
    const decision = evaluate(st.automationMode === 'MANUAL' && approved ? 'ASSISTED' : st.automationMode, st.guardrails, {
      kind: status === 'PAUSED' ? 'pause' : 'activate', currentBudget: c.dailyBudget, ...(await this.spendContext()), approved,
    });
    await this.audit.log('campaign.status.request', { target: `campaign:${c.metaId}`, details: { status, decision } });
    if (decision.verdict === 'deny') throw new Error(decision.reason);
    if (decision.verdict === 'needs_approval') {
      const task = await this.tasks.enqueue({ type: 'campaign_status', label: `${status === 'ACTIVE' ? 'הפעלת' : 'השהיית'} קמפיין: ${c.name}`, assetId: c.adAccountAssetId, payload: { campaignId, status }, dedupeKey: `status:${campaignId}:${status}`, needsApproval: true });
      return { applied: false, decision, taskId: task.id };
    }
    await this.applyStatus(campaignId, status);
    return { applied: true, decision };
  }

  async applyStatus(campaignId: number, status: 'ACTIVE' | 'PAUSED') {
    const c = await this.db.select().from(s.campaigns).where(eq(s.campaigns.id, campaignId)).get();
    if (!c?.metaId) throw new PermanentError('לקמפיין אין מזהה Meta');
    const { token } = await this.conns.tokenForAsset(c.adAccountAssetId);
    const graph = await this.conns.graph();
    await ads.setStatus(graph, token, c.metaId, status);
    const real = await ads.readStatus(graph, token, c.metaId);
    await this.db.update(s.campaigns).set({ requestedStatus: status, effectiveStatus: real.effective_status, lastSyncedAt: new Date().toISOString() }).where(eq(s.campaigns.id, campaignId));
    await this.audit.log('campaign.status.applied', { target: `campaign:${c.metaId}`, details: { requested: status, effective: real.effective_status } });
    return real.effective_status;
  }

  /** Pulls daily insights (account and campaign level) for the last N days into analytics. */
  async syncInsights(adAccountAssetId: number, days = 30) {
    const { token, asset } = await this.conns.tokenForAsset(adAccountAssetId);
    const graph = await this.conns.graph();
    const until = new Date();
    const since = new Date(until.getTime() - days * 86_400_000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    let n = 0;
    for (const level of ['account', 'campaign', 'ad'] as const) {
      const rows = await ads.getDailyInsights(graph, token, ads.actId(asset.metaId), { level, since: fmt(since), until: fmt(until) });
      for (const r of rows) {
        const objectMetaId = level === 'account' ? asset.metaId : level === 'campaign' ? r.campaign_id! : r.ad_id!;
        const values = {
          assetId: adAccountAssetId, level, objectMetaId, objectName: level === 'account' ? asset.name : level === 'campaign' ? r.campaign_name ?? null : r.ad_name ?? null,
          date: r.date_start, spend: Number(r.spend ?? 0), impressions: Number(r.impressions ?? 0), reach: Number(r.reach ?? 0), clicks: Number(r.clicks ?? 0),
          messages: ads.sumActions(r.actions, ads.MESSAGE_ACTIONS), leads: ads.sumActions(r.actions, ads.LEAD_ACTIONS),
          conversions: ads.sumActions(r.actions, ['purchase', 'offsite_conversion.fb_pixel_purchase']),
          purchaseValue: ads.sumActions(r.action_values, ['purchase', 'offsite_conversion.fb_pixel_purchase']),
        };
        await this.db.insert(s.analytics).values(values).onConflictDoUpdate({
          target: [s.analytics.assetId, s.analytics.level, s.analytics.objectMetaId, s.analytics.date, s.analytics.breakdownKey, s.analytics.breakdownValue],
          set: { ...values, fetchedAt: new Date().toISOString() },
        });
        n++;
      }
    }
    // Region breakdown for geographic analysis.
    const regions = await ads.getDailyInsights(graph, token, ads.actId(asset.metaId), { level: 'account', since: fmt(since), until: fmt(until), breakdown: 'region' });
    for (const r of regions) {
      const values = {
        assetId: adAccountAssetId, level: 'account', objectMetaId: asset.metaId, objectName: asset.name, date: r.date_start,
        breakdownKey: 'region', breakdownValue: r.region ?? 'unknown', spend: Number(r.spend ?? 0), impressions: Number(r.impressions ?? 0),
        reach: Number(r.reach ?? 0), clicks: Number(r.clicks ?? 0), messages: ads.sumActions(r.actions, ads.MESSAGE_ACTIONS), leads: ads.sumActions(r.actions, ads.LEAD_ACTIONS),
      };
      await this.db.insert(s.analytics).values(values).onConflictDoUpdate({
        target: [s.analytics.assetId, s.analytics.level, s.analytics.objectMetaId, s.analytics.date, s.analytics.breakdownKey, s.analytics.breakdownValue], set: values,
      });
    }
    await this.audit.log('insights.sync', { target: `asset:${adAccountAssetId}`, details: { rows: n, days } });
    return n;
  }
}

export class DashboardService {
  constructor(private db: Db, private settings: SettingsService) {}

  async stats(): Promise<DashboardStats> {
    const st = await this.settings.get();
    const count = async (where?: ReturnType<typeof eq>) => Number((await this.db.select({ n: sql<number>`count(*)` }).from(s.assets).where(where))[0].n);
    const [campaignsN] = await this.db.select({ n: sql<number>`count(*)` }).from(s.campaigns);
    const [activeAds] = await this.db.select({ n: sql<number>`count(*)` }).from(s.ads).where(eq(s.ads.effectiveStatus, 'ACTIVE'));
    const [activeTasks] = await this.db.select({ n: sql<number>`count(*)` }).from(s.automationJobs).where(inArray(s.automationJobs.status, ['PENDING', 'RUNNING', 'RETRYING', 'WAITING_FOR_USER', 'WAITING_FOR_META']));
    const [issues] = await this.db.select({ n: sql<number>`count(*)` }).from(s.assets).where(inArray(s.assets.healthStatus, ['ERROR', 'WARNING']));
    const [pagesReady] = await this.db.select({ n: sql<number>`count(*)` }).from(s.assets).where(and(eq(s.assets.type, 'facebook_page'), gte(s.assets.readinessScore, 70)));
    const pages = await count(eq(s.assets.type, 'facebook_page'));

    const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const daily = await this.db.select({
      date: s.analytics.date, spend: sql<number>`sum(spend)`, leads: sql<number>`sum(leads)`, messages: sql<number>`sum(messages)`,
    }).from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''), gte(s.analytics.date, since))).groupBy(s.analytics.date).orderBy(s.analytics.date);
    const byCampaign = await this.db.select({ name: sql<string>`coalesce(object_name, object_meta_id)`, spend: sql<number>`sum(spend)`, results: sql<number>`sum(messages)+sum(leads)` })
      .from(s.analytics).where(and(eq(s.analytics.level, 'campaign'), gte(s.analytics.date, since))).groupBy(s.analytics.objectMetaId).orderBy(sql`sum(spend) desc`).limit(8);
    const byAccount = await this.db.select({ name: sql<string>`coalesce(object_name, object_meta_id)`, spend: sql<number>`sum(spend)`, results: sql<number>`sum(messages)+sum(leads)` })
      .from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''), gte(s.analytics.date, since))).groupBy(s.analytics.assetId);

    const spend = daily.reduce((a, d) => a + Number(d.spend), 0);
    const messages = daily.reduce((a, d) => a + Number(d.messages), 0);
    const leads = daily.reduce((a, d) => a + Number(d.leads), 0);
    const real: DashboardStats = {
      connectedAssets: await count(), pages, adAccounts: await count(eq(s.assets.type, 'ad_account')), campaigns: Number(campaignsN.n),
      activeAds: Number(activeAds.n), spend, messages, avgCostPerMessage: messages ? spend / messages : null, leads,
      pagesInSetup: pages - Number(pagesReady.n), pagesReady: Number(pagesReady.n), activeTasks: Number(activeTasks.n), openIssues: Number(issues.n),
      currency: st.guardrails.currency,
      daily: daily.map((d) => ({ date: d.date, spend: Number(d.spend), leads: Number(d.leads), messages: Number(d.messages), costPerLead: Number(d.leads) + Number(d.messages) ? Number(d.spend) / (Number(d.leads) + Number(d.messages)) : null })),
      byCampaign: byCampaign.map((r) => ({ name: r.name, spend: Number(r.spend), results: Number(r.results) })),
      byAccount: byAccount.map((r) => ({ name: r.name, spend: Number(r.spend), results: Number(r.results) })),
      isDemo: false,
    };
    if (st.demoData && real.daily.length === 0) return demoStats(real);
    return real;
  }

  async regions(assetId?: number) {
    return this.db.select({ region: s.analytics.breakdownValue, spend: sql<number>`sum(spend)`, messages: sql<number>`sum(messages)`, leads: sql<number>`sum(leads)`, clicks: sql<number>`sum(clicks)`, impressions: sql<number>`sum(impressions)` })
      .from(s.analytics).where(and(eq(s.analytics.breakdownKey, 'region'), assetId ? eq(s.analytics.assetId, assetId) : undefined)).groupBy(s.analytics.breakdownValue).orderBy(sql`sum(spend) desc`);
  }

  async ads(assetId?: number) {
    return this.db.select({ id: s.analytics.objectMetaId, name: sql<string>`coalesce(object_name, object_meta_id)`, spend: sql<number>`sum(spend)`, impressions: sql<number>`sum(impressions)`, clicks: sql<number>`sum(clicks)`, messages: sql<number>`sum(messages)`, leads: sql<number>`sum(leads)`, value: sql<number>`sum(purchase_value)` })
      .from(s.analytics).where(and(eq(s.analytics.level, 'ad'), assetId ? eq(s.analytics.assetId, assetId) : undefined)).groupBy(s.analytics.objectMetaId).orderBy(sql`sum(spend) desc`).limit(100);
  }

  async series(period: 'day' | 'week' | 'month') {
    const fmt = period === 'day' ? '%Y-%m-%d' : period === 'week' ? '%Y-W%W' : '%Y-%m';
    return this.db.select({ bucket: sql<string>`strftime(${fmt}, date)`, spend: sql<number>`sum(spend)`, impressions: sql<number>`sum(impressions)`, reach: sql<number>`sum(reach)`, clicks: sql<number>`sum(clicks)`, messages: sql<number>`sum(messages)`, leads: sql<number>`sum(leads)`, conversions: sql<number>`sum(conversions)`, value: sql<number>`sum(purchase_value)` })
      .from(s.analytics).where(and(eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''))).groupBy(sql`1`).orderBy(sql`1`);
  }
}

/** Clearly labelled sample numbers for exploring the UI before any account is connected. */
function demoStats(base: DashboardStats): DashboardStats {
  const daily = Array.from({ length: 30 }, (_, i) => {
    const date = new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10);
    const spend = 40 + Math.round(15 * Math.sin(i / 3)) + i;
    const messages = Math.round(spend / (2.4 - i * 0.02));
    return { date, spend, leads: Math.round(messages * 0.3), messages, costPerLead: spend / (messages * 1.3) };
  });
  const spend = daily.reduce((a, d) => a + d.spend, 0);
  const messages = daily.reduce((a, d) => a + d.messages, 0);
  return {
    ...base, spend, messages, leads: daily.reduce((a, d) => a + d.leads, 0), avgCostPerMessage: spend / messages, daily,
    byCampaign: [{ name: 'הדגמה – הודעות WhatsApp', spend: spend * 0.6, results: messages * 0.65 }, { name: 'הדגמה – לידים', spend: spend * 0.4, results: messages * 0.35 }],
    byAccount: [{ name: 'הדגמה – חשבון מודעות', spend, results: messages }],
    isDemo: true,
  };
}
