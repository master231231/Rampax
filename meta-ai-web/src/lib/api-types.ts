// The complete renderer → main API. Every channel is validated in main (src/main/ipc/register.ts).
import type {
  AppSettings, AssetDto, AssetType, AuditDto, AutomationState, CampaignDto, ComplianceResult, ConnectionDto, ContentItemDto,
  ContentLanguage, ContentStatus, DashboardStats, DiscoveredAsset, HealthReport, IntegrationStatus, MarketingPlan, NotificationDto, TaskDto, TaskStatus,
} from './types';

export interface DiscoveryResponse {
  connectionId: number;
  discovered: DiscoveredAsset[];
  warnings: string[];
  granted: string[];
  declined: string[];
}

export interface ArchitectureDto {
  campaigns: number; adSetsPerCampaign: number; adsPerAdSet: number; budgetLevel: 'campaign' | 'ad_set'; abTest: boolean;
  weeklyResultsExpected: number; reasons: string[]; warnings: string[];
}

export interface DirectorResponse {
  plan: MarketingPlan;
  architecture: ArchitectureDto;
  compliance: Array<{ creative: number; passed: boolean; issues: string[] }>;
  adjustments: string[];
  missingInformation: string[];
  draftId: number | null;
}

export interface Recommendation {
  objectId: string; objectName: string; action: string; newBudget?: number; reason: string; evidence: Record<string, unknown>; spendsMoreMoney: boolean;
}

export interface Api {
  'app.status': () => Promise<IntegrationStatus & { version: string; dataDir: string; graphVersion: string }>;
  'app.openExternal': (url: string) => Promise<void>;
  'app.pickImage': () => Promise<string | null>;

  'settings.get': () => Promise<AppSettings>;
  'settings.update': (patch: Partial<AppSettings>) => Promise<AppSettings>;
  'settings.setSecret': (name: 'anthropic_api_key' | 'image_api_key' | 'relay_client_key', value: string) => Promise<void>;
  'settings.secretStatus': () => Promise<Record<string, boolean>>;

  'users.list': () => Promise<Array<{ id: number; displayName: string; role: string }>>;
  'users.add': (displayName: string) => Promise<{ id: number }>;

  'meta.connect': (userId: number, extraScopes: string[]) => Promise<DiscoveryResponse>;
  'meta.cancel': () => Promise<void>;
  'meta.rediscover': (connectionId: number) => Promise<DiscoveryResponse>;
  'meta.addAssets': (connectionId: number, picks: Array<{ type: AssetType; metaId: string }>) => Promise<number[]>;
  'meta.disconnect': (connectionId: number, revoke: boolean) => Promise<{ revoked: boolean }>;
  'meta.connections': () => Promise<ConnectionDto[]>;
  'meta.permissionsCatalog': () => Promise<Array<{ name: string; label: string; purpose: string; default: boolean }>>;
  'meta.capabilities': () => Promise<Array<{ key: string; label: string; mode: 'api' | 'manual' | 'restricted'; note: string; manualUrl?: string }>>;
  'meta.updatePageInfo': (assetId: number, info: { about?: string; website?: string; phone?: string }) => Promise<void>;

  'assets.list': () => Promise<AssetDto[]>;
  'assets.remove': (ids: number[]) => Promise<void>;
  'assets.health': (assetId: number) => Promise<HealthReport>;
  'assets.healthLatest': (assetId: number) => Promise<HealthReport | null>;
  'assets.healthBulk': (ids: number[]) => Promise<number>;

  'dashboard.stats': () => Promise<DashboardStats>;
  'analytics.series': (period: 'day' | 'week' | 'month') => Promise<Array<Record<string, number | string>>>;
  'analytics.regions': (assetId?: number) => Promise<Array<Record<string, number | string>>>;
  'analytics.ads': (assetId?: number) => Promise<Array<Record<string, number | string>>>;

  'content.list': (assetId?: number) => Promise<ContentItemDto[]>;
  'content.create': (i: { assetId: number | null; title: string; body: string; cta?: string; hashtags?: string[]; language?: ContentLanguage; contentType?: string; mediaPath?: string | null }) => Promise<number>;
  'content.update': (id: number, patch: { title?: string; body?: string; cta?: string; hashtags?: string[]; status?: ContentStatus; assetId?: number | null }) => Promise<void>;
  'content.remove': (id: number) => Promise<void>;
  'content.schedule': (id: number, assetId: number, whenIso: string, approved: boolean) => Promise<{ taskId: number; verdict: string; reason: string }>;
  'content.check': (text: string, headline?: string, platform?: 'facebook_post' | 'instagram_post' | 'ad') => Promise<ComplianceResult>;

  'ai.director': (idea: string, assetId: number | null) => Promise<DirectorResponse>;
  'ai.launchPlan': (draftId: number, imagePaths: string[], link: string) => Promise<{ taskId: number }>;
  'ai.branding': (assetId: number, input: { businessName: string; industry: string; description: string; audience: string; allowNameSuggestions: boolean }) => Promise<unknown>;
  'ai.getBranding': (assetId: number) => Promise<unknown>;
  'ai.contentPlan': (assetId: number, opts: { language: ContentLanguage; count: number; focus: string }) => Promise<{ created: number; ideas: Array<{ title: string; imageIdea: string; dayOffset: number }> }>;
  'ai.adCopy': (brief: string, language: ContentLanguage, n: number) => Promise<Array<{ headline: string; primaryText: string; cta: string; angle: string; compliance: ComplianceResult }>>;

  'campaigns.list': () => Promise<CampaignDto[]>;
  'campaigns.sync': (adAccountAssetId: number) => Promise<number>;
  'campaigns.create': (i: { adAccountAssetId: number; name: string; objective: string; specialAdCategories: string[]; dailyBudget?: number }) => Promise<number>;
  'campaigns.setStatus': (id: number, status: 'ACTIVE' | 'PAUSED') => Promise<{ applied: boolean; reason: string; taskId?: number }>;
  'campaigns.syncInsights': (adAccountAssetId: number) => Promise<number>;
  'campaigns.architecture': (i: { dailyBudget: number; expectedCostPerResult: number; creativesAvailable: number; segmentsRequested: number; objectives: number }) => Promise<ArchitectureDto>;
  'campaigns.searchLocations': (assetId: number, q: string) => Promise<Array<{ key: string; name: string; type: string; country_code?: string; region?: string }>>;
  'campaigns.searchInterests': (assetId: number, q: string) => Promise<Array<{ id: string; name: string; audience_size_lower_bound?: number; audience_size_upper_bound?: number; sensitive: boolean }>>;
  'campaigns.compare': (a: VariantInput, b: VariantInput) => Promise<Array<{ metric: string; winner: string | null; status: string; explanation: string; pValue: number | null }>>;
  'optimizer.preview': () => Promise<Recommendation[]>;

  'tasks.list': (status?: TaskStatus[]) => Promise<TaskDto[]>;
  'tasks.logs': (id: number) => Promise<Array<{ at: string; level: string; message: string }>>;
  'tasks.approve': (id: number) => Promise<void>;
  'tasks.cancel': (id: number) => Promise<void>;
  'tasks.retry': (id: number) => Promise<void>;
  'tasks.counts': () => Promise<Record<TaskStatus, number>>;

  'automation.state': () => Promise<AutomationState>;
  'automation.start': () => Promise<void>;
  'automation.pause': () => Promise<void>;
  'automation.resume': () => Promise<void>;
  'automation.stop': () => Promise<void>;

  'notifications.list': () => Promise<NotificationDto[]>;
  'notifications.markRead': (id?: number) => Promise<void>;
  'audit.list': (search: string) => Promise<AuditDto[]>;
  'memory.list': (assetId: number) => Promise<Array<{ id: number; kind: string; subject: string; insight: string; createdAt: string }>>;
  'verification.list': () => Promise<Array<{ id: number; assetId: number; assetName: string; kind: string; status: string; requiredActions: string[]; updatedAt: string }>>;
  'leads.add': (i: { assetId: number; channel: string; quality: 'qualified' | 'unqualified' | 'unknown'; campaignMetaId?: string; note?: string; converted?: boolean; value?: number }) => Promise<number>;
  'leads.list': (assetId?: number) => Promise<Array<{ id: number; assetId: number; channel: string; quality: string; receivedAt: string; converted: boolean; note: string | null; campaignMetaId: string | null }>>;

  'security.backup': () => Promise<string>;
  'security.listBackups': () => Promise<string[]>;
  'security.restore': (file: string) => Promise<void>;
}

export interface VariantInput { id: string; name: string; impressions: number; clicks: number; results: number; spend: number }

export type ApiChannel = keyof Api;

export const API_CHANNELS: ApiChannel[] = [
  'app.status', 'app.openExternal', 'app.pickImage',
  'settings.get', 'settings.update', 'settings.setSecret', 'settings.secretStatus',
  'users.list', 'users.add',
  'meta.connect', 'meta.cancel', 'meta.rediscover', 'meta.addAssets', 'meta.disconnect', 'meta.connections', 'meta.permissionsCatalog', 'meta.capabilities', 'meta.updatePageInfo',
  'assets.list', 'assets.remove', 'assets.health', 'assets.healthLatest', 'assets.healthBulk',
  'dashboard.stats', 'analytics.series', 'analytics.regions', 'analytics.ads',
  'content.list', 'content.create', 'content.update', 'content.remove', 'content.schedule', 'content.check',
  'ai.director', 'ai.launchPlan', 'ai.branding', 'ai.getBranding', 'ai.contentPlan', 'ai.adCopy',
  'campaigns.list', 'campaigns.sync', 'campaigns.create', 'campaigns.setStatus', 'campaigns.syncInsights', 'campaigns.architecture', 'campaigns.searchLocations', 'campaigns.searchInterests', 'campaigns.compare',
  'optimizer.preview',
  'tasks.list', 'tasks.logs', 'tasks.approve', 'tasks.cancel', 'tasks.retry', 'tasks.counts',
  'automation.state', 'automation.start', 'automation.pause', 'automation.resume', 'automation.stop',
  'notifications.list', 'notifications.markRead', 'audit.list', 'memory.list', 'verification.list', 'leads.add', 'leads.list',
  'security.backup', 'security.listBackups', 'security.restore',
];

export const API_EVENTS = ['task:update', 'notification:new'] as const;
export type ApiEvent = (typeof API_EVENTS)[number];

export interface BridgeApi {
  invoke<K extends ApiChannel>(channel: K, ...args: Parameters<Api[K]>): ReturnType<Api[K]>;
  on(event: ApiEvent, cb: (payload: unknown) => void): () => void;
}
