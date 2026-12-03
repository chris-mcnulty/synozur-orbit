# Orbit MCP Server — Design Package

**Status:** Architecture assessment and tool catalog **for review**. Implementation has not started and waits for approval.
**Date:** 2026-12-03

This folder describes how Orbit will offer its go-to-market intelligence and campaign capabilities to Microsoft 365 Copilot and other AI agents through the Model Context Protocol (MCP). The approach is deliberately thin. The MCP server reuses Orbit's existing routes, services, permissions and safeguards, so an agent can do only what the signed-in user could already do in Orbit, and nothing more.

## Documents

| # | Document | What it answers |
|---|---|---|
| 1 | [Architecture Assessment](01-architecture-assessment.md) | What Orbit can do today, where each rule lives, what an agent could use safely, and the gaps to close first |
| 2 | [Tool Catalog](02-tool-catalog.md) | The 43 proposed tools with inputs, outputs, permissions, validation, side effects, errors, examples and the Orbit API behind each one, plus resources and prompts |
| 3 | [Architecture Design](03-architecture-design.md) | How the server is built: integration approach, authentication with Copilot, authorization layers, confirmations, idempotency, audit, rate limits, deployment, tests and milestones |

## Key decisions proposed

- **Reuse, don't rebuild.** Tools call Orbit's existing routes through a private in-process bridge, so plan limits, quotas, validation, ownership and approval rules apply unchanged.
- **One sign-in, least privilege.** Orbit's own OAuth server issues MCP-only tokens. Each call must pass three independent checks: what the client was granted (scopes), what the user may do (Orbit role) and what the tenant has (plan).
- **Market isolation chosen at consent.** Users choose one market or all markets when they connect an agent, and every call re-checks tenant and market access.
- **People stay in control of consequential actions.** Scheduling, status changes, deletion and sending need a confirmed second call. Newsletter approval stays human-only in Orbit, and external sending sits behind a server flag that stays **off** until it is explicitly approved.
- **Evidence, analysis and recommendations stay separate**, and retrieved content is labelled as untrusted data.
- **The MPF agent stays the authority** on brand messaging and positioning. The MCP server returns Orbit records and executes. It does not write positioning.

## Decisions needed before implementation

1. Approve the route-bridge integration approach (ADR-1 in the design).
2. Approve the consequential-action policy (human-only approval, confirmed sends, send flag off by default).
3. Choose the Microsoft 365 Copilot authentication path for v1 (Orbit OAuth with static registration is proposed; Entra SSO later).
4. Confirm the default market scope at consent and whether Standard Users stay read-only through MCP.
5. Describe application tasks #272 and #273, so the outreach tools can account for them accurately.

## Safety commitments for implementation and testing

- No test sends email, publishes social posts, calls AI providers or changes production records. Providers are mocked.
- No production deployment, data migration or external sending is enabled without explicit approval.
- All schema changes are additive and feature-flagged (`ORBIT_MCP_ENABLED`, `ORBIT_MCP_WRITE_ENABLED`, `ORBIT_MCP_SEND_ENABLED`, all off by default).
