-- backfill:always-apply
-- Draft-level sender identity and target audience (saved audience or recipient list)
-- on saved email newsletters so teams can configure delivery targets before sending.
ALTER TABLE "generated_emails" ADD COLUMN IF NOT EXISTS "sender_identity_id" varchar;
ALTER TABLE "generated_emails" ADD COLUMN IF NOT EXISTS "marketing_segment_id" varchar;
ALTER TABLE "generated_emails" ADD COLUMN IF NOT EXISTS "recipient_list_id" varchar;

DO $$ BEGIN
  ALTER TABLE "generated_emails" ADD CONSTRAINT "generated_emails_sender_identity_id_fk"
    FOREIGN KEY ("sender_identity_id") REFERENCES "email_sender_identities"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "generated_emails" ADD CONSTRAINT "generated_emails_marketing_segment_id_fk"
    FOREIGN KEY ("marketing_segment_id") REFERENCES "marketing_segments"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "generated_emails" ADD CONSTRAINT "generated_emails_recipient_list_id_fk"
    FOREIGN KEY ("recipient_list_id") REFERENCES "email_recipient_lists"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "generated_emails" ADD CONSTRAINT "generated_emails_audience_exclusive_chk"
    CHECK (NOT ("marketing_segment_id" IS NOT NULL AND "recipient_list_id" IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
