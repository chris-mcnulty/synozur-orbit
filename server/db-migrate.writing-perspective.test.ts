import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import pg from "pg";
import { computeBackfillPlan } from "./db-migrate";

/**
 * Upgrade regression: an established database whose ledger is empty runs the
 * first-boot backfill. Alter-only migrations without the always-apply marker
 * are stamped, not executed, so the writing-perspective columns must still be
 * created by an always-apply migration.
 */
const FILES = [
  "0114_brand_writing_perspective.sql",
  "0115_draft_writing_perspective.sql",
  "0116_writing_perspective_reconcile.sql",
].map(f => path.resolve("migrations", f));
const TABLES = ["tenants", "social_account_voice_profiles", "content_assets", "generated_posts", "generated_emails"];

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

describe.skipIf(!process.env.DATABASE_URL)("writing-perspective migrations on an empty-ledger upgrade", () => {
  beforeAll(async () => {
    await client.connect();
    // Pre-change schema, entirely in pg_temp.
    await client.query(`
      CREATE TEMP TABLE tenants(id text, domain text);
      CREATE TEMP TABLE social_account_voice_profiles(id text, person text);
      CREATE TEMP TABLE content_assets(id text);
      CREATE TEMP TABLE generated_posts(id text);
      CREATE TEMP TABLE generated_emails(id text);
      INSERT INTO pg_temp.social_account_voice_profiles VALUES ('existing','first');`);
  });
  afterAll(async () => { await client.end(); });

  it("applies (never stamps) the migrations that create every perspective column", async () => {
    // Established DB: every table already exists.
    const pool = { query: async () => ({ rows: [{ 1: 1 }] }) } as unknown as pg.Pool;
    const { toApply } = await computeBackfillPlan(pool, FILES, "[test]");
    expect(toApply).toEqual(expect.arrayContaining([FILES[1], FILES[2]]));

    for (const file of toApply) {
      let sql = fs.readFileSync(file, "utf8");
      for (const t of TABLES) {
        sql = sql.replaceAll(`ALTER TABLE ${t}\n`, `ALTER TABLE pg_temp.${t}\n`)
          .replaceAll(`ALTER TABLE ${t} `, `ALTER TABLE pg_temp.${t} `)
          .replaceAll(`'${t}'::regclass`, `'pg_temp.${t}'::regclass`);
      }
      await client.query(sql);
    }

    const columns = async (table: string) => (await client.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema LIKE 'pg_temp%' AND table_name = $1`, [table],
    )).rows.map(r => r.column_name);
    expect(await columns("tenants")).toContain("writing_perspective");
    expect(await columns("social_account_voice_profiles")).toContain("use_brand_writing_perspective");
    for (const t of ["content_assets", "generated_posts", "generated_emails"]) {
      expect(await columns(t)).toContain("writing_perspective");
    }
    // Existing account choices stay explicit.
    expect((await client.query(`SELECT use_brand_writing_perspective FROM pg_temp.social_account_voice_profiles`)).rows)
      .toEqual([{ use_brand_writing_perspective: false }]);
  });
});
