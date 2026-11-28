import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { initialContactImportMapping } from "@shared/contact-import";
const m=vi.hoisted(()=>({db:null as any}));
vi.mock("../../db",()=>({db:{
  execute:(q:any)=>m.db.execute(q),
  transaction:(fn:any)=>m.db.transaction(fn),
}}));
import { persistContactImport, importedDeliveryBlocks, importedDeliveryReasons, previewContactImport, signImportPreview, verifyImportPreview, reviewImportedHold, contactImportEvidence } from "../contact-import-protection-service";
import { previewKnownMailboxes, confirmKnownMailboxes } from "../bulk-known-mailboxes";
const client=new pg.Client({connectionString:process.env.DATABASE_URL});
const source=(extra:Record<string,string>={})=>({"Email 1":"p@example.test","First Name":"Person",
  "Email subscriber status":"Subscribed",ZB_Status:"valid",ZB_SubStatus:"",ZB_Validation_Timestamp:"2025-09-27",...extra});
const input=(rows:Record<string,string>[])=>({rows,mapping:initialContactImportMapping(Object.keys(rows[0]))});
// Temporary tables shadow public tables on one isolated connection. Original
// contact data is never imported or written by this suite.
describe.skipIf(!process.env.DATABASE_URL)("protected import real PostgreSQL persistence",()=>{
  beforeAll(async()=>{
    await client.connect();m.db=drizzle(client);
    await client.query(`CREATE TEMP TABLE marketing_contacts (
      id varchar PRIMARY KEY,tenant_domain text NOT NULL,email text,first_name text,last_name text,company text,
      job_title text,linkedin_url text,lifecycle_stage text DEFAULT 'subscriber',source text,
      metadata jsonb,email_opt_out boolean DEFAULT false,email_opt_out_at timestamp,email_opt_out_source text,updated_at timestamp);
      CREATE UNIQUE INDEX ON marketing_contacts(tenant_domain,email);
      CREATE TEMP TABLE email_suppressions(id serial,tenant_domain text,email text,reason text,source text);
      CREATE TEMP TABLE email_recipients(tenant_domain text,email text,status text);
      CREATE TEMP TABLE email_subscription_preferences(tenant_domain text,email text,opted_out_at timestamp);
    `);
    // Execute the shipped migration against TEMP tables only, not public schema.
    const migration=readFileSync("migrations/0111_contact_import_protections.sql","utf8")
      .replace("CREATE TABLE IF NOT EXISTS","CREATE TEMP TABLE IF NOT EXISTS");
    await client.query(migration);
    const reviewsMigration = readFileSync("migrations/0112_contact_import_hold_reviews.sql", "utf8")
      .replace("CREATE TABLE IF NOT EXISTS", "CREATE TEMP TABLE IF NOT EXISTS")
      .replaceAll("reject_contact_import_review_mutation()", "pg_temp.reject_contact_import_review_mutation()");
    await client.query(reviewsMigration);
  });
  afterAll(async()=>{await client.end();});
  beforeEach(async()=>{
    await client.query(`ALTER TABLE pg_temp.contact_import_hold_reviews DISABLE TRIGGER contact_import_reviews_immutable;
      TRUNCATE pg_temp.contact_import_hold_reviews;
      ALTER TABLE pg_temp.contact_import_hold_reviews ENABLE TRIGGER contact_import_reviews_immutable;`);
    await client.query("TRUNCATE pg_temp.marketing_contacts,pg_temp.contact_import_protections,pg_temp.email_suppressions,pg_temp.email_recipients,pg_temp.email_subscription_preferences");
  });
  const reviewer = { id: "admin", role: "Domain Admin" };
  async function held(extra: Record<string,string> = {}) {
    await persistContactImport(input([source({"Email subscriber status":"Never subscribed",ZB_Status:"catch-all",...extra})]),"a.test");
    // Model evidence collected after an earlier import without changing the wall clock.
    await client.query("UPDATE pg_temp.contact_import_protections SET created_at=now()-interval '2 days'");
    return (await client.query("SELECT id,contact_id FROM pg_temp.contact_import_protections")).rows[0];
  }
  const review = (hold = "no_affirmative_permission", extra: Record<string,unknown> = {}) => ({
    hold, decision: "release", reason: "Reviewed new supporting evidence",
    evidenceType: hold === "no_affirmative_permission" ? "affirmative_permission" : "delivery_risk_resolution",
    evidenceReference: "Evidence record 12345", evidenceSummary: "New evidence specifically resolves the selected imported restriction.",
    evidenceObservedAt: new Date(Date.now()-3600000).toISOString(), expectedEmail: "p@example.test", ...extra,
  });
  const correction = (extra: Record<string,unknown> = {}) => review("no_affirmative_permission", {
    permissionBasis: "wix_entry_correction", existingPermissionConfirmed: true,
    evidenceObservedAt: "2025-09-01T12:00:00.000Z",
    reason: "Wix manual entry incorrectly marked an existing subscriber",
    evidenceReference: "Signup consent record 12345",
    evidenceSummary: "The original signup documents marketing permission for p@example.test before the Wix manual entry.",
    ...extra,
  });
  const confirmation = (extra: Record<string, unknown> = {}) => ({
    mode: "confirm_existing_permission", expectedEmail: "p@example.test", confirmed: true, ...extra,
  });
  const mailboxConfirmation = (extra: Record<string, unknown> = {}) => ({
    mode: "confirm_known_mailbox", expectedEmail: "p@example.test", confirmed: true, ...extra,
  });
  const bulkScope = { tenant: "a.test", market: "market-a", userId: "admin", role: "Domain Admin" };
  const bulkSelection = async () => (await client.query("SELECT id,email FROM pg_temp.marketing_contacts ORDER BY id")).rows
    .map(row => ({ contactId: row.id, expectedEmail: row.email }));
  it("bulk-confirms soft warnings with one audit batch while preserving permission and other restrictions", async () => {
    await persistContactImport(input([
      source({ "Email 1": "catch@example.test", "Email subscriber status": "Never subscribed", ZB_Status: "catch-all" }),
      source({ "Email 1": "role@example.test", ZB_SubStatus: "role_based" }),
      source({ "Email 1": "bounce@example.test", ZB_Status: "catch-all", "Last activity": "Email campaign bounced" }),
      source({ "Email 1": "clear@example.test" }),
    ]), "a.test");
    const contacts = await bulkSelection();
    const preview = await previewKnownMailboxes(bulkScope, { contacts });
    expect(preview).toMatchObject({ selectedCount: 4, eligibleCount: 3, skippedCount: 1 });
    expect(preview.contacts.find(row => row.email === "role@example.test")?.holdsToRelease).toContain("Role-based address");
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
    const result = await confirmKnownMailboxes(bulkScope, { contacts, previewToken: preview.previewToken, confirmed: true, note: "Known working mailboxes" });
    expect(result).toMatchObject({ confirmedCount: 3, skippedCount: 1 });
    const audits = (await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows;
    expect(audits).toHaveLength(result.releasedHoldCount);
    expect(new Set(audits.map(row => row.protection_snapshot.batchId)).size).toBe(1);
    expect(audits.every(row => row.reviewer_id === "admin" && row.reviewer_role === "Domain Admin"
      && row.protection_snapshot.externalVerificationPerformed === false
      && row.protection_snapshot.reviewBasis === "admin_bulk_mailbox_confirmation")).toBe(true);
    expect(audits.every(row => !["no_affirmative_permission", "historical_bounce", "historical_complaint"].includes(row.hold))).toBe(true);
    expect(await importedDeliveryBlocks("a.test", ["catch@example.test", "role@example.test", "bounce@example.test"]))
      .toEqual(new Set(["catch@example.test", "bounce@example.test"]));
    const permission = (await client.query("SELECT subscription FROM pg_temp.contact_import_protections WHERE email='catch@example.test'")).rows[0];
    expect(permission.subscription).toBe("never_subscribed");
    expect((await client.query("SELECT * FROM pg_temp.email_subscription_preferences")).rows).toHaveLength(0);
    const second = await previewKnownMailboxes(bulkScope, { contacts });
    expect(second.eligibleCount).toBe(0);
  });
  it("preserves unsubscribes, complaints, recovery flags, suppressions and provider-category preferences", async () => {
    await persistContactImport(input([
      source({ "Email 1": "unsubscribe@example.test", "Email subscriber status": "Unsubscribed", ZB_Status: "catch-all" }),
      source({ "Email 1": "complaint@example.test", ZB_Status: "catch-all", "Last activity": "Marked email as spam" }),
      source({ "Email 1": "recovery@example.test", ZB_Status: "catch-all" }),
    ]), "a.test");
    await client.query("UPDATE pg_temp.marketing_contacts SET email_opt_out_source='recovery_hold' WHERE email='recovery@example.test'");
    await client.query("INSERT INTO pg_temp.email_suppressions(tenant_domain,email,reason,source) VALUES('a.test','recovery@example.test','recovery_hold','test')");
    await client.query("INSERT INTO pg_temp.email_subscription_preferences VALUES('a.test','recovery@example.test',now())");
    const before = (await client.query("SELECT email,email_opt_out,email_opt_out_source FROM pg_temp.marketing_contacts ORDER BY email")).rows;
    const contacts = await bulkSelection();
    const preview = await previewKnownMailboxes(bulkScope, { contacts });
    expect(preview.contacts.find(row => row.email === "unsubscribe@example.test")?.status).toBe("skipped");
    await confirmKnownMailboxes(bulkScope, { contacts, previewToken: preview.previewToken, confirmed: true });
    expect((await client.query("SELECT email,email_opt_out,email_opt_out_source FROM pg_temp.marketing_contacts ORDER BY email")).rows).toEqual(before);
    expect((await client.query("SELECT * FROM pg_temp.email_subscription_preferences")).rows).toHaveLength(1);
    expect((await client.query("SELECT * FROM pg_temp.email_suppressions")).rows).toHaveLength(2);
    const auditHolds = (await client.query("SELECT hold FROM pg_temp.contact_import_hold_reviews")).rows.map(row => row.hold);
    expect(auditHolds).not.toContain("historical_complaint");
    expect(await importedDeliveryBlocks("a.test", ["unsubscribe@example.test", "complaint@example.test"]))
      .toEqual(new Set(["unsubscribe@example.test", "complaint@example.test"]));
  });
  it.each(["tenant", "market", "userId"] as const)("binds the bulk preview to its %s", async key => {
    await held();
    const contacts = await bulkSelection();
    const preview = await previewKnownMailboxes(bulkScope, { contacts });
    await expect(confirmKnownMailboxes({ ...bulkScope, [key]: "other" }, { contacts, previewToken: preview.previewToken, confirmed: true }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it("rejects changed addresses and new imported warnings without clearing any reviewed contact", async () => {
    const p = await held();
    const contacts = await bulkSelection();
    const preview = await previewKnownMailboxes(bulkScope, { contacts });
    await client.query("UPDATE pg_temp.marketing_contacts SET email='changed@example.test' WHERE id=$1", [p.contact_id]);
    await expect(confirmKnownMailboxes(bulkScope, { contacts, previewToken: preview.previewToken, confirmed: true })).rejects.toMatchObject({ statusCode: 409 });
    const changed = await previewKnownMailboxes(bulkScope, { contacts: [{ contactId: p.contact_id, expectedEmail: "changed@example.test" }] });
    expect(changed.eligibleCount).toBe(0);
    await client.query("UPDATE pg_temp.marketing_contacts SET email='p@example.test' WHERE id=$1", [p.contact_id]);
    await persistContactImport(input([source({ ZB_Status: "invalid" })]), "a.test");
    await expect(confirmKnownMailboxes(bulkScope, { contacts, previewToken: preview.previewToken, confirmed: true })).rejects.toMatchObject({ statusCode: 409 });
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it("rejects unconfirmed, oversized, duplicate and forged bulk requests", async () => {
    await held();
    const contacts = await bulkSelection();
    const preview = await previewKnownMailboxes(bulkScope, { contacts });
    for (const body of [
      { contacts, previewToken: preview.previewToken, confirmed: false },
      { contacts, previewToken: preview.previewToken, confirmed: true, holds: ["historical_bounce"] },
      { contacts, previewToken: preview.previewToken, confirmed: true, note: "x".repeat(4001) },
    ]) await expect(confirmKnownMailboxes(bulkScope, body)).rejects.toMatchObject({ statusCode: 400 });
    await expect(previewKnownMailboxes(bulkScope, { contacts: [...contacts, ...contacts] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(previewKnownMailboxes(bulkScope, { contacts: Array.from({ length: 501 }, (_, i) => ({ contactId: `id-${i}`, expectedEmail: "p@example.test" })) }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(confirmKnownMailboxes(bulkScope, { contacts, previewToken: preview.previewToken + "x", confirmed: true })).rejects.toMatchObject({ statusCode: 409 });
    await expect(previewKnownMailboxes({ ...bulkScope, role: "Standard User" }, { contacts })).rejects.toMatchObject({ statusCode: 403 });
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it("prevents replay and rolls back the entire batch on a database write failure", async () => {
    await persistContactImport(input([
      source({ "Email 1": "first@example.test", ZB_Status: "catch-all" }),
      source({ "Email 1": "second@example.test", ZB_SubStatus: "role_based" }),
    ]), "a.test");
    const contacts = await bulkSelection();
    const preview = await previewKnownMailboxes(bulkScope, { contacts });
    await client.query("ALTER TABLE pg_temp.contact_import_hold_reviews ADD CONSTRAINT bulk_test_failure CHECK (hold <> 'role_based')");
    try {
      await expect(confirmKnownMailboxes(bulkScope, { contacts, previewToken: preview.previewToken, confirmed: true })).rejects.toThrow();
      expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
    } finally { await client.query("ALTER TABLE pg_temp.contact_import_hold_reviews DROP CONSTRAINT bulk_test_failure"); }
    await confirmKnownMailboxes(bulkScope, { contacts, previewToken: preview.previewToken, confirmed: true });
    const count = (await client.query("SELECT count(*) AS n FROM pg_temp.contact_import_hold_reviews")).rows[0].n;
    await expect(confirmKnownMailboxes(bulkScope, { contacts, previewToken: preview.previewToken, confirmed: true })).rejects.toMatchObject({ statusCode: 409 });
    expect((await client.query("SELECT count(*) AS n FROM pg_temp.contact_import_hold_reviews")).rows[0].n).toBe(count);
  });
  it("captures only current import reasons, scoped to the original/current address and tenant", async () => {
    const record = await held();
    const before = await importedDeliveryReasons("a.test", ["P@example.test"]);
    expect(before.get("p@example.test")).toContain("Catch-all");
    expect(before.get("p@example.test")).toContain("permission");
    await reviewImportedHold("a.test", record.contact_id, record.id, reviewer, review());
    const after = await importedDeliveryReasons("a.test", ["p@example.test"]);
    expect(after.get("p@example.test")).toBe("Catch-all address");
    expect((await importedDeliveryReasons("b.test", ["p@example.test"])).size).toBe(0);
    expect((await importedDeliveryReasons("a.test", [])).size).toBe(0);
    // A saved send-time explanation must not change when a later review clears the hold.
    await reviewImportedHold("a.test", record.contact_id, record.id, reviewer, review("catch-all"));
    expect((await importedDeliveryReasons("a.test", ["p@example.test"])).size).toBe(0);
    expect(after.get("p@example.test")).toBe("Catch-all address");
  });
  it("releases only catch-all with a truthful administrator attestation, without subscribing or sending", async () => {
    const p = await held();
    const before = Date.now();
    const result = await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, mailboxConfirmation({ note: "My working mailbox" }));
    expect(result).toMatchObject({ ok: true, decision: "release" });
    expect(result.remainingBlockers).toContain("Existing email permission needs confirmation");
    expect(result.remainingBlockers).not.toContain("Address verification needed: catch-all domain");
    expect((await importedDeliveryBlocks("a.test", ["p@example.test"])).size).toBe(1);
    const evidence = (await contactImportEvidence("a.test", p.contact_id))[0];
    expect(evidence.activeHolds).toEqual(["no_affirmative_permission"]);
    expect(evidence.subscription).toBe("never_subscribed");
    expect(evidence.reviews[0]).toMatchObject({ hold: "catch-all", permissionBasis: "admin_mailbox_confirmation", reviewerId: "admin" });
    const saved = (await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows[0];
    expect(saved.protection_snapshot).toMatchObject({ reviewBasis: "admin_mailbox_confirmation", externalVerificationPerformed: false });
    expect(new Date(saved.evidence_observed_at).getTime()).toBeGreaterThanOrEqual(before);
    expect(saved.reason).toContain("My working mailbox");
    for (const table of ["email_suppressions", "email_subscription_preferences", "email_recipients"]) {
      expect((await client.query(`SELECT * FROM pg_temp.${table}`)).rows).toHaveLength(0);
    }
    // Separately confirmed permission + separately confirmed mailbox clears
    // those two holds, not a blanket exemption based on the email's owner.
    await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, confirmation());
    expect((await importedDeliveryBlocks("a.test", ["p@example.test"])).size).toBe(0);
  });
  it("preserves bounce, complaint, recovery, unsubscribe and category protections", async () => {
    const p = await held({ "Last Activity": "Email campaign bounced" });
    await client.query(`UPDATE pg_temp.marketing_contacts SET email_opt_out=true,email_opt_out_source='recovery_hold';
      INSERT INTO pg_temp.email_suppressions(tenant_domain,email,reason) VALUES('a.test','p@example.test','spam'),('a.test','p@example.test','unsubscribe');
      INSERT INTO pg_temp.email_subscription_preferences(tenant_domain,email,opted_out_at) VALUES('a.test','p@example.test',now())`);
    const result = await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, mailboxConfirmation());
    expect(result.remainingBlockers).toEqual(expect.arrayContaining([
      "A previous email bounced", "A spam complaint blocks sending", "Unsubscribed from marketing email",
      "An existing recovery protection still requires review",
      "Unsubscribed from one or more email categories; eligibility depends on the category you send",
    ]));
    expect((await importedDeliveryBlocks("a.test", ["p@example.test"])).size).toBe(1);
    expect((await client.query("SELECT * FROM pg_temp.email_suppressions")).rows).toHaveLength(2);
    expect((await client.query("SELECT * FROM pg_temp.email_subscription_preferences")).rows).toHaveLength(1);
    expect((await client.query("SELECT email_opt_out FROM pg_temp.marketing_contacts")).rows[0].email_opt_out).toBe(true);
  });
  it.each(["Standard User", "Analyst", "Consultant"])("rejects mailbox confirmation from %s", async role => {
    const p = await held();
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, { id: "user", role }, mailboxConfirmation())).rejects.toMatchObject({ statusCode: 403 });
  });
  it.each([{ confirmed: false }, { hold: "historical_bounce" }, { reviewerId: "forged" }, { evidenceObservedAt: "2020-01-01" }, { note: "x".repeat(4001) }])("rejects forged or incomplete mailbox confirmation %j", async extra => {
    const p = await held();
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer, mailboxConfirmation(extra))).rejects.toMatchObject({ statusCode: 400 });
  });
  it("requires an existing catch-all hold and the unchanged original address", async () => {
    const p = await held({ ZB_Status: "valid" });
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer, mailboxConfirmation())).rejects.toMatchObject({ statusCode: 400 });
    await client.query(`UPDATE pg_temp.contact_import_protections SET holds='["catch-all"]'::jsonb`);
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer, mailboxConfirmation({ expectedEmail: "wrong@example.test" }))).rejects.toMatchObject({ statusCode: 409 });
    await client.query("UPDATE pg_temp.marketing_contacts SET email='changed@example.test'");
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer, mailboxConfirmation({ expectedEmail: "changed@example.test" }))).rejects.toMatchObject({ statusCode: 400 });
  });
  it("rejects imported unsubscribes, wrong workspace, wrong contact and duplicate release", async () => {
    const p = await held();
    await expect(reviewImportedHold("b.test", p.contact_id, p.id, reviewer, mailboxConfirmation())).rejects.toMatchObject({ statusCode: 404 });
    await expect(reviewImportedHold("a.test", "other", p.id, reviewer, mailboxConfirmation())).rejects.toMatchObject({ statusCode: 404 });
    await client.query("UPDATE pg_temp.contact_import_protections SET unsubscribed=true");
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer, mailboxConfirmation())).rejects.toMatchObject({ statusCode: 400 });
    await client.query("UPDATE pg_temp.contact_import_protections SET unsubscribed=false");
    await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, mailboxConfirmation());
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer, mailboxConfirmation())).rejects.toMatchObject({ statusCode: 409 });
  });
  it.each([undefined, "", " ", "CFM", "Wix status was incorrect"])("accepts a simple confirmation with optional note %j and records a truthful admin attestation", async note => {
    const p = await held({ZB_Status:"valid"});
    const before = Date.now();
    const result = await reviewImportedHold("a.test", p.contact_id, p.id, reviewer,
      confirmation(note === undefined ? {} : {note}));
    expect(result).toMatchObject({ok:true, decision:"release", remainingBlockers:[]});
    expect((await importedDeliveryBlocks("a.test", ["p@example.test"])).size).toBe(0);
    const evidence = (await contactImportEvidence("a.test", p.contact_id))[0];
    expect(evidence).toMatchObject({subscription:"never_subscribed",activeHolds:[],remainingBlockers:[]});
    expect(evidence.reviews[0]).toMatchObject({
      permissionBasis:"wix_admin_confirmation", reviewerId:"admin",
      evidenceReference:"Administrator confirmation by admin",
    });
    const saved = (await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows[0];
    expect(saved.protection_snapshot).toMatchObject({
      reviewBasis:"wix_admin_confirmation", existingPermissionConfirmed:true, historicalPermissionDateProvided:false,
    });
    expect(saved.reason).toContain("Administrator confirmed existing email permission");
    if (note?.trim()) expect(saved.reason).toContain(`Note: ${note.trim()}`);
    expect(new Date(saved.evidence_observed_at).getTime()).toBeGreaterThanOrEqual(before);
    expect(new Date(saved.protection_snapshot.confirmationRecordedAt).getTime()).toBeGreaterThanOrEqual(before);
    expect((await client.query("SELECT email_opt_out FROM pg_temp.marketing_contacts")).rows[0].email_opt_out).toBe(false);
    expect((await client.query("SELECT * FROM pg_temp.email_suppressions")).rows).toHaveLength(0);
    expect((await client.query("SELECT * FROM pg_temp.email_subscription_preferences")).rows).toHaveLength(0);
    expect((await client.query("SELECT * FROM pg_temp.email_recipients")).rows).toHaveLength(0);
  });
  it("returns readable remaining risks without releasing them", async () => {
    const p = await held({"Last Activity":"Email campaign bounced"});
    const result = await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, confirmation());
    expect(result.remainingBlockers).toEqual(expect.arrayContaining([
      "Address verification needed: catch-all domain", "A previous email bounced",
    ]));
    expect(result.remainingBlockers).not.toContain("Existing email permission needs confirmation");
    expect((await contactImportEvidence("a.test", p.contact_id))[0].activeHolds).toEqual(["catch-all","historical_bounce"]);
    expect((await importedDeliveryBlocks("a.test", ["p@example.test"])).size).toBe(1);
  });
  it("reports and preserves independent local restrictions and ignores other tenants", async () => {
    const p = await held({ZB_Status:"valid"});
    await client.query(`UPDATE pg_temp.marketing_contacts SET email_opt_out=true,email_opt_out_source='recovery_hold';
      INSERT INTO pg_temp.email_suppressions(tenant_domain,email,reason) VALUES('a.test','p@example.test','spam'),('b.test','p@example.test','bounce');
      INSERT INTO pg_temp.email_subscription_preferences(tenant_domain,email,opted_out_at) VALUES('a.test','p@example.test',now())`);
    const result = await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, confirmation());
    expect(result.remainingBlockers).toEqual(expect.arrayContaining([
      "An existing recovery protection still requires review", "A spam complaint blocks sending",
      "Unsubscribed from one or more email categories; eligibility depends on the category you send",
    ]));
    expect(result.remainingBlockers).not.toContain("A previous bounce blocks sending");
    expect(result.remainingBlockers).not.toContain("Unsubscribed from marketing email");
    expect((await client.query("SELECT email_opt_out,email_opt_out_source FROM pg_temp.marketing_contacts")).rows[0])
      .toEqual({email_opt_out:true,email_opt_out_source:"recovery_hold"});
    expect((await client.query("SELECT * FROM pg_temp.email_suppressions")).rows).toHaveLength(2);
    expect((await client.query("SELECT * FROM pg_temp.email_subscription_preferences")).rows).toHaveLength(1);
  });
  it("keeps a real contact unsubscribe even when correcting a separate imported permission flag", async () => {
    const p = await held({ZB_Status:"valid"});
    await client.query("UPDATE pg_temp.marketing_contacts SET email_opt_out=true,email_opt_out_source='public_unsub'");
    const result = await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, confirmation());
    expect(result.remainingBlockers).toContain("Unsubscribed from marketing email");
    expect((await client.query("SELECT email_opt_out FROM pg_temp.marketing_contacts")).rows[0].email_opt_out).toBe(true);
  });
  it.each([
    {confirmed:false}, {confirmed:undefined}, {confirmed:"true"}, {expectedEmail:""},
    {note:"x".repeat(4001)}, {reviewerId:"forged"}, {evidenceObservedAt:"2000-01-01T00:00:00Z"},
    {hold:"historical_complaint"}, {decision:"retain"}, {permissionBasis:"new_permission"},
  ])("rejects missing confirmation, invalid input and attempts to widen a simple correction: %j", async extra => {
    const p = await held();
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,confirmation(extra))).rejects.toMatchObject({statusCode:400});
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it.each(["Standard User","Analyst","Consultant"])("does not allow %s to use administrator confirmation", async role => {
    const p = await held();
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,{id:"person",role},confirmation())).rejects.toMatchObject({statusCode:403});
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it.each(["unknown","subscribed","unsubscribed"])("rejects simple confirmation for source subscription %s", async subscription => {
    const p = await held();
    await client.query("UPDATE pg_temp.contact_import_protections SET subscription=$1", [subscription]);
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,confirmation())).rejects.toMatchObject({statusCode:400});
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it("rejects simple correction of an imported unsubscribe or changed original address", async () => {
    const p = await held();
    await client.query("UPDATE pg_temp.contact_import_protections SET unsubscribed=true");
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,confirmation())).rejects.toMatchObject({statusCode:400});
    await client.query("UPDATE pg_temp.contact_import_protections SET unsubscribed=false");
    await client.query("UPDATE pg_temp.marketing_contacts SET email='changed@example.test'");
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,
      confirmation({expectedEmail:"changed@example.test"}))).rejects.toMatchObject({statusCode:400});
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,confirmation())).rejects.toMatchObject({statusCode:409});
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it("rejects wrong tenant and contact and duplicate confirmations", async () => {
    const p = await held({ZB_Status:"valid"});
    await expect(reviewImportedHold("b.test",p.contact_id,p.id,reviewer,confirmation())).rejects.toMatchObject({statusCode:404});
    await expect(reviewImportedHold("a.test","other",p.id,reviewer,confirmation())).rejects.toMatchObject({statusCode:404});
    await reviewImportedHold("a.test",p.contact_id,p.id,reviewer,confirmation());
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,confirmation())).rejects.toMatchObject({statusCode:409});
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(1);
    await expect(client.query("DELETE FROM pg_temp.contact_import_hold_reviews")).rejects.toThrow("immutable");
  });
  it("corrects a Wix entry error using historical permission, retaining original evidence and other risks", async () => {
    const p = await held();
    await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, correction());
    const evidence = (await contactImportEvidence("a.test", p.contact_id))[0];
    expect(evidence.subscription).toBe("never_subscribed");
    expect(evidence.activeHolds).toEqual(["catch-all"]);
    expect(evidence.reviews[0]).toMatchObject({permissionBasis:"wix_entry_correction", reviewerId:"admin"});
    expect((await importedDeliveryBlocks("a.test", ["p@example.test"])).size).toBe(1);
    const snapshot = (await client.query("SELECT protection_snapshot FROM pg_temp.contact_import_hold_reviews")).rows[0].protection_snapshot;
    expect(snapshot).toMatchObject({subscription:"never_subscribed", reviewBasis:"wix_entry_correction", existingPermissionConfirmed:true});
    expect((await client.query("SELECT email_opt_out FROM pg_temp.marketing_contacts")).rows[0].email_opt_out).toBe(false);
  });
  it("removes only the permission hold when a valid correction has no other import risks", async () => {
    const p = await held({ZB_Status:"valid"});
    await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, correction());
    expect((await importedDeliveryBlocks("a.test", ["p@example.test"])).size).toBe(0);
    expect((await contactImportEvidence("a.test", p.contact_id))[0].activeHolds).toEqual([]);
    expect((await client.query("SELECT * FROM pg_temp.email_suppressions")).rows).toHaveLength(0);
  });
  it.each([
    {existingPermissionConfirmed:false}, {existingPermissionConfirmed:undefined},
    {evidenceObservedAt:new Date(Date.now()-3600000).toISOString()},
    {evidenceObservedAt:new Date(Date.now()+86400000).toISOString()},
    {reason:""}, {evidenceReference:""}, {evidenceSummary:""},
    {hold:"catch-all",evidenceType:"delivery_risk_resolution"},
  ])("rejects unsupported Wix corrections without recording a release: %j", async extra => {
    const p = await held();
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer, correction(extra))).rejects.toMatchObject({statusCode:400});
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it("rejects correction of imported unsubscribe evidence even when the source says never subscribed", async () => {
    const p = await held({"Last Activity":"Unsubscribed from promotional emails"});
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer, correction())).rejects.toMatchObject({statusCode:400});
    expect((await importedDeliveryBlocks("a.test", ["p@example.test"])).size).toBe(1);
  });
  it("rejects corrections for a different source status or edited email", async () => {
    const p = await held();
    await client.query("UPDATE pg_temp.contact_import_protections SET subscription='unknown'");
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer, correction())).rejects.toMatchObject({statusCode:400});
    await client.query("UPDATE pg_temp.contact_import_protections SET subscription='never_subscribed'");
    await client.query("UPDATE pg_temp.marketing_contacts SET email='changed@example.test'");
    await expect(reviewImportedHold("a.test", p.contact_id, p.id, reviewer,
      correction({expectedEmail:"changed@example.test"}))).rejects.toMatchObject({statusCode:400});
  });
  it("keeps an existing global opt-out, recovery hold, suppression and category opt-out after a correction", async () => {
    const p = await held({ZB_Status:"valid"});
    await client.query(`UPDATE pg_temp.marketing_contacts SET email_opt_out=true,email_opt_out_source='recovery_hold';
      INSERT INTO pg_temp.email_suppressions(tenant_domain,email,reason) VALUES('a.test','p@example.test','unsubscribe');
      INSERT INTO pg_temp.email_subscription_preferences(tenant_domain,email,opted_out_at) VALUES('a.test','p@example.test',now())`);
    await reviewImportedHold("a.test", p.contact_id, p.id, reviewer, correction());
    expect((await client.query("SELECT email_opt_out,email_opt_out_source FROM pg_temp.marketing_contacts")).rows[0])
      .toEqual({email_opt_out:true,email_opt_out_source:"recovery_hold"});
    expect((await client.query("SELECT reason FROM pg_temp.email_suppressions")).rows).toEqual([{reason:"unsubscribe"}]);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.email_subscription_preferences WHERE opted_out_at IS NOT NULL")).rows[0].n).toBe(1);
    const preview = await previewContactImport(input([source()]), "a.test", "user");
    expect(preview.rows[0].eligibility).toBe("existing_protection");
  });
  it("releases only the reviewed risk, retains source evidence and records the authenticated reviewer",async()=>{
    const p=await held();
    await reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review());
    expect((await importedDeliveryBlocks("a.test",["p@example.test"])).size).toBe(1);
    let evidence=await contactImportEvidence("a.test",p.contact_id);
    expect(evidence[0].holds).toEqual(["no_affirmative_permission","catch-all"]);
    expect(evidence[0].activeHolds).toEqual(["catch-all"]);
    expect(evidence[0].reviews[0]).toMatchObject({reviewerId:"admin",decision:"release",hold:"no_affirmative_permission"});
    await reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review("catch-all"));
    expect((await importedDeliveryBlocks("a.test",["p@example.test"])).size).toBe(0);
    await client.query("UPDATE pg_temp.marketing_contacts SET email='changed@example.test'");
    expect((await importedDeliveryBlocks("a.test",["p@example.test","changed@example.test"])).size).toBe(2);
    for (const hold of ["no_affirmative_permission", "catch-all"]) {
      await reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review(hold,{expectedEmail:"changed@example.test"}));
    }
    // Evidence for the replacement address must not authorize the original address.
    expect([...(await importedDeliveryBlocks("a.test",["p@example.test","changed@example.test"]))]).toEqual(["p@example.test"]);
  });
  it("records retained decisions without releasing the hold",async()=>{
    const p=await held();
    await reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review("catch-all",{decision:"retain"}));
    expect((await importedDeliveryBlocks("a.test",["p@example.test"])).size).toBe(1);
    expect((await contactImportEvidence("a.test",p.contact_id))[0].reviews[0].decision).toBe("retain");
  });
  it("cannot remove global unsubscribes, recovery holds or independent suppressions",async()=>{
    const p=await held({"Email subscriber status":"Unsubscribed"});
    await client.query(`UPDATE pg_temp.marketing_contacts SET email_opt_out_source='recovery_hold';
      INSERT INTO pg_temp.email_suppressions(tenant_domain,email,reason) VALUES('a.test','p@example.test','spam');
      INSERT INTO pg_temp.email_subscription_preferences(tenant_domain,email,opted_out_at) VALUES('a.test','p@example.test',now())`);
    await reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review("catch-all"));
    expect((await importedDeliveryBlocks("a.test",["p@example.test"])).size).toBe(1);
    expect((await client.query("SELECT email_opt_out,email_opt_out_source FROM pg_temp.marketing_contacts")).rows[0])
      .toEqual({email_opt_out:true,email_opt_out_source:"recovery_hold"});
    expect((await client.query("SELECT reason FROM pg_temp.email_suppressions")).rows).toEqual([{reason:"unsubscribe"},{reason:"spam"}]);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.email_subscription_preferences WHERE opted_out_at IS NOT NULL")).rows[0].n).toBe(1);
  });
  it.each(["Standard User","Analyst","Consultant"])("rejects %s review before writing",async role=>{
    const p=await held();
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,{id:"user",role},review())).rejects.toMatchObject({statusCode:403});
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it("rejects cross-tenant, wrong contact, wrong hold and stale email reviews",async()=>{
    const p=await held();
    await expect(reviewImportedHold("b.test",p.contact_id,p.id,reviewer,review())).rejects.toMatchObject({statusCode:404});
    await expect(reviewImportedHold("a.test","other",p.id,reviewer,review())).rejects.toMatchObject({statusCode:404});
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review("not_a_hold"))).rejects.toMatchObject({statusCode:400});
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review(undefined,{expectedEmail:"other@example.test"}))).rejects.toMatchObject({statusCode:409});
  });
  it.each([
    {reason:""}, {evidenceSummary:""}, {evidenceReference:""}, {reviewerId:"forged"},
    {evidenceType:"delivery_risk_resolution"},
    {evidenceObservedAt:"2020-01-01T00:00:00.000Z"},
    {evidenceObservedAt:new Date(Date.now()+86400000).toISOString()},
    {evidenceObservedAt:new Date(Date.now()-3*86400000).toISOString()},
  ])("rejects missing, forged or non-fresh evidence: %j",async extra=>{
    const p=await held();
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review(undefined,extra))).rejects.toMatchObject({statusCode:400});
    expect((await client.query("SELECT * FROM pg_temp.contact_import_hold_reviews")).rows).toHaveLength(0);
  });
  it("rejects duplicate releases and makes review history immutable in PostgreSQL",async()=>{
    const p=await held();
    await reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review());
    await expect(reviewImportedHold("a.test",p.contact_id,p.id,reviewer,review())).rejects.toMatchObject({statusCode:409});
    for (const statement of ["UPDATE pg_temp.contact_import_hold_reviews SET reason='changed'", "DELETE FROM pg_temp.contact_import_hold_reviews", "TRUNCATE pg_temp.contact_import_hold_reviews"]) {
      await expect(client.query(statement)).rejects.toThrow("immutable");
    }
    const row=(await client.query("SELECT protection_snapshot,reviewer_role FROM pg_temp.contact_import_hold_reviews")).rows[0];
    expect(row.reviewer_role).toBe("Domain Admin");
    expect(row.protection_snapshot.holds).toContain("no_affirmative_permission");
  });
  it("creates identity and unsubscribe atomically, reimporting is idempotent",async()=>{
    const payload=input([source({"Email subscriber status":"Unsubscribed"})]);
    expect(await persistContactImport(payload,"a.test")).toMatchObject({created:1,updated:0,failed:0});
    expect(await persistContactImport(payload,"a.test")).toMatchObject({created:0,updated:1,failed:0});
    const c=await client.query("SELECT email_opt_out,email_opt_out_source FROM pg_temp.marketing_contacts");
    expect(c.rows).toEqual([{email_opt_out:true,email_opt_out_source:"wix_import"}]);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.contact_import_protections")).rows[0].n).toBe(1);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.email_suppressions")).rows[0].n).toBe(1);
  });
  it.each(["recovery_hold","hubspot","public_unsub"])("does not weaken existing %s protection",async existing=>{
    await client.query("INSERT INTO pg_temp.marketing_contacts(id,tenant_domain,email,email_opt_out,email_opt_out_source) VALUES('existing','a.test','p@example.test',true,$1)",[existing]);
    await persistContactImport(input([source({"Email subscriber status":"Never subscribed"})]),"a.test");
    const c=await client.query("SELECT id,email_opt_out,email_opt_out_source FROM pg_temp.marketing_contacts");
    expect(c.rows).toEqual([{id:"existing",email_opt_out:true,email_opt_out_source:existing}]);
    expect((await importedDeliveryBlocks("a.test",["p@example.test"])).size).toBe(1);
  });
  it("retains prior suppression for a never-subscribed import and previews that protection",async()=>{
    await client.query("INSERT INTO pg_temp.email_suppressions(tenant_domain,email,reason) VALUES('a.test','p@example.test','spam')");
    const preview=await previewContactImport(input([source({"Email subscriber status":"Never subscribed"})]),"a.test","user");
    expect(preview.rows[0].eligibility).toBe("existing_protection");
    await persistContactImport(input([source({"Email subscriber status":"Never subscribed"})]),"a.test");
    expect((await client.query("SELECT reason FROM pg_temp.email_suppressions")).rows).toEqual([{reason:"spam"}]);
  });
  it.each([false,true])("conflicting duplicates cannot weaken unsubscribe or risk, reversed=%s",async reverse=>{
    const rows=[source({"Email subscriber status":"Unsubscribed",ZB_Status:"abuse"}),source()];
    if(reverse)rows.reverse();
    await persistContactImport(input(rows),"a.test");
    expect((await client.query("SELECT email_opt_out FROM pg_temp.marketing_contacts")).rows[0].email_opt_out).toBe(true);
    const evidence=await client.query("SELECT holds,unsubscribed FROM pg_temp.contact_import_protections");
    expect(evidence.rows.every(r=>r.unsubscribed && r.holds.includes("abuse"))).toBe(true);
  });
  it("keeps independent holds through ordinary editing, metadata sync and preference resubscription",async()=>{
    await persistContactImport(input([source({ZB_Status:"catch-all","Last Activity":"Email campaign bounced"})]),"a.test");
    await client.query(`UPDATE pg_temp.marketing_contacts SET first_name='Edited',metadata='{}',email_opt_out=false,email_opt_out_source=null,email='new@example.test';
      DELETE FROM pg_temp.email_suppressions; DELETE FROM pg_temp.email_subscription_preferences;`);
    expect((await importedDeliveryBlocks("a.test",["p@example.test","new@example.test"])).size).toBe(2);
    const e=await client.query("SELECT evidence,holds FROM pg_temp.contact_import_protections");
    expect(e.rows[0].holds).toEqual(["catch-all","historical_bounce"]);
    expect(e.rows[0].evidence.validationDate).toBe("2025-09-27");
    expect((await importedDeliveryBlocks("b.test",["p@example.test","new@example.test"])).size).toBe(0);
  });
  it("rolls back earlier rows on a late conflict, then safely retries",async()=>{
    await client.query("INSERT INTO pg_temp.marketing_contacts(id,tenant_domain,email,linkedin_url) VALUES('other','a.test','other@example.test','https://linkedin.test/other')");
    const rows=[source({"Email subscriber status":"Unsubscribed"}),source({"Email 1":"conflict@example.test",LinkedIn:"https://linkedin.test/other"})];
    // The first row must advertise all mapped headers.
    rows[0].LinkedIn="";
    await expect(persistContactImport(input(rows),"a.test")).rejects.toMatchObject({rolledBack:true,row:3,created:0});
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.marketing_contacts")).rows[0].n).toBe(1);
    expect((await client.query("SELECT count(*)::int n FROM pg_temp.contact_import_protections")).rows[0].n).toBe(0);
    rows[1].LinkedIn="";
    expect(await persistContactImport(input(rows),"a.test")).toMatchObject({created:2,failed:0});
    expect((await importedDeliveryBlocks("a.test",["p@example.test"])).size).toBe(1);
  });
  it("matches only within tenant and keeps a new import risk blocked despite later clean reimport",async()=>{
    await persistContactImport(input([source({ZB_Status:"spamtrap"})]),"a.test");
    await persistContactImport(input([source()]),"b.test");
    await persistContactImport(input([source()]),"a.test");
    expect((await importedDeliveryBlocks("a.test",["p@example.test"])).size).toBe(1);
    expect((await importedDeliveryBlocks("b.test",["p@example.test"])).size).toBe(0);
  });
  it("expires preview signatures and rejects tampering",()=>{
    const payload=input([source()]);
    const token=signImportPreview(payload,"a.test","operator");
    expect(verifyImportPreview({...payload,previewToken:token},"a.test","operator")).toBe(true);
    expect(verifyImportPreview({...payload,previewToken:token+"tampered"},"a.test","operator")).toBe(false);
    vi.useFakeTimers();vi.setSystemTime(Date.now()+16*60000);
    expect(verifyImportPreview({...payload,previewToken:token},"a.test","operator")).toBe(false);
    vi.useRealTimers();
  });
  it("uses a fresh tenant-scoped delivery query rather than cached preview authorization",async()=>{
    const query=vi.fn().mockResolvedValue({rows:[{email:"p@example.test"}]});
    expect((await importedDeliveryBlocks("a.test",["P@EXAMPLE.TEST"],{execute:query} as any)).size).toBe(1);
    expect(query).toHaveBeenCalledTimes(1);
    // Query parameters, never string interpolation, carry identities.
    const {PgDialect}=await import("drizzle-orm/pg-core");
    const compiled=new PgDialect().sqlToQuery(query.mock.calls[0][0]);
    expect(compiled.params).toEqual(["a.test","p@example.test"]);
    expect(compiled.sql).toContain("jsonb_array_length");
    expect(compiled.sql).toContain("c.tenant_domain=p.tenant_domain");
  });
});
