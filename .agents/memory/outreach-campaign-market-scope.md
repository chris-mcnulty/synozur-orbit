---
name: Outreach campaign market scope
description: Why contact actions fail on a campaign that is visible but lives in another market
---
Outreach campaigns belong to the market they were created in. The campaign list and detail are tenant-wide, but every contact action (outreach context, notes, research, company intel, drafting, next steps) rejects requests when the tab's active market differs from the campaign's market.

**Why:** a Reveille user saw "context unavailable" and lost seller notes because the campaign was in the OpenText market while they worked in SWBC; the 404s looked like missing context.

**How to apply:** when users report contact-level outreach failures with "not found"/"context" wording, check campaign.market_id against the market they were in (deployment logs show 404 OUTREACH_OTHER_MARKET). The campaign page shows a switch-market notice, and the campaign menu has "Move to another market" (moves campaign + prospects + draft batches; refuses if linked product/event/persona/collateral/marketing campaign lives in another market).
