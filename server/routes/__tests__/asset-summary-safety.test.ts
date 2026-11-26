import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { PgDialect } from "drizzle-orm/pg-core";

const state = vi.hoisted(() => ({
  reads: [] as any[][],
  writes: [] as { values: any; condition?: any }[],
  queries: [] as any[],
}));
vi.mock("../../db", () => {
  const db: any = {
    execute: async () => [],
    select: () => {
      const rows = state.reads.shift() ?? [];
      const chain: any = {
        from: () => chain, where: (condition: any) => { state.queries.push(condition); return chain; }, for: () => chain,
        limit: () => chain,
        then: (resolve: any) => Promise.resolve(rows).then(resolve),
      };
      return chain;
    },
    update: () => ({
      set: (values: any) => {
        const write: any = { values };
        state.writes.push(write);
        return {
          where: (condition: any) => {
            write.condition = condition;
            const rows = [{ id: "asset-1", ...values }];
            return { returning: async () => rows, then: (resolve: any) => Promise.resolve(rows).then(resolve) };
          },
        };
      },
    }),
    insert: () => ({
      values: (values: any) => {
        state.writes.push({ values });
        return { returning: async () => [{ id: "asset-1", ...values }], then: (resolve: any) => Promise.resolve().then(resolve) };
      },
    }),
    transaction: (fn: any) => fn(db),
  };
  return { db };
});
vi.mock("../../context", () => ({
  getRequestContext: async () => ({ tenantDomain: "tenant.test", marketId: "market-1", userId: "user-1" }),
}));
vi.mock("../../storage", () => ({ storage: { getTenantByDomain: async () => ({ plan: "enterprise" }) } }));
vi.mock("../../services/plan-policy", () => ({ checkFeatureAccessAsync: async () => ({ allowed: true }) }));
vi.mock("../helpers", () => ({ guardManualAction: async () => true }));
vi.mock("../../services/ai-provider", () => ({ completeForFeature: vi.fn() }));
vi.mock("../../services/headless-crawler", () => ({ isHeadlessAvailable: () => false }));
vi.mock("../../services/strategic-context", () => ({}));
vi.mock("../../services/campaign-generation-context", () => ({}));
vi.mock("../../services/founding-signals", () => ({}));
vi.mock("../../services/conference-promotion-service", () => ({}));
vi.mock("../../services/job-queue", () => ({}));
vi.mock("../../services/artifact-storage-helper", () => ({}));
vi.mock("../../services/email-campaign-sender", () => ({}));
vi.mock("../../services/email-sections-renderer", () => ({}));
vi.mock("../../services/website-mcp-client", () => ({
  getWebsiteConnection: async () => ({ enabled: true, endpoint: "https://website.test/api/mcp" }),
  searchPublishedPosts: async () => [{ id: "post-1", title: "Acme review", slug: "review", excerpt: "Acme assigns owners." }],
}));
import { completeForFeature } from "../../services/ai-provider";
import { registerSaturnMarketingRoutes } from "../marketing-saturn";

const ai = vi.mocked(completeForFeature);
const asset = { id: "asset-1", title: "Acme review", description: "Acme assigns owners.", content: "", url: "https://website.test/review", aiSummary: "Human saved copy" };
const reply = (text: string) => ({ text }) as Awaited<ReturnType<typeof completeForFeature>>;
let app: express.Express;

beforeEach(() => {
  vi.clearAllMocks();
  state.reads.length = 0;
  state.writes.length = 0;
  state.queries.length = 0;
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).session = { userId: "user-1" }; next(); });
  registerSaturnMarketingRoutes(app);
});

describe("shared asset summary caller safety", () => {
  it.each([[], null, "asset-1", [""], [12], Array(1001).fill("asset-1")])("rejects malformed explicit selections instead of generating for the workspace: %j", async assetIds => {
    const res = await request(app).post("/api/content-assets/generate-summaries").send({ assetIds });
    expect(res.status).toBe(400);
    expect(state.queries).toEqual([]);
    expect(ai).not.toHaveBeenCalled();
  });

  it("scopes selected regeneration to exact IDs, tenant and market and changes only the summary", async () => {
    state.reads.push([asset], []);
    ai.mockResolvedValue(reply("Acme assigns owners."));
    const res = await request(app).post("/api/content-assets/generate-summaries").send({ assetIds: ["asset-1", "asset-other-page"] });
    expect(res.body.queued).toBe(1);
    const selection = new PgDialect().sqlToQuery(state.queries[0]);
    expect(selection.params).toEqual(expect.arrayContaining(["tenant.test", "market-1", "asset-1", "asset-other-page"]));
    expect(selection.sql).toContain('"tenant_domain"');
    expect(selection.sql).toContain('"market_id"');
    expect(selection.sql).toContain('"id" in');
    await vi.waitFor(() => expect(state.writes).toHaveLength(1));
    expect(Object.keys(state.writes[0].values).sort()).toEqual(["aiSummary", "updatedAt"]);
  });

  it("leaves a prior summary untouched when explicit single regeneration fails", async () => {
    state.reads.push([asset], []); // asset, voice documents
    ai.mockResolvedValue(reply("What if the best review worked?"));
    const res = await request(app).post("/api/content-assets/asset-1/generate-summary").send({});
    expect(res.status).toBe(500);
    expect(res.body.error).toContain("No summary was saved");
    expect(state.writes).toEqual([]);
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it("persists accepted single regeneration only after the shared gate", async () => {
    state.reads.push([asset], []);
    ai.mockResolvedValueOnce(reply("What if reviews worked? Acme assigns owners."))
      .mockResolvedValueOnce(reply("Acme assigns owners."));
    const res = await request(app).post("/api/content-assets/asset-1/generate-summary").send({});
    expect(res.status).toBe(200);
    expect(res.body.aiSummary).toBe("Acme assigns owners.");
    expect(state.writes).toHaveLength(1);
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it.each([{}, { assetIds: ["asset-1"] }])("keeps failed bulk generation/regeneration from updating saved copy: %j", async body => {
    state.reads.push([asset], []);
    ai.mockResolvedValue(reply("What if the best review worked?"));
    const res = await request(app).post("/api/content-assets/generate-summaries").send(body);
    expect(res.body.queued).toBe(1);
    await vi.waitFor(() => expect(ai).toHaveBeenCalledTimes(2));
    expect(state.writes).toEqual([]);
  });

  it("does not overwrite a human edit during missing-summary background generation", async () => {
    state.reads.push([{ ...asset, aiSummary: null }], []);
    ai.mockResolvedValue(reply("Acme assigns owners."));
    await request(app).post("/api/content-assets/generate-summaries").send({});
    await vi.waitFor(() => expect(state.writes).toHaveLength(1));
    const query = new PgDialect().sqlToQuery(state.writes[0].condition);
    expect(query.sql).toContain('"ai_summary" IS NULL');
  });

  it.each([
    ["/api/content-assets/import-from-website", {}, [[], [{ id: "category-1" }], [{ ...asset, aiSummary: null }], []]],
    ["/api/mcp-website/import", { posts: [{ mcpId: "post-1", assetType: "blog_post", title: "Acme review", slug: "review", excerpt: "Acme assigns owners." }] }, [[{ id: "category-1" }], [{ ...asset, aiSummary: null }], []]],
  ] as const)("keeps %s imports usable when optional summary generation is rejected", async (path, body, reads) => {
    state.reads.push(...reads.map(rows => [...rows]));
    ai.mockResolvedValue(reply("What if the best review worked?"));
    const res = await request(app).post(path).send(body);
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(ai).toHaveBeenCalledTimes(2));
    expect(state.writes).toHaveLength(1); // imported asset, no rejected summary write
    expect(state.writes[0].values.title).toBe("Acme review");
    expect(state.writes[0].values.aiSummary).toBeUndefined();
  });

  it("guards accepted optional import summaries against later human edits", async () => {
    state.reads.push([], [{ id: "category-1" }], [{ ...asset, aiSummary: null }], []);
    ai.mockResolvedValue(reply("Acme assigns owners."));
    await request(app).post("/api/content-assets/import-from-website").send({});
    await vi.waitFor(() => expect(state.writes).toHaveLength(2));
    const summaryWrite = state.writes[1];
    expect(summaryWrite.values.aiSummary).toBe("Acme assigns owners.");
    const query = new PgDialect().sqlToQuery(summaryWrite.condition);
    expect(query.sql).toContain('"ai_summary" IS NULL');
    expect(query.params).toContain("tenant.test");
    expect(query.params).toContain("market-1");
  });

  it("stores manual summaries unchanged on create and edit without calling AI", async () => {
    const manual = "What if the best review worked? This isn't X. It's Y.";
    const created = await request(app).post("/api/content-assets").send({ title: "Review", aiSummary: manual });
    expect(created.status).toBe(201);
    state.reads.push([{ leadImageUrl: null }]);
    const edited = await request(app).patch("/api/content-assets/asset-1").send({ aiSummary: manual });
    expect(edited.status).toBe(200);
    expect(state.writes.map(write => write.values.aiSummary)).toEqual([manual, manual]);
    expect(ai).not.toHaveBeenCalled();
  });
});
