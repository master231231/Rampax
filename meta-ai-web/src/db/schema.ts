// Drizzle schema for Postgres (Supabase). Ported from the desktop SQLite schema.
// Timestamps are kept as ISO-8601 UTC text so the string contract matches the original code.
// Multi-tenancy: ownerId (Supabase auth user uuid) sits on meta_connections and settings;
// everything else cascades from a connection, so a user only ever sees their own tree.
import { sql } from 'drizzle-orm';
import { boolean, doublePrecision, index, integer, jsonb, pgTable, serial, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const id = () => serial('id').primaryKey();
const isoNow = sql`to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const createdAt = () => text('created_at').notNull().default(isoNow);
const updatedAt = () => text('updated_at').notNull().default(isoNow);
/** The Supabase auth user who owns the row. */
const owner = () => uuid('owner_id').notNull();

export const metaConnections = pgTable('meta_connections', {
  id: id(),
  ownerId: owner(),
  fbUserId: text('fb_user_id').notNull(),
  fbUserName: text('fb_user_name').notNull(),
  status: text('status').notNull().default('connected'),
  lastCheckedAt: text('last_checked_at'),
  lastError: text('last_error'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('meta_connections_owner_fb').on(t.ownerId, t.fbUserId), index('meta_connections_owner').on(t.ownerId)]);

export const tokens = pgTable('tokens', {
  id: id(),
  connectionId: integer('connection_id').notNull().references(() => metaConnections.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  subjectId: text('subject_id'),
  ciphertext: text('ciphertext').notNull(),
  expiresAt: text('expires_at'),
  dataAccessExpiresAt: text('data_access_expires_at'),
  isLongLived: boolean('is_long_lived').notNull().default(false),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('tokens_conn_kind_subject').on(t.connectionId, t.kind, t.subjectId)]);

export const permissions = pgTable('permissions', {
  id: id(),
  connectionId: integer('connection_id').notNull().references(() => metaConnections.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  status: text('status').notNull(),
  checkedAt: createdAt(),
}, (t) => [uniqueIndex('permissions_conn_name').on(t.connectionId, t.name)]);

export const businessPortfolios = pgTable('business_portfolios', {
  id: id(),
  connectionId: integer('connection_id').notNull().references(() => metaConnections.id, { onDelete: 'cascade' }),
  metaId: text('meta_id').notNull(),
  name: text('name').notNull(),
  verificationStatus: text('verification_status'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('bp_conn_meta').on(t.connectionId, t.metaId)]);

export const assets = pgTable('assets', {
  id: id(),
  connectionId: integer('connection_id').notNull().references(() => metaConnections.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  metaId: text('meta_id').notNull(),
  name: text('name').notNull(),
  pictureUrl: text('picture_url'),
  businessId: text('business_id'),
  businessName: text('business_name'),
  linkedAdAccountId: text('linked_ad_account_id'),
  tasks: jsonb('tasks').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  healthStatus: text('health_status').notNull().default('NOT_CHECKED'),
  readinessScore: integer('readiness_score').notNull().default(0),
  setupStage: text('setup_stage').notNull().default('connected'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('assets_conn_type_meta').on(t.connectionId, t.type, t.metaId), index('assets_type').on(t.type), index('assets_conn').on(t.connectionId)]);

export const facebookPages = pgTable('facebook_pages', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }).unique(),
  category: text('category'),
  about: text('about'),
  website: text('website'),
  phone: text('phone'),
  followers: integer('followers'),
  isPublished: boolean('is_published'),
  instagramMetaId: text('instagram_meta_id'),
});

export const adAccounts = pgTable('ad_accounts', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }).unique(),
  currency: text('currency'),
  timezone: text('timezone'),
  accountStatus: integer('account_status'),
  disableReason: integer('disable_reason'),
  amountSpent: text('amount_spent'),
  spendCap: text('spend_cap'),
  hasPaymentMethod: boolean('has_payment_method'),
});

export const instagramAccounts = pgTable('instagram_accounts', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }).unique(),
  username: text('username'),
  followers: integer('followers'),
  pageMetaId: text('page_meta_id'),
});

export const whatsappAccounts = pgTable('whatsapp_accounts', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }).unique(),
  phoneNumbers: jsonb('phone_numbers').$type<Array<{ id: string; display: string; quality?: string }>>().notNull().default(sql`'[]'::jsonb`),
  reviewStatus: text('review_status'),
});

export const brandingProfiles = pgTable('branding_profiles', {
  id: id(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  businessName: text('business_name').notNull(),
  industry: text('industry'),
  tone: text('tone'),
  palette: jsonb('palette').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  fonts: jsonb('fonts').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  guidelines: text('guidelines'),
  facts: jsonb('facts').$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const mediaFiles = pgTable('media_files', {
  id: id(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'set null' }),
  kind: text('kind').notNull(),
  path: text('path').notNull(),
  width: integer('width'),
  height: integer('height'),
  durationSec: doublePrecision('duration_sec'),
  source: text('source').notNull(),
  prompt: text('prompt'),
  qualityReport: jsonb('quality_report'),
  createdAt: createdAt(),
});

export const contentItems = pgTable('content_items', {
  id: id(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  cta: text('cta'),
  hashtags: jsonb('hashtags').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  language: text('language').notNull().default('he'),
  contentType: text('content_type').notNull().default('professional'),
  mediaFileId: integer('media_file_id').references(() => mediaFiles.id, { onDelete: 'set null' }),
  status: text('status').notNull().default('DRAFT'),
  compliance: jsonb('compliance'),
  source: text('source').notNull().default('manual'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('content_items_asset').on(t.assetId), index('content_items_status').on(t.status)]);

export const contentCalendar = pgTable('content_calendar', {
  id: id(),
  contentItemId: integer('content_item_id').notNull().references(() => contentItems.id, { onDelete: 'cascade' }).unique(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  scheduledAt: text('scheduled_at').notNull(),
  createdAt: createdAt(),
}, (t) => [index('content_calendar_when').on(t.scheduledAt)]);

export const publishingJobs = pgTable('publishing_jobs', {
  id: id(),
  contentItemId: integer('content_item_id').notNull().references(() => contentItems.id, { onDelete: 'cascade' }),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  status: text('status').notNull().default('PENDING'),
  metaPostId: text('meta_post_id'),
  verifiedAt: text('verified_at'),
  error: text('error'),
  createdAt: createdAt(),
  publishedAt: text('published_at'),
});

export const campaigns = pgTable('campaigns', {
  id: id(),
  adAccountAssetId: integer('ad_account_asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  metaId: text('meta_id').unique(),
  name: text('name').notNull(),
  objective: text('objective').notNull(),
  requestedStatus: text('requested_status').notNull().default('DRAFT'),
  effectiveStatus: text('effective_status'),
  dailyBudget: doublePrecision('daily_budget'),
  lifetimeBudget: doublePrecision('lifetime_budget'),
  specialAdCategories: jsonb('special_ad_categories').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  planJson: jsonb('plan_json'),
  lastSyncedAt: text('last_synced_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('campaigns_account').on(t.adAccountAssetId)]);

export const audiences = pgTable('audiences', {
  id: id(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  spec: jsonb('spec').notNull(),
  metaId: text('meta_id'),
  createdAt: createdAt(),
});

export const adSets = pgTable('ad_sets', {
  id: id(),
  campaignId: integer('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
  metaId: text('meta_id').unique(),
  name: text('name').notNull(),
  requestedStatus: text('requested_status').notNull().default('DRAFT'),
  effectiveStatus: text('effective_status'),
  dailyBudget: doublePrecision('daily_budget'),
  optimizationGoal: text('optimization_goal'),
  billingEvent: text('billing_event'),
  destinationType: text('destination_type'),
  targeting: jsonb('targeting'),
  audienceId: integer('audience_id').references(() => audiences.id, { onDelete: 'set null' }),
  lastChangedAt: text('last_changed_at'),
  createdAt: createdAt(),
}, (t) => [index('ad_sets_campaign').on(t.campaignId)]);

export const creatives = pgTable('creatives', {
  id: id(),
  adAccountAssetId: integer('ad_account_asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  metaId: text('meta_id'),
  name: text('name').notNull(),
  headline: text('headline'),
  primaryText: text('primary_text'),
  cta: text('cta'),
  mediaFileId: integer('media_file_id').references(() => mediaFiles.id, { onDelete: 'set null' }),
  compliance: jsonb('compliance'),
  createdAt: createdAt(),
});

export const ads = pgTable('ads', {
  id: id(),
  adSetId: integer('ad_set_id').notNull().references(() => adSets.id, { onDelete: 'cascade' }),
  creativeId: integer('creative_id').references(() => creatives.id, { onDelete: 'set null' }),
  metaId: text('meta_id').unique(),
  name: text('name').notNull(),
  requestedStatus: text('requested_status').notNull().default('DRAFT'),
  effectiveStatus: text('effective_status'),
  reviewFeedback: jsonb('review_feedback'),
  createdAt: createdAt(),
}, (t) => [index('ads_adset').on(t.adSetId)]);

export const geographicTargets = pgTable('geographic_targets', {
  id: id(),
  adSetId: integer('ad_set_id').references(() => adSets.id, { onDelete: 'cascade' }),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  radiusKm: doublePrecision('radius_km'),
  createdAt: createdAt(),
});

export const analytics = pgTable('analytics', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  level: text('level').notNull(),
  objectMetaId: text('object_meta_id').notNull(),
  objectName: text('object_name'),
  date: text('date').notNull(),
  breakdownKey: text('breakdown_key').notNull().default(''),
  breakdownValue: text('breakdown_value').notNull().default(''),
  spend: doublePrecision('spend').notNull().default(0),
  impressions: integer('impressions').notNull().default(0),
  reach: integer('reach').notNull().default(0),
  clicks: integer('clicks').notNull().default(0),
  messages: integer('messages').notNull().default(0),
  leads: integer('leads').notNull().default(0),
  conversions: integer('conversions').notNull().default(0),
  purchaseValue: doublePrecision('purchase_value').notNull().default(0),
  isDemo: boolean('is_demo').notNull().default(false),
  fetchedAt: createdAt(),
}, (t) => [uniqueIndex('analytics_unique').on(t.assetId, t.level, t.objectMetaId, t.date, t.breakdownKey, t.breakdownValue), index('analytics_date').on(t.date)]);

export const leadRecords = pgTable('lead_records', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  campaignMetaId: text('campaign_meta_id'),
  adMetaId: text('ad_meta_id'),
  channel: text('channel').notNull(),
  receivedAt: text('received_at').notNull(),
  quality: text('quality').notNull().default('unknown'),
  converted: boolean('converted').notNull().default(false),
  value: doublePrecision('value'),
  note: text('note'),
});

export const healthChecks = pgTable('health_checks', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  overall: text('overall').notNull(),
  readinessScore: integer('readiness_score').notNull(),
  items: jsonb('items').notNull(),
  checkedAt: createdAt(),
}, (t) => [index('health_checks_asset').on(t.assetId)]);

export const verificationRequests = pgTable('verification_requests', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  requiredActions: jsonb('required_actions').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  source: text('source').notNull(),
  updatedAt: updatedAt(),
});

export const automationJobs = pgTable('automation_jobs', {
  id: id(),
  ownerId: owner(),
  type: text('type').notNull(),
  label: text('label').notNull(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  payload: jsonb('payload'),
  status: text('status').notNull().default('PENDING'),
  progress: integer('progress').notNull().default(0),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(5),
  dedupeKey: text('dedupe_key'),
  requiredPermissions: jsonb('required_permissions').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  result: jsonb('result'),
  error: text('error'),
  runAt: text('run_at').notNull(),
  repeatMinutes: integer('repeat_minutes'),
  origin: text('origin').notNull().default('user'),
  lockedAt: text('locked_at'),
  createdAt: createdAt(),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
}, (t) => [index('automation_jobs_status_run').on(t.status, t.runAt), index('automation_jobs_dedupe').on(t.dedupeKey), index('automation_jobs_owner').on(t.ownerId)]);

export const taskLogs = pgTable('task_logs', {
  id: id(),
  jobId: integer('job_id').notNull().references(() => automationJobs.id, { onDelete: 'cascade' }),
  at: createdAt(),
  level: text('level').notNull(),
  message: text('message').notNull(),
}, (t) => [index('task_logs_job').on(t.jobId)]);

export const notifications = pgTable('notifications', {
  id: id(),
  ownerId: owner(),
  kind: text('kind').notNull(),
  severity: text('severity').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  assetId: integer('asset_id').references(() => assets.id, { onDelete: 'cascade' }),
  read: boolean('read').notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index('notifications_owner').on(t.ownerId)]);

export const marketingMemory = pgTable('marketing_memory', {
  id: id(),
  assetId: integer('asset_id').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  subject: text('subject').notNull(),
  insight: text('insight').notNull(),
  evidence: jsonb('evidence'),
  createdAt: createdAt(),
}, (t) => [index('marketing_memory_asset').on(t.assetId)]);

export const settings = pgTable('settings', {
  ownerId: uuid('owner_id').notNull(),
  key: text('key').notNull(),
  value: jsonb('value').notNull(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('settings_owner_key').on(t.ownerId, t.key)]);

export const auditLogs = pgTable('audit_logs', {
  id: id(),
  ownerId: owner(),
  at: createdAt(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  target: text('target'),
  details: jsonb('details'),
  outcome: text('outcome').notNull(),
}, (t) => [index('audit_logs_at').on(t.at), index('audit_logs_owner').on(t.ownerId)]);
