import {beforeEach,describe,expect,it,vi} from "vitest";
import express from "express";
import request from "supertest";
import {PgDialect} from "drizzle-orm/pg-core";
const m=vi.hoisted(()=>({execute:vi.fn(),role:"Domain Admin",consent:vi.fn()}));
vi.mock("../../db",()=>({db:{execute:m.execute}}));
vi.mock("../../context",()=>({getRequestContext:async()=>({tenantDomain:"active.test",userId:"user"})}));
vi.mock("../../storage",()=>({storage:{
  getUser:async()=>({role:m.role}),getTenantByDomain:async()=>({plan:"enterprise"}),
}}));
vi.mock("../../services/plan-policy",()=>({checkFeatureAccessAsync:async()=>({allowed:true})}));
vi.mock("../../services/hubspot-email-sync",()=>({requireHubspotConsent:m.consent}));
vi.mock("../../services/hubspot-outbound-readiness",()=>({
  getOutboundReadiness:vi.fn(),ROLLOUT_CHECKS:[["sender_auth","Verify sender"]],
}));
import {registerHubspotOutboundReadiness} from "../hubspot-outbound-readiness";
function app(signedIn=true){
  const server=express();server.use(express.json());
  server.use((req,_res,next)=>{(req as any).session=signedIn?{userId:"user"}:{};next();});
  registerHubspotOutboundReadiness(server);return server;
}
beforeEach(()=>{vi.clearAllMocks();m.role="Domain Admin";m.execute.mockResolvedValue({rows:[]});});
describe("readiness authorization and tenant isolation",()=>{
  it("rejects unauthenticated readiness access",async()=>{
    expect((await request(app(false)).get("/api/marketing-contacts/outbound-readiness")).status).toBe(401);
  });
  it.each(["/retry/other-tenant-job","/check-consent"])("requires admin for %s",async path=>{
    m.role="Standard User";
    expect((await request(app()).post(`/api/marketing-contacts/outbound-readiness${path}`).send({category:"News"})).status).toBe(403);
    expect(m.execute).not.toHaveBeenCalled();
  });
  it("cannot retry an outbox job outside the active tenant",async()=>{
    const result=await request(app()).post("/api/marketing-contacts/outbound-readiness/retry/foreign-job");
    expect(result.status).toBe(404);
    const query=new PgDialect().sqlToQuery(m.execute.mock.calls[0][0]);
    expect(query.sql).toContain("tenant_domain=");
    expect(query.params).toContain("active.test");
    expect(query.params).toContain("foreign-job");
  });
  it("cannot mark a checklist item verified without written evidence",async()=>{
    const result=await request(app()).patch("/api/marketing-contacts/outbound-readiness/checklist")
      .send({key:"sender_auth",verified:true,evidence:" "});
    expect(result.status).toBe(400);expect(m.execute).not.toHaveBeenCalled();
  });
  it("records checklist evidence against active tenant and authenticated verifier",async()=>{
    const result=await request(app()).patch("/api/marketing-contacts/outbound-readiness/checklist")
      .send({key:"sender_auth",verified:true,evidence:"Internal verification reference",tenantDomain:"foreign.test"});
    expect(result.status).toBe(200);
    const query=new PgDialect().sqlToQuery(m.execute.mock.calls[0][0]);
    expect(query.params).toContain("active.test");expect(query.params).not.toContain("foreign.test");
    expect(query.params).toContain("user");
  });
  it("passes only active-tenant contacts and chosen category to consent checks",async()=>{
    m.execute.mockResolvedValue({rows:[{email:"p@e.test"}]});
    expect((await request(app()).post("/api/marketing-contacts/outbound-readiness/check-consent")
      .send({category:"News",tenantDomain:"foreign.test"})).status).toBe(200);
    expect(m.consent).toHaveBeenCalledWith("active.test",["p@e.test"],"News");
    const query=new PgDialect().sqlToQuery(m.execute.mock.calls[0][0]);
    expect(query.params).toEqual(["active.test"]);
  });
  it("supports a small diagnostic selection without checking the whole imported population",async()=>{
    m.execute.mockResolvedValue({rows:[{email:"pilot@e.test"}]});
    const response=await request(app()).post("/api/marketing-contacts/outbound-readiness/check-consent")
      .send({category:"News",contactIds:["pilot-contact"]});
    expect(response.status).toBe(200);expect(response.body.checked).toBe(1);
    expect(m.consent).toHaveBeenCalledWith("active.test",["pilot@e.test"],"News");
    const query=new PgDialect().sqlToQuery(m.execute.mock.calls[0][0]);
    expect(query.params).toEqual(["active.test","pilot-contact"]);
    expect(query.sql).toContain("AND id IN");
  });
  it("does not widen an empty or foreign diagnostic selection to all contacts",async()=>{
    expect((await request(app()).post("/api/marketing-contacts/outbound-readiness/check-consent")
      .send({category:"News",contactIds:[]})).status).toBe(400);
    expect((await request(app()).post("/api/marketing-contacts/outbound-readiness/check-consent")
      .send({category:"News",contactIds:["foreign"]})).status).toBe(404);
    expect(m.consent).not.toHaveBeenCalled();
  });
});
