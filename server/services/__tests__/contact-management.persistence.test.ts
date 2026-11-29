import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { marketingContacts, marketingSegments } from "@shared/schema";

const state = vi.hoisted(() => ({ db: null as any, tenant: "a.test", market: "market-a", role: "Domain Admin", allowed: true }));
vi.mock("../../db", () => ({ get db() { return state.db; } }));
vi.mock("../../context", () => ({ getRequestContext: async () => ({
  tenantDomain: state.tenant, marketId: state.market, userId: "operator", userRole: state.role,
}) }));
vi.mock("../../storage", () => ({ storage: {
  getTenantByDomain: async () => ({ plan: "enterprise" }),
  getUser: async () => ({ id: "operator", name: "Test author", role: state.role }),
} }));
vi.mock("../plan-policy", () => ({ checkFeatureAccessAsync: async () => ({ allowed: state.allowed }) }));
vi.mock("../hubspot-email-sync", () => ({
  isHubspotGoverned: async () => false, pullSubscriptionStatus: vi.fn(),
  requireHubspotConsent: vi.fn(() => { throw new Error("External consent requests are forbidden in persistence verification"); }),
}));
vi.mock("../marketing-workflow-service", () => ({ fireContactEvent: vi.fn() }));
vi.mock("../../routes/hubspot-outbound-readiness", () => ({ registerHubspotOutboundReadiness: vi.fn() }));
vi.mock("../hubspot-integration", () => ({ listAllContactsFromHubspotList: async () => [{
  email: "old@example.test", hubspotContactId: "crm-friend", firstName: "CRM friend",
}] }));
import { registerMarketingContactsRoutes } from "../../routes/marketing-contacts";
import { savePerson, validatePerson } from "../contact-management";
import { cleanAudience, previewAudience, addressRestrictions } from "../audience-cleanup";
import { upsertContact, enrichContactFromHubSpot, resolveSegmentContacts } from "../marketing-contact-service";
import { refreshSegmentMembership } from "../segment-evaluation-service";
import { syncHubspotListSegment } from "../hubspot-list-segment-service";
import { ensureContactForPerson, mergeContacts, updateContactPersonFields } from "../prospect-contact-service";
import { editCampaignContact } from "../campaign-contact-edit-service";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
function app(authenticated = true) {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => { (req as any).session = authenticated ? { userId: "operator" } : {}; next(); });
  registerMarketingContactsRoutes(server);
  return server;
}
const base = "/api/marketing-contacts";
const person = { email: null, firstName: "Old", lastName: "Friend", company: null, jobTitle: null, linkedinUrl: null, lifecycleStage: "subscriber" };
describe.skipIf(!process.env.DATABASE_URL)("practical contacts — isolated PostgreSQL and HTTP", () => {
  beforeAll(async () => {
    await client.connect();
    state.db = drizzle(client);
    // All runtime reads and writes in this suite resolve to connection-local
    // temporary tables. Never clean up real contacts or invoke external APIs.
    for (const table of ["marketing_contacts", "marketing_segments", "marketing_segment_members",
      "marketing_contact_segments", "marketing_contact_events", "email_recipients", "email_recipient_lists",
      "email_suppressions", "email_subscription_types", "email_subscription_preferences",
      "contact_import_protections", "contact_import_hold_reviews", "hubspot_connections",
      "prospects", "outreach_campaigns", "email_send_recipients", "email_sends", "marketing_workflow_enrollments", "outreach_touches"]) {
      await client.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL)`);
    }
    await client.query(readFileSync("migrations/0118_contact_management.sql", "utf8").replaceAll("CREATE TABLE IF NOT EXISTS", "CREATE TEMP TABLE IF NOT EXISTS"));
    const tables = await client.query(`SELECT relname FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND relkind='r'`);
    expect(tables.rows.length).toBe(21);
  });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => {
    state.tenant = "a.test"; state.market = "market-a"; state.role = "Domain Admin"; state.allowed = true;
    await client.query(`TRUNCATE pg_temp.marketing_workflow_enrollments,pg_temp.outreach_touches,
      pg_temp.contact_relationship_notes,pg_temp.audience_contact_exclusions,
      pg_temp.marketing_segment_members,pg_temp.marketing_segments,pg_temp.marketing_contact_segments,
      pg_temp.email_recipients,pg_temp.email_recipient_lists,pg_temp.email_suppressions,
      pg_temp.marketing_contact_events,pg_temp.marketing_contacts,pg_temp.contact_import_protections,
      pg_temp.contact_import_hold_reviews,pg_temp.email_subscription_preferences,pg_temp.email_subscription_types,
      pg_temp.prospects,pg_temp.outreach_campaigns,pg_temp.email_send_recipients,pg_temp.email_sends;
      INSERT INTO pg_temp.marketing_contacts(id,tenant_domain,email,first_name,hubspot_contact_id,email_opt_out) VALUES
        ('friend','a.test','old@example.test','Old friend','crm-friend',false),
        ('optout','a.test','optout@example.test','Unsubscribed person',null,true),
        ('missing','a.test',null,'Phone friend',null,false),
        ('blocked','a.test','blocked@example.test','Suppressed person',null,false),
        ('soft','a.test','soft@example.test','Temporary bounce',null,false),
        ('foreign','b.test','private@example.test','Private',null,false);
      INSERT INTO pg_temp.email_suppressions(tenant_domain,email,reason) VALUES ('a.test','blocked@example.test','bounce');
      INSERT INTO pg_temp.marketing_segments(id,tenant_domain,name,source,rule_json,created_by) VALUES
        ('static','a.test','Static friends','static','{}','operator'),
        ('dynamic','a.test','Dynamic friends','rules','{"logic":"AND","conditions":[{"type":"field","field":"source","operator":"eq","value":"manual"}]}','operator'),
        ('mirror','a.test','CRM friends','hubspot_list','{}','operator');
      INSERT INTO pg_temp.marketing_segment_members(tenant_domain,segment_id,contact_id)
        SELECT 'a.test',s,c FROM unnest(ARRAY['static','dynamic','mirror']) s CROSS JOIN unnest(ARRAY['friend','optout','missing','blocked','soft']) c;
      INSERT INTO pg_temp.marketing_contact_segments(id,tenant_domain,name,rules)
        VALUES ('legacy','a.test','Legacy friends','[{"field":"source","op":"eq","value":"manual"}]');
      INSERT INTO pg_temp.email_recipient_lists(id,tenant_domain,market_id,name,created_by)
        VALUES ('list','a.test','market-a','Friends','operator'),('other-market','a.test','market-b','Private market','operator');
      INSERT INTO pg_temp.email_recipients(id,list_id,tenant_domain,email,name,status)
        VALUES ('entry-old','list','a.test','old@example.test','Old friend','active'),
        ('entry-optout','list','a.test','optout@example.test','Unsubscribed','unsubscribed'),
        ('entry-blocked','list','a.test','blocked@example.test','Suppressed','active');
    `);
  });
  it("creates a named person without email or LinkedIn and rejects malformed or empty identities", async () => {
    const response = await request(app()).post(base).send(person);
    expect(response.status).toBe(201);
    const row = (await client.query("SELECT * FROM pg_temp.marketing_contacts WHERE id=$1", [response.body.contactId])).rows[0];
    expect(row.email).toBeNull(); expect(row.first_name).toBe("Old");
    expect((await request(app()).post(base).send({})).status).toBe(400);
    expect((await request(app()).post(base).send({ ...person, email: "bad@@mail" })).status).toBe(400);
    expect(() => validatePerson({ ...person, email: "not an email" })).toThrow("valid email");
  });
  it("clears an email in place, retains list relationships and blocks automatic restoration", async () => {
    expect((await request(app()).patch(`${base}/friend`).send({ email: "" })).status).toBe(200);
    const [saved] = await state.db.select().from(marketingContacts).where(eq(marketingContacts.id, "friend"));
    expect(saved.email).toBeNull(); expect(saved.firstName).toBe("Old friend");
    expect(saved.metadata.previousEmails).toEqual(["old@example.test"]);
    const auto = await upsertContact({ tenantDomain: "a.test", email: "old@example.test", hubspotContactId: "crm-friend", source: "hubspot" });
    expect(auto.contact.id).toBe("friend"); expect(auto.contact.email).toBeNull();
    await enrichContactFromHubSpot({ tenantDomain: "a.test", email: "old@example.test", hubspotContactId: "crm-friend" });
    const memberships = await request(app()).get(`${base}/friend/audiences`);
    expect(memberships.status).toBe(200);
    expect(memberships.body.find((m: any) => m.entryId === "entry-old")).toMatchObject({ email: "old@example.test", member: true });
    expect(memberships.body.filter((m: any) => m.member)).toHaveLength(5);
    expect((await previewAudience("a.test", "market-a", "list", "list")).usable).toBe(0);
    expect((await request(app()).post(base).send({ ...person, email: "old@example.test" })).status).toBe(409);
  });
  it("keeps unsubscribe restrictions on old and new addresses and enforces current identity uniqueness", async () => {
    const response = await request(app()).patch(`${base}/optout`).send({ email: "corrected@example.test" });
    expect(response.status).toBe(200); expect(response.body.contact.emailOptOut).toBe(true);
    const blocks = await addressRestrictions("a.test", ["optout@example.test", "corrected@example.test"]);
    expect(blocks.has("optout@example.test")).toBe(true); expect(blocks.has("corrected@example.test")).toBe(true);
    expect((await request(app()).patch(`${base}/friend`).send({ email: "corrected@example.test" })).status).toBe(409);
    expect((await request(app()).patch(`${base}/friend`).send({ email: "bad address" })).status).toBe(400);
  });
  it("honors intentional campaign email edits after a Contacts correction without allowing automatic refill", async () => {
    await request(app()).patch(`${base}/friend`).send({ email: "" });
    await client.query(`INSERT INTO pg_temp.outreach_campaigns(id,tenant_domain,name,created_by) VALUES ('campaign','a.test','Friends','operator');
      INSERT INTO pg_temp.prospects(id,contact_id,tenant_domain,campaign_id) VALUES ('membership','friend','a.test','campaign');`);
    await editCampaignContact("a.test", "market-a", "membership", { email: "corrected@example.test" }, { familiarity: "known" });
    await updateContactPersonFields("friend", { email: "automatic@example.test" }, undefined, "automatic");
    const contact = (await client.query("SELECT email,metadata FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0];
    expect(contact.email).toBe("corrected@example.test");
    expect(contact.metadata).toMatchObject({ emailManuallyManaged: true, previousEmails: ["old@example.test"] });
  });
  it("keeps an explicitly restored current address when a person is later merged", async () => {
    await request(app()).patch(`${base}/friend`).send({ email: "second@example.test" });
    await request(app()).patch(`${base}/friend`).send({ email: "old@example.test" });
    await mergeContacts("a.test", "friend", "missing");
    const contact = (await client.query("SELECT email,metadata FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0];
    expect(contact.email).toBe("old@example.test");
    expect(contact.metadata.previousEmails.sort()).toEqual(["old@example.test", "second@example.test"]);
  });
  it("preserves notes, conflict-safe exclusions and retired-address protections when contacts merge", async () => {
    await request(app()).patch(`${base}/friend`).send({ email: "" });
    await request(app()).post(`${base}/blocked/notes`).send({ body: "Keep this relationship note" });
    await client.query(`INSERT INTO pg_temp.audience_contact_exclusions(tenant_domain,audience_type,audience_id,contact_id)
      VALUES ('a.test','marketing','dynamic','friend'),('a.test','marketing','dynamic','blocked'),
      ('a.test','legacy','legacy','blocked')`);
    await mergeContacts("a.test", "friend", "blocked");
    const kept = (await client.query("SELECT email,metadata FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0];
    expect(kept.email).toBeNull();
    expect(kept.metadata.previousEmails.sort()).toEqual(["blocked@example.test", "old@example.test"]);
    expect((await client.query("SELECT contact_id,body FROM pg_temp.contact_relationship_notes")).rows)
      .toEqual([{ contact_id: "friend", body: "Keep this relationship note" }]);
    expect((await client.query("SELECT contact_id FROM pg_temp.audience_contact_exclusions")).rows)
      .toEqual([{ contact_id: "friend" }, { contact_id: "friend" }]);
    expect((await client.query("SELECT id FROM pg_temp.marketing_contacts WHERE id='blocked'")).rows).toHaveLength(0);
    expect((await client.query("SELECT * FROM pg_temp.marketing_segment_members WHERE contact_id='friend' AND segment_id='dynamic'")).rows).toHaveLength(0);
    expect((await client.query("SELECT * FROM pg_temp.email_suppressions WHERE email='blocked@example.test'")).rows).toHaveLength(1);
  });
  it("cannot fill a deliberately cleared LinkedIn identity or return a deleted one for active outreach", async () => {
    const linkedinUrl = "https://www.linkedin.com/in/fixture-friend";
    await request(app()).patch(`${base}/friend`).send({ email: "", linkedinUrl });
    expect(await ensureContactForPerson("a.test", { name: "Friend", email: "new-unseen@example.test", linkedinUrl }))
      .toEqual({ contactId: "friend", created: false });
    expect((await client.query("SELECT email FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0].email).toBeNull();
    await request(app()).delete(`${base}/friend`).send({ confirmName: "friend" });
    await expect(ensureContactForPerson("a.test", { name: "Friend", email: "another-unseen@example.test", linkedinUrl }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.marketing_contacts")).rows[0].n).toBe(6);
  });
  it("does not recreate a retired email when a HubSpot list imports the old identity", async () => {
    await request(app()).patch(`${base}/friend`).send({ email: "" });
    await client.query("UPDATE pg_temp.marketing_segments SET hubspot_list_id='source-list' WHERE id='mirror'");
    const [segment] = await state.db.select().from(marketingSegments).where(eq(marketingSegments.id, "mirror"));
    expect(await syncHubspotListSegment(segment)).toBe(0);
    expect((await client.query("SELECT email FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0].email).toBeNull();
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.marketing_contacts")).rows[0].n).toBe(6);
  });
  it("supports ordinary note CRUD, author timestamps, and tenant isolation", async () => {
    const note = await request(app()).post(`${base}/friend/notes`).send({ body: "Met at university" });
    expect(note.status).toBe(201);
    const notes = await request(app()).get(`${base}/friend/notes`);
    expect(notes.body[0]).toMatchObject({ body: "Met at university", authorName: "Test author" });
    expect(notes.body[0].createdAt).toBeTruthy();
    expect((await request(app()).patch(`${base}/friend/notes/${note.body.id}`).send({ body: "Old colleague" })).status).toBe(200);
    state.tenant = "b.test";
    expect((await request(app()).delete(`${base}/friend/notes/${note.body.id}`)).status).toBe(404);
    state.tenant = "a.test";
    expect((await request(app()).delete(`${base}/friend/notes/${note.body.id}`)).status).toBe(200);
    expect((await request(app()).get(`${base}/friend/notes`)).body).toEqual([]);
    expect((await client.query("SELECT email_opt_out FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0].email_opt_out).toBe(false);
  });
  it("edits static and recipient-list memberships without changing other audiences", async () => {
    expect((await request(app()).post(`${base}/friend/audiences`).send({ kind: "marketing", audienceId: "static", action: "remove" })).status).toBe(200);
    expect((await request(app()).post(`${base}/friend/audiences`).send({ kind: "marketing", audienceId: "static", action: "add" })).status).toBe(200);
    expect((await request(app()).post(`${base}/friend/audiences`).send({ kind: "list", audienceId: "list", entryId: "entry-old", action: "remove" })).status).toBe(200);
    expect((await request(app()).post(`${base}/friend/audiences`).send({ kind: "list", audienceId: "list", action: "add" })).status).toBe(200);
    expect((await request(app()).post(`${base}/friend/audiences`).send({ kind: "marketing", audienceId: "mirror", action: "remove" })).status).toBe(409);
    expect((await request(app()).post(`${base}/friend/audiences`).send({ kind: "list", audienceId: "other-market", action: "add" })).status).toBe(404);
  });
  it("previews current blocks, not every historical bounce, and removes only reviewed exceptions", async () => {
    const preview = await previewAudience("a.test", "market-a", "marketing", "static");
    expect(preview.total).toBe(5); expect(preview.usable).toBe(2);
    expect(preview.people.find(p => p.id === "soft")?.reasons).toEqual([]);
    await cleanAudience("a.test", "market-a", "marketing", "static", ["missing", "blocked"]);
    expect((await previewAudience("a.test", "market-a", "marketing", "static")).total).toBe(3);
    expect((await previewAudience("a.test", "market-a", "marketing", "dynamic")).total).toBe(5);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.marketing_contacts")).rows[0].n).toBe(6);
    await expect(cleanAudience("a.test", "market-a", "marketing", "static", ["friend"])).rejects.toMatchObject({ status: 409 });
  });
  it("distinguishes selected contacts from usable recipients without creating an audience or send", async () => {
    const result = await request(app()).post(`${base}/selected-email-preview`).send({ contactIds: ["friend", "optout", "missing"] });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ total: 3, usable: 1 });
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.email_sends")).rows[0].n).toBe(0);
    expect((await request(app()).post(`${base}/selected-email-preview`).send({ contactIds: ["foreign"] })).status).toBe(409);
  });
  it("persists dynamic and legacy exclusions through refresh and refuses mirror cleanup", async () => {
    await cleanAudience("a.test", "market-a", "marketing", "dynamic", ["missing", "blocked"]);
    const [segment] = await state.db.select().from(marketingSegments).where(eq(marketingSegments.id, "dynamic"));
    expect(await refreshSegmentMembership(segment)).toBe(3);
    expect((await previewAudience("a.test", "market-a", "marketing", "dynamic")).people.some(p => p.id === "missing")).toBe(false);
    await cleanAudience("a.test", "market-a", "legacy", "legacy", ["missing"]);
    expect((await resolveSegmentContacts("legacy", "a.test")).contacts.some(c => c.id === "missing")).toBe(false);
    await expect(cleanAudience("a.test", "market-a", "marketing", "mirror", ["blocked"])).rejects.toMatchObject({ status: 409 });
  });
  it("requires confirmation, rechecks eligibility, and persists list removals", async () => {
    const path = "/api/audience-cleanup/list/list";
    expect((await request(app()).post(path).send({ ids: ["entry-optout"] })).status).toBe(400);
    expect((await request(app()).post(path).send({ ids: ["entry-optout"], confirmed: true })).status).toBe(200);
    expect((await request(app()).get(path)).body.total).toBe(2);
    await client.query("DELETE FROM pg_temp.email_suppressions WHERE email='blocked@example.test'");
    expect((await request(app()).post(path).send({ ids: ["entry-blocked"], confirmed: true })).status).toBe(409);
  });
  it("deletes deliberately without deleting linked prospects, notes or suppression history; excludes targeting", async () => {
    await request(app()).post(`${base}/blocked/notes`).send({ body: "Keep relationship history" });
    await client.query(`INSERT INTO pg_temp.outreach_campaigns(id,tenant_domain,name,created_by) VALUES ('campaign','a.test','History','operator');
      INSERT INTO pg_temp.prospects(id,contact_id,tenant_domain,campaign_id) VALUES ('membership','blocked','a.test','campaign');
      INSERT INTO pg_temp.email_sends(id,tenant_domain,generated_email_id,status,created_by) VALUES ('past-send','a.test','email','sent','operator');
      INSERT INTO pg_temp.email_send_recipients(id,send_id,tenant_domain,email,unsubscribe_token,status)
        VALUES ('past-recipient','past-send','a.test','blocked@example.test','past-token','bounced');`);
    expect((await request(app()).delete(`${base}/blocked`).send({})).status).toBe(400);
    expect((await request(app()).delete(`${base}/blocked`).send({ confirmName: "blocked" })).status).toBe(200);
    expect((await request(app()).get(`${base}/blocked`)).status).toBe(404);
    expect((await request(app()).get(`${base}?q=blocked`)).body.pagination.total).toBe(0);
    expect((await previewAudience("a.test", "market-a", "marketing", "static")).people.some(p => p.id === "blocked")).toBe(false);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.prospects WHERE contact_id='blocked'")).rows[0].n).toBe(1);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.contact_relationship_notes WHERE contact_id='blocked'")).rows[0].n).toBe(1);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.email_suppressions WHERE email='blocked@example.test'")).rows[0].n).toBe(1);
    expect((await client.query("SELECT status,unsubscribe_token FROM pg_temp.email_send_recipients WHERE id='past-recipient'")).rows[0])
      .toEqual({ status: "bounced", unsubscribe_token: "past-token" });
    expect((await upsertContact({ tenantDomain: "a.test", email: "blocked@example.test", source: "hubspot" })).contact.metadata.deletedAt).toBeTruthy();
  });
  it("rejects unauthenticated, read-only, foreign-workspace and unauthorized membership changes", async () => {
    expect((await request(app(false)).get(`${base}/friend/notes`)).status).toBe(401);
    state.role = "Analyst";
    expect((await request(app()).post(`${base}/friend/notes`).send({ body: "no" })).status).toBe(403);
    state.role = "Standard User";
    expect((await request(app()).post("/api/audience-cleanup/marketing/static").send({ ids: ["blocked"], confirmed: true })).status).toBe(403);
    state.tenant = "b.test";
    expect((await request(app()).get("/api/audience-cleanup/list/list")).status).toBe(404);
    state.allowed = false;
    expect((await request(app()).get(`${base}/foreign/notes`)).status).toBe(403);
  });
});
