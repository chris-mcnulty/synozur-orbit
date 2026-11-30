/**
 * HubSpot-List-Backed Segments
 *
 * Lets editors use a HubSpot contact list as an email send audience.
 * A segment with source='hubspot_list' mirrors the membership snapshot of a
 * HubSpot list into marketing_segment_members:
 *
 *   - Contacts are upserted into the marketing contact spine (dedupe by
 *     tenant+email). Opt-out state is never touched by the upsert, so a sync
 *     can never re-activate an unsubscribed contact.
 *   - Membership is fully replaced on each sync, so contacts who left the
 *     HubSpot list drop out on refresh.
 *   - Delivery still flows through the normal segment resolution, so
 *     suppression, opt-out, and subscription-type checks all apply unchanged.
 *
 * Sync paths:
 *   - Import (audience picker)         → enqueued via the job queue
 *   - Manual re-sync                   → enqueued via the job queue
 *   - Pre-send refresh (delivery time) → inline, best-effort (stale snapshot
 *     is used when HubSpot is unreachable rather than blocking the send)
 */

import { db } from "../db";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  marketingSegments,
  marketingSegmentMembers,
  marketingContacts,
  type MarketingSegment,
  type MarketingContact,
} from "@shared/schema";
import { normaliseEmail } from "./marketing-contact-service";
import { enqueue } from "./job-queue";
import { targetableContact, withContactIdentityLock } from "./contact-management";
import { reconcileSegmentMembership } from "./segment-membership-reconciliation";

type ImportTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export interface HubspotImportCounts { created: number; updated: number; skipped: number; failed: number; processed: number; total: number }
export interface HubspotImportHooks {
  readMembers?: (tenant: string, listId: string, max: number) => Promise<import("./hubspot-integration").HubspotContactLite[]>;
  /** Fence every write against a durable job claim. Called inside its transaction. */
  checkClaim(tx: ImportTx): Promise<void>;
  progress(counts: HubspotImportCounts): Promise<void>;
  finalize(tx: ImportTx, contactIds: string[], counts: HubspotImportCounts): Promise<void>;
}

export const HUBSPOT_LIST_SEGMENT_SOURCE = "hubspot_list";

/** Hard ceiling on importable list size — oversized lists fail explicitly. */
export const HUBSPOT_LIST_IMPORT_MAX = Number(process.env.HUBSPOT_LIST_IMPORT_MAX || 50_000);

/** A snapshot younger than this is considered fresh enough to send against. */
const PRE_SEND_FRESHNESS_MS = 10 * 60 * 1000;

export function isHubspotListSegment(segment: Pick<MarketingSegment, "source">): boolean {
  return segment.source === HUBSPOT_LIST_SEGMENT_SOURCE;
}

/**
 * Find or create the segment linked to a HubSpot list for this tenant.
 * Does NOT sync membership — callers enqueue syncHubspotListSegment next.
 */
export async function ensureHubspotListSegment(opts: {
  tenantDomain: string;
  listId: string;
  listName: string;
  createdBy: string;
}): Promise<{ segment: MarketingSegment; created: boolean }> {
  return db.transaction(async tx => {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${opts.tenantDomain + ":hubspot-mirror:" + opts.listId},0))`);
  const [existing] = await tx
    .select()
    .from(marketingSegments)
    .where(
      and(
        eq(marketingSegments.tenantDomain, opts.tenantDomain),
        eq(marketingSegments.hubspotListId, opts.listId),
        eq(marketingSegments.source, HUBSPOT_LIST_SEGMENT_SOURCE),
      ),
    );
  if (existing) {
    // Keep the display name in step with HubSpot renames.
    if (opts.listName && existing.hubspotListName !== opts.listName) {
       const [updated] = await tx
        .update(marketingSegments)
        .set({ hubspotListName: opts.listName, updatedAt: new Date() })
        .where(eq(marketingSegments.id, existing.id))
        .returning();
      return { segment: updated, created: false };
    }
    return { segment: existing, created: false };
  }

  const [segment] = await tx
    .insert(marketingSegments)
    .values({
      tenantDomain: opts.tenantDomain,
      name: `HubSpot: ${opts.listName}`,
      description: `Linked to HubSpot list "${opts.listName}" (id ${opts.listId}). Membership mirrors the HubSpot list snapshot.`,
      ruleJson: {},
      // Manual + pre-send refresh only — the scheduler must not hammer HubSpot.
      refreshIntervalMinutes: 0,
      hubspotListId: opts.listId,
      source: HUBSPOT_LIST_SEGMENT_SOURCE,
      hubspotListName: opts.listName,
      hubspotSyncStatus: "pending",
      isActive: true,
      createdBy: opts.createdBy,
    })
    .returning();
  return { segment, created: true };
  });
}

/**
 * Sync a hubspot_list segment's membership from HubSpot.
 *
 * Fetches every list member, upserts them into marketing_contacts (opt-out
 * fields are untouched by design — see upsertContact), then replaces the
 * materialised membership so removals reconcile too. Returns member count.
 */
export async function syncHubspotListSegment(segment: MarketingSegment, hooks?: HubspotImportHooks): Promise<number> {
  if (!isHubspotListSegment(segment) || !segment.hubspotListId) {
    throw new Error(`Segment ${segment.id} is not a HubSpot-list-backed segment`);
  }

  if (!hooks) await db
    .update(marketingSegments)
    .set({ hubspotSyncStatus: "syncing", updatedAt: new Date() })
    .where(eq(marketingSegments.id, segment.id));

  try {
    const { listAllContactsFromHubspotList } = await import("./hubspot-integration");
    // Oversized lists fail explicitly (surfaced via hubspotSyncError) rather
    // than importing a silently truncated audience.
    const hsContacts = await (hooks?.readMembers || (segment.hubspotListId.startsWith("v3:")
      ? (await import("./hubspot-list-reader")).readHubspotSegmentMembers : listAllContactsFromHubspotList))(
      segment.tenantDomain,
      segment.hubspotListId,
      HUBSPOT_LIST_IMPORT_MAX,
    );
    const counts: HubspotImportCounts = { created: 0, updated: 0, skipped: 0, failed: 0, processed: 0, total: hsContacts.length };
    await hooks?.progress(counts);

    // Dedupe by normalised email; contacts without an email can't receive
    // email and are skipped.
    const byEmail = new Map<string, (typeof hsContacts)[number]>();
    const managedContacts = await db.select().from(marketingContacts).where(and(
      eq(marketingContacts.tenantDomain, segment.tenantDomain),
      sql`(${marketingContacts.metadata}->>'emailManuallyManaged'='true' OR ${marketingContacts.metadata}->>'deletedAt' IS NOT NULL OR ${marketingContacts.metadata}->>'restorationHold' IS NOT NULL)`,
    ));
    const retiredAddresses = new Set(managedContacts.flatMap(c => {
      const old = ((c.metadata as any)?.previousEmails ?? []) as string[];
      return [...old.filter(e => e !== c.email), ...(((c.metadata as any)?.deletedAt || (c.metadata as any)?.restorationHold) && c.email ? [c.email] : [])];
    }));
    const managedByHubspot = new Map(managedContacts.filter(c => c.hubspotContactId).map(c => [c.hubspotContactId, c]));
    for (const c of hsContacts) {
      if (!c.email) continue;
      const email = normaliseEmail(c.email);
      const managed = managedByHubspot.get(c.hubspotContactId);
      if (retiredAddresses.has(email) || (managed && (managed.email !== email || (managed.metadata as any)?.deletedAt || (managed.metadata as any)?.restorationHold))) continue;
      if (!byEmail.has(email)) byEmail.set(email, c);
    }

    // Batched upsert into the contact spine — one round trip per 500 members
    // instead of one per member, so 10k-contact imports don't take minutes or
    // starve the send worker. Semantics match upsertContact: COALESCE keeps
    // existing richer data, and opt-out fields are never written, so a sync
    // can never re-activate an unsubscribed contact.
    let contactIds: string[] = [];
    const members = [...byEmail.entries()];
    const BATCH = 500;
    const now = new Date();
    for (let i = 0; i < members.length; i += BATCH) {
      const rows = await withContactIdentityLock(segment.tenantDomain, async tx => {
      await hooks?.checkClaim(tx);
      const candidates = members.slice(i, i + BATCH);
      const currentManaged = await tx.select().from(marketingContacts).where(and(
        eq(marketingContacts.tenantDomain, segment.tenantDomain),
         or(
           inArray(marketingContacts.email, candidates.map(([email]) => email)),
           inArray(marketingContacts.hubspotContactId, candidates.map(([, c]) => c.hubspotContactId)),
           sql`(${marketingContacts.metadata}->>'emailManuallyManaged'='true' OR ${marketingContacts.metadata}->>'deletedAt' IS NOT NULL OR ${marketingContacts.metadata}->>'restorationHold' IS NOT NULL)`,
         ),
      ));
       const batch = candidates.filter(([email, incoming]) => !currentManaged.some(c => {
        const flags = c.metadata as any;
        return ((flags?.deletedAt || flags?.restorationHold) && c.email === email) ||
          (c.hubspotContactId && c.hubspotContactId === incoming.hubspotContactId && c.email !== email) ||
           (c.email === email && c.hubspotContactId && incoming.hubspotContactId && c.hubspotContactId !== incoming.hubspotContactId) ||
          ((flags?.previousEmails ?? []).includes(email) && c.email !== email);
      }));
      if (!batch.length) return [];
      return tx
        .insert(marketingContacts)
        .values(
          batch.map(([email, c]) => ({
            tenantDomain: segment.tenantDomain,
            email,
            firstName: c.firstName?.trim() || null,
            lastName: c.lastName?.trim() || null,
            company: c.company?.trim() || null,
            jobTitle: c.jobTitle?.trim() || null,
            lifecycleStage: "subscriber",
            hubspotContactId: c.hubspotContactId || null,
            source: "hubspot",
            lastEventAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [marketingContacts.tenantDomain, marketingContacts.email],
          // Partial unique index (WHERE email IS NOT NULL) — predicate must
          // match or Postgres cannot infer the index for conflict handling.
          targetWhere: sql`${marketingContacts.email} IS NOT NULL`,
          set: {
            firstName: sql`COALESCE(excluded.first_name, ${marketingContacts.firstName})`,
            lastName: sql`COALESCE(excluded.last_name, ${marketingContacts.lastName})`,
            company: sql`COALESCE(excluded.company, ${marketingContacts.company})`,
            jobTitle: sql`COALESCE(excluded.job_title, ${marketingContacts.jobTitle})`,
             hubspotContactId: sql`COALESCE(${marketingContacts.hubspotContactId}, excluded.hubspot_contact_id)`,
            updatedAt: now,
          },
        })
        .returning({ id: marketingContacts.id, inserted: sql<boolean>`(xmax = 0)` });
      });
      contactIds.push(...rows.map((r) => r.id));
      counts.created += rows.filter(r => r.inserted).length;
      counts.updated += rows.filter(r => !r.inserted).length;
      counts.processed = Math.min(i + BATCH, members.length);
      counts.skipped = hsContacts.length - members.length + counts.processed - contactIds.length;
      await hooks?.progress(counts);
    }

    counts.processed = hsContacts.length;
    counts.skipped = hsContacts.length - contactIds.length;
    if (hooks) {
      await withContactIdentityLock(segment.tenantDomain, async tx => {
        await hooks.checkClaim(tx);
        const eligible = await tx.select({ id: marketingContacts.id }).from(marketingContacts).where(and(
          eq(marketingContacts.tenantDomain, segment.tenantDomain), targetableContact,
        ));
        const eligibleIds = new Set(eligible.map(c => c.id));
        contactIds = contactIds.filter(id => eligibleIds.has(id));
        counts.skipped = hsContacts.length - contactIds.length;
        await hooks.finalize(tx, contactIds, counts);
      });
      return contactIds.length;
    }
    const replacedAt = new Date();
    await withContactIdentityLock(segment.tenantDomain, async (tx) => {
      const [current] = await tx.select().from(marketingSegments).where(and(
        eq(marketingSegments.id, segment.id), eq(marketingSegments.tenantDomain, segment.tenantDomain),
      )).for("update");
      if (!current || current.source !== "hubspot_list" || current.hubspotListId !== segment.hubspotListId) {
        throw new Error("Audience source changed during refresh. Retry with the current audience.");
      }
      // A provider scan may have started before a delete/restore. Recheck under
      // the same identity lock immediately before writing its memberships.
      const eligible = await tx.select({ id: marketingContacts.id }).from(marketingContacts).where(and(
        eq(marketingContacts.tenantDomain, segment.tenantDomain), targetableContact,
      ));
      const eligibleIds = new Set(eligible.map(c => c.id));
      contactIds = contactIds.filter(id => eligibleIds.has(id));
      await reconcileSegmentMembership(tx, segment.tenantDomain, segment.id, contactIds, now);
      await tx
        .update(marketingSegments)
        .set({
          lastRefreshedAt: now,
          lastHubspotSyncAt: now,
          hubspotSyncStatus: "synced",
          hubspotSyncError: null,
          updatedAt: now,
        })
        .where(eq(marketingSegments.id, segment.id));
    });

    console.log(`[HubSpot List Segment] Synced "${segment.name}" (${segment.id}) → ${contactIds.length} members`);
    return contactIds.length;
  } catch (err: any) {
    if (!hooks) await db
      .update(marketingSegments)
      .set({ hubspotSyncStatus: "error", hubspotSyncError: String(err?.message ?? err), updatedAt: new Date() })
      .where(eq(marketingSegments.id, segment.id))
      .catch?.(() => {});
    throw err;
  }
}

/**
 * Enqueue a sync through the shared job queue so large imports/refreshes
 * don't starve the email-send worker or block HTTP request handlers.
 * Coalesced per segment: while a sync is already queued/running for a
 * segment, further calls return the in-flight promise instead of enqueuing
 * duplicate jobs.
 */
const inFlightSyncs = new Map<string, Promise<number>>();

export function enqueueHubspotListSegmentSync(segment: MarketingSegment): Promise<number> {
  const existing = inFlightSyncs.get(segment.id);
  if (existing) return existing;
  const p = enqueue(
    "other",
    `hubspot-list-sync:${segment.id}`,
    () => syncHubspotListSegment(segment),
    { timeoutMs: 10 * 60 * 1000, maxRetries: 1, ctx: { tenantDomain: segment.tenantDomain } as any },
  ).finally(() => inFlightSyncs.delete(segment.id));
  inFlightSyncs.set(segment.id, p);
  return p;
}

/**
 * Resolve a marketing_segments row into send recipients from the materialised
 * membership table. Returns null when the id doesn't match a marketing_segments
 * row (the caller then falls back to legacy contact-segment resolution).
 *
 * For hubspot_list segments the membership is refreshed from HubSpot first
 * (pre-send refresh), best-effort: if HubSpot is unreachable the most recent
 * snapshot is used so a scheduled send is degraded, not dropped.
 */
export async function resolveMarketingSegmentContacts(
  segmentId: string,
  tenantDomain: string,
  limit = 2000,
): Promise<MarketingContact[] | null> {
  const [segment] = await db
    .select()
    .from(marketingSegments)
    .where(and(eq(marketingSegments.id, segmentId), eq(marketingSegments.tenantDomain, tenantDomain)));
  if (!segment) return null;

  if (isHubspotListSegment(segment)) {
    // Pre-send refresh policy — NEVER awaits HubSpot on the delivery path:
    //  - no completed sync yet (first import still pending/running/failed
    //    before first success) → defer the send; the worker retries after
    //    the import finishes rather than sending an empty/partial audience.
    //  - snapshot fresh (< PRE_SEND_FRESHNESS_MS) → use it as-is.
    //  - snapshot stale → use it immediately AND kick off a coalesced
    //    background sync so the audience converges for subsequent sends.
    if (!segment.lastHubspotSyncAt) {
      enqueueHubspotListSegmentSync(segment).catch(() => {});
      throw Object.assign(
        new Error(
          `HubSpot list segment "${segment.name}" has not finished its first import yet — the send will retry once the import completes.`,
        ),
        { status: 409, deferSend: true },
      );
    }
    const lastSync = new Date(segment.lastHubspotSyncAt).getTime();
    if (Date.now() - lastSync >= PRE_SEND_FRESHNESS_MS) {
      // Fire-and-forget; coalesced per segment so repeated sends don't pile
      // up duplicate refresh jobs.
      enqueueHubspotListSegmentSync(segment).catch((err: any) => {
        console.warn(
          `[HubSpot List Segment] Background refresh failed for ${segment.id} — snapshot unchanged: ${err?.message ?? err}`,
        );
      });
    }
  }

  // Fetch limit+1 so over-cap membership is detected and rejected explicitly —
  // silently sending to the first `limit` members would omit recipients with
  // no visible error.
  const rows = await db
    .select({ contact: marketingContacts })
    .from(marketingSegmentMembers)
    .innerJoin(marketingContacts, eq(marketingSegmentMembers.contactId, marketingContacts.id))
    .where(
      and(
        eq(marketingSegmentMembers.segmentId, segment.id),
        eq(marketingSegmentMembers.tenantDomain, tenantDomain),
        eq(marketingContacts.tenantDomain, tenantDomain),
        targetableContact,
        sql`not exists (select 1 from audience_contact_exclusions x where x.tenant_domain=${tenantDomain}
          and x.audience_type='marketing' and x.audience_id=${segment.id} and x.contact_id=${marketingContacts.id})`,
      ),
    )
    .limit(limit + 1);
  if (rows.length > limit) {
    throw Object.assign(
      new Error(
        `Segment "${segment.name}" has more than ${limit} members, which exceeds the maximum recipients per send. ` +
        `Split the audience or raise MARKETING_MAX_RECIPIENTS_PER_SEND.`,
      ),
      { status: 422 },
    );
  }
  return rows.map((r) => r.contact);
}
