// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const runtime = vi.hoisted(() => ({
  context: JSON.stringify(["tenant-a", "market-a"]),
  listeners: [] as Array<() => void>,
  fetch: vi.fn(),
}));

vi.mock("@/lib/tabContext", () => ({
  getTabContextSnapshot: () => runtime.context,
  getTabContextEpoch: () => 0,
  getTabTenantId: () => JSON.parse(runtime.context)[0],
  getTabMarketId: () => JSON.parse(runtime.context)[1],
  subscribeTabContext: (listener: () => void) => {
    runtime.listeners.push(listener);
    return () => { runtime.listeners = runtime.listeners.filter(item => item !== listener); };
  },
}));
vi.mock("@/components/layout/AppLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/useFeatureFlag", () => ({ useFeatureFlag: () => true }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import SendsPage from "../sends";

const list = { id: "list-1", name: "April invitees", description: null, recipientCount: 4, createdAt: "2026-04-01T00:00:00Z" };
const response = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });

function mount() {
  // Recipient lists are shown inside Audiences & Consent, which embeds this tab.
  window.history.replaceState({}, "", "/app/marketing/audiences");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><SendsPage embeddedTab="lists" /></QueryClientProvider>);
}

describe("recipient list management", () => {
  beforeEach(() => {
    runtime.context = JSON.stringify(["tenant-a", "market-a"]);
    runtime.listeners = [];
    runtime.fetch.mockReset().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/email-sends") return response([]);
      if (url === "/api/email-recipient-lists" && method === "GET") return response([list]);
      if (url === "/api/email-suppressions") return response([]);
      if (url === "/api/email-sender-identities") return response([]);
      if (url === "/api/email-recipient-lists/list-1" && method === "PATCH") return response({ ...list, name: JSON.parse(String(init?.body)).name });
      if (url === "/api/email-recipient-lists/list-1" && method === "DELETE") return response({ success: true });
      throw new Error(`Unexpected mocked request: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", runtime.fetch);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("prefills and patches a trimmed list name without changing recipients", async () => {
    mount();
    await screen.findByText("April invitees");
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByLabelText("Name") as HTMLInputElement;
    expect(input.value).toBe("April invitees");
    const save = screen.getByRole("button", { name: "Save name" }) as HTMLButtonElement;
    fireEvent.change(input, { target: { value: "  March follow-up  " } });
    fireEvent.click(save);
    await waitFor(() => {
      const call = runtime.fetch.mock.calls.find(([url, init]) => String(url) === "/api/email-recipient-lists/list-1" && init?.method === "PATCH");
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ name: "March follow-up" });
    });
  });

  it("requires delete confirmation and cancellation makes no DELETE request", async () => {
    mount();
    await screen.findByText("April invitees");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/removes its list entries, not Marketing Contacts/)).toBeTruthy();
    expect(runtime.fetch.mock.calls.some(([url, init]) => String(url) === "/api/email-recipient-lists/list-1" && init?.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(runtime.fetch.mock.calls.some(([url, init]) => String(url) === "/api/email-recipient-lists/list-1" && init?.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete list" }));
    await waitFor(() => {
      const call = runtime.fetch.mock.calls.find(([url, init]) => String(url) === "/api/email-recipient-lists/list-1" && init?.method === "DELETE");
      expect(call).toBeTruthy();
    });
  });

  it("shows API errors and keeps the rename dialog open", async () => {
    runtime.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/email-sends" || url === "/api/email-suppressions" || url === "/api/email-sender-identities") return response([]);
      if (url === "/api/email-recipient-lists" && (init?.method ?? "GET") === "GET") return response([list]);
      if (url === "/api/email-recipient-lists/list-1" && init?.method === "PATCH") return new Response(JSON.stringify({ error: "List name is already in use." }), { status: 409, headers: { "Content-Type": "application/json" } });
      throw new Error(`Unexpected mocked request: ${String(init?.method ?? "GET")} ${url}`);
    });
    mount();
    await screen.findByText("April invitees");
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    expect((await screen.findByRole("alert")).textContent).toContain("List name is already in use.");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("discards an open name draft and blocks actions after a workspace switch", async () => {
    mount();
    await screen.findByText("April invitees");
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Wrong workspace" } });
    runtime.context = JSON.stringify(["tenant-b", "market-b"]);
    runtime.listeners.forEach(listener => listener());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(runtime.fetch.mock.calls.some(([url, init]) => String(url) === "/api/email-recipient-lists/list-1" && init?.method === "PATCH")).toBe(false);
  });
});
