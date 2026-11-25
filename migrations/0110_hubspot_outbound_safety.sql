-- No consent changes or recovery-hold releases. All new state starts unverified.
CREATE TABLE IF NOT EXISTS hubspot_consent_outbox (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_domain text NOT NULL,
  email text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('global', 'category')),
  category text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','failed','synchronized')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  next_attempt_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT hubspot_consent_outbox_identity UNIQUE(tenant_domain,email,scope,category)
);
CREATE INDEX IF NOT EXISTS hubspot_consent_outbox_due ON hubspot_consent_outbox(status,next_attempt_at);
CREATE TABLE IF NOT EXISTS hubspot_rollout_checks (
  tenant_domain text NOT NULL,
  key text NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  evidence text,
  verified_at timestamp,
  verified_by text,
  PRIMARY KEY(tenant_domain,key)
);
CREATE TABLE IF NOT EXISTS hubspot_consent_evidence (
  tenant_domain text NOT NULL,
  email text NOT NULL,
  category text NOT NULL,
  subscription_id text NOT NULL,
  state text NOT NULL,
  checked_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_domain,email,category)
);
