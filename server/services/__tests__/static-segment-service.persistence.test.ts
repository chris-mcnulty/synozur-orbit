import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { marketingSegments } from "@shared/schema";

const state = vi.hoisted(() => ({ db: null as any }));
vi.mock("../../db", () => ({ get db() { return state.db; } }));
import { editStaticSegmentMembers, freezeSegment } from "../static-segment-service";
import { refreshSegmentMembership } from "../segment-evaluation-service";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
describe.skipIf(!process.env.DATABASE_URL)("static audiences in PostgreSQL", () => {
  beforeAll(async () => {
    await client.connect();
    state.db = drizzle(client);
    // Connection-local fixtures. No saved contacts, sends, or audiences are changed.
    await client.query(`
      CREATE TEMP TABLE marketing_segments (LIKE public.marketing_segments INCLUDING DEFAULTS);
      CREATE TEMP TABLE marketing_contacts (LIKE public.marketing_contacts INCLUDING DEFAULTS);
      CREATE TEMP TABLE marketing_segment_members (LIKE public.marketing_segment_members INCLUDING DEFAULTS);
      ALTER TABLE pg_temp.marketing_segment_members ADD PRIMARY KEY(segment_id,contact_id);
      CREATE TEMP TABLE audience_contact_exclusions (tenant_domain text,audience_type text,audience_id text,contact_id text);
    `);
  });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => {
    await client.query(`TRUNCATE pg_temp.marketing_segment_members,pg_temp.marketing_contacts,pg_temp.marketing_segments;
      INSERT INTO pg_temp.marketing_contacts (id,tenant_domain,email) VALUES
        ('c1','a.test','one@synozur.test'),('c2','a.test','two@yahoo.test'),('foreign','b.test','other@example.test');
      INSERT INTO pg_temp.marketing_segments (id,tenant_domain,name,source,created_by,rule_json) VALUES
        ('dynamic','a.test','Dynamic','rules','test-user','{"logic":"AND","conditions":[]}'),
        ('static','a.test','Static','static','test-user','{}'),
        ('mirror','a.test','CRM','hubspot_list','test-user','{}'),
        ('foreign','b.test','Foreign','static','test-user','{}');
      INSERT INTO pg_temp.marketing_segment_members (segment_id,contact_id,tenant_domain) VALUES
        ('dynamic','c1','a.test'),('static','c1','a.test');
    `);
  });
  async function members(segment = "static") {
    const result = await client.query("SELECT contact_id FROM pg_temp.marketing_segment_members WHERE segment_id=$1 ORDER BY contact_id", [segment]);
    return result.rows.map(row => row.contact_id);
  }
  it("freezes the current saved membership and disables future scheduled refresh", async () => {
    const result = await freezeSegment("a.test", "dynamic");
    expect(result.source).toBe("static");
    expect(result.memberCount).toBe(1);
    expect(result.refreshIntervalMinutes).toBe(0);
    expect(await members("dynamic")).toEqual(["c1"]);
  });
  it("adds cross-domain contacts idempotently without changing contact records", async () => {
    expect(await editStaticSegmentMembers("a.test", "static", ["c1", "c2"], "add")).toEqual({ memberCount: 2 });
    expect(await editStaticSegmentMembers("a.test", "static", ["c2"], "add")).toEqual({ memberCount: 2 });
    expect(await members()).toEqual(["c1", "c2"]);
    expect((await client.query("SELECT count(*)::int AS n FROM pg_temp.marketing_contacts")).rows[0].n).toBe(3);
  });
  it("removes membership only, preserving contacts and other segments", async () => {
    expect(await editStaticSegmentMembers("a.test", "static", ["c1"], "remove")).toEqual({ memberCount: 0 });
    expect(await members()).toEqual([]);
    expect(await members("dynamic")).toEqual(["c1"]);
    expect((await client.query("SELECT count(*)::int AS n FROM pg_temp.marketing_contacts WHERE id='c1'")).rows[0].n).toBe(1);
  });
  it("rejects cross-tenant and partially valid additions without partial writes", async () => {
    await expect(editStaticSegmentMembers("a.test", "foreign", ["c1"], "add")).rejects.toMatchObject({ status: 404 });
    await expect(editStaticSegmentMembers("a.test", "static", ["c2", "foreign"], "add")).rejects.toMatchObject({ status: 400 });
    expect(await members()).toEqual(["c1"]);
  });
  it("rejects edits to dynamic and mirrored membership and cannot freeze a mirror", async () => {
    await expect(editStaticSegmentMembers("a.test", "dynamic", ["c2"], "add")).rejects.toMatchObject({ status: 409 });
    await expect(editStaticSegmentMembers("a.test", "mirror", ["c1"], "remove")).rejects.toMatchObject({ status: 409 });
    await expect(freezeSegment("a.test", "mirror")).rejects.toMatchObject({ status: 409 });
  });
  it("ignores a stale dynamic refresh after freeze and manual removal", async () => {
    const [stale] = await state.db.select().from(marketingSegments).where(eq(marketingSegments.id, "dynamic"));
    await freezeSegment("a.test", "dynamic");
    await editStaticSegmentMembers("a.test", "dynamic", ["c1"], "remove");
    expect(await refreshSegmentMembership(stale)).toBe(0);
    expect(await members("dynamic")).toEqual([]);
  });
  it("does not rule-evaluate a static audience even when old rules are retained", async () => {
    const [segment] = await state.db.select().from(marketingSegments).where(eq(marketingSegments.id, "static"));
    expect(await refreshSegmentMembership(segment)).toBe(1);
    expect(await members()).toEqual(["c1"]);
  });
});
