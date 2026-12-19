-- backfill:always-apply
-- Per-tenant configurable contact engagement thresholds and default send-time
-- exclusion toggles for marketing emails.

ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "engagement_window_days" integer NOT NULL DEFAULT 180;

ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "engagement_min_delivered" integer NOT NULL DEFAULT 5;

ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "default_exclude_unengaged" boolean NOT NULL DEFAULT false;

ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "default_marketing_contacts_only" boolean NOT NULL DEFAULT false;
