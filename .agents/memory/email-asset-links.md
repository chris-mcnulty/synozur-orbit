---
name: Email asset link matching
description: How generated newsletters keep each selected content asset tied to its own button link.
---
Each selected asset must be linked to its own URL; the call-to-action URL belongs only to the primary button.
The post-generation repair only re-points a *repeated* link whose own section names exactly one unlinked asset; the first use of any URL is never changed.

**Why:** the writer reused the CTA URL on a white paper's button (Dec 2026), so the paper was never linked or tracked. Rewriting first-use links would override a user's deliberate CTA.

**How to apply:** keep the repair conservative (ambiguous → leave as written, warn via unlinked-asset list). Run it before link wrapping so each destination gets its own tracked link. Only new AI output, never manual saves.
