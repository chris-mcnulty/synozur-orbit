-- backfill:always-apply
-- Optional link from a sales outreach campaign to the marketing campaign it
-- supports, so the marketing campaign can report its sales follow-through.
ALTER TABLE "outreach_campaigns" ADD COLUMN IF NOT EXISTS "marketing_campaign_id" varchar;
DO $$ BEGIN
  ALTER TABLE "outreach_campaigns" ADD CONSTRAINT "outreach_campaigns_marketing_campaign_id_fk"
    FOREIGN KEY ("marketing_campaign_id") REFERENCES "campaigns"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "outreach_campaigns_marketing_campaign_idx" ON "outreach_campaigns" ("marketing_campaign_id");
