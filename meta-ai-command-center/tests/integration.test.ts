import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext } from '../src/main/context';
import { MemoryCipher } from '../src/main/security/cipher';
import { buildHandlers, dispatch } from '../src/main/ipc/handlers';
import * as s from '../src/main/db/schema';
import { stubFetch } from './helpers';

function metaStub() {
  return stubFetch({
    'GET me': () => ({ id: '42', name: 'דנה' }),
    'GET me/permissions': () => ({ data: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'ads_management', 'ads_read', 'business_management'].map((permission) => ({ permission, status: 'granted' })) }),
    'GET me/accounts': () => ({ data: [{ id: 'p1', name: 'מספרה', tasks: ['CREATE_CONTENT'], access_token: 'PAGE_TOKEN', is_published: true, business: { id: 'b1', name: 'עסק' } }] }),
    'GET me/businesses': () => ({ data: [{ id: 'b1', name: 'עסק', verification_status: 'not_verified' }] }),
    'GET me/adaccounts': () => ({ data: [{ id: 'act_9', account_id: '9', name: 'מודעות', currency: 'USD', account_status: 1, business: { id: 'b1', name: 'עסק' } }] }),
    'GET p1': () => ({ is_published: true }),
    'GET act_9': () => ({ account_status: 1 }),
    'GET b1': () => ({ verification_status: 'not_verified' }),
    'POST p1/feed': () => ({ id: 'p1_777' }),
    'GET p1_777': () => ({ id: 'p1_777', is_published: true, created_time: '2026-12-08T10:00:00+0000' }),
  });
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'mcc-'));
  const stub = metaStub();
  const ctx = await createContext({ dbFile: join(dir, 'db.sqlite'), migrationsDir: 'drizzle', backupDir: join(dir, 'backups'), cipher: new MemoryCipher(), fetchImpl: stub.fetch });
  const h = buildHandlers(ctx, { openExternal: async () => undefined, pickImage: async () => null, version: 'test', dataDir: dir, relaunch: () => undefined });
  return { ctx, h, stub, dir };
}

describe('end-to-end services', () => {
  it('connects, discovers, stores encrypted tokens, adds assets and runs health checks', async () => {
    const { ctx, h } = await setup();
    const r = await ctx.connections.saveConnection(1, 'EAAuserToken123', 3600, false);
    expect(r.discovered.map((a) => a.type).sort()).toEqual(['ad_account', 'business_portfolio', 'facebook_page']);
    const tokens = await ctx.db.select().from(s.tokens);
    expect(tokens.every((t) => !t.ciphertext.includes('EAAuserToken123'))).toBe(true);

    await h['meta.addAssets'](r.connectionId, r.discovered.map((a) => ({ type: a.type, metaId: a.metaId })));
    const assets = await h['assets.list']();
    expect(assets).toHaveLength(3);
    const page = assets.find((a) => a.type === 'facebook_page')!;
    expect(page.linkedAdAccountId).toBe('act_9');
    expect(page.permissionStatus).toBe('full');

    const report = await h['assets.health'](page.id);
    expect(report.items.find((i) => i.key === 'publishing')!.status).toBe('OK');
    expect(report.items.find((i) => i.key === 'security')!.status).toBe('UNVERIFIABLE');

    const again = await ctx.connections.rediscover(r.connectionId);
    expect(again.discovered.every((a) => a.alreadyAdded)).toBe(true);
    await ctx.tasks.stop();
  });

  it('publishes only after approval and verification, and never twice', async () => {
    const { ctx, h, stub } = await setup();
    const r = await ctx.connections.saveConnection(1, 'EAAtok', null, true);
    await ctx.connections.addAssets(r.connectionId, [{ type: 'facebook_page', metaId: 'p1' }]);
    const [page] = await h['assets.list']();
    const id = await h['content.create']({ assetId: page.id, title: 'פתיחה', body: 'פתחנו מספרה חדשה! קבעו תור.' });
    const sched = await h['content.schedule'](id, page.id, new Date(Date.now() + 60_000).toISOString(), false);
    expect(sched.verdict).toBe('needs_approval');
    await ctx.tasks.tick();
    expect(stub.calls.some((c) => c.url.pathname.endsWith('/p1/feed'))).toBe(false);

    await h['tasks.approve'](sched.taskId);
    await ctx.tasks.tick();
    const [item] = await h['content.list']();
    expect(item.status).toBe('PUBLISHED');
    expect(item.metaPostId).toBe('p1_777');

    await ctx.tasks.retryNow(sched.taskId);
    await ctx.tasks.tick();
    expect(stub.calls.filter((c) => c.method === 'POST' && c.url.pathname.endsWith('/p1/feed'))).toHaveLength(1);
    await ctx.tasks.stop();
  });

  it('refuses to schedule content that fails compliance', async () => {
    const { ctx, h } = await setup();
    const r = await ctx.connections.saveConnection(1, 'EAAtok', null, true);
    await ctx.connections.addAssets(r.connectionId, [{ type: 'facebook_page', metaId: 'p1' }]);
    const [page] = await h['assets.list']();
    const id = await h['content.create']({ assetId: page.id, title: 'x', body: 'אתה סובל מחובות? אנחנו כאן' });
    const [item] = await h['content.list']();
    expect(item.status).toBe('NEEDS_REVIEW');
    await expect(h['content.schedule'](id, page.id, new Date().toISOString(), true)).rejects.toThrow();
    await ctx.tasks.stop();
  });

  it('validates IPC input and rejects unknown channels', async () => {
    const { ctx, h } = await setup();
    await expect(dispatch(h, 'settings.update', [{ meta: { appId: 'not-a-number' } }])).rejects.toThrow('קלט לא תקין');
    await expect(dispatch(h, 'settings.update', [{ evil: true }])).rejects.toThrow('קלט לא תקין');
    await expect(dispatch(h, 'app.openExternal', ['https://evil.example.com'])).rejects.toThrow();
    await expect(dispatch(h, 'nope', [])).rejects.toThrow('ערוץ לא מוכר');
    await expect(dispatch(h, 'security.restore', ['../../etc/passwd'])).rejects.toThrow();
    const st = (await dispatch(h, 'settings.update', [{ meta: { appId: '1234567890' } }])) as { meta: { appId: string } };
    expect(st.meta.appId).toBe('1234567890');
    await ctx.tasks.stop();
  });

  it('keeps secrets out of the settings returned to the UI', async () => {
    const { ctx, h } = await setup();
    await h['settings.setSecret']('anthropic_api_key', 'sk-ant-secret');
    const st = JSON.stringify(await h['settings.get']());
    expect(st).not.toContain('sk-ant-secret');
    expect((await h['settings.secretStatus']()).anthropic_api_key).toBe(true);
    expect(await ctx.settings.getSecret('anthropic_api_key')).toBe('sk-ant-secret');
    const audit = JSON.stringify(await h['audit.list'](''));
    expect(audit).not.toContain('sk-ant-secret');
    await ctx.tasks.stop();
  });

  it('enforces the 50 asset limit', async () => {
    const { ctx } = await setup();
    const r = await ctx.connections.saveConnection(1, 'EAAtok', null, true);
    for (let i = 0; i < 49; i++) await ctx.db.insert(s.assets).values({ connectionId: r.connectionId, type: 'facebook_page', metaId: `x${i}`, name: `n${i}` });
    await expect(ctx.connections.addAssets(r.connectionId, [{ type: 'facebook_page', metaId: 'p1' }, { type: 'ad_account', metaId: 'act_9' }])).rejects.toThrow('50');
    await ctx.tasks.stop();
  });

  it('automation jobs wait while automation is stopped, user jobs do not', async () => {
    const { ctx } = await setup();
    ctx.tasks.register('noop', async () => 'ok');
    const user = await ctx.tasks.enqueue({ type: 'noop', label: 'u' });
    const auto = await ctx.tasks.enqueue({ type: 'noop', label: 'a', payload: { origin: 'automation' } });
    await ctx.tasks.tick();
    expect((await ctx.tasks.get(user.id))!.status).toBe('COMPLETED');
    expect((await ctx.tasks.get(auto.id))!.status).toBe('PENDING');
    await ctx.automation.resume();
    await ctx.tasks.tick();
    expect((await ctx.tasks.get(auto.id))!.status).toBe('COMPLETED');
    await ctx.tasks.stop();
  });
});
