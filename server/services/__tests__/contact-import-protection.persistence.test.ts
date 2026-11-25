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
import { persistContactImport, importedDeliveryBlocks, previewContactImport, signImportPreview, verifyImportPreview } from "../contact-import-protection-service";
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
  });
  afterAll(async()=>{await client.end();});
  beforeEach(async()=>{
    await client.query("TRUNCATE pg_temp.marketing_contacts,pg_temp.contact_import_protections,pg_temp.email_suppressions,pg_temp.email_recipients,pg_temp.email_subscription_preferences");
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
