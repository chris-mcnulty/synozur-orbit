---
name: Email content blocks contract
description: Rules for reusable email blocks (heading, gallery, featured items) and block templates.
---

Blocks are structure + asset IDs stored in `sections.blocks`; Orbit's fixed layouts render them (never the AI), after the legacy sections and before the sign-off/About block, inside the same sections markers.

**Why:** user asked for reusable gallery / heading / product-or-page highlight elements; output must survive HubSpot paste and Orbit sends, and assets must stay current.

**How to apply:**
- Send/export re-resolve every asset (tenant + market, non-archived); archived/deleted items are dropped, and an all-gone block config returns "" so the stale stored snapshot is never used.
- Templates store blocks only (no HTML), unique name per tenant+market; inserting clones with fresh block IDs.
- Legacy configs without blocks must issue exactly the same queries as before (block queries run in a separate await).
- Block pickers use their own email-feature endpoint so plans without the library pages still work; images use the shared Visual Assets picker.
- The editor preview of unsaved sections must use the same server renderer as send/export; unavailable-item markers are preview-only and must never reach sends or exports.
