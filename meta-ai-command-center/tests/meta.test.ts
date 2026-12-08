import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { GraphClient, classifyMetaError, parseUsageHeaders } from '../src/main/meta/graph-client';
import { base64url, buildAuthUrl, createPkce, createState, statesMatch, waitForCallback, exchangeCodePkce } from '../src/main/meta/oauth';
import { discoverAssets } from '../src/main/meta/discovery';
import { buildTargeting, mapEffectiveStatus, sumActions, createCampaign } from '../src/main/meta/ads';
import { publishPagePost, canScheduleOnMeta } from '../src/main/meta/publishing';
import { runHealthChecks, readinessScore, overallOf } from '../src/main/meta/health';
import { redact } from '../src/main/services/audit';
import { stubFetch } from './helpers';

describe('oauth', () => {
  it('creates an S256 PKCE pair', () => {
    const p = createPkce();
    expect(p.verifier.length).toBeGreaterThanOrEqual(43);
    expect(p.challenge).toBe(base64url(createHash('sha256').update(p.verifier).digest()));
  });
  it('builds the official dialog URL with state and PKCE', () => {
    const url = new URL(buildAuthUrl({ appId: '123456789', version: 'v27.0', redirectUri: 'http://localhost:53682/oauth/callback', state: 's', pkce: createPkce(), scopes: ['ads_read', 'pages_show_list'] }));
    expect(url.origin + url.pathname).toBe('https://www.facebook.com/v27.0/dialog/oauth');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toBe('ads_read,pages_show_list');
    expect(url.searchParams.get('state')).toBe('s');
  });
  it('rejects an invalid App ID', () => {
    expect(() => buildAuthUrl({ appId: 'abc', version: 'v27.0', redirectUri: 'x', state: 's', pkce: createPkce(), scopes: [] })).toThrow();
  });
  it('compares state in constant time and rejects mismatches', () => {
    const s = createState();
    expect(statesMatch(s, s)).toBe(true);
    expect(statesMatch(s, s + 'x')).toBe(false);
    expect(statesMatch(s, null)).toBe(false);
  });
  it('loopback server accepts the matching state and rejects a forged one', async () => {
    const port = 50000 + Math.floor(Math.random() * 5000);
    const state = createState();
    const ok = waitForCallback(port, state, 5000);
    await new Promise((r) => setTimeout(r, 50));
    const res = await fetch(`http://127.0.0.1:${port}/oauth/callback?code=abc&state=${state}`);
    expect(res.status).toBe(200);
    expect(await ok.promise).toEqual({ code: 'abc', state });

    const bad = waitForCallback(port + 1, state, 5000);
    const caught = bad.promise.catch((e) => e.reason);
    await new Promise((r) => setTimeout(r, 50));
    await fetch(`http://127.0.0.1:${port + 1}/oauth/callback?code=abc&state=forged`);
    expect(await caught).toBe('state_mismatch');
  });
  it('exchanges the code with the verifier and no secret', async () => {
    const s = stubFetch({ 'GET oauth/access_token': () => ({ access_token: 'EAAtoken', expires_in: 5000 }) });
    const r = await exchangeCodePkce(s.fetch, { version: 'v27.0', appId: '1', redirectUri: 'r', code: 'c', verifier: 'v' });
    expect(r.accessToken).toBe('EAAtoken');
    expect(s.calls[0].url.searchParams.get('code_verifier')).toBe('v');
    expect(s.calls[0].url.searchParams.has('client_secret')).toBe(false);
  });
});

describe('graph client', () => {
  it('classifies errors', () => {
    expect(classifyMetaError(400, { error: { code: 190 } }).kind).toBe('token');
    expect(classifyMetaError(400, { error: { code: 17 } }).kind).toBe('rate_limit');
    expect(classifyMetaError(403, { error: { code: 200 } }).kind).toBe('permission');
    expect(classifyMetaError(500, { error: { code: 2 } }).retryable).toBe(true);
  });
  it('reads usage headers', () => {
    const h = new Headers({ 'x-app-usage': JSON.stringify({ call_count: 87, total_time: 12 }) });
    expect(parseUsageHeaders(h)?.maxPct).toBe(87);
  });
  it('follows paging only on the Graph host', async () => {
    let n = 0;
    const s = stubFetch({ 'GET me/accounts': () => (++n === 1 ? { data: [{ id: 1 }], paging: { next: 'https://graph.facebook.com/v27.0/me/accounts?after=x' } } : { data: [{ id: 2 }] }) });
    const g = new GraphClient('v27.0', s.fetch);
    expect(await g.getAll('me/accounts', { token: 't' })).toHaveLength(2);
  });
  it('rejects malformed versions', () => {
    expect(() => new GraphClient('27')).toThrow();
  });
});

describe('discovery', () => {
  it('finds pages, IG, portfolios, ad accounts; skips edges without permission', async () => {
    const s = stubFetch({
      'GET me': () => ({ id: '42', name: 'דנה' }),
      'GET me/permissions': () => ({ data: [
        { permission: 'pages_show_list', status: 'granted' }, { permission: 'ads_read', status: 'granted' },
        { permission: 'business_management', status: 'declined' },
      ] }),
      'GET me/accounts': () => ({ data: [{ id: 'p1', name: 'מספרה', tasks: ['CREATE_CONTENT'], access_token: 'PAGE', business: { id: 'b1', name: 'עסק' }, instagram_business_account: { id: 'ig1', username: 'salon' } }] }),
      'GET me/adaccounts': () => ({ data: [{ id: 'act_9', account_id: '9', name: 'מודעות', business: { id: 'b1', name: 'עסק' } }] }),
    });
    const r = await discoverAssets(new GraphClient('v27.0', s.fetch), 't');
    expect(r.assets.map((a) => a.type).sort()).toEqual(['ad_account', 'facebook_page', 'instagram_account']);
    expect(r.assets.find((a) => a.type === 'facebook_page')!.linkedAdAccountId).toBe('act_9');
    expect(r.warnings.join()).toContain('business_management');
  });
});

describe('ads & publishing', () => {
  it('builds targeting with age floor 18 and geo keys', () => {
    const t = buildTargeting({ geo: [{ kind: 'country', key: 'CO', name: 'Colombia' }, { kind: 'city', key: '123', name: 'Medellín', radiusKm: 10 }], ageMin: 16 });
    expect(t.age_min).toBe(18);
    expect(t.geo_locations).toEqual({ countries: ['CO'], cities: [{ key: '123', radius: 10, distance_unit: 'kilometer' }] });
  });
  it('maps effective statuses', () => {
    expect(mapEffectiveStatus('DISAPPROVED')).toBe('REJECTED');
    expect(mapEffectiveStatus('PENDING_REVIEW')).toBe('IN_REVIEW');
    expect(mapEffectiveStatus('CAMPAIGN_PAUSED')).toBe('PAUSED');
  });
  it('sums message actions', () => {
    expect(sumActions([{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '7' }, { action_type: 'link_click', value: '3' }], ['onsite_conversion.messaging_conversation_started_7d'])).toBe(7);
  });
  it('creates campaigns PAUSED', async () => {
    const s = stubFetch({ 'POST act_1/campaigns': () => ({ id: 'c1' }) });
    await createCampaign(new GraphClient('v27.0', s.fetch), 't', { accountId: '1', name: 'n', objective: 'OUTCOME_ENGAGEMENT', specialAdCategories: ['NONE'] });
    const body = new URLSearchParams(s.calls[0].body);
    expect(body.get('status')).toBe('PAUSED');
    expect(body.get('special_ad_categories')).toBe('[]');
  });
  it('publishes a page post and schedules only inside Meta window', async () => {
    const s = stubFetch({ 'POST p1/feed': () => ({ id: 'p1_99' }) });
    expect((await publishPagePost(new GraphClient('v27.0', s.fetch), { pageId: 'p1', pageToken: 'x', message: 'שלום' })).postId).toBe('p1_99');
    expect(canScheduleOnMeta(new Date(Date.now() + 60_000))).toBe(false);
    expect(canScheduleOnMeta(new Date(Date.now() + 86_400_000))).toBe(true);
  });
});

describe('health', () => {
  it('reports UNVERIFIABLE for checks the API cannot do and never counts them as OK', async () => {
    const s = stubFetch({ 'GET me': () => ({ id: '1' }), 'GET act_1': () => ({ account_status: 1 }) });
    const items = await runHealthChecks(new GraphClient('v27.0', s.fetch), { type: 'ad_account', metaId: 'act_1', userToken: 't', tokenExpiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), granted: ['ads_management', 'ads_read'] });
    expect(items.find((i) => i.key === 'payment')!.status).toBe('UNVERIFIABLE');
    expect(items.find((i) => i.key === 'security')!.status).toBe('UNVERIFIABLE');
    expect(overallOf(items)).toBe('OK');
    expect(readinessScore(items)).toBeLessThan(100);
  });
  it('fails when the connection is rejected', async () => {
    const s = stubFetch({ 'GET me': () => new Response(JSON.stringify({ error: { code: 190, message: 'expired' } }), { status: 400 }) });
    const items = await runHealthChecks(new GraphClient('v27.0', s.fetch), { type: 'facebook_page', metaId: 'p', userToken: 't', tokenExpiresAt: null, granted: [] });
    expect(overallOf(items)).toBe('ERROR');
  });
});

describe('audit redaction', () => {
  it('removes tokens and secrets', () => {
    expect(redact({ access_token: 'x', nested: { url: 'https://g?access_token=EAAsecret&x=1' }, appSecret: 'y' }))
      .toEqual({ access_token: '***', nested: { url: 'https://g?access_token=***&x=1' }, appSecret: '***' });
  });
});
