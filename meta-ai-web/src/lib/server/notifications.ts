import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { notifications } from '@/db/schema';
import type { NotificationDto, Severity } from '@/lib/types';

export type NotificationKind =
  | 'connection_lost' | 'permissions_expired' | 'publish_failed' | 'ad_rejected' | 'verification_needed'
  | 'budget_near_cap' | 'budget_exceeded' | 'performance_drop' | 'task_completed' | 'task_failed' | 'approval_needed' | 'info';

export async function notify(ownerId: string, kind: NotificationKind, severity: Severity, title: string, body: string, assetId?: number | null) {
  const [row] = await db.insert(notifications).values({ ownerId, kind, severity, title, body, assetId: assetId ?? null }).returning();
  return row;
}

export async function listNotifications(ownerId: string, limit = 100): Promise<NotificationDto[]> {
  const rows = await db.select().from(notifications).where(eq(notifications.ownerId, ownerId)).orderBy(desc(notifications.id)).limit(limit);
  return rows.map((r) => ({ id: r.id, kind: r.kind, severity: r.severity as Severity, title: r.title, body: r.body, read: r.read, createdAt: r.createdAt }));
}

export async function markNotificationsRead(ownerId: string, id?: number) {
  await db.update(notifications).set({ read: true }).where(id ? and(eq(notifications.ownerId, ownerId), eq(notifications.id, id)) : eq(notifications.ownerId, ownerId));
}
