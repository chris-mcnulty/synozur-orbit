---
name: Audience segment product contract
description: Dynamic rule-based segments must support static conversion and manual membership removal.
---

Segments must support dynamic rule-based membership and conversion to a static membership snapshot. Users must be able to remove selected contacts from a static segment without deleting those contacts. Static membership must not be repopulated by rule refreshes.

**Why:** The user explicitly requested building a dynamic segment, making it static, and deleting selected contacts from that static segment.

**How to apply:** Treat conversion as freezing the segment's membership, not granting delivery permission. Keep contact deletion separate from membership removal, and preserve independent unsubscribe, consent, and delivery protections.
