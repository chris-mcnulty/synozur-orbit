---
name: AI model registry and retirement rule
description: How text models are chosen, retired and aliased; why no feature may call an AI SDK with a literal model ID.
---
All text models come from the central registry (roles, catalog, Foundry endpoint type, per-provider legacy aliases). Every text-generation feature goes through the provider layer with a feature key, never an SDK call with a literal model ID.

**Why:** In Dec 2026, Replit retired claude-sonnet-4-5 (it returned 400 UNSUPPORTED_MODEL). It was hardcoded in about 25 files and broke production. Those direct SDK calls also ignored the Admin → AI Settings default.

**How to apply:**
- To retire a model, add a per-provider alias and write a new numbered migration that rewrites the stored config. Never edit an applied migration.
- Aliases are per provider: gpt-4o is retired on Replit OpenAI but is still a legacy option on Foundry.
- Foundry Claude uses the Anthropic SDK against `https://<resource>.services.ai.azure.com/anthropic`, derived from the Azure OpenAI host when no explicit endpoint is set.
- Claude 5.x and GPT-5+ reject temperature, top_p and top_k. The shared helpers strip these parameters, so do not bypass the helpers.
- The web-search tool path is the only remaining dedicated call. It still takes its model from the registry.
