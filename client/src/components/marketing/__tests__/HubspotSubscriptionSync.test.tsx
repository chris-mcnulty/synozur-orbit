// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({ role: "Domain Admin", hubspotEnabled: true, status: null as any }));
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { role: state.role } }) }));
vi.mock("@/hooks/useFeatureFlag", () => ({ useFeatureFlagWithLoading: () => ({ enabled: state.hubspotEnabled, isLoading: false }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { HubspotSubscriptionSync } from "../HubspotSubscriptionSync";

const ready = { connected: true, outboundAllowed: true, connection: { defaultSubscriptionId: "111", emailSyncReady: true } };
const calls: Array<{ url: string; method: string; body?: string }> = [];
function respond(url: string) {
  if (url === "/api/integrations/hubspot/status") return state.status;
  if (url === "/api/integrations/hubspot/subscription-types") return { types: [{ id: "hs-news", name: "Newsletter", description: null }] };
  if (url === "/api/email-subscription-types") return [{ id: "t1", name: "Product news", description: null }];
  if (url === "/api/integrations/hubspot/subscription-mappings") return { mappings: [{ emailCategory: "Product news", hubspotSubscriptionId: "hs-news" }] };
  return {};
}
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><HubspotSubscriptionSync /></QueryClientProvider>);
}

beforeEach(() => {
  Object.assign(state, { role: "Domain Admin", hubspotEnabled: true, status: ready });
  calls.length = 0;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
    return { ok: true, json: async () => respond(url) };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("HubspotSubscriptionSync", () => {
  it("shows the default ID and per-type mapping, and saves the mapping", async () => {
    mount();
    expect(((await screen.findByTestId("input-hubspot-subscription-id")) as HTMLInputElement).value).toBe("111");
    expect((await screen.findByTestId("select-hs-sub-t1")).textContent).toContain("Newsletter");
    fireEvent.click(screen.getByTestId("button-save-subscription-mappings"));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.url).toBe("/api/integrations/hubspot/subscription-mappings");
    expect(JSON.parse(put.body!)).toEqual({ mappings: [{ emailCategory: "Product news", hubspotSubscriptionId: "hs-news" }] });
  });

  it("shows nothing when HubSpot can't write back", async () => {
    state.status = { connected: true, outboundAllowed: false, connection: ready.connection };
    mount();
    await waitFor(() => expect(calls.some((c) => c.url === "/api/integrations/hubspot/status")).toBe(true));
    expect(screen.queryByTestId("card-hubspot-subscription-sync")).toBeNull();
  });

  it("never asks HubSpot for non-admins or on plans without it", () => {
    state.role = "Standard User";
    mount();
    cleanup();
    state.role = "Domain Admin";
    state.hubspotEnabled = false;
    mount();
    expect(calls).toEqual([]);
  });
});
