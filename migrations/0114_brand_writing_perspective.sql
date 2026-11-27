ALTER TABLE tenants ADD COLUMN IF NOT EXISTS writing_perspective text
  CHECK (writing_perspective IS NULL OR writing_perspective IN
    ('first_person_individual','first_person_company','third_person'));

-- Do not overwrite any existing account-specific voice choice.
ALTER TABLE social_account_voice_profiles
  ADD COLUMN IF NOT EXISTS use_brand_writing_perspective boolean NOT NULL DEFAULT false;
