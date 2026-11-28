---
name: CSV inventory and permission
description: Wix inventory acceptance is not opt-in; validation risks and source activity require independent protection.
---

The user accepts storing never-subscribed Wix contacts and wants genuine Wix unsubscribes stored as globally unsubscribed. Acceptance of an inventory import is not affirmative email permission, hold release, automation enrollment, or send authorization.

**Why:** The original Wix export retained subscription and validation evidence that reduced “ready” files discarded. Historical bounces and complaints can also occur outside a previously saved held split; that split is not a deliverability approval.

**How to apply:** Preview the original source in the explicitly selected workspace. Reconcile saved split counts separately from resulting eligibility. Preserve validation risks and historical activity independently of unsubscribes so ordinary preference changes, syncs and edits cannot silently release them. No live import or send is authorized by implementation verification.

Authorization for a manual imported-hold review workflow does not authorize automatic revalidation or provider opt-ins.

**Why:** The user explicitly excluded both from the hold-review scope. Evidence review is not permission to change remote subscription state or run automatic remediation.

**How to apply:** Require separate, explicit authorization before adding either capability; keep provider category permission independent of local review decisions.

The user reports that Wix can assign “never subscribed” when new contacts are added manually by accident; this is not the same as a recipient unsubscribe.

**Why:** Source administrative status may be incorrect. Preserve genuine unsubscribes, but distinguish a documented source-data correction from a new recipient opt-in.

**How to apply:** Do not assume all “never subscribed” records have consent or treat them as explicit opt-outs. Preserve original source evidence and every independent delivery protection. Historical document-based corrections remain valid, but they are not the required everyday correction flow described below.

An administrator's explicit confirmation of existing permission is sufficient to correct a Wix “never subscribed” data-entry error for the original address. The normal correction has one confirmation checkbox, an optional note, and one clear action; do not require a document reference or exact historical permission date.

**Why:** On 2026-11-26 the user explicitly approved accepting administrator confirmation instead of documentary evidence and an exact timestamp, after rejecting the old form as overly complex and unable to submit.

**How to apply:** Audit who attested and when using server identity/time; label this as an administrator attestation, never fabricated historical consent evidence. This only releases the selected imported permission flag, not real unsubscribes, complaints, bounces, recovery protection or category/provider permission. Show remaining restrictions in plain language, keep detailed history secondary, and never send automatically.

Import regression tests must exercise the same request-body limits as production, not install a more permissive parser only in the test harness.

**Why:** Repeating CSV column names in per-row JSON makes a modest original export substantially larger in transit. Tests with a higher parser limit passed while the production server rejected the untouched protected source before preview.

**How to apply:** Test a representative full-width export through the shared production parsing boundary, retain protection columns, and verify oversized failures are understandable and occur before any writes.

Known, working mailboxes may have their imported catch-all hold released by explicit administrator confirmation: one checkbox and an optional note, not a document reference or historical date. A selected batch may also clear role-based warnings and secondary address-review flags caused solely by those soft warnings.

**Why:** On 2026-11-28 the user approved the simple catch-all confirmation, then explicitly requested bulk confirmation for addresses they know work, including role-based addresses. These warnings do not prove a mailbox is invalid; mailbox confirmation and marketing permission remain separate decisions.

**How to apply:** Keep the single-contact shortcut narrow; let the batch preview show the exact selected addresses and eligible warnings before one confirmation. Require unchanged original addresses and re-review if the preview changes. Audit the administrator and current confirmation time, never claim external verification, and preserve original import evidence plus permission, unsubscribe, bounce, complaint, recovery and provider/category restrictions independently. Do not send automatically.
