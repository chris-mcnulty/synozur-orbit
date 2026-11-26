---
name: Recipient email trust
description: Sender identity and secure navigation requirements for recipient-facing email pages.
---

Recipient-facing preference and unsubscribe pages should represent the sending organization using its saved brand, not appear as unbranded technical setup pages.

**Why:** The user rejected the bare preferences page reached from a Cascadia newsletter and reported an insecure-page warning before the HTTPS destination.

**How to apply:** Use actual sender branding with an honest text fallback if no logo is saved. Keep empty states useful to recipients rather than exposing missing administrative configuration. Preserve all consent and recovery protections.

Preference and unsubscribe links should be direct HTTPS links, exempt from engagement tracking.

**Why:** An HTTPS destination does not prevent an earlier tracking redirect from producing a warning. Consent-management links also carry bearer tokens and should not be treated as ordinary engagement links.

**How to apply:** Verify the whole navigation path, not just the final page. New email markup cannot remove tracking wrappers from mail already delivered; hosted-page changes can still improve those existing destinations after publishing.

An omitted newsletter sender should honor the sending workspace's configured default before using the shared email-provider account sender.

**Why:** A newsletter unexpectedly arrived from Synozur's account-level no-reply address rather than the intended Cascadia sender. The user expects organization-specific sending identity.

**How to apply:** Resolve sender identities within the tenant boundary, capture the chosen identity when queuing, and show the effective choice before confirmation. Do not hardcode an individual's address into application defaults or shared provider settings.
