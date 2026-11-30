import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../hubspot-integration", () => ({
  getTenantAccessToken: vi.fn(async () => ({ accessToken: "mock-token" })),
  withHubspotRetry: (fn: () => unknown) => fn(),
}));
import { browseHubspotSegments, canonicalHubspotListId, readHubspotSegmentMembers } from "../hubspot-list-reader";
const fetchMock = vi.fn();
const page = (data: unknown) => fetchMock.mockResolvedValueOnce({ ok: true, json: async () => data });
const source = () => page({ list: { listId: "12", objectTypeId: "0-1" } });
const contact = (id: string, email: string | null = `${id}@test.example`) => ({ id, properties: { email, firstname: "Person" } });
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });

describe("supported HubSpot segment readers", () => {
  it("fully paginates sources, filters company lists, namespaces IDs and shows counts", async () => {
    page({ lists: [{ listId: "12", objectTypeId: "0-1", name: "Zebra", additionalProperties: { hs_list_size: "150" } },
      { listId: "13", objectTypeId: "0-2", name: "Companies" }], hasMore: true, offset: 100 });
    page({ lists: [{ listId: "14", objectTypeId: "0-1", name: "Alpha", additionalProperties: { hs_list_size: "3" } }], hasMore: false });
    expect(await browseHubspotSegments("tenant.test")).toEqual([
      { listId: "v3:14", name: "Alpha", memberCount: 3 }, { listId: "v3:12", name: "Zebra", memberCount: 150 },
    ]);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).offset).toBe(100);
  });
  it("refuses source browsing cursor loops and malformed results", async () => {
    page({ lists: [], hasMore: true, offset: 0 });
    await expect(browseHubspotSegments("tenant.test")).rejects.toThrow(/pagination/);
    page({ hasMore: false });
    await expect(browseHubspotSegments("tenant.test")).rejects.toThrow(/incomplete/);
  });
  it("maps legacy IDs before using CRM v3 without treating the IDs as interchangeable", async () => {
    page({ listId: "12", legacyListId: "1" });
    expect(await canonicalHubspotListId("tenant.test", "1")).toBe("v3:12");
    expect(fetchMock.mock.calls[0][0]).toContain("legacyListId=1");
    expect(await canonicalHubspotListId("tenant.test", "v3:12")).toBe("v3:12");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("fully paginates memberships and batches reads within 100 provider IDs, retaining null email records", async () => {
    source();
    page({ results: Array.from({ length: 100 }, (_, i) => ({ recordId: String(i + 1) })), paging: { next: { after: "100" } } });
    page({ results: [{ recordId: "101" }] });
    page({ status: "COMPLETE", results: Array.from({ length: 100 }, (_, i) => contact(String(i + 1))) });
    page({ status: "COMPLETE", results: [contact("101", null)] });
    const out = await readHubspotSegmentMembers("tenant.test", "v3:12", 500);
    expect(out).toHaveLength(101); expect(out[100].email).toBeNull();
    expect(fetchMock.mock.calls[2][0]).toContain("after=100");
    for (const call of fetchMock.mock.calls.filter(c => String(c[0]).includes("batch/read"))) {
      expect(JSON.parse(call[1].body).inputs.length).toBeLessThanOrEqual(100);
      expect(JSON.parse(call[1].body)).not.toHaveProperty("marketingContactStatus");
    }
    expect(fetchMock.mock.calls.every(call => !String(call[0]).includes("/add") && !String(call[0]).includes("/remove"))).toBe(true);
  });
  it.each([
    [{ results: [{ recordId: "1" }], paging: { next: { after: "x" } } }, { results: [], paging: { next: { after: "x" } } }],
    [{ results: [{ recordId: "1" }] }, { status: "COMPLETE", results: [] }],
    [{ results: [{ recordId: "1" }] }, { status: "COMPLETE", results: [contact("1")], errors: [{ message: "partial" }] }],
  ])("never returns a truncated source on a cursor loop or batch failure", async (...pages) => {
    source(); pages.forEach(page);
    await expect(readHubspotSegmentMembers("tenant.test", "v3:12", 500)).rejects.toThrow(/partial|omitted|every member/);
  });
  it("rejects oversized sources before contact upserts", async () => {
    source(); page({ results: [{ recordId: "1" }, { recordId: "2" }], paging: { next: { after: "2" } } });
    await expect(readHubspotSegmentMembers("tenant.test", "v3:12", 2)).rejects.toThrow(/supported import size/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("fails on source removal rather than finalizing empty membership", async () => {
    page({ list: { listId: "12", objectTypeId: "0-2" } });
    await expect(readHubspotSegmentMembers("tenant.test", "v3:12", 500)).rejects.toThrow(/removed/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("stops requesting further pages as soon as the durable worker claim is revoked", async () => {
    source();
    page({ results: [{ recordId: "1" }], paging: { next: { after: "1" } } });
    const active = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValue(new Error("Claim revoked"));
    await expect(readHubspotSegmentMembers("tenant.test", "v3:12", 500, active)).rejects.toThrow("Claim revoked");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("refuses a terminal page when source metadata proves the response was truncated", async () => {
    page({ list: { objectTypeId: "0-1", size: 2 } });
    page({ results: [{ recordId: "1" }] });
    await expect(readHubspotSegmentMembers("tenant.test", "v3:12", 500)).rejects.toThrow(/truncated/);
  });
  it("surfaces connection errors with an action", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403 });
    await expect(browseHubspotSegments("tenant.test")).rejects.toThrow(/Settings/);
  });
});
