---
name: HubSpot outbound consent boundary
description: Why governed delivery is stricter than legacy subscription-sync helpers and recovery is never opt-in.
---

HubSpot-governed marketing requires one mapped category and a complete live
HubSpot consent check (never falling back on errors, missing scopes, or
disconnects). Contacts who are non-marketing in HubSpot, NOT_SUBSCRIBED, or
have no HubSpot preference record (404) are allowed to receive email as long as
they are not UNSUBSCRIBED in HubSpot (for the category or globally across all
subscriptions) and not locally unsubscribed, bounced, or held.
Previously linked contacts stay governed after disconnect. Standalone tenants
must not acquire HubSpot requirements just because this rollout exists.

**Why:** Synozur reduced HubSpot marketable contacts to save costs while
cutting email over to Orbit; non-marketing and never-opted-in contacts should
remain deliverable unless unsubscribed, bounced, or on hold. Recovery holds and
import protections still block delivery independently.

**How to apply:** Preserve this boundary when adding delivery entry points.
Treat readiness as diagnostics, never cached authorization. Keep source marketing
designation separate from permission and Orbit billing.

Global unsubscribe means all Orbit marketing plus every portal subscription
definition confirmed in the remote attempt; category unsubscribe affects only
its explicit mapping. Do not silently turn a global opt-out into a single-category
remote write, or clear other categories through resubscribe-all.

**Why:** Local-global/remote-category mismatch leaves the recipient subscribed
elsewhere. An unclassified provider 400/409 proves nothing about remote consent.

**How to apply:** Local suppression and durable remote intent commit before
confirmation; remote synchronization needs confirmed state. Retry only opt-outs.
Require a separately reviewed category-specific process to opt back in, and
record live launch authorization independently of configuration verification.

A new opt-out must not erase the independent historical recovery review hold.

**Why:** Conflating the latest opt-out reason with hold identity can make a later
self-service resubscribe bypass review, even when unsubscribe itself was safe.

**How to apply:** Check chained unsubscribe→resubscribe behavior, not just
individual actions; preserve hold identity across every opt-out recording path.
