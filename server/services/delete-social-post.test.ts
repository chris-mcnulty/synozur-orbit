import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { deleteSocialPost } from "./delete-social-post";

const state = vi.hoisted(() => ({
  database: null as any,
  beforeCommit: null as null | (() => Promise<void>),
}));
vi.mock("../db", () => ({
  db: {
    transaction: (callback: any) => state.database.transaction(async (tx: any) => {
      const result = await callback(tx);
      await state.beforeCommit?.();
      return result;
    }),
  },
}));

// Real PostgreSQL, isolated from application rows. Two connections exercise
// row-lock waiting and predicate rechecks, not a mock of concurrency semantics.
describe.skipIf(!process.env.DATABASE_URL)("single-post deletion (PostgreSQL)", () => {
  const schema = `test_post_delete_${randomUUID().replaceAll("-", "")}`;
  let deleter: pg.Client;
  let publisher: pg.Client;
  let deleterPid: number;
  let publisherPid: number;

  beforeAll(async () => {
    deleter = new pg.Client({ connectionString: process.env.DATABASE_URL });
    publisher = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await deleter.connect();
    await publisher.connect();
    await deleter.query(`CREATE SCHEMA "${schema}"`);
    for (const client of [deleter, publisher]) {
      // Deliberately no public fallback: tests cannot touch application tables.
      await client.query(`SET search_path TO "${schema}"`);
      await client.query("SET statement_timeout TO '5s'");
    }
    await deleter.query(`
      CREATE TABLE generated_posts (
        id text PRIMARY KEY, tenant_domain text NOT NULL, campaign_id text,
        content text, status text, scheduled_date timestamp,
        publish_claim_token text, publish_claim_owner text,
        publish_claim_expires_at timestamp
      );
      CREATE TABLE marketing_links (
        id text PRIMARY KEY, tenant_domain text, campaign_id text,
        source text, slug text, status text, updated_at timestamp
      )
    `);
    deleterPid = (await deleter.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    publisherPid = (await publisher.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    state.database = drizzle(deleter);
  });

  afterAll(async () => {
    state.beforeCommit = null;
    await publisher?.query("ROLLBACK");
    await deleter?.query("ROLLBACK");
    // Only the random test-owned schema is removed.
    await deleter?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await Promise.all([deleter?.end(), publisher?.end()]);
  });

  beforeEach(async () => {
    state.beforeCommit = null;
    await deleter.query("DELETE FROM generated_posts; DELETE FROM marketing_links");
    await deleter.query(`
      INSERT INTO generated_posts (id, tenant_domain, campaign_id, content, status, scheduled_date)
      VALUES ('post', 'tenant-a', 'campaign-a', 'Read /r/testlink', 'approved', now() + interval '1 day');
      INSERT INTO marketing_links (id, tenant_domain, campaign_id, source, slug, status)
      VALUES ('link', 'tenant-a', 'campaign-a', 'post-wrap', 'testlink', 'active')
    `);
  });

  async function rows() {
    return (await deleter.query("SELECT * FROM generated_posts")).rows;
  }
  async function linkStatus() {
    return (await deleter.query("SELECT status FROM marketing_links WHERE id = 'link'")).rows[0].status;
  }
  async function waitForLock(observer: pg.Client, pid: number) {
    await vi.waitFor(async () => {
      const result = await observer.query(
        "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1", [pid],
      );
      expect(result.rows[0]?.wait_event_type).toBe("Lock");
    }, { timeout: 2000, interval: 20 });
  }

  it.each([undefined, "campaign-a"])("allows intentional cancellation of an unclaimed scheduled post (%s)", async (campaignId) => {
    expect(await deleteSocialPost("tenant-a", "post", { campaignId })).toBe("deleted");
    expect(await rows()).toHaveLength(0);
  });

  it.each([
    ["active", "worker", "1 hour"],
    ["expired", "worker", "-1 hour"],
  ])("preserves an %s claim and leaves tracking links active", async (token, owner, interval) => {
    await deleter.query(`
      UPDATE generated_posts SET publish_claim_token = $1,
        publish_claim_owner = $2, publish_claim_expires_at = now() + $3::interval
    `, [token, owner, interval]);
    expect(await deleteSocialPost("tenant-a", "post", { archiveWrappedLinks: true })).toBe("publishing");
    expect(await rows()).toHaveLength(1);
    expect(await linkStatus()).toBe("active");
  });

  it.each(["publish_claim_token", "publish_claim_owner", "publish_claim_expires_at"])(
    "fails closed for an incomplete claim with only %s set", async (column) => {
      // Column is from this fixed test allowlist, never user input.
      const value = column === "publish_claim_expires_at" ? new Date(0) : "claim";
      await deleter.query(`UPDATE generated_posts SET ${column} = $1`, [value]);
      expect(await deleteSocialPost("tenant-a", "post")).toBe("publishing");
      expect(await rows()).toHaveLength(1);
    },
  );

  it.each([
    ["tenant-b", undefined],
    ["tenant-a", "campaign-b"],
  ])("hides out-of-scope posts (%s, %s) without archiving links", async (tenant, campaignId) => {
    expect(await deleteSocialPost(tenant, "post", { campaignId, archiveWrappedLinks: true })).toBe("not_found");
    expect(await rows()).toHaveLength(1);
    expect(await linkStatus()).toBe("active");
  });

  it("does not expose another tenant's claimed post as a conflict", async () => {
    await deleter.query("UPDATE generated_posts SET publish_claim_token = 'claim'");
    expect(await deleteSocialPost("tenant-b", "post")).toBe("not_found");
  });

  it("returns not_found for a missing post", async () => {
    expect(await deleteSocialPost("tenant-a", "missing")).toBe("not_found");
  });

  it("archives only the deleted post's tenant-owned wrapped links", async () => {
    await deleter.query(`
      INSERT INTO marketing_links (id, tenant_domain, campaign_id, source, slug, status)
      VALUES ('foreign', 'tenant-b', 'campaign-a', 'post-wrap', 'testlink', 'active'),
        ('manual', 'tenant-a', 'campaign-a', 'manual', 'testlink', 'active')
    `);
    expect(await deleteSocialPost("tenant-a", "post", { archiveWrappedLinks: true })).toBe("deleted");
    expect(await linkStatus()).toBe("archived");
    const others = await deleter.query("SELECT status FROM marketing_links WHERE id != 'link'");
    expect(others.rows.map(row => row.status)).toEqual(["active", "active"]);
  });

  it("rolls deletion back if link archival fails", async () => {
    await deleter.query("ALTER TABLE marketing_links ADD CHECK (status != 'archived')");
    try {
      await expect(deleteSocialPost("tenant-a", "post", { archiveWrappedLinks: true })).rejects.toThrow();
      expect(await rows()).toHaveLength(1);
      expect(await linkStatus()).toBe("active");
    } finally {
      await deleter.query("ALTER TABLE marketing_links DROP CONSTRAINT marketing_links_status_check");
    }
  });

  it("rechecks claims acquired concurrently while DELETE waits on the row lock", async () => {
    await publisher.query("BEGIN");
    await publisher.query(`
      UPDATE generated_posts SET publish_claim_token = 'concurrent',
        publish_claim_owner = 'worker', publish_claim_expires_at = now() + interval '15 minutes'
      WHERE id = 'post' AND status = 'approved' AND publish_claim_token IS NULL
    `);
    const deletion = deleteSocialPost("tenant-a", "post", { archiveWrappedLinks: true });
    try {
      await waitForLock(publisher, deleterPid);
    } finally {
      await publisher.query("COMMIT");
    }
    expect(await deletion).toBe("publishing");
    expect((await rows())[0].publish_claim_token).toBe("concurrent");
    expect(await linkStatus()).toBe("active");
  });

  it("prevents claim acquisition when the concurrent deletion wins", async () => {
    let release!: () => void;
    let deleted!: () => void;
    const reachedCommit = new Promise<void>(resolve => { deleted = resolve; });
    const commitGate = new Promise<void>(resolve => { release = resolve; });
    state.beforeCommit = async () => { deleted(); await commitGate; };
    const deletion = deleteSocialPost("tenant-a", "post");
    await reachedCommit;
    const acquisition = publisher.query(`
      UPDATE generated_posts SET publish_claim_token = 'too-late'
      WHERE id = 'post' AND status = 'approved' AND publish_claim_token IS NULL
      RETURNING id
    `);
    try {
      await waitForLock(deleter, publisherPid);
    } finally {
      release();
    }
    expect(await deletion).toBe("deleted");
    expect((await acquisition).rows).toHaveLength(0);
  });
});
