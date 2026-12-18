import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { HUBSPOT_OAUTH_SCOPES, type HubspotConnection } from "@shared/schema";

const m = vi.hoisted(() => ({
  connection: null as HubspotConnection | null,
}));

vi.mock("../../storage", () => ({
  storage: {
    getUser: async () => ({
      id: "admin-1",
      email: "admin@acme.test",
      role: "Domain Admin",
    }),
    getTenantByDomain: async () => ({
      domain: "acme.test",
      plan: "enterprise",
    }),
    getHubspotConnection: async () => m.connection,
  },
}));

vi.mock("../../services/plan-policy", () => ({
  isFeatureEnabledAsync: async () => true,
  normalizePlanName: (plan: string) => plan.toLowerCase(),
}));

vi.mock("../../db", () => ({ db: {} }));
vi.mock("../../replit_integrations/object_storage/objectStorage", () => ({
  objectStorageClient: {},
  ObjectStorageService: class {},
}));

import { registerIntegrationRoutes } from "../integrations";

function makeConnection(scopes: string[]): HubspotConnection {
  return {
    id: "conn-1",
    tenantDomain: "acme.test",
    hubspotPortalId: "12345",
    hubspotPortalName: "Acme Portal",
    accessTokenEncrypted: "enc-access",
    refreshTokenEncrypted: "enc-refresh",
    expiresAt: new Date(Date.now() + 3600_000),
    scopes,
    autoPushEnabled: false,
    autoCreateHubspotContacts: false,
    defaultSubscriptionId: null,
    defaultOwnerId: null,
    activeProspectSuppressionDefault: null,
    connectedByUserId: "admin-1",
    connectedAt: new Date(),
    lastSyncAt: null,
    lastSyncError: null,
    lastSyncStats: null,
    updatedAt: new Date(),
  } as unknown as HubspotConnection;
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).session = { userId: "admin-1" };
    next();
  });
  registerIntegrationRoutes(app);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.connection = null;
});

describe("GET /api/integrations/hubspot/status scope readiness", () => {
  it("returns needsReauth: false when connected with HUBSPOT_OAUTH_SCOPES (without marketing-email)", async () => {
    m.connection = makeConnection([...HUBSPOT_OAUTH_SCOPES]);

    const res = await request(buildApp()).get("/api/integrations/hubspot/status");

    expect(res.status).toBe(200);
    expect(res.body.connected).toBe(true);
    expect(res.body.needsReauth).toBe(false);
    expect(res.body.connection.emailSyncReady).toBe(true);
    expect(res.body.connection.marketingEmailScopesReady).toBe(false);
  });

  it("returns needsReauth: false for legacy connections granted communication_preferences.write", async () => {
    m.connection = makeConnection([
      "oauth",
      "crm.objects.contacts.read",
      "communication_preferences.read",
      "communication_preferences.write",
      "timeline",
    ]);

    const res = await request(buildApp()).get("/api/integrations/hubspot/status");

    expect(res.status).toBe(200);
    expect(res.body.needsReauth).toBe(false);
    expect(res.body.connection.emailSyncReady).toBe(true);
    expect(res.body.connection.marketingEmailScopesReady).toBe(false);
  });

  it("returns needsReauth: true when required email-sync scopes are missing", async () => {
    m.connection = makeConnection([
      "oauth",
      "crm.objects.contacts.read",
      "crm.objects.contacts.write",
    ]);

    const res = await request(buildApp()).get("/api/integrations/hubspot/status");

    expect(res.status).toBe(200);
    expect(res.body.connected).toBe(true);
    expect(res.body.needsReauth).toBe(true);
    expect(res.body.connection.emailSyncReady).toBe(false);
  });

  it("returns needsReauth: false when HubSpot is not connected", async () => {
    m.connection = null;

    const res = await request(buildApp()).get("/api/integrations/hubspot/status");

    expect(res.status).toBe(200);
    expect(res.body.connected).toBe(false);
    expect(res.body.needsReauth).toBe(false);
    expect(res.body.connection).toBeNull();
  });
});
