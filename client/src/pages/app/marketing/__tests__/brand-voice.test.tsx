// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/components/layout/AppLayout", () => ({ default: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/components/UpgradePrompt", () => ({ PageFeatureGate: ({ children, featureKey }: any) => <div data-testid={`gate-${featureKey}`}>{children}</div> }));
vi.mock("@/components/marketing/writing-perspective", () => ({ WritingPerspectiveSettingsCard: () => <div data-testid="company-voice" /> }));
vi.mock("@/components/brand/PersonalVoiceCard", () => ({ PersonalVoiceCard: () => <div data-testid="personal-voice" /> }));
vi.mock("@/components/brand/SocialAccountVoices", () => ({ SocialAccountVoices: () => <div data-testid="account-voices" /> }));
vi.mock("@/components/brand/BrandColorsCard", () => ({ BrandColorsCard: () => <div data-testid="brand-colors" /> }));
vi.mock("@/components/brand/TypographyCard", () => ({ TypographyCard: () => <div data-testid="typography" /> }));
import BrandVoicePage from "../brand-voice";

const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent?.trim());

beforeEach(() => {
  window.history.replaceState(null, "", "/app/marketing/brand-voice");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Brand & Voice", () => {
  it("opens the company voice and says which voice each kind of draft uses", () => {
    render(<BrandVoicePage />);
    expect(tabNames()).toEqual(["Company voice", "Your voice", "Social accounts", "Visual identity"]);
    expect(screen.getByTestId("company-voice")).toBeTruthy();
    const which = screen.getByTestId("card-which-voice");
    expect(which.textContent).toContain("Sales outreach emails and LinkedIn messages");
    expect([...which.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
      "/app/marketing/brand-voice?tab=accounts", "/app/marketing/brand-voice", "/app/marketing/brand-voice?tab=personal",
    ]);
  });

  it("gates your voice on Sales Outreach and account voices on Social Accounts", () => {
    window.history.replaceState(null, "", "/app/marketing/brand-voice?tab=personal");
    render(<BrandVoicePage />);
    expect(screen.getByTestId("gate-salesOutreachCampaigns").contains(screen.getByTestId("personal-voice"))).toBe(true);
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Social accounts/ }));
    expect(window.location.search).toBe("?tab=accounts");
    expect(screen.getByTestId("gate-socialAccounts").contains(screen.getByTestId("account-voices"))).toBe(true);
  });

  it("keeps colors, fonts and the asset library together under Visual identity", () => {
    window.history.replaceState(null, "", "/app/marketing/brand-voice?tab=visual");
    render(<BrandVoicePage />);
    expect(screen.getByTestId("brand-colors")).toBeTruthy();
    expect(screen.getByTestId("typography")).toBeTruthy();
    expect(screen.getByTestId("link-brand-library").getAttribute("href")).toBe("/app/marketing/brand-library");
  });
});
