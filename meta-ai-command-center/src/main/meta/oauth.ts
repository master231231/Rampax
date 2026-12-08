// Official Facebook Login (Authorization Code flow with PKCE) for a desktop app.
// The user signs in on facebook.com in their own browser; this app never sees a password
// and never automates the browser. The callback reaches a loopback server on 127.0.0.1.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { FetchLike } from './graph-client';
import { classifyMetaError } from './graph-client';

export function base64url(buf: Buffer) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface Pkce { verifier: string; challenge: string; method: 'S256' }

export function createPkce(): Pkce {
  const verifier = base64url(randomBytes(48)); // 64 chars, within RFC 7636's 43-128
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge, method: 'S256' };
}

export function createState() {
  return base64url(randomBytes(32));
}

export function statesMatch(expected: string, received: string | null | undefined) {
  if (!received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface AuthUrlInput {
  appId: string;
  version: string;
  redirectUri: string;
  state: string;
  pkce: Pkce;
  scopes: string[];
  /** Facebook Login for Business configuration; when set, Meta uses it instead of `scope`. */
  configId?: string;
}

export function buildAuthUrl(i: AuthUrlInput): string {
  if (!/^\d{5,20}$/.test(i.appId)) throw new Error('מזהה אפליקציית Meta (App ID) אינו תקין');
  const p = new URLSearchParams({
    client_id: i.appId,
    redirect_uri: i.redirectUri,
    state: i.state,
    response_type: 'code',
    code_challenge: i.pkce.challenge,
    code_challenge_method: i.pkce.method,
  });
  if (i.configId) p.set('config_id', i.configId);
  else p.set('scope', i.scopes.join(','));
  return `https://www.facebook.com/${i.version}/dialog/oauth?${p}`;
}

export function loopbackRedirectUri(port: number) {
  return `http://localhost:${port}/oauth/callback`;
}

export interface CallbackResult { code: string; state: string }

export class OAuthCallbackError extends Error {
  constructor(message: string, public reason: string) { super(message); }
}

const PAGE = (title: string, body: string) => `<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8">
<title>${title}</title><body style="font-family:system-ui;background:#0b1020;color:#e6e9f2;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h1 style="font-size:22px">${title}</h1><p>${body}</p></div></body></html>`;

/**
 * Listens once on 127.0.0.1:<port>/oauth/callback and resolves with the code after checking `state`.
 * Rejects on mismatch, on an error from Meta (user cancelled), or on timeout.
 */
export function waitForCallback(port: number, expectedState: string, timeoutMs = 10 * 60_000): {
  promise: Promise<CallbackResult>;
  close: () => void;
} {
  let server: Server | null = null;
  let timer: NodeJS.Timeout | null = null;
  const close = () => {
    if (timer) clearTimeout(timer);
    server?.close();
    server = null;
  };
  const promise = new Promise<CallbackResult>((resolve, reject) => {
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://localhost:${port}`);
      if (url.pathname !== '/oauth/callback') { res.writeHead(404).end(); return; }
      const send = (status: number, title: string, body: string) => {
        res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(PAGE(title, body));
      };
      const state = url.searchParams.get('state');
      if (!statesMatch(expectedState, state)) {
        send(400, 'הבקשה נדחתה', 'קוד האבטחה (state) אינו תואם. נסה להתחבר שוב מתוך האפליקציה.');
        close();
        reject(new OAuthCallbackError('State mismatch', 'state_mismatch'));
        return;
      }
      const error = url.searchParams.get('error');
      if (error) {
        send(200, 'החיבור בוטל', 'לא ניתנה הרשאה. אפשר לסגור את החלון ולחזור לאפליקציה.');
        close();
        reject(new OAuthCallbackError(url.searchParams.get('error_description') ?? error, url.searchParams.get('error_reason') ?? error));
        return;
      }
      const code = url.searchParams.get('code');
      if (!code) { send(400, 'שגיאה', 'לא התקבל קוד הרשאה.'); close(); reject(new OAuthCallbackError('No code', 'no_code')); return; }
      send(200, 'החיבור הצליח', 'אפשר לסגור את החלון ולחזור ל-META AI COMMAND CENTER.');
      close();
      resolve({ code, state: state! });
    });
    server.on('error', (err) => { close(); reject(new OAuthCallbackError(`לא ניתן להאזין בפורט ${port}: ${err.message}`, 'listen_failed')); });
    server.listen(port, '127.0.0.1');
    timer = setTimeout(() => { close(); reject(new OAuthCallbackError('תם הזמן להתחברות', 'timeout')); }, timeoutMs);
  });
  return { promise, close };
}

export interface TokenResult {
  accessToken: string;
  expiresIn: number | null;
  longLived: boolean;
}

/** PKCE exchange: no app secret on the desktop. Meta returns a short-lived user token. */
export async function exchangeCodePkce(fetchImpl: FetchLike, i: {
  version: string; appId: string; redirectUri: string; code: string; verifier: string;
}): Promise<TokenResult> {
  const qs = new URLSearchParams({ client_id: i.appId, redirect_uri: i.redirectUri, code: i.code, code_verifier: i.verifier });
  const res = await fetchImpl(`https://graph.facebook.com/${i.version}/oauth/access_token?${qs}`);
  const json = (await res.json()) as { access_token?: string; expires_in?: number; error?: unknown };
  if (!res.ok || !json.access_token) throw classifyMetaError(res.status, json);
  return { accessToken: json.access_token, expiresIn: json.expires_in ?? null, longLived: false };
}

/**
 * Exchange on the auth relay (server/auth-relay), which holds the app secret, swaps the code
 * and then trades the short-lived token for a long-lived one. The relay keeps no tokens.
 */
export async function exchangeCodeViaRelay(fetchImpl: FetchLike, relayUrl: string, clientKey: string, i: {
  code: string; verifier: string; redirectUri: string;
}): Promise<TokenResult> {
  const res = await fetchImpl(`${relayUrl.replace(/\/$/, '')}/oauth/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${clientKey}` },
    body: JSON.stringify({ code: i.code, code_verifier: i.verifier, redirect_uri: i.redirectUri }),
  });
  const json = (await res.json()) as { access_token?: string; expires_in?: number; long_lived?: boolean; error?: string };
  if (!res.ok || !json.access_token) throw new Error(`שרת האימות החזיר שגיאה: ${json.error ?? res.status}`);
  return { accessToken: json.access_token, expiresIn: json.expires_in ?? null, longLived: !!json.long_lived };
}
