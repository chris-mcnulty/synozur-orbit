---
name: Narrator perspective quality check
description: Rules for flagging/repairing AI copy whose narrator (I / we / third person) mismatches the resolved writing perspective.
---
The narrator check runs only on new AI output, only when a perspective is resolved, and is deliberately conservative: quotations, blockquotes, URLs, handles, hashtags and sentences with attribution verbs are ignored; sparse copy and single stray pronouns never flag.

**Why:** false positives would rewrite legitimate quoted/attributed speech or force invented ownership ("we built" → "I built"). A repair may only re-voice existing narration — it is rejected if it adds first-person statements or grows the copy materially.

**How to apply:** pass the already-resolved perspective into the existing quality gates rather than re-deriving it; never run the check on saves, manual edits, delivery or carousel slide fragments.
