---
name: Outreach batch drafting
description: Rules for drafting many contacts at once and reviewing drafts one after another.
---
Rule: a batch run is a saved record. Contacts are drafted one at a time in the background, one run per campaign. A run with no recent heartbeat is picked up again the next time its status is checked. Batch drafting never confirms a contact's context review for the seller: contacts with past emails, notes, a messaging group or meeting checks are set aside as "review first". A contact with a pending draft is never drafted again. A Needs-input answer is saved to the campaign's drafting notes, then only those contacts are retried.
**Why:** The user (Dec 2026) wanted to draft for a selected set of contacts and come back later to review the drafts together. Skipping the per-contact context review would undo the outreach safety rules.
**How to apply:** Any new bulk outreach action reuses the same draft engine, usage limits and context checks as single drafts. Review stays one draft at a time with Next and Previous, and approving one moves to the next.

Rule: when a draft is approved, every other unapproved draft for the same person, campaign, channel and step is closed (status `skipped`). Older leftovers would otherwise remain approvable and could send the same step twice.
**Why:** In Dec 2026 a stale first draft to a prospect stayed "waiting for review" after a newer one had been sent, and the user found it confusing.
