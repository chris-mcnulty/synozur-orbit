import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  context: vi.fn(), feature: vi.fn(),
  getPack: vi.fn(), listPackCandidates: vi.fn(), addToPack: vi.fn(), updatePackItem: vi.fn(), reorderPack: vi.fn(), removeFromPack: vi.fn(),
}));
vi.mock("../../context", () => ({ getRequestContext: mocks.context, ContextError: class extends Error { status = 401; } }));
vi.mock("../helpers", () => ({ guardFeature: mocks.feature }));
vi.mock("../../services/outreach-collateral-service", () => ({
  getPack: mocks.getPack, listPackCandidates: mocks.listPackCandidates, addToPack: mocks.addToPack,
  updatePackItem: mocks.updatePackItem, reorderPack: mocks.reorderPack, removeFromPack: mocks.removeFromPack,
  CollateralError: class extends Error { constructor(message: string, public status = 409) { super(message); } },
}));
import { registerOutreachCollateralRoutes } from "../outreach-collateral";
import { CollateralError } from "../../services/outreach-collateral-service";

const base = "/api/sales-outreach/campaigns/camp-1/collateral";
const scope = { tenantDomain: "acme.com", marketId: "m1", campaignId: "camp-1" };
let app: ReturnType<typeof express>;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue({ tenantDomain: "acme.com", marketId: "m1", userRole: "Analyst" });
  mocks.feature.mockResolvedValue(true);
  for (const fn of [mocks.getPack, mocks.addToPack, mocks.updatePackItem, mocks.reorderPack, mocks.removeFromPack]) fn.mockResolvedValue([]);
  mocks.listPackCandidates.mockResolvedValue([]);
  app = express(); app.use(express.json()); registerOutreachCollateralRoutes(app);
});

describe("collateral pack routes", () => {
  it("scopes every call to the signed-in workspace, market and campaign", async () => {
    expect((await request(app).get(base)).status).toBe(200);
    expect(mocks.getPack).toHaveBeenCalledWith(scope);
    expect((await request(app).get(`${base}/candidates?q=finops`)).status).toBe(200);
    expect(mocks.listPackCandidates).toHaveBeenCalledWith(scope, "finops");
    expect((await request(app).post(base).send({ contentAssetId: "asset-1" })).status).toBe(201);
    expect(mocks.addToPack).toHaveBeenCalledWith(scope, { contentAssetId: "asset-1" });
    expect((await request(app).put(`${base}/order`).send({ itemIds: ["b", "a"] })).status).toBe(200);
    expect(mocks.reorderPack).toHaveBeenCalledWith(scope, ["b", "a"]);
    expect((await request(app).patch(`${base}/item-1`).send({ injectAtStep: 2, keyPoints: ["x"] })).status).toBe(200);
    expect(mocks.updatePackItem).toHaveBeenCalledWith(scope, "item-1", { injectAtStep: 2, keyPoints: ["x"] });
    expect((await request(app).delete(`${base}/item-1`)).status).toBe(200);
    expect(mocks.removeFromPack).toHaveBeenCalledWith(scope, "item-1");
  });

  it.each(["Standard User", "Consultant"])("lets %s read but not edit", async (userRole) => {
    mocks.context.mockResolvedValue({ tenantDomain: "acme.com", marketId: "m1", userRole });
    expect((await request(app).get(base)).status).toBe(200);
    expect((await request(app).post(base).send({ contentAssetId: "asset-1" })).status).toBe(403);
    expect((await request(app).delete(`${base}/item-1`)).status).toBe(403);
    expect(mocks.addToPack).not.toHaveBeenCalled();
    expect(mocks.removeFromPack).not.toHaveBeenCalled();
  });

  it("rejects unknown fields and out-of-range steps before any change", async () => {
    expect((await request(app).post(base).send({ contentAssetId: "a", fileUrl: "/objects/x" })).status).toBe(400);
    expect((await request(app).patch(`${base}/item-1`).send({ injectAtStep: 0 })).status).toBe(400);
    expect(mocks.addToPack).not.toHaveBeenCalled();
    expect(mocks.updatePackItem).not.toHaveBeenCalled();
  });

  it("returns the service's reason and status when it refuses", async () => {
    mocks.addToPack.mockRejectedValue(new CollateralError("This asset has no public link", 422));
    const res = await request(app).post(base).send({ contentAssetId: "asset-1" });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("This asset has no public link");
  });

  it("passes the active market along without blocking campaigns from other markets", async () => {
    mocks.context.mockResolvedValue({ tenantDomain: "acme.com", marketId: "default", userRole: "Analyst" });
    mocks.listPackCandidates.mockResolvedValue([{ id: "asset-vega" }]);
    const res = await request(app).get(`${base}/candidates`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: "asset-vega" }]);
    expect(mocks.listPackCandidates).toHaveBeenCalledWith({ ...scope, marketId: "default" }, undefined);
    expect((await request(app).post(base).send({ contentAssetId: "asset-vega" })).status).toBe(201);
  });

  it("returns not found for a campaign outside the workspace", async () => {
    mocks.listPackCandidates.mockRejectedValue(new CollateralError("Campaign not found.", 404));
    const res = await request(app).get(`${base}/candidates`);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Campaign not found.");
  });

  it("does nothing when the plan lacks Sales Outreach", async () => {
    // Like guardFeature: it answers the request itself, then returns false.
    mocks.feature.mockImplementation(async (_req: unknown, res: any) => { res.status(403).json({ upgradeRequired: true }); return false; });
    expect((await request(app).get(base)).status).toBe(403);
    expect(mocks.getPack).not.toHaveBeenCalled();
  });
});
