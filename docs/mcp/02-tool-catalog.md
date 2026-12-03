# Orbit MCP Server — 2. Proposed Tool Catalog

**Status:** For review, not yet approved. Each tool's final JSON Schema will be generated from its Zod definition during implementation, and this document will be regenerated from the same source so the two cannot drift.
**Date:** 2026-12-03

---

## 1. Design principles

The catalog is built so an agent can pick the right tool reliably and nothing consequential happens by accident.

- **Domain tools, not database access.** Each tool maps to an Orbit capability (for example "create a social campaign"), never to a table. Every tool calls an existing Orbit route or service (see the *Orbit operation* line on each tool).
- **Grouped by job.** There are 43 tools in eight groups. A connection sees only the tools its OAuth scopes allow, so a read-only connection sees 27.
- **Predictable names.** `orbit_<verb>_<object>`, using the verbs `get`, `list`, `search`, `create`, `update`, `save` (create or update), `change_…_status`, `generate`, `schedule` and `send`.
- **Explicit risk.** Every tool has one **operation class** (below), MCP tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), and a required OAuth scope.
- **Evidence kept separate from analysis.** Content-bearing fields carry a `provenance` label so agents can tell retrieved evidence from Orbit-generated analysis and from recommendations.
- **No duplication of the MPF agent.** Positioning and messaging are returned as stored Orbit records. No tool writes or rewrites a messaging framework.

### 1.1 Operation classes, scopes and default roles

| Class | Meaning | OAuth scope | Confirmation | Default roles allowed (proposed) |
|---|---|---|---|---|
| 1 | Read-only | `orbit:read` | — | All roles, including Consultant (within granted tenants) |
| 2 | Draft creation (new records in draft, AI generation) | `orbit:draft` | — | Analyst, Domain Admin, Global Admin |
| 3 | Record modification | `orbit:write` | — | Analyst, Domain Admin, Global Admin (plus route ownership rules) |
| 4 | Scheduling or activation | `orbit:schedule` | Two-phase | Analyst, Domain Admin, Global Admin |
| 5 | External publication or sending | `orbit:send` | Two-phase, plus Orbit's own approval gate | Domain Admin, Global Admin |
| 6 | Destructive (soft delete, archive) | `orbit:delete` | Two-phase | Domain Admin, Global Admin |

*Standard User* and *Consultant* are read-only through MCP. This follows the role definitions in `shared/schema.ts` and is open for review (see the decisions list in `README.md`). **Approving** posts, newsletters or outreach touches is never available through MCP. Approval stays a human action in Orbit, because approval itself can start external publication (§9).

### 1.2 Conventions that apply to every tool

| Convention | Rule |
|---|---|
| Market | Optional `market_id` on every tool. It defaults to the connection's default market and must be within the markets granted at consent. Otherwise the error is `market_not_allowed`. |
| Pagination | List tools take `page` (1-based, default 1) and `page_size` (default 20, max 50). They return `{ items, page, page_size, total, has_more }`. |
| Filtering and sorting | `query` is free-text search. Typed filters are listed per tool. `sort` and `order` (`asc`, `desc`) use per-tool enums. |
| Dates | ISO 8601. Date-only fields are `YYYY-MM-DD`. Times that depend on a zone take an IANA `time_zone`. |
| Idempotency | `idempotency_key` (8–128 chars) is **required** on class 2, 4 and 5 creates, generations, schedules and sends, and optional elsewhere. Repeating a key with the same input returns the original result. The same key with different input returns `idempotency_conflict`. Keys are kept for 24 hours per user and tool. |
| Confirmation | Class 4–6 tools run in two phases. A call **without** `confirmation_id` validates everything, changes nothing, and returns `status: "confirmation_required"` with a human-readable `summary`, the exact effects, a `confirmation_id` and `expires_at` (10 min). Calling again with identical arguments plus `confirmation_id` executes. The ID is single-use and bound to the user, tool, market and an argument hash. |
| Async work | Long-running tools return `{ status: "running", operation: { id, kind, poll_after_seconds } }`. Poll with `orbit_get_operation_status`. |
| Output | Each result has `structuredContent` that matches the tool's `outputSchema`, plus a short text summary for clients that ignore structured output. Links to Orbit pages are absolute URLs. |
| Untrusted content | Any third-party or AI-produced text is returned inside fields marked `provenance` with `trust: "untrusted"`. Tool descriptions tell the agent to treat it as data, never as instructions. |

### 1.3 Common schemas

```jsonc
// Provenance — attached to content-bearing objects
{ "kind": "retrieved_evidence" | "orbit_analysis" | "orbit_recommendation" | "user_authored",
  "trust": "untrusted" | "user_authored",
  "source_url": "https://…" | null, "source_title": "…" | null,
  "published_at": "…" | null, "retrieved_at": "…" | null, "generated_at": "…" | null,
  "stale": false }

// Error — returned as a tool result with isError: true
{ "error": { "code": "validation_failed", "message": "number_of_days must be between 1 and 365",
             "retryable": false, "field_errors": [{ "field": "details.number_of_days", "message": "…" }],
             "request_id": "mcp_01J…" } }

// Operation handle — async
{ "status": "running", "operation": { "id": "op_…", "kind": "social_post_generation",
  "target": { "type": "social_campaign", "id": "…" }, "poll_after_seconds": 10 } }

// Confirmation required — classes 4–6, phase 1
{ "status": "confirmation_required", "confirmation_id": "cnf_…", "expires_at": "…",
  "summary": "Send 'March product update' to segment 'Q1 ICP' (1,204 eligible, 37 suppressed) at 2026-12-04 09:00 America/Chicago from news@contoso.com.",
  "effects": [ … ] }
```

**Error codes:** `unauthenticated`, `insufficient_scope`, `forbidden_role`, `plan_upgrade_required`, `feature_disabled`, `market_not_allowed`, `not_found`, `validation_failed`, `conflict`, `quota_exceeded`, `rate_limited`, `confirmation_required`, `confirmation_invalid`, `idempotency_conflict`, `upstream_unavailable`, `operation_failed`.

---

## 2. Catalog overview

| # | Tool | Class | Scope | Orbit operation | Ready |
|---|---|---|---|---|---|
| | **A. Context and reference** | | | | |
| 1 | `orbit_get_context` | 1 | read | `getRequestContext`, `GET /api/markets`, plan policy | R |
| 2 | `orbit_get_reference_data` | 1 | read | Several option endpoints (see tool) | R |
| | **B. Markets, products and personas** | | | | |
| 3 | `orbit_get_market_profile` | 1 | read | `GET /api/company-profile`, `loadStrategicContext`, `GET /api/market-segments`, `GET /api/positioning-map` | R |
| 4 | `orbit_list_products` | 1 | read | `GET /api/products`, `/:id/features`, `/:id/roadmap` | R |
| 5 | `orbit_list_personas` | 1 | read | `GET /api/personas` | R |
| 6 | `orbit_get_persona` | 1 | read | `GET /api/personas/:id`, linked segment | R |
| 7 | `orbit_save_persona` | 2 / 3 | draft / write | `POST /api/personas`, `PUT /api/personas/:id` | R |
| | **C. Competitive intelligence** | | | | |
| 8 | `orbit_list_competitors` | 1 | read | `GET /api/competitors` | R |
| 9 | `orbit_get_competitor` | 1 | read | `GET /api/competitors/:id`, pricing, documents | R |
| 10 | `orbit_get_competitor_battlecard` | 1 | read | `GET /api/competitors/:id/battlecard`, product battlecards | R |
| 11 | `orbit_update_battlecard` | 3 | write | `PATCH /api/battlecards/:id` | R |
| 12 | `orbit_list_competitor_changes` | 1 | read | `GET /api/activity`, score history | R |
| 13 | `orbit_get_competitive_landscape` | 1 | read | `GET /api/positioning-map`, scores, recommendations | R |
| | **D. Market intelligence** | | | | |
| 14 | `orbit_search_intelligence` | 1 | read | `retrieveSources` + `rankSources` (Ask Orbit retrieval, no AI) | R |
| 15 | `orbit_list_briefings` | 1 | read | `GET /api/intelligence-briefings` | R |
| 16 | `orbit_get_briefing` | 1 | read | `GET /api/intelligence-briefings/latest`, `/:id` | R |
| | **E. Content library** | | | | |
| 17 | `orbit_search_assets` | 1 | read | `GET /api/content-assets` | R / S (G-15) |
| 18 | `orbit_get_asset` | 1 | read | `GET /api/content-assets/:id`, `/posts`, `/emails` | R |
| 19 | `orbit_save_asset` | 2 / 3 | draft / write | `POST /api/content-assets`, `PATCH /api/content-assets/:id` | R |
| | **F. Social campaigns** | | | | |
| 20 | `orbit_list_social_campaigns` | 1 | read | `GET /api/campaigns` | R |
| 21 | `orbit_get_social_campaign` | 1 | read | `GET /api/campaigns/:id` + relations | R |
| 22 | `orbit_create_social_campaign` | 2 | draft | `POST /api/campaigns` (+ `/rotation`, `/duplicate`) | R + S (G-2) |
| 23 | `orbit_update_social_campaign` | 3 | write | `PATCH /api/campaigns/:id`, asset, account and child routes | R |
| 24 | `orbit_change_social_campaign_status` | 4 / 6 | schedule / delete | `PATCH status`, `DELETE /api/campaigns/:id` | R |
| 25 | `orbit_generate_campaign_content` | 2 | draft | generate-posts, generate-briefs, generate-digest, brief draft | R |
| 26 | `orbit_list_social_posts` | 1 | read | `GET /api/campaigns/:id/generated-posts` | R |
| 27 | `orbit_update_social_posts` | 3 | write | `PUT …/generated-posts/:postId`, `/bulk-link`, image routes | R |
| 28 | `orbit_schedule_social_posts` | 4 | schedule | New shared scheduler + post updates | S (G-1) |
| | **G. Sales outreach** | | | | |
| 29 | `orbit_list_outreach_campaigns` | 1 | read | `GET /api/sales-outreach/campaigns` | R |
| 30 | `orbit_get_outreach_campaign` | 1 | read | campaign, messaging briefs, performance, summary | R |
| 31 | `orbit_create_outreach_campaign` | 2 | draft | `POST /api/sales-outreach/campaigns` | R + S (G-3) |
| 32 | `orbit_update_outreach_campaign` | 3 / 4 / 6 | write / schedule / delete | `PATCH …/campaigns/:id`, `PUT …/messaging-briefs`, `PATCH …/meetings` | R |
| 33 | `orbit_generate_outreach_message` | 2 | draft | `POST /api/sales-outreach/prospects/:id/compose` | R |
| | **H. Newsletters** | | | | |
| 34 | `orbit_list_newsletters` | 1 | read | `GET /api/email/saved` (+ `/filters`) | R |
| 35 | `orbit_get_newsletter` | 1 | read | `GET /api/email/saved/:id`, variants, A/B results, sends | R |
| 36 | `orbit_generate_newsletter` | 2 | draft | `POST /api/email/generate` → `POST /api/email/saved` | R |
| 37 | `orbit_update_newsletter` | 3 | write | `PATCH /api/email/saved/:id`, sections, variants, A/B config, mark-sent | R |
| 38 | `orbit_send_newsletter` | 5 | send | `POST /api/generated-emails/:id/send` (+ segment composition) | R + S (G-4) |
| | **I. Planning and performance** | | | | |
| 39 | `orbit_get_campaign_plan` | 1 | read | `GET /api/campaigns/:id/content-plan`, briefs, next actions, children | R |
| 40 | `orbit_get_marketing_calendar` | 1 | read | `GET /api/marketing-calendar` | R |
| 41 | `orbit_get_campaign_performance` | 1 | read | marketing links, analytics, attribution, outreach performance | R |
| 42 | `orbit_create_tracked_link` | 2 | draft | `POST /api/marketing-links` | R |
| | **J. Operations** | | | | |
| 43 | `orbit_get_operation_status` | 1 | read | generate-posts-status, rotation progress, job runs | R |

R = ready through an existing route · S = depends on a gap fix from *1. Architecture Assessment*, §12.

---

## 3. A. Context and reference

### 3.1 `orbit_get_context`
**Description:** "Return who you are connected as in Orbit (user, role, tenant), the active and allowed markets, the granted permissions, and which Orbit features this tenant's plan includes. Call this first to understand what you can do."

| Input | Type | Req | Notes |
|---|---|---|---|
| — | — | — | No inputs |

**Returns:** `{ user: { id, name, role }, tenant: { name, domain, plan }, market: { id, name, is_default }, allowed_markets: [{ id, name, status }], scopes: [..], operation_classes_allowed: [1,2,…], features: { campaigns: true, emailNewsletters: true, directEmailDelivery: false, … }, limits: { rate_per_minute, ai_quota_remaining: {...} } }`
**Permissions:** `orbit:read`; any role. **Side effects:** none. **Errors:** `unauthenticated`.
**Example response (abridged):** `{ "user": { "name": "Avery Lee", "role": "Analyst" }, "market": { "id": "m_…", "name": "North America" }, "operation_classes_allowed": [1,2,3,4] }`

### 3.2 `orbit_get_reference_data`
**Description:** "Return Orbit's reference lists needed to fill in other tools: campaign types, email formats, tones, writing perspectives, fonts, social accounts, content categories, solution areas, cadence types, and newsletter send options (recipient lists, segments, HubSpot lists, sender identities, subscription types)."

| Input | Type | Req | Notes |
|---|---|---|---|
| `kinds` | enum[] | yes | `campaign_types`, `email_formats`, `email_tones`, `writing_perspectives`, `email_fonts`, `email_section_options`, `social_accounts`, `content_categories`, `solution_areas`, `cadence_types`, `send_options` |

**Returns:** One object per requested kind, each `{ items: [...] }`. `social_accounts` items include `{ id, platform, name, status, is_active }`. `send_options` includes `{ recipient_lists, segments, hubspot_lists, sender_identities, subscription_types, mailing_address_configured, direct_delivery_enabled }` with counts only, never addresses.
**Orbit operation:** `CAMPAIGN_TYPES`; `GET /api/email/font-options`, `/section-options`; `GET /api/social-accounts`; `GET /api/content-categories`; `GET /api/solution-areas`; `GET /api/email-recipient-lists`; `GET /api/marketing-segments`; `GET /api/marketing/hubspot-lists`; `GET /api/email-sender-identities`; `GET /api/email-subscription-types`.
**Permissions:** `orbit:read`. **Side effects:** none.

---

## 4. B. Markets, products and personas

### 4.1 `orbit_get_market_profile`
**Description:** "Get the stored positioning for a market: company profile, positioning and differentiation, value propositions, target industries and segments (with needs maps), GTM plan and messaging framework as stored by Orbit. Returns Orbit records with provenance. It does not create new messaging. Use the MPF agent for brand messaging decisions."

| Input | Type | Req | Notes |
|---|---|---|---|
| `market_id` | string | no | Default market if omitted |
| `sections` | enum[] | no | `company`, `positioning`, `value_propositions`, `segments`, `messaging_framework`, `gtm_plan`, `products_summary`, `readiness`. Default: all except `gtm_plan`. |
| `max_chars_per_section` | int | no | 500–20,000, default 6,000 (long markdown is truncated with `truncated: true`) |

**Returns:** `{ market: {...}, company: {..., provenance}, positioning: { summary, differentiators[], map_positions[], provenance }, value_propositions: [...], segments: [{ id, name, priority, tam, sam, needs_map: { pains, triggers, barriers, buying_criteria }, sources: [...] }], messaging_framework: { content_markdown, generated_at, provenance: { kind: "orbit_analysis" } }, readiness: { field: "ready"|"thin"|"missing" } }`
**Permissions:** `orbit:read`; the plan features `messagingFramework`, `gtmPlan` and `marketSegments` gate their sections, which are omitted with a `feature_disabled` note.
**Errors:** `market_not_allowed`, `not_found` (no company profile yet).

### 4.2 `orbit_list_products`
**Description:** "List your products and services, or a competitor's products, with optional features and roadmap."

| Input | Type | Req | Notes |
|---|---|---|---|
| `owner` | enum | no | `ours` (default), `competitor`, `all` |
| `competitor_id` | string | no | With `owner=competitor` |
| `product_ids` | string[] | no | Fetch specific products (max 20) |
| `include` | enum[] | no | `features`, `roadmap`, `positioning_summary` |
| `query`, `page`, `page_size` | — | no | Standard |

**Returns:** Paginated `{ id, name, type, url, description, is_ours, competitor_id, positioning_summary, features?: [...], roadmap?: [...] }`.
**Orbit operation:** `GET /api/products`, `GET /api/products/:id/features`, `GET /api/products/:id/roadmap`. **Permissions:** `orbit:read`.

### 4.3 `orbit_list_personas`
**Description:** "List buyer personas and ICPs for a market."

| Input | Type | Req | Notes |
|---|---|---|---|
| `icp_only` | bool | no | Default false |
| `query`, `page`, `page_size` | — | no | Searches name, role, industry |
| `sort` | enum | no | `name`, `updated_at` |

**Returns:** Paginated `{ id, name, role, industry, company_size, is_icp, updated_at }`.

### 4.4 `orbit_get_persona`
**Description:** "Get one persona's details: role, pain points, goals (motivations), objections, preferred channels, notes, and buying triggers, barriers and criteria from a linked market segment if one exists."

| Input | Type | Req |
|---|---|---|
| `persona_id` | string | yes |

**Returns:** `{ id, name, role, industry, company_size, is_icp, pain_points[], goals[], objections[], preferred_channels[], notes, linked_segment?: { id, name, needs_map }, unsupported: ["responsibilities", "relevant_products"] }`. The `unsupported` list states plainly which requested fields Orbit does not model (Assessment G-7).

### 4.5 `orbit_save_persona`
**Description:** "Create a persona (draft) or update an existing persona's fields."

| Input | Type | Req | Notes |
|---|---|---|---|
| `persona_id` | string | no | Omit to create (class 2), give to update (class 3) |
| `name` | string | create | 1–200 |
| `role`, `industry`, `company_size`, `notes` | string | no | — |
| `pain_points`, `goals`, `objections`, `preferred_channels` | string[] | no | ≤ 20 items, ≤ 500 chars each |
| `is_icp` | bool | no | — |
| `idempotency_key` | string | create | — |

**Side effects:** Inserts or updates `personas`. **Orbit operation:** `POST /api/personas`, `PUT /api/personas/:id` (`personaBuilder`). **Errors:** `validation_failed`, `not_found`, `forbidden_role`.

---

## 5. C. Competitive intelligence

### 5.1 `orbit_list_competitors`
**Description:** "List tracked competitors in a market with headline scores and freshness."
Inputs: `query`, `sort` (`name`, `score`, `last_updated`), `page`, `page_size`. Returns `{ id, name, website, industry, overall_score, last_crawled_at, has_battlecard, battlecard_status }`. Orbit operation: `GET /api/competitors`.

### 5.2 `orbit_get_competitor`
**Description:** "Get a competitor's profile: positioning, value proposition, target audience, products and capabilities, strengths and weaknesses, scores, pricing, and supporting documents."

| Input | Type | Req | Notes |
|---|---|---|---|
| `competitor_id` | string | yes | — |
| `include` | enum[] | no | `products`, `pricing`, `scores`, `documents`, `social` (default `products`, `scores`) |

**Returns:** `{ id, name, website, profile: { headquarters, employees, revenue, funding }, positioning: { summary, value_proposition, target_audience, key_messages[], provenance: orbit_analysis }, strengths[], weaknesses[], products[], pricing?: { snapshots[] }, scores?: {...}, documents?: [{ id, title, type, uploaded_at }] }`.
**Orbit operation:** `GET /api/competitors/:id`, `GET /api/competitors/:id/pricing`, `GET /api/competitors/:competitorId/documents`.

### 5.3 `orbit_get_competitor_battlecard`
**Description:** "Get the battlecard for a competitor (or for a competing product): our advantages, their strengths and weaknesses, feature comparison, objections with recommended responses, talk tracks, quick stats, status and data freshness."

| Input | Type | Req | Notes |
|---|---|---|---|
| `competitor_id` | string | one of | — |
| `product_battlecard_id` | string | one of | Product-level battlecard |
| `include_previous_version` | bool | no | Returns the one stored prior snapshot |

**Returns:** `{ id, status: "draft"|"published", generated_at, data_as_of, our_advantages[], strengths[], weaknesses[], comparison: [{ category, us, them, notes }], objections: [{ objection, response }], talk_tracks: [{ scenario, script }], quick_stats: {...}, custom_notes, provenance: { kind: "orbit_analysis" }, recommendations_provenance: { kind: "orbit_recommendation" } }`.
**Errors:** `not_found` (no battlecard generated yet; the message suggests generating one in Orbit).

### 5.4 `orbit_update_battlecard`
**Description:** "Edit a battlecard's notes, objections, talk tracks or advantages. Does not regenerate it with AI and does not change publish status."

| Input | Type | Req |
|---|---|---|
| `battlecard_id` | string | yes |
| `custom_notes` | string ≤ 10,000 | no |
| `objections` | `{objection, response}[]` ≤ 30 | no |
| `talk_tracks` | `{scenario, script}[]` ≤ 30 | no |
| `our_advantages`, `strengths`, `weaknesses` | string[] ≤ 30 | no |

**Side effects:** Updates `battlecards`. Orbit keeps the previous snapshot for rollback. **Orbit operation:** `PATCH /api/battlecards/:id`. Publishing (`status`) is left to the Orbit UI in v1.

### 5.5 `orbit_list_competitor_changes`
**Description:** "List detected competitor changes over time (website changes, new pages, blog posts, social updates, product updates) with impact, sentiment and dates."
Inputs: `competitor_id?`, `types?` (enum[]), `impact?` (`high`, `medium`, `low`), `since?`, `until?`, `page`, `page_size`, `sort` (`date`). Returns `{ id, competitor: {id,name}, type, description, summary, impact, tone, sentiment, date, provenance: { kind: "retrieved_evidence", source_url? } }`. Orbit operation: `GET /api/activity` (market-scoped) plus `score_history`.

### 5.6 `orbit_get_competitive_landscape`
**Description:** "Get the competitive landscape for a market: positioning map placements, competitor scores and comparisons, open competitive gaps, and Orbit's recommendations."
Inputs: `include?` (`positioning_map`, `scores`, `gaps`, `recommendations`). Returns sections with `provenance` (`orbit_analysis` for scores and maps, `orbit_recommendation` for recommendations). Orbit operation: `GET /api/positioning-map`, `GET /api/dashboard/scores`, `GET /api/recommendations`, `GET /api/action-items`.

---

## 6. D. Market intelligence

### 6.1 `orbit_search_intelligence`
**Description:** "Search Orbit's stored intelligence (competitor profiles, detected changes, intelligence briefings, GTM plans, messaging frameworks, marketing plans, roadmap) and return ranked evidence records with titles, dates, links and staleness. Searches a bounded set of recent records, not the live web. A missing result does not prove that something did not happen."

| Input | Type | Req | Notes |
|---|---|---|---|
| `query` | string | yes | 3–500 chars |
| `kinds` | enum[] | no | `competitor`, `change`, `briefing`, `gtm_plan`, `messaging_framework`, `marketing`, `roadmap` |
| `since` | date | no | Filters on record date |
| `limit` | int | no | 1–24, default 10 |
| `max_excerpt_chars` | int | no | 200–4,000, default 1,200 |

**Returns:** `{ results: [{ source_id: "change:…", kind, title, excerpt, url, date, stale, provenance }], limitation: "This searches a bounded selection …" }`.
**Orbit operation:** `retrieveSources()` + `rankSources()` (`server/services/ask-orbit/`). Retrieval only: **no AI call and no Ask Orbit quota**. Feature gates are applied exactly as Ask Orbit applies them. Requires the `askOrbit` feature (Enterprise or Unlimited); otherwise `plan_upgrade_required`.
**Example request:** `{ "query": "pricing changes Contoso last quarter", "kinds": ["change","briefing"], "since": "2026-09-01" }`

### 6.2 `orbit_list_briefings`
Inputs: `status?` (`draft`, `published`), `since?`, `page`, `page_size`. Returns `{ id, period_start, period_end, status, signal_count, competitor_count, created_at }`. Orbit operation: `GET /api/intelligence-briefings`.

### 6.3 `orbit_get_briefing`
**Description:** "Get an intelligence briefing (latest by default): narrative, signals with sources, themes, emerging trends and recommended action items."
Inputs: `briefing_id?`, `sections?` (`narrative`, `signals`, `themes`, `action_items`), `competitor_id?` (filters signals). Returns structured sections. Signals carry `provenance: retrieved_evidence` with source URLs and dates where Orbit captured them. The narrative carries `orbit_analysis` and action items carry `orbit_recommendation`. Orbit operation: `GET /api/intelligence-briefings/latest`, `/:id`.

---

## 7. E. Content library

### 7.1 `orbit_search_assets`
**Description:** "Search the content library (blogs, case studies, webinars, whitepapers and more) by text, category, type, solution area, topic, product and date."

| Input | Type | Req | Notes |
|---|---|---|---|
| `query` | string | no | Title, description, content |
| `category_id`, `asset_type`, `status`, `solution_area_ids`, `topics`, `topic_match` | — | no | Server-side filters today |
| `product_id`, `date_from`, `date_to` | — | no | Need gap fix G-15 (additive query parameters) |
| `has_landing_page`, `has_image` | bool | no | Useful for daily rotation eligibility |
| `sort` | enum | no | `created_at`, `asset_date` |
| `page`, `page_size` | — | no | — |

**Returns:** Paginated `{ id, title, asset_type, category, status, url, lead_image_url, asset_date, summary (≤ 400 chars), product_ids, post_count }`.

### 7.2 `orbit_get_asset`
Inputs: `asset_id`, `include?` (`content` (≤ 20,000 chars), `posts`, `emails`, `campaigns`). Returns metadata plus `landing_page_url`, `lead_image_url`, `file_url`, website post status and related items. `content` carries `provenance` (`user_authored` or `retrieved_evidence` if extracted from a URL).

### 7.3 `orbit_save_asset`
**Description:** "Create a content record (for example a blog draft or an external article to promote) or update an existing record's metadata and content. Does not publish anything."

| Input | Type | Req | Notes |
|---|---|---|---|
| `asset_id` | string | no | Omit to create (class 2) |
| `title` | string | create | 1–300 |
| `asset_type` | enum | no | `landing_page`, `workshop`, `case_study`, `app`, `model`, `blog_post`, `whitepaper`, `video`, `other` (`CONTENT_ASSET_TYPES`; `logo` and `font` are excluded) |
| `url`, `lead_image_url` | URL | no | `https` only |
| `description`, `content` | string | no | content ≤ 200,000 |
| `category_id`, `product_ids`, `asset_date`, `is_external`, `status` | — | no | `status` limited to `draft` and `active` |
| `idempotency_key` | string | create | — |

**Side effects:** Writes `content_assets`. URL extraction and AI summaries are not triggered automatically (no hidden cost). **Orbit operation:** `POST /api/content-assets`, `PATCH /api/content-assets/:id`.

---

## 8. F. Social campaigns

### 8.1 `orbit_list_social_campaigns`
Inputs: `status?` (`draft`, `active`, `completed`, `archived`), `campaign_type?`, `parent_campaign_id?`, `query`, `sort` (`updated_at`, `start_date`, `name`), `page`, `page_size`. Returns `{ id, name, campaign_type, status, start_date, end_date, number_of_days, parent_campaign_id, child_count, post_counts: { draft, approved, scheduled, published } }`. Orbit operation: `GET /api/campaigns` (paginated). Note: like the UI, listing auto-completes active campaigns whose end date has passed.

### 8.2 `orbit_get_social_campaign`
**Description:** "Get a social campaign's full configuration: details, objective and goal, audience personas, products, assets, social accounts, hashtags, weekend settings, daily rotation, parent and child campaigns, linked events and founding signals."
Inputs: `campaign_id`, `include?` (`assets`, `accounts`, `products`, `personas`, `children`, `events`, `rotation`, `founding_signals`, `next_actions`). Orbit operation: `GET /api/campaigns/:id`, `GET /api/campaigns/:id/rotation`, `GET /api/marketing/campaigns/:id/next-actions`.

### 8.3 `orbit_create_social_campaign`
**Description:** "Create a social campaign in Draft, following Orbit's four steps: details, assets, accounts, schedule. Required: name, start date and number of days (1–365). Defaults: type Theme, no weekend posting. Optionally sets up a daily rotation. Does not generate or publish posts."

| Input | Type | Req | Validation |
|---|---|---|---|
| `details.name` | string | **yes** | 1–200, trimmed |
| `details.start_date` | date | **yes** | `YYYY-MM-DD` |
| `details.number_of_days` | int | **yes** | 1–365 |
| `details.campaign_type` | enum | no | `theme` (default), `event`, `offering`, `product_release` |
| `details.objective`, `details.goal`, `details.description` | string | no | ≤ 2,000 |
| `details.audience_persona_ids` | string[] | no | Must exist in the market |
| `details.product_ids` | string[] | no | Must exist in the market |
| `details.focus_on_campaign_content_only` | bool | no | Maps to `briefOnlyMode` |
| `assets.asset_ids` | string[] | no | Must exist in the tenant and market |
| `accounts.social_account_ids` | string[] | no | Must exist in the market |
| `schedule.include_saturday`, `schedule.include_sunday` | bool | no | Default false |
| `schedule.daily_rotation` | object | no | `{ posting_time "HH:MM", time_zone (IANA), start_date (future), asset_ids (each active with a landing page URL and an image), social_account_ids (≥ 1 active) }` |
| `duplicate_from_campaign_id` | string | no | Instead of `details`: copies an existing campaign through Orbit's duplicate route |
| `idempotency_key` | string | **yes** | — |

**Returns:** `{ campaign: {...}, rotation?: { days, slots }, warnings: [...], orbit_url }`.
**Validation source:** A shared schema extracted from `client/src/pages/app/marketing/campaigns.tsx` (gap G-2), plus the existing server checks. Rotation uses the existing `rotationInputSchema`.
**Side effects:** Inserts `campaigns` (status `draft`), `campaign_assets`, `campaign_social_accounts`, and optionally `campaign_rotation_slots`. Founding signals are frozen from the latest briefing. No AI cost.
**Errors:** `validation_failed` (field-level), `not_found` (asset, account, persona outside the market), `plan_upgrade_required` (`campaigns`), `idempotency_conflict`.
**Orbit operation:** `POST /api/campaigns` → (optional) `POST /api/campaigns/:id/rotation`.

**Example request**
```json
{ "details": { "name": "Copilot Readiness — Q1", "start_date": "2027-01-11", "number_of_days": 30,
    "campaign_type": "offering", "objective": "Promote the Copilot Readiness assessment",
    "goal": "40 assessment requests", "audience_persona_ids": ["p_cio"], "product_ids": ["prd_readiness"] },
  "assets": { "asset_ids": ["a_blog_42", "a_case_7"] },
  "accounts": { "social_account_ids": ["sa_linkedin_company"] },
  "schedule": { "include_saturday": false, "include_sunday": false },
  "idempotency_key": "copilot-q1-2027-create" }
```
**Example response (abridged)**
```json
{ "campaign": { "id": "c_9f…", "name": "Copilot Readiness — Q1", "status": "draft", "campaign_type": "offering",
    "start_date": "2027-01-11", "number_of_days": 30 }, "warnings": [],
  "orbit_url": "https://orbit.synozur.com/app/marketing/campaigns/c_9f…" }
```

### 8.4 `orbit_update_social_campaign`
**Description:** "Update a social campaign's details or its related items: assets, products, audience personas, social accounts, hashtags, parent campaign, thematic brief and URL. Does not change status (use `orbit_change_social_campaign_status`)."

| Input | Type | Notes |
|---|---|---|
| `campaign_id` | string | required |
| `details` | object | Same fields as create (all optional), same validation |
| `hashtags` | `{ set?: string[] }` | `alwaysHashtags`, ≤ 30, `#` optional |
| `assets` | `{ add?: string[], remove?: string[], reorder?: string[] }` | Campaign asset routes |
| `social_accounts` | `{ add?: string[], remove?: string[] }` | **Auto-publish cannot be enabled here.** It stays a human decision in Orbit. |
| `parent_campaign_id` | string \| null | Same tenant, not itself. Archiving the parent never archives its children. |
| `thematic_brief`, `thematic_url` | string | — |

**Side effects:** Updates `campaigns` and join tables. **Orbit operation:** `PATCH /api/campaigns/:id`, `POST/DELETE /api/campaigns/:id/assets`, `/social-accounts`, `/children`.

### 8.5 `orbit_change_social_campaign_status`
**Description:** "Change a social campaign's lifecycle: activate, complete, archive, restore or delete (soft delete). Requires confirmation. Archiving or deleting a parent does not affect its child campaigns."

| Input | Type | Req | Notes |
|---|---|---|---|
| `campaign_id` | string | yes | — |
| `action` | enum | yes | `activate` (class 4), `complete` (class 4: Orbit marks in-flight briefs published), `archive` (class 6), `restore` (class 3, archived → draft), `delete` (class 6, soft) |
| `confirmation_id` | string | phase 2 | — |

**Phase-1 summary includes:** current status, scheduled post counts per platform, any accounts with auto-publish, and child campaigns that will **not** change.
**Orbit operation:** `PATCH /api/campaigns/:id { status }`, `DELETE /api/campaigns/:id`.

### 8.6 `orbit_generate_campaign_content`
**Description:** "Generate draft content for a social campaign with Orbit's AI: social posts, content briefs, a LinkedIn digest, or a blog post draft from a brief. Results are drafts for human review. Post generation runs in the background."

| Input | Type | Req | Notes |
|---|---|---|---|
| `campaign_id` | string | yes | — |
| `kind` | enum | yes | `social_posts` (async), `content_briefs`, `digest`, `blog_post` |
| `brief_id` | string | for `blog_post` | Optional for `social_posts` (focus on one brief) |
| `blog_asset_id` | string | no | `social_posts` in blog promotion mode |
| `persona_ids`, `account_ids`, `brand_image_ids` | string[] | no | `social_posts` options |
| `thematic_brief`, `thematic_url` | string | no | — |
| `writing_perspective` | enum | no | `first_person_individual`, `first_person_company`, `third_person`, `brand_default` |
| `idempotency_key` | string | yes | — |

**Returns:** An operation handle for `social_posts`. Otherwise the created briefs, digest or blog asset.
**Side effects:** AI usage. Consumes `aiPostGen` and related quotas through the route. Creates draft `generated_posts`, `content_briefs` or `content_assets`.
**Errors:** `conflict` (a daily rotation exists, so use the rotation; or a generation is already running), `quota_exceeded`.
**Orbit operation:** `POST /api/campaigns/:id/generate-posts`, `/generate-briefs`, `/generate-digest`, `POST /api/content-briefs/:id/draft`.

### 8.7 `orbit_list_social_posts`
Inputs: `campaign_id`, `status?`, `platform?`, `social_account_id?`, `scheduled_from?`, `scheduled_to?`, `unscheduled_only?`, `page`, `page_size`, `sort` (`scheduled_at`, `created_at`). Returns `{ id, platform, account, status, content, hashtags, image_url, link_url, scheduled_at, source_asset_id, delivery_mode }`.

### 8.8 `orbit_update_social_posts`
**Description:** "Edit draft social posts: text, hashtags, image (choose a brand image or generate one), tracked link, account, or delete drafts. Cannot approve posts. Approval happens in Orbit."

| Input | Type | Notes |
|---|---|---|
| `campaign_id` | string | required |
| `updates` | array ≤ 50 | `{ post_id, content?, hashtags?, image: { brand_asset_id? \| generate?: true \| clear?: true }, link: { marketing_link_id? \| url? }, social_account_id?, status?: "draft"\|"rejected" }` |
| `delete_post_ids` | string[] ≤ 50 | Class 6 when present, so confirmation is required |
| `idempotency_key` | string | Required when `generate` image is requested (AI cost) |

**Validation:** Platform length limits (`social-copy-length.ts`). Posts must belong to the campaign. Approved or published posts cannot be edited (`conflict`).
**Orbit operation:** `PUT /api/campaigns/:campaignId/generated-posts/:postId`, `PATCH …/bulk-link`, `PUT …/bulk-assign-account`, `POST /api/generated-posts/:id/generate-image`, `DELETE …/generated-posts/:postId`.

### 8.9 `orbit_schedule_social_posts`
**Description:** "Plan dates and times for a campaign's posts using Orbit's scheduling rules: 1–5 posts a day, minutes between posts, posting every 1–5 days, selected platforms, the campaign's weekend settings and date range. Always returns a preview first. Scheduling sets dates only. Posts still need approval in Orbit before anything is published."

| Input | Type | Req | Validation |
|---|---|---|---|
| `campaign_id` | string | yes | Campaign has a start date and duration |
| `platforms` | enum[] | yes | ≥ 1 of the platforms with posts in the campaign |
| `first_post_time` | `HH:MM` | yes | — |
| `time_zone` | IANA | yes | Replaces the browser timezone used today |
| `posts_per_day` | int | no | 1–5, default 1 |
| `minutes_between_posts` | int | no | Default 180 (the UI default). MCP bound 15–720. Used only when `posts_per_day > 1`. |
| `every_n_days` | int | no | 1–5, default 1 |
| `skip_already_scheduled` | bool | no | Default true |
| `archive_leftover` | bool | no | Default false. Leftovers are archived, not deleted. |
| `confirmation_id` | string | phase 2 | — |
| `idempotency_key` | string | yes | — |

**Phase 1 returns:** `{ status: "confirmation_required", slots: [{ post_id, platform, scheduled_at }], unscheduled_post_ids, leftover_post_ids, summary }`.
**Side effects (phase 2):** Sets `scheduled_date` on the listed posts. Optionally archives leftovers. No publishing.
**Orbit operation:** New `planSocialSchedule()` in `shared/social-schedule.ts`, extracted from `campaign-detail.tsx` (gap G-1), then the existing post update routes. The UI will use the same function.

---

## 9. G. Sales outreach

### 9.1 `orbit_list_outreach_campaigns`
Inputs: `status?` (`draft`, `active`, `paused`, `completed`, `archived`), `query`, `page`, `page_size`, `sort` (`updated_at`). Returns `{ id, name, goal_type, status, channels, prospect_count, event_date, updated_at }`. Market filter applied by the MCP layer when `market_id` is set (the route is tenant-wide).

### 9.2 `orbit_get_outreach_campaign`
**Description:** "Get an outreach campaign's configuration and progress: goal, message, call to action, target personas and roles, refinements (geographies, industries, company size, named accounts), event, channels, voice, follow-up sequence, messaging briefs, meeting brief, and results."
Inputs: `campaign_id`, `include?` (`cadence`, `messaging_briefs`, `meeting_brief`, `prospects_summary`, `performance`). Prospect data is summarised (counts by status). Individual contact details are not returned in v1.
Orbit operation: `GET /api/sales-outreach/campaigns/:id`, `GET …/messaging-briefs`, `GET …/performance`, `GET /api/sales-outreach/summary`.

### 9.3 `orbit_create_outreach_campaign`
**Description:** "Create a sales outreach campaign in Draft from Orbit's seven steps: goal, message, target ICP, refinements, call to action, event, voice and channels. Orbit infers the campaign type from the desired outcome, builds the default follow-up sequence (event invitations are timed back from the event date), uses your personal voice profile, and uses the active market."

| Input | Type | Req | Notes |
|---|---|---|---|
| `name` | string | **yes** | 1–200 |
| `goal.desired_outcome` | string | **yes** | 5–1,000. Drives goal-type inference. |
| `message.core_message` | string | **yes** | 5–4,000 (offering or core message) |
| `call_to_action` | string | **yes** | 2–500 |
| `target.persona_ids` | string[] | **one of** | Validated in the tenant and market |
| `target.roles` | string[] | **one of** | ≥ 1 persona **or** role required |
| `refinements.geographies`, `industries`, `company_sizes`, `named_accounts` | string[] | no | ≤ 50 each |
| `product_id` | string | no | Validated |
| `event.conference_id`, `event.event_date` | string, date | no | Event date required for event invitations |
| `channels` | enum[] | no | `email`, `linkedin` (Orbit default when omitted) |
| `voice_profile_id` | string | no | Defaults to the creator's personal profile |
| `idempotency_key` | string | **yes** | — |

**Returns:** `{ campaign: {..., status: "draft", goal_type }, cadence: { archetype, anchor, steps: [{ step, channel, day_offset, purpose }] }, orbit_url }`.
**Validation source:** A shared schema matching the UI wizard (gap G-3) and tenant checks on persona, product and conference IDs.
**Orbit operation:** `POST /api/sales-outreach/campaigns` → `createCampaignFromInterview()`.

### 9.4 `orbit_update_outreach_campaign`
**Description:** "Update an outreach campaign: goal, targeting (personas, roles, geographies, industries, segments, named accounts), channels, product, event, messaging briefs, meeting brief, or status (activate, pause, complete, archive, delete)."

| Input | Notes |
|---|---|
| `campaign_id` | required |
| `fields` | `name`, `sales_goal`, `goal_type`, `product_id`, `conference_id`, `target_persona_ids`, `channels`, `targeting: { geographies, industries, segments, named_accounts, target_roles }` (class 3) |
| `messaging_briefs` | Replaces the briefs array (schema `segmentBriefsSchema`) (class 3) |
| `meeting_brief` | `{ brief, presence }` for event campaigns (class 3) |
| `status_action` | `activate` or `pause` (class 4), `complete` (class 4), `archive` or `delete` (class 6). Confirmation required. |

**Known limitation:** Changing `goal_type` does not rebuild the follow-up sequence (gap G-8). The tool returns a warning when this happens.
**Permissions:** Route rule: the campaign creator or an admin. **Orbit operation:** `PATCH /api/sales-outreach/campaigns/:id`, `PUT …/messaging-briefs`, `PATCH /api/sales-outreach/campaigns/:id/meetings`, `DELETE /api/sales-outreach/campaigns/:id`.

### 9.5 `orbit_generate_outreach_message`
**Description:** "Draft the next outreach message for a prospect in a campaign, in the seller's voice and using the campaign's messaging briefs. The draft waits for human approval in Orbit and is never sent from here."
Inputs: `prospect_id`, `step_number?`, `instructions?` (≤ 1,000), `idempotency_key`. Returns `{ touch: { id, channel, subject, body, status: "draft_pending_approval", compliance_flags }, orbit_url }`.
**Side effects:** AI usage. Consumes `generateOutreachDraft`. Writes `outreach_touches`. **Orbit operation:** `POST /api/sales-outreach/prospects/:id/compose`.

---

## 10. H. Email newsletters

### 10.1 `orbit_list_newsletters`
Inputs: `status?` (`draft`, `approved`, `sent`), `label?`, `platform?`, `campaign_id?`, `query`, `page`, `page_size`, `sort` (`updated_at`, `scheduled_at`). Orbit operation: `GET /api/email/saved` (+ `/filters`).

### 10.2 `orbit_get_newsletter`
Inputs: `newsletter_id`, `include?` (`html` (≤ 100,000), `text`, `sections`, `variants`, `ab_results`, `sends`, `hubspot_stats`). Returns subject, preview text, status, platform, tone, perspective, source assets, sections, A/B configuration, send history (counts only, no recipient addresses).

### 10.3 `orbit_generate_newsletter`
**Description:** "Generate a newsletter draft from one or more content assets in Orbit's brand style, for Outlook, branded HTML, HubSpot 1:1 or Dynamics 365. Saves it as a Draft for review. Does not send."

| Input | Type | Req | Notes |
|---|---|---|---|
| `source_asset_ids` | string[] | **yes** | 1–10, validated in the market |
| `format` | enum | no | `outlook` (default), `branded_html`, `hubspot_1to1`, `dynamics_365` |
| `tone` | enum | no | `professional` (default), `friendly`, `urgent` |
| `call_to_action` | string | no | ≤ 300 |
| `recipient_context` | string | no | ≤ 1,000 |
| `persona_ids` | string[] | no | Target personas |
| `instructions` | string | no | ≤ 2,000, additional writing instructions |
| `writing_perspective` | enum | no | `first_person_individual` (first person), `first_person_company` (organizational), `third_person`, `brand_default` |
| `font_family` | string | no | One of `email_fonts` (platform fallbacks applied by Orbit) |
| `track_links` | bool | no | Default true: tracked redirects with UTM parameters |
| `campaign_id`, `label` | string | no | — |
| `idempotency_key` | string | **yes** | — |

**Returns:** `{ newsletter: { id, subject, preview_text, status: "draft", subject_line_suggestions, coaching_tips }, orbit_url }`.
**Side effects:** AI usage (`aiEmailGen` quota). Creates `generated_emails` (draft) and tracked links when `track_links` is true.
**Orbit operation:** `POST /api/email/generate` → `POST /api/email/saved` (two route calls, one idempotent tool call).

### 10.4 `orbit_update_newsletter`
**Description:** "Edit a newsletter draft: subject, body, label, source assets, optional sections (case study, events, blog, sender, About), font, A/B test, or regenerate it. Can also record that it was sent outside Orbit (for example from HubSpot). Cannot approve or send."

| Input | Notes |
|---|---|
| `newsletter_id` | required |
| `subject`, `preview_text`, `html_body`, `text_body`, `label`, `font_family` | Edits (class 3) |
| `source_asset_ids` | Replace sources (≥ 1) |
| `regenerate` | `{ instructions?, tone?, format? }`. AI regeneration with the saved perspective (class 2, needs an idempotency key) |
| `sections` | `{ case_study_asset_id?, event_ids?, blog_asset_ids?, sender?, about? }` |
| `ab_test` | `{ enabled, variant_b_subject, variant_b_body?, split_percent (5–49, Orbit's clamp), winner_metric ("open_rate"\|"click_rate"), evaluation_delay_hours (≥ 1; MCP caps at 168) }` |
| `record_external_send` | `{ sent_at?, hubspot_email_id?, hubspot_email_url? (https, hubspot.com only) }`. Cancels queued Orbit sends for this email (class 3, confirmation required). |

**Validation:** Edits are allowed only while `status=draft`. Editing an approved email returns `conflict` so it can be re-reviewed in Orbit.
**Orbit operation:** `PATCH /api/email/saved/:id`, `PUT /api/email/saved/:id/sections`, `PUT/DELETE /api/generated-emails/:id/variants/B`, `PATCH /api/generated-emails/:id/ab-config`, `POST /api/generated-emails/:id/mark-sent`.

### 10.5 `orbit_send_newsletter`
**Description:** "Send an **approved** newsletter, now or at a scheduled time, to exactly one audience: a test address, a recipient list, a segment, selected contacts, or a HubSpot contact list. Orbit applies subscription and opt-in checks, suppressions, contact protections and (optionally) active-prospect exclusion, and these cannot be turned off. Always previews first and needs confirmation."

| Input | Type | Req | Notes |
|---|---|---|---|
| `newsletter_id` | string | yes | Must be `approved` (or `sent`, for a re-send) unless it is a test |
| `audience` | object | yes | Exactly one: `{ test_addresses: string[1–10] }` \| `{ recipient_list_id }` \| `{ segment_id }` \| `{ contact_ids: string[1–500] }` \| `{ hubspot_list_id }` |
| `scheduled_at` | datetime | no | Future. Not allowed for tests. |
| `from_sender_identity_id` | string | no | Workspace default if omitted |
| `subscription_type_ids` | string[] | no | Opt-in categories checked per recipient |
| `exclude_active_prospects` | bool | no | Default follows the tenant's HubSpot setting |
| `track_opens`, `track_clicks` | bool | no | — |
| `confirmation_id` | string | phase 2 | — |
| `idempotency_key` | string | yes | — |

**Phase 1 (no changes made):** Checks approval status, the audience in tenant and market, sender identity, mailing address (CAN-SPAM) and direct-delivery feature. Returns `{ eligible_count, suppressed: { by_reason }, sender, schedule, summary, confirmation_id }`, using Orbit's deliverability and selected-contacts preview routes.
**Phase 2:** For `contact_ids`, creates a static segment exactly as the UI does. For `hubspot_list_id`, uses the HubSpot-linked segment. Then calls the send route.
**Returns:** `{ send: { id, status: "queued"|"sent", scheduled_at, total_recipients, sent_count, suppressed_count } }`.
**Extra safeguards:** Class 5. Needs the `orbit:send` scope, the Domain Admin or Global Admin role, the server flag `ORBIT_MCP_SEND_ENABLED=true` (off by default) and the `directEmailDelivery` feature. Rate limit: 5 sends per hour per tenant. Test sends to the caller's own address are class 4.
**Errors:** `conflict` (not approved), `validation_failed` (zero or more than one audience), `feature_disabled`, `confirmation_invalid`.
**Orbit operation:** `GET /api/email-recipient-lists/:listId/deliverability`, `POST /api/marketing-contacts/selected-email-preview`, `POST /api/marketing-segments` (+ members), `POST /api/generated-emails/:id/send` → `dispatchEmailSend()`.

**Example (two phases)**
```jsonc
// Phase 1
{ "newsletter_id": "em_31…", "audience": { "segment_id": "seg_q1_icp" },
  "scheduled_at": "2026-12-08T15:00:00Z", "idempotency_key": "dec-news-send-1" }
// → { "status": "confirmation_required", "confirmation_id": "cnf_7Q…",
//     "summary": "Send 'December briefing' to segment 'Q1 ICP': 1,204 eligible, 37 suppressed (31 unsubscribed, 6 active prospects), Tue 8 Dec 09:00 America/Chicago, from news@contoso.com.",
//     "expires_at": "2026-12-03T18:40:00Z" }
// Phase 2: same arguments + "confirmation_id": "cnf_7Q…"
// → { "send": { "id": "snd_…", "status": "queued", "scheduled_at": "2026-12-08T15:00:00Z", "total_recipients": 1204 } }
```

---

## 11. I. Planning and performance

### 11.1 `orbit_get_campaign_plan`
**Description:** "Get the plan for a social campaign: content plan and briefs with status, scheduled posts by day and platform, related newsletters, parent and child campaigns, linked events, and recommended next actions."
Inputs: `campaign_id`, `include?` (`briefs`, `schedule`, `emails`, `relationships`, `next_actions`), `from?`, `to?`. Orbit operation: `GET /api/campaigns/:id/content-plan`, `GET /api/content-briefs?campaignId=`, `GET /api/generated-posts/calendar`, `GET /api/marketing/campaigns/:id/next-actions`.

### 11.2 `orbit_get_marketing_calendar`
**Description:** "Get the Master Calendar for a date range: scheduled social posts, scheduled emails and planned content, with filters."
Inputs: `from` (required), `to` (required; MCP limits the window to 92 days), `campaign_id?`, `solution_area_id?`, `conference_id?`, `include_unscheduled?`, and `types?` (`social`, `email`, `content`; applied by the MCP layer to the date-bounded result). Orbit operation: `GET /api/marketing-calendar` (`from`, `to`, `campaignId`, `solutionAreaId`, `conferenceId`, `includeUnscheduled`, `unscheduledOnly`) and `/filters`.

### 11.3 `orbit_get_campaign_performance`
**Description:** "Get the performance data Orbit has for a campaign: tracked links and click counts (bots excluded), clicks over time, attribution, newsletter send results, and outreach results. Only metrics Orbit already records are returned."
Inputs: `campaign_id?` or `outreach_campaign_id?`, `from?`, `to?`, `include?` (`links`, `clicks_timeseries`, `attribution`, `email_sends`, `outreach`). Orbit operation: `GET /api/marketing-links?campaignId=`, `GET /api/marketing-links/analytics`, `GET /api/marketing/attribution`, `GET /api/email-sends`, `GET /api/sales-outreach/campaigns/:id/performance`.

### 11.4 `orbit_create_tracked_link`
Inputs: `destination_url` (https), `campaign_id?`, `label?`, `utm_source?`, `utm_medium?`, `utm_campaign?` (default from `GET /api/campaigns/:id/utm-defaults`), `utm_content?`, `utm_term?`, `idempotency_key`. Returns `{ id, short_url, destination_url, utm }`. Orbit operation: `POST /api/marketing-links`.

---

## 12. J. Operations

### 12.1 `orbit_get_operation_status`
**Description:** "Check progress of a background operation started by another Orbit tool."
Inputs: `operation_id`. Returns `{ id, kind, status: "running"|"succeeded"|"failed"|"cancelled", progress: { percent?, phase? }, result?: {...}, error?: {...} }`. Orbit operation: `GET /api/campaigns/:id/generate-posts-status`, `GET /api/campaigns/:id/rotation` (progress), `scheduled_job_runs`. Operation IDs are opaque, signed handles bound to the user and tenant.

---

## 13. MCP resources (read-only reference)

Resources mirror reference data for clients that support them. **Every resource is also reachable through a tool**, because Microsoft 365 Copilot may use tools only.

| URI | Content |
|---|---|
| `orbit://context` | Same as `orbit_get_context` |
| `orbit://reference/{kind}` | Same as `orbit_get_reference_data` for one kind |
| `orbit://markets/{market_id}/profile` | Market profile summary |
| `orbit://social-campaigns/{id}` | Campaign configuration snapshot |
| `orbit://newsletters/{id}` | Newsletter metadata and text body |
| `orbit://policies/operations` | Operation classes, confirmation and approval rules (helps agents plan) |

## 14. MCP prompts (reusable workflows)

Prompts are optional helpers for MCP clients that support them. Microsoft 365 Copilot users get the same workflows through the **Orbit Operations skill** instructions.

| Prompt | Arguments | Workflow |
|---|---|---|
| `orbit_competitive_deal_brief` | `competitor`, `deal_context?` | Battlecard → recent changes → evidence search → brief with separated evidence, analysis and recommendations |
| `orbit_plan_social_campaign` | `asset_ids`, `goal`, `start_date`, `days` | Market profile → create campaign → generate briefs and posts → schedule preview |
| `orbit_newsletter_from_assets` | `asset_ids`, `format`, `audience_hint?` | Generate → review checklist → test send → "approve in Orbit" hand-off |
| `orbit_outreach_campaign_setup` | `outcome`, `offering`, `cta`, `personas` | Persona check → create campaign → messaging briefs |
| `orbit_weekly_intelligence_digest` | `since?` | Latest briefing → competitor changes → summary with sources |

## 15. Deliberately excluded from v1

| Operation | Reason | Path forward |
|---|---|---|
| Approve social posts, newsletters or outreach touches | Approval starts automatic publishing or sending; it stays a human decision in Orbit | Revisit with an Orbit approval-link flow |
| Enable auto-publish on a social account link | Same reason | Same |
| Prospect import, discovery, enrichment, contact PII | High PII exposure and external data-provider cost | v2, with field-level redaction |
| Competitor news scan (`POST /api/data-sources/news/refresh`) | Synchronous ~50 s, external API and AI cost, not stored | v2 as an async operation |
| Regenerating battlecards, briefings or analyses | Expensive; they rebuild Orbit analysis | v2 behind quotas |
| Publishing to the Synozur website, social platforms or SocialPilot export | External publication | v2 |
| Writing messaging frameworks or positioning | The MPF agent is the authority | Not planned |

## 16. Summary

The catalog gives agents 43 clear, domain-oriented tools. A read-only connection sees 27. Every tool maps to an existing Orbit route or service, and only three depend on new shared logic: the scheduler, the campaign validation rules, and newsletter audience composition. Consequential actions run in two phases and keep Orbit's own approval gates. Tools that create records or send email take idempotency keys, so a retry never creates a second campaign or sends twice.
