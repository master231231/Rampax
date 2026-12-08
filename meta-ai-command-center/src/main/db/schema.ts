// Drizzle ORM schema. Migrations are generated from this file with `npm run db:generate`
// and applied at startup by src/main/db/migrate.ts.
import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const id = () => integer('id').primaryKey({ autoIncrement: true });
const createdAt = () => text('created_at').notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
const updatedAt = () => text('updated_at').notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);

/** Local operators of the app. Each one connects their own Meta account(s). */
export const users = sqliteTable('users', {
  id: id(),
  displayName: text('display_name').notNull(),
  role: text('role').notNull().default('owner'),
  createdAt: createdAt(),
});

/** One row per Facebook user connected through official OAuth. */
export const metaConnections = sqliteTable('meta_connections', {
  id: id(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  fbUserId: text('fb_user_id').notNull(),
  fbUserName: text('fb_user_name').notNull(),
  status: text('status').notNull().default('connected'),
  lastCheckedAt: text('last_checked_at'),
  lastError: text('last_error'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('meta_connections_user_fb').on(t.userId, t.fbUserId)]);

/** Encrypted tokens. The plaintext never touches the database. */
export const tokens = sqliteTable('tokens', {
  id: id(),
  connectionId: integer('connection_id').notNull().references(() => metaConnections.id, { onDelete: 'cascade' }),
  /** user | page */
  kind: text('kind').notNull(),
  /** For page tokens: the page's Meta id. */
  subjectId: text('subject_id'),
  ciphertext: text('ciphertext').notNull(),
  expiresAt: text('expires_at'),
  dataAccessExpiresAt: text('data_access_expires_at'),
  isLongLived: integer('is_long_lived', { mode: 'boolean' }).notNull().default(false),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('tokens_conn_kind_subject').on(t.connectionId, t.kind, t.subjectId)]);

export const permissions = sqliteTable('permissions', {
  id: id(),
  connectionId: integer('connection_id').notNull().references(() => metaConnections.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** granted | declined | expired */
  status: text('status').notNull(),
  checkedAt: createdAt(),
}, (t) => [uniqueIndex('permissions_conn_name').on(t.connectionId, t.name)]);

export const businessPortfolios = sqliteTable('business_portfolios', {
  id: id(),
  connectionId: integer('connection_id').notNull().references(() => metaConnections.id, { onDelete: 'cascade' }),
  metaId: text('meta_id').notNull(),
  name: text('name').notNull(),
  verificationStatus: text('verification_status'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('bp_conn_meta').on(t.connectionId, t.metaId)]);

/**
 * Every Meta asset the user chose to manage (page, ad account, IG, WABA, portfolio).
 * Type-specific details live in the tables below; this is the hub other tables point to.
 */
export const assets = sqliteTable('assets', {
  id: id(),
  connectionId: integer('connection_id').notNull().references(() => metaConnections.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  metaId: text('meta_id').notNull(),
  name: text('name').notNull(),
  pictureUrl: text('picture_url'),
  businessId: text('business_id'),
  businessName: text('business_name'),
  linkedAdAccountId: text('linked_ad_account_id'),
  tasks: text('tasks', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  healthStatus: text('health_status').notNull().default('NOT_CHECKED'),
  readinessScore: integer('readiness_score').notNull().default(0),
  setupStage: text('setup_stage').notNull().default('connected'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex('assets_conn_type_meta').on(t.connectionId, t.type, t.metaId),
  index('assets_type').on(t.type),
]);

export const facebookPages = sqliteTable('facebook_pages', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }).unique(),
  category: text('category'),
  about: text('about'),
  website: text('website'),
  phone: text('phone'),
  followers: integer('followers'),
  isPublished: integer('is_published', { mode: 'boolean' }),
  instagramMetaId: text('instagram_meta_id'),
});

export const adAccounts = sqliteTable('ad_accounts', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }).unique(),
  currency: text('currency'),
  timezone: text('timezone'),
  accountStatus: integer('account_status'),
  disableReason: integer('disable_reason'),
  amountSpent: text('amount_spent'),
  spendCap: text('spend_cap'),
  hasPaymentMethod: integer('has_payment_method', { mode: 'boolean' }),
});

export const instagramAccounts = sqliteTable('instagram_accounts', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }).unique(),
  username: text('username'),
  followers: integer('followers'),
  pageMetaId: text('page_meta_id'),
});

export const whatsappAccounts = sqliteTable('whatsapp_accounts', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }).unique(),
  phoneNumbers: text('phone_numbers', { mode: 'json' }).$type<Array<{ id: string; display: string; quality?: string }>>().notNull().default(sql`'[]'`),
  reviewStatus: text('review_status'),
});

export const brandingProfiles = sqliteTable('branding_profiles', {
  id: id(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  businessName: text('business_name').notNull(),
  industry: text('industry'),
  tone: text('tone'),
  palette: text('palette', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  fonts: text('fonts', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  guidelines: text('guidelines'),
  facts: text('facts', { mode: 'json' }).$type<Record<string, string>>().notNull().default(sql`'{}'`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const mediaFiles = sqliteTable('media_files', {
  id: id(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'set null' }),
  kind: text('kind').notNull(),
  path: text('path').notNull(),
  width: integer('width'),
  height: integer('height'),
  durationSec: real('duration_sec'),
  source: text('source').notNull(),
  prompt: text('prompt'),
  qualityReport: text('quality_report', { mode: 'json' }),
  createdAt: createdAt(),
});

export const contentItems = sqliteTable('content_items', {
  id: id(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  cta: text('cta'),
  hashtags: text('hashtags', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  language: text('language').notNull().default('he'),
  contentType: text('content_type').notNull().default('professional'),
  mediaFileId: integer('media_file_id').references(() => mediaFiles.id, { onDelete: 'set null' }),
  status: text('status').notNull().default('DRAFT'),
  compliance: text('compliance', { mode: 'json' }),
  source: text('source').notNull().default('manual'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('content_items_asset').on(t.assetId), index('content_items_status').on(t.status)]);

export const contentCalendar = sqliteTable('content_calendar', {
  id: id(),
  contentItemId: integer('content_item_id').notNull().references(() => contentItems.id, { onDelete: 'cascade' }).unique(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  scheduledAt: text('scheduled_at').notNull(),
  createdAt: createdAt(),
}, (t) => [index('content_calendar_when').on(t.scheduledAt)]);

export const publishingJobs = sqliteTable('publishing_jobs', {
  id: id(),
  contentItemId: integer('content_item_id').notNull().references(() => contentItems.id, { onDelete: 'cascade' }),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  /** Prevents double publishing: one publish per (content item, asset). */
  idempotencyKey: text('idempotency_key').notNull().unique(),
  status: text('status').notNull().default('PENDING'),
  metaPostId: text('meta_post_id'),
  verifiedAt: text('verified_at'),
  error: text('error'),
  createdAt: createdAt(),
  publishedAt: text('published_at'),
});

export const campaigns = sqliteTable('campaigns', {
  id: id(),
  adAccountAssetId: integer('ad_account_asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  metaId: text('meta_id').unique(),
  name: text('name').notNull(),
  objective: text('objective').notNull(),
  requestedStatus: text('requested_status').notNull().default('DRAFT'),
  effectiveStatus: text('effective_status'),
  dailyBudget: real('daily_budget'),
  lifetimeBudget: real('lifetime_budget'),
  specialAdCategories: text('special_ad_categories', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  planJson: text('plan_json', { mode: 'json' }),
  lastSyncedAt: text('last_synced_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('campaigns_account').on(t.adAccountAssetId)]);

export const audiences = sqliteTable('audiences', {
  id: id(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  spec: text('spec', { mode: 'json' }).notNull(),
  metaId: text('meta_id'),
  createdAt: createdAt(),
});

export const adSets = sqliteTable('ad_sets', {
  id: id(),
  campaignId: integer('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
  metaId: text('meta_id').unique(),
  name: text('name').notNull(),
  requestedStatus: text('requested_status').notNull().default('DRAFT'),
  effectiveStatus: text('effective_status'),
  dailyBudget: real('daily_budget'),
  optimizationGoal: text('optimization_goal'),
  billingEvent: text('billing_event'),
  destinationType: text('destination_type'),
  targeting: text('targeting', { mode: 'json' }),
  audienceId: integer('audience_id').references(() => audiences.id, { onDelete: 'set null' }),
  lastChangedAt: text('last_changed_at'),
  createdAt: createdAt(),
}, (t) => [index('ad_sets_campaign').on(t.campaignId)]);

export const creatives = sqliteTable('creatives', {
  id: id(),
  adAccountAssetId: integer('ad_account_asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  metaId: text('meta_id'),
  name: text('name').notNull(),
  headline: text('headline'),
  primaryText: text('primary_text'),
  cta: text('cta'),
  mediaFileId: integer('media_file_id').references(() => mediaFiles.id, { onDelete: 'set null' }),
  compliance: text('compliance', { mode: 'json' }),
  createdAt: createdAt(),
});

export const ads = sqliteTable('ads', {
  id: id(),
  adSetId: integer('ad_set_id').notNull().references(() => adSets.id, { onDelete: 'cascade' }),
  creativeId: integer('creative_id').references(() => creatives.id, { onDelete: 'set null' }),
  metaId: text('meta_id').unique(),
  name: text('name').notNull(),
  requestedStatus: text('requested_status').notNull().default('DRAFT'),
  effectiveStatus: text('effective_status'),
  reviewFeedback: text('review_feedback', { mode: 'json' }),
  createdAt: createdAt(),
}, (t) => [index('ads_adset').on(t.adSetId)]);

export const geographicTargets = sqliteTable('geographic_targets', {
  id: id(),
  adSetId: integer('ad_set_id').references(() => adSets.id, { onDelete: 'cascade' }),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  /** country | region | city | zip | custom_location */
  kind: text('kind').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  radiusKm: real('radius_km'),
  createdAt: createdAt(),
});

/** Daily insights pulled from the Marketing API. Never fabricated: demo rows carry is_demo=1. */
export const analytics = sqliteTable('analytics', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  level: text('level').notNull(),
  objectMetaId: text('object_meta_id').notNull(),
  objectName: text('object_name'),
  date: text('date').notNull(),
  breakdownKey: text('breakdown_key').notNull().default(''),
  breakdownValue: text('breakdown_value').notNull().default(''),
  spend: real('spend').notNull().default(0),
  impressions: integer('impressions').notNull().default(0),
  reach: integer('reach').notNull().default(0),
  clicks: integer('clicks').notNull().default(0),
  messages: integer('messages').notNull().default(0),
  leads: integer('leads').notNull().default(0),
  conversions: integer('conversions').notNull().default(0),
  purchaseValue: real('purchase_value').notNull().default(0),
  isDemo: integer('is_demo', { mode: 'boolean' }).notNull().default(false),
  fetchedAt: createdAt(),
}, (t) => [
  uniqueIndex('analytics_unique').on(t.assetId, t.level, t.objectMetaId, t.date, t.breakdownKey, t.breakdownValue),
  index('analytics_date').on(t.date),
]);

export const leadRecords = sqliteTable('lead_records', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  campaignMetaId: text('campaign_meta_id'),
  adMetaId: text('ad_meta_id'),
  channel: text('channel').notNull(),
  receivedAt: text('received_at').notNull(),
  /** Quality as marked by the business (qualified / unqualified / unknown). */
  quality: text('quality').notNull().default('unknown'),
  converted: integer('converted', { mode: 'boolean' }).notNull().default(false),
  value: real('value'),
  note: text('note'),
});

export const healthChecks = sqliteTable('health_checks', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  overall: text('overall').notNull(),
  readinessScore: integer('readiness_score').notNull(),
  items: text('items', { mode: 'json' }).notNull(),
  checkedAt: createdAt(),
}, (t) => [index('health_checks_asset').on(t.assetId)]);

export const verificationRequests = sqliteTable('verification_requests', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  requiredActions: text('required_actions', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  source: text('source').notNull(),
  updatedAt: updatedAt(),
});

export const automationJobs = sqliteTable('automation_jobs', {
  id: id(),
  type: text('type').notNull(),
  label: text('label').notNull(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  payload: text('payload', { mode: 'json' }),
  status: text('status').notNull().default('PENDING'),
  progress: integer('progress').notNull().default(0),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(5),
  /** Prevents duplicate tasks: only one non-finished task per key. */
  dedupeKey: text('dedupe_key'),
  requiredPermissions: text('required_permissions', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  result: text('result', { mode: 'json' }),
  error: text('error'),
  runAt: text('run_at').notNull(),
  /** Recurring jobs: interval in minutes. */
  repeatMinutes: integer('repeat_minutes'),
  lockedAt: text('locked_at'),
  createdAt: createdAt(),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
}, (t) => [
  index('automation_jobs_status_run').on(t.status, t.runAt),
  index('automation_jobs_dedupe').on(t.dedupeKey),
]);

export const taskLogs = sqliteTable('task_logs', {
  id: id(),
  jobId: integer('job_id').notNull().references(() => automationJobs.id, { onDelete: 'cascade' }),
  at: createdAt(),
  level: text('level').notNull(),
  message: text('message').notNull(),
}, (t) => [index('task_logs_job').on(t.jobId)]);

export const notifications = sqliteTable('notifications', {
  id: id(),
  kind: text('kind').notNull(),
  severity: text('severity').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  read: integer('read', { mode: 'boolean' }).notNull().default(false),
  createdAt: createdAt(),
});

/** What worked for each business. Scoped per asset: never mixed across businesses. */
export const marketingMemory = sqliteTable('marketing_memory', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  subject: text('subject').notNull(),
  insight: text('insight').notNull(),
  evidence: text('evidence', { mode: 'json' }),
  createdAt: createdAt(),
}, (t) => [index('marketing_memory_asset').on(t.assetId)]);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
  updatedAt: updatedAt(),
});

export const auditLogs = sqliteTable('audit_logs', {
  id: id(),
  at: createdAt(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  target: text('target'),
  details: text('details', { mode: 'json' }),
  outcome: text('outcome').notNull(),
}, (t) => [index('audit_logs_at').on(t.at)]);
