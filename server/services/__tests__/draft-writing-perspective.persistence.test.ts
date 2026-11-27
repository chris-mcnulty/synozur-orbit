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
  return {
    tenantDomain:req.headers["x-test-tenant"] ?? "a.test",
    marketId:req.headers["x-test-market"] ?? "m1",
    isDefaultMarket:req.headers["x-test-default-market"] === "1",
  };
}}));
vi.mock("../../routes/helpers",()=>({guardFeature:async (req:any,res:any)=>{
  if(!req.session.userId){res.status(401).json({error:"Not authenticated"});return false;}
  if(req.headers["x-feature-denied"]){res.status(403).json({error:"Upgrade required"});return false;}
  return true;
}}));
import { registerDraftWritingPerspectiveRoutes } from "../../routes/draft-writing-perspective";
import { resolveTenantWritingPerspective } from "../writing-perspective";

const client=new pg.Client({connectionString:process.env.DATABASE_URL});
const TABLES=["content_assets","generated_posts","generated_emails"];
// Every relation lives in pg_temp. No real drafts are changed.
describe.skipIf(!process.env.DATABASE_URL)("saved per-draft writing perspective in real PostgreSQL",()=>{
  const app=express();
  app.use(express.json());
  app.use((req:any,_res,next)=>{req.session=req.headers["x-test-anonymous"] ? {} : {userId:"editor"};next();});
  registerDraftWritingPerspectiveRoutes(app);
  const row=async(table:string,id:string)=>
    (await client.query(`SELECT * FROM pg_temp.${table} WHERE id=$1`,[id])).rows[0];
  beforeAll(async()=>{
    await client.connect();m.db=drizzle(client);
    await client.query(`
      CREATE TEMP TABLE content_assets(id text PRIMARY KEY,tenant_domain text,market_id text,ai_summary text,updated_at timestamptz);
      CREATE TEMP TABLE generated_posts(id text PRIMARY KEY,tenant_domain text,content text,updated_at timestamptz);
      CREATE TEMP TABLE generated_emails(id text PRIMARY KEY,tenant_domain text,market_id text,subject text,updated_at timestamptz);`);
    let migration=readFileSync("migrations/0115_draft_writing_perspective.sql","utf8");
    for(const t of TABLES){
      migration=migration.replaceAll(`ALTER TABLE ${t} `,`ALTER TABLE pg_temp.${t} `)
        .replaceAll(`'${t}'::regclass`,`'pg_temp.${t}'::regclass`);
    }
    await client.query(migration);
    await client.query(migration); // idempotent on retry
  });
  afterAll(async()=>{await client.end();});
  beforeEach(async()=>{
    await client.query(`TRUNCATE pg_temp.content_assets,pg_temp.generated_posts,pg_temp.generated_emails;
      INSERT INTO pg_temp.content_assets VALUES
        ('asset-a','a.test','m1','Original summary','2026-01-01'),
        ('asset-null','a.test',NULL,'Legacy','2026-01-01'),
        ('asset-b','b.test','m1','Other tenant','2026-01-01'),
        ('asset-m2','a.test','m2','Other market','2026-01-01');
      INSERT INTO pg_temp.generated_posts VALUES
        ('post-a','a.test','Original post','2026-01-01'),('post-b','b.test','Other','2026-01-01');
      INSERT INTO pg_temp.generated_emails VALUES
        ('email-a','a.test','m1','Original subject','2026-01-01'),('email-m2','a.test','m2','Other market','2026-01-01');`);
  });

  it("leaves existing drafts inheriting after migration",async()=>{
    for(const t of TABLES){
      const rows=(await client.query(`SELECT writing_perspective FROM pg_temp.${t}`)).rows;
      expect(rows.every(r=>r.writing_perspective===null)).toBe(true);
    }
    await expect(client.query(`UPDATE pg_temp.generated_posts SET writing_perspective='first'`)).rejects.toThrow();
  });

  it.each([["asset","asset-a","content_assets"],["post","post-a","generated_posts"],["email","email-a","generated_emails"]])(
    "saves, reads back and clears a %s choice without rewriting content",async(kind,id,table)=>{
      const before=await row(table,id);
      const saved=await request(app).put(`/api/marketing/drafts/${kind}/${id}/writing-perspective`)
        .send({writingPerspective:"third_person"});
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual({writingPerspective:"third_person"});
      expect((await request(app).get(`/api/marketing/drafts/${kind}/${id}/writing-perspective`)).body)
        .toEqual({writingPerspective:"third_person"});
      const after=await row(table,id);
      expect({...after,writing_perspective:null}).toEqual({...before,writing_perspective:null});

      const cleared=await request(app).put(`/api/marketing/drafts/${kind}/${id}/writing-perspective`)
        .send({writingPerspective:null});
      expect(cleared.status).toBe(200);
      expect((await row(table,id)).writing_perspective).toBeNull();
    });

  it("enforces tenant and market scope on reads and writes",async()=>{
    const cases:[string,string,Record<string,string>][]=[
      ["asset","asset-b",{}],["asset","asset-m2",{}],["post","post-b",{}],["email","email-m2",{}],
      ["asset","asset-a",{"x-test-tenant":"b.test"}],["email","email-a",{"x-test-market":"m2"}],
      ["asset","asset-null",{}],
    ];
    for(const [kind,id,headers] of cases){
      const read=await request(app).get(`/api/marketing/drafts/${kind}/${id}/writing-perspective`).set(headers);
      expect(read.status).toBe(404);
      const write=await request(app).put(`/api/marketing/drafts/${kind}/${id}/writing-perspective`).set(headers)
        .send({writingPerspective:"first_person_company"});
      expect(write.status).toBe(404);
    }
    for(const t of TABLES){
      expect((await client.query(`SELECT count(*)::int n FROM pg_temp.${t} WHERE writing_perspective IS NOT NULL`)).rows[0].n).toBe(0);
    }
  });

  it("lets the default market reach legacy assets with no market",async()=>{
    const write=await request(app).put("/api/marketing/drafts/asset/asset-null/writing-perspective")
      .set("x-test-default-market","1").send({writingPerspective:"first_person_individual"});
    expect(write.status).toBe(200);
  });

  it.each([
    {},{writingPerspective:"brand_default"},{writingPerspective:"first"},
    {writingPerspective:"third_person",tenantDomain:"b.test"},
  ])("rejects malformed input %j",async body=>{
    expect((await request(app).put("/api/marketing/drafts/post/post-a/writing-perspective").send(body)).status).toBe(400);
    expect((await row("generated_posts","post-a")).writing_perspective).toBeNull();
  });

  it("rejects unknown kinds, anonymous users, gated features and denied contexts",async()=>{
    expect((await request(app).get("/api/marketing/drafts/brief/x/writing-perspective")).status).toBe(404);
    expect((await request(app).get("/api/marketing/drafts/post/post-a/writing-perspective").set("x-test-anonymous","1")).status).toBe(401);
    expect((await request(app).put("/api/marketing/drafts/post/post-a/writing-perspective").set("x-feature-denied","1").send({writingPerspective:null})).status).toBe(403);
    expect((await request(app).put("/api/marketing/drafts/post/post-a/writing-perspective").set("x-context-denied","1").send({writingPerspective:"third_person"})).status).toBe(403);
    expect((await row("generated_posts","post-a")).writing_perspective).toBeNull();
  });

  it("resolves explicit generation choice > saved draft > account > brand",async()=>{
    const account={person:"third",authorPerspective:"brand"};
    expect(await resolveTenantWritingPerspective("a.test","first_person_company",account,"first_person_individual")).toBe("first_person_company");
    expect(await resolveTenantWritingPerspective("a.test","brand_default",account,"first_person_individual")).toBe("first_person_individual");
    expect(await resolveTenantWritingPerspective("a.test",undefined,account,null)).toBe("third_person");
  });
});
