// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// Like the real AppLayout: draws the app shell unless nested in another page's layout.
vi.mock("@/components/layout/AppLayout", async () => {
  const React = await import("react");
  const Nested = React.createContext(false);
  return {
    default: ({ children }: any) => (React.useContext(Nested) ? <>{children}</> : <div data-testid="app-shell">{children}</div>),
    NestedLayoutProvider: ({ children }: any) => <Nested.Provider value={true}>{children}</Nested.Provider>,
  };
});
vi.mock("@/components/UpgradePrompt", () => ({ PageFeatureGate: ({ children, featureKey }: any) => <div data-testid={`gate-${featureKey}`}>{children}</div> }));
vi.mock("@/components/marketing/AudienceMembersPanel", () => ({
  default: ({ legacyGroupsManager }: any) => <div data-testid="audience-members">{legacyGroupsManager}</div>,
}));
vi.mock("@/pages/app/marketing/contacts", () => ({ SegmentsPanel: () => <div data-testid="legacy-groups" /> }));
vi.mock("@/components/marketing/HubspotSubscriptionSync", () => ({ HubspotSubscriptionSync: () => <div data-testid="hubspot-sync" /> }));
vi.mock("@/pages/app/marketing/subscription-types", async () => {
  // The real page wraps itself in AppLayout, so the mock does too.
  const { default: AppLayout } = await import("@/components/layout/AppLayout");
  return { default: () => <AppLayout><div data-testid="subscription-types" /></AppLayout> };
});
vi.mock("@/pages/app/marketing/sends", () => ({ default: ({ embeddedTab }: any) => <div data-testid={`sends-${embeddedTab}`} /> }));
import AudiencesPage from "../audiences";
import { audiencesHref } from "@/lib/audiences";

const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent?.trim());

beforeEach(() => {
  window.history.replaceState(null, "", "/app/marketing/audiences");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Audiences & Consent", () => {
  it("builds canonical tab URLs, keeping item params and skipping empty ones", () => {
    expect(audiencesHref()).toBe("/app/marketing/audiences");
    expect(audiencesHref("suppressions")).toBe("/app/marketing/audiences?tab=suppressions");
    expect(audiencesHref("audiences", { audience: "a1", legacyAudience: "" })).toBe("/app/marketing/audiences?audience=a1");
  });

  it("opens Audiences, with the older saved contact groups inside it", () => {
    render(<AudiencesPage />);
    expect(tabNames()).toEqual(["Audiences", "Subscriptions", "Suppressions"]);
    expect(screen.getByTestId("audience-members")).toBeTruthy();
    expect(screen.getByTestId("legacy-groups")).toBeTruthy();
  });

  it("puts subscription types and their HubSpot sync on one tab, in one app shell", () => {
    window.history.replaceState(null, "", "/app/marketing/audiences?tab=subscriptions");
    render(<AudiencesPage />);
    expect(screen.getByTestId("subscription-types")).toBeTruthy();
    expect(screen.getByTestId("hubspot-sync")).toBeTruthy();
    expect(screen.getAllByTestId("app-shell")).toHaveLength(1);
  });

  it("shows suppressions from Email Sends", () => {
    window.history.replaceState(null, "", "/app/marketing/audiences?tab=suppressions");
    render(<AudiencesPage />);
    expect(screen.getByTestId("sends-suppressions")).toBeTruthy();
  });

  it("gates each tab on its own feature, not the whole page on Marketing Contacts", () => {
    render(<AudiencesPage />);
    expect(screen.getByTestId("gate-marketingContacts").contains(screen.getByTestId("audience-members"))).toBe(true);
    cleanup();
    window.history.replaceState(null, "", "/app/marketing/audiences?tab=subscriptions");
    render(<AudiencesPage />);
    expect(screen.queryByTestId("gate-marketingContacts")).toBeNull();
    expect(screen.getByTestId("gate-directEmailDelivery").contains(screen.getByTestId("subscription-types"))).toBe(true);
    cleanup();
    window.history.replaceState(null, "", "/app/marketing/audiences?tab=suppressions");
    render(<AudiencesPage />);
    // Email Sends shows its own email-delivery upgrade card.
    expect(screen.queryByTestId("gate-marketingContacts")).toBeNull();
    expect(screen.getByTestId("sends-suppressions")).toBeTruthy();
  });

  it("switches tabs through ?tab= and drops a selected audience", () => {
    window.history.replaceState(null, "", "/app/marketing/audiences?audience=a1");
    render(<AudiencesPage />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Subscriptions/ }));
    expect(window.location.search).toBe("?tab=subscriptions");
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Audiences/ }));
    expect(window.location.search).toBe("");
  });
});
