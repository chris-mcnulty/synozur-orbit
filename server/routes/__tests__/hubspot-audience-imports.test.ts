import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { PgDialect } from "drizzle-orm/pg-core";
const mocks = vi.hoisted(() => ({
  role: "Domain Admin", session: true, connected: true, allowed: true, rows: [] as any[], where: null as any,
  create: vi.fn(), list: vi.fn(), get: vi.fn(), retry: vi.fn(), browse: vi.fn(), feature: vi.fn(),
}));
vi.mock("../../db", () => ({ db: { select: () => ({ from: () => ({ where: (w: unknown) => { mocks.where = w; return Promise.resolve(mocks.rows); } }) }) } }));
vi.mock("../../context", () => ({ getRequestContext: vi.fn(async () => ({ tenantDomain: "tenant.test", marketId: "market-a" })) }));
vi.mock("../../storage", () => ({ storage: {
  getUser: vi.fn(async () => ({ id: "operator", role: mocks.role })),
  getTenantByDomain: vi.fn(async () => ({ plan: "enterprise" })),
  getHubspotConnection: vi.fn(async () => mocks.connected ? { id: "connection" } : null),
} }));
vi.mock("../../services/plan-policy", () => ({ checkFeatureAccessAsync: (...args: any[]) => { mocks.feature(...args); return { allowed: mocks.allowed }; } }));
vi.mock("../../services/hubspot-list-reader", () => ({ browseHubspotSegments: mocks.browse, canonicalHubspotListId: vi.fn(async (_tenant, id) => id) }));
vi.mock("../../services/hubspot-audience-import-service", () => ({
  createHubspotAudienceImport: mocks.create, listHubspotAudienceImports: mocks.list, getHubspotAudienceImport: mocks.get, retryHubspotAudienceImport: mocks.retry,
}));
import { registerHubspotAudienceImportRoutes } from "../hubspot-audience-imports";
const root = "/api/marketing-segments";
const job = { id: "job-1", status: "queued", listId: "v3:12", mode: "copy", segmentId: null,
  claimToken: "private-claim", requestKey: "private-key", leaseUntil: new Date(), createdBy: "operator" };
const input = { listId: "v3:12", mode: "copy", name: "Editable audience", description: "Notes", requestKey: "9940a9b3-fb97-4fd7-b30e-56949b8c367a" };
function app() {
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.session = mocks.session ? { userId: "operator" } : {}; next(); });
  registerHubspotAudienceImportRoutes(app); return app;
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.role = "Domain Admin"; mocks.session = true; mocks.connected = true; mocks.allowed = true; mocks.rows = []; mocks.where = null;
  mocks.create.mockResolvedValue(job); mocks.list.mockResolvedValue([job]); mocks.get.mockResolvedValue(job);
  mocks.retry.mockResolvedValue(job); mocks.browse.mockResolvedValue([{ listId: "v3:12", name: "Source", memberCount: 5 }]);
});
describe("Contacts HubSpot import authorization and routing", () => {
  it("has a disconnected state without contacting HubSpot", async () => {
    mocks.connected = false;
    const response = await request(app()).get(`${root}/hubspot/sources`);
    expect(response.body).toEqual({ connected: false, lists: [] }); expect(mocks.browse).not.toHaveBeenCalled();
  });
  it("browses sources with marketingContacts and HubSpot gates, never an email send permission", async () => {
    const response = await request(app()).get(`${root}/hubspot/sources`);
    expect(response.body.lists[0].memberCount).toBe(5);
    expect(mocks.feature.mock.calls.map(c => c[1])).toEqual(["marketingContacts", "hubspotIntegration"]);
  });
  it.each(["copy", "mirror"])("queues %s using trusted tenant/market/actor and strips private job fields", async mode => {
    const response = await request(app()).post(`${root}/hubspot/imports`).send({ ...input, mode });
    expect(response.status).toBe(202);
    expect(mocks.create).toHaveBeenCalledWith({ ...input, mode, tenantDomain: "tenant.test", marketId: "market-a", createdBy: "operator" });
    expect(response.body).not.toHaveProperty("claimToken"); expect(response.body).not.toHaveProperty("requestKey");
  });
  it.each(["Standard User", "Analyst", "Consultant"])("does not allow %s to create or retry imports", async role => {
    mocks.role = role;
    expect((await request(app()).post(`${root}/hubspot/imports`).send(input)).status).toBe(403);
    expect((await request(app()).post(`${root}/hubspot/imports/job-1/retry`)).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.retry).not.toHaveBeenCalled();
  });
  it("rejects unauthenticated and feature-denied requests", async () => {
    mocks.session = false; expect((await request(app()).get(`${root}/hubspot/sources`)).status).toBe(401);
    mocks.session = true; mocks.allowed = false; expect((await request(app()).post(`${root}/hubspot/imports`).send(input)).status).toBe(403);
  });
  it.each([
    { ...input, mode: "copy", name: "" }, { ...input, requestKey: "bad" }, { ...input, mode: "dynamic" },
    { ...input, tenantDomain: "foreign.test" }, { ...input, mode: "copy", name: "x".repeat(121) },
    { ...input, description: "x".repeat(2001) }, { ...input, listId: "12" },
  ])("rejects invalid or client-controlled ownership", async value => {
    expect((await request(app()).post(`${root}/hubspot/imports`).send(value)).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("scopes status and retry to the authenticated tenant", async () => {
    await request(app()).get(`${root}/hubspot/imports/job-1`);
    await request(app()).post(`${root}/hubspot/imports/job-1/retry`);
    expect(mocks.get).toHaveBeenCalledWith("tenant.test", "job-1"); expect(mocks.retry).toHaveBeenCalledWith("tenant.test", "job-1");
  });
  it("does not re-sync missing, foreign or static audiences", async () => {
    expect((await request(app()).post(`${root}/foreign/hubspot-import`)).status).toBe(404);
    expect(new PgDialect().sqlToQuery(mocks.where).params).toContain("tenant.test");
    mocks.rows = [{ id: "static", source: "static" }];
    expect((await request(app()).post(`${root}/static/hubspot-import`)).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("re-syncs a tenant-owned mirror without allowing source overrides", async () => {
    mocks.rows = [{ id: "mirror", source: "hubspot_list", hubspotListId: "v3:12" }];
    expect((await request(app()).post(`${root}/mirror/hubspot-import`).send({ listId: "foreign" })).status).toBe(202);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ segmentId: "mirror", listId: "v3:12", mode: "mirror" }));
  });
  it("shows actionable source failures rather than claiming success", async () => {
    mocks.create.mockRejectedValue(Object.assign(new Error("Source removed. Refresh source choices."), { status: 404 }));
    const response = await request(app()).post(`${root}/hubspot/imports`).send(input);
    expect(response.status).toBe(404); expect(response.body.error).toContain("Refresh");
  });
});
