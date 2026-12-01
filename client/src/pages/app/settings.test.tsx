// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({ role: "Domain Admin" }));

// Like the real AppLayout: draws the app shell unless nested in another page's layout.
vi.mock("@/components/layout/AppLayout", async () => {
  const React = await import("react");
  const Nested = React.createContext(false);
  return {
    default: ({ children }: any) => (React.useContext(Nested) ? <>{children}</> : <div data-testid="app-shell">{children}</div>),
    NestedLayoutProvider: ({ children }: any) => <Nested.Provider value={true}>{children}</Nested.Provider>,
  };
});
vi.mock("@/lib/userContext", () => ({
  useUser: () => ({ user: { id: "u1", name: "Ada", email: "ada@example.test", role: state.role, authProvider: "password" }, refetch: vi.fn() }),
}));
vi.mock("@/hooks/useFeatureFlag", () => ({
  useFeatureFlag: () => true,
  useFeatureFlagWithLoading: () => ({ enabled: true, isLoading: false }),
}));
vi.mock("@/pages/app/users", async () => {
  // The real page wraps itself in AppLayout, so the mock does too.
  const { default: AppLayout } = await import("@/components/layout/AppLayout");
  return { default: () => <AppLayout><div data-testid="embedded-users-page" /></AppLayout> };
});
vi.mock("@/components/Ga4IntegrationCard", () => ({ Ga4IntegrationCard: () => <div data-testid="ga4-card" /> }));
vi.mock("@/components/WebsiteIntegrationCard", () => ({ WebsiteIntegrationCard: () => <div data-testid="website-card" /> }));
vi.mock("@/components/marketing/HubspotEmailDiagnostics", () => ({ default: () => null }));
import Settings, { defaultSettingsTab } from "./settings";

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Settings /></QueryClientProvider>);
}
const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent?.trim());

beforeEach(() => {
  state.role = "Domain Admin";
  window.history.replaceState(null, "", "/app/settings");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // Every request fails, so each query falls back to its own default.
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Settings tabs", () => {
  it("gives admins every tab and opens Workspace by default", () => {
    mount();
    expect(tabNames()).toEqual(["Workspace", "Team", "Connections", "Notifications", "Your account", "Plan & billing"]);
    expect(screen.getByTestId("settings-panel-workspace")).toBeTruthy();
  });

  it("sends voice, colors and fonts to Brand & Voice instead of editing them here", () => {
    mount();
    expect(screen.getByTestId("link-brand-voice").getAttribute("href")).toBe("/app/marketing/brand-voice");
    expect(screen.queryByTestId("input-primary-color")).toBeNull();
    expect(screen.queryByTestId("card-typography")).toBeNull();
    expect(screen.getByTestId("card-branding").textContent).toContain("Workspace details");
  });

  it("hides the admin-only Team and Connections tabs from other roles", () => {
    state.role = "Standard User";
    window.history.replaceState(null, "", "/app/settings?tab=team");
    mount();
    expect(tabNames()).toEqual(["Workspace", "Notifications", "Your account", "Plan & billing"]);
    expect(screen.getByTestId("settings-panel-workspace")).toBeTruthy();
  });

  it("puts every integration in Connections, with links to the ones on their own pages", () => {
    window.history.replaceState(null, "", "/app/settings?tab=connections");
    mount();
    expect(screen.getByTestId("ga4-card")).toBeTruthy();
    expect(screen.getByTestId("website-card")).toBeTruthy();
    expect(screen.getByTestId("link-social-accounts").getAttribute("href")).toBe("/app/marketing/social-accounts");
    expect(screen.getByTestId("link-outreach-mailbox").getAttribute("href")).toBe("/app/sales/outreach/settings");
    expect(screen.getByTestId("link-browser-extension").getAttribute("href")).toBe("/app/marketing/browser-extension");
  });

  it("shows User Management in Team, not a second member list", () => {
    window.history.replaceState(null, "", "/app/settings?tab=team");
    mount();
    expect(screen.getByTestId("embedded-users-page")).toBeTruthy();
    expect(screen.queryByTestId("card-team-management")).toBeNull();
    // One app shell: the embedded page must not draw its own header and sidebar.
    expect(screen.getAllByTestId("app-shell")).toHaveLength(1);
  });

  it("stays on Team after clearing the Entra consent return", () => {
    window.history.replaceState(null, "", "/app/settings?entraConsent=approved");
    mount();
    expect(window.location.search).toBe("?tab=team");
    expect(screen.getByTestId("settings-panel-team")).toBeTruthy();
  });

  it("switches tabs through ?tab=", () => {
    mount();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Notifications/ }));
    expect(window.location.search).toBe("?tab=notifications");
    expect(screen.getByTestId("settings-panel-notifications")).toBeTruthy();
  });
});

describe("defaultSettingsTab", () => {
  it("lands OAuth, Entra and billing returns on their tab", () => {
    expect(defaultSettingsTab(new URLSearchParams("hubspot=connected"), true)).toBe("connections");
    expect(defaultSettingsTab(new URLSearchParams("entraConsent=granted"), true)).toBe("team");
    expect(defaultSettingsTab(new URLSearchParams("billing=success"), false)).toBe("billing");
    expect(defaultSettingsTab(new URLSearchParams("hubspot=connected"), false)).toBe("workspace");
    expect(defaultSettingsTab(new URLSearchParams(""), true)).toBe("workspace");
  });
});
