---
name: Campaign brief upload contract
description: Rules for "Start from a brief" extraction used by marketing, content-interview and sales outreach campaign starts.
---
Uploaded campaign briefs only pre-fill forms; extraction never saves anything. The brief is the only fact source (no company context or voice in the prompt), and every value must carry a passage quoted from the brief — values whose passage isn't found are dropped, not shown as guesses.

**Why:** the user wanted to stop retyping briefs across several dialogs, but campaign details must be confirmed by them, not invented.

**How to apply:** new campaign start surfaces should reuse the shared brief import panel and map confirmed fields into their own form state; keep the evidence check when adding fields. The pdf-parse package is v2 (class API) — older function-style calls elsewhere in the code do not work.

## Updating an existing campaign
- Brief updates show only differences: replacements side by side, list items as additions, text appended. Nothing is ever removed from the campaign; the user ticks what to save.
**Why:** user asked to "augment an existing campaign and confirm changes and additions".
