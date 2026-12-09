-- backfill:always-apply
-- Retire unsupported AI model IDs (e.g. claude-sonnet-4-5, which the Replit
-- Anthropic integration no longer serves) in saved AI configuration.
-- Mirrors LEGACY_MODEL_ALIASES in shared/ai-models.ts; the runtime also
-- resolves these aliases, so this rewrite is idempotent and safe to re-run.
-- ai_usage history and sentiment analyzerVersion values are intentionally untouched.
ALTER TABLE ai_configuration ALTER COLUMN default_model SET DEFAULT 'claude-sonnet-5-5';
--> statement-breakpoint
UPDATE ai_configuration AS c
SET default_model = m.new_model, updated_at = now()
FROM (VALUES
  ('claude-sonnet-4-5', 'claude-sonnet-5-5'),
  ('claude-sonnet-4-5-20250514', 'claude-sonnet-5-5'),
  ('claude-sonnet-4-6', 'claude-sonnet-5-5'),
  ('claude-sonnet-4', 'claude-sonnet-5-5'),
  ('claude-3-5-sonnet', 'claude-sonnet-5-5'),
  ('claude-3-5-sonnet-20241022', 'claude-sonnet-5-5'),
  ('claude-haiku-4-5', 'claude-haiku-5-5'),
  ('claude-3-haiku', 'claude-haiku-5-5'),
  ('claude-opus-4', 'claude-opus-5-5'),
  ('claude-opus-4-5', 'claude-opus-5-5'),
  ('claude-opus-4-6', 'claude-opus-5-5'),
  ('claude-3-opus', 'claude-opus-5-5')
) AS m(old_model, new_model)
WHERE c.default_provider = 'replit_anthropic' AND c.default_model = m.old_model;
--> statement-breakpoint
UPDATE ai_feature_model_assignments AS a
SET model = m.new_model, updated_at = now()
FROM (VALUES
  ('claude-sonnet-4-5', 'claude-sonnet-5-5'),
  ('claude-sonnet-4-5-20250514', 'claude-sonnet-5-5'),
  ('claude-sonnet-4-6', 'claude-sonnet-5-5'),
  ('claude-sonnet-4', 'claude-sonnet-5-5'),
  ('claude-3-5-sonnet', 'claude-sonnet-5-5'),
  ('claude-3-5-sonnet-20241022', 'claude-sonnet-5-5'),
  ('claude-haiku-4-5', 'claude-haiku-5-5'),
  ('claude-3-haiku', 'claude-haiku-5-5'),
  ('claude-opus-4', 'claude-opus-5-5'),
  ('claude-opus-4-5', 'claude-opus-5-5'),
  ('claude-opus-4-6', 'claude-opus-5-5'),
  ('claude-3-opus', 'claude-opus-5-5')
) AS m(old_model, new_model)
WHERE a.provider = 'replit_anthropic' AND a.model = m.old_model;
--> statement-breakpoint
UPDATE ai_configuration AS c
SET default_model = m.new_model, updated_at = now()
FROM (VALUES
  ('gpt-4o', 'gpt-6.1-sol'),
  ('gpt-4o-mini', 'gpt-6-luna'),
  ('gpt-4-turbo', 'gpt-6.1-sol'),
  ('gpt-4', 'gpt-6.1-sol'),
  ('gpt-3.5-turbo', 'gpt-6-luna'),
  ('gpt-5.2', 'gpt-6.1-sol'),
  ('gpt-5.4', 'gpt-6.1-sol'),
  ('gpt-5.5', 'gpt-6.1-sol'),
  ('gpt-5-5', 'gpt-6.1-sol')
) AS m(old_model, new_model)
WHERE c.default_provider = 'replit_openai' AND c.default_model = m.old_model;
--> statement-breakpoint
UPDATE ai_feature_model_assignments AS a
SET model = m.new_model, updated_at = now()
FROM (VALUES
  ('gpt-4o', 'gpt-6.1-sol'),
  ('gpt-4o-mini', 'gpt-6-luna'),
  ('gpt-4-turbo', 'gpt-6.1-sol'),
  ('gpt-4', 'gpt-6.1-sol'),
  ('gpt-3.5-turbo', 'gpt-6-luna'),
  ('gpt-5.2', 'gpt-6.1-sol'),
  ('gpt-5.4', 'gpt-6.1-sol'),
  ('gpt-5.5', 'gpt-6.1-sol'),
  ('gpt-5-5', 'gpt-6.1-sol')
) AS m(old_model, new_model)
WHERE a.provider = 'replit_openai' AND a.model = m.old_model;
--> statement-breakpoint
UPDATE ai_configuration AS c
SET default_model = m.new_model, updated_at = now()
FROM (VALUES
  ('gpt-5-5', 'gpt-5.5'),
  ('mistral-large', 'gpt-6.1-sol'),
  ('cohere-command-r-plus', 'gpt-6.1-sol'),
  ('meta-llama-3.1-405b', 'gpt-6.1-sol'),
  ('claude-sonnet-4-5', 'claude-sonnet-5-5'),
  ('claude-haiku-4-5', 'claude-haiku-5-5'),
  ('claude-opus-4', 'claude-opus-5-5'),
  ('gpt-4o-mini', 'claude-haiku-5-5')
) AS m(old_model, new_model)
WHERE c.default_provider = 'azure_foundry' AND c.default_model = m.old_model;
--> statement-breakpoint
UPDATE ai_feature_model_assignments AS a
SET model = m.new_model, updated_at = now()
FROM (VALUES
  ('gpt-5-5', 'gpt-5.5'),
  ('mistral-large', 'gpt-6.1-sol'),
  ('cohere-command-r-plus', 'gpt-6.1-sol'),
  ('meta-llama-3.1-405b', 'gpt-6.1-sol'),
  ('claude-sonnet-4-5', 'claude-sonnet-5-5'),
  ('claude-haiku-4-5', 'claude-haiku-5-5'),
  ('claude-opus-4', 'claude-opus-5-5'),
  ('gpt-4o-mini', 'claude-haiku-5-5')
) AS m(old_model, new_model)
WHERE a.provider = 'azure_foundry' AND a.model = m.old_model;
