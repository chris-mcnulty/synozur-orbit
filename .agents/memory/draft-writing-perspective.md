---
name: Draft writing perspective precedence
description: How per-draft, generation-local, account and brand writing perspectives combine, and when a draft's choice may be saved.
---
Order: explicit generation choice > saved draft choice > saved social-account choice > brand default > legacy guidance. A request for "brand default" means "inherit", so it inherits the draft's saved choice first.

A draft's choice is saved only when the editor explicitly asks to remember it; generating or saving content never stores it, and storing it never changes copy.

**Why:** the user wanted per-draft memory that never changes the workspace default or rewrites existing content, while one-off generation choices still reset when the draft or workspace changes.

**How to apply:** any new regeneration path for a draft must pass that draft's saved choice; alter-only schema migrations need the always-apply marker or first-boot backfill skips them.
