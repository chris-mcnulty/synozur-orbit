import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { marketingContacts, emailSends, emailSendRecipients } from "@shared/schema";

const state = vi.hoisted(() => ({
  db: null as any,
  tenant: "standalone.test",
  market: "market-1",
  role: "Domain Admin",
  allowed: true,
  sgSend: vi.fn(),
}));

vi.mock("../../db", () => ({ get db() { return state.db; } }));
vi.mock("../../context", () => ({
  getRequestContext: async () => ({
    tenantDomain: state.tenant,
    marketId: state.market,
    userId: "operator-1",
    userRole: state.role,
  }),
}));
vi.mock("../../storage", () => ({
  storage: {
    getTenantByDomain: async () => ({ plan: "enterprise", name: "Standalone Co", mailingAddress: "123 Main St" }),
    getUser: async () => ({ id: "operator-1", name: "Ada Operator", role: state.role }),
    getHubspotConnection: async () => null,
  },
}));
vi.mock("../plan-policy", () => ({ checkFeatureAccessAsync: async () => ({ allowed: state.allowed }) }));
vi.mock("../hubspot-email-sync", () => ({
  isHubspotGoverned: async () => false,
  pullSubscriptionStatus: vi.fn(async () => ({ optedOut: new Set<string>() })),
  requireHubspotConsent: vi.fn(async () => new Set<string>()),
}));
vi.mock("../hubspot-contact-resolver", () => ({
  resolveSendRecipientContacts: vi.fn(async () => undefined),
}));
vi.mock("../hubspot-timeline", () => ({
  pushSentEventsForSend: vi.fn(async () => undefined),
  pushEmailTimelineEvent: vi.fn(async () => undefined),
}));
vi.mock("../marketing-workflow-service", () => ({ fireContactEvent: vi.fn() }));
vi.mock("../../routes/hubspot-outbound-readiness", () => ({ registerHubspotOutboundReadiness: vi.fn() }));
vi.mock("@sendgrid/mail", () => ({
  default: {
    setApiKey: vi.fn(),
    send: (...args: any[]) => state.sgSend(...args),
  },
}));

import {
  classifyEngagement,
  evaluateContactEngagement,
  extractHubspotUnengagedSignal,
  getTenantEngagementPolicy,
  resolveTenantEngagementSettings,
} from "../contact-engagement-service";
import { registerMarketingContactsRoutes } from "../../routes/marketing-contacts";
import { evaluateSegmentRule } from "../segment-evaluation-service";
import { evaluateSegmentRules } from "../marketing-contact-service";
import { dispatchEmailSend, deliverEmailSend } from "../email-campaign-sender";

describe("contact engagement classifier — pure rules", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  const old = new Date(now - 200 * 86_400_000);
  const recent = new Date(now - 10 * 86_400_000);

  it("never labels contacts with no delivery history as unengaged", () => {
    expect(classifyEngagement({ deliveredInWindow: 0 }, 180, 5, now)).toBe("unknown");
    const summary = evaluateContactEngagement({ deliveredInWindow: 0, metadata: null }, { now });
    expect(summary.status).toBe("unknown");
    expect(summary.nativeStatus).toBe("unknown");
    expect(summary.source).toBe("none");
    expect(summary.hubspotUnengaged).toBe(false);
  });

  it("requires both lookback window age and minimum delivered emails for Orbit unengaged", () => {
    expect(classifyEngagement({ deliveredInWindow: 5, firstDeliveredAt: old }, 180, 5, now)).toBe("unengaged");
    expect(classifyEngagement({ deliveredInWindow: 4, firstDeliveredAt: old }, 180, 5, now)).toBe("unknown");
    expect(classifyEngagement({ deliveredInWindow: 5, firstDeliveredAt: recent }, 180, 5, now)).toBe("unknown");
  });

  it("surfaces stored HubSpot unengaged signal without HubSpot connected, while recent Orbit engagement wins", () => {
    const hsFlag = { hubspotSourceSnapshot: { unengaged: true } };
    expect(extractHubspotUnengagedSignal(hsFlag, 5)).toBe(true);
    const hsSummary = evaluateContactEngagement({ deliveredInWindow: 0, metadata: hsFlag }, { now });
    expect(hsSummary.status).toBe("unengaged");
    expect(hsSummary.nativeStatus).toBe("unknown");
    expect(hsSummary.source).toBe("hubspot");
    expect(hsSummary.hubspotUnengaged).toBe(true);

    // Recent Orbit click/reply/form overrides stale HubSpot unengaged flag.
    const reEngaged = evaluateContactEngagement(
      { deliveredInWindow: 5, firstDeliveredAt: old, lastStrongAt: recent, metadata: hsFlag },
      { now },
    );
    expect(reEngaged.status).toBe("engaged");
    expect(reEngaged.source).toBe("orbit");
    expect(reEngaged.hubspotUnengaged).toBe(true);
  });

  it("resolves tenant engagement settings with safe fallbacks to 180 days / 5 deliveries", () => {
    expect(resolveTenantEngagementSettings(null)).toEqual({
      windowDays: 180,
      minDelivered: 5,
      defaultExcludeUnengaged: false,
      defaultMarketingContactsOnly: false,
    });
    expect(resolveTenantEngagementSettings({
      engagementWindowDays: 45,
      engagementMinDelivered: 3,
      defaultExcludeUnengaged: true,
      defaultMarketingContactsOnly: true,
    })).toEqual({
      windowDays: 45,
      minDelivered: 3,
      defaultExcludeUnengaged: true,
      defaultMarketingContactsOnly: true,
    });
    // Out-of-range values fall back safely
    expect(resolveTenantEngagementSettings({
      engagementWindowDays: 0,
      engagementMinDelivered: 500,
    })).toEqual({
      windowDays: 180,
      minDelivered: 5,
      defaultExcludeUnengaged: false,
      defaultMarketingContactsOnly: false,
    });
  });
});

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
function app() {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    (req as any).session = { userId: "operator-1" };
    next();
  });
  registerMarketingContactsRoutes(server);
  return server;
}

describe.skipIf(!process.env.DATABASE_URL)("marketing contact & engagement controls — PostgreSQL persistence and delivery", () => {
  beforeAll(async () => {
    await client.connect();
    state.db = drizzle(client);
    for (const table of [
      "tenants", "users", "markets", "generated_emails", "email_sender_identities",
      "email_campaign_variants", "marketing_audit_log",
      "marketing_contacts", "marketing_segments", "marketing_segment_members",
      "marketing_contact_segments", "marketing_contact_events", "email_recipients", "email_recipient_lists",
      "email_suppressions", "email_subscription_types", "email_subscription_preferences",
      "contact_import_protections", "contact_import_hold_reviews", "hubspot_connections",
      "prospects", "outreach_campaigns", "email_send_recipients", "email_sends",
      "marketing_workflow_enrollments", "outreach_touches",
    ]) {
      await client.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL)`);
    }
    await client.query(
      readFileSync("migrations/0118_contact_management.sql", "utf8")
        .replaceAll("CREATE TABLE IF NOT EXISTS", "CREATE TEMP TABLE IF NOT EXISTS"),
    );
    await client.query(
      readFileSync("migrations/0119_contact_change_history.sql", "utf8")
        .replaceAll("CREATE TABLE IF NOT EXISTS", "CREATE TEMP TABLE IF NOT EXISTS")
        .replaceAll("record_contact_change()", "pg_temp.record_contact_change()"),
    );
    await client.query(
      readFileSync("migrations/0134_marketing_contact_and_engagement_controls.sql", "utf8")
        .replaceAll("record_contact_change()", "pg_temp.record_contact_change()"),
    );
    await client.query(
      readFileSync("migrations/0135_tenant_engagement_settings.sql", "utf8"),
    );
  });

  afterAll(async () => {
    await client.end();
  });

  beforeEach(async () => {
    state.sgSend.mockReset().mockResolvedValue([{ headers: { "x-message-id": "sg-1" } }]);
    await client.query(`
      TRUNCATE pg_temp.contact_change_history, pg_temp.marketing_audit_log,
        pg_temp.email_send_recipients, pg_temp.email_sends, pg_temp.generated_emails,
        pg_temp.email_recipients, pg_temp.email_recipient_lists, pg_temp.email_suppressions,
        pg_temp.marketing_contact_events, pg_temp.marketing_segment_members,
        pg_temp.marketing_segments, pg_temp.marketing_contact_segments,
        pg_temp.prospects, pg_temp.outreach_campaigns, pg_temp.marketing_contacts,
        pg_temp.tenants, pg_temp.users CASCADE;

      INSERT INTO pg_temp.tenants(id, domain, name, plan, mailing_address)
      VALUES ('t-1', 'standalone.test', 'Standalone Co', 'enterprise', '123 Main St');

      INSERT INTO pg_temp.users(id, email, password, name, role, company, avatar)
      VALUES ('operator-1', 'ada@standalone.test', 'x', 'Ada Operator', 'Domain Admin', 'Standalone Co', 'a');

      INSERT INTO pg_temp.generated_emails(id, tenant_domain, market_id, subject, html_body, text_body, status, created_by)
      VALUES ('email-1', 'standalone.test', 'market-1', 'Monthly Update', '<p>Hello</p>', 'Hello', 'approved', 'operator-1');

      -- Five contacts covering every state:
      -- 1) engaged-mkt: marketing contact, clicked recently -> engaged
      -- 2) unengaged-orbit: marketing contact, 5 deliveries spanning > 180d, no clicks -> unengaged (orbit)
      -- 3) unengaged-hs: marketing contact, 0 Orbit deliveries, HubSpot unengaged signal -> unengaged (hubspot)
      -- 4) unknown-new: marketing contact, 0 deliveries -> unknown
      -- 5) non-mkt: explicitly non-marketing contact, 0 deliveries -> unknown + non-marketing
      INSERT INTO pg_temp.marketing_contacts(id, tenant_domain, email, first_name, is_marketing_contact, email_opt_out, email_opt_out_source, metadata) VALUES
        ('engaged-mkt',     'standalone.test', 'engaged@example.test',      'Engaged',   true,  false, null, null),
        ('unengaged-orbit', 'standalone.test', 'unengaged@example.test',    'Unengaged', true,  false, null, null),
        ('unengaged-hs',    'standalone.test', 'hs-unengaged@example.test', 'HS Quiet',  true,  false, null, '{"hubspotSourceSnapshot":{"source":"hubspot","unengaged":true,"marketingStatus":"false"}}'::jsonb),
        ('unknown-new',     'standalone.test', 'new@example.test',          'New',       true,  false, null, '{"hubspotSourceSnapshot":{"source":"hubspot","sendsSinceLastEngagement":""}}'::jsonb),
        ('non-mkt',         'standalone.test', 'nonmkt@example.test',       'NonMkt',    false, false, null, null);

      -- Historical send rows for Orbit delivery history
      INSERT INTO pg_temp.email_sends(id, tenant_domain, market_id, generated_email_id, status, created_by) VALUES
        ('hist-1', 'standalone.test', 'market-1', 'email-1', 'sent', 'operator-1'),
        ('hist-2', 'standalone.test', 'market-1', 'email-1', 'sent', 'operator-1'),
        ('hist-3', 'standalone.test', 'market-1', 'email-1', 'sent', 'operator-1'),
        ('hist-4', 'standalone.test', 'market-1', 'email-1', 'sent', 'operator-1'),
        ('hist-5', 'standalone.test', 'market-1', 'email-1', 'sent', 'operator-1'),
        ('hist-6', 'standalone.test', 'market-1', 'email-1', 'sent', 'operator-1');

      -- unengaged-orbit: first delivered 200 days ago, plus 5 deliveries inside the 180-day window, zero clicks
      INSERT INTO pg_temp.email_send_recipients(send_id, tenant_domain, email, unsubscribe_token, status, delivered_at) VALUES
        ('hist-1', 'standalone.test', 'unengaged@example.test', 'tok-u1', 'delivered', now() - interval '200 days'),
        ('hist-2', 'standalone.test', 'unengaged@example.test', 'tok-u2', 'delivered', now() - interval '150 days'),
        ('hist-3', 'standalone.test', 'unengaged@example.test', 'tok-u3', 'delivered', now() - interval '120 days'),
        ('hist-4', 'standalone.test', 'unengaged@example.test', 'tok-u4', 'delivered', now() - interval '90 days'),
        ('hist-5', 'standalone.test', 'unengaged@example.test', 'tok-u5', 'delivered', now() - interval '60 days'),
        ('hist-6', 'standalone.test', 'unengaged@example.test', 'tok-u6', 'delivered', now() - interval '30 days');

      -- engaged-mkt: clicked 5 days ago
      INSERT INTO pg_temp.marketing_contact_events(contact_id, tenant_domain, event_type, occurred_at)
      VALUES ('engaged-mkt', 'standalone.test', 'email_click', now() - interval '5 days');

      INSERT INTO pg_temp.email_recipient_lists(id, tenant_domain, market_id, name, created_by)
      VALUES ('list-all', 'standalone.test', 'market-1', 'All Contacts', 'operator-1');

      INSERT INTO pg_temp.email_recipients(list_id, tenant_domain, email, name, status) VALUES
        ('list-all', 'standalone.test', 'engaged@example.test',      'Engaged',   'active'),
        ('list-all', 'standalone.test', 'unengaged@example.test',    'Unengaged', 'active'),
        ('list-all', 'standalone.test', 'hs-unengaged@example.test', 'HS Quiet',  'active'),
        ('list-all', 'standalone.test', 'new@example.test',          'New',       'active'),
        ('list-all', 'standalone.test', 'nonmkt@example.test',       'NonMkt',    'active');

      TRUNCATE pg_temp.contact_change_history;
    `);
  });

  it("toggles marketing contact status individually and in bulk with contact history audit entries", async () => {
    const server = app();

    // Single-contact toggle
    const patchRes = await request(server)
      .patch("/api/marketing-contacts/unknown-new")
      .send({ isMarketingContact: false });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.contact.isMarketingContact).toBe(false);

    const historyAfterSingle = await request(server).get("/api/marketing-contacts/unknown-new/history");
    expect(historyAfterSingle.status).toBe(200);
    expect(historyAfterSingle.body.entries[0]).toMatchObject({
      actorId: "operator-1",
      actorName: "Ada Operator",
      origin: "manual",
      action: "identity_updated",
      changedFields: ["is_marketing_contact"],
    });

    // Bulk update (unknown-new and non-mkt become marketing; engaged-mkt already marketing -> unchanged)
    const bulkRes = await request(server)
      .post("/api/marketing-contacts/bulk-marketing-status")
      .send({ contactIds: ["unknown-new", "non-mkt", "engaged-mkt"], isMarketingContact: true });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body).toMatchObject({ ok: true, isMarketingContact: true, updated: 2, unchanged: 1 });

    const historyAfterBulk = await request(server).get("/api/marketing-contacts/non-mkt/history");
    expect(historyAfterBulk.body.entries).toHaveLength(1);
    expect(historyAfterBulk.body.entries[0].changedFields).toEqual(["is_marketing_contact"]);
  });

  it("filters GET /api/marketing-contacts by marketingContact and engagement status", async () => {
    const server = app();

    const nonMktRes = await request(server).get("/api/marketing-contacts?marketingContact=non_marketing");
    expect(nonMktRes.status).toBe(200);
    expect(nonMktRes.body.data.map((c: any) => c.id)).toEqual(["non-mkt"]);

    const unengagedRes = await request(server).get("/api/marketing-contacts?engagement=unengaged");
    expect(unengagedRes.status).toBe(200);
    expect(new Set(unengagedRes.body.data.map((c: any) => c.id))).toEqual(new Set(["unengaged-orbit", "unengaged-hs"]));
    const orbitRow = unengagedRes.body.data.find((c: any) => c.id === "unengaged-orbit");
    const hsRow = unengagedRes.body.data.find((c: any) => c.id === "unengaged-hs");
    expect(orbitRow.engagement).toMatchObject({ status: "unengaged", nativeStatus: "unengaged", source: "orbit", deliveredInWindow: 5 });
    expect(hsRow.engagement).toMatchObject({ status: "unengaged", nativeStatus: "unknown", source: "hubspot", hubspotUnengaged: true });

    const unknownRes = await request(server).get("/api/marketing-contacts?engagement=unknown");
    expect(new Set(unknownRes.body.data.map((c: any) => c.id))).toEqual(new Set(["unknown-new", "non-mkt"]));

    const engagedRes = await request(server).get("/api/marketing-contacts?engagement=engaged");
    expect(engagedRes.body.data.map((c: any) => c.id)).toEqual(["engaged-mkt"]);
  });

  it("evaluates both modern and legacy dynamic segment rules on isMarketingContact and engagementStatus", async () => {
    const modernIds = await evaluateSegmentRule("standalone.test", {
      logic: "AND",
      conditions: [
        { type: "field", field: "isMarketingContact", operator: "eq", value: "true" },
        { type: "field", field: "engagementStatus", operator: "neq", value: "unengaged" },
      ],
    });
    expect(new Set(modernIds)).toEqual(new Set(["engaged-mkt", "unknown-new"]));

    const legacyContacts = await evaluateSegmentRules("standalone.test", [
      { field: "isMarketingContact", op: "eq", value: "true" },
      { field: "engagementStatus", op: "eq", value: "unengaged" },
    ]);
    expect(new Set(legacyContacts.map(c => c.id))).toEqual(new Set(["unengaged-orbit", "unengaged-hs"]));

    // HTTP integration check on legacy segment preview route
    const server = app();
    const previewRes = await request(server)
      .post("/api/marketing-contacts/segments/preview")
      .send({
        rules: [
          { field: "isMarketingContact", op: "eq", value: "true" },
          { field: "engagementStatus", op: "in", value: ["engaged", "unknown"] },
        ],
      });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.count).toBe(2);
    expect(new Set(previewRes.body.contacts.map((c: any) => c.id))).toEqual(new Set(["engaged-mkt", "unknown-new"]));

    const invalidPreview = await request(server)
      .post("/api/marketing-contacts/segments/preview")
      .send({ rules: [{ field: "engagementStatus", op: "eq", value: "bogus" }] });
    expect(invalidPreview.status).toBe(400);
  });

  it("persists send-time exclusion flags on queued sends and applies them at delivery without altering opt-out/hold state", async () => {
    const [email] = await state.db.select().from(
      (await import("@shared/schema")).generatedEmails,
    );

    const queued = await dispatchEmailSend({
      tenantDomain: "standalone.test",
      marketId: "market-1",
      email,
      listId: "list-all",
      createdBy: "operator-1",
      baseUrl: "https://app.example.test",
      excludeUnengaged: true,
      marketingContactsOnly: true,
    });
    expect(queued.queued).toBe(true);
    expect(queued.send.excludeUnengaged).toBe(true);
    expect(queued.send.marketingContactsOnly).toBe(true);

    // Stub SendGrid connector env + fetch for deliverEmailSend
    process.env.REPLIT_CONNECTORS_HOSTNAME = "connectors.test";
    process.env.REPL_IDENTITY = "test-identity";
    const origFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      items: [{ settings: { api_key: "SG.test", from_email: "news@standalone.test" } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    try {
      const delivered = await deliverEmailSend({
        tenantDomain: "standalone.test",
        marketId: "market-1",
        email,
        listId: "list-all",
        createdBy: "operator-1",
        baseUrl: "https://app.example.test",
        excludeUnengaged: queued.send.excludeUnengaged,
        marketingContactsOnly: queued.send.marketingContactsOnly,
      }, queued.send.id);

      // Only engaged-mkt and unknown-new should be sent!
      // non-mkt -> non_marketing_contact
      // unengaged-orbit & unengaged-hs -> unengaged_contact
      expect(delivered.sentCount).toBe(2);
      const rows = await state.db.select().from(emailSendRecipients)
        .where(eq(emailSendRecipients.sendId, queued.send.id));
      const sentEmails = rows.filter((r: any) => r.status === "sent").map((r: any) => r.email);
      expect(new Set(sentEmails)).toEqual(new Set(["engaged@example.test", "new@example.test"]));

      const skipped = rows.filter((r: any) => r.status === "suppressed");
      expect(skipped.map((r: any) => [r.email, r.suppressionReason]).sort()).toEqual([
        ["hs-unengaged@example.test", "unengaged_contact"],
        ["nonmkt@example.test", "non_marketing_contact"],
        ["unengaged@example.test", "unengaged_contact"],
      ]);

      // Verify send-time exclusions NEVER modified opt-out or hold state!
      const contactsAfter = await state.db.select().from(marketingContacts)
        .where(eq(marketingContacts.tenantDomain, "standalone.test"));
      expect(contactsAfter.every((c: any) => c.emailOptOut === false && c.emailOptOutSource === null)).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
      delete process.env.REPLIT_CONNECTORS_HOSTNAME;
      delete process.env.REPL_IDENTITY;
    }
  });

  it("applies tenant-configured engagement thresholds across contact list, detail, segments, and send-time exclusions", async () => {
    // Default 180d / 5 deliveries classifies unengaged-orbit (5 deliveries in 180d, first 200d ago) as unengaged.
    // Raise min_delivered to 6 and tighten window to 90 days:
    //  - unengaged-orbit only has 3 deliveries in the last 90 days (90d, 60d, 30d) -> becomes "unknown"
    //  - Add a new contact with 3 deliveries over 100 days (100d, 50d, 20d) -> stays "unknown" at 6, becomes "unengaged" at 90d / 2!
    await client.query(`
      UPDATE pg_temp.tenants
      SET engagement_window_days = 90,
          engagement_min_delivered = 6,
          default_exclude_unengaged = true,
          default_marketing_contacts_only = true
      WHERE domain = 'standalone.test';
    `);

    const policy = await getTenantEngagementPolicy("standalone.test", state.db);
    expect(policy).toEqual({
      windowDays: 90,
      minDelivered: 6,
      defaultExcludeUnengaged: true,
      defaultMarketingContactsOnly: true,
    });

    const server = app();

    // 1) Contact list & detail reflect the stricter 90d / 6 threshold: unengaged-orbit is no longer unengaged.
    const unengagedList = await request(server).get("/api/marketing-contacts?engagement=unengaged");
    expect(unengagedList.status).toBe(200);
    expect(unengagedList.body.data.map((c: any) => c.id)).toEqual(["unengaged-hs"]);

    const detailRes = await request(server).get("/api/marketing-contacts/unengaged-orbit");
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.engagement).toMatchObject({
      status: "unknown",
      nativeStatus: "unknown",
      windowDays: 90,
      minDelivered: 6,
    });

    // 2) Modern and legacy segment evaluation both respect 90d / 6
    const modernUnengaged = await evaluateSegmentRule("standalone.test", {
      logic: "AND",
      conditions: [{ type: "field", field: "engagementStatus", operator: "eq", value: "unengaged" }],
    });
    expect(modernUnengaged).toEqual(["unengaged-hs"]);

    const legacyUnengaged = await evaluateSegmentRules("standalone.test", [
      { field: "engagementStatus", op: "eq", value: "unengaged" },
    ]);
    expect(legacyUnengaged.map(c => c.id)).toEqual(["unengaged-hs"]);

    // 3) Lower threshold to 90d / 2 -> unengaged-orbit (3 deliveries in last 90d, first 200d ago) becomes unengaged again
    //    and send-time exclusion uses the tenant's 90-day window in its suppression detail.
    await client.query(`
      UPDATE pg_temp.tenants
      SET engagement_window_days = 90, engagement_min_delivered = 2
      WHERE domain = 'standalone.test';
    `);

    const detailAfterLower = await request(server).get("/api/marketing-contacts/unengaged-orbit");
    expect(detailAfterLower.body.engagement).toMatchObject({
      status: "unengaged",
      nativeStatus: "unengaged",
      windowDays: 90,
      minDelivered: 2,
    });

    const [email] = await state.db.select().from(
      (await import("@shared/schema")).generatedEmails,
    );
    const queued = await dispatchEmailSend({
      tenantDomain: "standalone.test",
      marketId: "market-1",
      email,
      listId: "list-all",
      createdBy: "operator-1",
      baseUrl: "https://app.example.test",
      excludeUnengaged: true,
      marketingContactsOnly: false,
    });

    process.env.REPLIT_CONNECTORS_HOSTNAME = "connectors.test";
    process.env.REPL_IDENTITY = "test-identity";
    const origFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      items: [{ settings: { api_key: "SG.test", from_email: "news@standalone.test" } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    try {
      await deliverEmailSend({
        tenantDomain: "standalone.test",
        marketId: "market-1",
        email,
        listId: "list-all",
        createdBy: "operator-1",
        baseUrl: "https://app.example.test",
        excludeUnengaged: true,
        marketingContactsOnly: false,
      }, queued.send.id);

      const rows = await state.db.select().from(emailSendRecipients)
        .where(eq(emailSendRecipients.sendId, queued.send.id));
      const orbitSuppressed = rows.find((r: any) => r.email === "unengaged@example.test");
      expect(orbitSuppressed?.status).toBe("suppressed");
      expect(orbitSuppressed?.suppressionReason).toBe("unengaged_contact");
      expect(orbitSuppressed?.errorMessage).toContain("last 90 days");
    } finally {
      globalThis.fetch = origFetch;
      delete process.env.REPLIT_CONNECTORS_HOSTNAME;
      delete process.env.REPL_IDENTITY;
    }

    // 4) Missing tenant falls back safely to 180d / 5 deliveries
    const fallbackPolicy = await getTenantEngagementPolicy("missing.test", state.db);
    expect(fallbackPolicy).toEqual({
      windowDays: 180,
      minDelivered: 5,
      defaultExcludeUnengaged: false,
      defaultMarketingContactsOnly: false,
    });
  });
});
