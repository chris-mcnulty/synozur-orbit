---
name: HubSpot segment identifiers
description: Legacy versus CRM v3 source identities and safe migration of inbound audience mirrors.
---

Treat HubSpot legacy list IDs and CRM v3 list IDs as different namespaces. New segment selections must be marked as v3; resolve legacy IDs through HubSpot's ID mapping before comparing sources or migrating an existing mirror.

**Why:** The same number can identify different lists in the two APIs. Treating an old ID as a v3 ID could refresh an audience from the wrong source, while failing to map it can create duplicate mirrors.

**How to apply:** Keep existing legacy sources readable. Resolve provider mappings outside database locks, reuse the matching inbound mirror, and change its stored source identity only alongside successful membership finalization. Recovery of an uncertain import request uses stable tenant/market identity, but every actual request must capture the current context epoch to reject old queued actions.
