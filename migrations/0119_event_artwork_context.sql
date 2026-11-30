-- Additive only. Unknown legacy renders are treated as outdated at read time;
-- no saved bytes or historical posts are rewritten.
ALTER TABLE conferences ADD COLUMN IF NOT EXISTS selected_image_ids text[];
ALTER TABLE conference_images ADD COLUMN IF NOT EXISTS artwork_context text;
