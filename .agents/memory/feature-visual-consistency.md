---
name: Feature visual consistency
description: Existing Orbit features must use the application's shared visual language.
---

Keep Ask Orbit and other in-app features visually consistent with the rest of Orbit rather than introducing a separate feature-specific design system.

**Why:** The user flagged Ask Orbit's different appearance and explicitly approved aligning its styling with the rest of the application without changing functionality.

**How to apply:** Use existing shared components and light/dark theme tokens. Preserve feature-specific workflows and evidence presentation; a new capability does not justify an unrelated palette, typography, or control system.

Niche workflows (used by a few tenants) must not add standing cards or duplicate controls to shared pages. Integrate them into the existing flow as a quiet entry point, and only promote them once a record actually uses that mode.

**Why:** The user objected (Nov 2026) that the daily rotation planner dominated every campaign page and that design work "drops duplicate components onto the page instead of harmonizing" with existing ones.

**How to apply:** Before adding UI to a shared page, check for an existing control that does the same job and extend it; brief design delegates with this constraint.

Event graphic selection must reuse the established campaign image picker rather than introduce a separate event-specific asset browser.

**Why:** The user explicitly chose reuse after the replacement event picker became unusable with their large asset library. A larger preview is not a reason to duplicate browsing controls.

**How to apply:** Share the browsing implementation across campaign and event entry points, retain full-size inspection, and preserve existing asset identities and selected images.
