---
name: Contact audit trust
description: Accuracy and privacy rules for contact and local audience change history.
---

Audit history must describe logical membership changes, not physical replacement of an unchanged audience snapshot. Attribute deliberate local changes to the authenticated operator; a user-requested source sync still produces automatic source updates, not manual identity corrections.

**Why:** A refresh can delete and reinsert the same membership set, which otherwise creates fictitious removal/addition events and makes genuine edits hard to identify.

**How to apply:** When adding contact or audience writers, preserve unchanged membership rows and provide trusted actor context for local edits. Keep audit writes atomic with the change. Store changed identity field names, never message bodies, relationship notes, or full contact snapshots.
