---
name: Contact row edit placement
description: Explicit user requirement for direct access to editing outreach contacts.
---
Keep Edit directly on each outreach contact row, not inside the ellipsis menu.

**Why:** The user explicitly corrected the hidden placement: “edit SHOULD be directly on contact row not in the ...”

**How to apply:** Preserve a visible, permission-gated Edit action when changing contact row layouts or consolidating secondary actions.

## Contacts-first workspace

The main Contacts view should prioritize finding and managing people, not put readiness statistics, rollout checklists, and overlapping diagnostic filters above the contact list.

**Why:** The user called this combination confusing and rejected the need to interpret readiness dashboards before reaching contacts.

**How to apply:** Keep administrative diagnostics separate from everyday contact management. Explain email restrictions in plain language at the contact or send decision where they matter. Simplifying presentation must not remove consent or delivery-risk protections.

Historical import labels and review history must not compete with the contact's current email status in the default list. Keep specialized review filters optional, and show detailed reasons/history only when requested.

**Why:** The user explicitly approved simplifying Contacts after a full-page rollout/evidence dashboard obscured the people they wanted to manage. Keeping the old source label prominent after a permission correction also made resolved issues appear unresolved.

**How to apply:** Prioritize current actionable status and ordinary contact actions; retain historical facts without presenting them as current send restrictions. Administrative HubSpot diagnostics belong with relevant integration settings, not on the Contacts landing view.

## People are not email addresses

A contact may remain useful as a person even without a working email or LinkedIn URL. Removing a bounced address should not require deleting the relationship, and ordinary notes and audience memberships belong in contact management.

**Why:** On 2026-11-28 the user described keeping an old friend after a bounce and explicitly rejected being unable to save a blank email or delete the contact.

**How to apply:** Preserve a stable person identity and relationship context independently from delivery eligibility. Keep clearing email, removing audience membership and deleting the contact as distinct actions with clear consequences; none authorizes erasing an old address's unsubscribe or bounce restrictions.

## Intentional corrections must survive concurrent sync

Automatic contact identity writers and deliberate corrections must serialize their database work. Remember retired addresses independently of the current email, and retain a non-active person when historical references require it.

**Why:** Checking a retired-address flag before a sync writes is insufficient: clearing the address between the check and an email-keyed upsert can create a duplicate person with the bad address. Deletion must not authorize CRM resurrection or erase address restrictions.

**How to apply:** Keep remote requests outside identity locks; re-read protections inside the same short transaction as identity writes. Do not copy lifecycle flags from incoming source metadata.

Automatic identity resolution can merge people while already holding the identity lock. Pass the current transaction into that merge instead of opening a second independently locked transaction.

**Why:** A nested connection waits for its caller's transaction-scoped advisory lock, while its caller waits for the merge; neither can finish.

**How to apply:** Identity edits, automatic conflict recovery and merging must share the same lifecycle checks and database transaction. Every new contact-referencing relationship needs an explicit conflict-safe merge policy.

Manual edits from outreach are intentional corrections too; never apply fill-only enrichment rules to those edits. Historical aliases can include the current address after an explicit A → B → A correction.

**Why:** Treating every person-field patch as enrichment silently discards user corrections; treating every historical alias as retired can erase an address the user deliberately restored during a later merge.

**How to apply:** Distinguish automatic from manual identity changes at the call boundary. Preserve the chosen current address during merges, and keep its independent address-level restrictions unchanged.
