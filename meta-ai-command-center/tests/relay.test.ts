import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { configFromEnv, createRelay, type RelayConfig } from '../server/auth-relay/index';

const cfg: RelayConfig = { appId: '1234567', appSecret: 'secret', clientKey: 'k'.repeat(40), publicUrl: 'https://relay.example', graphVersion: 'v27.0', loopbackPort: 53682, webhookVerifyToken: 'vt' };
let close: (() => void) | null = null;
afterEach(() => close?.());

async function start(fetchImpl: Parameters<typeof createRelay>[1]) {
  const srv = createRelay(cfg, fetchImpl);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  close = () => srv.close();
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}
const ok = (j: unknown) => ({ ok: true, status: 200, json: async () => j });

describe('auth relay', () => {
  it('exchanges code then upgrades to a long-lived token, sending the secret only to Graph', async () => {
    const calls: string[] = [];
    const base = await start(async (u) => { calls.push(u); return calls.length === 1 ? ok({ access_token: 'short', expires_in: 3600 }) : ok({ access_token: 'long', expires_in: 5184000 }); });
    const r = await fetch(`${base}/oauth/exchange`, { method: 'POST', headers: { authorization: `Bearer ${cfg.clientKey}` }, body: JSON.stringify({ code: 'c', code_verifier: 'v', redirect_uri: 'http://localhost:53682/oauth/callback' }) });
    expect(await r.json()).toEqual({ access_token: 'long', expires_in: 5184000, long_lived: true });
    expect(calls[0]).toContain('graph.facebook.com/v27.0/oauth/access_token');
    expect(calls[0]).toContain('code_verifier=v');
    expect(calls[1]).toContain('grant_type=fb_exchange_token');
  });

  it('rejects a wrong client key and a foreign redirect_uri', async () => {
    const base = await start(async () => ok({}));
    const bad = await fetch(`${base}/oauth/exchange`, { method: 'POST', headers: { authorization: 'Bearer nope' }, body: '{}' });
    expect(bad.status).toBe(401);
    const foreign = await fetch(`${base}/oauth/exchange`, { method: 'POST', headers: { authorization: `Bearer ${cfg.clientKey}` }, body: JSON.stringify({ code: 'c', code_verifier: 'v', redirect_uri: 'https://evil.example/cb' }) });
    expect(((await foreign.json()) as { error: string }).error).toBe('redirect_uri_not_allowed');
  });

  it('reports a short-lived token honestly when the upgrade fails', async () => {
    let n = 0;
    const base = await start(async () => (++n === 1 ? ok({ access_token: 'short', expires_in: 3600 }) : { ok: false, status: 400, json: async () => ({ error: {} }) }));
    const r = await fetch(`${base}/oauth/exchange`, { method: 'POST', headers: { authorization: `Bearer ${cfg.clientKey}` }, body: JSON.stringify({ code: 'c', code_verifier: 'v', redirect_uri: 'https://relay.example/oauth/callback' }) });
    expect(((await r.json()) as { long_lived: boolean }).long_lived).toBe(false);
  });

  it('forwards the callback to the desktop loopback with only code/state', async () => {
    const base = await start(async () => ok({}));
    const r = await fetch(`${base}/oauth/callback?code=abc&state=xyz&junk=1`, { redirect: 'manual' });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('http://localhost:53682/oauth/callback?code=abc&state=xyz');
  });

  it('verifies webhook handshake and signatures', async () => {
    const base = await start(async () => ok({}));
    expect(await (await fetch(`${base}/webhooks/meta?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42`)).text()).toBe('42');
    expect((await fetch(`${base}/webhooks/meta?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42`)).status).toBe(403);
    const body = '{"object":"page"}';
    const sig = 'sha256=' + createHmac('sha256', 'secret').update(body).digest('hex');
    expect((await fetch(`${base}/webhooks/meta`, { method: 'POST', headers: { 'x-hub-signature-256': sig }, body })).status).toBe(200);
    expect((await fetch(`${base}/webhooks/meta`, { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=00' }, body })).status).toBe(401);
  });

  it('refuses insecure configuration', () => {
    const env = { META_APP_ID: '1', META_APP_SECRET: 's', RELAY_CLIENT_KEY: 'x'.repeat(40), PUBLIC_URL: 'http://relay' };
    expect(() => configFromEnv(env)).toThrow(/https/);
    expect(() => configFromEnv({ ...env, PUBLIC_URL: 'https://r', RELAY_CLIENT_KEY: 'short' })).toThrow(/32/);
  });
});
