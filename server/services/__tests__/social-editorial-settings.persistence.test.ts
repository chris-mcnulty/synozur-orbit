import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import path from "node:path";
import { computeBackfillPlan } from "../../db-migrate";
import { socialAccountVoiceProfiles } from "@shared/schema";
import { mergeSocialEditorialSettings } from "@shared/social-editorial-guidance";
const m = vi.hoisted(() => ({ db: null as any }));
vi.mock("../../db", () => ({ db: { select: (...args: any[]) => m.db.select(...args) } }));
import { fetchVoiceProfile } from "../voice-service";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const file = path.resolve("migrations/0117_social_editorial_guidance.sql");
const migration = readFileSync(file, "utf8").replaceAll(
  "ALTER TABLE social_account_voice_profiles", "ALTER TABLE pg_temp.social_account_voice_profiles");
describe.skipIf(!process.env.DATABASE_URL)("editorial profile persistence in isolated PostgreSQL tables", () => {
  beforeAll(async () => {
    await client.connect();
    m.db = drizzle(client);
    await client.query("CREATE TEMP TABLE social_account_voice_profiles (LIKE public.social_account_voice_profiles INCLUDING DEFAULTS)");
    // Model a pre-upgrade table, even when the development database has upgraded.
    await client.query(`ALTER TABLE pg_temp.social_account_voice_profiles DROP COLUMN IF EXISTS editorial_approach;
      ALTER TABLE pg_temp.social_account_voice_profiles DROP COLUMN IF EXISTS editorial_guidance;
      INSERT INTO pg_temp.social_account_voice_profiles(id,social_account_id,tenant_domain,created_by,person,style_guidance)
        VALUES('voice-a','account-a','a.test','admin','third','Keep the brand intact'),
              ('voice-b','account-b','b.test','admin','third','Other tenant voice')`);
  });
  afterAll(async () => { await client.end(); });
  it("applies an alter-only migration on an empty-ledger upgrade and preserves existing profiles", async () => {
    const pool = { query: async () => ({ rows: [{ 1: 1 }] }) } as unknown as pg.Pool;
    expect((await computeBackfillPlan(pool, [file], "[test]")).toApply).toEqual([file]);
    await client.query(migration);
    await client.query(migration);
    const saved = await fetchVoiceProfile("account-a");
    expect(saved).toMatchObject({ editorialApproach: "auto", editorialGuidance: null, person: "third", styleGuidance: "Keep the brand intact" });
  });
  it("round-trips custom art guidance and retains it on a perspective-only update", async () => {
    const original = await fetchVoiceProfile("account-a");
    await m.db.update(socialAccountVoiceProfiles).set(mergeSocialEditorialSettings(original, {
      editorialApproach: "artist", editorialGuidance: "Write plainly about the artist and cause.",
    })).where(and(eq(socialAccountVoiceProfiles.tenantDomain, "a.test"), eq(socialAccountVoiceProfiles.socialAccountId, "account-a")));
    const saved = await fetchVoiceProfile("account-a");
    await m.db.update(socialAccountVoiceProfiles).set({
      person: "first", ...mergeSocialEditorialSettings(saved, { person: "first" }),
    }).where(and(eq(socialAccountVoiceProfiles.tenantDomain, "a.test"), eq(socialAccountVoiceProfiles.socialAccountId, "account-a")));
    expect(await fetchVoiceProfile("account-a")).toMatchObject({
      person: "first", editorialApproach: "artist", editorialGuidance: "Write plainly about the artist and cause.",
      styleGuidance: "Keep the brand intact",
    });
    expect(await fetchVoiceProfile("account-b")).toMatchObject({ person: "third", editorialApproach: "auto", editorialGuidance: null });
  });
});
