-- backfill:always-apply
-- Per-draft writing perspective. NULL = inherit (account / brand default).
-- Existing rows stay NULL: no content is reinterpreted or rewritten.
ALTER TABLE content_assets ADD COLUMN IF NOT EXISTS writing_perspective text;
ALTER TABLE generated_posts ADD COLUMN IF NOT EXISTS writing_perspective text;
ALTER TABLE generated_emails ADD COLUMN IF NOT EXISTS writing_perspective text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'content_assets_writing_perspective_check' AND conrelid = 'content_assets'::regclass) THEN
    ALTER TABLE content_assets ADD CONSTRAINT content_assets_writing_perspective_check
      CHECK (writing_perspective IS NULL OR writing_perspective IN ('first_person_individual','first_person_company','third_person'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'generated_posts_writing_perspective_check' AND conrelid = 'generated_posts'::regclass) THEN
    ALTER TABLE generated_posts ADD CONSTRAINT generated_posts_writing_perspective_check
      CHECK (writing_perspective IS NULL OR writing_perspective IN ('first_person_individual','first_person_company','third_person'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'generated_emails_writing_perspective_check' AND conrelid = 'generated_emails'::regclass) THEN
    ALTER TABLE generated_emails ADD CONSTRAINT generated_emails_writing_perspective_check
      CHECK (writing_perspective IS NULL OR writing_perspective IN ('first_person_individual','first_person_company','third_person'));
  END IF;
END $$;
