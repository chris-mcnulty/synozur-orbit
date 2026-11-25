---
name: Audience segment product contract
description: Dynamic rule-based segments must support static conversion and manual membership removal.
---

Segments must support dynamic rule-based membership and conversion to a static membership snapshot. Users must be able to remove selected contacts from a static segment without deleting those contacts. Static membership must not be repopulated by rule refreshes.

**Why:** The user explicitly requested building a dynamic segment, making it static, and deleting selected contacts from that static segment.

**How to apply:** Treat conversion as freezing the segment's membership, not granting delivery permission. Keep contact deletion separate from membership removal, and preserve independent unsubscribe, consent, and delivery protections.

Audience building and management belong in one Audiences area under Contacts. The email send dialog must reuse contact selection for both multi-address tests and normal campaigns; different recipient email domains do not imply different Orbit workspaces.

**Why:** The user found separate segment, recipient-list, and send-selection screens confusing and explicitly approved consolidation after clarifying that earlier discussion was only a proposal.

**How to apply:** Keep existing audiences accessible without automatic live-data migration. Distinguish test copies from approved campaign sends and never use the test pathway to bypass campaign delivery checks.
