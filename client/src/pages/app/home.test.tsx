// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  briefingEnabled: false,
  counts: { all: 0, approvals: 0, failures: 0, stale: 0, signals: 0, actions: 0 },
  attentionLoading: false,
  briefingStatus: "completed" as "completed" | "generating",
}));

vi.mock("@/components/layout/AppLayout", () => ({ default: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { id: "u1", name: "Ada Lovelace", role: "Standard User" } }) }));
vi.mock("@/lib/tabContext", () => ({ getTabMarketId: () => "market-1", getTabTenantId: () => "tenant-1" }));
vi.mock("@/hooks/useFeatureFlag", () => ({
  useFeatureFlagWithLoading: () => ({ enabled: state.briefingEnabled, isLoading: false }),
}));
vi.mock("@/hooks/use-attention-queue", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/use-attention-queue")>("@/hooks/use-attention-queue");
  return {
    ATTENTION_FILTERS: actual.ATTENTION_FILTERS,
    useAttentionQueue: () => ({ sections: [], countByGroup: state.counts, isLoading: state.attentionLoading, stale: {} }),
  };
});
import HomePage from "./home";

const fetchMock = vi.fn(async (input: string) => ({
  ok: true,
  json: async () => (input.startsWith("/api/executive-summary/latest")
    ? { status: state.briefingStatus, completedAt: new Date().toISOString(), summaryData: { scope: { marketId: "market-1", companyName: "Acme", marketName: "US" }, headline: "Acme leads on price", sections: [{ key: "market_position", title: "Market position" }] } }
    : input.startsWith("/api/dashboard/scores") ? {} : []),
}));

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><HomePage /></QueryClientProvider>);
}

beforeEach(() => {
  state.briefingEnabled = false;
  state.counts = { all: 0, approvals: 0, failures: 0, stale: 0, signals: 0, actions: 0 };
  state.attentionLoading = false;
  state.briefingStatus = "completed";
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("Home (cross-area cockpit)", () => {
  it("shows Needs Attention counts that open the queue filtered to each group", () => {
    state.counts = { all: 5, approvals: 2, failures: 0, stale: 3, signals: 0, actions: 0 };
    mount();
    expect(screen.getByTestId("home-attention-approvals").getAttribute("href")).toBe("/app/inbox?filter=approvals");
    expect(screen.getByTestId("home-attention-approvals").textContent).toContain("2");
    expect(screen.getByTestId("home-attention-stale").getAttribute("href")).toBe("/app/inbox?filter=stale");
    expect(screen.queryByTestId("home-attention-failures")).toBeNull();
    expect(screen.getByTestId("home-open-inbox").closest("a")?.getAttribute("href")).toBe("/app/inbox");
  });

  it("says all caught up when nothing needs attention", () => {
    mount();
    expect(screen.getByText("You're all caught up")).toBeTruthy();
  });

  it("doesn't query briefings on plans without them, and points to the company summary instead", () => {
    mount();
    expect(screen.getByText(/Executive briefings aren't on your plan/)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/executive-summary/latest"))).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/baseline/executive-summary"))).toBe(false);
  });

  it("shows the latest cross-area briefing headline when the plan includes it", async () => {
    state.briefingEnabled = true;
    mount();
    expect((await screen.findByTestId("home-briefing-headline")).textContent).toBe("Acme leads on price");
  });

  it("keeps checking a briefing that is still being written until it's ready", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    state.briefingEnabled = true;
    state.briefingStatus = "generating";
    mount();
    expect(await screen.findByText(/Your briefing is being written/)).toBeTruthy();
    state.briefingStatus = "completed";
    await vi.advanceTimersByTimeAsync(4500);
    expect((await screen.findByTestId("home-briefing-headline")).textContent).toBe("Acme leads on price");
  });

  it("leaves company summary and market positioning to Research → Overview", () => {
    mount();
    expect(screen.queryByTestId("home-exec-summary")).toBeNull();
    expect(screen.queryByTestId("home-positioning")).toBeNull();
  });
});
