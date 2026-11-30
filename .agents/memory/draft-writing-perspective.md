---
name: Draft writing perspective precedence
description: How per-draft, generation-local, account and brand writing perspectives combine, and when a draft's choice may be saved.
---
Order: explicit generation choice > saved draft choice > saved social-account choice > brand default > legacy guidance. A request for "brand default" means "inherit", so it inherits the draft's saved choice first.

A draft's choice is saved only when the editor explicitly asks to remember it; generating or saving content never stores it, and storing it never changes copy.

**Why:** the user wanted per-draft memory that never changes the workspace default or rewrites existing content, while one-off generation choices still reset when the draft or workspace changes.

**How to apply:** any new regeneration path for a draft must pass that draft's saved choice; alter-only schema migrations need the always-apply marker or first-boot backfill skips them.

Changing the narrator is not permission to replace the brand. First-person, company-first-person and third-person choices must retain the account's editorial approach, tone, phrases, examples, policies and source boundaries. Editorial guidance must be reviewable and editable separately from perspective, and changing settings must not rewrite existing posts.

**Why:** On 2026-11-28 the user explicitly said that “changing a social post to first person shouldn't give up the rest of the brand,” while approving future Cascadia generation improvements.

**How to apply:** Treat perspective as an independent narrator override over the complete configured voice, never as a generic personal-brand preset or a substitute for the account's other saved choices.

Correcting a generated batch's narrator must be a bulk, text-only operation, not instructions to open and rewrite each post individually.

**Why:** The user rejected per-post correction for a batch of roughly 100 drafts; batch generation must have a practical batch correction workflow.

**How to apply:** Preserve each post's images, schedule, links, hashtags and full account voice. Review corrections together and keep them as drafts; changing narrator does not authorize delivery or rewriting historical posts.
