import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { db } from "../db";
import { hubspotAudienceImports as jobs, marketingSegments, type HubspotAudienceImport, type MarketingSegment } from "@shared/schema";
import { enqueue } from "./job-queue";
import { browseHubspotSegments as listHubspotContactLists, canonicalHubspotListId, readHubspotSegmentMembers } from "./hubspot-list-reader";
import { HUBSPOT_LIST_IMPORT_MAX, syncHubspotListSegment } from "./hubspot-list-segment-service";
import { reconcileSegmentMembership } from "./segment-membership-reconciliation";
import { contactChangeActor, setContactChangeActor } from "./contact-change-history";

const LEASE_MS = 90_000;
const pending = new Set<string>();
const error = (message: string, status = 409) => Object.assign(new Error(message), { status });
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Audience ownership is tenant-wide; marketId records origin, never a new audience scope. */
export async function getHubspotAudienceImport(tenant: string, id: string) {
  const [job] = await db.select().from(jobs).where(and(eq(jobs.tenantDomain, tenant), eq(jobs.id, id)));
  if (!job) throw error("Import not found.", 404);
  return job;
}

export async function listHubspotAudienceImports(tenant: string) {
  return db.select().from(jobs).where(eq(jobs.tenantDomain, tenant)).orderBy(desc(jobs.createdAt)).limit(25);
}

export async function createHubspotAudienceImport(input: {
  tenantDomain: string; marketId: string | null; createdBy: string; requestKey: string;
  listId: string; mode: "mirror" | "copy"; name?: string; description?: string; segmentId?: string;
}) {
  // Replay a completed request even if its source has since disappeared.
  const [previous] = await db.select().from(jobs).where(and(
    eq(jobs.tenantDomain, input.tenantDomain), eq(jobs.requestKey, input.requestKey),
  ));
  if (previous) {
    if (previous.listId !== input.listId || previous.mode !== input.mode ||
      (input.mode === "copy" && (previous.name !== input.name?.trim() || (previous.description || "") !== (input.description?.trim() || "")))) {
      throw error("This request already belongs to a different import. Start a new import.");
    }
    scheduleHubspotAudienceImport(previous);
    return previous;
  }
  const list = (await listHubspotContactLists(input.tenantDomain)).find(l => l.listId === input.listId);
  if (!list) throw error("The HubSpot segment no longer exists or is not accessible. Refresh the source choices.", 404);
  if (list.memberCount > HUBSPOT_LIST_IMPORT_MAX) throw error(`This source exceeds the supported import size (${HUBSPOT_LIST_IMPORT_MAX} contacts). Split it in HubSpot first.`, 422);
  const job = await db.transaction(async tx => {
    // Short database-only lock covers mirror coalescing and copy request replay.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.tenantDomain + ":hubspot-audience-import"},0))`);
    const [existing] = await tx.select().from(jobs).where(and(eq(jobs.tenantDomain, input.tenantDomain),
      or(eq(jobs.requestKey, input.requestKey), input.mode === "mirror" ? and(eq(jobs.listId, input.listId),
        eq(jobs.mode, "mirror"), inArray(jobs.status, ["queued", "running"])) : undefined)));
    if (existing) {
      if (existing.requestKey === input.requestKey && (existing.listId !== input.listId || existing.mode !== input.mode ||
        (input.mode === "copy" && (existing.name !== input.name?.trim() || (existing.description || "") !== (input.description?.trim() || ""))))) {
        throw error("This request already belongs to a different import. Start a new import.");
      }
      return existing;
    }
    const [inserted] = await tx.insert(jobs).values({
      tenantDomain: input.tenantDomain, marketId: input.marketId, requestKey: input.requestKey,
      listId: list.listId, listName: list.name, mode: input.mode,
      name: input.mode === "copy" ? input.name!.trim() : `HubSpot: ${list.name}`,
      description: input.description?.trim() || null, segmentId: input.segmentId || null,
      total: list.memberCount, createdBy: input.createdBy,
    }).returning();
    return inserted;
  });
  scheduleHubspotAudienceImport(job);
  return job;
}

export async function retryHubspotAudienceImport(tenant: string, id: string) {
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${tenant + ":hubspot-audience-import"},0))`);
    const [job] = await tx.select().from(jobs).where(and(eq(jobs.tenantDomain, tenant), eq(jobs.id, id))).for("update");
    if (!job) throw error("Import not found.", 404);
    if (job.status !== "failed") { scheduleHubspotAudienceImport(job); return job; }
    if (job.mode === "mirror") {
      const [active] = await tx.select().from(jobs).where(and(eq(jobs.tenantDomain, tenant),
        eq(jobs.listId, job.listId), eq(jobs.mode, "mirror"), inArray(jobs.status, ["queued", "running"])));
      if (active) return active;
    }
    const [retried] = await tx.update(jobs).set({ status: "queued", error: null, claimToken: null, leaseUntil: null, updatedAt: new Date() })
      .where(eq(jobs.id, id)).returning();
    // Enqueue after transaction commits (otherwise the worker can miss queued state).
    return retried;
  }).then(job => { scheduleHubspotAudienceImport(job); return job; });
}

export async function runHubspotAudienceImport(job: HubspotAudienceImport) {
  const token = randomUUID();
  const [claimed] = await db.update(jobs).set({
    status: "running", claimToken: token, leaseUntil: new Date(Date.now() + LEASE_MS),
    created: 0, updated: 0, skipped: 0, failed: 0, processed: 0, error: null, updatedAt: new Date(),
  }).where(and(eq(jobs.id, job.id), eq(jobs.tenantDomain, job.tenantDomain), eq(jobs.status, "queued"))).returning();
  if (!claimed) return;
  const claimWhere = and(eq(jobs.id, job.id), eq(jobs.tenantDomain, job.tenantDomain),
    eq(jobs.claimToken, token), eq(jobs.status, "running"));
  const checkClaim = async (tx: Tx) => {
    // Row lock prevents recovery/retry from stealing this attempt during a write.
    const [current] = await tx.select().from(jobs).where(claimWhere).for("update");
    if (!current || !current.leaseUntil || current.leaseUntil.getTime() <= Date.now()) throw error("Import attempt expired. Retry the import.");
  };
  const heartbeat = setInterval(() => {
    db.update(jobs).set({ leaseUntil: new Date(Date.now() + LEASE_MS), updatedAt: new Date() })
      .where(claimWhere).catch(err => console.warn("[HubSpot Import] Heartbeat failed:", err.message));
  }, 20_000);
  heartbeat.unref();
  try {
    // Validate ownership again in the worker, including after server recovery.
    const list = (await listHubspotContactLists(job.tenantDomain)).find(l => l.listId === job.listId);
    if (!list) throw error("Source segment was removed or access was lost. Refresh sources and choose an accessible HubSpot segment.", 404);
    if (list.memberCount > HUBSPOT_LIST_IMPORT_MAX) throw error("Source is too large. Split the segment in HubSpot and import again.", 422);
    const actor = job.mode === "copy" ? await contactChangeActor(job.createdBy) : undefined;
    // Resolve existing legacy mirrors outside database locks. ID namespaces differ.
    const mirrors = job.mode === "mirror" ? await db.select().from(marketingSegments).where(and(
      eq(marketingSegments.tenantDomain, job.tenantDomain), eq(marketingSegments.source, "hubspot_list"),
    )) : [];
    let existingMirrorId: string | undefined;
    for (const mirror of mirrors) {
      if (!mirror.hubspotListId) continue;
      try {
        if (await canonicalHubspotListId(job.tenantDomain, mirror.hubspotListId) === job.listId) {
          existingMirrorId = mirror.id; break;
        }
      } catch {
        // An unrelated removed source does not block this import.
        if (mirror.id === job.segmentId) throw error("This audience's source is no longer accessible.");
      }
    }
    // No destination is exposed until a complete provider scan and all upserts succeed.
    await syncHubspotListSegment({
      id: job.segmentId || job.id, tenantDomain: job.tenantDomain, source: "hubspot_list",
      hubspotListId: job.listId, name: job.name,
    } as MarketingSegment, {
      readMembers: (tenant, listId, max) => readHubspotSegmentMembers(tenant, listId, max, () => db.transaction(checkClaim)),
      checkClaim,
      progress: async counts => {
        const changed = await db.update(jobs).set({ ...counts, updatedAt: new Date() }).where(claimWhere).returning({ id: jobs.id });
        if (!changed.length) throw error("Import attempt is no longer active.");
      },
      finalize: async (tx, ids, counts) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${job.tenantDomain + ":hubspot-mirror:" + job.listId},0))`);
        let segment: MarketingSegment | undefined;
        if (job.mode === "mirror") {
          [segment] = await tx.select().from(marketingSegments).where(and(
            eq(marketingSegments.tenantDomain, job.tenantDomain), eq(marketingSegments.source, "hubspot_list"),
            existingMirrorId ? eq(marketingSegments.id, existingMirrorId) : eq(marketingSegments.hubspotListId, job.listId),
          )).for("update");
          if (job.segmentId && segment?.id !== job.segmentId) throw error("The destination audience changed. Start a new import.");
        }
        if (!segment) {
          [segment] = await tx.insert(marketingSegments).values({
            tenantDomain: job.tenantDomain, name: job.mode === "mirror" ? `HubSpot: ${list.name}` : job.name,
            description: job.description || `Imported from HubSpot segment "${list.name}" (${job.listId}).`,
            source: job.mode === "copy" ? "static" : "hubspot_list", ruleJson: {}, refreshIntervalMinutes: 0,
            hubspotListId: job.mode === "mirror" ? job.listId : null,
            hubspotListName: job.mode === "mirror" ? list.name : null,
            createdBy: job.createdBy, isActive: true,
          }).returning();
        }
        // Static copy is an authenticated local membership creation; mirror changes are automatic.
        await setContactChangeActor(tx, actor);
        await reconcileSegmentMembership(tx, job.tenantDomain, segment.id, ids);
        const now = new Date();
        await tx.update(marketingSegments).set({
          lastRefreshedAt: now, updatedAt: now,
          ...(job.mode === "mirror" ? { hubspotListId: job.listId, hubspotListName: list.name, lastHubspotSyncAt: now, hubspotSyncStatus: "synced", hubspotSyncError: null } : {}),
        }).where(and(eq(marketingSegments.id, segment.id), eq(marketingSegments.tenantDomain, job.tenantDomain)));
        await tx.update(jobs).set({ ...counts, segmentId: segment.id, status: "completed", claimToken: null, leaseUntil: null, updatedAt: now })
          .where(claimWhere);
      },
    });
  } catch (err: any) {
    await db.update(jobs).set({
      status: "failed", failed: 1, error: `${err?.message || "Import failed"}. No audience membership was replaced. Retry after resolving the source or connection issue.`,
      claimToken: null, leaseUntil: null, updatedAt: new Date(),
    }).where(claimWhere);
  } finally { clearInterval(heartbeat); }
}

export function scheduleHubspotAudienceImport(job: HubspotAudienceImport) {
  if (job.status !== "queued" || pending.has(job.id)) return;
  pending.add(job.id);
  enqueue("other", `hubspot-audience-import:${job.id}`, () => runHubspotAudienceImport(job), {
    timeoutMs: 60 * 60_000, maxRetries: 0, ctx: { tenantDomain: job.tenantDomain, targetId: job.id, targetName: job.name },
  }).catch(err => console.warn("[HubSpot Import] Queue failed:", err.message)).finally(() => pending.delete(job.id));
}

/** Expired workers are fenced by claim_token; only complete snapshots can finalize. */
export async function recoverHubspotAudienceImports() {
  await db.update(jobs).set({ status: "queued", claimToken: null, leaseUntil: null, updatedAt: new Date() })
    .where(and(eq(jobs.status, "running"), lt(jobs.leaseUntil, new Date())));
  const queued = await db.select().from(jobs).where(eq(jobs.status, "queued"));
  queued.forEach(scheduleHubspotAudienceImport);
}

export async function startHubspotAudienceImportRecovery() {
  await recoverHubspotAudienceImports();
  const timer = setInterval(() => { recoverHubspotAudienceImports().catch(err => console.warn("[HubSpot Import] Recovery failed:", err.message)); }, 30_000);
  timer.unref();
}
