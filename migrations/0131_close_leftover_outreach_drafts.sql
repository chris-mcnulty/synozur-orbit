-- backfill:always-apply
-- One-time cleanup: unapproved drafts whose step was already approved or sent
-- for the same person, campaign and channel are leftovers. Close them so they
-- can't be approved and send that step twice.
UPDATE "outreach_touches" AS leftover
SET "status" = 'skipped'
WHERE leftover."status" = 'draft_pending_approval'
  AND EXISTS (
    SELECT 1 FROM "outreach_touches" AS done
    WHERE done."tenant_domain" = leftover."tenant_domain"
      AND done."prospect_id" = leftover."prospect_id"
      AND done."campaign_id" = leftover."campaign_id"
      AND done."channel" = leftover."channel"
      AND done."step_number" = leftover."step_number"
      AND done."id" <> leftover."id"
      AND done."status" IN ('approved', 'sent', 'replied', 'bounced')
  );
