CREATE TABLE IF NOT EXISTS contact_import_hold_reviews (
  id text PRIMARY KEY,
  tenant_domain text NOT NULL,
  contact_id varchar NOT NULL,
  protection_id text NOT NULL,
  hold text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('release','retain')),
  reviewer_id text NOT NULL CHECK (length(trim(reviewer_id)) > 0),
  reviewer_role text NOT NULL CHECK (reviewer_role IN ('Domain Admin','Global Admin')),
  reason text NOT NULL CHECK (length(trim(reason)) >= 10),
  evidence_type text NOT NULL CHECK (evidence_type IN ('affirmative_permission','delivery_risk_resolution')),
  evidence_reference text NOT NULL CHECK (length(trim(evidence_reference)) >= 10),
  evidence_summary text NOT NULL CHECK (length(trim(evidence_summary)) >= 20),
  evidence_observed_at timestamptz NOT NULL,
  reviewed_email text NOT NULL,
  protection_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_import_hold_reviews_lookup
  ON contact_import_hold_reviews(tenant_domain, protection_id, reviewed_email, hold);
CREATE UNIQUE INDEX IF NOT EXISTS contact_import_hold_reviews_release
  ON contact_import_hold_reviews(tenant_domain, protection_id, reviewed_email, hold) WHERE decision='release';

CREATE OR REPLACE FUNCTION reject_contact_import_review_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Import hold review history is immutable';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS contact_import_reviews_immutable ON contact_import_hold_reviews;
CREATE TRIGGER contact_import_reviews_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
  ON contact_import_hold_reviews FOR EACH STATEMENT EXECUTE FUNCTION reject_contact_import_review_mutation();
