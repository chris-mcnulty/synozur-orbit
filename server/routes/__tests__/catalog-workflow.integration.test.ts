import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "crypto";
import { and, eq, inArray } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  ctx: {} as any,
  queued: [] as Array<(signal?: AbortSignal) => Promise<any>>,
  extract: vi.fn(),
  complete: vi.fn(),
}));
vi.mock("../../context", () => ({ getRequestContext: async () => mocks.ctx }));
vi.mock("../helpers", () => ({ guardManualAction: async () => true, guardFeature: async () => true }));
vi.mock("../../services/job-queue", () => ({
  enqueue: (_type: string, _name: string, work: any) => { mocks.queued.push(work); return new Promise(() => {}); },
}));
vi.mock("../../services/content-extraction", () => ({ extractContentFromUrl: mocks.extract }));
vi.mock("../../services/ai-provider", () => ({ completeForFeature: mocks.complete }));
vi.mock("../../services/voice-service", () => ({ fetchVoiceProfile: async () => null, buildSystemPrompt: () => "Publishing identity voice" }));

// Uses isolated fixture tenants in the development DB; never an external provider.
// Opt in after startup migrations: RUN_CATALOG_DB_TESTS=1 npm test -- catalog-workflow.integration
describe.skipIf(process.env.RUN_CATALOG_DB_TESTS !== "1")("catalog import → planned draft workflow (PostgreSQL)", () => {
  let db: typeof import("../../db").db;
  let schema: typeof import("@shared/schema");
  let app: express.Express;
  const userId = randomUUID(), tenantId = randomUUID(), marketId = randomUUID(), otherMarket = randomUUID();
  const domain = `catalog-test-${randomUUID()}.invalid`;
  let assets: string[] = [], accounts: string[] = [];
  let register: typeof import("../marketing-catalog");
  beforeAll(async () => {
    ({ db } = await import("../../db"));
    schema = await import("@shared/schema");
    register = await import("../marketing-catalog");
    await db.insert(schema.users).values({ id: userId, email: `${userId}@example.invalid`, password: "not-a-login-hash", name: "Catalog test", company: domain, avatar: "", role: "Analyst" });
    await db.insert(schema.tenants).values({ id: tenantId, domain, name: "Catalog integration tests", plan: "enterprise" });
    await db.insert(schema.markets).values([marketId, otherMarket].map(id => ({ id, tenantId, name: id, createdBy: userId })));
    const seeded = await db.insert(schema.contentAssets).values(["Gas station", "Ocean", "City"].map((title, i) => ({
      tenantDomain: domain, marketId, createdBy: userId, title, description: `Source evidence ${i}`, url: `https://prints.example/${i}`,
      leadImageUrl: `https://images.example/${i}.jpg`, tags: { seasons: ["Winter"], locations: ["Oregon"], topics: ["Product", "Gas stations"] },
    }))).returning();
    assets = seeded.map(a => a.id);
    const social = await db.insert(schema.socialAccounts).values(["instagram", "linkedin"].map(platform => ({
      tenantDomain: domain, marketId, createdBy: userId, platform, accountName: `Catalog ${platform}`, status: "active",
    }))).returning();
    accounts = social.map(a => a.id);
    app = express(); app.use(express.json());
    app.use((req, _res, next) => { (req as any).session = { userId }; next(); });
    register.registerCatalogRoutes(app, async () => true);
    app.patch("/api/generated-posts/:id", (_req, res) => res.json({ allowed: true }));
    app.patch("/api/campaigns/:id", (_req, res) => res.json({ allowed: true }));
    (await import("../marketing-posts")).registerMarketingPostsRoutes(app);
  });
  beforeEach(() => {
    mocks.ctx = { userId, tenantId, marketId, tenantDomain: domain, userRole: "Analyst", isDefaultMarket: false };
    mocks.queued = [];
    mocks.extract.mockReset().mockImplementation(async (url: string) => {
      if (url.includes("failed")) throw new Error("Page unavailable");
      return { title: "Reviewed print", description: "Documented source", content: "Actual artwork evidence", leadImageUrl: "https://images.example/original.jpg" };
    });
    mocks.complete.mockReset().mockResolvedValue({ text: "A source-grounded artwork caption. https://wrong.example" });
  });
  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.marketingAuditLog).where(eq(schema.marketingAuditLog.tenantDomain, domain));
    await db.delete(schema.marketingLinks).where(eq(schema.marketingLinks.tenantDomain, domain));
    await db.delete(schema.campaigns).where(eq(schema.campaigns.tenantDomain, domain));
    await db.delete(schema.catalogImports).where(eq(schema.catalogImports.tenantDomain, domain));
    await db.delete(schema.contentAssets).where(eq(schema.contentAssets.tenantDomain, domain));
    await db.delete(schema.socialAccounts).where(eq(schema.socialAccounts.tenantDomain, domain));
    await db.delete(schema.contentTopicTags).where(eq(schema.contentTopicTags.tenantDomain, domain));
    await db.delete(schema.markets).where(eq(schema.markets.tenantId, tenantId));
    await db.delete(schema.tenants).where(eq(schema.tenants.id, tenantId));
    await db.delete(schema.users).where(eq(schema.users.id, userId));
  });
  const planInput = () => ({
    startDate: "2027-03-12", numberOfDays: 12, postingTime: "09:30", timeZone: "America/Los_Angeles",
    includeSaturday: true, includeSunday: true, assetIds: assets, accountIds: accounts,
  });
  async function newCampaign() {
    const [campaign] = await db.insert(schema.campaigns).values({ tenantDomain: domain, marketId, createdBy: userId, name: "Gas stations collection" }).returning();
    return campaign.id;
  }
  let lastChunks = 0;
  /** Runs queued chunks, including follow-ups the worker chains under the same claim. */
  async function drain() {
    let chunks = 0;
    while (mocks.queued.length) { await mocks.queued.shift()!(new AbortController().signal); chunks++; }
    return chunks;
  }
  /** One editor click: a single generate request, then every chained chunk runs to completion. */
  async function batch(id: string) {
    const response = await request(app).post(`/api/campaigns/${id}/rotation/generate`).send({});
    expect(response.status).toBe(202);
    lastChunks = await drain();
    return (await request(app).get(`/api/campaigns/${id}/rotation`)).body;
  }
  it("recovers approved undated posts with a failed slot through reviewed dates, without rewriting or publishing", async () => {
    const id = await newCampaign();
    await request(app).post(`/api/campaigns/${id}/rotation`).send({ ...planInput(), startDate: "2026-01-01", numberOfDays: 2 });
    const snapshot = await batch(id);
    const failedSlot = snapshot.slots[0];
    await db.delete(schema.generatedPosts).where(eq(schema.generatedPosts.id, failedSlot.postId));
    await db.update(schema.campaignRotationSlots).set({ status: "failed", postId: null, error: "Fixture generation failure" }).where(eq(schema.campaignRotationSlots.id, failedSlot.id));
    await db.update(schema.generatedPosts).set({ status: "approved" }).where(eq(schema.generatedPosts.campaignId, id));
    const before = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id));
    expect(before).toHaveLength(3);
    const base = `/api/campaigns/${id}/rotation`;
    expect((await request(app).post(`${base}/schedule-preview`).send({})).status).toBe(400);
    const input = { startDate: "2027-03-15", postingTime: "09:30", timeZone: "America/Los_Angeles" };
    const preview = await request(app).post(`${base}/schedule-preview`).send(input);
    expect(preview.status).toBe(200);
    expect(preview.body.rows).toHaveLength(3);
    expect(preview.body.missing).toBe(1);
    // Preview never writes a schedule.
    expect((await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id))).every(p => !p.scheduledDate)).toBe(true);
    expect((await request(app).post(`${base}/schedule`).send({ ...input, fingerprint: "stale" })).status).toBe(409);
    // Tenant/market and write permissions also apply to the recovery endpoints.
    mocks.ctx.marketId = otherMarket;
    expect((await request(app).post(`${base}/schedule`).send({ ...input, fingerprint: preview.body.fingerprint })).status).toBe(404);
    mocks.ctx.marketId = marketId;
    mocks.ctx.userRole = "Standard User";
    expect((await request(app).post(`${base}/schedule-preview`).send(input)).status).toBe(403);
    mocks.ctx.userRole = "Analyst";
    const applied = await request(app).post(`${base}/schedule`).send({ ...input, fingerprint: preview.body.fingerprint });
    expect(applied.status).toBe(200);
    expect(applied.body.scheduledCount).toBe(3);
    const after = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id));
    for (const post of after) {
      expect(post.content).toBe(before.find(p => p.id === post.id)!.content);
      expect(post.status).toBe("approved");
      expect(post.scheduledDate).toBeInstanceOf(Date);
      expect(post.deliveryMode).toBe("csv");
      expect(post.publishedAt).toBeNull();
    }
    const { buildPostsCsv } = await import("../../services/posts-csv-export");
    const csv = await buildPostsCsv({ posts: after, tenantDomain: domain, format: "socialpilot", tzOffset: 420 });
    expect(csv).toContain("Mar 15, 2027 9:30 AM");
    expect(csv).toContain("Mar 16, 2027 9:30 AM");
    // Replaying the same commit cannot overwrite dates or schedule twice.
    expect((await request(app).post(`${base}/schedule`).send({ ...input, fingerprint: preview.body.fingerprint })).status).not.toBe(200);
    const result = (await request(app).get(base)).body;
    expect(result.plan.days.map((d: any) => d.assetId)).toEqual(snapshot.plan.days.map((d: any) => d.assetId));
    expect(result.slots.every((s: any) => s.planId === result.plan.id)).toBe(true);
    // Retry only the missing slot; it inherits its reviewed date as a CSV draft.
    await batch(id);
    const [retried] = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.id, failedSlot.id));
    expect(retried.status).toBe("draft");
    expect(retried.scheduledDate).toBeInstanceOf(Date);
    expect(retried.deliveryMode).toBe("csv");
  }, 30000);
  it("rejects a stale schedule review after a publisher claim and leaves protected posts unchanged", async () => {
    const id = await newCampaign();
    await request(app).post(`/api/campaigns/${id}/rotation`).send({ ...planInput(), numberOfDays: 2 });
    await batch(id);
    const base = `/api/campaigns/${id}/rotation`;
    const preview = await request(app).post(`${base}/schedule-preview`).send({});
    expect(preview.status).toBe(200);
    const claimedId = preview.body.rows[0].postId;
    await db.update(schema.generatedPosts).set({ publishClaimToken: "fixture-provider-claim" }).where(eq(schema.generatedPosts.id, claimedId));
    expect((await request(app).post(`${base}/schedule`).send({ fingerprint: preview.body.fingerprint })).status).toBe(409);
    expect((await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id))).every(p => !p.scheduledDate)).toBe(true);
    const fresh = await request(app).post(`${base}/schedule-preview`).send({});
    expect(fresh.body.rows).toHaveLength(3);
    expect(fresh.body.protectedCount).toBe(1);
    expect((await request(app).post(`${base}/schedule`).send({ fingerprint: fresh.body.fingerprint })).status).toBe(200);
    const [protectedPost] = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.id, claimedId));
    expect(protectedPost.scheduledDate).toBeNull();
    expect(protectedPost.publishClaimToken).toBe("fixture-provider-claim");
    expect(protectedPost.deliveryMode).toBeNull();
  }, 30000);
  it("requires authoring rights and keeps bulk classification scoped and non-destructive", async () => {
    mocks.ctx.userRole = "Standard User";
    expect((await request(app).post("/api/content-topic-tags").send({ name: "Product" })).status).toBe(403);
    mocks.ctx.userRole = "Consultant";
    expect((await request(app).post("/api/catalog-imports").send({ urls: ["https://prints.example/a"] })).status).toBe(403);
    mocks.ctx.userRole = "Analyst";
    const foreign = await db.insert(schema.contentAssets).values({ tenantDomain: domain, marketId: otherMarket, createdBy: userId, title: "Other market" }).returning();
    const rejected = await request(app).post("/api/content-assets/bulk-topics").send({ assetIds: [assets[0], foreign[0].id], add: ["Cityscapes"], remove: [] });
    expect(rejected.status).toBe(404);
    const result = await request(app).post("/api/content-assets/bulk-topics").send({ assetIds: [assets[0]], add: ["Cityscapes"], remove: ["gas stations"] });
    expect(result.body.updated).toBe(1);
    const [row] = await db.select().from(schema.contentAssets).where(eq(schema.contentAssets.id, assets[0]));
    expect(row.tags).toEqual({ seasons: ["Winter"], locations: ["Oregon"], topics: ["Product", "Cityscapes"] });
  });
  it("lists website-name title endings and clips only the exact suggested titles", async () => {
    const seeded = await db.insert(schema.contentAssets).values([
      { tenantDomain: domain, marketId, createdBy: userId, title: "Ocean Print Guide | Prints Example", url: "https://prints.example/guide" },
      { tenantDomain: domain, marketId, createdBy: userId, title: "Coastal Series | Prints Example", url: "https://prints.example/coastal" },
      { tenantDomain: domain, marketId: otherMarket, createdBy: userId, title: "Other Market Guide | Prints Example" },
    ]).returning();
    const listed = await request(app).get("/api/content-assets/title-suffixes");
    expect(listed.status).toBe(200);
    const ids = listed.body.items.map((i: any) => i.id);
    expect(ids).toEqual(expect.arrayContaining([seeded[0].id, seeded[1].id]));
    expect(ids).not.toContain(seeded[2].id);
    // Someone renames the second asset after the list loaded; an arbitrary title is never accepted.
    await db.update(schema.contentAssets).set({ title: "Coastal Series Renamed | Prints Example" }).where(eq(schema.contentAssets.id, seeded[1].id));
    const result = await request(app).post("/api/content-assets/clip-titles").send({ items: [
      { id: seeded[0].id, title: "Ocean Print Guide" },
      { id: seeded[1].id, title: "Coastal Series" },
      { id: seeded[2].id, title: "Other Market Guide" },
      { id: assets[0], title: "Anything else" },
    ] });
    expect(result.body).toEqual({ updated: 1, skipped: 3 });
    const rows = await db.select().from(schema.contentAssets).where(inArray(schema.contentAssets.id, seeded.map(r => r.id)));
    const byId = new Map(rows.map(r => [r.id, r.title]));
    expect(byId.get(seeded[0].id)).toBe("Ocean Print Guide");
    expect(byId.get(seeded[1].id)).toBe("Coastal Series Renamed | Prints Example");
    expect(byId.get(seeded[2].id)).toBe("Other Market Guide | Prints Example");
    await db.delete(schema.contentAssets).where(inArray(schema.contentAssets.id, seeded.map(r => r.id)));
  });
  it("deduplicates equivalent URLs, retains partial results, retries failures only, and imports once", async () => {
    const started = await request(app).post("/api/catalog-imports").send({ urls: [
      "https://prints.example/reviewed", "https://www.prints.example/reviewed/?utm_source=x",
      "https://prints.example/failed", "https://prints.example/0",
    ] });
    expect(started.status).toBe(202);
    const id = started.body.id;
    expect(started.body.rows).toHaveLength(3);
    for (const work of mocks.queued.splice(0)) await work(new AbortController().signal);
    const job = (await request(app).get(`/api/catalog-imports/${id}`)).body;
    expect(job.rows.map((r: any) => r.status).sort()).toEqual(["duplicate", "failed", "ready"]);
    const ready = job.rows.find((r: any) => r.status === "ready");
    const edits = { sharedTopics: ["Product"], rows: [{ id: ready.id, title: "Curated title", description: "Curated detail", leadImageUrl: ready.leadImageUrl, topics: ["Gas stations"], imageConfirmed: true }] };
    expect((await request(app).post(`/api/catalog-imports/${id}/import`).send({ ...edits, rows: [{ ...edits.rows[0], imageConfirmed: false }] })).status).toBe(400);
    const imported = await request(app).post(`/api/catalog-imports/${id}/import`).send(edits);
    expect(imported.status).toBe(200);
    const assetId = imported.body.rows.find((r: any) => r.id === ready.id).assetId;
    expect((await request(app).post(`/api/catalog-imports/${id}/import`).send(edits)).status).toBe(200);
    const saved = await db.select().from(schema.contentAssets).where(eq(schema.contentAssets.id, assetId));
    expect(saved).toHaveLength(1);
    expect(saved[0].title).toBe("Curated title");
    expect(saved[0].tags?.topics).toEqual(["Product", "Gas stations"]);
    const failed = job.rows.find((r: any) => r.status === "failed");
    mocks.extract.mockResolvedValue({ title: "Recovered page", description: "Evidence", leadImageUrl: "https://images.example/recovered.jpg" });
    await request(app).post(`/api/catalog-imports/${id}/retry`).send({ rowIds: [failed.id, ready.id] });
    expect(mocks.queued).toHaveLength(1);
    await mocks.queued.shift()!();
    const recovered = (await request(app).get(`/api/catalog-imports/${id}`)).body;
    expect(recovered.rows.find((r: any) => r.id === ready.id).status).toBe("imported");
    expect(recovered.rows.find((r: any) => r.id === failed.id).status).toBe("ready");
    mocks.ctx.marketId = otherMarket;
    expect((await request(app).get(`/api/catalog-imports/${id}`)).status).toBe(404);
  });
  it("persists a balanced plan, fills it in one click, retries only failed slots and confirms draft dates only", async () => {
    const id = await newCampaign();
    const response = await request(app).post(`/api/campaigns/${id}/rotation`).send(planInput());
    expect(response.status).toBe(200);
    expect(response.body.slots).toHaveLength(24);
    const plan = response.body.plan;
    expect((await request(app).get(`/api/campaigns/${id}/rotation`)).body.plan).toEqual(plan);
    expect((await request(app).post(`/api/campaigns/${id}/rotation/confirm`)).status).toBe(409);
    // Fail one slot in the second chunk: the run continues past it and records it.
    for (let i = 0; i < 11; i++) mocks.complete.mockResolvedValueOnce({ text: "A source-grounded artwork caption." });
    mocks.complete.mockRejectedValueOnce(new Error("Temporary model failure"));
    const first = await batch(id);
    expect(lastChunks).toBeGreaterThan(1);
    expect(first.running).toBe(false);
    expect(first.slots.filter((s: any) => s.postId)).toHaveLength(23);
    const failedSlots = first.slots.filter((s: any) => s.status === "failed");
    expect(failedSlots).toHaveLength(1);
    expect(failedSlots[0].error).toContain("Temporary model failure");
    expect((await request(app).post(`/api/campaigns/${id}/rotation/confirm`)).status).toBe(409);
    expect((await request(app).post(`/api/campaigns/${id}/rotation/reshuffle`)).status).toBe(409);
    mocks.complete.mockClear();
    const last = await batch(id);
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(last.slots.find((s: any) => s.id === failedSlots[0].id)).toMatchObject({ status: "generated", postId: failedSlots[0].id });
    expect(last.slots.filter((s: any) => s.postId)).toHaveLength(24);
    const posts = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id));
    expect(posts).toHaveLength(24);
    for (const post of posts) {
      const slot = last.slots.find((s: any) => s.postId === post.id);
      const [asset] = await db.select().from(schema.contentAssets).where(eq(schema.contentAssets.id, slot.assetId));
      expect(post.status).toBe("draft"); expect(post.scheduledDate).toBeNull();
      expect(post.sourceAssetId).toBe(asset.id); expect(post.overrideImageUrl).toBe(asset.leadImageUrl);
      expect(post.sourceUrl).toBe(asset.url); expect(post.linkUrl).toBe(asset.url);
      expect(post.content).not.toContain("wrong.example");
      if (post.platform === "instagram") expect(post.content).not.toContain("https://");
      else expect(post.content).toContain(asset.url!);
    }
    const confirm = await request(app).post(`/api/campaigns/${id}/rotation/confirm`).send({});
    expect(confirm.status).toBe(200); expect(confirm.body.plan.confirmed).toBe(true);
    expect((await request(app).post(`/api/campaigns/${id}/rotation/confirm`).send({})).status).toBe(200);
    const scheduled = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id));
    expect(scheduled.every(p => p.status === "draft" && p.scheduledDate && p.exactSchedule)).toBe(true);
    const links = await db.select().from(schema.campaignSocialAccounts).where(eq(schema.campaignSocialAccounts.campaignId, id));
    expect(links.every(a => !a.autoPublish)).toBe(true);
    expect((await request(app).patch(`/api/generated-posts/${posts[0].id}`).send({ scheduledDate: "2028-01-01" })).status).toBe(409);
    expect((await request(app).patch(`/api/campaigns/${id}`).send({ numberOfDays: 30 })).status).toBe(409);
    expect((await request(app).patch(`/api/generated-posts/${posts[0].id}`).send({ editedContent: "Reviewed caption" })).status).toBe(200);
    mocks.ctx.marketId = otherMarket;
    expect((await request(app).get(`/api/campaigns/${id}/rotation`)).status).toBe(404);
  });
  it("writes rotation captions with Orbit's shared social engine, tracked UTM links and the account's angles", async () => {
    const [cascadia] = await db.insert(schema.socialAccounts).values({ tenantDomain: domain, marketId, createdBy: userId, platform: "linkedin", accountName: "Cascadia Oceanic", status: "active" }).returning();
    const id = await newCampaign();
    await db.update(schema.campaigns).set({ alwaysHashtags: ["CascadiaPrints"] }).where(eq(schema.campaigns.id, id));
    expect((await request(app).post(`/api/campaigns/${id}/rotation`).send({ ...planInput(), numberOfDays: 2, accountIds: [accounts[0], cascadia.id] })).status).toBe(200);
    mocks.complete.mockResolvedValue({ text: JSON.stringify([{ content: "A source-grounded artwork caption about light. https://wrong.example", hashtags: ["Seascape"], imagePrompt: "unused" }]) });
    expect((await request(app).post(`/api/campaigns/${id}/rotation/generate`).send({ trackLinks: true })).status).toBe(202);
    await drain();
    const prompts = mocks.complete.mock.calls.map(call => String(call[1]));
    expect(prompts).toHaveLength(4);
    for (const prompt of prompts) {
      expect(prompt).toContain("NO-AI-SLOP REQUIREMENTS");
      expect(prompt).toContain("Platform Guidelines");
      expect(prompt).toContain("ITEM-ONLY FACT CONTRACT");
      expect(prompt).toContain("Publishing identity voice");
      // Strict source-only: no strategic, persona, brief or founding-signal sections.
      for (const excluded of ["Brand & Marketing Guidelines", "Campaign content briefs", "## Persona", "## Founding"]) expect(prompt).not.toContain(excluded);
    }
    const cascadiaPrompts = prompts.filter(p => p.includes('account "Cascadia Oceanic"'));
    expect(cascadiaPrompts).toHaveLength(2);
    expect(cascadiaPrompts.every(p => p.includes("Cascadia Oceanic editorial profile"))).toBe(true);
    expect(cascadiaPrompts.some(p => /ANGLE: "(look closely|documented creative choice|place and context|physical work|another way of seeing)"/.test(p))).toBe(true);
    const posts = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id));
    expect(posts).toHaveLength(4);
    const links = await db.select().from(schema.marketingLinks).where(eq(schema.marketingLinks.campaignId, id));
    for (const post of posts) {
      expect(post.content).not.toContain("wrong.example");
      expect(post.hashtags).toEqual(expect.arrayContaining(["Seascape", "CascadiaPrints"]));
      if (post.platform === "instagram") { expect(post.content).not.toMatch(/https?:|\/r\//); expect(post.linkUrl).toBe(post.sourceUrl); continue; }
      const link = links.find(l => post.content!.includes(`/r/${l.slug}`));
      expect(link).toBeTruthy();
      expect(post.linkUrl).toContain(`/r/${link!.slug}`);
      expect(link!.destinationUrl.startsWith(post.sourceUrl!)).toBe(true);
      expect(link!.destinationUrl).toContain("utm_source=linkedin");
      expect(link!.destinationUrl).toContain("utm_medium=social");
      expect(link!.destinationUrl).toContain("utm_campaign=gas-stations-collection");
    }
    expect(links).toHaveLength(2);
    await db.delete(schema.marketingLinks).where(eq(schema.marketingLinks.campaignId, id));
    await db.delete(schema.campaigns).where(eq(schema.campaigns.id, id));
    await db.delete(schema.socialAccounts).where(eq(schema.socialAccounts.id, cascadia.id));
  });

  it("rejects out-of-scope assets/accounts and preserves already claimed or scheduled drafts", async () => {
    const id = await newCampaign();
    mocks.ctx.marketId = otherMarket;
    expect((await request(app).post(`/api/campaigns/${id}/rotation`).send(planInput())).status).toBe(404);
    mocks.ctx.marketId = marketId;
    expect((await request(app).post(`/api/campaigns/${id}/rotation`).send({ ...planInput(), assetIds: ["missing"] })).status).toBe(400);
    expect((await request(app).post(`/api/campaigns/${id}/rotation`).send({ ...planInput(), accountIds: ["missing"] })).status).toBe(400);
    await request(app).post(`/api/campaigns/${id}/rotation`).send({ ...planInput(), numberOfDays: 1 });
    const state = await batch(id);
    const postId = state.slots[0].postId;
    await db.update(schema.generatedPosts).set({ publishClaimToken: "claimed" }).where(eq(schema.generatedPosts.id, postId));
    expect((await request(app).post(`/api/campaigns/${id}/rotation/confirm`)).status).toBe(409);
    const [post] = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.id, postId));
    expect(post.scheduledDate).toBeNull(); expect(post.publishClaimToken).toBe("claimed");
  });
  it.each(["omitted", "empty", "other-market"])("excludes saved rotations from tenant-wide bulk account reassignment (%s)", async variant => {
    const id = await newCampaign();
    await request(app).post(`/api/campaigns/${id}/rotation`).send({ ...planInput(), numberOfDays: 1 });
    const initial = await batch(id);
    expect((await request(app).post(`/api/campaigns/${id}/rotation/confirm`)).status).toBe(200);
    const before = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id));
    const [target] = await db.insert(schema.socialAccounts).values({
      tenantDomain: domain, marketId: variant === "other-market" ? otherMarket : marketId, createdBy: userId,
      platform: "instagram", accountName: "Explicit bulk target", status: "active",
    }).returning();
    const [standalone] = await db.insert(schema.generatedPosts).values({
      tenantDomain: domain, platform: "instagram", socialAccountId: accounts[0], content: "Ordinary draft", status: "draft",
    }).returning();
    if (variant === "other-market") mocks.ctx.marketId = otherMarket;
    const body = { socialAccountId: target.id, ...(variant === "empty" ? { postIds: [] } : variant === "other-market" ? { postIds: before.map(p => p.id) } : {}) };
    const response = await request(app).post("/api/generated-posts/bulk-reassign-account").send(body);
    expect(response.status).toBe(200);
    if (variant === "other-market") expect(response.body.updated).toBe(0);
    expect(await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id))).toEqual(before);
    expect(await db.select().from(schema.campaignSocialAccounts).where(and(eq(schema.campaignSocialAccounts.campaignId, id), eq(schema.campaignSocialAccounts.socialAccountId, target.id)))).toHaveLength(0);
    const slots = await db.select().from(schema.campaignRotationSlots).where(eq(schema.campaignRotationSlots.campaignId, id));
    expect(slots.map(s => s.socialAccountId).sort()).toEqual(initial.slots.map((s: any) => s.socialAccountId).sort());
    const [ordinary] = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.id, standalone.id));
    expect(ordinary.socialAccountId).toBe(variant === "other-market" ? standalone.socialAccountId : target.id);
  });
  it.each([false, true])("recovers a deleted slot without duplicating its siblings (confirmed=%s)", async confirmed => {
    const id = await newCampaign();
    await request(app).post(`/api/campaigns/${id}/rotation`).send({ ...planInput(), numberOfDays: 1 });
    const initial = await batch(id);
    if (confirmed) expect((await request(app).post(`/api/campaigns/${id}/rotation/confirm`)).status).toBe(200);
    const removed = initial.slots[0], sibling = initial.slots[1];
    const [before] = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.id, sibling.postId));
    await db.delete(schema.generatedPosts).where(eq(schema.generatedPosts.id, removed.postId));
    if (!confirmed) {
      const snapshot = (await request(app).get(`/api/campaigns/${id}/rotation`)).body;
      expect(snapshot.slots.find((s: any) => s.id === removed.id)).toMatchObject({ status: "failed", postId: null });
      expect((await request(app).post(`/api/campaigns/${id}/rotation/confirm`)).status).toBe(409);
    }
    const resumed = await batch(id);
    expect(resumed.slots.every((s: any) => s.status === "generated" && s.postId)).toBe(true);
    const posts = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id));
    expect(posts).toHaveLength(2);
    expect(posts.find(p => p.id === sibling.postId)).toEqual(before);
    const recovered = posts.find(p => p.id === removed.postId)!;
    expect(recovered.status).toBe("draft");
    expect(!!recovered.scheduledDate).toBe(confirmed);
    if (!confirmed) expect((await request(app).post(`/api/campaigns/${id}/rotation/confirm`)).status).toBe(200);
    expect(mocks.complete).toHaveBeenCalledTimes(3);
  });
  it("generates a 151-day single-print collection from one click without truncation", async () => {
    const id = await newCampaign();
    const saved = await request(app).post(`/api/campaigns/${id}/rotation`).send({
      ...planInput(), assetIds: [assets[0]], accountIds: [accounts[0]], numberOfDays: 151,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.slots).toHaveLength(151);
    const state = await batch(id);
    expect(lastChunks).toBe(16);
    expect(state.running).toBe(false);
    expect(state.slots.filter((s: any) => s.postId)).toHaveLength(151);
    const posts = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id));
    expect(posts).toHaveLength(151);
    expect(posts.every(p => p.sourceAssetId === assets[0] && p.status === "draft" && !p.scheduledDate)).toBe(true);
    await batch(id);
    expect(mocks.complete).toHaveBeenCalledTimes(151);
    expect((await request(app).post(`/api/campaigns/${id}/rotation/confirm`)).status).toBe(200);
  }, 60000);
  it("cancels a whole-plan run mid-way: no posts after the cancel, completed drafts kept, resume fills the rest", async () => {
    const id = await newCampaign();
    await request(app).post(`/api/campaigns/${id}/rotation`).send(planInput());
    let finish!: (value: any) => void;
    let entered!: () => void;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    for (let i = 0; i < 12; i++) mocks.complete.mockResolvedValueOnce({ text: "A source-grounded artwork caption." });
    mocks.complete.mockImplementationOnce(() => { entered(); return new Promise(resolve => { finish = resolve; }); });
    expect((await request(app).post(`/api/campaigns/${id}/rotation/generate`).send({})).status).toBe(202);
    await mocks.queued.shift()!(new AbortController().signal);
    expect(mocks.queued).toHaveLength(1);
    const mid = (await request(app).get(`/api/campaigns/${id}/rotation`)).body;
    expect(mid.running).toBe(true);
    expect(mid.progress).toMatchObject({ total: 24, processed: 10 });
    const running = mocks.queued.shift()!(new AbortController().signal);
    await enteredPromise;
    expect((await request(app).post(`/api/campaigns/${id}/rotation/cancel`)).status).toBe(200);
    await expect(running).rejects.toThrow("cancelled");
    finish({ text: "Late caption" });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(mocks.queued).toHaveLength(0);
    const after = await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id));
    expect(after).toHaveLength(12);
    const stopped = (await request(app).get(`/api/campaigns/${id}/rotation`)).body;
    expect(stopped.running).toBe(false);
    expect(stopped.slots.some((s: any) => s.status === "generating")).toBe(false);
    const resumed = await batch(id);
    expect(resumed.slots.every((s: any) => s.status === "generated" && s.postId)).toBe(true);
    expect(await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id))).toHaveLength(24);
  }, 30000);
  it("keeps the claim while a chained chunk waits behind other queued work longer than the lease", async () => {
    const timing = (await import("../../services/catalog-rotation")).rotationTiming;
    const saved = { ...timing };
    Object.assign(timing, { leaseMs: 400, queueHeartbeatMs: 50 });
    try {
      const id = await newCampaign();
      await request(app).post(`/api/campaigns/${id}/rotation`).send(planInput());
      expect((await request(app).post(`/api/campaigns/${id}/rotation/generate`).send({})).status).toBe(202);
      // Initial queue wait, then a handoff wait, each well past the lease.
      await new Promise(resolve => setTimeout(resolve, 1200));
      expect((await request(app).get(`/api/campaigns/${id}/rotation`)).body.running).toBe(true);
      await mocks.queued.shift()!(new AbortController().signal);
      expect(mocks.queued).toHaveLength(1);
      await new Promise(resolve => setTimeout(resolve, 1200));
      const waiting = (await request(app).get(`/api/campaigns/${id}/rotation`)).body;
      expect(waiting.running).toBe(true);
      expect(waiting.progress).toMatchObject({ total: 24, processed: 10 });
      await drain();
      const done = (await request(app).get(`/api/campaigns/${id}/rotation`)).body;
      expect(done.running).toBe(false);
      expect(done.slots.every((s: any) => s.status === "generated" && s.postId)).toBe(true);
    } finally { Object.assign(timing, saved); }
  }, 30000);
  it("chains early instead of hitting the chunk deadline when healthy generation is slow", async () => {
    const timing = (await import("../../services/catalog-rotation")).rotationTiming;
    const saved = { ...timing };
    Object.assign(timing, { chunkBudgetMs: 150 });
    try {
      const id = await newCampaign();
      await request(app).post(`/api/campaigns/${id}/rotation`).send(planInput());
      mocks.complete.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ text: "A slow but healthy caption." }), 60)));
      const state = await batch(id);
      expect(lastChunks).toBeGreaterThan(3);
      expect(state.running).toBe(false);
      expect(state.slots.every((s: any) => s.status === "generated" && s.postId)).toBe(true);
      expect(mocks.complete).toHaveBeenCalledTimes(24);
    } finally { Object.assign(timing, saved); }
  }, 30000);
  it("releases a stalled run whose lease expired so the editor can retry, and keeps a progressing lease alive", async () => {
    const id = await newCampaign();
    await request(app).post(`/api/campaigns/${id}/rotation`).send(planInput());
    expect((await request(app).post(`/api/campaigns/${id}/rotation/generate`).send({})).status).toBe(202);
    const [claimed] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, id));
    await new Promise(resolve => setTimeout(resolve, 20));
    await mocks.queued.shift()!(new AbortController().signal);
    const [renewed] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, id));
    expect(renewed.rotationRunToken).toBe(claimed.rotationRunToken);
    expect(renewed.rotationRunExpiresAt!.getTime()).toBeGreaterThan(claimed.rotationRunExpiresAt!.getTime());
    // Simulate a stall: the lease lapses before the chained chunk makes progress.
    await db.update(schema.campaigns).set({ rotationRunExpiresAt: new Date(Date.now() - 1000) }).where(eq(schema.campaigns.id, id));
    const snapshot = (await request(app).get(`/api/campaigns/${id}/rotation`)).body;
    expect(snapshot.running).toBe(false);
    await expect(mocks.queued.shift()!(new AbortController().signal)).rejects.toThrow(/cancelled|expired/);
    expect(mocks.queued).toHaveLength(0);
    expect(await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id))).toHaveLength(10);
    const resumed = await batch(id);
    expect(resumed.slots.filter((s: any) => s.postId)).toHaveLength(24);
  }, 30000);
  it("cancels in-flight AI before persistence and resumes without duplicating completed slots", async () => {
    const id = await newCampaign();
    await request(app).post(`/api/campaigns/${id}/rotation`).send({ ...planInput(), numberOfDays: 1 });
    let finish!: (value: any) => void;
    let entered!: () => void;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    mocks.complete.mockImplementationOnce(() => { entered(); return new Promise(resolve => { finish = resolve; }); });
    await request(app).post(`/api/campaigns/${id}/rotation/generate`).send({});
    expect((await request(app).post(`/api/campaigns/${id}/rotation/generate`).send({})).status).toBe(409);
    const running = mocks.queued.shift()!();
    await enteredPromise;
    expect((await request(app).post(`/api/campaigns/${id}/rotation/cancel`)).status).toBe(200);
    finish({ text: "Late caption" });
    await expect(running).rejects.toThrow("cancelled");
    expect(await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id))).toHaveLength(0);
    const resumed = await batch(id);
    expect(resumed.slots.every((s: any) => s.status === "generated")).toBe(true);
    expect(await db.select().from(schema.generatedPosts).where(eq(schema.generatedPosts.campaignId, id))).toHaveLength(2);
  });
});
