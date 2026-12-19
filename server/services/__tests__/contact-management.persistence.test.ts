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
import { registerMarketingDeliveryRoutes } from "../../routes/marketing-delivery";
import { savePerson, validatePerson } from "../contact-management";
import { cleanAudience, previewAudience, addressRestrictions, lifecycleAddressRestrictions } from "../audience-cleanup";
import { upsertContact, enrichContactFromHubSpot, resolveSegmentContacts } from "../marketing-contact-service";
import { refreshSegmentMembership } from "../segment-evaluation-service";
import { syncHubspotListSegment } from "../hubspot-list-segment-service";
import { ensureContactForPerson, mergeContacts, updateContactPersonFields } from "../prospect-contact-service";
import { editCampaignContact } from "../campaign-contact-edit-service";
import { setContactChangeActor } from "../contact-change-history";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
function app(authenticated = true) {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => { (req as any).session = authenticated ? { userId: "operator" } : {}; next(); });
  registerMarketingContactsRoutes(server);
  registerMarketingDeliveryRoutes(server);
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
    await client.query(readFileSync("migrations/0119_contact_change_history.sql", "utf8")
      .replaceAll("CREATE TABLE IF NOT EXISTS", "CREATE TEMP TABLE IF NOT EXISTS")
      .replaceAll("record_contact_change()", "pg_temp.record_contact_change()"));
    await client.query(readFileSync("migrations/0120_contact_list_address_history.sql", "utf8")
      .replaceAll("record_contact_change()", "pg_temp.record_contact_change()")
      .replaceAll("record_recipient_address_change()", "pg_temp.record_recipient_address_change()"));
    await client.query(readFileSync("migrations/0134_marketing_contact_and_engagement_controls.sql", "utf8")
      .replaceAll("record_contact_change()", "pg_temp.record_contact_change()"));
    const tables = await client.query(`SELECT relname FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND relkind='r'`);
    expect(tables.rows.length).toBe(22);
  });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => {
    state.tenant = "a.test"; state.market = "market-a"; state.role = "Domain Admin"; state.allowed = true;
    await client.query(`TRUNCATE pg_temp.marketing_workflow_enrollments,pg_temp.outreach_touches,
      pg_temp.contact_change_history,pg_temp.contact_relationship_notes,pg_temp.audience_contact_exclusions,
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
      TRUNCATE pg_temp.contact_change_history;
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
  it("lists only retained deleted people for admins, with tenant-scoped search and pagination", async () => {
    await request(app()).delete(`${base}/friend`).send({ confirmName: "friend" });
    await client.query(`UPDATE pg_temp.marketing_contacts SET metadata='{"deletedAt":"2026-01-01"}' WHERE id='foreign'`);
    const result = await request(app()).get(`${base}/deleted?q=old`);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ total: 1, page: 1, pageSize: 25, contacts: [{ id: "friend", firstName: "Old friend" }] });
    expect((await request(app()).get(`${base}/deleted?q=Private`)).body.total).toBe(0);
    expect((await request(app()).get(`${base}/deleted?page=2`)).body.contacts).toEqual([]);
    state.role = "Standard User";
    expect((await request(app()).get(`${base}/deleted`)).status).toBe(403);
    expect((await request(app()).post(`${base}/friend/restore`).send({ confirmName: "Old friend" })).status).toBe(403);
    state.role = "Analyst";
    expect((await request(app()).get(`${base}/deleted`)).status).toBe(403);
    expect((await request(app()).post(`${base}/friend/restore`).send({ confirmName: "Old friend" })).status).toBe(403);
    expect((await request(app(false)).get(`${base}/deleted`)).status).toBe(401);
    expect((await request(app(false)).post(`${base}/friend/restore`).send({ confirmName: "Old friend" })).status).toBe(401);
    state.role = "Global Admin";
    expect((await request(app()).get(`${base}/deleted`)).status).toBe(200);
    state.tenant = "b.test";
    expect((await request(app()).post(`${base}/friend/restore`).send({ confirmName: "Old friend" })).status).toBe(404);
    state.allowed = false;
    expect((await request(app()).get(`${base}/deleted`)).status).toBe(403);
  });
  it("records manual field names and trusted actor separately from automatic updates and ordinary notes", async () => {
    expect((await request(app()).patch(`${base}/friend`).send({ firstName: "Corrected", actor: { name: "Spoofed" }, body: "private body" })).status).toBe(200);
    await request(app()).post(`${base}/friend/notes`).send({ body: "Private relationship note" });
    await client.query("UPDATE pg_temp.marketing_contacts SET company='Source company' WHERE id='friend'");
    const result = await request(app()).get(`${base}/friend/history`);
    expect(result.status).toBe(200);
    expect(result.body.entries).toHaveLength(2);
    expect(result.body.entries.find((e: any) => e.origin === "manual")).toMatchObject({
      actorId: "operator", actorName: "Test author", action: "identity_updated", changedFields: ["first_name"],
    });
    expect(result.body.entries.find((e: any) => e.origin === "automatic")).toMatchObject({
      actorId: null, actorName: "Automatic source update", changedFields: ["company"],
    });
    expect(JSON.stringify(result.body)).not.toMatch(/private body|Private relationship note|Spoofed|Source company|Corrected/);
    // No-op saves do not create fictitious corrections.
    await request(app()).patch(`${base}/friend`).send({ firstName: "Corrected" });
    expect((await request(app()).get(`${base}/friend/history`)).body.entries).toHaveLength(2);
  });
  it("audits exact local audience changes, cleanup and no-op retries", async () => {
    const path = `${base}/friend/audiences`;
    const change = { kind: "marketing", audienceId: "static", action: "remove" };
    expect((await request(app()).post(path).send(change)).status).toBe(200);
    await request(app()).post(path).send(change);
    await request(app()).post(path).send({ ...change, action: "add" });
    await request(app()).post(path).send({ kind: "list", audienceId: "list", action: "remove", entryId: "entry-old" });
    await request(app()).post(path).send({ kind: "list", audienceId: "list", action: "add" });
    const entries = (await request(app()).get(`${base}/friend/history`)).body.entries;
    expect(entries).toHaveLength(4);
    expect(entries.every((e: any) => e.origin === "manual" && e.actorId === "operator")).toBe(true);
    expect(entries.filter((e: any) => e.audienceName === "Static friends")).toHaveLength(2);
    expect(entries.filter((e: any) => e.audienceName === "Friends")).toHaveLength(2);
    const cleaned = await request(app()).post("/api/audience-cleanup/list/list").send({ ids: ["entry-blocked"], confirmed: true });
    expect(cleaned.status).toBe(200);
    expect((await request(app()).get(`${base}/blocked/history`)).body.entries[0]).toMatchObject({
      action: "audience_removed", audienceName: "Friends", actorId: "operator", origin: "manual",
    });
    await request(app()).post("/api/audience-cleanup/legacy/legacy").send({ ids: ["missing"], confirmed: true });
    expect((await request(app()).get(`${base}/missing/history`)).body.entries[0]).toMatchObject({
      action: "audience_removed", audienceKind: "legacy", actorId: "operator",
    });
  });
  it("restores the original person and notes, not audiences, queued outreach, consent, or delivery", async () => {
    await request(app()).post(`${base}/friend/notes`).send({ body: "Met before deletion" });
    await client.query(`UPDATE pg_temp.marketing_contacts SET email='old@example.test',hubspot_contact_id='crm-friend' WHERE id='foreign';
      INSERT INTO pg_temp.email_sends(id,tenant_domain,generated_email_id,status,created_by) VALUES ('past-send','a.test','email','sent','operator');
      INSERT INTO pg_temp.email_send_recipients(id,send_id,tenant_domain,email,unsubscribe_token,status)
        VALUES ('past-recipient','past-send','a.test','old@example.test','past-token','sent');
      INSERT INTO pg_temp.outreach_campaigns(id,tenant_domain,name,created_by) VALUES ('campaign','a.test','History','operator');
      INSERT INTO pg_temp.prospects(id,contact_id,tenant_domain,campaign_id,next_action_at) VALUES ('membership','friend','a.test','campaign',now());
      INSERT INTO pg_temp.outreach_touches(id,prospect_id,campaign_id,tenant_domain,step_number,subject,body,status)
        VALUES ('unsent','membership','campaign','a.test',1,'Old draft','Do not send','draft_pending_approval');`);
    await request(app()).delete(`${base}/friend`).send({ confirmName: "friend" });
    const before = (await client.query("SELECT * FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0];
    const outreachBefore = (await client.query("SELECT * FROM pg_temp.outreach_touches WHERE id='unsent'")).rows[0];
    const membershipBefore = (await client.query("SELECT * FROM pg_temp.prospects WHERE id='membership'")).rows[0];
    const sendHistory = (await client.query("SELECT * FROM pg_temp.email_send_recipients WHERE id='past-recipient'")).rows[0];
    const response = await request(app()).post(`${base}/friend/restore`).send({ confirmName: "Old friend" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ restored: true, contactId: "friend" });
    const after = (await client.query("SELECT * FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0];
    expect(after).toMatchObject({ id: before.id, email: before.email, hubspot_contact_id: before.hubspot_contact_id,
      outreach_hold: true, email_opt_out: before.email_opt_out, email_opt_out_at: before.email_opt_out_at,
      email_opt_out_source: before.email_opt_out_source });
    expect(after.metadata.deletedAt).toBeUndefined();
    expect(after.metadata).toMatchObject({ restorationHold: true, previousEmails: ["old@example.test"], lastDeletedAt: before.metadata.deletedAt });
    expect((await request(app()).get(`${base}/friend`)).status).toBe(200);
    expect((await request(app()).get(`${base}/friend/notes`)).body[0].body).toBe("Met before deletion");
    expect((await request(app()).get(`${base}/deleted`)).body.total).toBe(0);
    expect((await client.query("SELECT * FROM pg_temp.outreach_touches WHERE id='unsent'")).rows[0]).toEqual(outreachBefore);
    expect((await client.query("SELECT * FROM pg_temp.prospects WHERE id='membership'")).rows[0]).toEqual(membershipBefore);
    expect((await client.query("SELECT * FROM pg_temp.email_send_recipients WHERE id='past-recipient'")).rows[0]).toEqual(sendHistory);
    expect((await client.query("SELECT status FROM pg_temp.email_recipients WHERE id='entry-old'")).rows[0].status).toBe("manual_remove");
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.marketing_segment_members WHERE contact_id='friend'")).rows[0].n).toBe(0);
    expect((await lifecycleAddressRestrictions("a.test", ["old@example.test"])).get("old@example.test")).toContain("Restored contact held for review");
    expect((await request(app()).post(`${base}/selected-email-preview`).send({ contactIds: ["friend"] })).body.usable).toBe(0);
    const [dynamic] = await state.db.select().from(marketingSegments).where(eq(marketingSegments.id, "dynamic"));
    await refreshSegmentMembership(dynamic);
    await client.query("UPDATE pg_temp.marketing_segments SET hubspot_list_id='123' WHERE id='mirror'");
    const [mirror] = await state.db.select().from(marketingSegments).where(eq(marketingSegments.id, "mirror"));
    await syncHubspotListSegment(mirror);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.marketing_segment_members WHERE contact_id='friend'")).rows[0].n).toBe(0);
    expect((await resolveSegmentContacts("legacy", "a.test")).contacts.some(c => c.id === "friend")).toBe(false);
    expect((await request(app()).get(`${base}/friend/audiences`)).body.some((a: any) => a.member)).toBe(false);
    await upsertContact({ tenantDomain: "a.test", email: "old@example.test", metadata: { restorationHold: null }, source: "hubspot" });
    expect((await lifecycleAddressRestrictions("a.test", ["old@example.test"])).get("old@example.test")).toContain("Restored contact held for review");
  });
  it("keeps retired-address, unsubscribe, category permission, and bounce restrictions after restoration", async () => {
    await client.query(`INSERT INTO pg_temp.email_subscription_types(id,tenant_domain,name) VALUES ('news','a.test','News');
      INSERT INTO pg_temp.email_subscription_preferences(tenant_domain,email,subscription_type_id,opted_out_at)
        VALUES ('a.test','new@example.test','news',now())`);
    await request(app()).patch(`${base}/optout`).send({ email: "new@example.test" });
    await request(app()).delete(`${base}/optout`).send({ confirmName: "optout" });
    const suppressions = (await client.query("SELECT * FROM pg_temp.email_suppressions ORDER BY id")).rows;
    const preferences = (await client.query("SELECT * FROM pg_temp.email_subscription_preferences")).rows;
    await request(app()).post(`${base}/optout/restore`).send({ confirmName: "Unsubscribed person" }).expect(200);
    expect((await client.query("SELECT * FROM pg_temp.email_suppressions ORDER BY id")).rows).toEqual(suppressions);
    expect((await client.query("SELECT * FROM pg_temp.email_subscription_preferences")).rows).toEqual(preferences);
    const blocks = await addressRestrictions("a.test", ["new@example.test", "optout@example.test"], ["news"]);
    expect(blocks.get("new@example.test")).toContain("Unsubscribed");
    expect(blocks.get("new@example.test")).toContain("Unsubscribed from selected category");
    expect(blocks.get("optout@example.test")).toContain("Address removed or replaced on contact");
    expect(blocks.get("optout@example.test")).toContain("Unsubscribed");
    await request(app()).delete(`${base}/blocked`).send({ confirmName: "blocked" });
    await request(app()).post(`${base}/blocked/restore`).send({ confirmName: "Suppressed person" }).expect(200);
    expect((await addressRestrictions("a.test", ["blocked@example.test"])).get("blocked@example.test")).toContain("Bounce suppression");
  });
  it("requires exact current named confirmation and rejects stale or repeated restores", async () => {
    await request(app()).delete(`${base}/missing`).send({ confirmName: "missing" });
    expect((await request(app()).post(`${base}/missing/restore`).send({})).status).toBe(400);
    expect((await request(app()).post(`${base}/missing/restore`).send({ confirmName: "missing" })).status).toBe(400);
    expect((await request(app()).post(`${base}/missing/restore`).send({ confirmName: "Phone friend" })).status).toBe(200);
    expect((await request(app()).post(`${base}/missing/restore`).send({ confirmName: "Phone friend" })).status).toBe(409);
    expect((await request(app()).post(`${base}/unknown/restore`).send({ confirmName: "Unknown" })).status).toBe(404);
  });
  it("retains deletion and restoration history without restoring memberships, permission or sends", async () => {
    await request(app()).delete(`${base}/optout`).send({ confirmName: "optout" });
    const deleted = await request(app()).get(`${base}/optout/history`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.entries.some((e: any) => e.action === "contact_deleted")).toBe(true);
    expect(deleted.body.entries.filter((e: any) => e.action === "audience_removed")).toHaveLength(4);
    expect((await request(app()).post(`${base}/optout/restore`).send({ confirmName: "Unsubscribed person" })).status).toBe(200);
    const contact = (await client.query("SELECT metadata,email_opt_out,outreach_hold FROM pg_temp.marketing_contacts WHERE id='optout'")).rows[0];
    expect(contact.metadata.deletedAt).toBeUndefined();
    expect(contact.email_opt_out).toBe(true); expect(contact.outreach_hold).toBe(true);
    expect((await client.query("SELECT * FROM pg_temp.marketing_segment_members WHERE contact_id='optout'")).rows).toHaveLength(0);
    expect((await client.query("SELECT status FROM pg_temp.email_recipients WHERE id='entry-optout'")).rows[0].status).toBe("manual_remove");
    expect((await request(app()).get(`${base}/optout/history`)).body.entries[0]).toMatchObject({
      action: "contact_restored", actorId: "operator", origin: "manual",
    });
  });
  it("rolls back changes and audit entries together and clears actor context after rollback", async () => {
    await expect(state.db.transaction(async (tx: any) => {
      await setContactChangeActor(tx, { id: "operator", name: "Test author" });
      await savePerson("a.test", "friend", { ...person, email: "old@example.test", firstName: "Rolled back" }, false, tx);
      throw new Error("Simulated failure");
    })).rejects.toThrow("Simulated failure");
    expect((await client.query("SELECT first_name FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0].first_name).toBe("Old friend");
    expect((await client.query("SELECT * FROM pg_temp.contact_change_history")).rows).toHaveLength(0);
    await client.query("UPDATE pg_temp.marketing_contacts SET company='Automatic' WHERE id='friend'");
    expect((await request(app()).get(`${base}/friend/history`)).body.entries[0].origin).toBe("automatic");
    await client.query("ALTER TABLE pg_temp.contact_change_history ADD CONSTRAINT reject_audit CHECK (action <> 'contact_deleted')");
    try {
      expect((await request(app()).delete(`${base}/friend`).send({ confirmName: "friend" })).status).toBe(500);
      expect((await request(app()).get(`${base}/friend`)).status).toBe(200);
      expect((await client.query("SELECT * FROM pg_temp.marketing_segment_members WHERE contact_id='friend'")).rows).toHaveLength(3);
    } finally { await client.query("ALTER TABLE pg_temp.contact_change_history DROP CONSTRAINT reject_audit"); }
  });
  it("authorizes history reads, rejects foreign contact IDs and has no history write API", async () => {
    expect((await request(app(false)).get(`${base}/friend/history`)).status).toBe(401);
    expect((await request(app()).get(`${base}/foreign/history`)).status).toBe(404);
    state.role = "Analyst";
    expect((await request(app()).get(`${base}/friend/history`)).status).toBe(200);
    expect((await request(app()).post(`${base}/friend/restore`).send({ confirmName: "friend" })).status).toBe(403);
    expect((await request(app()).post(`${base}/friend/history`).send({ action: "fake" })).status).toBe(404);
    expect((await request(app()).get(`${base}/friend/history?offset=-1`)).status).toBe(400);
    state.allowed = false;
    expect((await request(app()).get(`${base}/friend/history`)).status).toBe(403);
  });
  it("rolls back list cleanup and membership changes if history cannot be recorded", async () => {
    await client.query("ALTER TABLE pg_temp.contact_change_history ADD CONSTRAINT reject_audience_audit CHECK (action <> 'audience_removed')");
    try {
      expect((await request(app()).post("/api/audience-cleanup/list/list").send({ ids: ["entry-optout"], confirmed: true })).status).toBe(500);
      expect((await request(app()).post(`${base}/friend/audiences`).send({
        kind: "list", audienceId: "list", action: "remove", entryId: "entry-old",
      })).status).toBe(500);
      expect((await client.query("SELECT id,status FROM pg_temp.email_recipients WHERE id IN ('entry-optout','entry-old') ORDER BY id")).rows)
        .toEqual([{ id: "entry-old", status: "active" }, { id: "entry-optout", status: "unsubscribed" }]);
      expect((await client.query("SELECT * FROM pg_temp.email_suppressions WHERE email='optout@example.test'")).rows).toHaveLength(0);
      expect((await client.query("SELECT * FROM pg_temp.contact_change_history")).rows).toHaveLength(0);
      expect((await request(app()).post("/api/audience-cleanup/marketing/static").send({ ids: ["missing"], confirmed: true })).status).toBe(500);
      expect((await client.query("SELECT * FROM pg_temp.marketing_segment_members WHERE contact_id='missing' AND segment_id='static'")).rows).toHaveLength(1);
    } finally { await client.query("ALTER TABLE pg_temp.contact_change_history DROP CONSTRAINT reject_audience_audit"); }
  });
  it("paginates tenant-scoped history without leaking other contacts", async () => {
    await client.query(`INSERT INTO pg_temp.contact_change_history(tenant_domain,contact_id,actor_name,origin,action)
      SELECT 'a.test','friend','Automatic source update','automatic','identity_updated' FROM generate_series(1,55);
      INSERT INTO pg_temp.contact_change_history(tenant_domain,contact_id,actor_name,origin,action)
      VALUES ('b.test','friend','Private actor','manual','identity_updated'),('a.test','foreign','Private actor','manual','identity_updated')`);
    const first = (await request(app()).get(`${base}/friend/history`)).body;
    const second = (await request(app()).get(`${base}/friend/history?offset=${first.nextOffset}`)).body;
    expect(first.entries).toHaveLength(50); expect(second.entries).toHaveLength(5);
    expect(second.nextOffset).toBeNull();
    expect(new Set([...first.entries, ...second.entries].map((e: any) => e.id)).size).toBe(55);
    expect(JSON.stringify([first, second])).not.toContain("Private actor");
  });
  it("records no phantom membership events on repeated rule and HubSpot refreshes", async () => {
    const [dynamic] = await state.db.select().from(marketingSegments).where(eq(marketingSegments.id, "dynamic"));
    await refreshSegmentMembership(dynamic);
    await client.query("TRUNCATE pg_temp.contact_change_history");
    const before = (await client.query("SELECT contact_id,added_at FROM pg_temp.marketing_segment_members WHERE segment_id='dynamic' ORDER BY contact_id")).rows;
    await refreshSegmentMembership(dynamic);
    expect((await client.query("SELECT * FROM pg_temp.contact_change_history WHERE audience_id='dynamic'")).rows).toHaveLength(0);
    expect((await client.query("SELECT contact_id,added_at FROM pg_temp.marketing_segment_members WHERE segment_id='dynamic' ORDER BY contact_id")).rows).toEqual(before);
    await client.query("UPDATE pg_temp.marketing_segments SET hubspot_list_id='crm-list' WHERE id='mirror'");
    const [mirror] = await state.db.select().from(marketingSegments).where(eq(marketingSegments.id, "mirror"));
    await syncHubspotListSegment(mirror);
    await client.query("TRUNCATE pg_temp.contact_change_history");
    const mirrored = (await client.query("SELECT contact_id,added_at FROM pg_temp.marketing_segment_members WHERE segment_id='mirror'")).rows;
    await syncHubspotListSegment(mirror);
    expect((await client.query("SELECT * FROM pg_temp.contact_change_history WHERE audience_id='mirror'")).rows).toHaveLength(0);
    expect((await client.query("SELECT contact_id,added_at FROM pg_temp.marketing_segment_members WHERE segment_id='mirror'")).rows).toEqual(mirrored);
  });
  it("attributes legacy recipient-list additions, edits and deletions to the authenticated actor", async () => {
    const path = "/api/email-recipient-lists/list/recipients";
    const added = await request(app()).post(path).send({ email: "blocked@example.test", actor: { name: "Spoofed" } });
    expect(added.status).toBe(201); expect(added.body.inserted).toBe(0); // existing entry: no phantom add
    expect((await request(app()).post(path).send({ email: "soft@example.test" })).status).toBe(201);
    const row = (await client.query("SELECT id FROM pg_temp.email_recipients WHERE email='soft@example.test'")).rows[0];
    expect((await request(app()).patch(`${path}/${row.id}`).send({ status: "manual_remove" })).status).toBe(200);
    expect((await request(app()).patch(`${path}/${row.id}`).send({ status: "active" })).status).toBe(200);
    expect((await request(app()).delete(`${path}/${row.id}`)).status).toBe(200);
    const events = (await request(app()).get(`${base}/soft/history`)).body.entries;
    expect(events).toHaveLength(4);
    expect(events.every((e: any) => e.origin === "manual" && e.actorId === "operator" && e.actorName === "Test author" && e.audienceName === "Friends")).toBe(true);
  });
  it("records a list address replacement against the old and new people without changing shared identities", async () => {
    const result = await request(app()).patch("/api/email-recipient-lists/list/recipients/entry-old").send({ email: "soft@example.test" });
    expect(result.status).toBe(200);
    expect((await request(app()).get(`${base}/friend/history`)).body.entries).toMatchObject([
      { action: "audience_removed", actorId: "operator", origin: "manual" },
    ]);
    expect((await request(app()).get(`${base}/soft/history`)).body.entries).toMatchObject([
      { action: "audience_added", actorId: "operator", origin: "manual" },
    ]);
    expect((await client.query("SELECT email FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0].email).toBe("old@example.test");
  });
  it("fails legacy list edits atomically when an audit write fails", async () => {
    await client.query("ALTER TABLE pg_temp.contact_change_history ADD CONSTRAINT reject_legacy_audit CHECK (origin <> 'manual')");
    try {
      const path = "/api/email-recipient-lists/list/recipients";
      expect((await request(app()).post(path).send({ email: "soft@example.test" })).status).toBe(500);
      expect((await request(app()).patch(`${path}/entry-old`).send({ status: "manual_remove" })).status).toBe(500);
      expect((await request(app()).delete(`${path}/entry-old`)).status).toBe(500);
      expect((await client.query("SELECT status FROM pg_temp.email_recipients WHERE id='entry-old'")).rows[0].status).toBe("active");
      expect((await client.query("SELECT * FROM pg_temp.email_recipients WHERE email='soft@example.test'")).rows).toHaveLength(0);
      expect((await client.query("SELECT * FROM pg_temp.contact_change_history")).rows).toHaveLength(0);
    } finally { await client.query("ALTER TABLE pg_temp.contact_change_history DROP CONSTRAINT reject_legacy_audit"); }
  });
  it.each(["email", "alias", "crm", "linkedin"])("rejects a retained %s identity conflict without merging or partial restoration", async kind => {
    await client.query(`UPDATE pg_temp.marketing_contacts SET linkedin_url='https://linkedin.com/in/friend' WHERE id='friend'`);
    await request(app()).delete(`${base}/friend`).send({ confirmName: "friend" });
    if (kind === "email") await client.query(`UPDATE pg_temp.marketing_contacts SET email='OLD@example.test' WHERE id='missing'`);
    if (kind === "alias") await client.query(`UPDATE pg_temp.marketing_contacts SET metadata='{"previousEmails":["old@example.test"]}' WHERE id='missing'`);
    if (kind === "crm") await client.query(`UPDATE pg_temp.marketing_contacts SET hubspot_contact_id='crm-friend' WHERE id='missing'`);
    if (kind === "linkedin") await client.query(`UPDATE pg_temp.marketing_contacts SET linkedin_url='https://linkedin.com/in/friend/' WHERE id='missing'`);
    const before = (await client.query("SELECT * FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0];
    expect((await request(app()).post(`${base}/friend/restore`).send({ confirmName: "Old friend" })).status).toBe(409);
    expect((await client.query("SELECT * FROM pg_temp.marketing_contacts WHERE id='friend'")).rows[0]).toEqual(before);
  });
  it("reports skipped unengaged and non-marketing counts in pre-send audience previews without double-counting", async () => {
    // Seed engagement & marketing-contact states on the two otherwise-usable static members:
    // - 'friend' is non-marketing AND flagged unengaged in HubSpot metadata
    // - 'soft' is marketing AND flagged unengaged in HubSpot metadata
    // - 'optout' is already hard-blocked (opted out) and also non-marketing; must NOT be counted as filter-skipped
    await client.query(`
      UPDATE pg_temp.marketing_contacts
        SET is_marketing_contact = false,
            metadata = '{"hubspotSourceSnapshot":{"unengaged":true}}'::jsonb
        WHERE id = 'friend';
      UPDATE pg_temp.marketing_contacts
        SET is_marketing_contact = true,
            metadata = '{"hubspotSourceSnapshot":{"unengaged":true}}'::jsonb
        WHERE id = 'soft';
      UPDATE pg_temp.marketing_contacts
        SET is_marketing_contact = false
        WHERE id = 'optout';
    `);

    const baseline = await request(app()).get("/api/audience-cleanup/marketing/static?forSend=1");
    expect(baseline.status).toBe(200);
    expect(baseline.body).toMatchObject({ total: 5, usable: 2, skippedNonMarketing: 0, skippedUnengaged: 0 });

    const onlyMarketing = await request(app()).get("/api/audience-cleanup/marketing/static?forSend=1&marketingContactsOnly=1");
    expect(onlyMarketing.status).toBe(200);
    expect(onlyMarketing.body).toMatchObject({ total: 5, usable: 1, skippedNonMarketing: 1, skippedUnengaged: 0 });

    const onlyEngaged = await request(app()).get("/api/audience-cleanup/marketing/static?forSend=1&excludeUnengaged=true");
    expect(onlyEngaged.status).toBe(200);
    expect(onlyEngaged.body).toMatchObject({ total: 5, usable: 0, skippedNonMarketing: 0, skippedUnengaged: 2 });

    // Both toggles active: 'friend' counted under non-marketing (send-time precedence), 'soft' under unengaged.
    const both = await request(app()).get("/api/audience-cleanup/marketing/static?forSend=1&marketingContactsOnly=1&excludeUnengaged=1");
    expect(both.status).toBe(200);
    expect(both.body).toMatchObject({ total: 5, usable: 0, skippedNonMarketing: 1, skippedUnengaged: 1 });

    // Selected-contacts pre-send preview endpoint accepts query parameters too.
    const selectedBoth = await request(app())
      .post(`${base}/selected-email-preview?marketingContactsOnly=1&excludeUnengaged=1`)
      .send({ contactIds: ["friend", "soft", "optout"] });
    expect(selectedBoth.status).toBe(200);
    expect(selectedBoth.body).toMatchObject({ total: 3, usable: 0, skippedNonMarketing: 1, skippedUnengaged: 1 });

    // Recipient list preview also honors marketingContactsOnly.
    const listPreview = await request(app()).get("/api/audience-cleanup/list/list?forSend=1&marketingContactsOnly=1");
    expect(listPreview.status).toBe(200);
    expect(listPreview.body).toMatchObject({ total: 3, usable: 0, skippedNonMarketing: 1, skippedUnengaged: 0 });

    // Audience cleanup itself never treats reversible send filters as removable unusable members.
    await expect(cleanAudience("a.test", "market-a", "marketing", "static", ["friend"])).rejects.toMatchObject({ status: 409 });
  });
});
