import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { PgDialect } from "drizzle-orm/pg-core";
const m=vi.hoisted(()=>({tenant:"workspace-a.test",user:"operator",role:"Standard User",allowed:true,fail:false,writes:0,listConditions:[] as any[]}));
vi.mock("../../db",()=>({db:{
  execute:async()=>({rows:[]}),
  select:(fields:any)=>({from:()=>({where:(condition:any)=>{
    m.listConditions.push(condition);
    if (fields.total) return Promise.resolve([{total:0}]);
    return {orderBy:()=>({limit:()=>({offset:async()=>[]})})};
  }})}),
  transaction:async(fn:any)=>fn({execute:async()=>{
    if(m.fail)throw new Error("persistence failure");
    m.writes++;return {rows:[]};
  }}),
}}));
vi.mock("../../context",()=>({getRequestContext:async()=>({tenantDomain:m.tenant,userId:m.user,userRole:m.role})}));
vi.mock("../../storage",()=>({storage:{getTenantByDomain:async()=>({plan:"enterprise"})}}));
vi.mock("../../services/plan-policy",()=>({checkFeatureAccessAsync:async()=>({allowed:m.allowed})}));
vi.mock("../../services/marketing-contact-service",()=>({
  LIFECYCLE_STAGES:["subscriber"],upsertContact:vi.fn(),normaliseEmail:(s:string)=>s.toLowerCase(),
}));
vi.mock("../../services/marketing-workflow-service",()=>({fireContactEvent:vi.fn()}));
vi.mock("../hubspot-outbound-readiness",()=>({registerHubspotOutboundReadiness:vi.fn()}));
import { registerMarketingContactsRoutes } from "../marketing-contacts";
import { initialContactImportMapping } from "@shared/contact-import";
import { createJsonBodyParser } from "../../json-body-parser";

const rows=[{"Email 1":"person@example.test","Email subscriber status":"Unsubscribed"}];
const input=()=>({rows,mapping:initialContactImportMapping(Object.keys(rows[0]))});
function app(authenticated=true) {
  const server=express();server.use(createJsonBodyParser());
  server.use((req,_res,next)=>{(req as any).session=authenticated?{userId:m.user}:{};next();});
  registerMarketingContactsRoutes(server);return server;
}
beforeEach(()=>{m.tenant="workspace-a.test";m.user="operator";m.role="Standard User";m.allowed=true;m.fail=false;m.writes=0;m.listConditions=[];});
describe("bulk known-mailbox routes", () => {
  const selection = { contacts: [{ contactId: "contact-1", expectedEmail: "known@example.test" }] };
  it.each(["preview", "confirm"])("enforces authentication, plan access, and administrator role for %s", async action => {
    const path = `/api/marketing-contacts/known-mailboxes/${action}`;
    m.user = "";
    expect((await request(app()).post(path).send(selection)).status).toBe(401);
    m.user = "operator"; m.allowed = false;
    expect((await request(app()).post(path).send(selection)).status).toBe(403);
    m.allowed = true;
    expect((await request(app()).post(path).send(selection)).status).toBe(403);
  });
  it("previews selected contacts and rejects forged releases or missing confirmation", async () => {
    m.role = "Domain Admin";
    const preview = await request(app()).post("/api/marketing-contacts/known-mailboxes/preview").send(selection);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ selectedCount: 1, eligibleCount: 0, skippedCount: 1 });
    expect(preview.body.previewToken).toEqual(expect.any(String));
    expect(m.writes).toBe(0);
    for (const body of [
      { ...selection, previewToken: preview.body.previewToken, confirmed: false },
      { ...selection, previewToken: preview.body.previewToken, confirmed: true, holds: ["historical_bounce"] },
    ]) expect((await request(app()).post("/api/marketing-contacts/known-mailboxes/confirm").send(body)).status).toBe(400);
    expect(m.writes).toBe(0);
  });
  it("rejects a preview from another tenant at confirmation", async () => {
    m.role = "Global Admin";
    const preview = await request(app()).post("/api/marketing-contacts/known-mailboxes/preview").send(selection);
    m.tenant = "workspace-b.test";
    const result = await request(app()).post("/api/marketing-contacts/known-mailboxes/confirm").send({
      ...selection, previewToken: preview.body.previewToken, confirmed: true,
    });
    expect(result.status).toBe(409);
    expect(m.writes).toBe(0);
  });
});
describe("separate import hold review permissions",()=>{
  const url="/api/marketing-contacts/contact/import-protections/protection/reviews";
  it("requires authentication and admin access independently of import access",async()=>{
    expect((await request(app(false)).post(url).send({})).status).toBe(401);
    for(const role of ["Standard User","Analyst","Consultant"]) {
      m.role=role;
      expect((await request(app()).post(url).send({})).status).toBe(403);
    }
    expect(m.writes).toBe(0);
  });
  it.each(["Domain Admin","Global Admin"])("validates %s evidence and rejects forged identity fields",async role=>{
    m.role=role;
    expect((await request(app()).post(url).send({reviewerId:"forged",decision:"release"})).status).toBe(400);
    expect(m.writes).toBe(0);
  });
  it("keeps the feature permission gate for admins",async()=>{
    m.role="Global Admin";m.allowed=false;
    expect((await request(app()).post(url).send({})).status).toBe(403);
    expect(m.writes).toBe(0);
  });
});
describe("workspace-bound protected import routes",()=>{
  it("uses identical tenant-scoped protection and search predicates for list rows and pagination totals", async () => {
    const response = await request(app()).get("/api/marketing-contacts")
      .query({subscription:"never_subscribed",importHold:"catch-all",contactView:"wix_correction_needed",
        lifecycle:"subscriber",source:"import",q:"Person",page:2});
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([]);
    expect(response.body.pagination.total).toBe(0);
    const dialect = new PgDialect();
    const queries = m.listConditions.map(condition=>dialect.sqlToQuery(condition));
    expect(queries).toHaveLength(2);
    expect(queries[0]).toEqual(queries[1]);
    expect(queries[0].params).toEqual(expect.arrayContaining(["workspace-a.test","never_subscribed","catch-all","subscriber","import","%Person%"]));
    expect(queries[0].sql).toContain("contact_import_hold_reviews");
  });
  it.each([
    "subscription=unsupported", "importHold=unsupported", "contactView=unsupported",
    "subscription=subscribed&subscription=unsubscribed",
  ])("rejects invalid list filters before querying: %s", async query => {
    const response = await request(app()).get(`/api/marketing-contacts?${query}`);
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/valid subscription/);
  });
  it("requires authentication and a reviewed preview; legacy identity-only requests cannot bypass protections",async()=>{
    expect((await request(app(false)).post("/api/marketing-contacts/import-csv/preview").send(input())).status).toBe(401);
    expect((await request(app()).post("/api/marketing-contacts/import-csv").send({contacts:[{email:"a@example.test"}]})).status).toBe(400);
    expect((await request(app()).post("/api/marketing-contacts/import-csv").send(input())).status).toBe(409);
    expect(m.writes).toBe(0);
  });
  it("previews source state and destination without writing, then imports the exact reviewed payload",async()=>{
    const server=app();
    const preview=await request(server).post("/api/marketing-contacts/import-csv/preview").send(input());
    expect(preview.status).toBe(200);expect(m.writes).toBe(0);
    expect(preview.body.tenantDomain).toBe("workspace-a.test");
    expect(preview.body.rows[0].eligibility).toBe("globally_unsubscribed");
    const result=await request(server).post("/api/marketing-contacts/import-csv").send({...input(),previewToken:preview.body.previewToken});
    expect(result.status).toBe(200);expect(result.body.created).toBe(1);
    expect(result.body.protections.unsubscribed).toBe(1);
  });
  it.each(["tenant","user","rows","mapping"])("rejects a changed %s after preview",async change=>{
    const server=app();
    const preview=await request(server).post("/api/marketing-contacts/import-csv/preview").send(input());
    const body={...input(),previewToken:preview.body.previewToken};
    if(change==="tenant")m.tenant="workspace-b.test";
    if(change==="user")m.user="different-operator";
    if(change==="rows")body.rows=[{...rows[0],"Email subscriber status":"Subscribed"}];
    if(change==="mapping")body.mapping.email="Email subscriber status";
    const response=await request(server).post("/api/marketing-contacts/import-csv").send(body);
    expect(response.status).toBe(409);expect(m.writes).toBe(0);
  });
  it("does not silently truncate uploads over the limit",async()=>{
    const response=await request(app()).post("/api/marketing-contacts/import-csv/preview")
      .send({...input(),rows:Array.from({length:1001},()=>rows[0])});
    expect(response.status).toBe(400);expect(m.writes).toBe(0);
  });
  it("reports failed and rolled-back counts when persistence fails",async()=>{
    const server=app();
    const preview=await request(server).post("/api/marketing-contacts/import-csv/preview").send(input());
    m.fail=true;
    const response=await request(server).post("/api/marketing-contacts/import-csv").send({...input(),previewToken:preview.body.previewToken});
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({created:0,updated:0,failed:1,processed:0,rolledBack:true,row:2});
  });
});
