-- backfill:always-apply
-- Batch drafting: one base message adapted for several people in a campaign.
-- Each person's version is an ordinary pending draft linked by batch_id; the
-- batch records who was drafted, skipped or failed, and why.
CREATE TABLE IF NOT EXISTS outreach_batches (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_domain text NOT NULL,
  campaign_id varchar NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
  created_by varchar REFERENCES users(id) ON DELETE SET NULL,
  channel text NOT NULL DEFAULT 'email',
  linkedin_format text,
  intent text,
  base_subject text,
  base_body text NOT NULL,
  guidance text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'running',
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  completed_at timestamp
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS outreach_batches_tenant_campaign_idx ON outreach_batches(tenant_domain, campaign_id, created_at);
--> statement-breakpoint
ALTER TABLE outreach_touches ADD COLUMN IF NOT EXISTS batch_id varchar REFERENCES outreach_batches(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS outreach_touches_batch_idx ON outreach_touches(batch_id);
