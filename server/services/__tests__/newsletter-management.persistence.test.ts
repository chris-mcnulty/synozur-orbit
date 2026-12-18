import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { listSavedNewsletters, getSavedNewsletter, getNewsletterFilters } from "../newsletter-management";

const state = vi.hoisted(() => ({ db: null as any }));
vi.mock("../../db", () => ({ get db() { return state.db; } }));
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const scope = { tenantDomain: "newsletter.example.test", marketId: "market-a" };
describe.skipIf(!process.env.DATABASE_URL)("multi-year newsletter management in PostgreSQL", () => {
  beforeAll(async () => {
    await client.connect();
    state.db = drizzle(client);
    // Isolated read fixtures; the send-reference suite separately uses the real
    // public constraints. No production or existing development content changes.
    await client.query(`
      CREATE TEMP TABLE generated_emails (LIKE public.generated_emails INCLUDING DEFAULTS);
      CREATE TEMP TABLE campaigns (LIKE public.campaigns INCLUDING DEFAULTS);
      INSERT INTO campaigns(id,name,tenant_domain,market_id,created_by)
        VALUES('campaign-a','Campaign A','newsletter.example.test','market-a','fixture'),
              ('campaign-b','Foreign','foreign.example.test','market-a','fixture');
      INSERT INTO generated_emails(id,tenant_domain,market_id,subject,html_body,text_body,sections_html,created_by,created_at,status,label,campaign_id)
        SELECT 'email-' || lpad(i::text,5,'0'),'newsletter.example.test','market-a',
          'Newsletter ' || i, repeat('Large body ',2000), 'Full text', '<p>Sections</p>', 'fixture',
          '2023-01-01'::timestamp + i * interval '1 day',
          CASE WHEN i % 4=0 THEN 'sent' WHEN i % 4=1 THEN 'approved' ELSE 'draft' END,
          CASE WHEN i % 2=0 THEN 'Monthly' ELSE NULL END, 'campaign-a'
        FROM generate_series(1,3000) i;
      INSERT INTO generated_emails(id,tenant_domain,market_id,subject,html_body,created_by,status,scheduled_at,label,created_at)
        VALUES('scheduled','newsletter.example.test','market-a','Scheduled review','Body','fixture','approved','2033-01-01','Special','2032-01-01'),
          ('escaped','newsletter.example.test','market-a','100%_literal','Body','fixture','draft',NULL,'Special','2032-01-02'),
          ('foreign','foreign.example.test','market-a','SECRET','Private body','fixture','draft',NULL,'SECRET','2032-01-03'),
          ('market-b','newsletter.example.test','market-b','OTHER MARKET','Private body','fixture','draft',NULL,'OTHER MARKET','2032-01-04');
    `);
  });
  afterAll(async () => { await client.end(); });
  it("returns a bounded summary page across years without bodies or sections", async () => {
    const result = await listSavedNewsletters(scope, { page: 2, pageSize: 25 });
    expect(result.total).toBe(3002);
    expect(result.items).toHaveLength(25);
    expect(result.hasMore).toBe(true);
    expect(result.items[0]).not.toHaveProperty("htmlBody");
    expect(result.items[0]).not.toHaveProperty("textBody");
    expect(result.items[0]).not.toHaveProperty("sectionsHtml");
    expect(result.items[0]).not.toHaveProperty("sections");
    expect(JSON.stringify(result).length).toBeLessThan(20000);
    const first = await listSavedNewsletters(scope, { page: 1, pageSize: 25 });
    expect(result.items.some(item => first.items.some(prior => prior.id === item.id))).toBe(false);
  });
  it("searches literal wildcard characters and returns empty matches explicitly", async () => {
    expect((await listSavedNewsletters(scope, { page: 1, q: "%_" })).items.map(item => item.id)).toEqual(["escaped"]);
    expect((await listSavedNewsletters(scope, { page: 1, q: "not present" })).total).toBe(0);
  });
  it("filters lifecycle consistently, giving scheduled precedence over approved", async () => {
    expect((await listSavedNewsletters(scope, { page: 1, status: "scheduled" })).items.map(item => item.id)).toEqual(["scheduled"]);
    const approved = await listSavedNewsletters(scope, { page: 1, status: "approved" });
    expect(approved.total).toBe(750);
    expect(approved.items.every(item => item.stage === "approved")).toBe(true);
    expect((await listSavedNewsletters(scope, { page: 1, status: "sent" })).total).toBe(750);
    expect((await listSavedNewsletters(scope, { page: 1, status: "draft" })).total).toBe(1501);
  });
  it("combines date, label, campaign and query filters with an inclusive end day", async () => {
    const result = await listSavedNewsletters(scope, {
      page: 1, from: "2023-01-02", to: "2023-01-05", label: "Monthly", campaignId: "campaign-a", q: "Newsletter",
    });
    expect(result.total).toBe(2);
    expect((await listSavedNewsletters(scope, { page: 1, label: "__unlabeled" })).total).toBe(1500);
    expect((await listSavedNewsletters(scope, { page: 1, campaignId: "campaign-b" })).total).toBe(0);
  });
  it("only loads full content for a scoped item, including off-page deep-links", async () => {
    expect((await getSavedNewsletter(scope, "email-00001"))?.htmlBody.length).toBeGreaterThan(10000);
    expect(await getSavedNewsletter(scope, "foreign")).toBeUndefined();
    expect(await getSavedNewsletter(scope, "market-b")).toBeUndefined();
  });
  it("returns workspace-only filter metadata, not other tenant or market labels", async () => {
    const filters = await getNewsletterFilters(scope);
    expect(filters.labels).toEqual(["Monthly", "Special"]);
    expect(filters.campaigns).toEqual([{ id: "campaign-a", name: "Campaign A" }]);
  });
  it.each([
    { page: 0 }, { pageSize: 1000 }, { status: "unknown" },
    { from: "2026-02-30" }, { from: "2026-12-01", to: "2026-01-01" },
    { q: "a".repeat(201) }, { page: "not-a-number" },
  ])("rejects invalid management filters %j", async filters => {
    await expect(listSavedNewsletters(scope, filters)).rejects.toThrow();
  });

  it("resolves saved sender and audience display names and clears references safely on delete", async () => {
    await client.query(`
      CREATE TEMP TABLE email_sender_identities (LIKE public.email_sender_identities INCLUDING DEFAULTS);
      CREATE TEMP TABLE marketing_segments (LIKE public.marketing_segments INCLUDING DEFAULTS);
      CREATE TEMP TABLE email_recipient_lists (LIKE public.email_recipient_lists INCLUDING DEFAULTS);
      ALTER TABLE email_sender_identities ADD PRIMARY KEY (id);
      ALTER TABLE marketing_segments ADD PRIMARY KEY (id);
      ALTER TABLE email_recipient_lists ADD PRIMARY KEY (id);
      ALTER TABLE generated_emails ADD CONSTRAINT tmp_ge_sender_fk FOREIGN KEY (sender_identity_id) REFERENCES email_sender_identities(id) ON DELETE SET NULL;
      ALTER TABLE generated_emails ADD CONSTRAINT tmp_ge_seg_fk FOREIGN KEY (marketing_segment_id) REFERENCES marketing_segments(id) ON DELETE SET NULL;
      ALTER TABLE generated_emails ADD CONSTRAINT tmp_ge_list_fk FOREIGN KEY (recipient_list_id) REFERENCES email_recipient_lists(id) ON DELETE SET NULL;
      ALTER TABLE generated_emails ADD CONSTRAINT tmp_ge_excl_chk CHECK (NOT (marketing_segment_id IS NOT NULL AND recipient_list_id IS NOT NULL));

      INSERT INTO email_sender_identities(id, tenant_domain, name, email)
        VALUES('sender-a', 'newsletter.example.test', 'Marketing Team', 'marketing@newsletter.example.test');
      INSERT INTO marketing_segments(id, tenant_domain, name, created_by)
        VALUES('seg-a', 'newsletter.example.test', 'Enterprise Buyers', 'fixture');
      INSERT INTO email_recipient_lists(id, tenant_domain, market_id, name, created_by)
        VALUES('list-a', 'newsletter.example.test', 'market-a', 'VIP List', 'fixture');

      INSERT INTO generated_emails(id, tenant_domain, market_id, subject, html_body, created_by, status, sender_identity_id, marketing_segment_id, created_at)
        VALUES('with-seg', 'newsletter.example.test', 'market-a', 'With Segment', '<p>Hi</p>', 'fixture', 'draft', 'sender-a', 'seg-a', '2035-01-01');
      INSERT INTO generated_emails(id, tenant_domain, market_id, subject, html_body, created_by, status, recipient_list_id, created_at)
        VALUES('with-list', 'newsletter.example.test', 'market-a', 'With List', '<p>Hi</p>', 'fixture', 'draft', 'list-a', '2035-01-02');
    `);

    const page = await listSavedNewsletters(scope, { page: 1, pageSize: 5 });
    const segItem = page.items.find(item => item.id === "with-seg");
    const listItem = page.items.find(item => item.id === "with-list");
    expect(segItem).toMatchObject({
      senderIdentityId: "sender-a",
      senderIdentityName: "Marketing Team",
      senderIdentityEmail: "marketing@newsletter.example.test",
      marketingSegmentId: "seg-a",
      marketingSegmentName: "Enterprise Buyers",
      recipientListId: null,
      recipientListName: null,
    });
    expect(listItem).toMatchObject({
      senderIdentityId: null,
      marketingSegmentId: null,
      recipientListId: "list-a",
      recipientListName: "VIP List",
    });

    const detail = await getSavedNewsletter(scope, "with-seg");
    expect(detail).toMatchObject({
      senderIdentityId: "sender-a",
      senderIdentityName: "Marketing Team",
      marketingSegmentId: "seg-a",
      marketingSegmentName: "Enterprise Buyers",
    });

    // Mutual exclusivity CHECK constraint rejects setting both columns at DB layer
    await expect(client.query(
      `UPDATE generated_emails SET recipient_list_id = 'list-a' WHERE id = 'with-seg'`,
    )).rejects.toThrow(/tmp_ge_excl_chk/);

    // Deleting referenced sender & segment safely sets draft columns to NULL
    await client.query(`DELETE FROM email_sender_identities WHERE id = 'sender-a'`);
    await client.query(`DELETE FROM marketing_segments WHERE id = 'seg-a'`);
    const afterDelete = await getSavedNewsletter(scope, "with-seg");
    expect(afterDelete).toBeDefined();
    expect(afterDelete?.senderIdentityId).toBeNull();
    expect(afterDelete?.senderIdentityName).toBeNull();
    expect(afterDelete?.marketingSegmentId).toBeNull();
    expect(afterDelete?.marketingSegmentName).toBeNull();
  });
});
