import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const state = vi.hoisted(() => ({
  role: "Domain Admin", allowed: true, queue: [] as any[][],
  freeze: vi.fn(), edit: vi.fn(),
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
  state.freeze.mockReset().mockResolvedValue({ id: "segment", source: "static", memberCount: 2 });
  state.edit.mockReset().mockResolvedValue({ memberCount: 1 });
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
    expect(state.edit).toHaveBeenCalledWith("a.test", "segment", ["c1", "c2"], method === "post" ? "add" : "remove");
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
