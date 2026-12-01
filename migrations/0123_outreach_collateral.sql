-- backfill:always-apply
-- Collateral-led sales outreach. All additive; existing rows are unchanged.
-- A campaign's collateral pack is ordered and carries the key points drafts
-- may draw on; each person can carry the seller's own note; each draft
-- records which pack item it featured, so the next step features the next one.
ALTER TABLE outreach_campaign_resources
  ADD COLUMN IF NOT EXISTS key_points text[],
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE prospects
  ADD COLUMN IF NOT EXISTS seller_note text;
--> statement-breakpoint
ALTER TABLE outreach_touches
  ADD COLUMN IF NOT EXISTS resource_id varchar REFERENCES outreach_campaign_resources(id) ON DELETE SET NULL;
