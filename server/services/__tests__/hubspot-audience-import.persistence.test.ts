import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
const state = vi.hoisted(() => ({ db: null as any, members: vi.fn(), sources: vi.fn(), enqueue: vi.fn() }));
vi.mock("../../db", () => ({ get db() { return state.db; } }));
vi.mock("../hubspot-list-reader", () => ({
  browseHubspotSegments: state.sources, readHubspotSegmentMembers: state.members,
  canonicalHubspotListId: async (_tenant: string, id: string) => id,
}));
vi.mock("../hubspot-integration", () => ({ listAllContactsFromHubspotList: vi.fn(() => { throw new Error("Live CRM access forbidden in verification"); }) }));
vi.mock("../job-queue", () => ({ enqueue: state.enqueue }));
vi.mock("../../storage", () => ({ storage: { getUser: async () => ({ id: "operator", name: "Trusted operator" }) } }));
import {
  createHubspotAudienceImport, getHubspotAudienceImport, recoverHubspotAudienceImports,
  retryHubspotAudienceImport, runHubspotAudienceImport,
} from "../hubspot-audience-import-service";
import { editStaticSegmentMembers } from "../static-segment-service";
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
let sequence = 0;
const input = (mode: "copy" | "mirror" = "copy") => ({
  tenantDomain: "fixture.test", marketId: "origin-only", createdBy: "operator", requestKey: `request-${++sequence}`,
  listId: "v3:12", mode, name: "Editable copy",
});
async function rows(table: string) {
  return (await client.query(`select * from pg_temp.${table}`)).rows;
}

describe.skipIf(!process.env.DATABASE_URL)("HubSpot audience imports in isolated PostgreSQL fixtures", () => {
  beforeAll(async () => {
    if (process.env.NODE_ENV === "production") throw new Error("Production imports are forbidden in verification.");
    await client.connect(); state.db = drizzle(client);
    await client.query(`
      CREATE TEMP TABLE users (LIKE public.users INCLUDING ALL);
      CREATE TEMP TABLE marketing_segments (LIKE public.marketing_segments INCLUDING ALL);
      CREATE TEMP TABLE marketing_contacts (LIKE public.marketing_contacts INCLUDING ALL);
      CREATE TEMP TABLE marketing_segment_members (LIKE public.marketing_segment_members INCLUDING ALL);
      CREATE TEMP TABLE contact_change_history (LIKE public.contact_change_history INCLUDING ALL);
      CREATE TEMP TABLE audience_contact_exclusions (LIKE public.audience_contact_exclusions INCLUDING ALL);
      CREATE TEMP TABLE email_suppressions (LIKE public.email_suppressions INCLUDING ALL);
      CREATE TEMP TABLE email_subscription_preferences (LIKE public.email_subscription_preferences INCLUDING ALL);
      CREATE TRIGGER contact_segment_history AFTER INSERT OR DELETE ON pg_temp.marketing_segment_members
        FOR EACH ROW EXECUTE FUNCTION public.record_contact_change();
    `);
    // The new migration is tested against temporary, connection-local destinations only.
    const migration = readFileSync("migrations/0121_hubspot_audience_imports.sql", "utf8")
      .replace("CREATE TABLE IF NOT EXISTS hubspot_audience_imports", "CREATE TEMP TABLE hubspot_audience_imports");
    await client.query(migration);
  });
  afterAll(async () => { await client.end(); });
  beforeEach(async () => {
    vi.clearAllMocks();
    state.enqueue.mockResolvedValue(undefined);
    state.sources.mockResolvedValue([{ listId: "v3:12", name: "HubSpot source", memberCount: 3 }]);
    state.members.mockResolvedValue([
      { hubspotContactId: "hs-new", email: "new@fixture.test", firstName: "New" },
      { hubspotContactId: "hs-existing", email: "held@fixture.test", firstName: "Existing" },
      { hubspotContactId: "hs-no-email", email: null, firstName: "No email" },
    ]);
    await client.query(`
      TRUNCATE pg_temp.hubspot_audience_imports,pg_temp.marketing_segment_members,pg_temp.marketing_segments,
        pg_temp.marketing_contacts,pg_temp.contact_change_history,pg_temp.audience_contact_exclusions,
        pg_temp.email_suppressions,pg_temp.email_subscription_preferences,pg_temp.users CASCADE;
      INSERT INTO pg_temp.users (id,email,password,name,company,avatar) VALUES ('operator','fixture@fixture.test','not-a-password','Trusted operator','Fixture','');
      INSERT INTO pg_temp.marketing_contacts (id,tenant_domain,email,hubspot_contact_id,email_opt_out,email_opt_out_source)
        VALUES ('existing','fixture.test','held@fixture.test','hs-existing',true,'manual');
      INSERT INTO pg_temp.email_suppressions (tenant_domain,email,reason) VALUES ('fixture.test','held@fixture.test','bounce');
    `);
  });
  it("imports complete eligible copy membership, preserves consent and deduplicates contacts and request retries", async () => {
    const request = input();
    const job = await createHubspotAudienceImport(request);
    expect(await rows("marketing_segments")).toHaveLength(0);
    await runHubspotAudienceImport(job);
    const result = await getHubspotAudienceImport("fixture.test", job.id);
    expect(result).toMatchObject({ status: "completed", created: 1, updated: 1, skipped: 1, failed: 0, processed: 3, total: 3 });
    expect((await rows("marketing_segments"))[0]).toMatchObject({ source: "static", hubspot_list_id: null, refresh_interval_minutes: 0 });
    expect(await rows("marketing_segment_members")).toHaveLength(2);
    expect((await rows("marketing_contacts")).find(c => c.id === "existing")).toMatchObject({ email_opt_out: true, email_opt_out_source: "manual" });
    expect(await rows("email_suppressions")).toHaveLength(1);
    expect(await rows("email_subscription_preferences")).toHaveLength(0);
    expect((await rows("contact_change_history")).every(h => h.actor_id === "operator" && h.origin === "manual")).toBe(true);
    expect((await createHubspotAudienceImport(request)).id).toBe(job.id);
    await runHubspotAudienceImport(job);
    expect(await rows("marketing_segments")).toHaveLength(1);
    expect(await rows("marketing_contacts")).toHaveLength(2);
    // The resulting copy can be edited normally without a provider write.
    await editStaticSegmentMembers("fixture.test", result.segmentId!, ["existing"], "remove", { id: "operator", name: "Trusted operator" });
    expect(await rows("marketing_segment_members")).toHaveLength(1);
  });
  it("coalesces concurrent mirror requests, claims once, and audits only actual membership differences on refresh", async () => {
    const first = await createHubspotAudienceImport(input("mirror"));
    const second = await createHubspotAudienceImport(input("mirror"));
    expect(second.id).toBe(first.id);
    await Promise.all([runHubspotAudienceImport(first), runHubspotAudienceImport(second)]);
    expect(state.members).toHaveBeenCalledTimes(1);
    const result = await getHubspotAudienceImport("fixture.test", first.id);
    const original = await rows("marketing_segment_members");
    expect((await rows("contact_change_history")).every(h => h.origin === "automatic" && !h.actor_id)).toBe(true);
    await client.query("TRUNCATE pg_temp.contact_change_history");
    const refresh = await createHubspotAudienceImport(input("mirror"));
    await runHubspotAudienceImport(refresh);
    expect((await getHubspotAudienceImport("fixture.test", refresh.id)).segmentId).toBe(result.segmentId);
    expect(await rows("marketing_segments")).toHaveLength(1);
    expect(await rows("contact_change_history")).toHaveLength(0);
    const refreshed = await rows("marketing_segment_members");
    expect(refreshed.map(r => [r.contact_id, r.added_at])).toEqual(original.map(r => [r.contact_id, r.added_at]));
    await expect(editStaticSegmentMembers("fixture.test", result.segmentId!, ["existing"], "remove")).rejects.toMatchObject({ status: 409 });
    // Removing one remote member produces one removal, not a remove/re-add of every row.
    state.members.mockResolvedValue([{ hubspotContactId: "hs-new", email: "new@fixture.test" }]);
    const removal = await createHubspotAudienceImport(input("mirror"));
    await runHubspotAudienceImport(removal);
    expect(await rows("marketing_segment_members")).toHaveLength(1);
    expect((await rows("contact_change_history")).map(h => h.action)).toEqual(["audience_removed"]);
  });
  it("preserves existing audience membership and sync timestamp after source failure, then retries the same job", async () => {
    const first = await createHubspotAudienceImport(input("mirror")); await runHubspotAudienceImport(first);
    const before = await rows("marketing_segment_members");
    const syncAt = (await rows("marketing_segments"))[0].last_hubspot_sync_at;
    state.members.mockRejectedValueOnce(new Error("Provider pagination incomplete"));
    const refresh = await createHubspotAudienceImport(input("mirror")); await runHubspotAudienceImport(refresh);
    expect((await getHubspotAudienceImport("fixture.test", refresh.id)).status).toBe("failed");
    expect(await rows("marketing_segment_members")).toEqual(before);
    expect((await rows("marketing_segments"))[0].last_hubspot_sync_at).toEqual(syncAt);
    const retry = await retryHubspotAudienceImport("fixture.test", refresh.id); await runHubspotAudienceImport(retry);
    expect((await getHubspotAudienceImport("fixture.test", refresh.id)).status).toBe("completed");
    expect(await rows("marketing_segments")).toHaveLength(1);
  });
  it("rolls back destination creation and completion together when final membership cannot be saved", async () => {
    await client.query(`CREATE OR REPLACE FUNCTION pg_temp.fail_import_membership() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Fixture membership failure'; END; $$;
      CREATE TRIGGER fixture_fail BEFORE INSERT ON pg_temp.marketing_segment_members FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_import_membership();`);
    try {
      const job = await createHubspotAudienceImport(input()); await runHubspotAudienceImport(job);
      expect((await getHubspotAudienceImport("fixture.test", job.id)).status).toBe("failed");
      expect(await rows("marketing_segments")).toHaveLength(0); expect(await rows("marketing_segment_members")).toHaveLength(0);
      expect(await rows("contact_change_history")).toHaveLength(0);
    } finally { await client.query("DROP TRIGGER fixture_fail ON pg_temp.marketing_segment_members"); }
  });
  it("recovers an expired worker and refuses old or completed attempts", async () => {
    const job = await createHubspotAudienceImport(input());
    await client.query(`update pg_temp.hubspot_audience_imports set status='running',claim_token='obsolete',lease_until=now()-interval '1 minute' where id=$1`, [job.id]);
    await recoverHubspotAudienceImports();
    const recovered = await getHubspotAudienceImport("fixture.test", job.id);
    expect(recovered).toMatchObject({ status: "queued", claimToken: null });
    await runHubspotAudienceImport(recovered); await runHubspotAudienceImport(job);
    expect(state.members).toHaveBeenCalledTimes(1);
    expect(await rows("marketing_segments")).toHaveLength(1);
  });
});
