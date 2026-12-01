// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/layout/AppLayout", () => ({ default: ({ children }: any) => <main>{children}</main> }));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) => <select value={value ?? ""} onChange={e => onValueChange(e.target.value)}>{children}</select>,
  SelectTrigger: () => null, SelectValue: () => null,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
  SelectSeparator: () => null,
}));
import EditorialCalendarPage from "../editorial-calendar";

beforeEach(() => {
  window.history.replaceState(null, "", "/app/marketing/schedule?view=briefs&campaignId=standalone");
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    let data: unknown = [];
    if (url === "/api/tenant/info") data = { features: {} };
    if (url === "/api/campaigns") data = [{ id: "campaign-a", name: "Alpha", status: "active" }];
    if (url === "/api/content-briefs") data = [
      { id: "solo", title: "Unassigned brief", campaignId: null, status: "planned", format: "blog_post", createdAt: new Date().toISOString() },
      { id: "assigned", title: "Campaign brief", campaignId: "campaign-a", status: "planned", format: "blog_post", createdAt: new Date().toISOString() },
    ];
    return Response.json(data);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Briefs shared campaign scope", () => {
  it("shows only unassigned briefs for Standalone, and preserves campaign changes", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><EditorialCalendarPage /></QueryClientProvider>);
    await screen.findByTestId("brief-solo");
    expect(screen.queryByTestId("brief-assigned")).toBeNull();
    const campaignSelect = screen.getByRole("option", { name: "Standalone" }).closest("select")!;
    expect(campaignSelect.value).toBe("standalone");
    fireEvent.change(campaignSelect, { target: { value: "campaign-a" } });
    await screen.findByTestId("brief-assigned");
    expect(screen.queryByTestId("brief-solo")).toBeNull();
    expect(new URLSearchParams(window.location.search).get("campaignId")).toBe("campaign-a");
    act(() => window.history.replaceState(null, "", "/app/marketing/schedule?view=briefs&campaignId=standalone"));
    await screen.findByTestId("brief-solo");
    expect(screen.queryByTestId("brief-assigned")).toBeNull();
  });
});
