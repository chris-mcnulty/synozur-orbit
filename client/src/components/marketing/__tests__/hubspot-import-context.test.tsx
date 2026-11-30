// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setTabMarketId, setTabTenantId } from "@/lib/tabContext";
import { contactManagementRequest, getContactManagementScope } from "@/lib/contact-management-request";
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { role: "Domain Admin" } }) }));
import HubspotSegmentImport from "../HubspotSegmentImport";
const source = { listId: "v3:12", name: "Source fixture", memberCount: 3 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
let fetchMock: ReturnType<typeof vi.fn>;
const complete = { id: "job", status: "completed", segmentId: "audience", listId: "v3:12", listName: "Source fixture",
  mode: "copy", created: 1, updated: 1, skipped: 1, failed: 0, processed: 3, total: 3, error: null };
function mount(onSelected = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><HubspotSegmentImport onAudienceSelected={onSelected} /></QueryClientProvider>);
  return onSelected;
}
async function reviewCopy() {
  fireEvent.click(screen.getByRole("button", { name: "Import HubSpot segment" }));
  await screen.findByText("Source fixture");
  fireEvent.click(screen.getByRole("button", { name: /Create editable Orbit copy/ }));
  fireEvent.click(screen.getByRole("button", { name: /Source fixture/ }));
  fireEvent.click(screen.getByRole("button", { name: /Review import/ }));
}
beforeEach(() => {
  sessionStorage.clear(); setTabTenantId("tenant-a"); setTabMarketId("market-a");
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/sources")) return json({ connected: true, lists: [source] });
    if (url.endsWith("/imports") && init?.method === "POST") return json(complete, 202);
    if (url.endsWith("/imports")) return json([]);
    throw new Error(`Unexpected fixture request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);
describe("HubSpot import with real workspace setters and request headers", () => {
  it("closes old selections without a parent rerender when tenant or market changes", async () => {
    mount(); await reviewCopy();
    act(() => setTabTenantId("tenant-b"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Import HubSpot segment" }));
    await screen.findByText("Source fixture");
    expect((screen.getByRole("button", { name: /Review import/ }) as HTMLButtonElement).disabled).toBe(true);
    act(() => setTabMarketId("market-b"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock.mock.calls.filter(c => c[1]?.method === "POST")).toHaveLength(0);
  });
  it("rejects old queued actions before capturing the new workspace headers, including away-and-back switches", async () => {
    const captured = getContactManagementScope();
    act(() => { setTabMarketId("other"); setTabMarketId("market-a"); });
    await expect(contactManagementRequest(captured, "/api/marketing-segments/hubspot/imports", "POST", { listId: source.listId })).rejects.toThrow(/Workspace changed/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("ignores late completion after an away-and-back switch, but intentionally recovers the same copy request", async () => {
    let resolve!: (value: Response) => void;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/sources")) return json({ connected: true, lists: [source] });
      if (url.endsWith("/imports") && init?.method === "POST") return new Promise<Response>(r => { resolve = r; });
      if (url.endsWith("/imports")) return json([]);
    });
    const selected = mount(); await reviewCopy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
    await waitFor(() => expect(resolve).toBeTypeOf("function"));
    const firstPost = fetchMock.mock.calls.find(c => c[1]?.method === "POST")!;
    expect(firstPost[1].headers).toMatchObject({ "X-Active-Tenant-Id": "tenant-a", "X-Active-Market-Id": "market-a" });
    const originalKey = JSON.parse(firstPost[1].body).requestKey;
    await act(async () => { setTabTenantId("tenant-b"); setTabTenantId("tenant-a"); resolve(json(complete, 202)); });
    expect(selected).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Import HubSpot segment" }));
    expect(await screen.findByRole("button", { name: "Retry import" })).toBeTruthy();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith("/sources") ? json({ connected: true, lists: [source] }) :
        url.endsWith("/imports") && init?.method === "POST" ? json(complete, 202) : json([complete]));
    fireEvent.click(screen.getByRole("button", { name: "Retry import" }));
    await waitFor(() => expect(selected).toHaveBeenCalledWith("audience"));
    const posts = fetchMock.mock.calls.filter(c => c[1]?.method === "POST");
    expect(JSON.parse(posts[1][1].body).requestKey).toBe(originalKey);
    expect(await screen.findByText("1 created · 1 updated · 1 skipped · 0 failed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open audience" }));
    await waitFor(() => expect(selected).toHaveBeenCalledTimes(2));
  });
  it("lets users correct definitive source or validation failures instead of locking the form forever", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/sources")) return json({ connected: true, lists: [source] });
      if (url.endsWith("/imports") && init?.method === "POST") return json({ error: "Source removed. Choose another source." }, 404);
      return json([]);
    });
    mount(); await reviewCopy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
    expect(await screen.findByText("Source removed. Choose another source.")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Create editable Orbit copy/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});
