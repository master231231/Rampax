-- Enable Row Level Security on every table and add NO policies.
-- Effect: the Supabase anon/authenticated API (PostgREST) cannot read or write any table.
-- The app's own server routes use the direct Postgres connection (postgres role), which bypasses RLS,
-- so all data access goes through our API, scoped by owner_id in code. Defense in depth.
ALTER TABLE "ad_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ad_sets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "analytics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audiences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "automation_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branding_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "business_portfolios" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "content_calendar" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "content_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "creatives" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "facebook_pages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "geographic_targets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "health_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "instagram_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lead_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "marketing_memory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "media_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "meta_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "publishing_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "verification_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "whatsapp_accounts" ENABLE ROW LEVEL SECURITY;
