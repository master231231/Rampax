// Finds the assets a connected Facebook user can manage, using only documented Graph API edges.
// A missing permission does not abort discovery: that edge is skipped and reported.
import type { AssetType, DiscoveredAsset } from '@shared/types';
import { GraphClient, MetaApiError } from './graph-client';

export interface DiscoveredPage extends DiscoveredAsset {
  type: 'facebook_page';
  pageAccessToken: string | null;
  details: { category?: string; followers?: number; isPublished?: boolean; instagramId?: string; about?: string; website?: string; phone?: string };
}

export interface DiscoveryResult {
  me: { id: string; name: string };
  granted: string[];
  declined: string[];
  assets: Array<DiscoveredAsset & { pageAccessToken?: string | null; details?: Record<string, unknown> }>;
  warnings: string[];
}

interface PageRow {
  id: string; name: string; category?: string; tasks?: string[]; access_token?: string;
  picture?: { data?: { url?: string } }; followers_count?: number; is_published?: boolean;
  about?: string; website?: string; phone?: string;
  instagram_business_account?: { id: string; username?: string; profile_picture_url?: string; followers_count?: number };
  business?: { id: string; name: string };
}

interface AdAccountRow {
  id: string; account_id: string; name: string; currency?: string; timezone_name?: string;
  account_status?: number; disable_reason?: number; amount_spent?: string; spend_cap?: string;
  business?: { id: string; name: string };
}

async function edge<T>(warnings: string[], label: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof MetaApiError && err.kind === 'token') throw err;
    warnings.push(`${label}: ${err instanceof MetaApiError ? err.hebrew : (err as Error).message}`);
    return null;
  }
}

export async function discoverAssets(graph: GraphClient, token: string): Promise<DiscoveryResult> {
  const warnings: string[] = [];
  const me = await graph.get<{ id: string; name: string }>('me', { token, params: { fields: 'id,name' } });
  const perms = await graph.get<{ data: Array<{ permission: string; status: string }> }>('me/permissions', { token });
  const granted = perms.data.filter((p) => p.status === 'granted').map((p) => p.permission);
  const declined = perms.data.filter((p) => p.status !== 'granted').map((p) => p.permission);
  const has = (p: string) => granted.includes(p);
  const assets: DiscoveryResult['assets'] = [];
  const base = (type: AssetType, metaId: string, name: string): DiscoveredAsset => ({
    type, metaId, name, pictureUrl: null, businessId: null, businessName: null, linkedAdAccountId: null, tasks: [], alreadyAdded: false,
  });

  if (has('pages_show_list')) {
    const pages = await edge(warnings, 'דפים', () => graph.getAll<PageRow>('me/accounts', {
      token,
      params: {
        fields: 'id,name,category,tasks,access_token,picture{url},followers_count,is_published,about,website,phone,business{id,name},instagram_business_account{id,username,profile_picture_url,followers_count}',
      },
    }));
    for (const p of pages ?? []) {
      assets.push({
        ...base('facebook_page', p.id, p.name),
        pictureUrl: p.picture?.data?.url ?? null,
        businessId: p.business?.id ?? null,
        businessName: p.business?.name ?? null,
        tasks: p.tasks ?? [],
        pageAccessToken: p.access_token ?? null,
        details: {
          category: p.category, followers: p.followers_count, isPublished: p.is_published,
          instagramId: p.instagram_business_account?.id, about: p.about, website: p.website, phone: p.phone,
        },
      });
      const ig = p.instagram_business_account;
      if (ig) {
        assets.push({
          ...base('instagram_account', ig.id, ig.username ? `@${ig.username}` : `Instagram ${ig.id}`),
          pictureUrl: ig.profile_picture_url ?? null,
          businessId: p.business?.id ?? null,
          businessName: p.business?.name ?? null,
          details: { username: ig.username, followers: ig.followers_count, pageMetaId: p.id },
        });
      }
    }
  } else warnings.push('דפים: ההרשאה pages_show_list לא ניתנה');

  const businesses = has('business_management')
    ? await edge(warnings, 'Business Portfolios', () => graph.getAll<{ id: string; name: string; verification_status?: string }>('me/businesses', {
        token, params: { fields: 'id,name,verification_status' },
      }))
    : (warnings.push('Business Portfolios: ההרשאה business_management לא ניתנה'), null);
  for (const b of businesses ?? []) {
    assets.push({ ...base('business_portfolio', b.id, b.name), businessId: b.id, businessName: b.name, details: { verificationStatus: b.verification_status } });
  }

  if (has('ads_read') || has('ads_management')) {
    const accounts = await edge(warnings, 'חשבונות מודעות', () => graph.getAll<AdAccountRow>('me/adaccounts', {
      token, params: { fields: 'id,account_id,name,currency,timezone_name,account_status,disable_reason,amount_spent,spend_cap,business{id,name}' },
    }));
    for (const a of accounts ?? []) {
      assets.push({
        ...base('ad_account', a.id, a.name || a.id),
        businessId: a.business?.id ?? null,
        businessName: a.business?.name ?? null,
        details: {
          currency: a.currency, timezone: a.timezone_name, accountStatus: a.account_status,
          disableReason: a.disable_reason, amountSpent: a.amount_spent, spendCap: a.spend_cap,
        },
      });
    }
  } else warnings.push('חשבונות מודעות: ההרשאות ads_read / ads_management לא ניתנו');

  if (has('whatsapp_business_management')) {
    for (const b of businesses ?? []) {
      const wabas = await edge(warnings, `WhatsApp (${b.name})`, () => graph.getAll<{ id: string; name?: string; account_review_status?: string }>(
        `${b.id}/owned_whatsapp_business_accounts`, { token, params: { fields: 'id,name,account_review_status' } },
      ));
      for (const w of wabas ?? []) {
        const phones = await edge(warnings, `מספרי WhatsApp (${w.name ?? w.id})`, () => graph.getAll<{ id: string; display_phone_number: string; quality_rating?: string }>(
          `${w.id}/phone_numbers`, { token, params: { fields: 'id,display_phone_number,quality_rating' } },
        ));
        assets.push({
          ...base('whatsapp_account', w.id, w.name ?? `WhatsApp ${w.id}`),
          businessId: b.id, businessName: b.name,
          details: { reviewStatus: w.account_review_status, phoneNumbers: (phones ?? []).map((p) => ({ id: p.id, display: p.display_phone_number, quality: p.quality_rating })) },
        });
      }
    }
  }

  // Link each page to an ad account of the same business when there is exactly one.
  const adByBusiness = new Map<string, string[]>();
  for (const a of assets) if (a.type === 'ad_account' && a.businessId) adByBusiness.set(a.businessId, [...(adByBusiness.get(a.businessId) ?? []), a.metaId]);
  for (const a of assets) {
    if (a.type === 'facebook_page' && a.businessId) {
      const list = adByBusiness.get(a.businessId) ?? [];
      if (list.length === 1) a.linkedAdAccountId = list[0];
    }
  }

  return { me, granted, declined, assets, warnings };
}
