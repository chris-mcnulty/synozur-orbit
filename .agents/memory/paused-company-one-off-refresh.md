---
name: Paused-company one-off refresh
description: Rules for refreshing a paused (excludeFromCrawl) competitor without unpausing it, and how outreach uses tracked-company intel.
---

A one-off refresh of a paused competitor must leave crawl-health state untouched: no failure increment (auto-pause) AND no success reset of consecutiveCrawlFailures/crawlFlaggedAt.

**Why:** the paused list only shows rows with excludeFromCrawl=true AND crawlFlaggedAt set; a success reset silently drops a still-paused company from the Flagged / Paused Crawls card. Failure stamps lastWebsiteMonitor, so outreach freshness must key on lastFullCrawl (org-fresher), not lastWebsiteMonitor.

**How to apply:** route manual competitor refreshes through the shared refresh service (preserveCrawlHealth when paused). Outreach company intel is opt-in per compose, defaults on only when data is ≤30 days old, and a compose request carries a separate company-intel fingerprint (the contact-context fingerprint is untouched so issued fingerprints stay valid).
