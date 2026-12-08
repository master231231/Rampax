// Minimal auth relay for META AI COMMAND CENTER.
// Why it exists: the Meta App Secret must never ship inside a desktop app. Without this relay the app
// uses PKCE and receives a short-lived user token. With it, the relay (which alone holds the secret)
// swaps the code and trades the token for a long-lived one. The relay stores NO tokens and NO logs of them.
//
// Endpoints:
//   GET  /health
//   GET  /oauth/callback   – Meta redirects here (redirectMode=relay); forwards code+state to the desktop loopback
//   POST /oauth/exchange   – {code, code_verifier, redirect_uri} with "Authorization: Bearer <RELAY_CLIENT_KEY>"
//   GET  /webhooks/meta    – webhook verification handshake (hub.challenge)
//   POST /webhooks/meta    – checks X-Hub-Signature-256, acknowledges. Forwarding events to desktops is NOT implemented.
//
// Env: META_APP_ID, META_APP_SECRET, RELAY_CLIENT_KEY, PUBLIC_URL (https://…), GRAPH_VERSION (v27.0),
//      LOOPBACK_PORT (53682), WEBHOOK_VERIFY_TOKEN (optional), PORT (8787)
// Deploy behind HTTPS (a reverse proxy or a platform that terminates TLS). Meta rejects http redirect URIs.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export interface RelayConfig {
  appId: string;
  appSecret: string;
  clientKey: string;
  publicUrl: string;
  graphVersion: string;
  loopbackPort: number;
  webhookVerifyToken?: string;
}

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const MAX_BODY = 64 * 1024;

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json',
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers,
  });
  res.end(text);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) { reject(new Error('too_large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Simple fixed-window limiter per IP. */
function limiter(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; at: number }>();
  return (key: string) => {
    const now = Date.now(); const h = hits.get(key);
    if (!h || now - h.at > windowMs) { hits.set(key, { n: 1, at: now }); return true; }
    h.n += 1; return h.n <= max;
  };
}

export function createRelay(cfg: RelayConfig, fetchImpl: Fetch = fetch as unknown as Fetch) {
  const graph = `https://graph.facebook.com/${cfg.graphVersion}`;
  const allowedRedirects = new Set([
    `${cfg.publicUrl.replace(/\/$/, '')}/oauth/callback`,
    `http://localhost:${cfg.loopbackPort}/oauth/callback`,
  ]);
  const allow = limiter(30, 60_000);

  async function exchange(req: IncomingMessage, res: ServerResponse) {
    const auth = req.headers.authorization ?? '';
    if (!auth.startsWith('Bearer ') || !safeEqual(auth.slice(7), cfg.clientKey)) return send(res, 401, { error: 'unauthorized' });
    let body: { code?: unknown; code_verifier?: unknown; redirect_uri?: unknown };
    try { body = JSON.parse((await readBody(req)).toString('utf8')); } catch { return send(res, 400, { error: 'invalid_body' }); }
    const { code, code_verifier, redirect_uri } = body;
    if (typeof code !== 'string' || typeof code_verifier !== 'string' || typeof redirect_uri !== 'string' || code.length > 2000 || code_verifier.length > 200)
      return send(res, 400, { error: 'invalid_request' });
    if (!allowedRedirects.has(redirect_uri)) return send(res, 400, { error: 'redirect_uri_not_allowed' });

    const q1 = new URLSearchParams({ client_id: cfg.appId, client_secret: cfg.appSecret, redirect_uri, code, code_verifier });
    const r1 = await fetchImpl(`${graph}/oauth/access_token?${q1}`);
    const j1 = (await r1.json()) as { access_token?: string; expires_in?: number; error?: { message?: string } };
    if (!r1.ok || !j1.access_token) return send(res, 400, { error: j1.error?.message ?? 'code_exchange_failed' });

    const q2 = new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: cfg.appId, client_secret: cfg.appSecret, fb_exchange_token: j1.access_token });
    const r2 = await fetchImpl(`${graph}/oauth/access_token?${q2}`);
    const j2 = (await r2.json()) as { access_token?: string; expires_in?: number };
    if (r2.ok && j2.access_token) return send(res, 200, { access_token: j2.access_token, expires_in: j2.expires_in ?? null, long_lived: true });
    // Long-lived exchange failed: return the short-lived token honestly marked as such.
    return send(res, 200, { access_token: j1.access_token, expires_in: j1.expires_in ?? null, long_lived: false });
  }

  function callback(url: URL, res: ServerResponse) {
    const out = new URLSearchParams();
    for (const k of ['code', 'state', 'error', 'error_reason', 'error_description']) {
      const v = url.searchParams.get(k); if (v) out.set(k, v.slice(0, 2000));
    }
    return send(res, 302, 'redirecting', { location: `http://localhost:${cfg.loopbackPort}/oauth/callback?${out}` });
  }

  async function webhook(req: IncomingMessage, url: URL, res: ServerResponse) {
    if (!cfg.webhookVerifyToken) return send(res, 404, { error: 'webhooks_disabled' });
    if (req.method === 'GET') {
      const ok = url.searchParams.get('hub.mode') === 'subscribe' && safeEqual(url.searchParams.get('hub.verify_token') ?? '', cfg.webhookVerifyToken);
      return ok ? send(res, 200, url.searchParams.get('hub.challenge') ?? '') : send(res, 403, { error: 'forbidden' });
    }
    const raw = await readBody(req);
    const sig = String(req.headers['x-hub-signature-256'] ?? '');
    const expected = 'sha256=' + createHmac('sha256', cfg.appSecret).update(raw).digest('hex');
    if (!safeEqual(sig, expected)) return send(res, 401, { error: 'bad_signature' });
    return send(res, 200, { received: true, forwarded: false });
  }

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://relay');
      const ip = req.socket.remoteAddress ?? 'unknown';
      if (!allow(ip)) return send(res, 429, { error: 'rate_limited' });
      if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });
      if (req.method === 'GET' && url.pathname === '/oauth/callback') return callback(url, res);
      if (req.method === 'POST' && url.pathname === '/oauth/exchange') return await exchange(req, res);
      if (url.pathname === '/webhooks/meta' && (req.method === 'GET' || req.method === 'POST')) return await webhook(req, url, res);
      return send(res, 404, { error: 'not_found' });
    } catch (e) {
      return send(res, (e as Error).message === 'too_large' ? 413 : 500, { error: 'server_error' });
    }
  });
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): RelayConfig {
  const need = (k: string) => { const v = env[k]; if (!v) throw new Error(`Missing env ${k}`); return v; };
  const publicUrl = need('PUBLIC_URL');
  if (!publicUrl.startsWith('https://')) throw new Error('PUBLIC_URL must be https://');
  const clientKey = need('RELAY_CLIENT_KEY');
  if (clientKey.length < 32) throw new Error('RELAY_CLIENT_KEY must be at least 32 characters');
  return {
    appId: need('META_APP_ID'), appSecret: need('META_APP_SECRET'), clientKey, publicUrl,
    graphVersion: env.GRAPH_VERSION ?? 'v27.0', loopbackPort: Number(env.LOOPBACK_PORT ?? 53682), webhookVerifyToken: env.WEBHOOK_VERIFY_TOKEN,
  };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const port = Number(process.env.PORT ?? 8787);
  createRelay(configFromEnv()).listen(port, () => console.log(`auth relay listening on :${port}`));
}
