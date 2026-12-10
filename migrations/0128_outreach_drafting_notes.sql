-- backfill:always-apply
-- Standing per-campaign drafting notes for sales outreach drafts.
ALTER TABLE outreach_campaigns ADD COLUMN IF NOT EXISTS drafting_notes text;
