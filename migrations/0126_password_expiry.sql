-- backfill:always-apply
-- Admin-forced password expiry and account-security audit trail.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_change_required boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_expired_at timestamp;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_expired_by varchar;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at timestamp;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS user_security_events (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_domain text NOT NULL,
  user_id varchar NOT NULL,
  actor_user_id varchar,
  action text NOT NULL,
  details jsonb,
  created_at timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS user_security_events_user_created_idx ON user_security_events(user_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS user_security_events_tenant_created_idx ON user_security_events(tenant_domain, created_at);
