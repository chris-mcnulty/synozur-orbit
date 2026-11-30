CREATE TABLE IF NOT EXISTS hubspot_audience_imports (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_domain text NOT NULL,
  market_id varchar,
  request_key text NOT NULL,
  list_id text NOT NULL,
  list_name text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('mirror','copy')),
  name text NOT NULL,
  description text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  segment_id varchar REFERENCES marketing_segments(id) ON DELETE SET NULL,
  created integer NOT NULL DEFAULT 0,
  updated integer NOT NULL DEFAULT 0,
  skipped integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  processed integer NOT NULL DEFAULT 0,
  total integer NOT NULL DEFAULT 0,
  error text,
  claim_token text,
  lease_until timestamp,
  created_by varchar NOT NULL REFERENCES users(id),
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  UNIQUE (tenant_domain, request_key)
);
CREATE INDEX IF NOT EXISTS hubspot_audience_imports_scope_idx
  ON hubspot_audience_imports(tenant_domain, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS hubspot_audience_imports_active_mirror_idx
  ON hubspot_audience_imports(tenant_domain,list_id)
  WHERE mode='mirror' AND status IN ('queued','running');
