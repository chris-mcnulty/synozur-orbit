---
name: RapidAPI LinkedIn data limits
description: Fresh LinkedIn Scraper API (RapidAPI) quotas, throttling quirks, and why all calls go through one gateway.
---
All RapidAPI LinkedIn calls must go through the shared gateway (one at a time, spaced, one retry on throttle, local pause after a monthly-quota reply).

**Why:** On 2026-12-11 the free Basic plan (50 requests/month, hard stop) ran out during a JLS report rebuild; each company refresh costs 2 requests (profile + posts). The provider reports its own upstream throttling as HTTP 202 with `success:false, message:"Request failed with status 429: Too Many Requests"` — and still charges for it. Bursts trigger it even on Pro; a ~1 minute pause clears it. User upgraded to Pro (20,000/month) the same day. "Real-Time Scraper" is a different RapidAPI product — don't confuse them.

**How to apply:** never add a direct fetch to the provider; when the service is limited, don't fall back to scraping linkedin.com (always a sign-in wall) — report the limit message instead. Instagram direct reads are always blocked (429) and are not a RapidAPI issue.
