// @vitest-environment jsdom
// The Calendar view's campaign filter is Schedule's shared ?campaignId=.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setTabMarketId, setTabTenantId } from "@/lib/tabContext";
import { viewStorageKey } from "@/lib/personal-views";
import { calendarViewDefaults } from "@/lib/personal-view-schemas";

vi.mock("@/components/layout/AppLayout", () => ({ default: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { id: "u", role: "Domain Admin", name: "Editor" } }) }));
vi.mock("@/hooks/useFeatureFlag", () => ({ useFeatureFlag: () => true }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
import MarketingCalendarPage from "../marketing-calendar";

const storageKey = viewStorageKey({ userId: "u", tenantId: "t", marketId: "m", surface: "marketing-calendar" });
const requests: string[] = [];
const backlogRows = [
  { id: "alpha", type: "email", title: "Alpha draft", campaignId: "camp-a", date: null, lifecycle: "draft" },
  { id: "bravo", type: "email", title: "Bravo draft", campaignId: "camp-b", date: null, lifecycle: "draft" },
  { id: "solo", type: "email", title: "Standalone draft", campaignId: null, date: null, lifecycle: "draft" },
];
type Filters = typeof calendarViewDefaults.filters;
const state = (filters: Partial<Filters>) => ({ ...calendarViewDefaults, filters: { ...calendarViewDefaults.filters, ...filters } });
function seed(last: Partial<Filters>, views: Array<{ id: string; name: string; filters: Partial<Filters> }> = []) {
  localStorage.setItem(storageKey, JSON.stringify({
    version: 1, last: state(last), activeId: null,
    views: views.map((v) => ({ id: v.id, name: v.name, state: state(v.filters) })),
  }));
}
const gridRequests = () => requests.filter((url) => url.startsWith("/api/marketing-calendar?") && !url.includes("unscheduledOnly"));
const lastGridRequest = () => new URLSearchParams(gridRequests().at(-1)!.split("?")[1]);
const campaignParam = () => new URLSearchParams(window.location.search).get("campaignId");

function mount(url: string) {
  window.history.replaceState(null, "", url);
  const client = new QueryClient({ defaultOptions: { queries: {
    retry: false,
    queryFn: async ({ queryKey }) => (await fetch(String(queryKey[0]))).json(),
  } } });
  render(<QueryClientProvider client={client}><MarketingCalendarPage /></QueryClientProvider>);
}
// Filter options arrive after the first render; wait for them before asserting.
const optionsLoaded = () => waitFor(() => expect(screen.getByTestId("select-filter-theme").textContent).not.toBe(""));

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); requests.length = 0;
  setTabTenantId("t"); setTabMarketId("m");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    let data: unknown = [];
    if (url.includes("unscheduledOnly=true")) data = backlogRows;
    if (url === "/api/context") data = { activeTenantId: "t", activeMarketId: "m" };
    else if (url === "/api/marketing-calendar/filters") data = {
      campaigns: [{ id: "camp-a", name: "Alpha" }, { id: "camp-b", name: "Bravo" }],
      solutionAreas: [{ id: "theme-1", name: "Theme One" }], conferences: [], socialChannels: [], contentFormats: [],
    };
    return Response.json(data);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Calendar campaign filter shared through ?campaignId=", () => {
  it("scopes Backlog to the shared campaign and follows scope changes", async () => {
    mount("/app/marketing/schedule?view=backlog&campaignId=camp-a");
    await screen.findByTestId("backlog-row-alpha");
    expect(screen.queryByTestId("backlog-row-bravo")).toBeNull();
    expect(screen.queryByTestId("backlog-row-solo")).toBeNull();
    expect(screen.getByTestId("select-backlog-campaign").textContent).toContain("Alpha");
    act(() => { window.history.replaceState(null, "", "/app/marketing/schedule?view=backlog&campaignId=standalone"); });
    await screen.findByTestId("backlog-row-solo");
    expect(screen.queryByTestId("backlog-row-alpha")).toBeNull();
    expect(screen.getByTestId("select-backlog-campaign").textContent).toContain("Standalone");
    fireEvent.click(screen.getByTestId("button-backlog-clear-filters"));
    await screen.findByTestId("backlog-row-bravo");
    expect(campaignParam()).toBeNull();
  });
  it("keeps Standalone (no campaign) instead of resetting it to All", async () => {
    mount("/app/marketing/schedule?campaignId=standalone");
    await optionsLoaded();
    await waitFor(() => expect(lastGridRequest().get("campaignId")).toBe("standalone"));
    expect(campaignParam()).toBe("standalone");
    expect(screen.getByTestId("select-filter-campaign").textContent).toContain("Standalone");
  });

  it("treats a missing campaign as All, even when another campaign was last used here", async () => {
    seed({ campaignId: "camp-a" });
    mount("/app/marketing/schedule");
    await optionsLoaded();
    expect(campaignParam()).toBeNull();
    expect(gridRequests().some((url) => url.includes("campaignId="))).toBe(false);
    await waitFor(() => expect(JSON.parse(localStorage.getItem(storageKey)!).last.filters.campaignId).toBe("all"));
  });

  it("moves the shared campaign to a saved view's campaign when the view is applied", async () => {
    seed({ campaignId: "camp-a" }, [{ id: "v-b", name: "Bravo view", filters: { campaignId: "camp-b", solutionAreaId: "theme-1" } }]);
    mount("/app/marketing/schedule?campaignId=camp-a");
    await optionsLoaded();
    fireEvent.change(screen.getByLabelText("Personal saved view"), { target: { value: "v-b" } });
    await waitFor(() => expect(campaignParam()).toBe("camp-b"));
    await waitFor(() => expect(lastGridRequest().get("campaignId")).toBe("camp-b"));
    expect(lastGridRequest().get("solutionAreaId")).toBe("theme-1");
  });

  it("keeps the theme and event filters when the campaign changes", async () => {
    seed({ solutionAreaId: "theme-1" });
    mount("/app/marketing/schedule");
    await optionsLoaded();
    act(() => { window.history.replaceState(null, "", "/app/marketing/schedule?campaignId=camp-a"); });
    await waitFor(() => expect(lastGridRequest().get("campaignId")).toBe("camp-a"));
    expect(lastGridRequest().get("solutionAreaId")).toBe("theme-1");
    expect(screen.getByTestId("select-filter-theme").textContent).toContain("Theme One");
  });
});
