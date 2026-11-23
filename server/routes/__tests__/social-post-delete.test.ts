import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const state = vi.hoisted(() => ({
  remove: vi.fn(),
  allowed: true,
  campaign: { id: "campaign-a" } as { id: string } | null,
}));
vi.mock("../../db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => state.campaign ? [state.campaign] : [],
      }),
    }),
  },
}));
vi.mock("../../context", () => ({
  getRequestContext: async () => ({ tenantDomain: "tenant-a", userId: "operator" }),
}));
vi.mock("../../storage", () => ({
  storage: { getTenantByDomain: async () => ({ plan: "enterprise" }) },
}));
vi.mock("../../services/plan-policy", () => ({
  checkFeatureAccessAsync: async () => ({ allowed: state.allowed, reason: "Forbidden" }),
}));
vi.mock("../helpers", () => ({
  guardFeature: async (_req: any, res: any) => {
    if (!state.allowed) res.status(403).json({ error: "Forbidden" });
    return state.allowed;
  },
  guardManualAction: vi.fn(),
  denyReadOnly: vi.fn(),
}));
vi.mock("../../services/delete-social-post", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../services/delete-social-post")>(),
  deleteSocialPost: state.remove,
}));

import { registerMarketingPostsRoutes } from "../marketing-posts";
import { registerSaturnMarketingRoutes } from "../marketing-saturn";
import { POST_DELETE_PUBLISH_CONFLICT } from "../../services/delete-social-post";

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as any).session = { userId: "operator" };
  next();
});
registerMarketingPostsRoutes(app);
registerSaturnMarketingRoutes(app);

beforeEach(() => {
  state.allowed = true;
  state.campaign = { id: "campaign-a" };
  state.remove.mockReset().mockResolvedValue("deleted");
});

describe.each([
  ["/api/generated-posts/post-a", { archiveWrappedLinks: true }],
  ["/api/campaigns/campaign-a/generated-posts/post-a", { campaignId: "campaign-a" }],
])("DELETE %s", (url, options) => {
  it("returns 204 only for a confirmed deletion, with the authorized scope", async () => {
    await request(app).delete(url).expect(204);
    expect(state.remove).toHaveBeenCalledWith("tenant-a", "post-a", options);
  });
  it("returns a clear 409 for a claimed post", async () => {
    state.remove.mockResolvedValue("publishing");
    const res = await request(app).delete(url).expect(409);
    expect(res.body.error).toBe(POST_DELETE_PUBLISH_CONFLICT);
  });
  it("returns 404 for absent or out-of-scope posts", async () => {
    state.remove.mockResolvedValue("not_found");
    await request(app).delete(url).expect(404);
  });
  it("does not delete when the feature gate denies access", async () => {
    state.allowed = false;
    await request(app).delete(url).expect(403);
    expect(state.remove).not.toHaveBeenCalled();
  });
});

it("does not delete through an absent or out-of-tenant campaign", async () => {
  state.campaign = null;
  await request(app).delete("/api/campaigns/campaign-a/generated-posts/post-a").expect(404);
  expect(state.remove).not.toHaveBeenCalled();
});
