import { desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { notifications } from '../db/schema';
import type { NotificationDto, Severity } from '@shared/types';

export type NotificationKind =
  | 'connection_lost' | 'permissions_expired' | 'publish_failed' | 'ad_rejected' | 'verification_needed'
  | 'document_missing' | 'budget_near_cap' | 'budget_exceeded' | 'performance_drop' | 'task_completed'
  | 'task_failed' | 'approval_needed' | 'info';

export class Notifications {
  private listeners = new Set<(n: NotificationDto) => void>();
  constructor(private db: Db) {}

  onNew(fn: (n: NotificationDto) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  async push(kind: NotificationKind, severity: Severity, title: string, body: string, assetId?: number | null) {
    const [row] = await this.db.insert(notifications).values({ kind, severity, title, body, assetId: assetId ?? null }).returning();
    const dto = toDto(row);
    for (const l of this.listeners) l(dto);
    return dto;
  }

  async list(limit = 100): Promise<NotificationDto[]> {
    return (await this.db.select().from(notifications).orderBy(desc(notifications.id)).limit(limit)).map(toDto);
  }

  async markRead(id?: number) {
    const q = this.db.update(notifications).set({ read: true });
    await (id ? q.where(eq(notifications.id, id)) : q);
  }
}

function toDto(r: typeof notifications.$inferSelect): NotificationDto {
  return { id: r.id, kind: r.kind, severity: r.severity as Severity, title: r.title, body: r.body, read: r.read, createdAt: r.createdAt };
}
