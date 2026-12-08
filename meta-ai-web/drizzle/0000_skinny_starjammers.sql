CREATE TABLE "ad_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"currency" text,
	"timezone" text,
	"account_status" integer,
	"disable_reason" integer,
	"amount_spent" text,
	"spend_cap" text,
	"has_payment_method" boolean,
	CONSTRAINT "ad_accounts_asset_id_unique" UNIQUE("asset_id")
);
--> statement-breakpoint
CREATE TABLE "ad_sets" (
	"id" serial PRIMARY KEY NOT NULL,
	"campaign_id" integer NOT NULL,
	"meta_id" text,
	"name" text NOT NULL,
	"requested_status" text DEFAULT 'DRAFT' NOT NULL,
	"effective_status" text,
	"daily_budget" double precision,
	"optimization_goal" text,
	"billing_event" text,
	"destination_type" text,
	"targeting" jsonb,
	"audience_id" integer,
	"last_changed_at" text,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "ad_sets_meta_id_unique" UNIQUE("meta_id")
);
--> statement-breakpoint
CREATE TABLE "ads" (
	"id" serial PRIMARY KEY NOT NULL,
	"ad_set_id" integer NOT NULL,
	"creative_id" integer,
	"meta_id" text,
	"name" text NOT NULL,
	"requested_status" text DEFAULT 'DRAFT' NOT NULL,
	"effective_status" text,
	"review_feedback" jsonb,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "ads_meta_id_unique" UNIQUE("meta_id")
);
--> statement-breakpoint
CREATE TABLE "analytics" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"level" text NOT NULL,
	"object_meta_id" text NOT NULL,
	"object_name" text,
	"date" text NOT NULL,
	"breakdown_key" text DEFAULT '' NOT NULL,
	"breakdown_value" text DEFAULT '' NOT NULL,
	"spend" double precision DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"reach" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"messages" integer DEFAULT 0 NOT NULL,
	"leads" integer DEFAULT 0 NOT NULL,
	"conversions" integer DEFAULT 0 NOT NULL,
	"purchase_value" double precision DEFAULT 0 NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" serial PRIMARY KEY NOT NULL,
	"connection_id" integer NOT NULL,
	"type" text NOT NULL,
	"meta_id" text NOT NULL,
	"name" text NOT NULL,
	"picture_url" text,
	"business_id" text,
	"business_name" text,
	"linked_ad_account_id" text,
	"tasks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"health_status" text DEFAULT 'NOT_CHECKED' NOT NULL,
	"readiness_score" integer DEFAULT 0 NOT NULL,
	"setup_stage" text DEFAULT 'connected' NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audiences" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"spec" jsonb NOT NULL,
	"meta_id" text,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"details" jsonb,
	"outcome" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automation_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"type" text NOT NULL,
	"label" text NOT NULL,
	"asset_id" integer,
	"payload" jsonb,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"dedupe_key" text,
	"required_permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"result" jsonb,
	"error" text,
	"run_at" text NOT NULL,
	"repeat_minutes" integer,
	"origin" text DEFAULT 'user' NOT NULL,
	"locked_at" text,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"started_at" text,
	"finished_at" text
);
--> statement-breakpoint
CREATE TABLE "branding_profiles" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer,
	"business_name" text NOT NULL,
	"industry" text,
	"tone" text,
	"palette" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fonts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"guidelines" text,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "business_portfolios" (
	"id" serial PRIMARY KEY NOT NULL,
	"connection_id" integer NOT NULL,
	"meta_id" text NOT NULL,
	"name" text NOT NULL,
	"verification_status" text,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" serial PRIMARY KEY NOT NULL,
	"ad_account_asset_id" integer NOT NULL,
	"meta_id" text,
	"name" text NOT NULL,
	"objective" text NOT NULL,
	"requested_status" text DEFAULT 'DRAFT' NOT NULL,
	"effective_status" text,
	"daily_budget" double precision,
	"lifetime_budget" double precision,
	"special_ad_categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"plan_json" jsonb,
	"last_synced_at" text,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "campaigns_meta_id_unique" UNIQUE("meta_id")
);
--> statement-breakpoint
CREATE TABLE "content_calendar" (
	"id" serial PRIMARY KEY NOT NULL,
	"content_item_id" integer NOT NULL,
	"asset_id" integer NOT NULL,
	"scheduled_at" text NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	CONSTRAINT "content_calendar_content_item_id_unique" UNIQUE("content_item_id")
);
--> statement-breakpoint
CREATE TABLE "content_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"cta" text,
	"hashtags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"language" text DEFAULT 'he' NOT NULL,
	"content_type" text DEFAULT 'professional' NOT NULL,
	"media_file_id" integer,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"compliance" jsonb,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creatives" (
	"id" serial PRIMARY KEY NOT NULL,
	"ad_account_asset_id" integer NOT NULL,
	"meta_id" text,
	"name" text NOT NULL,
	"headline" text,
	"primary_text" text,
	"cta" text,
	"media_file_id" integer,
	"compliance" jsonb,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "facebook_pages" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"category" text,
	"about" text,
	"website" text,
	"phone" text,
	"followers" integer,
	"is_published" boolean,
	"instagram_meta_id" text,
	CONSTRAINT "facebook_pages_asset_id_unique" UNIQUE("asset_id")
);
--> statement-breakpoint
CREATE TABLE "geographic_targets" (
	"id" serial PRIMARY KEY NOT NULL,
	"ad_set_id" integer,
	"asset_id" integer,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"radius_km" double precision,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "health_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"overall" text NOT NULL,
	"readiness_score" integer NOT NULL,
	"items" jsonb NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instagram_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"username" text,
	"followers" integer,
	"page_meta_id" text,
	CONSTRAINT "instagram_accounts_asset_id_unique" UNIQUE("asset_id")
);
--> statement-breakpoint
CREATE TABLE "lead_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"campaign_meta_id" text,
	"ad_meta_id" text,
	"channel" text NOT NULL,
	"received_at" text NOT NULL,
	"quality" text DEFAULT 'unknown' NOT NULL,
	"converted" boolean DEFAULT false NOT NULL,
	"value" double precision,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "marketing_memory" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"insight" text NOT NULL,
	"evidence" jsonb,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_files" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer,
	"kind" text NOT NULL,
	"path" text NOT NULL,
	"width" integer,
	"height" integer,
	"duration_sec" double precision,
	"source" text NOT NULL,
	"prompt" text,
	"quality_report" jsonb,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meta_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"fb_user_id" text NOT NULL,
	"fb_user_name" text NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_checked_at" text,
	"last_error" text,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"updated_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"asset_id" integer,
	"read" boolean DEFAULT false NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "permissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"connection_id" integer NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "publishing_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"content_item_id" integer NOT NULL,
	"asset_id" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"meta_post_id" text,
	"verified_at" text,
	"error" text,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"published_at" text,
	CONSTRAINT "publishing_jobs_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"owner_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_id" integer NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL,
	"level" text NOT NULL,
	"message" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tokens" (
	"id" serial PRIMARY KEY NOT NULL,
	"connection_id" integer NOT NULL,
	"kind" text NOT NULL,
	"subject_id" text,
	"ciphertext" text NOT NULL,
	"expires_at" text,
	"data_access_expires_at" text,
	"is_long_lived" boolean DEFAULT false NOT NULL,
	"created_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verification_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"required_actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" text NOT NULL,
	"updated_at" text DEFAULT to_char((now() at time zone 'utc'),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"phone_numbers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"review_status" text,
	CONSTRAINT "whatsapp_accounts_asset_id_unique" UNIQUE("asset_id")
);
--> statement-breakpoint
ALTER TABLE "ad_accounts" ADD CONSTRAINT "ad_accounts_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_sets" ADD CONSTRAINT "ad_sets_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_sets" ADD CONSTRAINT "ad_sets_audience_id_audiences_id_fk" FOREIGN KEY ("audience_id") REFERENCES "public"."audiences"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ads" ADD CONSTRAINT "ads_ad_set_id_ad_sets_id_fk" FOREIGN KEY ("ad_set_id") REFERENCES "public"."ad_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ads" ADD CONSTRAINT "ads_creative_id_creatives_id_fk" FOREIGN KEY ("creative_id") REFERENCES "public"."creatives"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analytics" ADD CONSTRAINT "analytics_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_connection_id_meta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."meta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiences" ADD CONSTRAINT "audiences_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_jobs" ADD CONSTRAINT "automation_jobs_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branding_profiles" ADD CONSTRAINT "branding_profiles_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_portfolios" ADD CONSTRAINT "business_portfolios_connection_id_meta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."meta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_ad_account_asset_id_assets_id_fk" FOREIGN KEY ("ad_account_asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_calendar" ADD CONSTRAINT "content_calendar_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_calendar" ADD CONSTRAINT "content_calendar_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_media_file_id_media_files_id_fk" FOREIGN KEY ("media_file_id") REFERENCES "public"."media_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_ad_account_asset_id_assets_id_fk" FOREIGN KEY ("ad_account_asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_media_file_id_media_files_id_fk" FOREIGN KEY ("media_file_id") REFERENCES "public"."media_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facebook_pages" ADD CONSTRAINT "facebook_pages_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geographic_targets" ADD CONSTRAINT "geographic_targets_ad_set_id_ad_sets_id_fk" FOREIGN KEY ("ad_set_id") REFERENCES "public"."ad_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geographic_targets" ADD CONSTRAINT "geographic_targets_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_checks" ADD CONSTRAINT "health_checks_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_accounts" ADD CONSTRAINT "instagram_accounts_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_records" ADD CONSTRAINT "lead_records_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_memory" ADD CONSTRAINT "marketing_memory_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permissions" ADD CONSTRAINT "permissions_connection_id_meta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."meta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publishing_jobs" ADD CONSTRAINT "publishing_jobs_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publishing_jobs" ADD CONSTRAINT "publishing_jobs_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_logs" ADD CONSTRAINT "task_logs_job_id_automation_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."automation_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_connection_id_meta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."meta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_requests" ADD CONSTRAINT "verification_requests_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_accounts" ADD CONSTRAINT "whatsapp_accounts_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_sets_campaign" ON "ad_sets" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "ads_adset" ON "ads" USING btree ("ad_set_id");--> statement-breakpoint
CREATE UNIQUE INDEX "analytics_unique" ON "analytics" USING btree ("asset_id","level","object_meta_id","date","breakdown_key","breakdown_value");--> statement-breakpoint
CREATE INDEX "analytics_date" ON "analytics" USING btree ("date");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_conn_type_meta" ON "assets" USING btree ("connection_id","type","meta_id");--> statement-breakpoint
CREATE INDEX "assets_type" ON "assets" USING btree ("type");--> statement-breakpoint
CREATE INDEX "assets_conn" ON "assets" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "audit_logs_at" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_owner" ON "audit_logs" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "automation_jobs_status_run" ON "automation_jobs" USING btree ("status","run_at");--> statement-breakpoint
CREATE INDEX "automation_jobs_dedupe" ON "automation_jobs" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "automation_jobs_owner" ON "automation_jobs" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bp_conn_meta" ON "business_portfolios" USING btree ("connection_id","meta_id");--> statement-breakpoint
CREATE INDEX "campaigns_account" ON "campaigns" USING btree ("ad_account_asset_id");--> statement-breakpoint
CREATE INDEX "content_calendar_when" ON "content_calendar" USING btree ("scheduled_at");--> statement-breakpoint
CREATE INDEX "content_items_asset" ON "content_items" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "content_items_status" ON "content_items" USING btree ("status");--> statement-breakpoint
CREATE INDEX "health_checks_asset" ON "health_checks" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "marketing_memory_asset" ON "marketing_memory" USING btree ("asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_connections_owner_fb" ON "meta_connections" USING btree ("owner_id","fb_user_id");--> statement-breakpoint
CREATE INDEX "meta_connections_owner" ON "meta_connections" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "notifications_owner" ON "notifications" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "permissions_conn_name" ON "permissions" USING btree ("connection_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "settings_owner_key" ON "settings" USING btree ("owner_id","key");--> statement-breakpoint
CREATE INDEX "task_logs_job" ON "task_logs" USING btree ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tokens_conn_kind_subject" ON "tokens" USING btree ("connection_id","kind","subject_id");