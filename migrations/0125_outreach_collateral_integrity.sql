-- backfill:always-apply
-- Collateral integrity. When a link's open last went on the contact timeline
-- (opens are added at most once a day per link), and one pack entry per asset
-- per campaign, enforced by the database. Older duplicates (if any) are
-- removed first, keeping the earliest entry; drafts that pointed at a removed
-- duplicate keep their text and lose only the pointer.
ALTER TABLE outreach_asset_links
  ADD COLUMN IF NOT EXISTS last_timeline_at timestamp;
--> statement-breakpoint
DELETE FROM outreach_campaign_resources r
  USING outreach_campaign_resources keep
  WHERE r.content_asset_id IS NOT NULL
    AND r.campaign_id = keep.campaign_id
    AND r.content_asset_id = keep.content_asset_id
    AND (keep.created_at, keep.id) < (r.created_at, r.id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS outreach_campaign_resources_campaign_asset_uniq
  ON outreach_campaign_resources(campaign_id, content_asset_id);
