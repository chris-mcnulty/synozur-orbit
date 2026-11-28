---
name: Newsletter audience history compatibility
description: Preserve the meaning of historical send targets when audience models coexist.
---

Do not reinterpret or copy historical newsletter audience identifiers into a newer audience model just to reconcile a foreign-key mismatch. Preserve their original namespace and use an additive compatibility path for new targets.

**Why:** Two historical migrations introduced the same send-reference column with different foreign-key targets; `IF NOT EXISTS` concealed the discrepancy. The absence of legacy references in one workspace does not prove that rewriting other tenants' history is safe.

**How to apply:** Validate actual constraints, tenant ownership, identifier collisions, and historical deletion behavior before changing send references. Retiring the old audience namespace requires a separately reviewed migration; application startup must not repair production data or constraints.

Skipped addresses are part of a send's audit trail, not failed deliveries. Preserve the reason as it was at the time of exclusion, even if someone later clears the restriction.

**Why:** The user found that an address blocked by a catch-all hold vanished entirely from send statistics, making an audience appear smaller without explanation.

**How to apply:** Account for selected, attempted, and skipped recipients separately. Never reconstruct missing historical exclusions from today's audience membership or current holds; those do not prove what happened during an earlier send. Reporting repairs must not resend mail or relax eligibility checks.
