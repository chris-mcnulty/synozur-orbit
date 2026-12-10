-- backfill:always-apply
-- Background "draft for selected contacts" runs for sales outreach campaigns.
CREATE TABLE IF NOT EXISTS outreach_draft_batches (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_domain text NOT NULL,
  market_id varchar,
  campaign_id varchar NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
  created_by varchar REFERENCES users(id) ON DELETE SET NULL,
  channel text NOT NULL DEFAULT 'email',
  status text NOT NULL DEFAULT 'running',
  items jsonb NOT NULL,
  heartbeat_at timestamp,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS outreach_draft_batches_campaign_idx ON outreach_draft_batches (tenant_domain, campaign_id, created_at);
