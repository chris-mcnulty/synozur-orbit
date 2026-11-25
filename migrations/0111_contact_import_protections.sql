-- Evidence and delivery blocks are independent of editable contact metadata and preferences.
CREATE TABLE IF NOT EXISTS contact_import_protections (
  id text PRIMARY KEY,
  tenant_domain text NOT NULL,
  email text NOT NULL,
  contact_id varchar NOT NULL,
  subscription text NOT NULL,
  evidence jsonb NOT NULL,
  holds jsonb NOT NULL DEFAULT '[]'::jsonb,
  unsubscribed boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_import_protections_tenant_email
  ON contact_import_protections(tenant_domain, email);
CREATE INDEX IF NOT EXISTS contact_import_protections_contact
  ON contact_import_protections(tenant_domain, contact_id);
