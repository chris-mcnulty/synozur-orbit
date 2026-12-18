/**
 * Route integration tests — Draft-level sender & audience persistence,
 * cross-tenant & mutual-exclusivity validation, and dispatch fallback/override.
 */

import { describe, it, beforeEach, vi, expect } from "vitest";
import express from "express";
import request from "supertest";
import { getTableName } from "drizzle-orm";

const state = vi.hoisted(() => ({
  store: {
    generated_emails: [] as any[],
    email_sender_identities: [] as any[],
    marketing_segments: [] as any[],
    email_recipient_lists: [] as any[],
    campaigns: [] as any[],
  } as Record<string, any[]>,
  capturedInserts: [] as any[],
  capturedUpdates: [] as any[],
  dispatchEmailSend: vi.fn(),
  dbSelectQueue: [] as Array<any[]>,
}));

vi.mock("../../db", () => {
  function makeSelect() {
    let table = "";
    const chain: any = {
      from: (tbl: any) => {
        table = getTableName(tbl);
        return chain;
      },
      where: (_cond: any) => chain,
      leftJoin: () => chain,
      innerJoin: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      then: (resolve: any, reject?: any) => {
        const next = state.dbSelectQueue.length > 0
          ? state.dbSelectQueue.shift()!
          : (state.store[table] ?? []);
        return Promise.resolve(next).then(resolve, reject);
      },
    };
    return chain;
  }

  function makeInsert() {
    let payload: any;
    return {
      values: (v: any) => {
        payload = v;
        state.capturedInserts.push(v);
        return {
          returning: () => Promise.resolve([{ ...payload }]),
        };
      },
    };
  }

  function makeUpdate() {
    let payload: any;
    return {
      set: (v: any) => {
        payload = v;
        state.capturedUpdates.push(v);
        return {
          where: () => ({
            returning: () => Promise.resolve([{ id: "email-1", ...payload }]),
          }),
        };
      },
    };
  }

  const db: any = {
    select: makeSelect,
    insert: makeInsert,
    update: makeUpdate,
    delete: () => ({ where: () => Promise.resolve([]) }),
    transaction: async (fn: any) => fn(db),
  };
  return { db };
});

vi.mock("../../context", () => ({
  getRequestContext: vi.fn().mockResolvedValue({
    tenantDomain: "acme.example.com",
    marketId: "market-1",
    userId: "user-1",
    userRole: "Domain Admin",
  }),
  ContextError: class ContextError extends Error {
    status: number;
    constructor(msg: string, status = 403) { super(msg); this.status = status; }
  },
}));

vi.mock("../../services/plan-policy", () => ({
  checkFeatureAccessAsync: vi.fn().mockResolvedValue({ allowed: true }),
}));

vi.mock("../../storage", () => ({
  storage: { getTenantByDomain: vi.fn().mockResolvedValue({ plan: "enterprise" }) },
}));

vi.mock("../../services/ai-provider", () => ({ completeForFeature: vi.fn() }));
vi.mock("../../services/content-extraction", () => ({
  extractContentFromUrl: vi.fn(),
  generateContentSummary: vi.fn(),
  loadGroundingContext: vi.fn().mockResolvedValue(""),
}));
vi.mock("../../services/strategic-context", () => ({
  loadStrategicContext: vi.fn().mockResolvedValue({}),
  formatStrategicContextForPrompt: vi.fn().mockReturnValue(""),
  formatPersonaContextForPrompt: vi.fn().mockReturnValue(""),
  formatFoundingSignalsForPrompt: vi.fn().mockReturnValue(""),
}));
vi.mock("../../services/founding-signals", () => ({ captureFoundingSignals: vi.fn() }));
vi.mock("../../services/marketing-links-helpers", () => ({
  wrapOutboundLinksInText: vi.fn((html: string) => html),
  slugifyForUtm: vi.fn((s: string) => s),
}));
vi.mock("../../services/conference-promotion-service", () => ({ generateBrandedPostGraphic: vi.fn() }));
vi.mock("../../services/brand-asset-url", () => ({ resolveBrandAssetUrl: vi.fn().mockResolvedValue(null) }));
vi.mock("../helpers", () => ({ guardManualAction: vi.fn().mockResolvedValue(true) }));
vi.mock("../../services/job-queue", () => ({ enqueue: vi.fn() }));
vi.mock("../../services/posts-csv-export", () => ({ buildPostsCsv: vi.fn() }));
vi.mock("../../services/artifact-storage-helper", () => ({ storeArtifact: vi.fn() }));
vi.mock("../../services/email-campaign-sender", () => ({
  enforceMinimumFontSize: vi.fn((html: string) => html),
  normalizeFontFamily: vi.fn((html: string) => html),
  wrapResponsiveDocument: vi.fn((html: string) => html),
  prepareEmailImages: vi.fn(async (html: string) => html),
  hardenCtaButtons: vi.fn((html: string) => html),
  CURATED_EMAIL_FONTS: [],
  buildFontStack: vi.fn(() => "Arial,Helvetica,sans-serif"),
  buildFontHeadCss: vi.fn(() => ""),
  dispatchEmailSend: (...args: any[]) => state.dispatchEmailSend(...args),
  previewListDeliverability: vi.fn(),
  verifyUnsubscribeToken: vi.fn().mockReturnValue(null),
  verifySendGridWebhook: vi.fn().mockReturnValue({ ok: true }),
}));
vi.mock("../../services/email-sections-renderer", () => ({
  renderEmailSections: vi.fn().mockReturnValue(""),
  appendSectionsToBody: vi.fn((body: string) => body),
  reRenderSectionsHtml: vi.fn().mockResolvedValue(null),
  stripDuplicateAboutSection: vi.fn((html: string) => html),
}));
vi.mock("../../services/website-mcp-client", () => ({
  getConferenceEvents: vi.fn().mockResolvedValue([]),
  getRecentPosts: vi.fn().mockResolvedValue([]),
  getLandingPages: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../utils/pagination", () => ({
  parsePaginationParams: vi.fn().mockReturnValue({ page: 1, pageSize: 50, q: undefined }),
  buildPaginatedEnvelope: vi.fn(),
  toContainsPattern: vi.fn((q: string) => `%${q}%`),
}));

import { registerSaturnMarketingRoutes } from "../marketing-saturn";
import { registerMarketingDeliveryRoutes } from "../marketing-delivery";

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).session = { userId: "user-1" };
    next();
  });
  registerSaturnMarketingRoutes(app);
  registerMarketingDeliveryRoutes(app);
  return app;
}

describe("draft-level sender & audience API + dispatch fallback", () => {
  let app: express.Express;

  beforeEach(() => {
    vi.clearAllMocks();
    state.dbSelectQueue.length = 0;
    state.capturedInserts.length = 0;
    state.capturedUpdates.length = 0;
    state.dispatchEmailSend.mockResolvedValue({ sendId: "send-1", sentCount: 5, totalRecipients: 5 });
    app = buildApp();
  });

  it("persists valid senderIdentityId and marketingSegmentId on POST /api/email/saved", async () => {
    state.dbSelectQueue.push(
      [{ id: "sender-1" }], // sender lookup
      [{ id: "seg-1" }],    // segment lookup
      [],                   // previous sections carryforward lookup
    );

    const res = await request(app)
      .post("/api/email/saved")
      .send({
        subject: "Monthly Update",
        htmlBody: "<p>Hello</p>",
        senderIdentityId: "sender-1",
        marketingSegmentId: "seg-1",
      });

    expect(res.status).toBe(201);
    expect(state.capturedInserts[0]).toMatchObject({
      senderIdentityId: "sender-1",
      marketingSegmentId: "seg-1",
      recipientListId: null,
    });
  });

  it("persists carried-over senderIdentityId and recipientListId on duplicate POST /api/email/saved", async () => {
    state.dbSelectQueue.push(
      [{ id: "sender-2" }], // sender lookup
      [{ id: "list-9" }],   // recipient list lookup
      [],                   // previous sections carryforward lookup
    );

    const res = await request(app)
      .post("/api/email/saved")
      .send({
        subject: "Monthly Update (copy)",
        htmlBody: "<p>Hello</p>",
        senderIdentityId: "sender-2",
        marketingSegmentId: null,
        recipientListId: "list-9",
      });

    expect(res.status).toBe(201);
    expect(state.capturedInserts[0]).toMatchObject({
      subject: "Monthly Update (copy)",
      senderIdentityId: "sender-2",
      marketingSegmentId: null,
      recipientListId: "list-9",
      scheduledAt: null,
    });
  });

  it("persists carried-over delivery defaults with scheduledAt on reschedule POST /api/email/saved", async () => {
    const scheduledAt = "2026-07-15T14:30:00.000Z";
    state.dbSelectQueue.push(
      [{ id: "sender-1" }], // sender lookup
      [{ id: "seg-1" }],    // segment lookup
      [],                   // previous sections carryforward lookup
    );

    const res = await request(app)
      .post("/api/email/saved")
      .send({
        subject: "Monthly Update",
        htmlBody: "<p>Hello</p>",
        senderIdentityId: "sender-1",
        marketingSegmentId: "seg-1",
        recipientListId: null,
        scheduledAt,
      });

    expect(res.status).toBe(201);
    expect(state.capturedInserts[0]).toMatchObject({
      subject: "Monthly Update",
      senderIdentityId: "sender-1",
      marketingSegmentId: "seg-1",
      recipientListId: null,
      scheduledAt: new Date(scheduledAt),
    });
  });

  it("rejects setting both marketingSegmentId and recipientListId on POST /api/email/saved", async () => {
    const res = await request(app)
      .post("/api/email/saved")
      .send({
        subject: "Monthly Update",
        htmlBody: "<p>Hello</p>",
        marketingSegmentId: "seg-1",
        recipientListId: "list-1",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not both/i);
    expect(state.capturedInserts).toHaveLength(0);
  });

  it("rejects foreign-tenant sender identity on POST /api/email/saved", async () => {
    state.dbSelectQueue.push([]); // sender lookup returns empty

    const res = await request(app)
      .post("/api/email/saved")
      .send({
        subject: "Monthly Update",
        htmlBody: "<p>Hello</p>",
        senderIdentityId: "foreign-sender",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/sender identity/i);
    expect(state.capturedInserts).toHaveLength(0);
  });

  it("auto-clears recipientListId when PATCH switches draft to a marketingSegmentId", async () => {
    state.dbSelectQueue.push([{ id: "seg-2" }]);

    const res = await request(app)
      .patch("/api/email/saved/email-1")
      .send({ marketingSegmentId: "seg-2" });

    expect(res.status).toBe(200);
    expect(state.capturedUpdates[0]).toMatchObject({
      marketingSegmentId: "seg-2",
      recipientListId: null,
    });
  });

  it("rejects simultaneous marketingSegmentId and recipientListId on PATCH /api/email/saved/:id", async () => {
    const res = await request(app)
      .patch("/api/email/saved/email-1")
      .send({ marketingSegmentId: "seg-2", recipientListId: "list-2" });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not both/i);
    expect(state.capturedUpdates).toHaveLength(0);
  });

  it("allows clearing sender and audience on PATCH /api/email/saved/:id", async () => {
    const res = await request(app)
      .patch("/api/email/saved/email-1")
      .send({ senderIdentityId: null, marketingSegmentId: null, recipientListId: null });

    expect(res.status).toBe(200);
    expect(state.capturedUpdates[0]).toMatchObject({
      senderIdentityId: null,
      marketingSegmentId: null,
      recipientListId: null,
    });
  });

  it("falls back to draft senderIdentityId and marketingSegmentId on POST /api/generated-emails/:id/send", async () => {
    state.dbSelectQueue.push(
      [{
        id: "email-1",
        tenantDomain: "acme.example.com",
        marketId: "market-1",
        status: "approved",
        senderIdentityId: "sender-saved",
        marketingSegmentId: "seg-saved",
        recipientListId: null,
      }],
      [{ id: "seg-saved" }], // segment ownership check
    );

    const res = await request(app)
      .post("/api/generated-emails/email-1/send")
      .send({});

    expect(res.status).toBe(201);
    expect(state.dispatchEmailSend).toHaveBeenCalledWith(expect.objectContaining({
      segmentId: "seg-saved",
      listId: null,
      senderIdentityId: "sender-saved",
    }));
  });

  it("honors explicit sender and audience overrides over draft defaults on send", async () => {
    state.dbSelectQueue.push(
      [{
        id: "email-1",
        tenantDomain: "acme.example.com",
        marketId: "market-1",
        status: "approved",
        senderIdentityId: "sender-saved",
        marketingSegmentId: "seg-saved",
        recipientListId: null,
      }],
      [{ id: "list-override" }], // recipient list ownership check
    );

    const res = await request(app)
      .post("/api/generated-emails/email-1/send")
      .send({ listId: "list-override", senderIdentityId: "sender-override" });

    expect(res.status).toBe(201);
    expect(state.dispatchEmailSend).toHaveBeenCalledWith(expect.objectContaining({
      listId: "list-override",
      segmentId: null,
      senderIdentityId: "sender-override",
    }));
  });

  it("allows explicit senderIdentityId: null to override a draft's saved sender to workspace default", async () => {
    state.dbSelectQueue.push(
      [{
        id: "email-1",
        tenantDomain: "acme.example.com",
        marketId: "market-1",
        status: "approved",
        senderIdentityId: "sender-saved",
        marketingSegmentId: null,
        recipientListId: "list-saved",
      }],
      [{ id: "list-saved" }],
    );

    const res = await request(app)
      .post("/api/generated-emails/email-1/send")
      .send({ senderIdentityId: null });

    expect(res.status).toBe(201);
    expect(state.dispatchEmailSend).toHaveBeenCalledWith(expect.objectContaining({
      listId: "list-saved",
      segmentId: null,
      senderIdentityId: null,
    }));
  });

  it("keeps test sends isolated from draft bulk audience while inheriting draft sender", async () => {
    state.dbSelectQueue.push([
      {
        id: "email-1",
        tenantDomain: "acme.example.com",
        marketId: "market-1",
        status: "draft",
        senderIdentityId: "sender-saved",
        marketingSegmentId: "seg-saved",
        recipientListId: null,
      },
    ]);

    const res = await request(app)
      .post("/api/generated-emails/email-1/send")
      .send({ testRecipient: "reviewer@example.com" });

    expect(res.status).toBe(201);
    expect(state.dispatchEmailSend).toHaveBeenCalledWith(expect.objectContaining({
      testRecipient: "reviewer@example.com",
      listId: null,
      segmentId: null,
      senderIdentityId: "sender-saved",
    }));
  });

  it("returns 400 when neither request nor draft specifies an audience", async () => {
    state.dbSelectQueue.push([
      {
        id: "email-1",
        tenantDomain: "acme.example.com",
        marketId: "market-1",
        status: "approved",
        senderIdentityId: null,
        marketingSegmentId: null,
        recipientListId: null,
      },
    ]);

    const res = await request(app)
      .post("/api/generated-emails/email-1/send")
      .send({});

    expect(res.status).toBe(400);
    expect(state.dispatchEmailSend).not.toHaveBeenCalled();
  });
});
