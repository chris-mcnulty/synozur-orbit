---
name: Newsletter audience history compatibility
description: Preserve the meaning of historical send targets when audience models coexist.
---

Do not reinterpret or copy historical newsletter audience identifiers into a newer audience model just to reconcile a foreign-key mismatch. Preserve their original namespace and use an additive compatibility path for new targets.

**Why:** Two historical migrations introduced the same send-reference column with different foreign-key targets; `IF NOT EXISTS` concealed the discrepancy. The absence of legacy references in one workspace does not prove that rewriting other tenants' history is safe.

**How to apply:** Validate actual constraints, tenant ownership, identifier collisions, and historical deletion behavior before changing send references. Retiring the old audience namespace requires a separately reviewed migration; application startup must not repair production data or constraints.
