-- backfill:always-apply
-- No message bodies, note text, or before/after identity values belong here.
CREATE TABLE IF NOT EXISTS contact_change_history (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_domain text NOT NULL,
  contact_id varchar NOT NULL,
  actor_id text,
  actor_name text NOT NULL,
  origin text NOT NULL CHECK (origin IN ('manual', 'automatic')),
  action text NOT NULL,
  changed_fields text[] NOT NULL DEFAULT '{}',
  audience_kind text,
  audience_id varchar,
  audience_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_change_history_contact
  ON contact_change_history(tenant_domain, contact_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION record_contact_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  actor jsonb := nullif(current_setting('orbit.contact_change_actor', true), '')::jsonb;
  before_row jsonb := CASE WHEN TG_OP = 'INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  after_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
  row_data jsonb;
  fields text[] := '{}';
  field text;
  event_action text;
  kind text;
  audience text;
  audience_label text;
  person_id text;
  tenant text;
BEGIN
  row_data := CASE WHEN TG_OP = 'DELETE' THEN before_row ELSE after_row END;
  tenant := row_data->>'tenant_domain';
  IF TG_TABLE_NAME = 'marketing_contacts' THEN
    person_id := row_data->>'id';
    IF before_row->'metadata'->>'deletedAt' IS NULL AND after_row->'metadata'->>'deletedAt' IS NOT NULL THEN
      event_action := 'contact_deleted';
    ELSIF before_row->'metadata'->>'deletedAt' IS NOT NULL AND after_row->'metadata'->>'deletedAt' IS NULL THEN
      event_action := 'contact_restored';
    ELSE
      FOREACH field IN ARRAY ARRAY['email','first_name','last_name','company','job_title','linkedin_url','lifecycle_stage'] LOOP
        IF before_row->field IS DISTINCT FROM after_row->field THEN fields := array_append(fields, field); END IF;
      END LOOP;
      IF cardinality(fields) = 0 THEN RETURN NULL; END IF;
      event_action := 'identity_updated';
    END IF;
  ELSE
    IF TG_TABLE_NAME = 'marketing_segment_members' THEN
      kind := 'marketing'; audience := row_data->>'segment_id'; person_id := row_data->>'contact_id';
      SELECT name INTO audience_label FROM marketing_segments WHERE id=audience AND tenant_domain=tenant;
      event_action := CASE WHEN TG_OP='INSERT' THEN 'audience_added' ELSE 'audience_removed' END;
    ELSIF TG_TABLE_NAME = 'audience_contact_exclusions' THEN
      kind := row_data->>'audience_type'; audience := row_data->>'audience_id'; person_id := row_data->>'contact_id';
      IF kind='legacy' THEN
        SELECT name INTO audience_label FROM marketing_contact_segments WHERE id=audience AND tenant_domain=tenant;
      ELSE
        -- Modern rule cleanup also deletes the materialized membership; that
        -- trigger records the removal once, without duplicating the exclusion.
        RETURN NULL;
      END IF;
      event_action := CASE WHEN TG_OP='INSERT' THEN 'audience_removed' ELSE 'audience_added' END;
    ELSE
      kind := 'list'; audience := row_data->>'list_id';
      IF TG_OP='UPDATE' AND (before_row->>'status'='manual_remove') = (after_row->>'status'='manual_remove') THEN RETURN NULL; END IF;
      IF TG_OP='INSERT' AND after_row->>'status'='manual_remove' THEN RETURN NULL; END IF;
      SELECT name INTO audience_label FROM email_recipient_lists WHERE id=audience AND tenant_domain=tenant;
      event_action := CASE WHEN TG_OP='DELETE' OR after_row->>'status'='manual_remove'
        THEN 'audience_removed' ELSE 'audience_added' END;
      FOR person_id IN SELECT id FROM marketing_contacts c WHERE c.tenant_domain=tenant
        AND (lower(c.email)=lower(row_data->>'email') OR coalesce(c.metadata->'previousEmails','[]'::jsonb) ? lower(row_data->>'email'))
      LOOP
        INSERT INTO contact_change_history(tenant_domain,contact_id,actor_id,actor_name,origin,action,audience_kind,audience_id,audience_name)
        VALUES (tenant,person_id,actor->>'id',coalesce(actor->>'name','Automatic source update'),
          CASE WHEN actor IS NULL THEN 'automatic' ELSE 'manual' END,event_action,kind,audience,audience_label);
      END LOOP;
      RETURN NULL;
    END IF;
  END IF;
  INSERT INTO contact_change_history(tenant_domain,contact_id,actor_id,actor_name,origin,action,changed_fields,audience_kind,audience_id,audience_name)
  VALUES (tenant,person_id,actor->>'id',coalesce(actor->>'name','Automatic source update'),
    CASE WHEN actor IS NULL THEN 'automatic' ELSE 'manual' END,event_action,fields,kind,audience,audience_label);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS contact_identity_history ON marketing_contacts;
CREATE TRIGGER contact_identity_history AFTER UPDATE ON marketing_contacts FOR EACH ROW EXECUTE FUNCTION record_contact_change();
DROP TRIGGER IF EXISTS contact_segment_history ON marketing_segment_members;
CREATE TRIGGER contact_segment_history AFTER INSERT OR DELETE ON marketing_segment_members FOR EACH ROW EXECUTE FUNCTION record_contact_change();
DROP TRIGGER IF EXISTS contact_exclusion_history ON audience_contact_exclusions;
CREATE TRIGGER contact_exclusion_history AFTER INSERT OR DELETE ON audience_contact_exclusions FOR EACH ROW EXECUTE FUNCTION record_contact_change();
DROP TRIGGER IF EXISTS contact_list_history ON email_recipients;
CREATE TRIGGER contact_list_history AFTER INSERT OR UPDATE OR DELETE ON email_recipients FOR EACH ROW EXECUTE FUNCTION record_contact_change();
