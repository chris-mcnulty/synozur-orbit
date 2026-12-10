-- backfill:always-apply
ALTER TABLE "outreach_campaign_resources" ADD COLUMN IF NOT EXISTS "key_points_reviewed" boolean DEFAULT false NOT NULL;
