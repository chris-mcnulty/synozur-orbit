// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const runtime = vi.hoisted(() => ({
  context: "tenant-a:market-a:0",
  listeners: [] as Array<() => void>,
  fetch: vi.fn(),
  role: "Domain Admin",
}));

vi.mock("@/lib/tabContext", () => ({
  subscribeTabContext: (listener: () => void) => {
    runtime.listeners.push(listener);
    return () => { runtime.listeners = runtime.listeners.filter(item => item !== listener); };
  },
}));
vi.mock("@/lib/contact-management-request", () => ({
  getContactManagementScope: () => runtime.context,
  contactManagementRequest: async (scope: string, url: string, method = "GET", body?: unknown) => {
    if (scope !== runtime.context) throw new Error("Workspace changed. This action was cancelled.");
    const response = await runtime.fetch(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    if (scope !== runtime.context) throw new Error("Workspace changed. This action was cancelled.");
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || "Request failed");
    }
    return response.json();
  },
}));
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { role: runtime.role } }) }));

import HubspotSegmentImport from "../HubspotSegmentImport";

const source = { listId: "v3:72", name: "Spring launch", memberCount: 318 };
const response = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
const job = (overrides: Record<string, unknown> = {}) => ({
  id: "job-1", listId: source.listId, listName: source.name, mode: "mirror", status: "queued",
  segmentId: null, created: Date.now(), updated: Date.now(), skipped: 0, failed: 0,
  processed: 0, total: 318, error: null, ...overrides,
});
function mount(node: React.ReactNode = <HubspotSegmentImport />) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
  return queryClient;
}

describe("HubSpot audience import", () => {
  beforeEach(() => {
    runtime.context = "tenant-a:market-a:0";
    runtime.listeners = [];
    runtime.role = "Domain Admin";
    sessionStorage.clear();
    runtime.fetch.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/marketing-segments/hubspot/sources") return response({ connected: true, lists: [source] });
      if (url === "/api/marketing-segments/hubspot/imports" && init?.method === "POST") return response(job(), 202);
      if (url === "/api/marketing-segments/hubspot/imports") return response([]);
      throw new Error(`Unexpected request ${init?.method ?? "GET"} ${url}`);
    });
  });
  afterEach(() => cleanup());

  async function chooseSource(mode: "mirror" | "copy") {
    fireEvent.click(screen.getByRole("button", { name: "Import HubSpot segment" }));
    await screen.findByText("Spring launch");
    if (mode === "copy") fireEvent.click(screen.getByRole("button", { name: /Create editable Orbit copy/ }));
    fireEvent.click(screen.getByRole("button", { name: /Spring launch/ }));
  }

  it("submits a read-only mirror and explains its manual refresh semantics", async () => {
    mount();
    await chooseSource("mirror");
    fireEvent.click(screen.getByRole("button", { name: /Review import/ }));
    expect(screen.getByText(/does not continuously sync/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
    await waitFor(() => expect(runtime.fetch).toHaveBeenCalledWith(
      "/api/marketing-segments/hubspot/imports",
      expect.objectContaining({ method: "POST", body: expect.stringContaining('"mode":"mirror"') }),
    ));
  });

  it("creates an editable static copy and retains the same idempotency key on network retry", async () => {
    let failed = false;
    runtime.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/sources")) return response({ connected: true, lists: [source] });
      if (url.endsWith("/imports") && init?.method === "GET") return response([]);
      if (url.endsWith("/imports") && init?.method === "POST") {
        if (!failed) { failed = true; throw new TypeError("Network unavailable"); }
        return response(job({ mode: "copy", status: "completed", segmentId: "segment-new" }), 202);
      }
      throw new Error(`Unexpected request ${url}`);
    });
    mount();
    await chooseSource("copy");
    fireEvent.change(screen.getByLabelText("Orbit audience name"), { target: { value: "Spring in Orbit" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Approved launch group" } });
    fireEvent.click(screen.getByRole("button", { name: /Review import/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
    await screen.findByText(/Network unavailable/);
    const retry = screen.getByRole("button", { name: "Retry import" });
    fireEvent.click(retry);
    await waitFor(() => expect(runtime.fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(2));
    const submitted = runtime.fetch.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init?.body)));
    expect(submitted[0]).toMatchObject({ listId: source.listId, mode: "copy", name: "Spring in Orbit", description: "Approved launch group" });
    expect(submitted[1].requestKey).toBe(submitted[0].requestKey);
    expect(submitted[0].requestKey).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("recovers the same uncertain request key after close and A→B→A context switches", async () => {
    let postCount = 0;
    runtime.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/sources")) return response({ connected: true, lists: [source] });
      if (url.endsWith("/imports") && init?.method === "GET") return response([]);
      if (url.endsWith("/imports") && init?.method === "POST") {
        postCount++;
        if (postCount === 1) throw new TypeError("Connection dropped");
        return response(job({ mode: "copy", status: "queued" }), 202);
      }
      throw new Error(`Unexpected request ${url}`);
    });
    mount();
    await chooseSource("copy");
    fireEvent.change(screen.getByLabelText("Orbit audience name"), { target: { value: "Remembered copy" } });
    fireEvent.click(screen.getByRole("button", { name: /Review import/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
    await screen.findByText(/Connection dropped/);
    const firstKey = JSON.parse(String(runtime.fetch.mock.calls.find(([, init]) => init?.method === "POST")?.[1]?.body)).requestKey;

    await act(async () => {
      runtime.context = "tenant-b:market-b:1";
      runtime.listeners.slice().forEach(listener => listener());
    });
    await act(async () => {
      runtime.context = "tenant-a:market-a:0";
      runtime.listeners.slice().forEach(listener => listener());
    });
    fireEvent.click(screen.getByRole("button", { name: "Import HubSpot segment" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry import" }));
    await waitFor(() => expect(postCount).toBe(2));
    const secondBody = JSON.parse(String(runtime.fetch.mock.calls.filter(([, init]) => init?.method === "POST")[1][1]?.body));
    expect(secondBody.requestKey).toBe(firstKey);
    expect(secondBody.name).toBe("Remembered copy");
    expect(await screen.findByText(/Latest import/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start another import" })).toBeTruthy();
  });

  it("isolates selected mirror job feedback and shows mirror metadata and refresh semantics without opening the import dialog", async () => {
    runtime.fetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/imports")) return response([
        job({ id: "current", segmentId: "segment-a", listName: "A segment", mode: "mirror", status: "failed", error: "Protected contacts skipped" }),
        job({ id: "copy-other", segmentId: "segment-b", listName: "Unrelated copy", mode: "copy", status: "failed" }),
      ]);
      throw new Error(`Unexpected request ${url}`);
    });
    mount(<HubspotSegmentImport segment={{ id: "segment-a", name: "Orbit A", hubspotListName: "HubSpot A", hubspotListId: "v3:123", lastHubspotSyncAt: "2025-04-04T12:00:00Z" }} />);
    expect(await screen.findByText(/HubSpot A · List ID v3:123/)).toBeTruthy();
    expect(screen.getByText(/does not sync continuously/)).toBeTruthy();
    expect(await screen.findByText("A segment")).toBeTruthy();
    expect(screen.queryByText("Unrelated copy")).toBeNull();
  });

  it("provides an actionable settings link and retry for disconnected sources and status polling errors", async () => {
    runtime.fetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/sources")) return response({ connected: false, lists: [], error: "Reconnect HubSpot to continue." });
      if (url.endsWith("/imports")) throw new TypeError("Status unavailable");
      throw new Error(`Unexpected request ${url}`);
    });
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Import HubSpot segment" }));
    expect(await screen.findByText("Reconnect HubSpot to continue.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Reconnect HubSpot in Settings/ }).getAttribute("href")).toBe("/app/settings?tab=connections#hubspot-integration");
    expect(await screen.findByRole("button", { name: "Retry status" })).toBeTruthy();
  });

  it("does not block a mirror resync because an unrelated copy is active and guards duplicate resync clicks", async () => {
    let resolveResync!: (value: Response) => void;
    runtime.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/imports")) return response([job({ id: "copy-job", mode: "copy", status: "running", segmentId: "copy-segment" })]);
      if (url.endsWith("/hubspot-import") && init?.method === "POST") return new Promise<Response>(resolve => { resolveResync = resolve; });
      throw new Error(`Unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    mount(<HubspotSegmentImport segment={{ id: "segment-1", name: "Mirror", hubspotListId: "v3:123" }} />);
    const button = await screen.findByRole("button", { name: "Re-sync now" });
    fireEvent.click(button);
    await waitFor(() => expect(resolveResync).toBeTypeOf("function"));
    expect((screen.getByRole("button", { name: /Starting resync/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(runtime.fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    await act(async () => resolveResync(response(job({ id: "resync", segmentId: "segment-1" }), 202)));
  });

  it("ignores a late successful import response after its originating scope changes", async () => {
    let resolveImport!: (value: Response) => void;
    const onAudienceSelected = vi.fn();
    runtime.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/sources")) return response({ connected: true, lists: [source] });
      if (url.endsWith("/imports") && init?.method === "GET") return response([]);
      if (url.endsWith("/imports") && init?.method === "POST") return new Promise<Response>(resolve => { resolveImport = resolve; });
      throw new Error(`Unexpected request ${url}`);
    });
    mount(<HubspotSegmentImport onAudienceSelected={onAudienceSelected} />);
    await chooseSource("mirror");
    fireEvent.click(screen.getByRole("button", { name: /Review import/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
    await waitFor(() => expect(resolveImport).toBeTypeOf("function"));
    expect((screen.getByRole("button", { name: "Importing…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(runtime.fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    await act(async () => {
      runtime.context = "tenant-b:market-b:1";
      runtime.listeners.slice().forEach(listener => listener());
      resolveImport(response(job({ status: "completed", segmentId: "old-scope-segment" }), 202));
    });
    expect(onAudienceSelected).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("discards an open import dialog and blocks stale source responses after a context switch", async () => {
    let resolveSources!: (value: Response) => void;
    runtime.fetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/sources")) return new Promise<Response>(resolve => { resolveSources = resolve; });
      if (url.endsWith("/imports")) return response([]);
      throw new Error(`Unexpected request ${url}`);
    });
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Import HubSpot segment" }));
    await waitFor(() => expect(resolveSources).toBeTypeOf("function"));
    await act(async () => {
      runtime.context = "tenant-b:market-b:1";
      runtime.listeners.forEach(listener => listener());
      resolveSources(response({ connected: true, lists: [source] }));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Spring launch")).toBeNull();
  });

  it("exposes mirror resync as an admin-only action", async () => {
    runtime.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/imports")) return response([]);
      if (url.endsWith("/hubspot-import") && init?.method === "POST") return response(job());
      throw new Error(`Unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    mount(<HubspotSegmentImport segment={{ id: "segment-1", name: "Mirror", hubspotListId: "list-72" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Re-sync now" }));
    await waitFor(() => expect(runtime.fetch).toHaveBeenCalledWith("/api/marketing-segments/segment-1/hubspot-import", expect.objectContaining({ method: "POST" })));
  });
});
