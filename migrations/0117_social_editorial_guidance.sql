-- backfill:always-apply
-- Editorial approach and wording are independent of narrator perspective.
-- Preserve existing voice choices and content; no profile rows are rewritten.
ALTER TABLE social_account_voice_profiles
  ADD COLUMN IF NOT EXISTS editorial_approach text NOT NULL DEFAULT 'auto'
    CHECK (editorial_approach IN ('auto','general','artist')),
  ADD COLUMN IF NOT EXISTS editorial_guidance text;
