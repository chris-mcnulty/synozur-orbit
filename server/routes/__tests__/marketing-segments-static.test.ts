import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const state = vi.hoisted(() => ({
  role: "Domain Admin", allowed: true, queue: [] as any[][],
  freeze: vi.fn(), edit: vi.fn(),
  writes: [] as Array<{ table: any; values?: any; where?: any }>,
}));
vi.mock("../../db", () => ({
  db: {
    select: () => {
      const chain: any = {
        from: () => chain, where: () => chain, innerJoin: () => chain, orderBy: () => chain,
        limit: () => chain, offset: () => chain, groupBy: () => chain,
        then: (resolve: any) => Promise.resolve(state.queue.shift() ?? []).then(resolve),
      };
      return chain;
    },
    update: (table: any) => ({
      set: (values: any) => ({
        where: (where: any) => {
          state.writes.push({ table, values, where });
          return { returning: async () => state.queue.shift() ?? [] };
        },
      }),
    }),
    delete: (table: any) => ({
      where: (where: any) => {
        state.writes.push({ table, where });
        return { returning: async () => state.queue.shift() ?? [] };
      },
    }),
  },
}));
vi.mock("../../context", () => ({
  getRequestContext: vi.fn().mockResolvedValue({ tenantDomain: "a.test", marketId: null }),
}));
vi.mock("../../storage", () => ({
  storage: {
    getTenantByDomain: vi.fn().mockResolvedValue({ plan: "enterprise" }),
    getUser: async () => ({ role: state.role }),
  },
}));
vi.mock("../../services/plan-policy", () => ({
  checkFeatureAccessAsync: async () => ({ allowed: state.allowed }),
}));
vi.mock("../../services/segment-evaluation-service", () => ({
  refreshSegmentMembership: vi.fn(), previewSegmentCount: vi.fn(), getSegmentMemberEmails: vi.fn(),
}));
vi.mock("../../services/hubspot-service", () => ({ syncSegmentToHubSpotList: vi.fn() }));
vi.mock("../../services/static-segment-service", () => ({
  freezeSegment: state.freeze, editStaticSegmentMembers: state.edit,
}));
import { registerMarketingSegmentsRoutes } from "../marketing-segments";
function app(signedIn = true) {
  const application = express();
  application.use(express.json());
  application.use((req: any, _res, next) => { req.session = signedIn ? { userId: "admin" } : {}; next(); });
  registerMarketingSegmentsRoutes(application);
  return application;
}
beforeEach(() => {
  state.role = "Domain Admin";
  state.allowed = true;
  state.queue = [];
  state.writes = [];
  state.freeze.mockReset().mockResolvedValue({ id: "segment", source: "static", memberCount: 2 });
  state.edit.mockReset().mockResolvedValue({ memberCount: 1 });
});

describe("audience rename and deletion", () => {
  it.each(["rules", "static"])("renames %s audiences without changing membership or permission", async source => {
    state.queue = [[{ id: "segment", source }], [{ id: "segment", source, name: "New name" }], [{ memberCount: 2 }]];
    const response = await request(app()).patch("/api/marketing-segments/segment").send({ name: "  New name  ", tenantDomain: "other.test" });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ name: "New name", memberCount: 2 });
    expect(state.writes).toHaveLength(1);
    expect(getTableName(state.writes[0].table)).toBe("marketing_segments");
    expect(state.writes[0].values).toEqual({ name: "New name", updatedAt: expect.any(Date) });
    expect(state.freeze).not.toHaveBeenCalled();
    expect(state.edit).not.toHaveBeenCalled();
  });
  it.each(["", "   ", 13, null, "x".repeat(201)])("rejects invalid renamed names: %j", async name => {
    state.queue = [[{ id: "segment", source: "static" }]];
    expect((await request(app()).patch("/api/marketing-segments/segment").send({ name })).status).toBe(400);
    expect(state.writes).toHaveLength(0);
  });
  it.each(["patch", "delete"] as const)("keeps HubSpot-owned audiences read-only on %s", async method => {
    state.queue = [[{ id: "segment", source: "hubspot_list" }]];
    const result = await request(app())[method]("/api/marketing-segments/segment").send({ name: "Renamed" });
    expect(result.status).toBe(409);
    expect(result.body.error).toContain("HubSpot");
    expect(state.writes).toHaveLength(0);
  });
  it.each(["patch", "delete"] as const)("requires admin access and a tenant-owned audience for %s", async method => {
    expect((await request(app(false))[method]("/api/marketing-segments/segment").send({ name: "New" })).status).toBe(401);
    state.role = "Standard User";
    expect((await request(app())[method]("/api/marketing-segments/segment").send({ name: "New" })).status).toBe(403);
    state.role = "Domain Admin";
    state.queue = [[]];
    expect((await request(app())[method]("/api/marketing-segments/foreign").send({ name: "New" })).status).toBe(404);
    expect(state.writes).toHaveLength(0);
  });
  it("refuses deletion while a scheduled or active send references the audience", async () => {
    state.queue = [[{ id: "segment", source: "static" }], [{ id: "queued-send" }]];
    expect((await request(app()).delete("/api/marketing-segments/segment")).status).toBe(409);
    expect(state.writes).toHaveLength(0);
  });
  it("deletes only the audience, retaining contacts and subscriptions", async () => {
    state.queue = [[{ id: "segment", source: "static" }], [], [{ id: "segment" }]];
    expect((await request(app()).delete("/api/marketing-segments/segment")).status).toBe(204);
    expect(state.writes).toHaveLength(1);
    expect(getTableName(state.writes[0].table)).toBe("marketing_segments");
    const condition = new PgDialect().sqlToQuery(state.writes[0].where);
    expect(condition.params).toContain("a.test");
    expect(condition.sql).toContain("marketing_segment_id");
    expect(condition.sql).toContain("ab_holdback");
    expect(condition.sql).not.toContain('"email_sends"."segment_id"');
  });
  it("reports a conflict when a send starts before deletion completes", async () => {
    state.queue = [[{ id: "segment", source: "static" }], [], []];
    expect((await request(app()).delete("/api/marketing-segments/segment")).status).toBe(409);
  });
});
describe("static audience write routes", () => {
  it("requires authentication and admin authorization for conversion and membership edits", async () => {
    expect((await request(app(false)).post("/api/marketing-segments/segment/freeze")).status).toBe(401);
    state.role = "Standard User";
    expect((await request(app()).post("/api/marketing-segments/segment/freeze")).status).toBe(403);
    expect((await request(app()).delete("/api/marketing-segments/segment/members").send({ contactIds: ["c1"] })).status).toBe(403);
    expect(state.freeze).not.toHaveBeenCalled();
    expect(state.edit).not.toHaveBeenCalled();
  });
  it("retains feature gating", async () => {
    state.allowed = false;
    expect((await request(app()).post("/api/marketing-segments/segment/freeze")).status).toBe(403);
    expect(state.freeze).not.toHaveBeenCalled();
  });
  it("passes only the authenticated tenant to conversion", async () => {
    const response = await request(app()).post("/api/marketing-segments/segment/freeze").send({ tenantDomain: "b.test" });
    expect(response.status).toBe(200);
    expect(state.freeze).toHaveBeenCalledWith("a.test", "segment");
    expect(response.body).toMatchObject({ source: "static", memberCount: 2 });
  });
  it.each(["post", "delete"] as const)("deduplicates selected members for %s", async method => {
    const response = await request(app())[method]("/api/marketing-segments/segment/members")
      .send({ contactIds: ["c1", "c1", "c2"], tenantDomain: "b.test" });
    expect(response.status).toBe(200);
    expect(state.edit).toHaveBeenCalledWith("a.test", "segment", ["c1", "c2"], method === "post" ? "add" : "remove", { id: "admin", name: "Workspace member" });
  });
  it.each([[], [""], Array.from({ length: 501 }, (_, i) => `c${i}`)])("rejects invalid selections without editing membership", async contactIds => {
    const response = await request(app()).post("/api/marketing-segments/segment/members").send({ contactIds });
    expect(response.status).toBe(400);
    expect(state.edit).not.toHaveBeenCalled();
  });
  it("preserves conflict and missing-audience errors", async () => {
    state.freeze.mockRejectedValueOnce(Object.assign(new Error("Segment not found"), { status: 404 }));
    expect((await request(app()).post("/api/marketing-segments/foreign/freeze")).status).toBe(404);
    state.edit.mockRejectedValueOnce(Object.assign(new Error("Convert to static first"), { status: 409 }));
    expect((await request(app()).post("/api/marketing-segments/dynamic/members").send({ contactIds: ["c1"] })).status).toBe(409);
  });
});
