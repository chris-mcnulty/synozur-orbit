# Orbit MCP Server — 1. Architecture Assessment

**Status:** For review, not yet approved. No implementation has started.
**Date:** 2026-12-03
**Scope:** Phase 1 inspection of the Orbit codebase (`server/`, `shared/`, `client/`, `migrations/`, `docs/`)

---

## 1. Purpose and method

This assessment shows what Orbit can safely expose to Microsoft 365 Copilot and other MCP clients today. It also shows what needs a small new service method and what Orbit does not support yet. Every claim below was checked against server code, not inferred from a screen. Where a rule exists only in the browser, the assessment says so. Those rules are the most important findings, because an MCP client never runs Orbit's browser code.

The inspection covered the database schema (`shared/schema.ts`, about 150 tables), the 81 route modules in `server/routes/` (about 1,000 endpoints), the service layer in `server/services/`, the authentication and context helpers, the existing OAuth 2.0 authorization server and Partner API, the background job queue, the audit and rate-limit infrastructure, and the integrations with Microsoft 365, HubSpot and the social platforms.

---

## 2. Executive summary

Orbit is well placed for an MCP server. It already has three of the hardest building blocks:

- **An OAuth 2.0 authorization server** (`server/routes/oauth-provider.ts`, `server/services/oauth-service.ts`). It supports Authorization Code with PKCE (S256), consent, refresh-token rotation and revocation, and it binds every token to a **user, tenant and market**. MCP authentication can extend this instead of introducing a second identity system.
- **Strict tenant and market scoping in the data model.** Almost every business table carries `tenant_domain` and `market_id`, and route handlers filter on both.
- **Mature safeguards on consequential actions.** Newsletter sends require `approved` status. They also apply suppression lists, opt-outs, contact protections, active-prospect exclusion, CAN-SPAM mailing-address checks and A/B cohort snapshots (`server/services/email-campaign-sender.ts`). Outreach approval runs compliance checks and circuit breakers, and AI actions draw on per-tenant quotas (`guardManualAction`).

There are also five structural findings that shape the design:

1. **Most business logic lives in Express route handlers, not in reusable services.** For example, `POST /api/campaigns` and `POST /api/email/generate` hold their validation, prompt assembly and persistence inline (`server/routes/marketing-saturn.ts`, 7,350 lines). Calling "the service" directly would mean re-implementing those handlers, which this project must avoid. The recommended design therefore dispatches MCP tool calls **through the existing routes**, in process, as the authenticated user (see *3. Architecture Design*, §2).
2. **Several rules that matter to agents exist only in the browser.** Examples are the social post scheduler (1–5 posts a day, spacing, every 1–5 days, weekend rules), the required fields for social campaigns (start date, 1–365 days), the required fields for outreach campaigns, and the "selected contacts" and "HubSpot list" newsletter audiences. The MCP server needs these rules on the server. They should move into `shared/` so the UI and MCP use one implementation.
3. **Role enforcement is uneven across routes.** The schema documents *Standard User* as read-only, but some write routes check only the plan feature (for example, `DELETE /api/personas/:id`). The MCP layer needs its own explicit role-to-operation policy, applied in addition to each route's own checks.
4. **Market access is tenant-wide.** Any user in a tenant can switch to any market in that tenant. There is no per-user market access list. "Market-level permissions" for MCP therefore means scoping each connection to the markets chosen at consent, then validating every call against that scope.
5. **Two security prerequisites were identified and shared privately with the product owner**, because this repository is public. **P-1** is a blocking authentication-hardening item that must ship before or with the MCP server. **P-2** is an urgent owner action that does not change this design.

**Readiness at a glance** (counted against the capabilities requested in Phases 3–8):

```
Ready now (route or service exists)            ███████████████████████████░░░░░░░░  ~65%
Needs a new or extracted service method        ████████░░░░░░░░░░░░░░░░░░░░░░░░░░░  ~20%
Not supported by Orbit today                   █████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  ~15%
```

---

## 3. Orbit at a glance

| Area | Implementation |
|---|---|
| Runtime | Node.js 22, TypeScript, Express 4 (single process serves API and SPA) |
| Data | PostgreSQL through Drizzle ORM; migrations in `migrations/`, applied at boot by `server/db-migrate.ts` |
| Validation | Zod (used inconsistently: some routes parse with Zod, many read `req.body` fields by hand) |
| AI | `server/services/ai-provider.ts` (`completeForFeature`), with Anthropic, Azure AI and OpenAI providers, usage logging and cost tracking |
| Background work | In-process priority queue (`server/services/job-queue.ts`) persisted to `scheduled_job_runs`; cron-style workers in `server/services/scheduled-jobs.ts`; publish and send workers |
| Sessions | `express-session` with a Redis store and PostgreSQL fallback; per-tab tenant and market headers (`X-Active-Tenant-Id`, `X-Active-Market-Id`) |
| Hosting | Replit Deployments (HTTPS terminated at the platform edge); one public port |
| Tests | Vitest with Supertest; database mocked by default; opt-in PostgreSQL integration tests (for example `RUN_CATALOG_DB_TESTS=1`) |

---

## 4. Identity, tenancy and authorization

### 4.1 Authentication

Interactive users sign in with Microsoft Entra ID (`server/auth/entra-routes.ts`, MSAL), Google, or email and password. Tenants can restrict the allowed providers (`server/auth/auth-policy.ts`). The session stores `userId` and, optionally, the active tenant and market.

Orbit is also an **OAuth 2.0 authorization server** for third-party clients (Task #96, "Galaxy partner API"):

- Endpoints: `/oauth/authorize` (consent page, CSRF-bound consent token), `/oauth/token` (`authorization_code` and `refresh_token` grants), `/oauth/revoke`, `/oauth/userinfo`, and `/.well-known/oauth-authorization-server`.
- PKCE S256 is mandatory. Codes are single-use (atomic claim). Refresh tokens rotate on every use and cannot be replayed.
- Tokens are opaque (32 random bytes) and stored only as SHA-256 hashes. Access tokens last 1 hour and refresh tokens 30 days.
- Each token is bound to `user_id`, `tenant_domain` and `market_id`, where the market is the user's active market at consent.
- Clients (`oauth_clients`) are registered only by Global Admins, with exact redirect URIs and an allowed-scope list. The feature is gated to Enterprise and Unlimited plans (`partnerApi`).
- Partner API calls are audited per request in `oauth_api_audit` and rate-limited per token (120 per minute, in memory).

**What MCP still needs from it.** Partner scopes are read-only and resource-specific (`read:battlecards`, and so on), so MCP needs its own scope family. The current spec also requires MCP servers to publish OAuth Protected Resource Metadata (RFC 9728), and tokens must be bound to the MCP resource (RFC 8707 audience). Clients should be able to register without a Global Admin through Client ID Metadata Documents or Dynamic Client Registration. The authorization response should also return the `iss` parameter (RFC 9207). All of these are additive changes to the existing server.

### 4.2 Tenant and market model

- A **tenant** is identified by email domain (`tenants.domain`). Most business tables carry `tenant_domain` (text), not `tenant_id`.
- A **market** (`markets`) belongs to a tenant. Every tenant has a default market (`is_default`). Business tables carry `market_id`. Legacy rows with a null `market_id` belong to the default market only (`validateResourceContext`, Ask Orbit `sourceScope`).
- `getRequestContext()` (`server/context.ts`) resolves the active tenant and market. It honours per-tab headers and **fails closed** when a header names a tenant the user cannot access, or a market outside the tenant. Cross-tenant access is limited to Global Admins and to Consultants with an active `consultant_access` grant.
- **There is no per-user market permission.** `validateMarketBelongsToTenant()` is the only market check. So a "market permission" in MCP means the set of markets this connection may use, chosen at consent and enforced on every call.
- Some domains do not filter by market. For example, `GET /api/sales-outreach/campaigns` filters by tenant only. The MCP layer applies a market filter where Orbit's own semantics allow it, and documents the cases where it cannot.

### 4.3 Roles and permission enforcement

| Role | Documented intent (`shared/schema.ts`) | Main helpers |
|---|---|---|
| Standard User | Read-only | none (not consistently enforced) |
| Analyst | Content authoring and intelligence building | `hasContentAccess()` |
| Domain Admin | Full tenant administration | `hasAdminAccess()`, `hasContentAccess()` |
| Consultant | Cross-tenant **read** (Synozur staff) | `denyReadOnly()` blocks writes |
| Global Admin | Super-admin | all |

Enforcement differs from route to route. Some routes check `hasContentAccess` or `denyReadOnly`. Others check only ownership (outreach campaigns: "creator or admin"). Others check only the plan feature. For predictable, least-privilege behaviour, the MCP layer applies **its own role-by-operation-class matrix** (*3. Architecture Design*, §5) **before** the route runs. The route then still applies its own checks. The stricter of the two always wins.

### 4.4 Plan gating and quotas

Features are gated from the database through `FEATURE_REGISTRY` and `checkFeatureAccessAsync()` (`server/services/plan-policy.ts`), and enforced in routes by `guardFeature()`. Cost-driving actions reserve a monthly per-tenant slot through `guardManualAction()` (for example `aiPostGen`, `aiEmailGen`, `generateOutreachDraft`). The reservation is committed only when the request succeeds. Because MCP calls run through the same routes, **MCP usage draws on the same quotas automatically**, with no parallel accounting.

Note: `guardFeature()` and `guardManualAction()` require `req.session.userId`. This is one reason the recommended integration supplies a request-scoped, non-persistent session for each MCP call instead of sending a bearer token to existing routes.

---

## 5. Existing MCP infrastructure

Orbit has **no inbound MCP server**. It already acts as an **MCP client** in two places, which confirms that Streamable HTTP and JSON-RPC are familiar patterns in the codebase:

- `server/services/website-mcp-client.ts` calls the Synozur website MCP server per tenant (`create_draft_post`, `update_draft_post`, `schedule_post`, `upload_image`, `get_post_performance`). Keys are encrypted with `encryptSecret`.
- `server/services/linkedin-mcp-client.ts` calls a LinkedIn MCP provider for prospect discovery.

The new server is separate from these clients and does not change them.

---

## 6. Data model mapping

| Domain | Primary tables | Key relationships |
|---|---|---|
| Markets and positioning | `markets`, `company_profiles`, `long_form_recommendations` (`messaging_framework`, `gtm_plan`), `competitor_positions`, `market_segments`, `opportunity_matrix_cells`, `market_studies`, `market_intelligence_sources` | One baseline company profile per market. Segments carry TAM/SAM, a needs map (pains, triggers, barriers, buying criteria) and cited sources. |
| Products | `products` (`is_baseline` for your offerings), `product_features`, `roadmap_items`, `product_battlecards` | Competitor products link to `competitors`. |
| Personas and ICP | `personas` (`is_icp`, `role`, `pain_points`, `goals`, `objections`, `preferred_channels`) | Soft link from `market_segments.persona_id`. |
| Competitive intelligence | `competitors`, `analysis`, `battlecards` (strengths, weaknesses, `our_advantages`, comparison, objections, talk tracks, quick stats, `previous_content`), `competitor_scores`, `score_history`, `activity` (change history), `competitor_pricing_snapshots`, `competitor_documents`, `recommendations` | Battlecards are draft or published, and keep one prior snapshot. |
| Market news and intelligence | `intelligence_briefings` (signals, themes, action items), `activity`, `market_intelligence_sources` | Competitor news mentions are **not stored**. They are fetched on demand. |
| Content library | `content_assets`, `content_asset_categories`, `marketing_product_tags`, `solution_areas`, `content_topic_tags`, `brand_assets`, `content_briefs`, `editorial_calendars`, `content_optimizations` | Assets carry URL (landing page), lead image, AI summary, status and website post linkage. |
| Social campaigns | `campaigns` (type, objective, goal, personas, products, dates, weekend flags, hashtags, `brief_only_mode`, `rotation_plan`, `parent_campaign_id`), `campaign_assets`, `campaign_brand_assets`, `campaign_social_accounts` (`auto_publish`), `campaign_rotation_slots`, `generated_posts`, `social_accounts`, `conferences.campaign_id` | Soft delete (`status='deleted'`). Parent and child links use `on delete set null`, so archiving or deleting a parent does not cascade. |
| Sales outreach | `outreach_campaigns`, `cadence_templates`, `cadence_steps`, `prospects`, `outreach_touches`, `outreach_campaign_resources`, `outreach_send_ledger`, `outreach_settings`, `marketing_contacts` | The cadence is generated at creation from the goal. Approval creates an Outlook draft or LinkedIn delivery. |
| Newsletters | `generated_emails` (platform, tone, CTA, recipient context, perspective, sections, A/B fields, status), `email_campaign_variants`, `email_sends`, `email_send_recipients`, `email_recipient_lists`, `marketing_segments`, `email_suppressions`, `email_subscription_types`, `email_sender_identities` | Send requires `status in (approved, sent)` for non-test sends. |
| Planning and performance | `marketing_plans`, `marketing_tasks`, `marketing_links`, `marketing_link_clicks`, `marketing_performance_reports`, `analytics_daily`, `orbit_scores` | Tracked links store click counts and per-click rows (bots flagged, IPs hashed). |
| Identity and governance | `users`, `tenants`, `consultant_access`, `oauth_*`, `oauth_api_audit`, `marketing_audit_log`, `rate_limit_buckets`, `manual_action_usage`, `ai_usage` | — |

---

## 7. Capability inventory

Legend: **R** = ready now through an existing route or service · **S** = needs a new or extracted service method (small) · **U** = unsupported today · *(client)* = the rule exists only in browser code.

### 7.1 Markets, positioning and personas (Phase 3)

| Capability | Status | Orbit source |
|---|---|---|
| List accessible markets | R | `GET /api/markets` |
| Market details, company profile | R | `GET /api/markets`, `GET /api/company-profile` |
| Positioning and differentiation | R | `long_form_recommendations` (`messaging_framework`), `GET /api/positioning-map`, `loadStrategicContext()` |
| Value propositions | R | Messaging framework content; `company_profiles.analysis_data` |
| Target industries and segments | R | `GET /api/market-segments`, `GET /api/market-segments/:id` (needs map, sizing, sources) |
| Products and services | R | `GET /api/products`, `GET /api/products/:id`, `/features`, `/roadmap` |
| Market-specific messaging and strategic context | R | `loadStrategicContext()` (`server/services/strategic-context.ts`); readiness at `GET /api/marketing/context-readiness` |
| List personas, persona details | R | `GET /api/personas`, `GET /api/personas/:id` |
| Buyer roles | R | `personas.role` |
| Responsibilities | **U** | Not modelled |
| Pain points, objections | R | `personas.pain_points`, `personas.objections` |
| Motivations | R (partial) | `personas.goals` |
| Buying triggers | R (partial) | Only through a linked segment's `needs_map.triggers` |
| Relevant products and value props per persona | **U** | No persona-to-product link exists. Returning this would require Orbit-side inference. |

**Boundary with the MPF agent.** Orbit stores messaging frameworks that it generated. The MCP server returns them **as stored records, labelled as Orbit analysis**. It never generates or rewrites positioning. The separate MPF agent stays the authority on brand messaging.

### 7.2 Competitive intelligence (Phase 3)

| Capability | Status | Orbit source |
|---|---|---|
| List competitors, profile, positioning | R | `GET /api/competitors`, `GET /api/competitors/:id` |
| Competitor products and capabilities | R | `GET /api/products` (non-baseline), `/features` |
| Strengths and weaknesses | R | `battlecards`, `analysis` |
| Competitive comparisons | R | `battlecards.comparison`, `GET /api/positioning-map`, `competitor_scores` |
| Battlecards, objection handling, talk tracks | R | `GET /api/competitors/:competitorId/battlecard`, `GET /api/battlecards/:id`; product battlecards |
| History and changes over time | R | `activity` (`GET /api/activity`), `score_history`, battlecard `previous_content` (one snapshot only) |
| Supporting sources and evidence | R | Ask Orbit retrieval (`retrieveSources`), `market_intelligence_sources`, competitor documents |
| Pricing | R | `GET /api/competitors/:id/pricing` |
| Edit battlecard notes, publish a battlecard | R | `battlecards` routes (planned for a later phase) |

### 7.3 Market news and intelligence (Phase 3)

| Capability | Status | Orbit source |
|---|---|---|
| Search intelligence | R | `retrieveSources()` + `rankSources()` (`server/services/ask-orbit/`): deterministic, tenant- and market-scoped retrieval with titles, dates, links and staleness. **No AI call and no quota.** |
| Intelligence briefings (signals, themes, action items) | R | `GET /api/intelligence-briefings`, `/latest`, `/:id` |
| Competitor news | R (on demand) | `POST /api/data-sources/news/refresh`: runs a synchronous GNews scan (about 50 s) plus AI sentiment. **Results are not stored.** |
| Industry news archive; filter news by date or topic | **U** | No news is persisted. Briefings are the only dated, stored news-derived record. |
| Emerging trends and opportunities | R (partial) | Briefing themes, `opportunity_matrix_cells`, `recommendations` |
| Intelligence linked to campaigns | R | `campaigns.founding_signals` (frozen at creation), `POST /api/campaigns/:id/refresh-founding-signals` |
| Source URLs, publication dates, provenance | R (partial) | Retrieval returns links and dates. Briefing signals include sources where the generator captured them. |

### 7.4 Social campaigns (Phase 4)

| Capability | Status | Orbit source |
|---|---|---|
| Create (details, assets, accounts) | R | `POST /api/campaigns`. Validates asset and account tenancy. Defaults: type `theme`, weekends off. |
| Required: name | R | Server enforced |
| Required: start date; number of days 1–365 | **S** *(client)* | Enforced only in `client/src/pages/app/marketing/campaigns.tsx`. Move to a shared Zod schema. |
| Daily rotation (time, timezone, future start, eligible assets with URL and image, active accounts) | R | `POST /api/campaigns/:id/rotation` (server-validated, `rotationInputSchema` in `shared/catalog.ts`) |
| Get, list (pagination, search) | R | `GET /api/campaigns`, `GET /api/campaigns/:id` |
| Update | R | `PATCH /api/campaigns/:id` (status accepts any string; MCP restricts it to valid transitions) |
| Duplicate | R | `POST /api/campaigns/:id/duplicate` |
| Archive, activate, complete | R | `PATCH status`. Completing a campaign auto-publishes its in-flight briefs. |
| Soft delete | R | `DELETE /api/campaigns/:id` sets `status='deleted'` |
| Manage assets, brand assets, social accounts | R | `/api/campaigns/:id/assets`, `/brand-assets`, `/social-accounts` |
| Products, personas, hashtags | R | `PATCH /api/campaigns/:id` (`productIds`, `audiencePersonaIds`, `alwaysHashtags`) |
| Source articles | R | Campaign assets plus founding signals |
| Parent and child relationships | R | `POST/DELETE /api/campaigns/:id/children`; `parentCampaignId` |
| Link to events | R | `conferences.campaign_id` (the event points at its parent campaign) through conference routes |
| Content briefs (generate, update) | R | `POST /api/campaigns/:id/generate-briefs`, `PATCH /api/content-briefs/:id` |
| Generate posts (async) | R | `POST /api/campaigns/:id/generate-posts` + `GET /generate-posts-status` |
| Edit posts, images, tracked links | R | `PUT /api/campaigns/:campaignId/generated-posts/:postId`, `/bulk-link`, `POST /api/generated-posts/:id/generate-image` |
| Schedule posts (1–5 a day, spacing, every 1–5 days, platforms, weekends) | **S** *(client)* | The slot algorithm lives in `client/src/pages/app/marketing/campaign-detail.tsx` and uses the browser's timezone. It must move to `shared/` and take an explicit timezone. |
| Digest | R | `POST /api/campaigns/:id/generate-digest` |
| Blog post from brief | R | `POST /api/content-briefs/:id/draft` |
| Planning information | R | `GET /api/campaigns/:id/content-plan`, `GET /api/marketing/campaigns/:id/next-actions` |

**Important side effects found:**
- Approving a post (`status='approved'`) on an account link with `auto_publish=true`, or on a standalone post, makes it **publish automatically** at its scheduled time (`server/services/marketing-publish-worker.ts`). Approval is therefore an external-publication action.
- `GET /api/campaigns` auto-completes active campaigns whose end date has passed. Reads through MCP trigger the same housekeeping, as they do in the UI.

### 7.5 Sales outreach (Phase 5)

| Capability | Status | Orbit source |
|---|---|---|
| Create from the seven-step interview | R | `POST /api/sales-outreach/campaigns` → `createCampaignFromInterview()`. Infers goal type, generates the default cadence, starts in Draft, inherits the market, and defaults the voice to the creator's personal profile. Event cadences back-date from the event date. |
| Required: outcome, message, CTA, at least one persona or role | **S** *(client)* | The server requires only `name`. The MCP layer enforces the rest through a shared schema. |
| Tenant validation of persona, product and event IDs on create | **S** | Not checked on create. MCP validates them before dispatch, and a server fix is recommended. |
| Update fields, targeting (geographies, industries, segments, named accounts, roles), channels, status | R | `PATCH /api/sales-outreach/campaigns/:id` (Zod, owner or admin) |
| Messaging briefs (get, replace) | R | `GET/PUT /api/sales-outreach/campaigns/:id/messaging-briefs` |
| Meeting brief | R | `PATCH /api/conference-meetings/...` (event workspace) |
| Generate outreach message (per prospect) | R | `POST /api/sales-outreach/prospects/:id/compose` (quota `generateOutreachDraft`) |
| Regenerate follow-up sequence after the goal changes | **U** | Changing `goalType` does not rebuild the cadence. No cadence edit endpoint exists. |
| Prospects: add, import, discover, remove | R | Several routes (PII-heavy; planned for a later phase) |
| Approve a touch (creates an Outlook draft or LinkedIn delivery) | R | `POST /api/sales-outreach/touches/:id/approve`. External action, **kept human-only.** |
| Activity and results | R | `GET /api/sales-outreach/campaigns/:id/performance`, `/summary`, touches |
| Tasks #272 and #273 | **?** | Not referenced anywhere in the repository. A description is needed. |

### 7.6 Email newsletters (Phase 6)

| Capability | Status | Orbit source |
|---|---|---|
| Generate from one or more assets | R | `POST /api/email/generate`, then `POST /api/email/saved` to persist. **The server does not require an asset.** MCP enforces at least one. |
| Outlook, Branded HTML (`hubspot-marketing`), HubSpot 1:1, Dynamics 365 formats | R | `platform` parameter. Dynamics 365 is a **writing format only**; Orbit has no Dynamics API integration. |
| Tones: professional, friendly, urgent | R | `tone` |
| CTA, recipient context, personas, instructions | R | Same endpoint |
| Writing perspective (first person, organizational, third person) | R | `writingPerspective` (shared schema) |
| Tracked redirects and UTM | R | `wrapLinks`, marketing links |
| Brand fonts and fallbacks | R | `GET /api/email/font-options`, `fontFamily` on save |
| Edit subject and body, replace source assets, regenerate | R | `PATCH /api/email/saved/:id`; regenerate with `emailId` |
| Case study, events, blog, sender and About sections | R | `PUT /api/email/saved/:id/sections`, section options |
| Labels | R | `label` |
| A/B tests (variant B subject and body, split, winner metric, delay) | R | `PUT /api/generated-emails/:id/variants/B`, `PATCH /ab-config`, `GET /ab-results` |
| Send: test, list, segment | R | `POST /api/generated-emails/:id/send` → `dispatchEmailSend()` |
| Send: selected contacts, HubSpot contact list | **S** *(client)* | The browser builds a static segment (or uses the HubSpot-linked segment) and then sends to it. MCP must compose the same calls. |
| Immediate or scheduled send, from address, subscription types, open tracking, active-prospect suppression | R | Send body fields; sender identities; subscription types |
| Opt-in validation, suppression, contact protections, CAN-SPAM | R | Enforced inside `dispatchEmailSend()`. Cannot be bypassed through the route. |
| Mark as sent externally, HubSpot reference | R | `POST /api/generated-emails/:id/mark-sent` (cancels queued Orbit sends; validates the HubSpot URL) |
| Approval (`draft` → `approved`) | R | `PATCH /api/email/saved/:id` with `status`. **No role check today.** MCP keeps approval human-only. |

### 7.7 Content and asset management (Phase 7)

| Capability | Status | Orbit source |
|---|---|---|
| List and search; filter by category, type, status, solution area, topics; sort by date | R | `GET /api/content-assets` (`q`, `categoryId`, `assetType`, `status`, `solutionAreaId`, `topics`, `sort=date`, paginated) |
| Filter by product or by date range | **S** | Not query parameters today. Add `productId`, `dateFrom` and `dateTo` to the route, which is a small additive change. Filtering after pagination at the MCP layer would break paging. |
| Metadata, source URL, images, landing page URL | R | `GET /api/content-assets/:id` (`url`, `lead_image_url`, `file_url`) |
| Create and update records | R | `POST /api/content-assets`, `PATCH /api/content-assets/:id` |
| Associate with campaigns | R | Campaign asset routes |
| Content briefs, blog drafts | R | Editorial calendar and brief routes |
| Status and approval | R | Asset `status`; brief status flow; calendar approve |
| Campaign-related content | R | `GET /api/content-assets/:id/posts`, `/emails`; campaign assets |

### 7.8 Planning and campaign intelligence (Phase 8)

| Capability | Status | Orbit source |
|---|---|---|
| Campaign plan, content plan, briefs | R | `GET /api/campaigns/:id/content-plan`, `GET /api/content-briefs` |
| Master Calendar (posts, emails, content) | R | `GET /api/marketing-calendar` (+ `/filters`) |
| Scheduled posts and emails | R | Calendar; `GET /api/generated-posts/calendar`; `email_sends` |
| Relationships and status | R | Campaign detail, children, conferences |
| Tracked links and click counts | R | `GET /api/marketing-links`, `/analytics`, `/:id/clicks` |
| Performance and attribution | R | `GET /api/marketing/attribution`, `/performance-reports`, outreach performance |
| Next actions | R | `GET /api/marketing/next-actions` |

---

## 8. Integrations

| Integration | What exists | Relevance to MCP |
|---|---|---|
| **Microsoft Entra ID** | Interactive sign-in (MSAL), tenant admin consent, `users.entra_id` | Copilot users can complete Orbit's OAuth consent with their Entra sign-in. Entra SSO for MCP tokens is a possible later phase (*3. Architecture Design*, §11). |
| **Microsoft Graph** | Delegated tokens per user: Planner sync (`planner-service.ts`), Outlook drafts for outreach (`outlook-draft-service.ts`), SharePoint Embedded storage | Reached indirectly when routes use them. The MCP server never handles Graph tokens. |
| **HubSpot** | Contacts, lists, list-backed segments, consent outbox, marketing email sync and stats, timeline | Newsletter audiences, external-send references, outreach imports |
| **Dynamics 365** | Email format only | No API integration. Documented as a limitation. |
| **Social platforms** | Publishers for LinkedIn, X, Facebook, Instagram, Bluesky; publish worker; SocialPilot CSV export | Reached through post approval and scheduling only. Never directly from MCP. |
| **Synozur website** | Outbound MCP client (blog drafts, schedule, performance) | Optional later tool (push an asset to the website as a draft) |
| **SendGrid** | Bulk send with event webhook | Reached only through `dispatchEmailSend()` |
| **GNews, SERP API, Apollo, Census** | News, SEO, prospect discovery, sizing | Mostly behind expensive or external actions; not exposed in v1 |

---

## 9. Background jobs and asynchronous operations

- **Job queue** (`server/services/job-queue.ts`): in process, prioritised and concurrency-limited, with each lifecycle persisted to `scheduled_job_runs`.
- **Async patterns already used by routes:** post generation (`POST …/generate-posts` + `GET …/generate-posts-status`), rotation generation (`…/rotation/generate` + progress), relationship reports (202 + polling, 409 when already generating), market studies (`/status`), briefings.
- **Workers:** social publish worker, email send worker (queued and scheduled sends, A/B holdback release), outreach cadence tick, HubSpot sync, crawlers and monitors.

MCP maps these to a uniform **operation handle** with one polling tool (*2. Tool Catalog*, `orbit_get_operation_status`). No new queue is introduced.

---

## 10. Audit logging and rate limiting

| Mechanism | Coverage | Gap for MCP |
|---|---|---|
| `oauth_api_audit` | Partner API: token, client, user, tenant, route, status, scope | Per HTTP request only. No tool name, target entity or outcome detail. |
| `marketing_audit_log` | Social publish, OAuth connect, email send, unsubscribe, bounce, rate limited | Domain events only. No agent identity. |
| `ai_usage` | Every AI call with tokens and cost | Not linked to the calling agent |
| `rate_limit_buckets` + `server/services/rate-limiter.ts` | Persistent, multi-instance, atomic upsert per tenant, scope and key | Reusable as is |
| Partner API limiter | 120 per minute per token, in memory | Single instance only |

The MCP server adds one **`mcp_audit_events`** table that records every tool call with agent identity and redacted inputs. It reuses the persistent rate limiter.

---

## 11. Where business logic lives

| Layer | Examples | Implication |
|---|---|---|
| **Reusable services** | `createCampaignFromInterview`, `dispatchEmailSend`, `retrieveSources`, `buildRotation`, `loadStrategicContext`, storage methods | Can be called directly, but their callers (routes) add the plan, role and ownership checks. |
| **Route handlers** | Campaign create and update, email generation prompts, post generation, outreach approval checks, send validation | **The real source of truth.** Reuse them through the route bridge instead of copying them. |
| **Browser only** | Post scheduler, social and outreach required fields, contacts and HubSpot audiences | Must be extracted into `shared/` before MCP can rely on them. |

---

## 12. Gap register

| ID | Gap | Proposed handling | Effort |
|---|---|---|---|
| G-1 | Post scheduling exists only in the browser | Extract to `shared/social-schedule.ts` with an explicit timezone. Use it from the UI and the MCP tool. | M |
| G-2 | Social campaign start date and days (1–365) validated only in the browser | Shared Zod schema used by the UI and MCP; optionally the route | S |
| G-3 | Outreach required fields validated only in the browser; foreign IDs not tenant-checked on create | Shared schema; MCP pre-validation; recommended route fix | S |
| G-4 | Contacts and HubSpot-list newsletter audiences composed in the browser | MCP composes the same route calls (segment create, add members, send) | S |
| G-5 | `PATCH /api/campaigns/:id` accepts any status string | MCP exposes explicit lifecycle actions only | S |
| G-6 | News not persisted; no news-by-date archive | Out of scope. Use briefings and on-demand scan. Document the limitation. | — |
| G-7 | Persona responsibilities, persona-to-product relevance not modelled | Document as unsupported; return segment triggers where linked | — |
| G-8 | No cadence regeneration after the outreach goal changes | Out of scope for v1. Candidate service `rebuildCadence()`. | M |
| G-9 | Uneven role enforcement in routes | MCP role matrix; flag specific routes for follow-up | S |
| G-10 | No per-user market permissions | Connection-level market scope chosen at consent | S |
| G-11 | Partner token rate limiter is in memory | MCP uses the persistent limiter | — |
| G-12 | No tool-level audit with agent identity | New `mcp_audit_events` table | S |
| G-13 | No idempotency keys on creates and sends | New `mcp_idempotency_keys` table at the MCP layer | S |
| G-14 | Approval endpoints (email `status`, post status) have no role check | MCP keeps approval human-only. Route hardening recommended. | S |
| G-15 | Content assets cannot be filtered by product or date range on the server | Add `productId`, `dateFrom` and `dateTo` query parameters to `GET /api/content-assets` | S |
| G-16 | Tasks #272 and #273 unknown | Need descriptions from the product owner | — |

---

## 13. Prerequisites and risks

- **P-1 — Authentication hardening (blocking).** Must ship before or with the MCP server. Details were shared privately with the product owner.
- **P-2 — Owner action (urgent, non-blocking for this design).** Details were shared privately with the product owner.
- **Coupling to internal request shapes.** The route bridge depends on internal REST request and response shapes, which are not versioned. Mitigation: each tool has a contract test against its route, and the bridge's route allowlist is checked at startup.
- **Copilot capability uncertainty.** Some Microsoft 365 Copilot behaviours (resources, prompts, elicitation, protocol revision) could not be verified from Microsoft's documentation in this environment. The design keeps every essential capability available as a **tool**, so it does not depend on them (*3. Architecture Design*, §11).
- **Prompt injection through stored content.** Competitor pages, news, assets and briefings are third-party or AI-generated text. Tool output labels them as untrusted data with provenance (*3. Architecture Design*, §9).

---

## 14. Conclusion

Orbit can expose most of the requested GTM capabilities quickly and safely. The fastest way is to reuse its existing OAuth server, its tenant and market context, and its route-level business rules, rather than building a parallel API. The work that remains is focused: move a few browser-only rules into shared code, add MCP-specific governance (scopes, role matrix, confirmations, idempotency, audit), and close the two security prerequisites first. *2. Tool Catalog* and *3. Architecture Design* describe the proposed surface and how it is built.
