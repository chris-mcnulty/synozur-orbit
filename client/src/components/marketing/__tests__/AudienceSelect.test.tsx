// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({ contactsEnabled: true, audiences: [] as any[] }));
vi.mock("@/hooks/useFeatureFlag", () => ({ useFeatureFlagWithLoading: () => ({ enabled: state.contactsEnabled, isLoading: false }) }));
vi.mock("@/lib/tabContext", () => ({ getTabTenantId: () => "t", getTabMarketId: () => "m" }));
import { AudienceSelect } from "../AudienceSelect";

const fetchMock = vi.fn(async () => ({ ok: true, json: async () => state.audiences }));
function mount(value = "") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AudienceSelect value={value} onChange={() => {}} /></QueryClientProvider>);
}

beforeEach(() => {
  state.contactsEnabled = true;
  state.audiences = [];
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AudienceSelect", () => {
  it("points to Audiences & Consent when there are no audiences", async () => {
    mount();
    const empty = await screen.findByTestId("text-no-audiences");
    expect(empty.querySelector("a")?.getAttribute("href")).toBe("/app/marketing/audiences");
  });

  it("names the chosen audience and warns when it has no members", async () => {
    state.audiences = [{ id: "a1", name: "Q3 webinar", memberCount: 0, source: "static" }];
    mount("a1");
    expect((await screen.findByTestId("select-audience")).textContent).toContain("Q3 webinar (0 contacts · static)");
    expect(screen.getByTestId("text-audience-empty")).toBeTruthy();
  });

  it("flags an audience that no longer exists", async () => {
    state.audiences = [{ id: "a1", name: "Q3 webinar", memberCount: 12 }];
    mount("deleted");
    expect(await screen.findByTestId("text-audience-missing")).toBeTruthy();
  });

  it("doesn't ask for audiences on plans without them", () => {
    state.contactsEnabled = false;
    mount();
    expect(screen.getByTestId("text-audiences-unavailable")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
