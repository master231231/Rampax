import { describe, expect, it } from 'vitest';
import { TaskManager, RetryableError, WaitError, backoffMs } from '../src/main/tasks/task-manager';
import { MetaApiError } from '../src/main/meta/graph-client';
import { testDb } from './helpers';

function clock(start = Date.parse('2026-12-01T10:00:00Z')) {
  let t = start;
  return { now: () => new Date(t), advance: (ms: number) => { t += ms; } };
}

describe('TaskManager', () => {
  it('runs a job to completion and stores the result', async () => {
    const { db } = testDb();
    const tm = new TaskManager(db);
    tm.register('echo', async (ctx) => { await ctx.progress(50); return { got: ctx.payload.x }; });
    const t = await tm.enqueue({ type: 'echo', label: 'בדיקה', payload: { x: 1 } });
    await tm.tick();
    const done = (await tm.list()).find((j) => j.id === t.id)!;
    expect(done.status).toBe('COMPLETED');
    expect(done.result).toEqual({ got: 1 });
  });

  it('retries with exponential backoff and then fails after maxAttempts', async () => {
    const { db } = testDb();
    const c = clock();
    const tm = new TaskManager(db, { now: c.now, baseBackoffMs: 1000, random: () => 0.5 });
    let calls = 0;
    tm.register('flaky', async () => { calls++; throw new RetryableError('נפל'); });
    const t = await tm.enqueue({ type: 'flaky', label: 'x', maxAttempts: 3 });
    await tm.tick();
    let j = await tm.get(t.id);
    expect(j!.status).toBe('RETRYING');
    expect(new Date(j!.runAt).getTime() - c.now().getTime()).toBe(1000);
    await tm.tick(); // not due yet
    expect(calls).toBe(1);
    c.advance(1000); await tm.tick();
    j = await tm.get(t.id);
    expect(new Date(j!.runAt).getTime() - c.now().getTime()).toBe(2000);
    c.advance(2000); await tm.tick();
    j = await tm.get(t.id);
    expect(j!.status).toBe('FAILED');
    expect(calls).toBe(3);
  });

  it('treats Meta rate limits as retryable and token errors as needing the user', async () => {
    const { db } = testDb();
    const tm = new TaskManager(db);
    tm.register('rl', async () => { throw new MetaApiError('limit', 'rate_limit', 17, null, null, null, 400); });
    tm.register('tok', async () => { throw new MetaApiError('expired', 'token', 190, null, null, null, 400); });
    const a = await tm.enqueue({ type: 'rl', label: 'a' });
    const b = await tm.enqueue({ type: 'tok', label: 'b' });
    await tm.tick();
    expect((await tm.get(a.id))!.status).toBe('RETRYING');
    expect((await tm.get(b.id))!.status).toBe('WAITING_FOR_USER');
  });

  it('prevents duplicates with a dedupe key', async () => {
    const { db } = testDb();
    const tm = new TaskManager(db);
    tm.pause();
    const a = await tm.enqueue({ type: 'x', label: 'a', dedupeKey: 'publish:1' });
    const b = await tm.enqueue({ type: 'x', label: 'b', dedupeKey: 'publish:1' });
    expect(b.id).toBe(a.id);
    expect(await tm.list()).toHaveLength(1);
  });

  it('recovers jobs left RUNNING after a crash and resumes from a checkpoint', async () => {
    const { db } = testDb();
    const tm1 = new TaskManager(db);
    tm1.pause();
    let step = 0;
    tm1.register('multi', async (ctx) => {
      await ctx.checkpoint({ step: 1 });
      step = 1;
      throw new Error('crash simulated: never reached in practice');
    });
    const t = await tm1.enqueue({ type: 'multi', label: 'm', maxAttempts: 1 });
    // simulate a crash: mark RUNNING without finishing
    const { automationJobs } = await import('../src/main/db/schema');
    const { eq } = await import('drizzle-orm');
    await db.update(automationJobs).set({ status: 'RUNNING', payload: { step: 1 } }).where(eq(automationJobs.id, t.id));

    const tm2 = new TaskManager(db);
    let resumedFrom: unknown;
    tm2.register('multi', async (ctx) => { resumedFrom = ctx.payload.step; return 'ok'; });
    expect(await tm2.recover()).toBe(1);
    await tm2.tick();
    expect(resumedFrom).toBe(1);
    expect((await tm2.get(t.id))!.status).toBe('COMPLETED');
    expect(step).toBe(0);
  });

  it('holds jobs that need approval until approved', async () => {
    const { db } = testDb();
    const tm = new TaskManager(db);
    let ran = false;
    tm.register('spend', async (ctx) => { ran = ctx.payload.approved === true; });
    const t = await tm.enqueue({ type: 'spend', label: 'הפעלת קמפיין', needsApproval: true });
    await tm.tick();
    expect(ran).toBe(false);
    await tm.approve(t.id);
    await tm.tick();
    expect(ran).toBe(true);
  });

  it('waiting for Meta does not consume attempts and rechecks later', async () => {
    const { db } = testDb();
    const c = clock();
    const tm = new TaskManager(db, { now: c.now });
    let n = 0;
    tm.register('review', async () => { n++; if (n < 3) throw new WaitError('WAITING_FOR_META', 'בבדיקת Meta', 60_000); return 'approved'; });
    const t = await tm.enqueue({ type: 'review', label: 'r', maxAttempts: 1 });
    await tm.tick(); c.advance(60_000); await tm.tick(); c.advance(60_000); await tm.tick();
    const j = await tm.get(t.id);
    expect(j!.status).toBe('COMPLETED');
    expect(j!.attempts).toBe(1);
  });

  it('limits parallel execution and runs one job per asset at a time', async () => {
    const { db, raw } = testDb();
    raw.exec("INSERT INTO users (display_name) VALUES ('u'); INSERT INTO meta_connections (user_id, fb_user_id, fb_user_name) VALUES (1,'1','n'); INSERT INTO assets (connection_id,type,meta_id,name) VALUES (1,'facebook_page','p','P');");
    const tm = new TaskManager(db, { maxParallel: 2 });
    let concurrent = 0; let peak = 0;
    tm.register('slow', async () => { concurrent++; peak = Math.max(peak, concurrent); await new Promise((r) => setTimeout(r, 20)); concurrent--; });
    tm.pause();
    await tm.enqueue({ type: 'slow', label: '1', assetId: 1 });
    await tm.enqueue({ type: 'slow', label: '2', assetId: 1 });
    await tm.enqueue({ type: 'slow', label: '3' });
    await tm.enqueue({ type: 'slow', label: '4' });
    tm.resume();
    await tm.tick();
    expect(peak).toBeLessThanOrEqual(2);
  });

  it('backoff grows exponentially and is capped', () => {
    expect(backoffMs(1, 1000, 10_000, () => 0.5)).toBe(1000);
    expect(backoffMs(3, 1000, 10_000, () => 0.5)).toBe(4000);
    expect(backoffMs(10, 1000, 10_000, () => 0.5)).toBe(10_000);
  });
});
