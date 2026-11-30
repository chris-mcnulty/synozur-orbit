import { beforeEach, describe, expect, it, vi } from "vitest";
import type { contentAssets } from "@shared/schema";

const mocks = vi.hoisted(() => ({
  extract: vi.fn(), transaction: vi.fn(), update: vi.fn(), set: vi.fn(),
  where: vi.fn(), returning: vi.fn(),
}));
vi.mock("../../db", () => ({ db: { transaction: mocks.transaction } }));
vi.mock("../content-extraction", () => ({ extractContentFromUrl: mocks.extract }));
import { refreshCampaignSourceAssets } from "../campaign-source-refresh";

type Asset = typeof contentAssets.$inferSelect;
const scope = { tenantDomain: "example.com", marketId: "market" };
function asset(patch: Partial<Asset> = {}): Asset {
  return {
    id: "source", ...scope, title: "Old event", content: "Removed speaker and old date",
    description: "Old description", aiSummary: "Old summary",
    url: "https://example.com/event", extractionStatus: "extracted", status: "active",
    updatedAt: new Date("2026-11-30T12:00:00.123Z"),
    leadImageUrl: "/keep-image.jpg",
    ...patch,
  } as Asset;
}
describe("campaign source refreshing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.extract.mockResolvedValue({
      title: "Current event", description: "Current description",
      content: "Current speakers and dates", aiSummary: null,
      leadImageUrl: "/different-image.jpg",
    });
    mocks.transaction.mockImplementation(async work => work({ update: mocks.update }));
    mocks.update.mockReturnValue({ set: mocks.set });
    mocks.set.mockReturnValue({ where: mocks.where });
    mocks.where.mockReturnValue({ returning: mocks.returning });
    mocks.returning.mockResolvedValue([{ id: "source" }]);
  });
  it("refreshes text before generation and clears stale summaries without changing images or identity", async () => {
    const original = asset();
    const [fresh] = await refreshCampaignSourceAssets([original], scope);
    expect(mocks.extract).toHaveBeenCalledWith(original.url, undefined, { skipSummary: true, requirePageContent: true });
    expect(fresh).toMatchObject({
      id: original.id, title: "Current event", description: "Current description",
      content: "Current speakers and dates", aiSummary: null,
      leadImageUrl: original.leadImageUrl, url: original.url,
    });
    expect(Object.keys(mocks.set.mock.calls[0][0]).sort()).toEqual([
      "aiSummary", "content", "description", "title", "updatedAt",
    ]);
    expect(original.content).toContain("Removed speaker");
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });
  it.each([
    { url: null }, { extractionStatus: "manual" }, { extractionStatus: "none" },
    { status: "archived" },
  ])("never overwrites manual drafts, unextracted assets or archived content: %j", async patch => {
    const original = asset(patch);
    expect(await refreshCampaignSourceAssets([original], scope)).toEqual([original]);
    expect(mocks.extract).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("fetches duplicate linked sources once and returns fresh text in both positions", async () => {
    const results = await refreshCampaignSourceAssets([asset(), asset()], scope);
    expect(mocks.extract).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(results.map(r => r.title)).toEqual(["Current event", "Current event"]);
  });
  it("does not save any sources when a later page fails", async () => {
    mocks.extract.mockResolvedValueOnce({ title: "Fresh", content: "Fresh page" }).mockRejectedValueOnce(new Error("503"));
    await expect(refreshCampaignSourceAssets([asset(), asset({ id: "second" })], scope)).rejects.toThrow("Generation stopped");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("stops on a concurrent edit instead of overwriting it or generating from the stale snapshot", async () => {
    mocks.returning.mockResolvedValue([]);
    await expect(refreshCampaignSourceAssets([asset()], scope)).rejects.toThrow("source changed");
  });
  it.each([{ tenantDomain: "elsewhere.com" }, { marketId: "elsewhere" }])("rejects foreign scope: %j", async patch => {
    await expect(refreshCampaignSourceAssets([asset(patch)], scope)).rejects.toThrow("outside the active workspace");
    expect(mocks.extract).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("does not fetch or save after cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(refreshCampaignSourceAssets([asset()], scope, controller.signal)).rejects.toThrow("cancelled");
    expect(mocks.extract).not.toHaveBeenCalled();
  });
  it("does not save when cancelled during a fetch", async () => {
    const controller = new AbortController();
    mocks.extract.mockImplementationOnce(async () => { controller.abort(); return {}; });
    await expect(refreshCampaignSourceAssets([asset()], scope, controller.signal)).rejects.toThrow("cancelled");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
