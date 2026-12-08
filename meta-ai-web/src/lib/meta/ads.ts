// Marketing API: campaigns, ad sets, creatives, ads, targeting search and insights.
// Everything is created PAUSED. Turning spend on is a separate, guarded, audited action.
import type { AdStatus } from '@/lib/types';
import { GraphClient } from './graph-client';

export const OBJECTIVES = [
  { value: 'OUTCOME_ENGAGEMENT', label: 'מעורבות / הודעות' },
  { value: 'OUTCOME_LEADS', label: 'לידים' },
  { value: 'OUTCOME_TRAFFIC', label: 'תנועה' },
  { value: 'OUTCOME_SALES', label: 'מכירות' },
  { value: 'OUTCOME_AWARENESS', label: 'מודעות' },
] as const;
export type Objective = (typeof OBJECTIVES)[number]['value'];

export const SPECIAL_AD_CATEGORIES = ['NONE', 'CREDIT', 'EMPLOYMENT', 'HOUSING', 'FINANCIAL_PRODUCTS_SERVICES', 'ISSUES_ELECTIONS_POLITICS'] as const;

export function actId(id: string) {
  return id.startsWith('act_') ? id : `act_${id}`;
}

/** Meta budgets are in the account currency's minor unit (cents for USD). */
export function toMinorUnits(amount: number) {
  return Math.round(amount * 100);
}
export function fromMinorUnits(v: string | number | null | undefined) {
  return v == null || v === '' ? null : Number(v) / 100;
}

/** Maps Meta's effective_status to the status the UI shows. The raw value is kept as well. */
export function mapEffectiveStatus(s: string | null | undefined): AdStatus {
  switch (s) {
    case 'ACTIVE': return 'ACTIVE';
    case 'PAUSED': case 'CAMPAIGN_PAUSED': case 'ADSET_PAUSED': return 'PAUSED';
    case 'PENDING_REVIEW': case 'IN_PROCESS': case 'PENDING_BILLING_INFO': return 'IN_REVIEW';
    case 'PREAPPROVED': return 'APPROVED';
    case 'DISAPPROVED': return 'REJECTED';
    case 'WITH_ISSUES': case 'DELETED': return 'DISABLED';
    case 'ARCHIVED': return 'COMPLETED';
    default: return 'DRAFT';
  }
}

export interface MetaCampaign {
  id: string; name: string; objective: string; status: string; effective_status: string;
  daily_budget?: string; lifetime_budget?: string;
}

export async function listCampaigns(graph: GraphClient, token: string, accountId: string) {
  return graph.getAll<MetaCampaign>(`${actId(accountId)}/campaigns`, {
    token, params: { fields: 'id,name,objective,status,effective_status,daily_budget,lifetime_budget' },
  });
}

export interface CreateCampaignInput {
  accountId: string;
  name: string;
  objective: Objective;
  specialAdCategories: string[];
  /** Campaign-level budget (Advantage campaign budget). Leave empty for ad-set budgets. */
  dailyBudget?: number;
}

export async function createCampaign(graph: GraphClient, token: string, i: CreateCampaignInput) {
  const body: Record<string, string | number | boolean | object | undefined> = {
    name: i.name,
    objective: i.objective,
    status: 'PAUSED',
    special_ad_categories: i.specialAdCategories.filter((c) => c !== 'NONE'),
  };
  if (i.dailyBudget) {
    body.daily_budget = toMinorUnits(i.dailyBudget);
    body.bid_strategy = 'LOWEST_COST_WITHOUT_CAP';
  } else {
    body.is_adset_budget_sharing_enabled = false;
  }
  return graph.post<{ id: string }>(`${actId(i.accountId)}/campaigns`, { token, body });
}

export interface GeoTarget { kind: 'country' | 'region' | 'city' | 'neighborhood' | 'zip'; key: string; name: string; radiusKm?: number }

export function buildTargeting(i: { geo: GeoTarget[]; ageMin?: number; ageMax?: number; locales?: number[] }) {
  const geo_locations: Record<string, unknown[]> = {};
  const add = (k: string, v: unknown) => { (geo_locations[k] ??= []).push(v); };
  for (const g of i.geo) {
    if (g.kind === 'country') add('countries', g.key);
    else if (g.kind === 'region') add('regions', { key: g.key });
    else if (g.kind === 'city') add('cities', g.radiusKm ? { key: g.key, radius: Math.round(g.radiusKm), distance_unit: 'kilometer' } : { key: g.key });
    else if (g.kind === 'neighborhood') add('neighborhoods', { key: g.key });
    else if (g.kind === 'zip') add('zips', { key: g.key });
  }
  return {
    geo_locations,
    age_min: Math.max(18, i.ageMin ?? 18),
    age_max: Math.min(65, i.ageMax ?? 65),
    ...(i.locales?.length ? { locales: i.locales } : {}),
  };
}

export interface CreateMessagingAdSetInput {
  accountId: string;
  campaignId: string;
  name: string;
  pageId: string;
  destination: 'WHATSAPP' | 'MESSENGER' | 'INSTAGRAM_DIRECT';
  dailyBudget?: number;
  targeting: ReturnType<typeof buildTargeting>;
  startTime?: string;
}

/** Ad set optimised for conversations started in a messaging app. */
export async function createMessagingAdSet(graph: GraphClient, token: string, i: CreateMessagingAdSetInput) {
  return graph.post<{ id: string }>(`${actId(i.accountId)}/adsets`, {
    token,
    body: {
      name: i.name,
      campaign_id: i.campaignId,
      status: 'PAUSED',
      optimization_goal: 'CONVERSATIONS',
      billing_event: 'IMPRESSIONS',
      destination_type: i.destination,
      promoted_object: { page_id: i.pageId },
      targeting: i.targeting,
      daily_budget: i.dailyBudget ? toMinorUnits(i.dailyBudget) : undefined,
      bid_strategy: i.dailyBudget ? 'LOWEST_COST_WITHOUT_CAP' : undefined,
      start_time: i.startTime,
    },
  });
}

export async function uploadAdImage(graph: GraphClient, token: string, accountId: string, bytes: Buffer, filename: string) {
  const form = new FormData();
  form.set('filename', new Blob([bytes as BlobPart]), filename);
  const r = await graph.post<{ images: Record<string, { hash: string }> }>(`${actId(accountId)}/adimages`, { token, form });
  const first = Object.values(r.images ?? {})[0];
  if (!first) throw new Error('Meta לא החזירה מזהה תמונה');
  return first.hash;
}

export async function createLinkCreative(graph: GraphClient, token: string, i: {
  accountId: string; name: string; pageId: string; message: string; headline: string; link: string;
  imageHash?: string; cta: 'WHATSAPP_MESSAGE' | 'MESSAGE_PAGE' | 'LEARN_MORE' | 'CONTACT_US' | 'SIGN_UP';
}) {
  const call_to_action = i.cta === 'WHATSAPP_MESSAGE'
    ? { type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } }
    : { type: i.cta, value: { link: i.link } };
  return graph.post<{ id: string }>(`${actId(i.accountId)}/adcreatives`, {
    token,
    body: {
      name: i.name,
      object_story_spec: {
        page_id: i.pageId,
        link_data: { message: i.message, name: i.headline, link: i.link, call_to_action, ...(i.imageHash ? { image_hash: i.imageHash } : {}) },
      },
    },
  });
}

export async function createAd(graph: GraphClient, token: string, i: { accountId: string; adSetId: string; creativeId: string; name: string }) {
  return graph.post<{ id: string }>(`${actId(i.accountId)}/ads`, {
    token, body: { name: i.name, adset_id: i.adSetId, creative: { creative_id: i.creativeId }, status: 'PAUSED' },
  });
}

export async function setStatus(graph: GraphClient, token: string, objectId: string, status: 'ACTIVE' | 'PAUSED') {
  return graph.post<{ success: boolean }>(objectId, { token, body: { status } });
}

export async function setDailyBudget(graph: GraphClient, token: string, objectId: string, amount: number) {
  return graph.post<{ success: boolean }>(objectId, { token, body: { daily_budget: toMinorUnits(amount) } });
}

export async function readStatus(graph: GraphClient, token: string, objectId: string) {
  return graph.get<{ id: string; status: string; effective_status: string; ad_review_feedback?: unknown }>(objectId, {
    token, params: { fields: 'id,status,effective_status' },
  });
}

export interface GeoSearchResult { key: string; name: string; type: string; country_code?: string; region?: string }

/** Official targeting search: resolves "Medellín", "El Poblado" etc. to Meta location keys. */
export async function searchLocations(graph: GraphClient, token: string, q: string, types: string[] = ['country', 'region', 'city', 'neighborhood']) {
  const r = await graph.get<{ data: GeoSearchResult[] }>('search', {
    token, params: { type: 'adgeolocation', q, location_types: types, limit: 25 },
  });
  return r.data;
}

/** Interest targeting search. Sensitive categories are filtered by the compliance engine afterwards. */
export async function searchInterests(graph: GraphClient, token: string, q: string) {
  const r = await graph.get<{ data: Array<{ id: string; name: string; audience_size_lower_bound?: number; audience_size_upper_bound?: number; path?: string[] }> }>(
    'search', { token, params: { type: 'adinterest', q, limit: 25 } },
  );
  return r.data;
}

export const MESSAGE_ACTIONS = [
  'onsite_conversion.messaging_conversation_started_7d',
];
export const LEAD_ACTIONS = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'];

export interface InsightRow {
  date_start: string; date_stop: string; spend?: string; impressions?: string; reach?: string; clicks?: string;
  campaign_id?: string; campaign_name?: string; adset_id?: string; ad_id?: string; ad_name?: string;
  actions?: Array<{ action_type: string; value: string }>;
  action_values?: Array<{ action_type: string; value: string }>;
  region?: string; age?: string; gender?: string;
}

export function sumActions(list: InsightRow['actions'], types: string[]) {
  return (list ?? []).filter((a) => types.includes(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0);
}

export async function getDailyInsights(graph: GraphClient, token: string, objectId: string, i: {
  level: 'account' | 'campaign' | 'adset' | 'ad'; since: string; until: string; breakdown?: 'region' | 'age' | 'gender';
}) {
  return graph.getAll<InsightRow>(`${objectId}/insights`, {
    token,
    params: {
      level: i.level,
      time_range: { since: i.since, until: i.until },
      time_increment: 1,
      fields: 'campaign_id,campaign_name,adset_id,ad_id,ad_name,spend,impressions,reach,clicks,actions,action_values',
      ...(i.breakdown ? { breakdowns: i.breakdown } : {}),
    },
  }, 5000);
}
