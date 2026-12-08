import { desc, and, eq, like, or } from 'drizzle-orm';
import { db } from '@/db';
import { auditLogs } from '@/db/schema';
import type { AuditDto } from '@/lib/types';

const SECRET_KEYS = /token|secret|password|verifier|code$|authorization|api_?key/i;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value == null) return value;
  if (typeof value === 'string') return value.replace(/(access_token=)[^&\s]+/gi, '$1***').replace(/\bEAA[A-Za-z0-9]{20,}\b/g, 'EAA***');
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SECRET_KEYS.test(k) ? '***' : redact(v, depth + 1);
    return out;
  }
  return value;
}

export async function audit(ownerId: string, action: string, opts: { actor?: string; target?: string | null; details?: unknown; outcome?: AuditDto['outcome'] } = {}) {
  await db.insert(auditLogs).values({ ownerId, actor: opts.actor ?? 'system', action, target: opts.target ?? null, details: redact(opts.details ?? null), outcome: opts.outcome ?? 'success' });
}

export async function listAudit(ownerId: string, search = '', limit = 300): Promise<AuditDto[]> {
  const base = and(eq(auditLogs.ownerId, ownerId), search ? or(like(auditLogs.action, `%${search}%`), like(auditLogs.target, `%${search}%`)) : undefined);
  const rows = await db.select().from(auditLogs).where(base).orderBy(desc(auditLogs.id)).limit(limit);
  return rows.map((r) => ({ id: r.id, at: r.at, actor: r.actor, action: r.action, target: r.target, details: r.details, outcome: r.outcome as AuditDto['outcome'] }));
}
