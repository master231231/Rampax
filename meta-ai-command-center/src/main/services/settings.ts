import { eq, like, not } from 'drizzle-orm';
import type { Db } from '../db/client';
import { settings } from '../db/schema';
import type { AppSettings } from '@shared/types';
import type { Cipher } from '../security/cipher';

export const DEFAULT_GRAPH_VERSION = 'v27.0';

export const DEFAULT_SETTINGS: AppSettings = {
  setupCompleted: false,
  uiLanguage: 'he',
  theme: 'dark',
  contentLanguages: ['he'],
  businessCategories: [],
  publishingFrequencyPerWeek: 3,
  automationMode: 'MANUAL',
  guardrails: {
    dailyBudget: 0,
    monthlyBudget: 0,
    maxCampaignBudget: 0,
    targetCostPerMessage: 0,
    maxCostPerLead: 0,
    maxBudgetChangePct: 20,
    minHoursBetweenChanges: 72,
    checkIntervalMinutes: 240,
    stopIfCostPerResultAbove: 0,
    requireApprovalForNewSpend: true,
    requireApprovalForPublishing: true,
    currency: 'USD',
  },
  meta: {
    appId: '',
    graphVersion: DEFAULT_GRAPH_VERSION,
    loginConfigId: '',
    redirectMode: 'loopback',
    loopbackPort: 53682,
    relayUrl: '',
    exchangeMode: 'pkce',
  },
  ai: { textProvider: 'none', textModel: 'claude-opus-5-5', imageProvider: 'none', imageEndpoint: '', videoProvider: 'none' },
  security: { autoBackup: true, backupKeep: 10 },
  demoData: false,
};

const SECRET_PREFIX = 'secret:';
export type SecretName = 'anthropic_api_key' | 'image_api_key' | 'relay_client_key';

function deepMerge<T>(base: T, patch: unknown): T {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return (patch ?? base) as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const b = (base as Record<string, unknown>)?.[k];
    out[k] = b && typeof b === 'object' && !Array.isArray(b) ? deepMerge(b, v) : v;
  }
  return out as T;
}

export class SettingsService {
  private cache: AppSettings | null = null;
  constructor(private db: Db, private cipher: Cipher) {}

  async get(): Promise<AppSettings> {
    if (this.cache) return this.cache;
    const row = await this.db.select().from(settings).where(eq(settings.key, 'app')).get();
    this.cache = deepMerge(DEFAULT_SETTINGS, row?.value ?? {});
    return this.cache;
  }

  async update(patch: Partial<AppSettings> | Record<string, unknown>): Promise<AppSettings> {
    const next = deepMerge(await this.get(), patch);
    await this.db.insert(settings).values({ key: 'app', value: next })
      .onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date().toISOString() } });
    this.cache = next;
    return next;
  }

  async setSecret(name: SecretName, value: string) {
    const key = SECRET_PREFIX + name;
    if (!value) { await this.db.delete(settings).where(eq(settings.key, key)); return; }
    const enc = this.cipher.encrypt(value);
    await this.db.insert(settings).values({ key, value: enc })
      .onConflictDoUpdate({ target: settings.key, set: { value: enc, updatedAt: new Date().toISOString() } });
  }

  async getSecret(name: SecretName): Promise<string | null> {
    const row = await this.db.select().from(settings).where(eq(settings.key, SECRET_PREFIX + name)).get();
    return row ? this.cipher.decrypt(row.value as string) : null;
  }

  /** Which secrets are set — never their values. */
  async secretStatus(): Promise<Record<SecretName, boolean>> {
    const rows = await this.db.select({ key: settings.key }).from(settings).where(like(settings.key, `${SECRET_PREFIX}%`));
    const set = new Set(rows.map((r) => r.key.slice(SECRET_PREFIX.length)));
    return { anthropic_api_key: set.has('anthropic_api_key'), image_api_key: set.has('image_api_key'), relay_client_key: set.has('relay_client_key') };
  }

  async nonSecretKeys() {
    return this.db.select({ key: settings.key }).from(settings).where(not(like(settings.key, `${SECRET_PREFIX}%`)));
  }
}
