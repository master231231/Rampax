import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';
import type { AutomationState } from '@/lib/types';
import { getSettings } from './settings';
import { enqueue } from './tasks';
import { audit } from './audit';

const KEY = 'automation_state';

export async function automationState(ownerId: string): Promise<AutomationState> {
  const [row] = await db.select().from(s.settings).where(and(eq(s.settings.ownerId, ownerId), eq(s.settings.key, KEY))).limit(1);
  return ((row?.value as AutomationState) ?? 'STOPPED');
}

async function setState(ownerId: string, v: AutomationState) {
  await db.insert(s.settings).values({ ownerId, key: KEY, value: v }).onConflictDoUpdate({ target: [s.settings.ownerId, s.settings.key], set: { value: v, updatedAt: new Date().toISOString() } });
  await audit(ownerId, `automation.${v.toLowerCase()}`, { actor: ownerId });
}

/** Recurring jobs that drive the autonomous department. origin 'automation' so pause/stop control them. */
export async function startAutomation(ownerId: string) {
  const st = await getSettings(ownerId);
  const every = Math.max(30, st.guardrails.checkIntervalMinutes);
  const AUTO = { origin: 'automation' as const };
  await enqueue(ownerId, { type: 'token_watch', label: 'בדיקת תוקף הרשאות', dedupeKey: 'rec:token_watch', repeatMinutes: 720, origin: 'automation', payload: AUTO });
  await enqueue(ownerId, { type: 'health_all', label: 'בדיקות תקינות לכל הנכסים', dedupeKey: 'rec:health_all', repeatMinutes: 360, origin: 'automation', payload: AUTO });
  await enqueue(ownerId, { type: 'insights_all', label: 'עדכון נתוני ביצועים', dedupeKey: 'rec:insights_all', repeatMinutes: every, origin: 'automation', payload: AUTO });
  await enqueue(ownerId, { type: 'optimize', label: 'אופטימיזציה', dedupeKey: 'rec:optimize', repeatMinutes: every, runAt: new Date(Date.now() + 10 * 60_000), origin: 'automation', payload: AUTO });
  await setState(ownerId, 'RUNNING');
}
export async function pauseAutomation(ownerId: string) { await setState(ownerId, 'PAUSED'); }
export async function resumeAutomation(ownerId: string) { await setState(ownerId, 'RUNNING'); }
export async function stopAutomation(ownerId: string) {
  await db.update(s.automationJobs).set({ status: 'CANCELLED', finishedAt: new Date().toISOString() })
    .where(and(eq(s.automationJobs.ownerId, ownerId), eq(s.automationJobs.origin, 'automation'), inArray(s.automationJobs.status, ['PENDING', 'RETRYING', 'WAITING_FOR_META'])));
  await setState(ownerId, 'STOPPED');
}
