import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ current: [] as any[], sets: [] as any[], append: vi.fn(), recompute: vi.fn() }));
vi.mock("../../db", () => {
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ for: async () => mocks.current }) }) }),
    update: () => ({ set: (value: unknown) => { mocks.sets.push(value); return { where: async () => [] }; } }),
  };
  return { db: { transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
vi.mock("../marketing-contact-service", () => ({ appendContactEvent: mocks.append }));
vi.mock("../lead-scoring-service", () => ({ recomputeScore: mocks.recompute }));
import { recordAssetOpen } from "../outreach-asset-links-service";

const resolved = {
  link: { id: "l1", tenantDomain: "acme.com", campaignId: "c1" },
  asset: { title: "AI FinOps Playbook" },
  contactId: "contact-1",
  campaignName: "AI ROI plays",
} as any;
const now = new Date("2026-12-01T12:00:00Z");
const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sets.length = 0;
  mocks.append.mockResolvedValue(undefined);
  mocks.recompute.mockResolvedValue(undefined);
});

describe("recordAssetOpen", () => {
  it("counts the open, keeps the first-open time, claims the timeline once and rescores", async () => {
    mocks.current = [{ lastTimelineAt: null }];
    await recordAssetOpen(resolved, now);
    expect(mocks.sets).toHaveLength(1);
    expect(mocks.sets[0]).toMatchObject({ lastOpenedAt: now, lastTimelineAt: now });
    expect(mocks.append).toHaveBeenCalledWith(expect.objectContaining({
      contactId: "contact-1", eventType: "asset_open", metadata: expect.objectContaining({ assetTitle: "AI FinOps Playbook" }),
    }));
    await flush();
    expect(mocks.recompute).toHaveBeenCalledWith("contact-1");
  });

  it("counts a repeat open the same day without another timeline entry or rescore", async () => {
    mocks.current = [{ lastTimelineAt: new Date("2026-12-01T09:00:00Z") }];
    await recordAssetOpen(resolved, now);
    expect(mocks.sets[0]).not.toHaveProperty("lastTimelineAt");
    expect(mocks.append).not.toHaveBeenCalled();
    await flush();
    expect(mocks.recompute).not.toHaveBeenCalled();
  });
});
