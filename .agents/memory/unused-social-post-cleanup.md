---
name: Unused social post cleanup
description: Scope and safety expectations for removing social batch leftovers after approvals.
---

Batch cleanup must include approved posts with no scheduled date, not just unapproved drafts. Cleanup is a review-and-confirm operation for the visible batch or individual posts, not a campaign-wide reset.

**Why:** The user wants batches to retain what is posted and still scheduled after approvals, and explicitly confirmed that approved unscheduled leftovers should qualify. The former “Clear drafts” label hid a broader destructive operation.

**How to apply:** For batch cleanup, preserve all scheduled and delivered history, plus publishing or previously attempted posts whose delivery may be uncertain. Never treat an expired claim or an undated post alone as proof that deletion is safe.

Explicit individual cancellation is different from unused-batch cleanup: unclaimed scheduled posts must remain cancellable, while active or expired publish claims must block permanent deletion.

**Why:** The user explicitly requires intentional cancellation of unclaimed scheduled posts. Reusing the stricter unused-only cleanup rule for single-post deletion would prevent that action.

**How to apply:** Keep these eligibility rules separate when sharing deletion logic; do not turn single-post cancellation into unused-only cleanup.
