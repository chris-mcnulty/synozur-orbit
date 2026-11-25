import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
const m=vi.hoisted(()=>({tenant:"workspace-a.test",user:"operator",role:"Standard User",allowed:true,fail:false,writes:0}));
vi.mock("../../db",()=>({db:{
  execute:async()=>({rows:[]}),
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
beforeEach(()=>{m.tenant="workspace-a.test";m.user="operator";m.role="Standard User";m.allowed=true;m.fail=false;m.writes=0;});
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
