CREATE TABLE IF NOT EXISTS email_block_templates (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_domain text NOT NULL,
  market_id varchar NOT NULL REFERENCES markets(id) ON DELETE CASCADE,
  name text NOT NULL,
  blocks jsonb NOT NULL,
  created_by varchar NOT NULL REFERENCES users(id),
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS email_block_templates_scope_name_idx
  ON email_block_templates(tenant_domain, market_id, name);
