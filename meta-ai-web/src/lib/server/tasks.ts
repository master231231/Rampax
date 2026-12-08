// Persistent task queue on Postgres, driven by Vercel Cron (claim-based, stateless-friendly).
// Replaces the desktop in-process TaskManager. Jobs are owned by an app user (ownerId).
import { and, asc, desc, eq, inArray, lte, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';
import type { TaskDto, TaskStatus } from '@/lib/types';

export class RetryableError extends Error {}
export class PermanentError extends Error {}
export class WaitError extends Error {
  constructor(public state: 'WAITING_FOR_USER' | 'WAITING_FOR_META', message: string, public retryMs = 120_000) { super(message); }
}

const ACTIVE: TaskStatus[] = ['PENDING', 'RUNNING', 'RETRYING', 'WAITING_FOR_USER', 'WAITING_FOR_META'];
const nowIso = () => new Date().toISOString();

export interface EnqueueInput {
  type: string; label: string; assetId?: number | null; payload?: unknown; dedupeKey?: string | null;
  runAt?: Date; needsApproval?: boolean; requiredPermissions?: string[]; maxAttempts?: number; repeatMinutes?: number | null; origin?: 'user' | 'automation';
}

export async function enqueue(ownerId: string, i: EnqueueInput) {
  if (i.dedupeKey) {
    const [dup] = await db.select().from(s.automationJobs).where(and(eq(s.automationJobs.ownerId, ownerId), eq(s.automationJobs.dedupeKey, i.dedupeKey), inArray(s.automationJobs.status, ACTIVE))).limit(1);
    if (dup) return dup;
  }
  const [row] = await db.insert(s.automationJobs).values({
    ownerId, type: i.type, label: i.label, assetId: i.assetId ?? null, payload: i.payload ?? null,
    status: i.needsApproval ? 'WAITING_FOR_USER' : 'PENDING', dedupeKey: i.dedupeKey ?? null,
    requiredPermissions: i.requiredPermissions ?? [], maxAttempts: i.maxAttempts ?? 5, repeatMinutes: i.repeatMinutes ?? null,
    origin: i.origin ?? 'user', runAt: (i.runAt ?? new Date()).toISOString(),
  }).returning();
  return row;
}

export async function log(jobId: number, level: 'info' | 'warn' | 'error', message: string) {
  await db.insert(s.taskLogs).values({ jobId, level, message });
}

function toDto(j: typeof s.automationJobs.$inferSelect): TaskDto {
  return {
    id: j.id, type: j.type, assetId: j.assetId, status: j.status as TaskStatus, progress: j.progress, attempts: j.attempts,
    maxAttempts: j.maxAttempts, result: j.result, error: j.error, requiredPermissions: j.requiredPermissions,
    createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt, runAt: j.runAt, label: j.label,
  };
}

export async function listTasks(ownerId: string, statuses?: TaskStatus[], limit = 300): Promise<TaskDto[]> {
  const where = and(eq(s.automationJobs.ownerId, ownerId), statuses?.length ? inArray(s.automationJobs.status, statuses) : undefined);
  return (await db.select().from(s.automationJobs).where(where).orderBy(desc(s.automationJobs.id)).limit(limit)).map(toDto);
}

export async function taskCounts(ownerId: string): Promise<Record<string, number>> {
  const rows = await db.select({ status: s.automationJobs.status, n: sql<number>`count(*)` }).from(s.automationJobs).where(eq(s.automationJobs.ownerId, ownerId)).groupBy(s.automationJobs.status);
  const out: Record<string, number> = {};
  for (const r of rows) out[r.status] = Number(r.n);
  return out;
}

export async function taskLogs(ownerId: string, id: number) {
  const [j] = await db.select().from(s.automationJobs).where(and(eq(s.automationJobs.id, id), eq(s.automationJobs.ownerId, ownerId))).limit(1);
  if (!j) return [];
  return (await db.select().from(s.taskLogs).where(eq(s.taskLogs.jobId, id)).orderBy(asc(s.taskLogs.id))).map((l) => ({ at: l.at, level: l.level, message: l.message }));
}

async function ownJob(ownerId: string, id: number) {
  const [j] = await db.select().from(s.automationJobs).where(and(eq(s.automationJobs.id, id), eq(s.automationJobs.ownerId, ownerId))).limit(1);
  if (!j) throw new Error('המשימה לא נמצאה');
  return j;
}
export async function approveTask(ownerId: string, id: number) {
  const j = await ownJob(ownerId, id);
  if (j.status !== 'WAITING_FOR_USER') return;
  await db.update(s.automationJobs).set({ status: 'PENDING', runAt: nowIso() }).where(eq(s.automationJobs.id, id));
}
export async function cancelTask(ownerId: string, id: number) {
  await ownJob(ownerId, id);
  await db.update(s.automationJobs).set({ status: 'CANCELLED', finishedAt: nowIso() }).where(eq(s.automationJobs.id, id));
}
export async function retryTask(ownerId: string, id: number) {
  const j = await ownJob(ownerId, id);
  await db.update(s.automationJobs).set({ status: 'PENDING', error: null, runAt: nowIso(), attempts: 0 }).where(eq(s.automationJobs.id, j.id));
}

function backoffMs(attempt: number) {
  const base = Math.min(60_000 * 2 ** attempt, 3_600_000);
  return base + Math.floor(Math.random() * base * 0.2);
}

/** A handler mutates the job via checkpoint() and returns a result. Throws Retry/Permanent/Wait to control flow. */
export type Handler = (ctx: { ownerId: string; job: typeof s.automationJobs.$inferSelect; payload: any; checkpoint: (r: Record<string, unknown>) => Promise<void>; saved: Record<string, unknown>; log: (level: 'info' | 'warn' | 'error', m: string) => Promise<void> }) => Promise<unknown>;

/** Claims and runs up to `limit` due jobs. Called by the cron endpoint. Returns a short summary. */
export async function runDueJobs(handlers: Record<string, Handler>, opts: { ownerId?: string; limit?: number; gate?: (job: typeof s.automationJobs.$inferSelect) => boolean | Promise<boolean> } = {}) {
  const limit = opts.limit ?? 10;
  const due = and(
    inArray(s.automationJobs.status, ['PENDING', 'RETRYING', 'WAITING_FOR_META']),
    lte(s.automationJobs.runAt, nowIso()),
    opts.ownerId ? eq(s.automationJobs.ownerId, opts.ownerId) : undefined,
  );
  const candidates = await db.select().from(s.automationJobs).where(due).orderBy(asc(s.automationJobs.runAt)).limit(limit);
  let ran = 0;
  for (const c of candidates) {
    // Gate (e.g. owner's automation paused) decided before claiming, so the job stays PENDING.
    if (opts.gate && !(await opts.gate(c))) continue;
    // Atomic claim: only one worker wins the row.
    const claimed = await db.update(s.automationJobs)
      .set({ status: 'RUNNING', startedAt: c.startedAt ?? nowIso(), lockedAt: nowIso(), attempts: c.attempts + 1 })
      .where(and(eq(s.automationJobs.id, c.id), eq(s.automationJobs.status, c.status), eq(s.automationJobs.runAt, c.runAt))).returning();
    if (!claimed.length) continue;
    const job = claimed[0];
    const handler = handlers[job.type];
    ran++;
    if (!handler) { await db.update(s.automationJobs).set({ status: 'FAILED', error: `אין מטפל למשימה מסוג ${job.type}`, finishedAt: nowIso() }).where(eq(s.automationJobs.id, job.id)); continue; }
    const saved = (job.result as Record<string, unknown>) ?? {};
    try {
      const result = await handler({
        ownerId: job.ownerId, job, payload: job.payload ?? {}, saved,
        checkpoint: async (r) => { await db.update(s.automationJobs).set({ result: { ...saved, ...r } }).where(eq(s.automationJobs.id, job.id)); },
        log: (level, m) => log(job.id, level, m),
      });
      const next = job.repeatMinutes ? { status: 'PENDING' as const, runAt: new Date(Date.now() + job.repeatMinutes * 60_000).toISOString(), progress: 100, result, finishedAt: nowIso() } : { status: 'COMPLETED' as const, progress: 100, result, finishedAt: nowIso() };
      await db.update(s.automationJobs).set(next).where(eq(s.automationJobs.id, job.id));
    } catch (e) {
      if (e instanceof WaitError) {
        await log(job.id, 'info', e.message);
        await db.update(s.automationJobs).set({ status: e.state, runAt: new Date(Date.now() + e.retryMs).toISOString() }).where(eq(s.automationJobs.id, job.id));
      } else if (e instanceof PermanentError || job.attempts >= job.maxAttempts) {
        await log(job.id, 'error', (e as Error).message);
        await db.update(s.automationJobs).set({ status: 'FAILED', error: (e as Error).message, finishedAt: nowIso() }).where(eq(s.automationJobs.id, job.id));
      } else {
        await log(job.id, 'warn', `ניסיון ${job.attempts} נכשל: ${(e as Error).message}`);
        await db.update(s.automationJobs).set({ status: 'RETRYING', error: (e as Error).message, runAt: new Date(Date.now() + backoffMs(job.attempts)).toISOString() }).where(eq(s.automationJobs.id, job.id));
      }
    }
  }
  return { claimed: ran };
}

export const _or = or; // kept for potential future compound filters
