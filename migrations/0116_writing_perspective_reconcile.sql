-- backfill:always-apply
-- Reconciles 0114 (alter-only, so a first-boot ledger backfill may stamp it
-- without running it). Fully idempotent; 0114 itself is left unchanged.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS writing_perspective text
  CHECK (writing_perspective IS NULL OR writing_perspective IN
    ('first_person_individual','first_person_company','third_person'));

-- Existing account voice choices stay explicit (never inherit by default).
ALTER TABLE social_account_voice_profiles
  ADD COLUMN IF NOT EXISTS use_brand_writing_perspective boolean NOT NULL DEFAULT false;
