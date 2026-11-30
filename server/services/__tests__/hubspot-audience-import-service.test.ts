import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
const state = vi.hoisted(() => ({
  selects: [] as any[][], updates: [] as any[][], inserts: [] as any[][],
  writes: [] as any[], conditions: [] as any[], locks: [] as any[],
  sources: vi.fn(), sync: vi.fn(), enqueue: vi.fn(), reconcile: vi.fn(), actor: vi.fn(),
}));
vi.mock("../../db", () => {
  const terminal = (queue: any[][], where?: any) => {
    if (where) state.conditions.push(where);
    let result: any[] | undefined;
    const resolve = () => result ??= queue.shift() ?? [];
    const t: any = { then: (f: any, r: any) => Promise.resolve(resolve()).then(f, r),
      catch: (f: any) => Promise.resolve(resolve()).catch(f), returning: () => Promise.resolve(resolve()),
      for: () => Promise.resolve(resolve()), orderBy: () => t, limit: () => Promise.resolve(resolve()) };
    return t;
  };
  const db: any = {
    select: () => ({ from: () => ({ where: (w: any) => terminal(state.selects, w) }) }),
    update: (table: any) => ({ set: (values: any) => ({ where: (w: any) => {
      state.writes.push({ table, values, where: w }); return terminal(state.updates, w);
    } }) }),
    insert: (table: any) => ({ values: (values: any) => {
      state.writes.push({ table, values }); return terminal(state.inserts);
    } }),
    execute: async (s: any) => { state.locks.push(s); },
    transaction: async (fn: any) => fn(db),
  };
  return { db };
});
vi.mock("../job-queue", () => ({ enqueue: state.enqueue }));
vi.mock("../hubspot-list-reader", () => ({
  browseHubspotSegments: state.sources, canonicalHubspotListId: vi.fn(async (_t, id) => id === "legacy-12" ? "v3:12" : id),
  readHubspotSegmentMembers: vi.fn(),
}));
vi.mock("../hubspot-list-segment-service", () => ({ HUBSPOT_LIST_IMPORT_MAX: 50000, syncHubspotListSegment: state.sync }));
vi.mock("../segment-membership-reconciliation", () => ({ reconcileSegmentMembership: state.reconcile }));
vi.mock("../contact-change-history", () => ({
  contactChangeActor: vi.fn(async () => ({ id: "operator", name: "Trusted operator" })), setContactChangeActor: state.actor,
}));
import { db } from "../../db";
import { createHubspotAudienceImport, recoverHubspotAudienceImports, retryHubspotAudienceImport, runHubspotAudienceImport, scheduleHubspotAudienceImport } from "../hubspot-audience-import-service";
const input = { tenantDomain: "tenant.test", marketId: "origin-market", createdBy: "operator",
  requestKey: "9940a9b3-fb97-4fd7-b30e-56949b8c367a", listId: "v3:12", mode: "copy" as const, name: "Local copy", description: "Notes" };
const job: any = { id: "job-copy", ...input, status: "queued", segmentId: null, listName: "Source", claimToken: null, leaseUntil: null };
const counts = { created: 2, updated: 3, skipped: 1, failed: 0, processed: 6, total: 6 };
const running = (j = job) => ({ ...j, status: "running", leaseUntil: new Date(Date.now() + 90000) });
beforeEach(() => {
  state.selects.length = 0; state.updates.length = 0; state.inserts.length = 0;
  state.writes.length = 0; state.conditions.length = 0; state.locks.length = 0;
  vi.clearAllMocks();
  state.sources.mockResolvedValue([{ listId: "v3:12", name: "Source", memberCount: 6 }]);
  state.enqueue.mockImplementation(() => Promise.resolve());
  state.sync.mockImplementation(async (_segment, hooks) => {
    await hooks.progress(counts);
    await db.transaction(async tx => {
      await hooks.checkClaim(tx);
      await hooks.finalize(tx, ["one", "two", "three", "four", "five"], counts);
    });
    return 5;
  });
});

describe("durable HubSpot import creation and replay", () => {
  it("persists a tenant-scoped copy request before queueing and uses the caller's origin market only on the job", async () => {
    state.selects.push([], []); state.inserts.push([job]);
    expect(await createHubspotAudienceImport(input)).toEqual(job);
    expect(getTableName(state.writes[0].table)).toBe("hubspot_audience_imports");
    expect(state.writes[0].values).toMatchObject({ mode: "copy", marketId: "origin-market", tenantDomain: "tenant.test", name: "Local copy" });
    expect(state.enqueue).toHaveBeenCalledTimes(1);
  });
  it("replays a completed copy idempotently even when its source has since been removed", async () => {
    state.selects.push([{ ...job, status: "completed", segmentId: "audience" }]);
    expect((await createHubspotAudienceImport(input)).segmentId).toBe("audience");
    expect(state.sources).not.toHaveBeenCalled(); expect(state.writes).toHaveLength(0); expect(state.enqueue).not.toHaveBeenCalled();
  });
  it("rejects reusing a key for a different payload", async () => {
    state.selects.push([{ ...job, name: "Different copy" }]);
    await expect(createHubspotAudienceImport(input)).rejects.toMatchObject({ status: 409 });
    expect(state.enqueue).not.toHaveBeenCalled();
  });
  it("coalesces concurrent mirror requests under a database lock", async () => {
    const mirror = { ...job, id: "mirror-job", mode: "mirror" };
    state.selects.push([], [mirror]);
    expect((await createHubspotAudienceImport({ ...input, mode: "mirror" })).id).toBe("mirror-job");
    expect(state.writes).toHaveLength(0);
    expect(new PgDialect().sqlToQuery(state.locks[0]).sql).toContain("pg_advisory_xact_lock");
    const where = new PgDialect().sqlToQuery(state.conditions[1]);
    expect(where.params).toContain("tenant.test"); expect(where.params).toContain("v3:12"); expect(where.params).toContain("running");
  });
  it("permits an explicitly new copy with a new key", async () => {
    state.selects.push([], []); state.inserts.push([{ ...job, id: "explicit-new-copy", requestKey: "new" }]);
    expect((await createHubspotAudienceImport({ ...input, requestKey: "new" })).id).toBe("explicit-new-copy");
    expect(state.writes[0].values.requestKey).toBe("new");
  });
  it.each([{ sources: [] }, { sources: [{ listId: "v3:12", name: "Too large", memberCount: 50001 }] }])("rejects removed or oversized sources before creating a job", async ({ sources }) => {
    state.selects.push([]); state.sources.mockResolvedValue(sources);
    await expect(createHubspotAudienceImport(input)).rejects.toThrow(/no longer exists|supported import size/);
    expect(state.writes).toHaveLength(0);
  });
});

describe("atomic audience finalization and worker fencing", () => {
  it("creates a static audience only after a full successful import and attributes local membership to the trusted actor", async () => {
    state.updates.push([running()], [{ id: job.id }], [], []);
    state.selects.push([running()]);
    state.inserts.push([{ id: "new-static", source: "static" }]);
    await runHubspotAudienceImport(job);
    const destination = state.writes.find(w => getTableName(w.table) === "marketing_segments" && w.values.source);
    expect(destination.values).toMatchObject({ source: "static", hubspotListId: null, refreshIntervalMinutes: 0, name: "Local copy" });
    expect(destination.values).not.toHaveProperty("marketId");
    expect(state.actor).toHaveBeenCalledWith(expect.anything(), { id: "operator", name: "Trusted operator" });
    expect(state.reconcile).toHaveBeenCalledWith(expect.anything(), "tenant.test", "new-static", ["one", "two", "three", "four", "five"]);
    expect(state.writes.at(-1).values).toMatchObject({ ...counts, status: "completed", segmentId: "new-static" });
  });
  it("reuses and upgrades an existing legacy mirror without membership replacement noise or local actor attribution", async () => {
    const mirrorJob = { ...job, mode: "mirror", segmentId: "existing-mirror" };
    const mirror = { id: "existing-mirror", source: "hubspot_list", hubspotListId: "legacy-12" };
    state.updates.push([running(mirrorJob)], [{ id: job.id }], [], []);
    state.selects.push([mirror], [running(mirrorJob)], [mirror]);
    await runHubspotAudienceImport(mirrorJob);
    expect(state.writes.filter(w => getTableName(w.table) === "marketing_segments" && w.values.source)).toHaveLength(0);
    expect(state.reconcile.mock.calls[0][2]).toBe("existing-mirror");
    expect(state.actor).toHaveBeenCalledWith(expect.anything(), undefined);
    expect(state.writes.find(w => w.values.lastHubspotSyncAt)?.values.hubspotListId).toBe("v3:12");
  });
  it("does not start duplicate or already completed workers", async () => {
    state.updates.push([]); await runHubspotAudienceImport(job);
    expect(state.sources).not.toHaveBeenCalled(); expect(state.sync).not.toHaveBeenCalled();
    const claim = new PgDialect().sqlToQuery(state.conditions[0]);
    expect(claim.params).toContain("queued"); expect(claim.params).toContain("tenant.test");
  });
  it("does not finalize or replace any audience after provider pagination failure", async () => {
    state.updates.push([running()], []); state.sync.mockRejectedValue(new Error("Pagination failed"));
    await runHubspotAudienceImport(job);
    expect(state.reconcile).not.toHaveBeenCalled();
    expect(state.writes.at(-1).values).toMatchObject({ status: "failed", failed: 1, error: expect.stringContaining("No audience membership was replaced") });
    expect(state.writes.every(w => getTableName(w.table) === "hubspot_audience_imports")).toBe(true);
  });
  it("refuses expired or stolen claims before audience writes", async () => {
    state.updates.push([running()], [{ id: job.id }], []);
    state.selects.push([{ ...running(), leaseUntil: new Date(0) }]);
    await runHubspotAudienceImport(job);
    expect(state.reconcile).not.toHaveBeenCalled();
    expect(state.writes.at(-1).values.status).toBe("failed");
  });
  it("fails safely when the source is removed between queue and execution", async () => {
    state.updates.push([running()], []); state.sources.mockResolvedValue([]);
    await runHubspotAudienceImport(job);
    expect(state.sync).not.toHaveBeenCalled(); expect(state.writes.at(-1).values.status).toBe("failed");
  });
  it("retries failed imports in place without creating a second destination", async () => {
    state.selects.push([{ ...job, status: "failed" }]); state.updates.push([{ ...job, status: "queued" }]);
    expect((await retryHubspotAudienceImport("tenant.test", job.id)).id).toBe(job.id);
    expect(state.writes).toHaveLength(1); expect(state.writes[0].values.status).toBe("queued");
  });
  it("fences expired attempts before recovering queued work", async () => {
    state.updates.push([]); state.selects.push([{ ...job, id: "recovered-job" }]);
    await recoverHubspotAudienceImports();
    expect(state.writes[0].values).toMatchObject({ status: "queued", claimToken: null });
    const predicate = new PgDialect().sqlToQuery(state.writes[0].where);
    expect(predicate.sql).toContain('"lease_until" <'); expect(predicate.params).toContain("running");
    expect(state.enqueue).toHaveBeenCalled();
  });
  it("coalesces in-memory scheduling in addition to persistent worker claims", () => {
    state.enqueue.mockImplementation(() => new Promise(() => {}));
    const queued = { ...job, id: "same-inflight" };
    scheduleHubspotAudienceImport(queued); scheduleHubspotAudienceImport(queued);
    expect(state.enqueue).toHaveBeenCalledTimes(1);
  });
});
