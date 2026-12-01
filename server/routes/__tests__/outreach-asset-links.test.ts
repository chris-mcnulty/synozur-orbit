import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), record: vi.fn(), getFile: vi.fn(), download: vi.fn() }));
// The real bot detection lives beside link helpers that import the database client.
vi.mock("../../db", () => ({ db: {} }));
vi.mock("../../services/outreach-asset-links-service", () => ({ resolveAssetLink: mocks.resolve, recordAssetOpen: mocks.record }));
vi.mock("../../replit_integrations/object_storage/objectStorage", () => ({
  ObjectNotFoundError: class extends Error {},
  ObjectStorageService: class { getObjectEntityFile = mocks.getFile; downloadObject = mocks.download; },
}));
import { registerOutreachAssetLinkRoutes, requestPublicBaseUrl } from "../outreach-asset-links";

const TOKEN = "A".repeat(32);
const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15";
const resolved = (asset: Record<string, unknown> | null) => ({
  link: { id: "l1", token: TOKEN, tenantDomain: "acme.com", campaignId: "c1", lastOpenedAt: null },
  asset: asset && { id: "a1", title: "AI FinOps Playbook", status: "active", url: null, fileUrl: null, ...asset },
  contactId: "contact-1", campaignName: "AI ROI plays",
});
let app: ReturnType<typeof express>;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.record.mockResolvedValue(undefined);
  mocks.getFile.mockResolvedValue({ name: "file" });
  mocks.download.mockImplementation(async (_file: unknown, res: any) => { res.type("application/pdf").send("%PDF"); });
  app = express(); app.set("trust proxy", 1); registerOutreachAssetLinkRoutes(app);
  app.get("/base", (req, res) => res.send(requestPublicBaseUrl(req)));
});

describe("GET /d/:token", () => {
  it("redirects to the asset's web address and counts a person's open", async () => {
    mocks.resolve.mockResolvedValue(resolved({ url: "https://example.com/playbook" }));
    const res = await request(app).get(`/d/${TOKEN}`).set("User-Agent", BROWSER);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("https://example.com/playbook");
    expect(mocks.record).toHaveBeenCalledTimes(1);
  });

  it("streams an uploaded file inline without making it public", async () => {
    mocks.resolve.mockResolvedValue(resolved({ fileUrl: "/objects/uploads/abc.pdf" }));
    const res = await request(app).get(`/d/${TOKEN}`).set("User-Agent", BROWSER);
    expect(res.status).toBe(200);
    expect(mocks.getFile).toHaveBeenCalledWith("/objects/uploads/abc.pdf");
    expect(res.headers["content-disposition"]).toBe('inline; filename="AI FinOps Playbook.pdf"');
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
  });

  it("doesn't count link previews, bots or HEAD checks", async () => {
    mocks.resolve.mockResolvedValue(resolved({ url: "https://example.com/playbook" }));
    await request(app).get(`/d/${TOKEN}`).set("User-Agent", "Slackbot-LinkExpanding 1.0");
    await request(app).get(`/d/${TOKEN}`);
    await request(app).head(`/d/${TOKEN}`).set("User-Agent", BROWSER);
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("refuses malformed, unknown and archived links", async () => {
    expect((await request(app).get("/d/not-a-token")).status).toBe(404);
    expect(mocks.resolve).not.toHaveBeenCalled();
    mocks.resolve.mockResolvedValue(null);
    expect((await request(app).get(`/d/${TOKEN}`)).status).toBe(404);
    mocks.resolve.mockResolvedValue(resolved({ url: "https://example.com/x", status: "archived" }));
    expect((await request(app).get(`/d/${TOKEN}`).set("User-Agent", BROWSER)).status).toBe(404);
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("still opens the asset when counting fails", async () => {
    mocks.resolve.mockResolvedValue(resolved({ url: "https://example.com/playbook" }));
    mocks.record.mockRejectedValue(new Error("db down"));
    expect((await request(app).get(`/d/${TOKEN}`).set("User-Agent", BROWSER)).status).toBe(302);
  });
});

describe("requestPublicBaseUrl", () => {
  it("uses the request's own protocol and host", async () => {
    const res = await request(app).get("/base").set("Host", "orbit.example.com").set("X-Forwarded-Proto", "https");
    expect(res.text).toBe("https://orbit.example.com");
  });
});
