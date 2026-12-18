import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const m = vi.hoisted(() => ({
  conn: vi.fn(), mapping: vi.fn(), token: vi.fn(), scopes: vi.fn(), gate: vi.fn(),
  execute: vi.fn(), linked: [] as any[], fetch: vi.fn(),
}));
vi.mock("../../storage", () => ({ storage: {
  getHubspotConnection: m.conn, getHubspotSubscriptionId: m.mapping,
  getTenantByDomain: vi.fn().mockResolvedValue({plan:"enterprise"}),
}}));
vi.mock("../../db", () => ({ db: {
  execute:m.execute,
  select:()=>({from:()=>({where:()=>({limit:async()=>m.linked})})}),
}}));
vi.mock("../hubspot-integration", () => ({
  getTenantAccessToken:m.token,hasHubspotEmailScopes:m.scopes,HUBSPOT_REST_HOST:"https://api.hubapi.com",
}));
vi.mock("../plan-policy",()=>({checkFeatureAccessAsync:m.gate}));
import { CONSENT_PULL_MAX, requireHubspotConsent, pushUnsubscribe, pullSubscriptionStatus } from "../hubspot-email-sync";
import { mirrorGlobalOptOut, processConsentOutbox, enqueueConsentOptOut } from "../hubspot-consent-outbox";
import { classifyEngagement, classifyEligibility } from "../hubspot-outbound-readiness";

const response = (status:number, body:any={})=>({ok:status>=200 && status<300,status,json:async()=>body});
const subscribed = {subscriptionStatuses:[{id:"newsletter",status:"SUBSCRIBED"}]};
beforeEach(()=>{
  vi.clearAllMocks();
  m.conn.mockResolvedValue({defaultSubscriptionId:"wrong-default"});
  m.mapping.mockResolvedValue("newsletter");
  m.token.mockResolvedValue({accessToken:"test-only"});
  m.scopes.mockReturnValue(true); m.gate.mockResolvedValue({allowed:true});
  m.execute.mockResolvedValue({rows:[]}); m.linked=[];
  m.fetch.mockReset().mockResolvedValue(response(200,subscribed));
  vi.stubGlobal("fetch",m.fetch);
});

describe("HubSpot-governed consent fails closed",()=>{
  it.each([null,undefined,""])("requires an explicit category (%s)",async category=>{
    await expect(requireHubspotConsent("a.test",["person@example.test"],category)).rejects.toThrow("explicit");
    expect(m.fetch).not.toHaveBeenCalled();
  });
  it("never uses a default mapping as permission",async()=>{
    m.mapping.mockResolvedValue(null);
    await expect(requireHubspotConsent("a.test",["p@e.test"],"News")).rejects.toThrow("mapping");
  });
  it.each(["disabled","scopes","token","cap"])("blocks skipped checks: %s",async reason=>{
    if(reason==="disabled")m.gate.mockResolvedValue({allowed:false});
    if(reason==="scopes")m.scopes.mockReturnValue(false);
    if(reason==="token")m.token.mockRejectedValue(new Error("unavailable"));
    const emails=reason==="cap"?Array.from({length:CONSENT_PULL_MAX+1},(_,i)=>`${i}@e.test`):["p@e.test"];
    await expect(requireHubspotConsent("a.test",emails,"News")).rejects.toThrow("blocked");
  });
  it("checks audiences above 1,000 up to the send cap and batches evidence writes",async()=>{
    const emails=Array.from({length:1200},(_,i)=>`u${i}@e.test`);
    expect(await requireHubspotConsent("a.test",emails,"News")).toEqual(new Set());
    expect(m.fetch).toHaveBeenCalledTimes(1200);
    const evidenceWrites=m.execute.mock.calls
      .map(([query])=>new PgDialect().sqlToQuery(query).sql)
      .filter(s=>s.includes("INSERT INTO hubspot_consent_evidence"));
    expect(evidenceWrites.length).toBe(3);
  });
  it("retries HubSpot 429 rate limits and still fails closed when retries are exhausted",async()=>{
    m.fetch.mockResolvedValueOnce(response(429)).mockResolvedValueOnce(response(200,subscribed));
    expect(await requireHubspotConsent("a.test",["p@e.test"],"News")).toEqual(new Set());
    expect(m.fetch).toHaveBeenCalledTimes(2);
    m.fetch.mockReset().mockResolvedValue(response(429));
    await expect(requireHubspotConsent("a.test",["p@e.test"],"News")).rejects.toThrow("incomplete");
  });
  it("refreshes an expired token on 401 mid-pull",async()=>{
    m.token.mockResolvedValueOnce({accessToken:"expired"}).mockResolvedValueOnce({accessToken:"fresh"});
    m.fetch.mockImplementation(async(_url:string,init:any)=>
      init?.headers?.Authorization==="Bearer fresh"?response(200,subscribed):response(401));
    expect(await requireHubspotConsent("a.test",["p@e.test"],"News")).toEqual(new Set());
    expect(m.token).toHaveBeenCalledTimes(2);
  });
  it("does not silently authorize a partially failed batch",async()=>{
    m.fetch.mockImplementation(async(url:string)=>url.includes("2%40e.test")?response(503):response(200,subscribed));
    await expect(requireHubspotConsent("a.test",["1@e.test","2@e.test"],"News")).rejects.toThrow("incomplete");
  });
  it("retries transient HubSpot 503 and network errors before failing closed",async()=>{
    m.fetch.mockResolvedValueOnce(response(503)).mockRejectedValueOnce(new Error("ECONNRESET")).mockResolvedValueOnce(response(200,subscribed));
    expect(await requireHubspotConsent("a.test",["p@e.test"],"News")).toEqual(new Set());
    expect(m.fetch).toHaveBeenCalledTimes(3);
  });
  it.each([response(404),response(200,{}),response(200,{subscriptionStatuses:[]}),
    response(200,{subscriptionStatuses:[{id:"newsletter",status:"NOT_SUBSCRIBED"}]})])(
    "allows non-marketing and never-opted-in contacts unless unsubscribed",async res=>{
      m.fetch.mockResolvedValue(res);
      expect(await requireHubspotConsent("a.test",["P@E.TEST"],"News")).toEqual(new Set());
    });
  it("still blocks contacts who are globally unsubscribed across all HubSpot subscriptions",async()=>{
    m.fetch.mockResolvedValue(response(200,{subscriptionStatuses:[
      {id:"other",status:"UNSUBSCRIBED"},
    ]}));
    expect(await requireHubspotConsent("a.test",["p@e.test"],"News")).toEqual(new Set(["p@e.test"]));
  });
  it("keeps category-specific unsubscribe authoritative while another category is subscribed",async()=>{
    m.fetch.mockResolvedValue(response(200,{subscriptionStatuses:[
      {id:"newsletter",status:"UNSUBSCRIBED"},{id:"other",status:"SUBSCRIBED"},
    ]}));
    expect(await requireHubspotConsent("a.test",["p@e.test"],"News")).toEqual(new Set(["p@e.test"]));
  });
  it("records tenant/category evidence but never reuses it to authorize delivery",async()=>{
    expect(await requireHubspotConsent("a.test",["P@E.TEST"],"News")).toEqual(new Set());
    const queries=m.execute.mock.calls.map(([query])=>new PgDialect().sqlToQuery(query));
    const q=queries.find(query=>query.sql.includes("INSERT INTO hubspot_consent_evidence"))!;
    expect(q.params).toContain("a.test");expect(q.params).toContain("News");
    m.fetch.mockResolvedValue(response(503));
    await expect(requireHubspotConsent("a.test",["p@e.test"],"News")).rejects.toThrow();
  });
  it("preserves standalone tenants but blocks previously linked tenants after disconnect",async()=>{
    m.conn.mockResolvedValue(null);
    expect(await requireHubspotConsent("standalone.test",["p@e.test"])).toEqual(new Set());
    m.linked=[{id:"linked"}];
    await expect(requireHubspotConsent("linked.test",["p@e.test"],"News")).rejects.toThrow("reconnect");
    expect(m.fetch).not.toHaveBeenCalled();
  });
  it("does not forget governance after disconnect even without any linked contacts",async()=>{
    m.conn.mockResolvedValue(null);
    m.execute.mockResolvedValue({rows:[{key:"hubspot_governed"}]});
    await expect(requireHubspotConsent("governed.test",["p@e.test"],"News")).rejects.toThrow("reconnect");
  });
});

describe("unsubscribe remote outcomes and durable retry",()=>{
  it.each([400,409])("never treats unclassified %s as synchronized",async code=>{
    m.fetch.mockResolvedValueOnce(response(code)).mockResolvedValueOnce(response(200,subscribed));
    expect(await pushUnsubscribe("a.test","p@e.test","newsletter")).toBe("blocked");
  });
  it("accepts a client conflict only after independent opt-out confirmation",async()=>{
    m.fetch.mockResolvedValueOnce(response(409)).mockResolvedValueOnce(response(200,{
      subscriptionStatuses:[{id:"newsletter",status:"UNSUBSCRIBED"}],
    }));
    expect(await pushUnsubscribe("a.test","p@e.test","newsletter")).toBe("ok");
  });
  it("globally opts out every portal subscription and never subscribes anything",async()=>{
    m.fetch.mockImplementation(async(url:string,opts:any)=>{
      if(url.endsWith("/definitions"))return response(200,{subscriptionDefinitions:[{id:"one"},{id:"two"}]});
      if(opts?.method==="POST")return response(200);
      return response(200,{subscriptionStatuses:[{id:"one",status:"UNSUBSCRIBED"},{id:"two",status:"UNSUBSCRIBED"}]});
    });
    await mirrorGlobalOptOut("a.test","p@e.test");
    const writes=m.fetch.mock.calls.filter(([,opts])=>opts?.method==="POST");
    expect(writes.map(([,opts])=>JSON.parse(opts.body).subscriptionId)).toEqual(["one","two"]);
    expect(writes.every(([url])=>url.endsWith("/unsubscribe"))).toBe(true);
  });
  it("fails global sync on partial definitions instead of claiming success",async()=>{
    m.fetch.mockResolvedValue(response(200,{subscriptionDefinitions:[{id:"one"}],paging:{next:{after:"more"}}}));
    await expect(mirrorGlobalOptOut("a.test","p@e.test")).rejects.toThrow("incomplete");
  });
  it("persists idempotent tenant-scoped work in the supplied transaction",async()=>{
    const tx={execute:vi.fn()};
    await enqueueConsentOptOut(tx as any,"a.test"," P@E.TEST ","News");
    const query=new PgDialect().sqlToQuery(tx.execute.mock.calls[0][0]);
    expect(query.sql).toContain("ON CONFLICT");
    expect(query.params).toEqual(["a.test","p@e.test","category","News"]);
    expect(m.execute).not.toHaveBeenCalled();
  });
  it.each([true,false])("records a durable %s remote outcome with retry classification",async success=>{
    m.execute.mockResolvedValueOnce({rows:[{id:"job",tenant_domain:"a.test",email:"p@e.test",scope:"category",category:"News",attempts:1}]})
      .mockResolvedValue({rows:[]});
    m.fetch.mockResolvedValue(response(success?200:403,success?{
      subscriptionStatuses:[{id:"newsletter",status:"UNSUBSCRIBED"}],
    }:{}));
    await processConsentOutbox();
    const query=new PgDialect().sqlToQuery(m.execute.mock.calls.at(-1)![0]);
    expect(query.sql).toContain(success?"status='synchronized'":"status='failed'");
    expect(query.params).toContain("job");
    expect(m.conn).toHaveBeenCalledWith("a.test");
  });
});

describe("permission and evidence are independent",()=>{
  const baseline={email:"p@e.test",held:false,optedOut:false,mappingReady:true,fresh:true,state:"subscribed"};
  it("recovery hold wins over subscribed consent",()=>expect(classifyEligibility({...baseline,held:true})).toBe("recovery_hold"));
  it("independent import protection wins over subscribed provider consent",()=>expect(classifyEligibility({...baseline,importHeld:true})).toBe("import_protection"));
  it("local opt-out wins over subscribed consent",()=>expect(classifyEligibility({...baseline,optedOut:true})).toBe("opted_out"));
  it("stale consent is unknown",()=>expect(classifyEligibility({...baseline,fresh:false})).toBe("unknown_permission"));
  it("missing email cannot receive delivery",()=>expect(classifyEligibility({...baseline,email:null})).toBe("missing_email"));
  it("missing delivery history stays unknown even after import",()=>{
    expect(classifyEngagement({deliveredInWindow:0})).toBe("unknown");
  });
  it("requires full evidence window AND sufficient distinct delivered messages",()=>{
    const now=Date.now(),old=new Date(now-181*86400000);
    expect(classifyEngagement({deliveredInWindow:5,firstDeliveredAt:old},180,5,now)).toBe("unengaged");
    expect(classifyEngagement({deliveredInWindow:4,firstDeliveredAt:old},180,5,now)).toBe("unknown");
    expect(classifyEngagement({deliveredInWindow:5,firstDeliveredAt:new Date(now)},180,5,now)).toBe("unknown");
    expect(classifyEngagement({deliveredInWindow:5,firstDeliveredAt:old,lastStrongAt:new Date(now)},180,5,now)).toBe("engaged");
    expect(classifyEngagement({deliveredInWindow:5,firstDeliveredAt:old},180,6,now)).toBe("unknown");
  });
});
