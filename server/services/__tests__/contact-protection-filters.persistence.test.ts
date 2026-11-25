import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, sql } from "drizzle-orm";
import { contactProtectionConditions, contactProtectionProjection } from "../contact-protection-filters";
import { contactProtectionFilterSchema } from "@shared/contact-protection-filters";

const client = new pg.Client({connectionString:process.env.DATABASE_URL});
const database = drizzle(client);
describe.skipIf(!process.env.DATABASE_URL)("contact protection filters against PostgreSQL", () => {
  beforeAll(async () => {
    await client.connect();
    // Private, connection-local fixtures; never touch saved contacts or reviews.
    await client.query(`
      CREATE TEMP TABLE marketing_contacts (
        id text PRIMARY KEY,tenant_domain text,email text,email_opt_out boolean DEFAULT false,
        email_opt_out_source text,first_name text,source text,lifecycle_stage text);
      CREATE TEMP TABLE contact_import_protections (
        id text PRIMARY KEY,tenant_domain text,contact_id text,email text,subscription text,
        holds jsonb DEFAULT '[]',unsubscribed boolean DEFAULT false);
      CREATE TEMP TABLE contact_import_hold_reviews (
        tenant_domain text,protection_id text,contact_id text,reviewed_email text,hold text,decision text);
      CREATE TEMP TABLE email_suppressions (tenant_domain text,email text,reason text);
    `);
  });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => {
    await client.query("TRUNCATE pg_temp.marketing_contacts,pg_temp.contact_import_protections,pg_temp.contact_import_hold_reviews,pg_temp.email_suppressions");
  });
  async function seed(id: string, subscription: string | null, holds: string[] = [], tenant = "a.test", unsubscribed = false) {
    await client.query(`INSERT INTO pg_temp.marketing_contacts
      (id,tenant_domain,email,first_name,source,lifecycle_stage) VALUES($1,$2,$3,$1,'import','subscriber')`,
    [id,tenant,`${id}@example.test`]);
    if (subscription !== null) {
      await client.query(`INSERT INTO pg_temp.contact_import_protections
        (id,tenant_domain,contact_id,email,subscription,holds,unsubscribed) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [`p-${id}`,tenant,id,`${id}@example.test`,subscription,JSON.stringify(holds),unsubscribed]);
    }
  }
  function predicate(filters: Record<string,string>) {
    return and(...contactProtectionConditions(contactProtectionFilterSchema.parse(filters))) ?? sql`true`;
  }
  async function ids(filters: Record<string,string>, tenant = "a.test") {
    const result = await database.execute(sql`SELECT id FROM marketing_contacts
      WHERE tenant_domain=${tenant} AND ${predicate(filters)} ORDER BY id`);
    return result.rows.map(row => row.id);
  }
  async function review(id: string, hold: string, decision = "release", email = `${id}@example.test`, tenant = "a.test") {
    await client.query(`INSERT INTO pg_temp.contact_import_hold_reviews
      (tenant_domain,protection_id,contact_id,reviewed_email,hold,decision) VALUES($1,$2,$3,$4,$5,$6)`,
    [tenant,`p-${id}`,id,email,hold,decision]);
  }
  async function summaries(limit = 50, offset = 0) {
    const result = await database.execute(sql`SELECT id,${contactProtectionProjection()} AS summary
      FROM marketing_contacts WHERE tenant_domain='a.test' ORDER BY id LIMIT ${limit} OFFSET ${offset}`);
    return result.rows as { id: string; summary: import("@shared/contact-protection-filters").ContactProtectionSummary }[];
  }
  it("projects historical evidence, active and reviewed holds without implying consent or duplicating rows", async () => {
    await seed("mixed","never_subscribed",["no_affirmative_permission","catch-all","historical_bounce"]);
    await review("mixed","no_affirmative_permission");
    await review("mixed","catch-all","retain");
    await client.query(`INSERT INTO pg_temp.contact_import_protections
      SELECT id||'-duplicate',tenant_domain,contact_id,email,'subscribed','[]',false FROM pg_temp.contact_import_protections`);
    const rows = await summaries();
    expect(rows).toHaveLength(1);
    expect(rows[0].summary).toEqual({
      globallyUnsubscribed: false, recoveryHold: false,
      sourceSubscriptions: ["never_subscribed","subscribed"],
      activeHolds: ["catch-all","historical_bounce"],
      releasedHolds: ["no_affirmative_permission"], retainedHolds: ["catch-all"],
    });
  });
  it("projects genuine global unsubscribes separately from recovery-only holds and absent evidence", async () => {
    await seed("contact",null);
    await seed("import","unsubscribed",[],"a.test",true);
    await seed("suppression",null);
    await seed("recovery",null);
    await seed("empty",null);
    await client.query(`UPDATE pg_temp.marketing_contacts SET email_opt_out=true WHERE id IN ('contact','recovery');
      UPDATE pg_temp.marketing_contacts SET email_opt_out_source='recovery_hold' WHERE id='recovery';
      INSERT INTO pg_temp.email_suppressions VALUES('a.test','suppression@example.test','unsubscribe');`);
    const rows = await summaries();
    expect(rows.filter(r => r.summary.globallyUnsubscribed).map(r => r.id)).toEqual(["contact","import","suppression"]);
    expect(rows.find(r => r.id === "recovery")?.summary).toMatchObject({ recoveryHold: true, globallyUnsubscribed: false });
    expect(rows.find(r => r.id === "empty")?.summary).toMatchObject({ sourceSubscriptions: [], activeHolds: [] });
  });
  it("ignores foreign evidence and reviews and invalidates releases after address changes", async () => {
    await seed("local","subscribed",["catch-all"]);
    await seed("foreign","never_subscribed",["invalid"],"b.test",true);
    await client.query("UPDATE pg_temp.contact_import_protections SET email='local@example.test' WHERE contact_id='foreign'");
    await review("local","catch-all","release","local@example.test","b.test");
    expect((await summaries())[0].summary).toMatchObject({
      globallyUnsubscribed: false, sourceSubscriptions: ["subscribed"], activeHolds: ["catch-all"], releasedHolds: [],
    });
    await review("local","catch-all");
    expect((await summaries())[0].summary.activeHolds).toEqual([]);
    await client.query("UPDATE pg_temp.marketing_contacts SET email='changed@example.test' WHERE id='local'");
    expect((await summaries())[0].summary).toMatchObject({ activeHolds: ["catch-all"], releasedHolds: [] });
    await seed("same-email",null);
    await client.query("UPDATE pg_temp.marketing_contacts SET email='local@example.test' WHERE id='same-email'");
    expect((await summaries()).find(r => r.id === "same-email")?.summary).toMatchObject({ activeHolds: ["catch-all"], releasedHolds: [] });
  });
  it("preserves page boundaries with several imports per contact", async () => {
    for (let i=0;i<12;i++) await seed(`c-${String(i).padStart(2,"0")}`,"subscribed",["catch-all"]);
    await client.query(`INSERT INTO pg_temp.contact_import_protections
      SELECT id||'-duplicate',tenant_domain,contact_id,email,subscription,holds,unsubscribed FROM pg_temp.contact_import_protections`);
    const page = await summaries(5,5);
    expect(page.map(r=>r.id)).toEqual(["c-05","c-06","c-07","c-08","c-09"]);
    expect(page.every(r=>r.summary.activeHolds.join() === "catch-all")).toBe(true);
  });
  it("separates imported subscription evidence and includes unimported contacts in no evidence", async () => {
    for (const status of ["subscribed","never_subscribed","unknown","not_provided"]) await seed(status,status);
    await seed("manual",null);
    expect(await ids({subscription:"subscribed"})).toEqual(["subscribed"]);
    expect(await ids({subscription:"never_subscribed"})).toEqual(["never_subscribed"]);
    expect(await ids({subscription:"unknown"})).toEqual(["unknown"]);
    expect(await ids({subscription:"not_provided"})).toEqual(["manual","not_provided"]);
  });
  it("finds global opt-outs from contact flags, import evidence and unsubscribe suppressions, not recovery-only holds", async () => {
    await seed("contact",null);
    await seed("import","unsubscribed",[], "a.test",true);
    await seed("suppression",null);
    await seed("recovery",null);
    await client.query(`UPDATE pg_temp.marketing_contacts SET email_opt_out=true WHERE id IN ('contact','recovery');
      UPDATE pg_temp.marketing_contacts SET email_opt_out_source='recovery_hold' WHERE id='recovery';
      INSERT INTO pg_temp.email_suppressions VALUES('a.test','suppression@example.test','unsubscribe');`);
    expect(await ids({subscription:"unsubscribed"})).toEqual(["contact","import","suppression"]);
  });
  it.each(["catch-all","invalid","unknown","abuse","spamtrap","global_suppression","role_based",
    "historical_bounce","historical_complaint","validation_review","validation_date_review","conflicting_protection_columns",
    "subscription_review","subscription_conflict","duplicate_subscription_conflict","no_affirmative_permission",
  ])("matches the exact active hold %s", async hold => {
    await seed("match","subscribed",[hold]);
    await seed("other","subscribed",["unrelated_risk"]);
    expect(await ids({importHold:hold})).toEqual(["match"]);
  });
  it("groups permission versus delivery risk independently of subscription", async () => {
    await seed("permission","never_subscribed",["no_affirmative_permission"]);
    await seed("risk","subscribed",["historical_bounce"]);
    await seed("both","never_subscribed",["no_affirmative_permission","catch-all"]);
    await seed("clear","subscribed");
    expect(await ids({importHold:"permission_review"})).toEqual(["both","permission"]);
    expect(await ids({importHold:"delivery_risk"})).toEqual(["both","risk"]);
    expect(await ids({subscription:"subscribed",importHold:"delivery_risk"})).toEqual(["risk"]);
    expect(await ids({importHold:"any"})).toEqual(["both","permission","risk"]);
    expect(await ids({importHold:"none"})).toEqual(["clear"]);
  });
  it("removes only the released hold and ignores retained or other-workspace reviews", async () => {
    await seed("both","never_subscribed",["no_affirmative_permission","catch-all"]);
    await review("both","no_affirmative_permission");
    await review("both","catch-all","retain");
    await review("both","catch-all","release","both@example.test","b.test");
    expect(await ids({importHold:"permission_review"})).toEqual([]);
    expect(await ids({importHold:"catch-all"})).toEqual(["both"]);
    expect(await ids({importHold:"none"})).toEqual([]);
  });
  it("shows only unresolved Wix correction candidates and keeps other delivery risks visible", async () => {
    await seed("candidate","never_subscribed",["no_affirmative_permission","catch-all"]);
    await seed("corrected","never_subscribed",["no_affirmative_permission"]);
    await seed("optout","never_subscribed",["no_affirmative_permission"]);
    await seed("history","never_subscribed",["no_affirmative_permission"],"a.test",true);
    await seed("other","unknown",["subscription_review"]);
    await seed("foreign","never_subscribed",["no_affirmative_permission"],"b.test");
    await client.query("UPDATE pg_temp.marketing_contacts SET email_opt_out=true WHERE id='optout'");
    await review("corrected","no_affirmative_permission");
    const view = {contactView:"wix_correction_needed"};
    expect(await ids(view)).toEqual(["candidate"]);
    expect(await ids({...view,importHold:"catch-all"})).toEqual(["candidate"]);
    expect(await ids({...view,importHold:"none"})).toEqual([]);
    expect(await ids({subscription:"never_subscribed"})).toContain("corrected");
  });
  it("keeps email-specific holds active after editing an address and never suggests correcting the wrong address", async () => {
    await seed("edited","never_subscribed",["no_affirmative_permission"]);
    await review("edited","no_affirmative_permission");
    await client.query("UPDATE pg_temp.marketing_contacts SET email='changed@example.test' WHERE id='edited'");
    expect(await ids({importHold:"any"})).toEqual(["edited"]);
    expect(await ids({contactView:"wix_correction_needed"})).toEqual([]);
    await seed("original",null);
    await client.query("UPDATE pg_temp.marketing_contacts SET email='edited@example.test' WHERE id='original'");
    expect(await ids({importHold:"any"})).toEqual(["edited","original"]);
    expect(await ids({contactView:"wix_correction_needed"})).toEqual([]);
  });
  it("does not duplicate contacts with multiple imports and applies filters before counting and paging", async () => {
    for (let i=0;i<30;i++) await seed(`contact-${String(i).padStart(2,"0")}`,"subscribed",["catch-all"]);
    await client.query(`INSERT INTO pg_temp.contact_import_protections
      SELECT id||'-duplicate',tenant_domain,contact_id,email,subscription,holds,unsubscribed FROM pg_temp.contact_import_protections`);
    const where = predicate({subscription:"subscribed",importHold:"catch-all"});
    const total = await database.execute(sql`SELECT count(*)::int AS n FROM marketing_contacts WHERE tenant_domain='a.test' AND ${where}`);
    const page = await database.execute(sql`SELECT id FROM marketing_contacts WHERE tenant_domain='a.test' AND ${where}
      AND source='import' AND lifecycle_stage='subscriber' AND first_name ILIKE 'contact-%' ORDER BY id LIMIT 5 OFFSET 25`);
    expect(total.rows[0].n).toBe(30);
    expect(page.rows.map(row=>row.id)).toEqual(["contact-25","contact-26","contact-27","contact-28","contact-29"]);
  });
  it("does not read another workspace's evidence for the same email", async () => {
    await seed("local",null);
    await seed("foreign","never_subscribed",["no_affirmative_permission"],"b.test",true);
    await client.query("UPDATE pg_temp.contact_import_protections SET email='local@example.test'");
    expect(await ids({subscription:"unsubscribed"})).toEqual([]);
    expect(await ids({importHold:"any"})).toEqual([]);
    expect(await ids({contactView:"wix_correction_needed"})).toEqual([]);
  });
});
