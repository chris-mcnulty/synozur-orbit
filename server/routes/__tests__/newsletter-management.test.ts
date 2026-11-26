import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { z } from "zod";

const state = vi.hoisted(() => ({
  allowed: true,
  list: vi.fn(),
  detail: vi.fn(),
  filters: vi.fn(),
  legacy: vi.fn(),
}));
vi.mock("../../context", () => ({
  getRequestContext: vi.fn().mockResolvedValue({ tenantDomain: "a.example.test", marketId: "market-a" }),
}));
vi.mock("../../services/newsletter-management", () => ({
  listSavedNewsletters: state.list,
  getSavedNewsletter: state.detail,
  getNewsletterFilters: state.filters,
}));
vi.mock("../../db", () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ orderBy: state.legacy }) }) }) },
}));
import { registerNewsletterReadRoutes } from "../newsletter-management";

function app() {
  const app = express();
  registerNewsletterReadRoutes(app, async (_req, res, feature) => {
    expect(feature).toBe("emailNewsletters");
    if (!state.allowed) { res.status(403).json({ error: "Not allowed" }); return false; }
    return true;
  });
  return app;
}
beforeEach(() => {
  vi.clearAllMocks();
  state.allowed = true;
  state.list.mockResolvedValue({ items: [], total: 0, hasMore: false, page: 1, pageSize: 25 });
  state.detail.mockResolvedValue(undefined);
  state.filters.mockResolvedValue({ labels: ["Monthly"], campaigns: [] });
  state.legacy.mockResolvedValue([{ id: "legacy-consumer", htmlBody: "<p>Full legacy body</p>" }]);
});
describe("newsletter read endpoints", () => {
  it("opts management into pagination and passes all filters with the authenticated scope", async () => {
    const result = await request(app()).get("/api/email/saved?page=2&pageSize=25&q=monthly&status=approved&from=2026-01-01&label=Newsletter&campaignId=campaign-a");
    expect(result.status).toBe(200);
    expect(state.list).toHaveBeenCalledWith(
      { tenantDomain: "a.example.test", marketId: "market-a" },
      expect.objectContaining({ page: "2", q: "monthly", status: "approved", from: "2026-01-01", label: "Newsletter", campaignId: "campaign-a" }),
    );
    expect(state.legacy).not.toHaveBeenCalled();
  });
  it("preserves the existing bare-array contract for older consumers", async () => {
    const result = await request(app()).get("/api/email/saved");
    expect(result.status).toBe(200);
    expect(Array.isArray(result.body)).toBe(true);
    expect(result.body[0].htmlBody).toContain("Full legacy body");
    expect(state.list).not.toHaveBeenCalled();
  });
  it("matches filters before the item ID route", async () => {
    const result = await request(app()).get("/api/email/saved/filters");
    expect(result.status).toBe(200);
    expect(result.body.labels).toEqual(["Monthly"]);
    expect(state.detail).not.toHaveBeenCalled();
  });
  it("fetches only a scoped detail and gives a missing or foreign ID a 404", async () => {
    state.detail.mockResolvedValueOnce({ id: "email-a", htmlBody: "<p>Detail</p>" });
    expect((await request(app()).get("/api/email/saved/email-a")).body.htmlBody).toBe("<p>Detail</p>");
    expect(state.detail).toHaveBeenCalledWith({ tenantDomain: "a.example.test", marketId: "market-a" }, "email-a");
    expect((await request(app()).get("/api/email/saved/foreign-id")).status).toBe(404);
  });
  it("returns validation errors instead of quietly ignoring malformed filters", async () => {
    const parsed = z.number().safeParse("invalid");
    if (parsed.success) throw new Error("Expected validation failure");
    state.list.mockRejectedValueOnce(parsed.error);
    expect((await request(app()).get("/api/email/saved?page=no")).status).toBe(400);
  });
  it.each(["/api/email/saved?page=1", "/api/email/saved/filters", "/api/email/saved/email-a"])("feature-gates %s before loading content", async url => {
    state.allowed = false;
    expect((await request(app()).get(url)).status).toBe(403);
    expect(state.list).not.toHaveBeenCalled();
    expect(state.detail).not.toHaveBeenCalled();
    expect(state.filters).not.toHaveBeenCalled();
  });
});
