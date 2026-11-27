import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
const m=vi.hoisted(()=>({db:null as any}));
vi.mock("../../db",()=>({db:{
  select:(...args:any[])=>m.db.select(...args),
  update:(...args:any[])=>m.db.update(...args),
}}));
vi.mock("../../context",()=>({getRequestContext:async (req:any)=>{
  if(req.headers["x-context-denied"]) throw Object.assign(new Error("Access denied"),{status:403});
  return {tenantDomain:req.headers["x-test-tenant"] ?? "a.test",userRole:req.headers["x-test-role"] ?? "Domain Admin"};
}}));
import { registerWritingPerspectiveRoutes } from "../../routes/writing-perspective";
import { loadBrandWritingPerspective, resolveTenantWritingPerspective } from "../writing-perspective";

const client=new pg.Client({connectionString:process.env.DATABASE_URL});
// Every relation lives in pg_temp. No real workspace settings are changed.
describe.skipIf(!process.env.DATABASE_URL)("brand perspective persistence and routes in real PostgreSQL",()=>{
  const app=express();
  app.use(express.json());
  app.use((req:any,_res,next)=>{req.session=req.headers["x-test-anonymous"] ? {} : {userId:"reviewer"};next();});
  registerWritingPerspectiveRoutes(app);
  beforeAll(async()=>{
    await client.connect();m.db=drizzle(client);
    await client.query(`CREATE TEMP TABLE tenants(id text,domain text UNIQUE,name text,updated_at timestamptz);
      CREATE TEMP TABLE social_account_voice_profiles(id text,person text,author_perspective text);
      INSERT INTO pg_temp.social_account_voice_profiles VALUES('existing','first','individual');`);
    const migration=readFileSync("migrations/0114_brand_writing_perspective.sql","utf8")
      .replaceAll("ALTER TABLE tenants","ALTER TABLE pg_temp.tenants")
      .replaceAll("ALTER TABLE social_account_voice_profiles","ALTER TABLE pg_temp.social_account_voice_profiles");
    await client.query(migration);
    // A second pass is safe, like startup retry after a partial deploy.
    await client.query(migration);
  });
  afterAll(async()=>{await client.end();});
  beforeEach(async()=>{
    await client.query(`TRUNCATE pg_temp.tenants;
      INSERT INTO pg_temp.tenants(id,domain,name,writing_perspective)
      VALUES('a','a.test','Artist workspace','first_person_individual'),('b','b.test','Company workspace','third_person')`);
  });
  it("keeps saved social-account choices explicit through migration",async()=>{
    expect((await client.query("SELECT * FROM pg_temp.social_account_voice_profiles")).rows)
      .toEqual([{id:"existing",person:"first",author_perspective:"individual",use_brand_writing_perspective:false}]);
  });
  it("resolves different brand defaults without mixing tenants or inferring from source names",async()=>{
    expect(await loadBrandWritingPerspective("a.test")).toBe("first_person_individual");
    expect(await loadBrandWritingPerspective("b.test")).toBe("third_person");
    expect(await loadBrandWritingPerspective("unknown.test")).toBeNull();
    expect(await resolveTenantWritingPerspective("a.test","first_person_company")).toBe("first_person_company");
    expect(await resolveTenantWritingPerspective("a.test","brand_default",{person:"third",authorPerspective:"brand"})).toBe("third_person");
    expect(await resolveTenantWritingPerspective("a.test",undefined,{person:"third",authorPerspective:"brand",useBrandWritingPerspective:true})).toBe("first_person_individual");
  });
  it("reads only the active workspace and only the public settings fields",async()=>{
    const result=await request(app).get("/api/marketing/writing-perspective").set("x-test-tenant","b.test");
    expect(result.status).toBe(200);
    expect(result.body).toEqual({writingPerspective:"third_person",brandName:"Company workspace",canEdit:true});
  });
  it("saves only the active workspace and persists the chosen default",async()=>{
    const result=await request(app).put("/api/marketing/writing-perspective")
      .send({writingPerspective:"first_person_company"});
    expect(result.status).toBe(200);
    expect(result.body.writingPerspective).toBe("first_person_company");
    expect(await loadBrandWritingPerspective("a.test")).toBe("first_person_company");
    expect(await loadBrandWritingPerspective("b.test")).toBe("third_person");
  });
  it("allows clearing a default without changing existing profiles",async()=>{
    const result=await request(app).put("/api/marketing/writing-perspective").send({writingPerspective:null});
    expect(result.status).toBe(200);
    expect(await loadBrandWritingPerspective("a.test")).toBeNull();
    expect((await client.query("SELECT use_brand_writing_perspective FROM pg_temp.social_account_voice_profiles")).rows[0].use_brand_writing_perspective).toBe(false);
  });
  it.each(["Standard User","Analyst","Consultant"])("makes the setting read-only for %s",async role=>{
    const read=await request(app).get("/api/marketing/writing-perspective").set("x-test-role",role);
    expect(read.status).toBe(200);expect(read.body.canEdit).toBe(false);
    const write=await request(app).put("/api/marketing/writing-perspective").set("x-test-role",role)
      .send({writingPerspective:"third_person"});
    expect(write.status).toBe(403);
    expect(await loadBrandWritingPerspective("a.test")).toBe("first_person_individual");
  });
  it.each([
    {},{writingPerspective:"first"},{writingPerspective:"brand_default"},
    {writingPerspective:"third_person",tenantDomain:"b.test"},{writingPerspective:"third_person",person:"first"},
  ])("rejects malformed or cross-tenant setting input %j",async body=>{
    expect((await request(app).put("/api/marketing/writing-perspective").send(body)).status).toBe(400);
    expect(await loadBrandWritingPerspective("a.test")).toBe("first_person_individual");
  });
  it("rejects anonymous requests before reading or writing",async()=>{
    expect((await request(app).get("/api/marketing/writing-perspective").set("x-test-anonymous","1")).status).toBe(401);
    expect((await request(app).put("/api/marketing/writing-perspective").set("x-test-anonymous","1").send({writingPerspective:null})).status).toBe(401);
  });
  it("preserves context authorization failures and does not fall back to the home workspace",async()=>{
    expect((await request(app).get("/api/marketing/writing-perspective").set("x-context-denied","1")).status).toBe(403);
    expect((await request(app).put("/api/marketing/writing-perspective").set("x-context-denied","1").send({writingPerspective:null})).status).toBe(403);
    expect(await loadBrandWritingPerspective("a.test")).toBe("first_person_individual");
  });
  it("returns not found for an unavailable active workspace",async()=>{
    expect((await request(app).get("/api/marketing/writing-perspective").set("x-test-tenant","missing.test")).status).toBe(404);
    expect((await request(app).put("/api/marketing/writing-perspective").set("x-test-tenant","missing.test").send({writingPerspective:null})).status).toBe(404);
  });
});
