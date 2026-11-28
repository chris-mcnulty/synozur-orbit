// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import ContactProtectionSummary, { contactEmailStatus } from "./ContactProtectionSummary";
import type { ContactProtectionSummary as Summary } from "@shared/contact-protection-filters";

afterEach(cleanup);
const empty: Summary = {
  globallyUnsubscribed: false, recoveryHold: false, sourceSubscriptions: [],
  activeHolds: [], releasedHolds: [], retainedHolds: [],
};
describe("contact row protection summary", () => {
  it("shows one neutral status instead of import evidence and review history", () => {
    render(<ContactProtectionSummary summary={empty} />);
    expect(screen.getByText("No email holds")).toBeTruthy();
    expect(screen.getByLabelText("Email status: No email holds").title).toContain("provider checks still apply");
    expect(screen.queryByText(/Evidence only|Imported as|No imported subscription/)).toBeNull();
    expect(screen.queryByText(/sendable|eligible|ready to send/i)).toBeNull();
  });
  it("prioritizes a real unsubscribe over historical imported statuses", () => {
    render(<ContactProtectionSummary summary={{
      ...empty, globallyUnsubscribed: true, sourceSubscriptions: ["subscribed","never_subscribed"],
      activeHolds: ["catch-all","historical_bounce"], retainedHolds: ["catch-all"],
      releasedHolds: ["no_affirmative_permission"],
    }} />);
    expect(screen.getByText("Unsubscribed")).toBeTruthy();
    expect(screen.getAllByLabelText(/Email status/)).toHaveLength(1);
    expect(screen.queryByText(/Imported as|Reviewed/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("does not present a recovery hold as a genuine unsubscribe", () => {
    render(<ContactProtectionSummary summary={{ ...empty, recoveryHold: true }} />);
    expect(screen.getByText("Email paused")).toBeTruthy();
    expect(screen.queryByText("Unsubscribed")).toBeNull();
  });
  it("does not silently treat a missing projection as a clean status", () => {
    render(<ContactProtectionSummary />);
    expect(screen.getByText("Email status unavailable")).toBeTruthy();
    expect(screen.queryByText("No email holds")).toBeNull();
  });
  it.each([
    [["catch-all"], "Confirm mailbox"],
    [["no_affirmative_permission", "catch-all"], "Permission needed"],
    [["historical_bounce", "no_affirmative_permission"], "Email bounced"],
    [["historical_complaint", "catch-all"], "Email blocked"],
    [["invalid"], "Email blocked"],
    [["unknown"], "Email needs review"],
  ])("uses plain language for %j and retains all active reasons on demand", (holds, label) => {
    const result = contactEmailStatus({ ...empty, activeHolds: holds });
    expect(result.label).toBe(label);
    expect(result.reason.length).toBeGreaterThan(0);
  });
  it("does not let old never-subscribed evidence override resolved holds", () => {
    expect(contactEmailStatus({ ...empty, sourceSubscriptions: ["never_subscribed"], releasedHolds: ["no_affirmative_permission", "catch-all"] }).label).toBe("No email holds");
  });
});
