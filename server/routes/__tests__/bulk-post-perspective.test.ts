import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { GeneratedPost } from "@shared/schema";

const { queue, writes, predicates, scope, allowed, mockDb } = vi.hoisted(() => {
  const queue: any[][] = [];
  const writes: any[] = [];
  const predicates: any[] = [];
  const scope = { tenantDomain: "company.test", marketId: "market-one" };
  const allowed = { value: true };
  const mockDb: any = {
    select: () => ({
      from: () => ({
        where: (where: any) => {
          predicates.push(where);
          const rows = queue.shift() ?? [];
          return { then: (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject),
            for: () => Promise.resolve(rows) };
        },
      }),
    }),
    update: () => ({
      set: (values: any) => ({
        where: (where: any) => { writes.push(values); predicates.push(where); return Promise.resolve([]); },
      }),
    }),
    transaction: async (fn: any) => fn(mockDb),
  };
  return { queue, writes, predicates, scope, allowed, mockDb };
});
vi.mock("../../db", () => ({ db: mockDb }));
vi.mock("../../context", () => ({ getRequestContext: async () => scope }));
vi.mock("../helpers", () => ({
  guardFeature: async (_req: any, res: any) => {
    if (!allowed.value) res.status(403).json({ error: "Feature unavailable" });
    return allowed.value;
  },
}));
import { registerBulkPostPerspectiveRoutes } from "../bulk-post-perspective";
import { draftPerspectiveFingerprint, signPerspectivePreview } from "../../services/bulk-post-perspective";

const post = {
  id: "post-one", campaignId: "campaign", socialAccountId: "account", tenantDomain: "company.test",
  platform: "facebook", status: "draft", content: "I invite you on Dec 9 at 11 AM.",
  editedContent: null, updatedAt: new Date("2026-11-30T12:00:00Z"),
  publishAttemptCount: 0, overrideImageUrl: "/event.png", scheduledDate: new Date("2026-12-04"),
  hashtags: ["TribalNet"], linkUrl: "https://event.test", rewriteLineage: [],
} as unknown as GeneratedPost;
const corrected = "Join us on Dec 9 at 11 AM.";
const generate = vi.fn();
function app(userId = "operator") {
  const server = express();
  server.use(express.json());
  server.use((req: any, _res, next) => { req.session = { userId }; next(); });
  registerBulkPostPerspectiveRoutes(server, generate);
  return server;
}
function token(changes = {}) {
  return signPerspectivePreview({
    postId: post.id, tenantDomain: scope.tenantDomain, marketId: scope.marketId,
    userId: "operator", fingerprint: draftPerspectiveFingerprint(post),
    perspective: "first_person_company", after: corrected, model: "test",
    expiresAt: Date.now() + 60_000, ...changes,
  });
}
const url = `/api/generated-posts/${post.id}/perspective-`;
beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-only-bulk-route-signing-key");
  queue.length = 0; writes.length = 0; predicates.length = 0;
  scope.tenantDomain = "company.test"; scope.marketId = "market-one"; allowed.value = true;
  generate.mockReset().mockResolvedValue({ variants: [corrected], model: "test" });
});
afterEach(() => vi.unstubAllEnvs());

describe("bulk perspective preview", () => {
  it("previews without writes and retains the account and explicit narrator in the generator", async () => {
    queue.push([post], [{ id: "campaign" }], [{ id: "account", platform: "facebook" }]);
    const response = await request(app()).post(`${url}preview`).send({ writingPerspective: "first_person_company" });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: post.id, before: post.content, after: corrected });
    expect(response.body.token).toBeTruthy();
    expect(writes).toEqual([]);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({
      account: expect.objectContaining({ id: "account" }), tenantDomain: scope.tenantDomain,
      body: expect.objectContaining({ draft: post.content, variantCount: 1, writingPerspective: "first_person_company" }),
    }));
    const sql = predicates.map(where => new PgDialect().sqlToQuery(where));
    expect(sql[0].params).toContain(scope.tenantDomain);
    expect(sql[1].params).toContain(scope.marketId);
  });
  it("rejects invalid perspective before loading or generating", async () => {
    expect((await request(app()).post(`${url}preview`).send({ writingPerspective: "bad" })).status).toBe(400);
    expect(generate).not.toHaveBeenCalled();
  });
  it("rejects unavailable workspace ownership", async () => {
    queue.push([post], []);
    expect((await request(app()).post(`${url}preview`).send({ writingPerspective: "third_person" })).status).toBe(404);
    expect(generate).not.toHaveBeenCalled();
  });
  it.each(["approved", "exported", "published", "deleted"])("never generates for %s posts", async (status) => {
    queue.push([{ ...post, status }], [{ id: "campaign" }]);
    expect((await request(app()).post(`${url}preview`).send({ writingPerspective: "first_person_company" })).status).toBe(409);
    expect(generate).not.toHaveBeenCalled();
  });
  it("rejects changed factual tokens and leaves the original intact", async () => {
    queue.push([post], [{ id: "campaign" }], [{ id: "account" }]);
    generate.mockResolvedValue({ variants: ["Join us on Dec 2 at 11 AM."], model: "test" });
    expect((await request(app()).post(`${url}preview`).send({ writingPerspective: "first_person_company" })).status).toBe(500);
    expect(writes).toEqual([]);
  });
  it("propagates model failure without saving", async () => {
    queue.push([post], [{ id: "campaign" }], [{ id: "account" }]);
    generate.mockRejectedValue(Object.assign(new Error("Provider rate limit"), { status: 429 }));
    expect((await request(app()).post(`${url}preview`).send({ writingPerspective: "first_person_company" })).status).toBe(429);
    expect(writes).toEqual([]);
  });
});

describe("bulk perspective apply", () => {
  it("changes text only, retains the original copy and metadata and never approves", async () => {
    queue.push([post], [{ id: "campaign" }]);
    const response = await request(app()).post(`${url}apply`).send({ token: token() });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: post.id, status: "applied" });
    expect(writes).toHaveLength(1);
    expect(Object.keys(writes[0]).sort()).toEqual(["editedContent", "rewriteLineage", "updatedAt"]);
    expect(writes[0].editedContent).toBe(corrected);
    expect(writes[0].rewriteLineage[0].by).toBe("operator");
    expect(generate).not.toHaveBeenCalled();
  });
  it.each([
    { tenantDomain: "other.test" }, { marketId: "other-market" }, { userId: "other-user" },
    { postId: "another-post" }, { expiresAt: 1 },
  ])("rejects foreign or expired previews", async (change) => {
    expect((await request(app()).post(`${url}apply`).send({ token: token(change) })).status).toBe(409);
    expect(writes).toEqual([]);
  });
  it.each([
    { editedContent: "Manual edit" }, { status: "approved" }, { publishClaimToken: "claim" },
    { publishAttemptCount: 1 }, { overrideImageUrl: "/new.png" }, { scheduledDate: new Date("2026-12-05") },
  ])("rejects concurrent post changes", async (change) => {
    queue.push([{ ...post, ...change }], [{ id: "campaign" }]);
    expect((await request(app()).post(`${url}apply`).send({ token: token() })).status).toBe(409);
    expect(writes).toEqual([]);
  });
  it("rejects replay after a successful apply", async () => {
    const preview = token();
    queue.push([post], [{ id: "campaign" }]);
    expect((await request(app()).post(`${url}apply`).send({ token: preview })).status).toBe(200);
    queue.push([{ ...post, editedContent: corrected, updatedAt: new Date() }], [{ id: "campaign" }]);
    expect((await request(app()).post(`${url}apply`).send({ token: preview })).status).toBe(409);
    expect(writes).toHaveLength(1);
  });
  it("respects the server feature gate", async () => {
    allowed.value = false;
    expect((await request(app()).post(`${url}apply`).send({ token: token() })).status).toBe(403);
    expect(writes).toEqual([]);
  });
});
