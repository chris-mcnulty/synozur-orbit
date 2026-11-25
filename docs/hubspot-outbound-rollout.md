# Controlled HubSpot outbound rollout

## Scope and authorization

Synozur is the intended rollout tenant. Before operations, an administrator must
verify the active tenant **and** connected portal against the intended Synozur
account and record evidence in Contacts → Outbound rollout readiness. The code
does not assume that a user's email domain establishes portal ownership.

Implementation approval is not operational authorization. This work performs no
production import, consent configuration, recovery-hold release, enrollment or
real send. The historical counts in the task are observations, not acceptance
criteria. Every checklist entry starts unverified.

Import **all** CRM contacts through the existing Full HubSpot refresh, including
contacts without email and contacts with opt-outs. Importing is inventory, not
enrollment or permission. Review processed = created + updated + identity
conflicts + failed records. A completed job with conflicts/failures is not launch
ready. Resolve conflicts manually; never merge identities or retry by overwriting
local records. Existing Orbit-owned fields, metadata outside the HubSpot source
snapshot, local opt-outs and recovery holds must survive import.

## Permission contract

- A connected HubSpot tenant is governed even when email-sync features or
  permissions are disabled. A tenant with linked contacts stays governed after
  disconnect. Standalone tenants retain local delivery rules.
- Initial governed commercial sends require exactly one enabled,
  non-transactional Orbit category and an explicit category-specific HubSpot
  mapping. A connection default or legacy type ID alone is not sufficient.
- The actual immediate/scheduled/A/B/holdback delivery checks HubSpot again,
  including immutable A/B cohorts. Only an explicit `SUBSCRIBED` result for the
  mapped subscription can pass this gate. CRM presence, marketing-contact
  designation, lifecycle, opens, clicks and missing opt-outs establish no consent.
- Local global and category suppressions always win. Remote subscribed state
  never clears a local hold or opt-out. Unknown/404/NOT_SUBSCRIBED/absent statuses
  are excluded as unknown permission, not labeled as a confirmed unsubscribe.
- Disabled features, missing scopes/mapping, authentication failures, network
  errors and partial consent checks block the send explicitly. Above the inline
  cap (default 1,000 normalized unique addresses; bounded configuration maximum
  5,000), delivery is blocked, not partially sent. Use separately reviewed smaller
  audiences; the cap is not an automatic chunking authorization.
- For readiness diagnostics on a larger population, select specific contacts in
  Contact evidence and check only that reviewed pilot. Selection is tenant-scoped,
  never expands an empty/foreign selection to the full population, and uses the
  unchanged consent cap. It does not enroll anyone or send messages.
- Readiness consent evidence expires after 15 minutes, is tied to the exact
  category mapping, and is **diagnostic only**. It never authorizes delivery.

## Unsubscribe semantics and recovery

Public one-click unsubscribe, unsubscribe-all and SendGrid unsubscribe/group
unsubscribe events mean **global Orbit marketing suppression**. That suppression,
per-category opt-outs and durable HubSpot work are committed together before
confirmation. Failure returns an error, not success. Retries repair suppression
even when a previous attempt already stamped a recipient.
Recording an actual unsubscribe preserves an existing `recovery_hold` marker;
the additional opt-out is separately retained in suppressions/preferences. A
subsequent public preference action cannot erase the historical review hold.

Global HubSpot mirroring enumerates the portal's subscription definitions and
unsubscribes each one, independently reading back every result. This is deliberately
all portal subscription types, not merely the category of the last Orbit email.
If definitions are incomplete, any write fails, or read-back is unavailable, the
global operation remains failed/pending while Orbit suppression remains effective.
The portal may not expose a single global opt-out flag through this API: the
recorded remote result means all subscription definitions returned in that
verified attempt, not a promise about future subscription definitions.

A category preference opt-out suppresses only that category, and queues only its
explicit mapping. No unsubscribe retry ever calls a subscribe endpoint. An
unclassified 400/409 is not success; an independently confirmed unsubscribe is.
The queue survives restarts, uses atomic leases across instances, retries with
backoff up to ten attempts, and exposes pending/processing/failed/synchronized
outcomes plus manual admin retry in Contacts. Jobs without a valid connection or
mapping remain failed, never synchronized. Retry is not permission to resubscribe.

Governed recipients cannot use `resubscribe_all` or a preference checkbox to erase
global/category opt-outs or recovery holds. A separate reviewed category-specific
opt-in process is required; do not automatically resubscribe another category.
Standalone tenants retain self-service preference behavior, except that recovery
holds still require review.

Release a `recovery_hold` only with current evidence identifying the recipient,
category, source/date/legal basis, verified HubSpot subscription state, review of
later opt-outs and suppressions, and a named approver. Inventory recovery, historic
sent mail, an import, or an open/click is never release evidence. No hold-release
action is supplied by this rollout.

## Source status is not permission

The full refresh reads HubSpot marketing-contact status, historical click/send
timestamps and cumulative delivered count when available, storing a dated HubSpot
source snapshot separately from Orbit engagement. Unknown source properties stay
unknown. Orbit never promotes/demotes marketing-contact designation, never uses it
as an Orbit plan tier, and never deletes HubSpot contacts as part of this flow.

## Proposed engagement policy — NOT applied to production audiences

Preview default: **180 days**, **five distinct delivered messages in that
window**, and observation beginning at least 180 days ago.

- Engaged: a recorded contact form submission or attributable click in the
  evidence window, using contact events and actual send-recipient click evidence.
- Unengaged: no strong engagement in that window, with both the minimum delivered
  exposure and the full observation window.
- Unknown history: everything else, including imported contacts with no observed
  delivery history. Sent/queued/list-membership records are not deliveries.

Opens alone are not strong engagement. No reliable normalized reply evidence
source currently feeds this preview; reliable replies should be reviewed
separately rather than inferred from generic activity. Generic `lastEventAt`
never drives these groups. HubSpot historic evidence remains separately labeled;
an old HubSpot click or cumulative delivery count does not establish a complete
Orbit inactivity window. The window and delivered threshold can be changed for
preview; the preview is not saved as an audience rule or silently applied.

Policy approval and reviewed segment/audience selection are required before
production exclusions. An eligible permission snapshot is not launch approval;
review unengaged and unknown-history groups and all existing delivery exclusions.

## Launch record and stop criteria

Use the persistent checklist in Contacts to record evidence, verifier and date:

1. Verify Synozur tenant + portal and separately authorize the full import.
2. Verify sender/domain SPF, DKIM, DMARC, monitored reply-to and footer address.
3. Verify signed SendGrid webhook handling for delivery, bounce, spam and unsubscribe.
4. Verify exactly one email category and its correct HubSpot subscription mapping.
5. In an authorized internal test, verify delivered content/headers, one-click and
   preference unsubscribe, local suppression before confirmation, durable sync,
   provider read-back and inability to deliver again. Record request/send IDs
   as internal evidence, without credentials or recipient personal data.
6. Review holds without releasing them implicitly; approve engagement policy.
7. Reconcile authorized full-import totals and investigate every conflict/failure.
8. Build a reviewed pilot audience, record missing-email, hold, actual-opt-out,
   unknown-permission, eligible, engagement and other suppression counts.
9. Separately authorize a small eligible pilot. Record actual pilot size, volume
   steps, monitoring owner and observation period. Never infer authorization from
   a checked configuration item.
10. Stop immediately on an unexpected recipient, lost opt-out, incomplete consent
    check, unsubscribe persistence/sync failure, provider rejection, or exceeded
    approved bounce/complaint threshold. Define numerical thresholds with the
    sender/provider owner **before** launch; no generic threshold is pre-approved.
11. Review results and unsubscribe outcomes before each separately authorized
    increase. Halt queued sends if a stop criterion triggers.

## Automated verification

Tests mock database/provider I/O and prove failed/skipped/partial checks cannot
authorize governed delivery, unknown states are excluded, category/global scopes
remain distinct, provider client errors need proof, durable retries are visible,
local persistence precedes unsubscribe success, holds survive, source status stays
metadata, delivery rechecks A/B cohorts, and unrelated tenants remain isolated.
No test sends a real message or changes production data. The signed-in UI and
operational checklist evidence require authenticated review; automated validation
does not mark operational checks verified.
