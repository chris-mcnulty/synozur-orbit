CREATE TABLE IF NOT EXISTS contact_relationship_notes (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_domain text NOT NULL,
  contact_id varchar NOT NULL REFERENCES marketing_contacts(id),
  body text NOT NULL,
  author_id text NOT NULL,
  author_name text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_relationship_notes_contact ON contact_relationship_notes(tenant_domain, contact_id);
CREATE TABLE IF NOT EXISTS audience_contact_exclusions (
  tenant_domain text NOT NULL,
  audience_type text NOT NULL CHECK (audience_type IN ('marketing', 'legacy')),
  audience_id varchar NOT NULL,
  contact_id varchar NOT NULL REFERENCES marketing_contacts(id),
  created_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_domain, audience_type, audience_id, contact_id)
);
