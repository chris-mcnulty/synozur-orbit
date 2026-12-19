import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const state = vi.hoisted(() => ({
  userRole: "Domain Admin",
  tenant: {
    id: "tenant-1",
    domain: "acme.test",
    name: "Acme Co",
    plan: "enterprise",
    mailingAddress: "123 Main St",
    socialPostingJitterEnabled: true,
    engagementWindowDays: 180,
    engagementMinDelivered: 5,
    defaultExcludeUnengaged: false,
    defaultMarketingContactsOnly: false,
  } as Record<string, any>,
}));

vi.mock("../../storage", () => ({
  storage: {
    getUser: async () => ({
      id: "user-1",
      email: "admin@acme.test",
      name: "Admin User",
      role: state.userRole,
    }),
    getTenant: async () => state.tenant,
    getTenantByDomain: async () => state.tenant,
    updateTenant: async (_id: string, data: Record<string, any>) => {
      state.tenant = { ...state.tenant, ...data };
      return state.tenant;
    },
  },
}));

vi.mock("../../context", () => ({
  getRequestContext: async () => ({
    tenantId: "tenant-1",
    tenantDomain: "acme.test",
    userId: "user-1",
    userRole: state.userRole,
  }),
  getActiveTenantId: () => "tenant-1",
  ContextError: class ContextError extends Error {
    status: number;
    constructor(msg: string, status = 400) {
      super(msg);
      this.status = status;
    }
  },
}));

vi.mock("../../services/plan-policy", () => ({
  getPlanFeatures: () => ({ competitorLimit: 10, analysisLimit: 20 }),
  getPlanFeaturesAsync: async () => ({ competitorLimit: 10, analysisLimit: 20 }),
  getTenantCompetitorCount: async () => 0,
  getMonthlyAnalysisCount: async () => 0,
  MANUAL_ACTION_KEYS: [],
  resolveEffectivePlan: (t: any) => t.plan,
}));

vi.mock("../../services/manual-action-quota", () => ({
  getManualActionUsageSummary: async () => [],
  grantManualActionBonus: async () => undefined,
}));

vi.mock("../../services/platform-credentials-service", () => ({
  isLinkedInDirectPublishEnabled: () => false,
}));

import { registerTenantAdminRoutes } from "../tenant-admin";

function createApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).session = { userId: "user-1" };
    next();
  });
  registerTenantAdminRoutes(app);
  return app;
}

describe("tenant engagement settings routes (/api/tenant/settings and /api/tenant/info)", () => {
  beforeEach(() => {
    state.userRole = "Domain Admin";
    state.tenant = {
      id: "tenant-1",
      domain: "acme.test",
      name: "Acme Co",
      plan: "enterprise",
      mailingAddress: "123 Main St",
      socialPostingJitterEnabled: true,
      engagementWindowDays: 180,
      engagementMinDelivered: 5,
      defaultExcludeUnengaged: false,
      defaultMarketingContactsOnly: false,
    };
  });

  it("saves custom engagement thresholds and default toggles and exposes them on /api/tenant/info", async () => {
    const app = createApp();

    const patchRes = await request(app)
      .patch("/api/tenant/settings")
      .send({
        engagementWindowDays: 90,
        engagementMinDelivered: 3,
        defaultExcludeUnengaged: true,
        defaultMarketingContactsOnly: true,
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body).toMatchObject({
      engagementWindowDays: 90,
      engagementMinDelivered: 3,
      defaultExcludeUnengaged: true,
      defaultMarketingContactsOnly: true,
    });

    const infoRes = await request(app).get("/api/tenant/info");
    expect(infoRes.status).toBe(200);
    expect(infoRes.body).toMatchObject({
      engagementWindowDays: 90,
      engagementMinDelivered: 3,
      defaultExcludeUnengaged: true,
      defaultMarketingContactsOnly: true,
    });
  });

  it("rejects out-of-range thresholds and non-admin updates", async () => {
    const app = createApp();

    const badWindow = await request(app)
      .patch("/api/tenant/settings")
      .send({ engagementWindowDays: 0 });
    expect(badWindow.status).toBe(400);

    const tooLargeWindow = await request(app)
      .patch("/api/tenant/settings")
      .send({ engagementWindowDays: 1000 });
    expect(tooLargeWindow.status).toBe(400);

    const badMin = await request(app)
      .patch("/api/tenant/settings")
      .send({ engagementMinDelivered: 101 });
    expect(badMin.status).toBe(400);

    const badToggle = await request(app)
      .patch("/api/tenant/settings")
      .send({ defaultExcludeUnengaged: "yes" });
    expect(badToggle.status).toBe(400);

    state.userRole = "Standard User";
    const forbidden = await request(app)
      .patch("/api/tenant/settings")
      .send({ engagementWindowDays: 60 });
    expect(forbidden.status).toBe(403);
  });
});
