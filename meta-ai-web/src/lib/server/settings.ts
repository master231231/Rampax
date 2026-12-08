import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { settings } from '@/db/schema';
import type { AppSettings } from '@/lib/types';
import { META } from './env';

export const DEFAULT_SETTINGS: AppSettings = {
  setupCompleted: false, uiLanguage: 'he', theme: 'dark', contentLanguages: ['he'], businessCategories: [],
  publishingFrequencyPerWeek: 3, automationMode: 'MANUAL',
  guardrails: { dailyBudget: 0, monthlyBudget: 0, maxCampaignBudget: 0, targetCostPerMessage: 0, maxCostPerLead: 0, maxBudgetChangePct: 20, minHoursBetweenChanges: 72, checkIntervalMinutes: 240, stopIfCostPerResultAbove: 0, requireApprovalForNewSpend: true, requireApprovalForPublishing: true, currency: 'USD' },
  meta: { appId: META.appId, graphVersion: META.graphVersion, loginConfigId: META.loginConfigId, redirectMode: 'relay', loopbackPort: 0, relayUrl: '', exchangeMode: 'relay' },
  ai: { textProvider: 'anthropic', textModel: 'claude-opus-5-5', imageProvider: 'none', imageEndpoint: '', videoProvider: 'none' },
  security: { autoBackup: false, backupKeep: 0 }, demoData: false,
};

function deepMerge<T>(base: T, patch: unknown): T {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return (patch ?? base) as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const b = (base as Record<string, unknown>)?.[k];
    out[k] = b && typeof b === 'object' && !Array.isArray(b) ? deepMerge(b, v) : v;
  }
  return out as T;
}

export async function getSettings(ownerId: string): Promise<AppSettings> {
  const [row] = await db.select().from(settings).where(and(eq(settings.ownerId, ownerId), eq(settings.key, 'app'))).limit(1);
  const merged = deepMerge(DEFAULT_SETTINGS, row?.value ?? {});
  // Meta app config always comes from the server env (single shared app), never from stored settings.
  merged.meta = { ...merged.meta, appId: META.appId, graphVersion: META.graphVersion, loginConfigId: META.loginConfigId };
  return merged;
}

export async function updateSettings(ownerId: string, patch: Partial<AppSettings> | Record<string, unknown>): Promise<AppSettings> {
  const next = deepMerge(await getSettings(ownerId), patch);
  await db.insert(settings).values({ ownerId, key: 'app', value: next })
    .onConflictDoUpdate({ target: [settings.ownerId, settings.key], set: { value: next, updatedAt: new Date().toISOString() } });
  return getSettings(ownerId);
}
