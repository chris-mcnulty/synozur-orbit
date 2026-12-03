/**
 * Integration tests for the main sales-outreach API routes.
 *
 * Spins up a real Express app with all I/O dependencies mocked so the tests
 * run in-process without a database or network. Covers the three high-risk
 * flows called out in the task: create campaign, approve touch, and update
 * prospect state (mark-replied).
 */

import { describe, it, beforeEach, vi, expect } from "vitest";
import express from "express";
import request from "supertest";

// ── DB mock (queue-based chainable proxy) ─────────────────────────────────────
//
// vi.hoisted runs BEFORE vi.mock so the objects it returns are usable inside
// mock factories (which are also hoisted).

const { dbQ, makeMockDb } = vi.hoisted(() => {
  const dbQ: any[][] = [];

  function terminal(): any {
    const val = dbQ.shift() ?? [];
    const t: any = {
      // Thenable — so `await chain.where(...)` resolves to val
      then: (resolve: any, reject?: any) => Promise.resolve(val).then(resolve, reject),
      catch: (reject: any) => Promise.resolve(val).catch(reject),
      finally: (cb: any) => Promise.resolve(val).finally(cb),
      // Chainable — returning/orderBy/limit return the SAME val already popped,
      // not a fresh pop, so update().set().where().returning() works correctly.
      returning: () => Promise.resolve(val),
      orderBy: () => Promise.resolve(val),
      limit: () => t,
    };
    return t;
  }

  function mkChain(): any {
    return {
      from: () => mkChain(),
      innerJoin: () => mkChain(),
      leftJoin: () => mkChain(),
      where: terminal,
      set: () => mkChain(),
      values: terminal,
      orderBy: () => Promise.resolve(dbQ.shift() ?? []),
      returning: () => Promise.resolve(dbQ.shift() ?? []),
      onConflictDoUpdate: () => ({ returning: () => Promise.resolve(dbQ.shift() ?? []) }),
    };
  }

  function makeMockDb() {
    const db: any = {
      select: mkChain,
      insert: mkChain,
      update: mkChain,
      delete: () => ({ where: () => Promise.resolve([]) }),
      // Audit actor setup is transaction-local and does not consume result rows.
      execute: async () => [],
      transaction: async (fn: (tx: any) => unknown) => fn(db),
    };
    return db;
  }

  return { dbQ, makeMockDb };
});

// ── Mock all I/O modules used by the route file ───────────────────────────────

vi.mock("../../db", () => ({ db: makeMockDb() }));
vi.mock("../outreach-context-service", () => ({
  OutreachContextError: class extends Error {},
  outreachContextPerson: vi.fn().mockResolvedValue({}),
  validateOutreachContext: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../context", () => ({
  getRequestContext: vi.fn(),
  ContextError: class ContextError extends Error {
    status: number;
    constructor(msg: string, status = 403) { super(msg); this.status = status; }
  },
}));

vi.mock("../../routes/helpers", () => ({
  guardFeature: vi.fn().mockResolvedValue(true),
  guardManualAction: vi.fn().mockResolvedValue(true),
  logAiUsage: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../storage", () => ({
  storage: {
    getTenantByDomain: vi.fn().mockResolvedValue({ plan: "enterprise" }),
    getHubspotConnection: vi.fn().mockResolvedValue(null),
    getUser: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock("../outreach-interview-service", () => ({
  createCampaignFromInterview: vi.fn(),
  getCampaign: vi.fn(),
}));

vi.mock("../outbound-voice-service", () => ({
  getPersonalVoiceProfile: vi.fn().mockResolvedValue(null),
  extractOutboundVoice: vi.fn(),
  VoiceExtractError: class VoiceExtractError extends Error {
    code: string;
    constructor(msg: string, code: string) { super(msg); this.code = code; }
  },
}));

vi.mock("../cadence-service", () => ({
  assertApprovalAllowed: vi.fn().mockResolvedValue({ allowed: true }),
  getOutreachSummary: vi.fn().mockResolvedValue({}),
  tickCadence: vi.fn().mockResolvedValue({}),
  detectMailboxActivity: vi.fn().mockResolvedValue({ touchesConfirmedSent: 0, repliesDetected: 0 }),
}));

vi.mock("../outlook-draft-service", () => ({
  createOutlookDraft: vi.fn(),
  OutlookDraftError: class OutlookDraftError extends Error {
    code: string;
    constructor(msg: string, code: string) { super(msg); this.code = code; }
  },
}));

vi.mock("../linkedin-provider", () => ({
  getLinkedInCapabilities: vi.fn().mockReturnValue({ canMessage: false, reason: "Not configured" }),
  sendLinkedInMessage: vi.fn(),
}));

vi.mock("../outreach-composer-service", () => ({
  composeTouch: vi.fn(),
  loadComplianceContext: vi.fn().mockResolvedValue({ suppressedEmails: [], ownDomains: [], forbidden: [] }),
}));

vi.mock("../compliance-core", () => ({
  scanCompliance: vi.fn().mockReturnValue({ pass: true, flags: [], suggestedFixes: [] }),
}));

vi.mock("../sales-outreach-readiness", () => ({
  assessSalesOutreachReadiness: vi.fn().mockResolvedValue({}),
}));

vi.mock("../prospector-service", () => ({
  researchProspect: vi.fn(),
}));

vi.mock("../prospect-enrich-service", () => ({
  enrichProspectContact: vi.fn(),
  EnrichError: class EnrichError extends Error {
    code: string;
    constructor(msg: string, code: string) { super(msg); this.code = code; }
  },
}));

vi.mock("../discovery-service", () => ({
  discoverProspects: vi.fn(),
  importDiscoveredProspects: vi.fn(),
  getDiscoveryBackends: vi.fn().mockReturnValue([]),
}));

vi.mock("../planner-graph-client", () => ({
  buildPlannerConsentUrl: vi.fn().mockReturnValue(null),
  MAIL_SCOPES: ["Mail.ReadWrite"],
}));

vi.mock("../../routes/planner", () => ({
  getRedirectUri: vi.fn().mockReturnValue("https://localhost/callback"),
}));

vi.mock("../hubspot-integration", () => ({
  listContacts: vi.fn().mockResolvedValue([]),
  upsertContact: vi.fn().mockResolvedValue("hs-1"),
  logContactNote: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../outreach-performance-service", () => ({
  getCampaignPerformance: vi.fn(),
}));

vi.mock("../prospect-contact-service", () => ({
  // dbQ-backed so existing pushDb(...) fixtures keep working: each call pops
  // one queued result, mirroring the old direct-select behaviour.
  getProspectWithContact: vi.fn(async () => (dbQ.shift() ?? [])[0]),
  getProspectsWithContacts: vi.fn(async () => dbQ.shift() ?? []),
  listCampaignProspects: vi.fn(async () => dbQ.shift() ?? []),
  ensureContactForPerson: vi.fn().mockResolvedValue({ contactId: "contact-1", created: true }),
  // Pops the same "insert returning {id}" dbQ batch the old direct insert used.
  addCampaignMembership: vi.fn(async () => {
    const row = (dbQ.shift() ?? [])[0];
    return { membershipId: row?.id ?? "membership-1", created: true };
  }),
  updateContactPersonFields: vi.fn().mockResolvedValue(undefined),
  flattenProspect: vi.fn((m: any, c: any) => ({ ...m, ...c })),
}));

vi.mock("../hubspot-contact-resolver", () => ({
  preWarmMarketingCache: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../manual-action-quota", () => ({
  reserveManualAction: vi.fn().mockResolvedValue({ ok: false }),
}));

// ── Import under test AFTER all mocks are wired ───────────────────────────────

import { registerSalesOutreachRoutes } from "../../routes/sales-outreach";
import { getRequestContext } from "../../context";
import { guardFeature, guardManualAction } from "../../routes/helpers";
import { createCampaignFromInterview, getCampaign } from "../outreach-interview-service";
import { assertApprovalAllowed, tickCadence, detectMailboxActivity } from "../cadence-service";
import { createOutlookDraft } from "../outlook-draft-service";
import { getLinkedInCapabilities } from "../linkedin-provider";
import { composeTouch } from "../outreach-composer-service";
import { discoverProspects, importDiscoveredProspects } from "../discovery-service";
import { enrichProspectContact, EnrichError } from "../prospect-enrich-service";
import { ensureContactForPerson } from "../prospect-contact-service";
import { OutreachComposeError } from "../outreach-draft-outcome";

// ── Shared test context ───────────────────────────────────────────────────────

const TEST_CTX = {
  userId: "user-1",
  tenantId: "tenant-1",
  marketId: "market-1",
  userRole: "Domain Admin",
  tenantDomain: "acme.com",
  isDefaultMarket: true,
};

function buildApp() {
  const app = express();
  app.use(express.json());
  registerSalesOutreachRoutes(app);
  return app;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function pushDb(...rows: any[]) {
  dbQ.push(rows);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("sales-outreach routes", () => {
  let app: express.Express;

  beforeEach(() => {
    vi.clearAllMocks();
    dbQ.length = 0;
    vi.mocked(getRequestContext).mockResolvedValue(TEST_CTX as any);
    vi.mocked(guardFeature).mockResolvedValue(true);
    app = buildApp();
  });

  // ── POST /api/sales-outreach/campaigns ──────────────────────────────────────

  describe("POST /api/sales-outreach/campaigns", () => {
    const CAMPAIGN = {
      id: "camp-1",
      tenantDomain: "acme.com",
      name: "Q3 PE Outreach",
      goalType: "meeting",
      status: "active",
      createdBy: "user-1",
    };

    it("creates a campaign and returns 201", async () => {
      vi.mocked(createCampaignFromInterview).mockResolvedValue(CAMPAIGN as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns")
        .send({ name: "Q3 PE Outreach", answers: { goal: "book 10 discovery calls" } });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ id: "camp-1", name: "Q3 PE Outreach" });
      expect(createCampaignFromInterview).toHaveBeenCalledWith(
        expect.objectContaining({ tenantDomain: "acme.com", name: "Q3 PE Outreach" }),
      );
    });

    it("returns 400 when name is missing", async () => {
      const res = await request(app)
        .post("/api/sales-outreach/campaigns")
        .send({ answers: {} });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/name/i) });
      expect(createCampaignFromInterview).not.toHaveBeenCalled();
    });

    it("returns 400 when name is blank", async () => {
      const res = await request(app)
        .post("/api/sales-outreach/campaigns")
        .send({ name: "   ", answers: {} });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/name/i) });
    });

    it("returns 403 when the feature is gated", async () => {
      // The real guardFeature sends a response AND returns false, so the mock
      // must do the same — otherwise the route never responds and the test hangs.
      vi.mocked(guardFeature).mockImplementation(async (_req, res, _feature) => {
        res.status(403).json({ error: "Feature not available on your plan." });
        return false;
      });

      const res = await request(app)
        .post("/api/sales-outreach/campaigns")
        .send({ name: "My Campaign" });

      expect(res.status).toBe(403);
      expect(createCampaignFromInterview).not.toHaveBeenCalled();
    });
  });

  // ── POST /api/sales-outreach/touches/:id/approve ────────────────────────────

  describe("POST /api/sales-outreach/touches/:id/approve", () => {
    const TOUCH = {
      id: "touch-1",
      tenantDomain: "acme.com",
      prospectId: "prospect-1",
      channel: "email",
      stepNumber: 1,
      status: "draft_pending_approval",
      subject: "Quick question",
      body: "Hi Jane — worth a call?",
      complianceFlags: null,
      voiceProfileId: null,
      outlookDraftId: null,
      linkedinThreadRef: null,
    };

    const PROSPECT = {
      id: "prospect-1",
      tenantDomain: "acme.com",
      campaignId: "camp-1",
      name: "Jane Doe",
      email: "jane@fund.com",
      linkedinUrl: null,
      status: "draft_pending_approval",
      hubspotContactId: null,
    };

    const UPDATED_TOUCH = {
      ...TOUCH,
      status: "approved",
      outlookDraftId: "draft-1",
    };

    it.each(["Standard User", "Consultant"])("denies %s approving or batch drafting before anything is read or delivered", async (userRole) => {
      vi.mocked(getRequestContext).mockResolvedValue({ ...TEST_CTX, userRole } as any);
      pushDb(TOUCH);
      const single = await request(app).post("/api/sales-outreach/touches/touch-1/approve");
      const selected = await request(app).post("/api/sales-outreach/touches/approve-batch").send({ touchIds: ["touch-1"] });
      const batch = await request(app).post("/api/sales-outreach/campaigns/camp-1/batches")
        .send({ prospectIds: ["prospect-1"], channel: "email", baseSubject: "Idea", baseBody: "Hi [First name]" });
      expect([single.status, selected.status, batch.status]).toEqual([403, 403, 403]);
      expect(dbQ).toHaveLength(1); // the touch was never read
      expect(createOutlookDraft).not.toHaveBeenCalled();
      expect(assertApprovalAllowed).not.toHaveBeenCalled();
    });

    it("blocks an older saved refusal before any Outlook or LinkedIn delivery", async () => {
      pushDb({ ...TOUCH, body: "I cannot draft this email. What date is the event?" });
      const res = await request(app).post("/api/sales-outreach/touches/touch-1/approve");
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("OUTREACH_INVALID_DRAFT");
      expect(createOutlookDraft).not.toHaveBeenCalled();
      expect(assertApprovalAllowed).not.toHaveBeenCalled();
    });

    it("approves an email touch and returns 200 with the outlook webLink", async () => {
      // select touch → [TOUCH]
      pushDb(TOUCH);
      // select prospect → [PROSPECT]
      pushDb(PROSPECT);
      // update touch → [UPDATED_TOUCH]
      pushDb(UPDATED_TOUCH);
      // update prospect → [] (no returning)
      pushDb();
      // insert send ledger → [] (terminal after values)
      pushDb();

      vi.mocked(assertApprovalAllowed).mockResolvedValue({ allowed: true } as any);
      vi.mocked(createOutlookDraft).mockResolvedValue({
        draftId: "draft-1",
        webLink: "https://outlook.office.com/drafts/draft-1",
      } as any);

      const res = await request(app).post("/api/sales-outreach/touches/touch-1/approve");

      expect(res.status).toBe(200);
      expect(res.body.touch).toMatchObject({ status: "approved" });
      expect(res.body.webLink).toBe("https://outlook.office.com/drafts/draft-1");
      expect(createOutlookDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: "Quick question", contentType: "HTML",
          body: '<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt;"><p style="margin:0 0 12px 0;">Hi Jane — worth a call?</p></div>',
        }),
      );
    });

    it("returns 404 when the touch does not exist", async () => {
      // select touch → [] (not found)
      pushDb();

      const res = await request(app).post("/api/sales-outreach/touches/nonexistent/approve");

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/not found/i) });
    });

    it("returns 409 when the touch is not pending approval", async () => {
      pushDb({ ...TOUCH, status: "approved" });

      const res = await request(app).post("/api/sales-outreach/touches/touch-1/approve");

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/not pending/i) });
    });

    it("returns 422 when compliance has hard blockers", async () => {
      const touchWithBlocker = {
        ...TOUCH,
        complianceFlags: {
          pass: false,
          flags: [{ kind: "suppression", detail: "Recipient is suppressed" }],
        },
      };
      pushDb(touchWithBlocker);

      const res = await request(app).post("/api/sales-outreach/touches/touch-1/approve");

      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/compliance/i) });
      expect(createOutlookDraft).not.toHaveBeenCalled();
    });

    it("returns 423 when the send cap is reached", async () => {
      pushDb(TOUCH);
      pushDb(PROSPECT);

      vi.mocked(assertApprovalAllowed).mockResolvedValue({
        allowed: false,
        reason: "Master daily cap of 100 reached",
      } as any);

      const res = await request(app).post("/api/sales-outreach/touches/touch-1/approve");

      expect(res.status).toBe(423);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/cap/i), code: "cap_reached" });
    });

    it("returns 422 missing_recipient when the contact email was cleared after compose", async () => {
      // Touch is email channel, approved=pending, but the prospect's email has
      // since been removed (e.g. a contact-merge or manual edit).
      pushDb(TOUCH);
      // getProspectWithContact pops the next dbQ entry — prospect has no email.
      pushDb({ ...PROSPECT, email: null });
      vi.mocked(assertApprovalAllowed).mockResolvedValue({ allowed: true } as any);

      const res = await request(app).post("/api/sales-outreach/touches/touch-1/approve");

      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code: "missing_recipient" });
      expect(res.body.error).toMatch(/no email address/i);
      // Draft must never be created when the recipient is missing.
      expect(createOutlookDraft).not.toHaveBeenCalled();
    });

    it.each([null, "", "   "])(
      "returns 422 missing_recipient when a LinkedIn URL is %s after compose",
      async (linkedinUrl) => {
        pushDb({ ...TOUCH, channel: "linkedin" });
        pushDb({ ...PROSPECT, linkedinUrl });
        vi.mocked(assertApprovalAllowed).mockResolvedValue({ allowed: true } as any);

        const res = await request(app).post("/api/sales-outreach/touches/touch-1/approve");

        expect(res.status).toBe(422);
        expect(res.body).toMatchObject({ code: "missing_recipient" });
        expect(res.body.error).toMatch(/no linkedin profile url/i);
        expect(getLinkedInCapabilities).not.toHaveBeenCalled();
      },
    );

    it("succeeds (200) when an email touch has a valid recipient", async () => {
      // Mirrors the happy-path approval test to confirm the recipient guard does
      // not block legitimate sends with a real email address.
      pushDb(TOUCH);
      pushDb(PROSPECT); // email: "jane@fund.com"
      pushDb(UPDATED_TOUCH);
      pushDb(); // prospect status update
      pushDb(); // send ledger insert

      vi.mocked(assertApprovalAllowed).mockResolvedValue({ allowed: true } as any);
      vi.mocked(createOutlookDraft).mockResolvedValue({
        draftId: "draft-1",
        webLink: "https://outlook.office.com/drafts/draft-1",
      } as any);

      const res = await request(app).post("/api/sales-outreach/touches/touch-1/approve");

      expect(res.status).toBe(200);
      expect(res.body.touch).toMatchObject({ status: "approved" });
      expect(createOutlookDraft).toHaveBeenCalledWith(
        expect.objectContaining({ toEmail: "jane@fund.com" }),
      );
    });
  });

  // ── POST /api/sales-outreach/prospects/:id/mark-replied ────────────────────

  describe("POST /api/sales-outreach/prospects/:id/mark-replied", () => {
    const PROSPECT = {
      id: "prospect-1",
      tenantDomain: "acme.com",
      campaignId: "camp-1",
      name: "Jane Doe",
      email: "jane@fund.com",
      status: "awaiting_reply",
    };

    const UPDATED_PROSPECT = { ...PROSPECT, status: "replied", nextActionAt: null };

    it("marks the prospect as replied and returns 200", async () => {
      // select prospect → [PROSPECT]
      pushDb(PROSPECT);
      // update prospect → [UPDATED_PROSPECT]
      pushDb(UPDATED_PROSPECT);

      const res = await request(app).post("/api/sales-outreach/prospects/prospect-1/mark-replied");

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: "prospect-1", status: "replied" });
    });

    it("returns 404 when the prospect does not exist", async () => {
      // select → [] (not found)
      pushDb();

      const res = await request(app).post("/api/sales-outreach/prospects/nonexistent/mark-replied");

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/not found/i) });
    });

    it("returns 404 when the prospect belongs to a different tenant", async () => {
      // select returns a prospect from a different tenant
      pushDb({ ...PROSPECT, tenantDomain: "other.com" });

      const res = await request(app).post("/api/sales-outreach/prospects/prospect-1/mark-replied");

      expect(res.status).toBe(404);
    });
  });

  // ── POST /api/sales-outreach/campaigns/:id/prospects ───────────────────────

  describe("POST /api/sales-outreach/campaigns/:id/prospects", () => {
    const CAMPAIGN = {
      id: "camp-1",
      tenantDomain: "acme.com",
      name: "Q3 PE Outreach",
    };

    const NEW_PROSPECT = {
      id: "prospect-new",
      tenantDomain: "acme.com",
      campaignId: "camp-1",
      name: "Bob Smith",
      email: "bob@partner.com",
      status: "new",
    };

    it("adds a prospect to a campaign and returns 201", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      // insert membership → [NEW_PROSPECT]
      pushDb(NEW_PROSPECT);
      // getProspectWithContact (flattened view) → [NEW_PROSPECT]
      pushDb(NEW_PROSPECT);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/prospects")
        .send({ name: "Bob Smith", email: "bob@partner.com" });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ name: "Bob Smith", status: "new" });
    });

    it("returns 200 with the existing membership on a duplicate add", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      const { addCampaignMembership } = await import("../prospect-contact-service");
      vi.mocked(addCampaignMembership).mockResolvedValueOnce({
        membershipId: "prospect-existing",
        created: false,
      });
      // getProspectWithContact (flattened view) → existing membership
      pushDb({ ...NEW_PROSPECT, id: "prospect-existing" });

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/prospects")
        .send({ name: "Bob Smith", email: "bob@partner.com" });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: "prospect-existing", name: "Bob Smith" });
    });

    it("adds an email-only prospect without inventing a name", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      pushDb({ ...NEW_PROSPECT, name: "bob@partner.com" });
      pushDb({ ...NEW_PROSPECT, name: "bob@partner.com" });

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/prospects")
        .send({ email: "  Bob@Partner.com  " });

      expect(res.status).toBe(201);
      expect(res.body.name).toBe("bob@partner.com");
      expect(ensureContactForPerson).toHaveBeenCalledWith("acme.com",
        expect.objectContaining({ name: "", email: "bob@partner.com" }), "sales_manual");
    });

    it("accepts optional name, title and company alongside email", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      pushDb(NEW_PROSPECT);
      pushDb(NEW_PROSPECT);
      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/prospects")
        .send({ email: "bob@partner.com", name: " Bob Smith ", title: " CIO ", companyName: " Partner " });
      expect(res.status).toBe(201);
      expect(ensureContactForPerson).toHaveBeenCalledWith("acme.com",
        expect.objectContaining({ name: "Bob Smith", title: "CIO", companyName: "Partner" }), "sales_manual");
    });

    it.each(["bad-email", "a@", "a@example.com, b@example.com"])("rejects invalid email %s even with a name", async (email) => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/prospects")
        .send({ name: "Bob Smith", email });
      expect(res.status).toBe(400);
      expect(ensureContactForPerson).not.toHaveBeenCalled();
    });

    it("returns 400 when both name and email are missing", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/prospects")
        .send({ name: "  ", email: "  " });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/name/i) });
    });

    it("returns 404 when the campaign does not exist", async () => {
      vi.mocked(getCampaign).mockResolvedValue(undefined as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/nonexistent/prospects")
        .send({ name: "Bob Smith" });

      expect(res.status).toBe(404);
    });
  });

  // ── POST /api/sales-outreach/prospects/:id/compose ──────────────────────────

  describe("POST /api/sales-outreach/prospects/:id/compose", () => {
    const PROSPECT = {
      id: "prospect-1",
      tenantDomain: "acme.com",
      campaignId: "camp-1",
      name: "Jane Doe",
      email: "jane@fund.com",
      linkedinUrl: null,
      status: "new",
    };

    const COMPOSE_RESULT = {
      id: "touch-1",
      prospectId: "prospect-1",
      channel: "email",
      stepNumber: 1,
      subject: "Quick intro",
      body: "Hi Jane, ...",
      provider: "openai",
      model: "gpt-4o",
      usage: { inputTokens: 200, outputTokens: 80 },
    };

    it("returns operator questions rather than a touch on a clarification outcome", async () => {
      pushDb(PROSPECT);
      vi.mocked(guardManualAction).mockResolvedValue(true);
      vi.mocked(composeTouch).mockRejectedValue(new OutreachComposeError(
        "OUTREACH_NEEDS_INPUT", "Please confirm the event details.", ["What is the event date?"],
      ));
      const res = await request(app).post("/api/sales-outreach/prospects/prospect-1/compose").send({ channel: "email" });
      expect(res.status).toBe(422);
      expect(res.body).toEqual({
        error: "Please confirm the event details.", code: "OUTREACH_NEEDS_INPUT", questions: ["What is the event date?"],
      });
      expect(res.body.touch).toBeUndefined();
    });

    it("passes clarification answers into a fresh attempt with the original channel", async () => {
      pushDb(PROSPECT);
      vi.mocked(guardManualAction).mockResolvedValue(true);
      vi.mocked(composeTouch).mockResolvedValue(COMPOSE_RESULT as any);
      const res = await request(app).post("/api/sales-outreach/prospects/prospect-1/compose")
        .send({ channel: "email", additionalContext: " The event is November 18. " });
      expect(res.status).toBe(201);
      expect(composeTouch).toHaveBeenCalledWith("acme.com", "prospect-1",
        expect.objectContaining({ channel: "email", additionalContext: "The event is November 18." }));
    });

    it("rejects oversized clarification before charging for another attempt", async () => {
      pushDb(PROSPECT);
      const res = await request(app).post("/api/sales-outreach/prospects/prospect-1/compose")
        .send({ channel: "email", additionalContext: "x".repeat(6001) });
      expect(res.status).toBe(400);
      expect(composeTouch).not.toHaveBeenCalled();
      expect(guardManualAction).not.toHaveBeenCalled();
    });

    it("composes a touch and returns 201", async () => {
      vi.mocked(guardManualAction).mockResolvedValue(true);
      // select prospect → [PROSPECT]
      pushDb(PROSPECT);
      vi.mocked(composeTouch).mockResolvedValue(COMPOSE_RESULT as any);

      const res = await request(app)
        .post("/api/sales-outreach/prospects/prospect-1/compose")
        .send({ channel: "email", stepNumber: 1 });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ subject: "Quick intro", channel: "email" });
      expect(composeTouch).toHaveBeenCalledWith(
        "acme.com",
        "prospect-1",
        expect.objectContaining({ channel: "email", stepNumber: 1 }),
      );
    });

    it("returns 404 when the prospect does not exist", async () => {
      vi.mocked(guardManualAction).mockResolvedValue(true);
      // select → [] (not found)
      pushDb();

      const res = await request(app)
        .post("/api/sales-outreach/prospects/nonexistent/compose")
        .send({ channel: "email" });

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/not found/i) });
      expect(composeTouch).not.toHaveBeenCalled();
    });

    it("returns 404 when the prospect belongs to a different tenant", async () => {
      vi.mocked(guardManualAction).mockResolvedValue(true);
      pushDb({ ...PROSPECT, tenantDomain: "other.com" });

      const res = await request(app)
        .post("/api/sales-outreach/prospects/prospect-1/compose")
        .send({ channel: "email" });

      expect(res.status).toBe(404);
      expect(composeTouch).not.toHaveBeenCalled();
    });

    it("returns 403 when the feature is gated", async () => {
      vi.mocked(guardFeature).mockImplementation(async (_req, res, _feature) => {
        res.status(403).json({ error: "Feature not available on your plan." });
        return false;
      });

      const res = await request(app)
        .post("/api/sales-outreach/prospects/prospect-1/compose")
        .send({ channel: "email" });

      expect(res.status).toBe(403);
      expect(composeTouch).not.toHaveBeenCalled();
    });

    it("propagates a rejection when channel=email and the prospect has no email address", async () => {
      // The service guard in outreach-composer-service throws when a caller
      // requests an email touch for a LinkedIn-only prospect. The route must
      // surface that error so the caller knows why composition failed.
      vi.mocked(guardManualAction).mockResolvedValue(true);
      // Route pre-check resolves the prospect (no email — LinkedIn-only prospect).
      pushDb({ ...PROSPECT, email: null });
      vi.mocked(composeTouch).mockRejectedValue(
        new Error("Prospect has no email address — compose a LinkedIn touch or enrich the contact first."),
      );

      const res = await request(app)
        .post("/api/sales-outreach/prospects/prospect-1/compose")
        .send({ channel: "email", stepNumber: 1 });

      expect(res.status).toBe(500);
      expect(res.body.error).toMatch(/no email address/i);
      // composeTouch was still called — the guard lives inside the service, not the route.
      expect(composeTouch).toHaveBeenCalledWith(
        "acme.com",
        "prospect-1",
        expect.objectContaining({ channel: "email" }),
      );
    });

    it("composes a LinkedIn touch for a prospect without an email address", async () => {
      // LinkedIn-only prospects (no email column) must still be composable on
      // the linkedin channel — the guard must not block them.
      vi.mocked(guardManualAction).mockResolvedValue(true);
      pushDb({ ...PROSPECT, email: null });
      const linkedinResult = {
        touch: { id: "touch-li", channel: "linkedin", subject: null, body: "Hi Jane via LI!" },
        prospect: { ...PROSPECT, email: null },
        compliance: { pass: true, flags: [] },
        provider: "openai",
        model: "gpt-4o",
        usage: { inputTokens: 180, outputTokens: 60 },
      };
      vi.mocked(composeTouch).mockResolvedValue(linkedinResult as any);

      const res = await request(app)
        .post("/api/sales-outreach/prospects/prospect-1/compose")
        .send({ channel: "linkedin", stepNumber: 1 });

      expect(res.status).toBe(201);
      expect(composeTouch).toHaveBeenCalledWith(
        "acme.com",
        "prospect-1",
        expect.objectContaining({ channel: "linkedin" }),
      );
    });
  });

  // ── POST /api/sales-outreach/campaigns/:id/discover ─────────────────────────

  describe("POST /api/sales-outreach/campaigns/:id/discover", () => {
    const CAMPAIGN = {
      id: "camp-1",
      tenantDomain: "acme.com",
      name: "Q3 PE Outreach",
    };

    const DISCOVER_RESULT = {
      candidates: [
        { name: "Alice Chen", title: "CFO", companyName: "Apex Capital", email: null, linkedinUrl: null },
      ],
      provider: "openai",
      model: "gpt-4o",
      usage: { inputTokens: 300, outputTokens: 150 },
      searchCount: 4,
      backend: "web",
    };

    it("runs discovery and returns the candidate list", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      vi.mocked(guardManualAction).mockResolvedValue(true);
      vi.mocked(discoverProspects).mockResolvedValue(DISCOVER_RESULT as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover")
        .send({ limit: 10 });

      expect(res.status).toBe(200);
      expect(res.body.candidates).toHaveLength(1);
      expect(discoverProspects).toHaveBeenCalledWith(
        "acme.com",
        "camp-1",
        expect.objectContaining({ limit: 10 }),
      );
    });

    it("passes a trimmed company restriction and selected backend into discovery", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      vi.mocked(guardManualAction).mockResolvedValue(true);
      vi.mocked(discoverProspects).mockResolvedValue(DISCOVER_RESULT as any);
      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover")
        .send({ company: " Acme ", backend: "web", limit: 10 });
      expect(res.status).toBe(200);
      expect(discoverProspects).toHaveBeenCalledWith("acme.com", "camp-1",
        { company: "Acme", backend: "web", limit: 10 });
    });

    it.each([123, ["Acme"], "x".repeat(201)])("rejects an invalid company filter before metering", async (company) => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover")
        .send({ company });
      expect(res.status).toBe(400);
      expect(discoverProspects).not.toHaveBeenCalled();
      expect(guardManualAction).not.toHaveBeenCalled();
    });

    it("returns 404 when the campaign does not exist", async () => {
      vi.mocked(getCampaign).mockResolvedValue(undefined as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/nonexistent/discover")
        .send({});

      expect(res.status).toBe(404);
      expect(discoverProspects).not.toHaveBeenCalled();
    });

    it("returns 403 when the feature is gated", async () => {
      vi.mocked(guardFeature).mockImplementation(async (_req, res, _feature) => {
        res.status(403).json({ error: "Feature not available on your plan." });
        return false;
      });

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover")
        .send({});

      expect(res.status).toBe(403);
      expect(discoverProspects).not.toHaveBeenCalled();
    });
  });

  // ── POST /api/sales-outreach/campaigns/:id/discover/import ──────────────────

  describe("POST /api/sales-outreach/campaigns/:id/discover/import", () => {
    const CAMPAIGN = {
      id: "camp-1",
      tenantDomain: "acme.com",
      name: "Q3 PE Outreach",
    };

    const CANDIDATES = [
      { name: "Alice Chen", title: "CFO", companyName: "Apex Capital", email: "alice@apex.com", linkedinUrl: null },
      { name: "Bob Ng", title: "Partner", companyName: "Beta Fund", email: null, linkedinUrl: "https://linkedin.com/in/bobng" },
    ];

    const IMPORT_RESULT = {
      imported: [
        { id: "p-1", name: "Alice Chen", status: "new" },
        { id: "p-2", name: "Bob Ng", status: "new" },
      ],
      skipped: 0,
    };

    it("imports candidates and returns 201 with counts", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      vi.mocked(importDiscoveredProspects).mockResolvedValue(IMPORT_RESULT as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover/import")
        .send({ candidates: CANDIDATES });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ imported: 2, skipped: 0 });
      expect(importDiscoveredProspects).toHaveBeenCalledWith(
        "acme.com",
        "camp-1",
        expect.arrayContaining([expect.objectContaining({ name: "Alice Chen" })]),
        expect.objectContaining({ ownerUserId: "user-1" }),
      );
    });

    it("returns 400 when no candidates are provided", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover/import")
        .send({ candidates: [] });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/no candidates/i) });
      expect(importDiscoveredProspects).not.toHaveBeenCalled();
    });

    it("returns 400 when candidates field is missing", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover/import")
        .send({});

      expect(res.status).toBe(400);
      expect(importDiscoveredProspects).not.toHaveBeenCalled();
    });

    it("returns 404 when the campaign does not exist", async () => {
      vi.mocked(getCampaign).mockResolvedValue(undefined as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/nonexistent/discover/import")
        .send({ candidates: CANDIDATES });

      expect(res.status).toBe(404);
      expect(importDiscoveredProspects).not.toHaveBeenCalled();
    });

    it("strips candidates whose names are blank", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      vi.mocked(importDiscoveredProspects).mockResolvedValue({ imported: [], skipped: 0 } as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover/import")
        .send({ candidates: [{ name: "   ", email: "x@x.com" }] });

      // All candidates filtered out → 400
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/no valid candidates/i) });
    });

    it("preserves apollo source and verified confidence through the sanitizer", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      vi.mocked(importDiscoveredProspects).mockResolvedValue({
        imported: [{ id: "p-1", name: "Alice Chen", status: "new" }],
        skipped: 0,
      } as any);

      await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover/import")
        .send({
          candidates: [
            {
              name: "Alice Chen",
              title: "CFO",
              companyName: "Apex Capital",
              email: "alice@apex.com",
              source: "apollo",
              confidence: "verified",
            },
          ],
        });

      const [, , sanitized] = vi.mocked(importDiscoveredProspects).mock.calls[0];
      expect(sanitized[0]).toMatchObject({ source: "apollo", confidence: "verified" });
    });

    it("preserves web source and reconfirm confidence through the sanitizer", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      vi.mocked(importDiscoveredProspects).mockResolvedValue({
        imported: [{ id: "p-2", name: "Bob Ng", status: "new" }],
        skipped: 0,
      } as any);

      await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover/import")
        .send({
          candidates: [
            {
              name: "Bob Ng",
              title: "Partner",
              companyName: "Beta Fund",
              linkedinUrl: "https://linkedin.com/in/bobng",
              source: "web",
              confidence: "reconfirm",
            },
          ],
        });

      const [, , sanitized] = vi.mocked(importDiscoveredProspects).mock.calls[0];
      expect(sanitized[0]).toMatchObject({ source: "web", confidence: "reconfirm" });
    });

    it("defaults unknown source to web and unknown confidence to null", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      vi.mocked(importDiscoveredProspects).mockResolvedValue({
        imported: [{ id: "p-3", name: "Carol Li", status: "new" }],
        skipped: 0,
      } as any);

      await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/discover/import")
        .send({
          candidates: [
            {
              name: "Carol Li",
              title: "VP Sales",
              companyName: "Gamma Inc",
              source: "csv",       // unknown source → should become "web"
              confidence: "maybe", // unknown confidence → should become null
            },
          ],
        });

      const [, , sanitized] = vi.mocked(importDiscoveredProspects).mock.calls[0];
      expect(sanitized[0]).toMatchObject({ source: "web", confidence: null });
    });
  });

  // ── POST /api/sales-outreach/prospects/:id/enrich ───────────────────────────

  describe("POST /api/sales-outreach/prospects/:id/enrich", () => {
    const PROSPECT = {
      id: "prospect-1",
      tenantDomain: "acme.com",
      campaignId: "camp-1",
      name: "Jane Doe",
      email: null,
      linkedinUrl: null,
      status: "new",
    };

    const ENRICH_RESULT = {
      prospect: { ...PROSPECT, email: "jane@fund.com" },
      found: { email: true, linkedinUrl: false },
      sources: ["apollo"],
      notes: null,
      provider: null,
      model: null,
    };

    it("enriches a prospect's contact details and returns 200", async () => {
      vi.mocked(guardManualAction).mockResolvedValue(true);
      // select prospect → [PROSPECT]
      pushDb(PROSPECT);
      vi.mocked(enrichProspectContact).mockResolvedValue(ENRICH_RESULT as any);

      const res = await request(app).post("/api/sales-outreach/prospects/prospect-1/enrich");

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ found: { email: true } });
      expect(enrichProspectContact).toHaveBeenCalledWith("acme.com", "prospect-1");
    });

    it("returns 404 when the prospect does not exist", async () => {
      vi.mocked(guardManualAction).mockResolvedValue(true);
      // select → [] (not found)
      pushDb();

      const res = await request(app).post("/api/sales-outreach/prospects/nonexistent/enrich");

      expect(res.status).toBe(404);
      expect(enrichProspectContact).not.toHaveBeenCalled();
    });

    it("returns 404 when the prospect belongs to a different tenant", async () => {
      vi.mocked(guardManualAction).mockResolvedValue(true);
      pushDb({ ...PROSPECT, tenantDomain: "other.com" });

      const res = await request(app).post("/api/sales-outreach/prospects/prospect-1/enrich");

      expect(res.status).toBe(404);
      expect(enrichProspectContact).not.toHaveBeenCalled();
    });

    it("returns 409 when both email and linkedinUrl are already present", async () => {
      vi.mocked(guardManualAction).mockResolvedValue(true);
      pushDb({ ...PROSPECT, email: "jane@fund.com", linkedinUrl: "https://linkedin.com/in/jane" });

      const res = await request(app).post("/api/sales-outreach/prospects/prospect-1/enrich");

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: "nothing_missing" });
      expect(enrichProspectContact).not.toHaveBeenCalled();
    });

    it("returns 503 when the enrichment source is unavailable", async () => {
      vi.mocked(guardManualAction).mockResolvedValue(true);
      pushDb(PROSPECT);
      vi.mocked(enrichProspectContact).mockRejectedValue(
        new (EnrichError as any)("Apollo is not configured", "source_unavailable"),
      );

      const res = await request(app).post("/api/sales-outreach/prospects/prospect-1/enrich");

      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ code: "source_unavailable" });
    });
  });

  // ── POST /api/sales-outreach/cadence/tick ───────────────────────────────────

  describe("POST /api/sales-outreach/cadence/tick", () => {
    it("runs the cadence tick and returns the merged result", async () => {
      vi.mocked(tickCadence).mockResolvedValue({
        advanced: 3,
        paused: 1,
        errors: 0,
      } as any);
      vi.mocked(detectMailboxActivity).mockResolvedValue({
        touchesConfirmedSent: 2,
        repliesDetected: 1,
      } as any);

      const res = await request(app).post("/api/sales-outreach/cadence/tick");

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        advanced: 3,
        paused: 1,
        touchesConfirmedSent: 2,
        repliesDetected: 1,
      });
      expect(tickCadence).toHaveBeenCalledWith("acme.com");
      expect(detectMailboxActivity).toHaveBeenCalledWith("user-1", "acme.com");
    });

    it("still returns tick data when mailbox activity detection fails", async () => {
      vi.mocked(tickCadence).mockResolvedValue({ advanced: 0, paused: 0, errors: 0 } as any);
      vi.mocked(detectMailboxActivity).mockRejectedValue(new Error("Graph token expired"));

      const res = await request(app).post("/api/sales-outreach/cadence/tick");

      expect(res.status).toBe(200);
      // detectMailboxActivity failure falls back to zeros — tick data still present
      expect(res.body).toMatchObject({ advanced: 0, touchesConfirmedSent: 0, repliesDetected: 0 });
    });

    it("returns 403 when the feature is gated", async () => {
      vi.mocked(guardFeature).mockImplementation(async (_req, res, _feature) => {
        res.status(403).json({ error: "Feature not available on your plan." });
        return false;
      });

      const res = await request(app).post("/api/sales-outreach/cadence/tick");

      expect(res.status).toBe(403);
      expect(tickCadence).not.toHaveBeenCalled();
    });
  });

  // ── GET /api/sales-outreach/prospects/:id/marketing-touches ─────────────────
  describe("GET /api/sales-outreach/prospects/:id/marketing-touches", () => {
    const PROSPECT = {
      id: "prospect-1",
      tenantDomain: "acme.com",
      name: "Jane Doe",
      email: "jane@fund.com",
      status: "new",
    };

    const RECIPIENT_ROW = {
      id: "recv-1",
      sendId: "send-1",
      sentAt: "2026-01-15T10:00:00Z",
      openedAt: "2026-01-15T14:00:00Z",
      clickedAt: null,
      status: "delivered",
    };

    const SEND_ROW = { id: "send-1", generatedEmailId: "email-1" };
    const EMAIL_ROW = { id: "email-1", subject: "Synozur Q1 Insights" };
    // email_recipients row that carries a resolved HubSpot contact ID for the
    // prospect's email address (Step 1a result).
    const LIST_RECIPIENT = { hubspotContactId: "hs-jane-123" };

    it("returns marketing touches for a prospect with matching sends", async () => {
      // DB call sequence: prospect → email_recipients (hs ids) →
      // email_send_recipients → email_sends → generated_emails
      pushDb(PROSPECT);
      pushDb(LIST_RECIPIENT);
      pushDb(RECIPIENT_ROW);
      pushDb(SEND_ROW);
      pushDb(EMAIL_ROW);

      const res = await request(app).get("/api/sales-outreach/prospects/prospect-1/marketing-touches");

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({
        sendId: "send-1",
        subject: "Synozur Q1 Insights",
        openedAt: "2026-01-15T14:00:00Z",
        clickedAt: null,
      });
    });

    it("returns empty array when prospect has no email address", async () => {
      // Returns early before any email_recipients lookup.
      pushDb({ ...PROSPECT, email: null });

      const res = await request(app).get("/api/sales-outreach/prospects/prospect-1/marketing-touches");

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    it("returns empty array when no send recipients match the prospect email", async () => {
      // prospect → email_recipients (empty) → email_send_recipients (empty) → early return
      pushDb(PROSPECT);
      pushDb(); // empty listRecipientRows (no hs ids from list)
      pushDb(); // empty recipientRows

      const res = await request(app).get("/api/sales-outreach/prospects/prospect-1/marketing-touches");

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    it("returns 404 when prospect does not exist", async () => {
      pushDb(); // no prospect found

      const res = await request(app).get("/api/sales-outreach/prospects/nonexistent/marketing-touches");

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/not found/i) });
    });

    it("returns 404 when prospect belongs to a different tenant", async () => {
      pushDb({ ...PROSPECT, tenantDomain: "other.com" });

      const res = await request(app).get("/api/sales-outreach/prospects/prospect-1/marketing-touches");

      expect(res.status).toBe(404);
    });

    it("returns touches via email_recipients.hubspotContactId when prospect.hubspotContactId is absent", async () => {
      // Represents the key scenario: prospect has no hubspotContactId, but the
      // marketing list resolved one. The endpoint should still find the send.
      pushDb({ ...PROSPECT, hubspotContactId: null });
      pushDb(LIST_RECIPIENT);  // email_recipients has hs-jane-123
      pushDb(RECIPIENT_ROW);   // email_send_recipients matched via hs id
      pushDb(SEND_ROW);
      pushDb(EMAIL_ROW);

      const res = await request(app).get("/api/sales-outreach/prospects/prospect-1/marketing-touches");

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].sendId).toBe("send-1");
    });

    it("falls back to email-only match when neither prospect nor list has a hubspotContactId", async () => {
      pushDb({ ...PROSPECT, hubspotContactId: null });
      pushDb(); // email_recipients returns no hs ids
      pushDb(RECIPIENT_ROW);
      pushDb(SEND_ROW);
      pushDb(EMAIL_ROW);

      const res = await request(app).get("/api/sales-outreach/prospects/prospect-1/marketing-touches");

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
    });
  });

  // ── POST /api/sales-outreach/campaigns/:id/import-csv ──────────────────────

  describe("POST /api/sales-outreach/campaigns/:id/import-csv", () => {
    const CAMPAIGN = { id: "camp-1", tenantDomain: "acme.com", name: "Q3 Outreach" };

    const CSV_ROWS = [
      { name: "Alice Smith", title: "VP of Marketing", companyName: "Acme Co", email: "alice@acme.com", linkedinUrl: "" },
      { name: "Bob Jones", title: "Director of Sales", companyName: "Beta Inc", email: "bob@beta.com", linkedinUrl: "https://linkedin.com/in/bobjones" },
    ];

    it("imports new contacts and returns imported + skipped counts", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      // select existing → empty (no prospects on this campaign yet)
      pushDb(); // resolves to []
      // per imported row: insert membership returning + flattened view fetch
      pushDb({ id: "p-1" });
      pushDb({ id: "p-1", name: "Alice Smith", email: "alice@acme.com" });
      pushDb({ id: "p-2" });
      pushDb({ id: "p-2", name: "Bob Jones", email: "bob@beta.com" });

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/import-csv")
        .send({ rows: CSV_ROWS });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ imported: 2, skipped: 0, total: 2 });
    });

    it("skips duplicates already on the campaign (by email)", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      // select existing → one prospect with alice's email
      pushDb({ email: "alice@acme.com", firstName: "Alice", lastName: "Smith" });
      // insert for Bob (the non-duplicate): membership + view
      pushDb({ id: "p-2" });
      pushDb({ id: "p-2", name: "Bob Jones", email: "bob@beta.com" });

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/import-csv")
        .send({ rows: CSV_ROWS });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ imported: 1, skipped: 1, total: 2 });
    });

    it("deduplicates within the batch itself (same email twice)", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      // select existing → none
      pushDb();
      // insert for the one unique row: membership + view
      pushDb({ id: "p-1" });
      pushDb({ id: "p-1", name: "Alice Smith", email: "alice@acme.com" });

      const duplicated = [CSV_ROWS[0], { ...CSV_ROWS[0] }]; // same email twice
      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/import-csv")
        .send({ rows: duplicated });

      expect(res.status).toBe(200);
      expect(res.body.imported).toBe(1);
      // Every input row is accounted for, including an intra-batch duplicate.
      expect(res.body.skipped).toBe(1);
      expect(res.body.total).toBe(2);
    });

    it("a retried import does not duplicate memberships (conflict-safe insert)", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      // select existing → empty (race: the pre-check missed the first attempt's rows)
      pushDb();
      const { addCampaignMembership } = await import("../prospect-contact-service");
      // Both rows conflict on (campaignId, contactId) — memberships already exist.
      vi.mocked(addCampaignMembership)
        .mockResolvedValueOnce({ membershipId: "p-1", created: false })
        .mockResolvedValueOnce({ membershipId: "p-2", created: false });

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/import-csv")
        .send({ rows: CSV_ROWS });

      expect(res.status).toBe(200);
      // No flattened-view fetches were consumed → nothing was re-inserted.
      expect(dbQ.length).toBe(0);
    });

    it("returns 400 when no rows have a name", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      // The route returns 400 before touching the DB.

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/import-csv")
        .send({ rows: [{ name: "", email: "nobody@example.com" }] });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/name/i) });
    });

    it("returns 404 when the campaign does not exist", async () => {
      vi.mocked(getCampaign).mockResolvedValue(undefined as any);

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/nonexistent/import-csv")
        .send({ rows: CSV_ROWS });

      expect(res.status).toBe(404);
    });

    it("imports contacts without an email (LinkedIn-only prospects)", async () => {
      vi.mocked(getCampaign).mockResolvedValue(CAMPAIGN as any);
      const noEmailRow = { name: "Carol Lee", title: "CRO", companyName: "Gamma Ltd", email: "", linkedinUrl: "https://linkedin.com/in/carollee" };
      // select existing → none
      pushDb();
      // insert: membership + view
      pushDb({ id: "p-9" });
      pushDb({ id: "p-9", name: "Carol Lee", email: null });

      const res = await request(app)
        .post("/api/sales-outreach/campaigns/camp-1/import-csv")
        .send({ rows: [noEmailRow] });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ imported: 1, skipped: 0 });
    });
  });

  // ── GET /api/sales-outreach/prospects/:id (marketing dossier read) ────────────

  describe("GET /api/sales-outreach/prospects/:id", () => {
    const PROSPECT_DOSSIER = {
      id: "pr-42",
      tenantDomain: "acme.com",
      contactId: "contact-42",
      name: "Alan Turing",
      title: "Head of Cryptography",
      companyName: "Bletchley Labs",
      email: "alan@bletchley.io",
      linkedinUrl: null,
      icpScore: 82,
      scoreBreakdown: null,
      status: "researching",
      disqualifiedReason: null,
      researchDossier: "Strong ICP fit; deeply technical buyer.",
      signals: { discoveryConfidence: "verified" },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    it("returns 401 when the feature guard rejects (unauthenticated)", async () => {
      vi.mocked(guardFeature).mockImplementation(async (_req, res, _feature) => {
        res.status(401).json({ error: "Not authenticated" });
        return false;
      });

      const res = await request(app).get("/api/sales-outreach/prospects/pr-42");

      expect(res.status).toBe(401);
    });

    it("returns 403 when the marketingContacts feature is not enabled", async () => {
      vi.mocked(guardFeature).mockImplementation(async (_req, res, feature) => {
        if (feature === "marketingContacts") {
          res.status(403).json({ error: "Feature not available on your plan." });
          return false;
        }
        return true;
      });

      const res = await request(app).get("/api/sales-outreach/prospects/pr-42");

      expect(res.status).toBe(403);
    });

    it("returns 404 when the prospect is not linked to any marketing contact in the tenant", async () => {
      // dbQ left empty → terminal() returns [] → destructure gives undefined → 404
      const res = await request(app).get("/api/sales-outreach/prospects/pr-42");

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ error: expect.stringMatching(/not found/i) });
    });

    it("returns 404 when the prospect belongs to a different tenant", async () => {
      // Cross-tenant: innerJoin on tenantDomain returns no rows
      const res = await request(app).get("/api/sales-outreach/prospects/pr-other-tenant");

      expect(res.status).toBe(404);
    });

    it("returns 200 with the dossier when the prospect is linked to a contact in this tenant", async () => {
      // pushDb(row) pushes [row] onto dbQ; terminal() pops [row] and destructures to row
      pushDb(PROSPECT_DOSSIER);

      const res = await request(app).get("/api/sales-outreach/prospects/pr-42");

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: "pr-42",
        name: "Alan Turing",
        icpScore: 82,
        researchDossier: "Strong ICP fit; deeply technical buyer.",
        signals: { discoveryConfidence: "verified" },
      });
      // Verify the feature guard was called with the marketingContacts key
      expect(guardFeature).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "marketingContacts",
      );
    });
  });

  describe("PATCH /api/sales-outreach/prospects/:id — person name fields", () => {
    const PROSPECT = {
      id: "pr-7",
      tenantDomain: "acme.com",
      contactId: "contact-7",
      name: "Mary Ann Smith",
      firstName: "Mary Ann",
      lastName: "Smith",
      title: null,
      companyName: null,
      email: null,
      linkedinUrl: null,
    };

    it("writes explicit first/last names without re-splitting a display name", async () => {
      pushDb(PROSPECT);
      pushDb({ ...PROSPECT, lastName: "Smith-Jones", name: "Mary Ann Smith-Jones" });
      const { updateContactPersonFields } = await import("../prospect-contact-service");

      const res = await request(app)
        .patch("/api/sales-outreach/prospects/pr-7")
        .send({ firstName: " Mary Ann ", lastName: "Smith-Jones" });

      expect(res.status).toBe(200);
      expect(updateContactPersonFields).toHaveBeenCalledWith(
        "contact-7",
        expect.objectContaining({ firstName: "Mary Ann", lastName: "Smith-Jones" }),
        expect.objectContaining({ execute: expect.any(Function) }),
      );
      expect(vi.mocked(updateContactPersonFields).mock.calls[0][1]).not.toHaveProperty("name");
    });

    it("keeps accepting a single display name", async () => {
      pushDb(PROSPECT);
      pushDb(PROSPECT);
      const { updateContactPersonFields } = await import("../prospect-contact-service");

      const res = await request(app)
        .patch("/api/sales-outreach/prospects/pr-7")
        .send({ name: " Mary Ann Smith " });

      expect(res.status).toBe(200);
      expect(updateContactPersonFields).toHaveBeenCalledWith(
        "contact-7",
        expect.objectContaining({ name: "Mary Ann Smith" }),
        expect.objectContaining({ execute: expect.any(Function) }),
      );
    });

    it("saves an email-only contact without inventing a name", async () => {
      const EMAIL_ONLY = { ...PROSPECT, name: "pat@example.com", firstName: null, lastName: null, email: "pat@example.com" };
      pushDb(EMAIL_ONLY);
      pushDb(EMAIL_ONLY);
      const { updateContactPersonFields } = await import("../prospect-contact-service");

      const res = await request(app)
        .patch("/api/sales-outreach/prospects/pr-7")
        .send({ firstName: "", lastName: "", email: "pat@example.com", title: "CFO" });

      expect(res.status).toBe(200);
      expect(updateContactPersonFields).toHaveBeenCalledWith(
        "contact-7",
        expect.objectContaining({ firstName: null, lastName: null, email: "pat@example.com", title: "CFO" }),
        expect.objectContaining({ execute: expect.any(Function) }),
      );
      expect(vi.mocked(updateContactPersonFields).mock.calls[0][1]).not.toHaveProperty("name");
    });

    it("rejects an edit that leaves no name, email, or LinkedIn", async () => {
      pushDb(PROSPECT);
      const { updateContactPersonFields } = await import("../prospect-contact-service");

      const res = await request(app)
        .patch("/api/sales-outreach/prospects/pr-7")
        .send({ firstName: "  ", lastName: "" });

      expect(res.status).toBe(400);
      expect(updateContactPersonFields).not.toHaveBeenCalled();
    });
  });
});
