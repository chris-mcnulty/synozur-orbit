import { beforeEach, describe, expect, it, vi } from "vitest";

const { saved, composeTouch, reserve, commits } = vi.hoisted(() => ({
  saved: [] as any[],
  composeTouch: vi.fn(),
  reserve: vi.fn(),
  commits: [] as boolean[],
}));

vi.mock("../../db", () => ({
  db: {
    insert: () => ({ values: (value: any) => ({ returning: async () => [{ id: "batch-1", createdAt: new Date(), ...value }] }) }),
    update: () => ({ set: (value: any) => ({ where: async () => { saved.push(value); } }) }),
  },
}));
vi.mock("../../storage", () => ({ storage: { getTenantByDomain: async () => ({ plan: "enterprise" }) } }));
vi.mock("../outreach-composer-service", () => ({ composeTouch }));
vi.mock("../manual-action-quota", () => ({ reserveManualAction: reserve }));
vi.mock("../outreach-context-service", () => ({
  OutreachContextError: class extends Error { constructor(message: string, public status = 409, public code = "OUTREACH_CONTEXT_CHANGED") { super(message); } },
  getOutreachContext: vi.fn(),
}));
vi.mock("../prospect-contact-service", () => ({
  getProspectsWithContacts: async (ids: string[]) => ids.map((id) => ({ id, name: `Person ${id}`, tenantDomain: "acme.com", campaignId: "c1", email: `${id}@x.com` })),
}));
vi.mock("../outreach-interview-service", () => ({
  getCampaign: async (_t: string, id: string) => id === "c1" ? { id: "c1", tenantDomain: "acme.com", marketId: "m1", channels: ["email"] } : undefined,
}));

import { startBatch } from "../outreach-batch-service";
import { OutreachComposeError } from "../outreach-draft-outcome";

const actor = { tenantDomain: "acme.com", marketId: "m1", userId: "u1", isDefaultMarket: true };
const input = { prospectIds: ["p1", "p2", "p3"], channel: "email" as const, baseSubject: "Idea", baseBody: "Hi [First name]", guidance: "Open with their role", fingerprints: {} };
const finished = () => vi.waitFor(() => { if (!saved.some((s) => s.status === "completed")) throw new Error("still running"); });
const lastItems = () => saved.filter((s) => s.items).at(-1).items;

beforeEach(() => {
  saved.length = 0; commits.length = 0;
  composeTouch.mockReset(); reserve.mockReset();
  reserve.mockImplementation(async () => ({ ok: true, commit: async (ok: boolean) => { commits.push(ok); } }));
});

describe("batch drafting runner", () => {
  it("drafts each person from the base message through composeTouch, and records who failed and why", async () => {
    composeTouch.mockImplementation(async (_t: string, id: string) => {
      if (id === "p2") throw new OutreachComposeError("OUTREACH_NEEDS_INPUT", "Need facts", ["Which event?"]);
      return { touch: { id: `t-${id}` }, provider: "p", model: "m", usage: { inputTokens: 1, outputTokens: 2 } };
    });
    const logUsage = vi.fn(async () => {});
    const batch = await startBatch(actor, "c1", input, { publicBaseUrl: "https://orbit.test", logUsage });
    expect(batch.id).toBe("batch-1");
    await finished();
    expect(lastItems().map((i: any) => [i.prospectId, i.status, i.touchId ?? null])).toEqual([["p1", "drafted", "t-p1"], ["p2", "failed", null], ["p3", "drafted", "t-p3"]]);
    expect(lastItems()[1].error).toMatch(/Which event\?/);
    expect(composeTouch).toHaveBeenCalledWith("acme.com", "p1", expect.objectContaining({
      batchId: "batch-1", collateral: "none", channel: "email", baseMessage: { subject: "Idea", body: "Hi [First name]", guidance: "Open with their role" },
    }));
    // One shared cache across the batch, so campaign-wide context loads once.
    const caches = composeTouch.mock.calls.map((call) => call[2].cache);
    expect(new Set(caches).size).toBe(1);
    expect(commits.sort()).toEqual([false, true, true]);
    expect(logUsage).toHaveBeenCalledTimes(2);
  });
  it("stops at the monthly allowance and skips the rest without drafting them", async () => {
    let n = 0;
    reserve.mockImplementation(async () => (++n > 1 ? { ok: false, reason: "Monthly draft allowance reached." } : { ok: true, commit: async (ok: boolean) => { commits.push(ok); } }));
    composeTouch.mockResolvedValue({ touch: { id: "t" }, provider: "p", model: "m", usage: { inputTokens: 0, outputTokens: 0 } });
    await startBatch(actor, "c1", input);
    await finished();
    expect(composeTouch).toHaveBeenCalledTimes(1);
    expect(lastItems().filter((i: any) => i.status === "skipped").every((i: any) => i.code === "QUOTA_REACHED")).toBe(true);
    expect(lastItems().filter((i: any) => i.status === "drafted")).toHaveLength(1);
  });
  it("keeps a failed allowance check to that person and finishes everyone else before completing", async () => {
    let n = 0;
    reserve.mockImplementation(async () => {
      if (++n === 2) throw new Error("connection reset");
      return { ok: true, commit: async (ok: boolean) => { commits.push(ok); } };
    });
    composeTouch.mockImplementation(async (_t: string, id: string) => {
      if (id === "p3") await new Promise((resolve) => setTimeout(resolve, 30));
      return { touch: { id: `t-${id}` }, provider: "p", model: "m", usage: { inputTokens: 0, outputTokens: 0 } };
    });
    await startBatch(actor, "c1", input);
    await finished();
    expect(lastItems().map((i: any) => [i.prospectId, i.status, i.code ?? null])).toEqual([
      ["p1", "drafted", null], ["p2", "failed", "QUOTA_CHECK_FAILED"], ["p3", "drafted", null],
    ]);
  });
  it("records a saved draft as drafted even if finalizing the allowance fails", async () => {
    reserve.mockImplementation(async () => ({ ok: true, commit: async () => { throw new Error("ledger unavailable"); } }));
    composeTouch.mockImplementation(async (_t: string, id: string) => ({ touch: { id: `t-${id}` }, provider: "p", model: "m", usage: { inputTokens: 0, outputTokens: 0 } }));
    await startBatch(actor, "c1", input);
    await finished();
    expect(lastItems().every((i: any) => i.status === "drafted")).toBe(true);
  });
  it("refuses people outside the campaign and channels the campaign doesn't use", async () => {
    await expect(startBatch(actor, "other", input)).rejects.toMatchObject({ status: 404 });
    await expect(startBatch(actor, "c1", { ...input, channel: "linkedin", baseSubject: null })).rejects.toThrow(/channel/);
    expect(composeTouch).not.toHaveBeenCalled();
  });
});
