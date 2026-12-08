// Official Facebook Login for a confidential web app (Authorization Code flow).
// The user signs in on facebook.com; the app never sees a password and never automates a browser.
// The redirect goes to {APP_URL}/api/meta/callback. The App Secret lives only on the server,
// so the code→token exchange returns a long-lived token directly (no separate relay needed).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { GraphClient, type FetchLike } from './graph-client';

export function createState(): string {
  return randomBytes(32).toString('base64url');
}

/** state is signed with the app secret so the callback can trust it without server-side storage. */
export function signState(state: string, secret: string): string {
  const sig = createHmac('sha256', secret).update(state).digest('base64url');
  return `${state}.${sig}`;
}

export function verifySignedState(signed: string | undefined, secret: string): boolean {
  if (!signed) return false;
  const [state, sig] = signed.split('.');
  if (!state || !sig) return false;
  const expected = createHmac('sha256', secret).update(state).digest('base64url');
  const a = Buffer.from(sig); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface AuthUrlInput {
  appId: string;
  version: string;
  redirectUri: string;
  signedState: string;
  scopes: string[];
  /** Facebook Login for Business configuration id (optional; replaces scopes when set). */
  configId?: string;
}

export function buildAuthUrl(i: AuthUrlInput): string {
  const qs = new URLSearchParams({ client_id: i.appId, redirect_uri: i.redirectUri, state: i.signedState, response_type: 'code' });
  if (i.configId) qs.set('config_id', i.configId);
  else qs.set('scope', i.scopes.join(','));
  return `https://www.facebook.com/${i.version}/dialog/oauth?${qs}`;
}

export interface TokenResult { accessToken: string; expiresIn: number | null; longLived: boolean }

/** Exchange the code for a short-lived token, then upgrade to a long-lived one (the secret is server-side). */
export async function exchangeCode(fetchImpl: FetchLike, i: {
  version: string; appId: string; appSecret: string; redirectUri: string; code: string;
}): Promise<TokenResult> {
  const graphHost = `https://graph.facebook.com/${i.version}`;
  const q1 = new URLSearchParams({ client_id: i.appId, client_secret: i.appSecret, redirect_uri: i.redirectUri, code: i.code });
  const r1 = await fetchImpl(`${graphHost}/oauth/access_token?${q1}`);
  const j1 = (await r1.json()) as { access_token?: string; expires_in?: number; error?: { message?: string } };
  if (!r1.ok || !j1.access_token) throw new Error(j1.error?.message ?? 'החלפת הקוד לטוקן נכשלה');

  const q2 = new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: i.appId, client_secret: i.appSecret, fb_exchange_token: j1.access_token });
  const r2 = await fetchImpl(`${graphHost}/oauth/access_token?${q2}`);
  const j2 = (await r2.json()) as { access_token?: string; expires_in?: number };
  if (r2.ok && j2.access_token) return { accessToken: j2.access_token, expiresIn: j2.expires_in ?? null, longLived: true };
  return { accessToken: j1.access_token, expiresIn: j1.expires_in ?? null, longLived: false };
}

/** Debug a token to read its scopes/expiry (optional, uses an app access token). */
export async function tokenExpiry(graph: GraphClient, token: string, appId: string, appSecret: string) {
  const r = await graph.get<{ data?: { expires_at?: number; data_access_expires_at?: number } }>('debug_token', {
    token: `${appId}|${appSecret}`, params: { input_token: token },
  });
  const exp = r.data?.expires_at ? new Date(r.data.expires_at * 1000).toISOString() : null;
  const dae = r.data?.data_access_expires_at ? new Date(r.data.data_access_expires_at * 1000).toISOString() : null;
  return { expiresAt: exp, dataAccessExpiresAt: dae };
}
