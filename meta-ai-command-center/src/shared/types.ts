// Types shared by the main process and the renderer. No runtime dependencies.

export const ASSET_TYPES = [
  'facebook_user',
  'business_portfolio',
  'facebook_page',
  'ad_account',
  'instagram_account',
  'whatsapp_account',
] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export const CONNECTION_STATUSES = ['connected', 'expired', 'revoked', 'error', 'disconnected'] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

/** Result of a health check. UNVERIFIABLE = the API offers no way to check it: never shown as OK. */
export const HEALTH_STATUSES = ['OK', 'WARNING', 'ERROR', 'UNVERIFIABLE', 'NOT_CHECKED'] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];

export const CONTENT_STATUSES = ['DRAFT', 'READY', 'SCHEDULED', 'PUBLISHED', 'FAILED', 'NEEDS_REVIEW'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

/** Status the system *asked for*. The real Meta status is kept separately (effective_status). */
export const AD_STATUSES = [
  'DRAFT', 'PAUSED', 'ACTIVE', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'DISABLED', 'COMPLETED',
] as const;
export type AdStatus = (typeof AD_STATUSES)[number];

export const TASK_STATUSES = [
  'PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'RETRYING', 'WAITING_FOR_USER', 'WAITING_FOR_META', 'CANCELLED',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const AUTOMATION_MODES = ['MANUAL', 'ASSISTED', 'AUTOPILOT'] as const;
export type AutomationMode = (typeof AUTOMATION_MODES)[number];

export const AUTOMATION_STATES = ['STOPPED', 'RUNNING', 'PAUSED'] as const;
export type AutomationState = (typeof AUTOMATION_STATES)[number];

export const CONTENT_LANGUAGES = ['he', 'es', 'en'] as const;
export type ContentLanguage = (typeof CONTENT_LANGUAGES)[number];

export type Severity = 'info' | 'success' | 'warning' | 'error';

export interface ConnectionDto {
  id: number;
  userId: number;
  fbUserId: string;
  fbUserName: string;
  status: ConnectionStatus;
  grantedScopes: string[];
  declinedScopes: string[];
  tokenExpiresAt: string | null;
  connectedAt: string;
  lastCheckedAt: string | null;
}

export interface AssetDto {
  id: number;
  connectionId: number;
  type: AssetType;
  metaId: string;
  name: string;
  pictureUrl: string | null;
  businessId: string | null;
  businessName: string | null;
  linkedAdAccountId: string | null;
  selected: boolean;
  connectionStatus: ConnectionStatus;
  permissionStatus: 'full' | 'partial' | 'missing';
  missingPermissions: string[];
  connectedAt: string;
  tokenExpiresAt: string | null;
  healthStatus: HealthStatus;
  readinessScore: number;
  tasks: string[];
}

export interface DiscoveredAsset {
  type: AssetType;
  metaId: string;
  name: string;
  pictureUrl: string | null;
  businessId: string | null;
  businessName: string | null;
  linkedAdAccountId: string | null;
  /** Page roles/tasks the user has on the asset, when Meta returns them. */
  tasks: string[];
  alreadyAdded: boolean;
}

export interface TaskDto {
  id: number;
  type: string;
  assetId: number | null;
  status: TaskStatus;
  progress: number;
  attempts: number;
  maxAttempts: number;
  result: unknown;
  error: string | null;
  requiredPermissions: string[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  runAt: string;
  label: string;
}

export interface NotificationDto {
  id: number;
  kind: string;
  severity: Severity;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export interface AuditDto {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  details: unknown;
  outcome: 'success' | 'failure' | 'info';
}

export interface ComplianceIssue {
  ruleId: string;
  severity: 'block' | 'warning' | 'info';
  title: string;
  explanation: string;
  reason: string;
  fix: string;
  requiresHumanReview: boolean;
}

export interface ComplianceResult {
  passed: boolean;
  requiresHumanReview: boolean;
  issues: ComplianceIssue[];
}

export interface HealthCheckItem {
  key: string;
  label: string;
  status: HealthStatus;
  detail: string;
}

export interface HealthReport {
  assetId: number;
  checkedAt: string;
  overall: HealthStatus;
  readinessScore: number;
  items: HealthCheckItem[];
}

export interface Guardrails {
  dailyBudget: number;
  monthlyBudget: number;
  maxCampaignBudget: number;
  targetCostPerMessage: number;
  maxCostPerLead: number;
  /** Max % change of a budget in one action. */
  maxBudgetChangePct: number;
  /** Minimum hours between two changes to the same ad set (protects the learning phase). */
  minHoursBetweenChanges: number;
  checkIntervalMinutes: number;
  stopIfCostPerResultAbove: number;
  requireApprovalForNewSpend: boolean;
  requireApprovalForPublishing: boolean;
  currency: string;
}

export interface AppSettings {
  setupCompleted: boolean;
  uiLanguage: 'he';
  theme: 'dark' | 'light';
  contentLanguages: ContentLanguage[];
  businessCategories: string[];
  publishingFrequencyPerWeek: number;
  automationMode: AutomationMode;
  guardrails: Guardrails;
  meta: {
    appId: string;
    graphVersion: string;
    /** Facebook Login for Business configuration ID (optional; replaces scopes when set). */
    loginConfigId: string;
    redirectMode: 'loopback' | 'relay';
    loopbackPort: number;
    relayUrl: string;
    /** pkce = token exchange from the desktop without an app secret (short-lived token);
     * relay = exchange on the auth relay, which holds the app secret and returns a long-lived token. */
    exchangeMode: 'pkce' | 'relay';
  };
  ai: {
    textProvider: 'anthropic' | 'none';
    textModel: string;
    imageProvider: 'none' | 'openai_compatible';
    imageEndpoint: string;
    videoProvider: 'none';
  };
  security: {
    autoBackup: boolean;
    backupKeep: number;
  };
  demoData: boolean;
}

export interface DashboardStats {
  connectedAssets: number;
  pages: number;
  adAccounts: number;
  campaigns: number;
  activeAds: number;
  spend: number;
  messages: number;
  avgCostPerMessage: number | null;
  leads: number;
  pagesInSetup: number;
  pagesReady: number;
  activeTasks: number;
  openIssues: number;
  currency: string;
  daily: Array<{ date: string; spend: number; leads: number; messages: number; costPerLead: number | null }>;
  byCampaign: Array<{ name: string; spend: number; results: number }>;
  byAccount: Array<{ name: string; spend: number; results: number }>;
  isDemo: boolean;
}

export interface ContentItemDto {
  id: number;
  assetId: number | null;
  assetName: string | null;
  businessName: string | null;
  title: string;
  body: string;
  cta: string | null;
  hashtags: string[];
  language: ContentLanguage;
  contentType: string;
  mediaPath: string | null;
  status: ContentStatus;
  scheduledAt: string | null;
  publishedAt: string | null;
  metaPostId: string | null;
  compliance: ComplianceResult | null;
  error: string | null;
}

export interface CampaignDto {
  id: number;
  adAccountMetaId: string;
  metaId: string | null;
  name: string;
  objective: string;
  requestedStatus: AdStatus;
  effectiveStatus: string | null;
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  createdAt: string;
  lastSyncedAt: string | null;
}

export interface MarketingPlan {
  understanding: string;
  business: string;
  offering: string;
  objective: string;
  conversionChannel: string;
  audience: { description: string; ageMin: number; ageMax: number; interests: string[]; languages: string[] };
  geo: { country: string; cities: string[]; areas: string[]; rationale: string };
  creatives: Array<{ format: string; concept: string; headline: string; primaryText: string; cta: string }>;
  structure: { campaigns: number; adSetsPerCampaign: number; adsPerAdSet: number; budgetLevel: 'campaign' | 'ad_set'; rationale: string };
  budget: { dailyBudget: number; currency: string; rationale: string };
  risks: string[];
  manualSteps: string[];
  explanation: string;
}

export interface IntegrationStatus {
  metaConfigured: boolean;
  aiConfigured: boolean;
  encryptionAvailable: boolean;
  imageConfigured: boolean;
  videoConfigured: boolean;
}
