---
name: Rotation generation runs
description: Why one-click daily print rotation generation chains short chunks under one claim, and how stall vs. queue-wait is distinguished.
---
One Generate click must fill the whole rotation plan, but the worker runs as a chain of short queued chunks under one claim, never one long job.

**Why:** the shared analysis job queue runs one job at a time across all tenants, and ordinary campaign generation can hold it for ~30 minutes. A multi-hour single job would block everyone; editors previously had to click ~15 times for a 144-slot plan.

**How to apply:**
- Waiting in the queue is not a stall: the owning process keeps the claim lease alive until the chunk starts. Slot starts also renew it. Only a lack of progress (or a dead process) may let it expire.
- Chunks stop starting slots once their time budget is used and chain, so slow but healthy AI calls never hit the hard queue deadline.
- Slots that fail during a run are not retried within the same run (prevents loops); Retry missing handles them.

## One social generation engine
Rotation captions use the same shared social post engine as campaign generation (prompt, angles, no-slop rules, platform guide, account editorial guide, platform rules + quality repair, tracked UTM links). Only the fact contract differs: the artwork page is the sole factual source.
**Why:** The user was angry to find a separate caption path that skipped tracked links, no-slop repair and Cascadia angles (Nov 2026).
**How to apply:** New social draft generators must build on the shared engine module, never write their own prompt.
