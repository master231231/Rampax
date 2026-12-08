import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';
import type { AdSetPerformance } from '@/lib/intelligence/optimizer';

export async function optimizerInput(ownerId: string): Promise<AdSetPerformance[]> {
  const owned = await db.select({ id: s.assets.id }).from(s.assets).innerJoin(s.metaConnections, eq(s.assets.connectionId, s.metaConnections.id)).where(eq(s.metaConnections.ownerId, ownerId));
  const assetIds = owned.map((r) => r.id);
  if (!assetIds.length) return [];
  const sets = await db.select({ set: s.adSets }).from(s.adSets).innerJoin(s.campaigns, eq(s.campaigns.id, s.adSets.campaignId)).where(and(eq(s.adSets.requestedStatus, 'ACTIVE'), inArray(s.campaigns.adAccountAssetId, assetIds)));
  const out: AdSetPerformance[] = [];
  const d = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  for (const { set } of sets) {
    if (!set.metaId) continue;
    const adIds = (await db.select({ m: s.ads.metaId }).from(s.ads).where(eq(s.ads.adSetId, set.id))).map((x) => x.m).filter(Boolean) as string[];
    if (!adIds.length) continue;
    const sum = async (from: string, to?: string) => {
      const [r] = await db.select({ spend: sql<number>`coalesce(sum(spend),0)`, impressions: sql<number>`coalesce(sum(impressions),0)`, clicks: sql<number>`coalesce(sum(clicks),0)`, results: sql<number>`coalesce(sum(messages)+sum(leads),0)` }).from(s.analytics).where(and(eq(s.analytics.level, 'ad'), inArray(s.analytics.objectMetaId, adIds), gte(s.analytics.date, from), to ? sql`date < ${to}` : undefined));
      return { spend: Number(r.spend), impressions: Number(r.impressions), clicks: Number(r.clicks), results: Number(r.results) };
    };
    out.push({ metaId: set.metaId, name: set.name, dailyBudget: set.dailyBudget, hoursSinceLastChange: set.lastChangedAt ? (Date.now() - new Date(set.lastChangedAt).getTime()) / 3_600_000 : (Date.now() - new Date(set.createdAt).getTime()) / 3_600_000, last3: await sum(d(3)), prev7: await sum(d(10), d(3)), lifetime: await sum('0000'), qualifiedShare: null });
  }
  return out;
}
