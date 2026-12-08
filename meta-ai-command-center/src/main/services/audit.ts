import { desc, like, or } from 'drizzle-orm';
import type { Db } from '../db/client';
import { auditLogs } from '../db/schema';
import type { AuditDto } from '@shared/types';

const SECRET_KEYS = /token|secret|password|verifier|code$|authorization|api_?key/i;

/** Removes anything that looks like a credential before it is written to the log. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value == null) return value;
  if (typeof value === 'string') {
    return value.replace(/(access_token=)[^&\s]+/gi, '$1***').replace(/\bEAA[A-Za-z0-9]{20,}\b/g, 'EAA***');
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? '***' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export class AuditLog {
  constructor(private db: Db) {}

  async log(action: string, opts: { actor?: string; target?: string | null; details?: unknown; outcome?: AuditDto['outcome'] } = {}) {
    await this.db.insert(auditLogs).values({
      actor: opts.actor ?? 'system',
      action,
      target: opts.target ?? null,
      details: redact(opts.details ?? null),
      outcome: opts.outcome ?? 'success',
    });
  }

  async list(limit = 200, search = ''): Promise<AuditDto[]> {
    const q = this.db.select().from(auditLogs);
    const rows = await (search
      ? q.where(or(like(auditLogs.action, `%${search}%`), like(auditLogs.target, `%${search}%`)))
      : q
    ).orderBy(desc(auditLogs.id)).limit(limit);
    return rows.map((r) => ({ ...r, outcome: r.outcome as AuditDto['outcome'] }));
  }
}
