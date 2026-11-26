-- Development schema only. Publish carries this additive schema change to the
-- managed production database. Never run data moves or schema fixes at boot.
-- Keep segment_id and its legacy FK unchanged to preserve historical targets.
ALTER TABLE email_sends ADD COLUMN IF NOT EXISTS marketing_segment_id varchar
  REFERENCES marketing_segments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS generated_emails_management_idx
  ON generated_emails(tenant_domain, market_id, created_at, id);
