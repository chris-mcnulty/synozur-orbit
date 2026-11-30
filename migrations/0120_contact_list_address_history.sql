-- backfill:always-apply
-- Address replacement is removal from the old address's person and addition
-- to the new one, not a source update to the shared contact identity.
CREATE OR REPLACE FUNCTION record_recipient_address_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  actor jsonb := nullif(current_setting('orbit.contact_change_actor', true), '')::jsonb;
BEGIN
  INSERT INTO contact_change_history(tenant_domain,contact_id,actor_id,actor_name,origin,action,audience_kind,audience_id,audience_name)
  SELECT NEW.tenant_domain,c.id,actor->>'id',coalesce(actor->>'name','Automatic source update'),
    CASE WHEN actor IS NULL THEN 'automatic' ELSE 'manual' END,
    changes.action,'list',NEW.list_id,l.name
  FROM (VALUES
    (lower(OLD.email),'audience_removed',OLD.status<>'manual_remove'),
    (lower(NEW.email),'audience_added',NEW.status<>'manual_remove')
  ) changes(email,action,included)
  JOIN marketing_contacts c ON c.tenant_domain=NEW.tenant_domain
    AND (lower(c.email)=changes.email OR coalesce(c.metadata->'previousEmails','[]'::jsonb) ? changes.email)
  JOIN email_recipient_lists l ON l.tenant_domain=NEW.tenant_domain AND l.id=NEW.list_id
  WHERE changes.included;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS contact_list_history ON email_recipients;
CREATE TRIGGER contact_list_history AFTER INSERT ON email_recipients
  FOR EACH ROW EXECUTE FUNCTION record_contact_change();
DROP TRIGGER IF EXISTS contact_list_delete_history ON email_recipients;
CREATE TRIGGER contact_list_delete_history AFTER DELETE ON email_recipients
  FOR EACH ROW WHEN (OLD.status <> 'manual_remove')
  EXECUTE FUNCTION record_contact_change();
DROP TRIGGER IF EXISTS contact_list_status_history ON email_recipients;
CREATE TRIGGER contact_list_status_history AFTER UPDATE ON email_recipients
  FOR EACH ROW WHEN (lower(OLD.email) IS NOT DISTINCT FROM lower(NEW.email))
  EXECUTE FUNCTION record_contact_change();
DROP TRIGGER IF EXISTS contact_list_address_history ON email_recipients;
CREATE TRIGGER contact_list_address_history AFTER UPDATE ON email_recipients
  FOR EACH ROW WHEN (lower(OLD.email) IS DISTINCT FROM lower(NEW.email))
  EXECUTE FUNCTION record_recipient_address_change();
