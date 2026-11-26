---
name: Newsletter workspace boundaries
description: Approval is independent of sending; newsletter creation and long-term management need separate views.
---

Newsletter approval must be available during draft review and management, not only inside the send workflow. Approval and send confirmations must use Orbit's shared dialogs rather than browser-native confirmation prompts.

**Why:** The user explicitly rejected hiding approval in Send and called the native dialogs inconsistent with Orbit's UX.

**How to apply:** Keep approve, test, and campaign-send actions distinct. Approval never dispatches email; testing never approves content.

Newsletter creation/editing must be separate from ongoing newsletter management. Management must scale to years of saved emails rather than stacking every email beneath a generator.

**Why:** The user rejected the giant combined creation/management screen and specifically asked how it would work in three years.

**How to apply:** Use focused editing/review views and a searchable, server-paginated management list with bounded summary data and full-body loading only when needed.
