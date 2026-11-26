ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS rotation_plan jsonb;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS rotation_run_token text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS rotation_run_expires_at timestamp;
CREATE TABLE IF NOT EXISTS content_topic_tags (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), tenant_domain text NOT NULL,
 market_id varchar NOT NULL REFERENCES markets(id) ON DELETE CASCADE,
 name text NOT NULL, normalized_name text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS content_topic_tags_scope_idx ON content_topic_tags(tenant_domain, market_id, normalized_name);
CREATE TABLE IF NOT EXISTS catalog_imports (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), tenant_domain text NOT NULL,
 market_id varchar NOT NULL REFERENCES markets(id) ON DELETE CASCADE,
 created_by varchar NOT NULL REFERENCES users(id), created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS catalog_import_rows (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), import_id varchar NOT NULL REFERENCES catalog_imports(id) ON DELETE CASCADE,
 url text NOT NULL, canonical_url text NOT NULL, status text NOT NULL DEFAULT 'pending',
 error text, data jsonb, asset_id varchar REFERENCES content_assets(id) ON DELETE SET NULL,
 updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS catalog_import_rows_url_idx ON catalog_import_rows(import_id, canonical_url);
CREATE TABLE IF NOT EXISTS campaign_rotation_slots (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id varchar NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
 plan_id text NOT NULL, date text NOT NULL, asset_id varchar NOT NULL REFERENCES content_assets(id) ON DELETE RESTRICT,
 social_account_id varchar NOT NULL REFERENCES social_accounts(id) ON DELETE RESTRICT,
 scheduled_at timestamp NOT NULL, status text NOT NULL DEFAULT 'pending',
 post_id varchar REFERENCES generated_posts(id) ON DELETE SET NULL, error text
);
CREATE UNIQUE INDEX IF NOT EXISTS campaign_rotation_slots_identity_idx ON campaign_rotation_slots(campaign_id, plan_id, date, social_account_id);
