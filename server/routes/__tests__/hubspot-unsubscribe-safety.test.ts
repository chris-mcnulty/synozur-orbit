import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import express from "express";
import request from "supertest";
const m=vi.hoisted(()=>({
  fail:false, outboxFail:false, committed:[] as string[], staged:[] as string[], selects:0,
  governed:true, importHeld:false, contactSource:"manual" as string | null, stagedSource:"manual" as string | null,
  recipient:{id:"recipient",tenantDomain:"a.test",email:"p@e.test",sendId:"send",status:"sent",unsubscribedAt:null},
}));
vi.mock("../../db",async()=> {
  const {getTableName}=await import("drizzle-orm");
  const {PgDialect}=await import("drizzle-orm/pg-core");
  const chain=(table?:any):any=>({
    from:(t:any)=>chain(t),
    where:()=> {
      const value=m.selects++===0?[m.recipient]:[];
      return Object.assign(Promise.resolve(value),{
        returning:async()=>[{id:"changed"}],limit:async()=>value,orderBy:async()=>value,
      });
    },
    set:()=>chain(table),
    values:()=>({
      onConflictDoNothing:async()=>{if(m.fail)throw new Error("local persistence failed");m.staged.push("suppression");},
      onConflictDoUpdate:async()=>{m.staged.push("preference");},
      then:(resolve:any)=>Promise.resolve([]).then(resolve),
    }),
  });
  const tx={
    select:()=>({from:()=>({where:async()=>m.contactSource==="recovery_hold"?[{id:"held"}]:[]})}),
    insert:(t:any)=>chain(t),update:(t:any)=>({
      set:(values:any)=>({where:async()=>{
        m.staged.push("contact_optout");
        if(getTableName(t)==="marketing_contacts" && "emailOptOutSource" in values){
          const value=values.emailOptOutSource;
          if(typeof value==="string" || value===null)m.stagedSource=value;
          else {
            const query=new PgDialect().sqlToQuery(value);
            // Evaluate the emitted CASE for this fixture. A plain source
            // replacement reproduces the original chained-resubscribe bug.
            const preservesHold=query.sql.includes("CASE WHEN") && query.sql.includes("'recovery_hold'")
              && query.sql.includes('THEN "marketing_contacts"."email_opt_out_source"');
            m.stagedSource=preservesHold && m.contactSource==="recovery_hold" ? m.contactSource : query.params[0] as string;
          }
        }
      }}),
    }),
    execute:async()=>{if(m.outboxFail)throw new Error("outbox failed");m.staged.push("outbox");},
  };
  return {db:{
    select:()=>chain(),insert:(t:any)=>chain(t),update:(t:any)=>chain(t),
    transaction:async(fn:any)=>{
      m.staged=[];m.stagedSource=m.contactSource;await fn(tx);
      m.committed.push(...m.staged);m.contactSource=m.stagedSource;
    },
  }};
});
vi.mock("../../storage",()=>({storage:{getTenantByDomain:async()=>({
  name:"Example Sender",primaryColor:"#174A2E",secondaryColor:"#717478",logoUrl:null,
})}}));
vi.mock("../../context",()=>({getRequestContext:vi.fn()}));
vi.mock("../../services/hubspot-email-sync",()=>({isHubspotGoverned:async()=>m.governed}));
vi.mock("../../services/contact-import-protection-service",()=>({
  importedDeliveryBlocks:async (_tenant:string,emails:string[])=>new Set(m.importHeld?emails:[]),
}));
vi.mock("../../services/email-campaign-sender",()=>({
  dispatchEmailSend:vi.fn(),previewListDeliverability:vi.fn(),
  verifyUnsubscribeToken:()=>({sendId:"send",email:"p@e.test"}),verifySendGridWebhook:()=>({ok:true}),
}));
vi.mock("../../services/marketing-publish-worker",()=>({publishPostNow:vi.fn()}));
vi.mock("../../services/hubspot-timeline",()=>({pushEmailTimelineEvent:vi.fn()}));
vi.mock("../../services/hubspot-integration",()=>({}));
vi.mock("../../services/plan-policy",()=>({checkFeatureAccessAsync:vi.fn()}));
import {registerMarketingDeliveryPublicRoutes} from "../marketing-delivery";

function app(){
  const server=express();server.use(express.urlencoded({extended:false}));server.use(express.json());
  registerMarketingDeliveryPublicRoutes(server);return server;
}
beforeEach(()=>{
  m.fail=false;m.outboxFail=false;m.selects=0;m.committed=[];m.staged=[];m.recipient.status="sent";
  m.governed=true;m.importHeld=false;m.contactSource="manual";m.stagedSource="manual";
});
afterEach(()=>vi.unstubAllEnvs());
describe("public recipient pages",()=>{
  it("loads sender branding and a useful empty state without exposing setup language",async()=>{
    const response=await request(app()).get("/p/token");
    expect(response.status).toBe(200);
    expect(response.text).toContain("Example Sender");
    expect(response.text).toContain("--brand-primary: #174a2e");
    expect(response.text).not.toContain("No subscription categories");
    expect(response.text).toContain('href="/u/token"');
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
  });
  it("brands unsubscribe confirmation without performing an opt-out on GET",async()=>{
    const response=await request(app()).get("/u/token");
    expect(response.status).toBe(200);
    expect(response.text).toContain("Example Sender");
    expect(response.text).toContain('action="/u/token"');
    expect(m.committed).toEqual([]);
  });
  it.each(["get","post"] as const)("upgrades production HTTP %s without touching preferences",async method=>{
    vi.stubEnv("NODE_ENV","production");
    vi.stubEnv("PUBLIC_APP_URL","https://sender.example");
    const server=request(app());
    const response=await server[method]("/p/token").set("X-Forwarded-Proto","http");
    expect(response.status).toBe(307);
    expect(response.headers.location).toBe("https://sender.example/p/token");
    expect(m.selects).toBe(0);
    expect(m.committed).toEqual([]);
  });
  it("does not redirect an HTTPS request behind the production proxy",async()=>{
    vi.stubEnv("NODE_ENV","production");
    const response=await request(app()).get("/p/token").set("X-Forwarded-Proto","https");
    expect(response.status).toBe(200);
    expect(response.text).toContain("Example Sender");
  });
});
describe("unsubscribe confirmation depends on atomic local persistence",()=>{
  it("commits contact suppression and outbox before showing success",async()=>{
    const response=await request(app()).post("/u/token");
    expect(response.status).toBe(200);
    expect(m.committed).toEqual(expect.arrayContaining(["suppression","contact_optout","outbox"]));
    expect(response.text).toMatch(/You(?:'|&#39;)re unsubscribed/);
    expect(m.contactSource).toBe("public_unsub");
  });
  it.each(["local","outbox"])("does not confirm after %s persistence fails",async failure=>{
    m.fail=failure==="local";m.outboxFail=failure==="outbox";
    const response=await request(app()).post("/u/token");
    expect(response.status).toBe(503);
    expect(response.text).not.toMatch(/You(?:'|&#39;)re unsubscribed/);
    expect(m.committed).toEqual([]);
  });
  it("repairs suppression even for a recipient previously stamped unsubscribed",async()=>{
    m.recipient.status="unsubscribed";
    const response=await request(app()).post("/u/token");
    expect(response.status).toBe(200);
    expect(m.committed).toContain("suppression");expect(m.committed).toContain("outbox");
  });
  it("cannot clear a governed global opt-out through resubscribe-all",async()=>{
    const response=await request(app()).post("/p/token").send({action:"resubscribe_all"});
    expect(response.status).toBe(409);expect(m.committed).toEqual([]);
  });
  it.each([true,false])("cannot release an import hold through preferences, governed=%s", async governed => {
    m.importHeld=true;m.governed=governed;
    for (const body of [{action:"resubscribe_all"},{optedin_news:"on"}]) {
      m.selects=0;
      const response=await request(app()).post("/p/token").send(body);
      expect(response.status).toBe(409);expect(response.text).toContain("separate review");
      expect(m.committed).toEqual([]);
    }
  });
  it("asks the signed webhook provider to retry rather than acknowledging a lost opt-out",async()=>{
    m.fail=true;
    const response=await request(app()).post("/api/webhooks/sendgrid")
      .send([{event:"unsubscribe",email:"p@e.test",orbit_unsub_token:"token"}]);
    expect(response.status).toBe(503);expect(m.committed).toEqual([]);
  });
  describe.each([true,false])("recovery hold with HubSpot governance %s",governed=>{
    it.each(["one-click","preferences","webhook"])("preserves hold through %s then denies resubscription",async path=>{
      m.governed=governed;m.contactSource="recovery_hold";
      const server=app();
      const unsub=path==="one-click"?await request(server).post("/u/token")
        :path==="preferences"?await request(server).post("/p/token").send({action:"unsubscribe"})
        :await request(server).post("/api/webhooks/sendgrid").send([
          {event:"unsubscribe",email:"p@e.test",orbit_unsub_token:"token"},
        ]);
      expect(unsub.status).toBe(200);
      expect(m.committed).toContain("suppression");
      expect(m.contactSource).toBe("recovery_hold");
      if(governed)expect(m.committed).toContain("outbox");
      const before=m.committed.length;
      m.selects=0;
      const resub=await request(server).post("/p/token").send({action:"resubscribe_all"});
      expect(resub.status).toBe(409);
      expect(m.contactSource).toBe("recovery_hold");expect(m.committed.length).toBe(before);
    });
  });
});
