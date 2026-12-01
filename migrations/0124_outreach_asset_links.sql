-- backfill:always-apply
-- Per-person links to collateral-pack assets. Each person gets one link per
-- pack item; opening it redirects to the asset (or streams an uploaded file)
-- and counts the open. Links keep working if the item leaves the pack.
CREATE TABLE IF NOT EXISTS outreach_asset_links (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL,
  tenant_domain text NOT NULL,
  campaign_id varchar NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
  prospect_id varchar NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  resource_id varchar REFERENCES outreach_campaign_resources(id) ON DELETE SET NULL,
  content_asset_id varchar REFERENCES content_assets(id) ON DELETE SET NULL,
  open_count integer NOT NULL DEFAULT 0,
  first_opened_at timestamp,
  last_opened_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS outreach_asset_links_token_uniq ON outreach_asset_links(token);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS outreach_asset_links_prospect_resource_uniq ON outreach_asset_links(prospect_id, resource_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS outreach_asset_links_campaign_idx ON outreach_asset_links(campaign_id);
