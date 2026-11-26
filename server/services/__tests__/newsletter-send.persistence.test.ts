import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { emailSends, generatedEmails } from "@shared/schema";
import { eq } from "drizzle-orm";

const state = vi.hoisted(() => ({ db: null as any }));
vi.mock("../../db", () => ({ get db() { return state.db; } }));
vi.mock("@sendgrid/mail", () => ({ default: { setApiKey: vi.fn(), send: vi.fn() } }));
// Cohorts are persisted against PostgreSQL; no HubSpot/provider requests.
vi.mock("../hubspot-list-segment-service", () => ({ resolveMarketingSegmentContacts: vi.fn().mockResolvedValue([]) }));
import { dispatchEmailSend } from "../email-campaign-sender";
import { resolveSendAudienceReference } from "../email-send-audience";
import { resolveEmailSenderIdentity } from "../email-sender-identity";
import sgMail from "@sendgrid/mail";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
describe.skipIf(!process.env.DATABASE_URL)("newsletter send references against the real PostgreSQL schema", () => {
  const user = randomUUID(), emailId = randomUUID();
  const tenant = `newsletter-${randomUUID()}.example.test`;
  const staticId = randomUUID(), dynamicId = randomUUID(), legacyId = randomUUID(), foreignId = randomUUID();
  beforeAll(async () => {
    await client.connect();
    state.db = drizzle(client);
  });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => {
    // Real public-table constraints, not LIKE fixtures (LIKE omits FKs). All
    // writes remain uncommitted and invisible to the running delivery worker.
    await client.query("BEGIN");
    await client.query("INSERT INTO users(id,email,password,name,company,avatar) VALUES($1,$2,'not-a-login','Fixture','Fixture','')",
      [user, `${user}@example.test`]);
    await client.query("INSERT INTO tenants(domain,name,mailing_address) VALUES($1,'Newsletter fixture','1 Fixture Road')", [tenant]);
    await client.query("INSERT INTO generated_emails(id,tenant_domain,subject,html_body,status,created_by) VALUES($1,$2,'Fixture','<p>Fixture</p>','approved',$3)",
      [emailId, tenant, user]);
    await client.query(`INSERT INTO marketing_segments(id,tenant_domain,name,source,created_by) VALUES
      ($1,$4,'Static','static',$5),($2,$4,'Dynamic','rules',$5),($3,'foreign.example.test','Foreign','static',$5)`,
    [staticId, dynamicId, foreignId, tenant, user]);
    await client.query("INSERT INTO marketing_contact_segments(id,tenant_domain,name,created_by) VALUES($1,$2,'Legacy',$3)", [legacyId, tenant, user]);
    vi.mocked(sgMail.send).mockClear();
  });
  afterEach(async () => {
    await client.query("ROLLBACK");
    expect(sgMail.send).not.toHaveBeenCalled();
  });
  async function queue(segmentId: string) {
    const [email] = await state.db.select().from(generatedEmails).where(eq(generatedEmails.id, emailId));
    return dispatchEmailSend({
      tenantDomain: tenant, marketId: null, email, segmentId,
      createdBy: user, baseUrl: "https://example.test",
      scheduledAt: new Date(Date.now() + 3600000),
    });
  }
  it.each(["static", "dynamic"])("persists a %s modern audience without the legacy FK violation", async source => {
    const id = source === "static" ? staticId : dynamicId;
    const result = await queue(id);
    expect(result.queued).toBe(true);
    expect(result.send.marketingSegmentId).toBe(id);
    expect(result.send.segmentId).toBeNull();
    const [saved] = await state.db.select().from(emailSends).where(eq(emailSends.id, result.send.id));
    expect(saved.marketingSegmentId).toBe(id);
  });
  it("preserves legacy targets and their original ID and relation", async () => {
    const result = await queue(legacyId);
    expect(result.send.segmentId).toBe(legacyId);
    expect(result.send.marketingSegmentId).toBeNull();
  });
  it("persists the workspace default and retains its identity after a default change", async () => {
    const initial = randomUUID(), replacement = randomUUID();
    await client.query(`INSERT INTO email_sender_identities(id,tenant_domain,name,email,is_default) VALUES
      ($1,$3,'Initial','initial@example.test',true),($2,$3,'Replacement','replacement@example.test',false)`,
    [initial, replacement, tenant]);
    const result = await queue(staticId);
    expect(result.send.senderIdentityId).toBe(initial);
    await client.query("UPDATE email_sender_identities SET is_default=(id=$1) WHERE tenant_domain=$2", [replacement, tenant]);
    const [persisted] = await state.db.select().from(emailSends).where(eq(emailSends.id, result.send.id));
    expect((await resolveEmailSenderIdentity(tenant, persisted.senderIdentityId))?.email).toBe("initial@example.test");
    expect((await resolveEmailSenderIdentity(tenant))?.id).toBe(replacement);
  });
  it("does not resolve a default or explicit identity from another workspace", async () => {
    const foreignSender = randomUUID();
    await client.query("INSERT INTO email_sender_identities(id,tenant_domain,name,email,is_default) VALUES($1,'foreign.example.test','Foreign','foreign@example.test',true)",
      [foreignSender]);
    expect(await resolveEmailSenderIdentity(tenant)).toBeUndefined();
    await expect(resolveEmailSenderIdentity(tenant, foreignSender)).rejects.toMatchObject({ status: 422 });
  });
  it("rejects a foreign-tenant segment before persisting a send", async () => {
    await expect(queue(foreignId)).rejects.toMatchObject({ status: 404 });
    const count = await client.query("SELECT count(*)::int AS n FROM email_sends WHERE generated_email_id=$1", [emailId]);
    expect(count.rows[0].n).toBe(0);
  });
  it("enforces both actual FKs, rather than accepting dangling IDs", async () => {
    const constraints = await client.query(`SELECT a.attname AS column, c.confrelid::regclass::text AS target
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
      WHERE c.conrelid='email_sends'::regclass AND c.contype='f' AND a.attname IN ('segment_id','marketing_segment_id')`);
    expect(constraints.rows).toEqual(expect.arrayContaining([
      { column: "segment_id", target: "marketing_contact_segments" },
      { column: "marketing_segment_id", target: "marketing_segments" },
    ]));
    await client.query("SAVEPOINT invalid_reference");
    await expect(client.query(`INSERT INTO email_sends(tenant_domain,generated_email_id,created_by,marketing_segment_id)
      VALUES($1,$2,$3,$4)`, [tenant, emailId, user, randomUUID()])).rejects.toMatchObject({ code: "23503" });
    await client.query("ROLLBACK TO SAVEPOINT invalid_reference");
  });
  it("keeps send history when a modern or legacy audience is deleted", async () => {
    const modern = (await queue(staticId)).send;
    const legacy = (await queue(legacyId)).send;
    await client.query("DELETE FROM marketing_segments WHERE id=$1", [staticId]);
    await client.query("DELETE FROM marketing_contact_segments WHERE id=$1", [legacyId]);
    const history = await client.query("SELECT id,segment_id,marketing_segment_id FROM email_sends WHERE generated_email_id=$1", [emailId]);
    expect(history.rows).toHaveLength(2);
    expect(history.rows).toEqual(expect.arrayContaining([
      { id: modern.id, segment_id: null, marketing_segment_id: null },
      { id: legacy.id, segment_id: null, marketing_segment_id: null },
    ]));
  });
  it("persists all A/B and holdback rows in the modern audience namespace", async () => {
    await client.query("UPDATE generated_emails SET ab_test_enabled=true WHERE id=$1", [emailId]);
    await client.query("INSERT INTO email_campaign_variants(generated_email_id,tenant_domain,variant_label,subject) VALUES($1,$2,'B','Alternate')", [emailId, tenant]);
    await queue(staticId);
    const result = await client.query("SELECT segment_id,marketing_segment_id FROM email_sends WHERE generated_email_id=$1", [emailId]);
    expect(result.rows).toHaveLength(3);
    expect(result.rows.every(row => row.marketing_segment_id === staticId && row.segment_id === null)).toBe(true);
  });
  it("does not reinterpret a persisted legacy ID when a modern ID collides", async () => {
    await client.query("INSERT INTO marketing_segments(id,tenant_domain,name,source,created_by) VALUES($1,$2,'Collision','static',$3)", [legacyId, tenant, user]);
    expect(await resolveSendAudienceReference(legacyId, tenant, "legacy")).toEqual({ segmentId: legacyId, marketingSegmentId: null });
    expect(await resolveSendAudienceReference(legacyId, tenant, "marketing")).toEqual({ segmentId: null, marketingSegmentId: legacyId });
  });
});
