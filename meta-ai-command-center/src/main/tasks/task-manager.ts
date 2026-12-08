// Persistent task queue stored in SQLite (automation_jobs + task_logs).
// - survives restarts: RUNNING jobs found at startup were interrupted and are retried
// - exponential backoff with jitter for retryable failures
// - dedupe keys: at most one unfinished job per key
// - global and per-asset concurrency limits
// - jobs can wait for the user (approval) or for Meta (review, rate limit)
import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { automationJobs, taskLogs } from '../db/schema';
import type { TaskDto, TaskStatus } from '@shared/types';
import { MetaApiError } from '../meta/graph-client';

export class RetryableError extends Error {
  constructor(message: string, public retryAfterMs?: number) { super(message); }
}
export class PermanentError extends Error {}
export class WaitError extends Error {
  constructor(public status: 'WAITING_FOR_USER' | 'WAITING_FOR_META', message: string, public recheckAfterMs?: number) { super(message); }
}

type Job = typeof automationJobs.$inferSelect;

export interface JobContext<P = Record<string, unknown>> {
  job: Job;
  payload: P;
  log(message: string, level?: 'info' | 'warn' | 'error'): Promise<void>;
  progress(pct: number): Promise<void>;
  /** Persists a checkpoint so a multi-step job resumes where it stopped. */
  checkpoint(patch: Partial<P>): Promise<void>;
}

export type Handler = (ctx: JobContext<any>) => Promise<unknown>;

export interface EnqueueInput {
  type: string;
  label: string;
  assetId?: number | null;
  payload?: Record<string, unknown>;
  dedupeKey?: string;
  runAt?: Date;
  maxAttempts?: number;
  repeatMinutes?: number;
  requiredPermissions?: string[];
  /** Start in WAITING_FOR_USER (needs approval before it runs). */
  needsApproval?: boolean;
}

const UNFINISHED: TaskStatus[] = ['PENDING', 'RUNNING', 'RETRYING', 'WAITING_FOR_USER', 'WAITING_FOR_META'];

export interface TaskManagerOptions {
  maxParallel?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  now?: () => Date;
  random?: () => number;
}

export function backoffMs(attempt: number, base: number, max: number, random = Math.random) {
  const exp = Math.min(max, base * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp * (0.8 + random() * 0.4)); // ±20% jitter
}

export class TaskManager {
  private handlers = new Map<string, Handler>();
  private running = new Map<number, Promise<void>>();
  private runningAssets = new Map<number, number | null>();
  private timer: NodeJS.Timeout | null = null;
  private paused = false;
  private listeners = new Set<(t: TaskDto) => void>();
  private opts: Required<TaskManagerOptions>;

  constructor(private db: Db, opts: TaskManagerOptions = {}) {
    this.opts = {
      maxParallel: opts.maxParallel ?? 3,
      baseBackoffMs: opts.baseBackoffMs ?? 30_000,
      maxBackoffMs: opts.maxBackoffMs ?? 3_600_000,
      now: opts.now ?? (() => new Date()),
      random: opts.random ?? Math.random,
    };
  }

  private gate: (job: Job) => boolean = () => true;

  register(type: string, handler: Handler) { this.handlers.set(type, handler); }
  /** Jobs for which the gate returns false stay queued (used to hold automation jobs while paused). */
  setGate(fn: (job: Job) => boolean) { this.gate = fn; }
  onChange(fn: (t: TaskDto) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  get isPaused() { return this.paused; }
  pause() { this.paused = true; }
  resume() { this.paused = false; void this.tick(); }

  private iso(d = this.opts.now()) { return d.toISOString(); }

  /** Marks jobs left RUNNING by a crash or forced quit as RETRYING so they run again. */
  async recover(): Promise<number> {
    const stuck = await this.db.select().from(automationJobs).where(eq(automationJobs.status, 'RUNNING'));
    for (const j of stuck) {
      await this.db.update(automationJobs).set({ status: 'RETRYING', lockedAt: null, runAt: this.iso() }).where(eq(automationJobs.id, j.id));
      await this.addLog(j.id, 'warn', 'המשימה נקטעה (סגירת התוכנה) ותופעל שוב');
    }
    return stuck.length;
  }

  async enqueue(i: EnqueueInput): Promise<TaskDto> {
    if (i.dedupeKey) {
      const existing = await this.db.select().from(automationJobs)
        .where(and(eq(automationJobs.dedupeKey, i.dedupeKey), inArray(automationJobs.status, UNFINISHED))).get();
      if (existing) return toDto(existing);
    }
    const [row] = await this.db.insert(automationJobs).values({
      type: i.type,
      label: i.label,
      assetId: i.assetId ?? null,
      payload: i.payload ?? {},
      dedupeKey: i.dedupeKey ?? null,
      runAt: this.iso(i.runAt ?? this.opts.now()),
      maxAttempts: i.maxAttempts ?? 5,
      repeatMinutes: i.repeatMinutes ?? null,
      requiredPermissions: i.requiredPermissions ?? [],
      status: i.needsApproval ? 'WAITING_FOR_USER' : 'PENDING',
    }).returning();
    if (i.needsApproval) await this.addLog(row.id, 'info', 'ממתין לאישור המשתמש');
    this.emit(row);
    void this.tick();
    return toDto(row);
  }

  async approve(id: number) {
    const job = await this.get(id);
    if (!job || job.status !== 'WAITING_FOR_USER') throw new Error('המשימה אינה ממתינה לאישור');
    const payload = { ...(job.payload as object), approved: true, approvedAt: this.iso() };
    await this.update(id, { status: 'PENDING', payload, runAt: this.iso(), error: null });
    await this.addLog(id, 'info', 'אושר על ידי המשתמש');
    void this.tick();
  }

  async cancel(id: number) {
    const job = await this.get(id);
    if (!job || !UNFINISHED.includes(job.status as TaskStatus)) return;
    await this.update(id, { status: 'CANCELLED', finishedAt: this.iso(), lockedAt: null });
    await this.addLog(id, 'info', 'בוטל');
  }

  async retryNow(id: number) {
    const job = await this.get(id);
    if (!job) return;
    await this.update(id, { status: 'PENDING', runAt: this.iso(), error: null, attempts: job.status === 'FAILED' ? 0 : job.attempts });
    void this.tick();
  }

  async get(id: number) {
    return this.db.select().from(automationJobs).where(eq(automationJobs.id, id)).get();
  }

  async list(limit = 200, status?: TaskStatus[]): Promise<TaskDto[]> {
    const q = this.db.select().from(automationJobs);
    const rows = await (status?.length ? q.where(inArray(automationJobs.status, status)) : q).orderBy(desc(automationJobs.id)).limit(limit);
    return rows.map(toDto);
  }

  async logs(jobId: number) {
    return this.db.select().from(taskLogs).where(eq(taskLogs.jobId, jobId)).orderBy(asc(taskLogs.id));
  }

  async counts(): Promise<Record<TaskStatus, number>> {
    const rows = await this.db.select({ status: automationJobs.status, n: sql<number>`count(*)` }).from(automationJobs).groupBy(automationJobs.status);
    const out = Object.fromEntries(['PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'RETRYING', 'WAITING_FOR_USER', 'WAITING_FOR_META', 'CANCELLED'].map((s) => [s, 0])) as Record<TaskStatus, number>;
    for (const r of rows) out[r.status as TaskStatus] = Number(r.n);
    return out;
  }

  start(intervalMs = 5000) {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), intervalMs);
    void this.tick();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await Promise.allSettled(this.running.values());
  }

  private selecting: Promise<void> = Promise.resolve();

  /**
   * Starts due jobs up to the concurrency limits. Selection is serialized so concurrent calls
   * never exceed the limits. Resolves when no started job is still running (handy in tests).
   */
  async tick(): Promise<void> {
    this.selecting = this.selecting.then(() => this.selectAndStart()).catch(() => undefined);
    await this.selecting;
    await Promise.allSettled([...this.running.values()]);
  }

  private async selectAndStart(): Promise<void> {
    if (this.paused) return;
    const free = this.opts.maxParallel - this.running.size;
    if (free <= 0) return;
    const due = await this.db.select().from(automationJobs)
      .where(and(inArray(automationJobs.status, ['PENDING', 'RETRYING', 'WAITING_FOR_META']), lte(automationJobs.runAt, this.iso())))
      .orderBy(asc(automationJobs.runAt)).limit(50);

    const busyAssets = new Set([...this.runningAssets.values()].filter((a): a is number => a != null));
    let started = 0;
    for (const job of due) {
      if (started >= free) break;
      if (this.running.has(job.id)) continue;
      if (!this.gate(job)) continue;
      if (job.assetId && busyAssets.has(job.assetId)) continue; // one job per asset at a time
      if (job.assetId) busyAssets.add(job.assetId);
      this.runningAssets.set(job.id, job.assetId);
      const p = this.run(job).finally(() => {
        this.running.delete(job.id);
        this.runningAssets.delete(job.id);
        if (!this.paused) void this.tick();
      });
      this.running.set(job.id, p);
      started++;
    }
  }

  private async run(job: Job) {
    const handler = this.handlers.get(job.type);
    const attempts = job.attempts + 1;
    await this.update(job.id, { status: 'RUNNING', attempts, startedAt: job.startedAt ?? this.iso(), lockedAt: this.iso() });
    if (!handler) {
      await this.fail(job.id, `אין מטפל רשום לסוג משימה ${job.type}`);
      return;
    }
    let payload = (job.payload ?? {}) as Record<string, unknown>;
    const ctx: JobContext = {
      job: { ...job, attempts },
      get payload() { return payload; },
      log: (m, level = 'info') => this.addLog(job.id, level, m),
      progress: async (pct) => { await this.update(job.id, { progress: Math.max(0, Math.min(100, Math.round(pct))) }); },
      checkpoint: async (patch) => {
        payload = { ...payload, ...patch };
        await this.update(job.id, { payload });
      },
    };
    try {
      const result = await handler(ctx);
      await this.update(job.id, { status: 'COMPLETED', progress: 100, result: (result ?? null) as never, error: null, finishedAt: this.iso(), lockedAt: null });
      await this.addLog(job.id, 'info', 'הושלם');
      if (job.repeatMinutes) {
        await this.enqueue({
          type: job.type, label: job.label, assetId: job.assetId, payload: (job.payload ?? {}) as Record<string, unknown>,
          dedupeKey: job.dedupeKey ?? undefined, repeatMinutes: job.repeatMinutes, maxAttempts: job.maxAttempts,
          runAt: new Date(this.opts.now().getTime() + job.repeatMinutes * 60_000),
          requiredPermissions: job.requiredPermissions,
        });
      }
    } catch (err) {
      await this.handleError(job, attempts, err);
    }
  }

  private async handleError(job: Job, attempts: number, err: unknown) {
    const message = err instanceof MetaApiError ? err.hebrew : (err as Error)?.message ?? String(err);
    if (err instanceof WaitError) {
      const runAt = err.recheckAfterMs ? new Date(this.opts.now().getTime() + err.recheckAfterMs) : this.opts.now();
      // Waiting does not consume an attempt.
      await this.update(job.id, { status: err.status, error: message, lockedAt: null, attempts: attempts - 1, runAt: this.iso(runAt) });
      await this.addLog(job.id, 'info', message);
      return;
    }
    const retryable = err instanceof RetryableError || (err instanceof MetaApiError && err.retryable);
    const needsUser = err instanceof MetaApiError && (err.kind === 'token' || err.kind === 'permission' || err.kind === 'policy');
    if (needsUser) {
      await this.update(job.id, { status: 'WAITING_FOR_USER', error: message, lockedAt: null });
      await this.addLog(job.id, 'error', message);
      return;
    }
    if (retryable && !(err instanceof PermanentError) && attempts < job.maxAttempts) {
      const hinted = err instanceof RetryableError ? err.retryAfterMs : undefined;
      const delay = hinted ?? backoffMs(attempts, this.opts.baseBackoffMs, this.opts.maxBackoffMs, this.opts.random);
      await this.update(job.id, { status: 'RETRYING', error: message, lockedAt: null, runAt: this.iso(new Date(this.opts.now().getTime() + delay)) });
      await this.addLog(job.id, 'warn', `ניסיון ${attempts} נכשל: ${message}. ניסיון נוסף בעוד ${Math.round(delay / 1000)} שניות`);
      return;
    }
    await this.fail(job.id, message);
  }

  private async fail(id: number, message: string) {
    await this.update(id, { status: 'FAILED', error: message, finishedAt: this.iso(), lockedAt: null });
    await this.addLog(id, 'error', message);
  }

  private async update(id: number, patch: Partial<typeof automationJobs.$inferInsert>) {
    const [row] = await this.db.update(automationJobs).set(patch).where(eq(automationJobs.id, id)).returning();
    if (row) this.emit(row);
  }

  private async addLog(jobId: number, level: string, message: string) {
    await this.db.insert(taskLogs).values({ jobId, level, message });
  }

  private emit(row: Job) {
    const dto = toDto(row);
    for (const l of this.listeners) l(dto);
  }
}

export function toDto(r: Job): TaskDto {
  return {
    id: r.id, type: r.type, label: r.label, assetId: r.assetId, status: r.status as TaskStatus, progress: r.progress,
    attempts: r.attempts, maxAttempts: r.maxAttempts, result: r.result, error: r.error,
    requiredPermissions: r.requiredPermissions, createdAt: r.createdAt, startedAt: r.startedAt, finishedAt: r.finishedAt, runAt: r.runAt,
  };
}
