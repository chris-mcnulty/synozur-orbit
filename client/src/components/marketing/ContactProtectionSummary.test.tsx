// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import ContactProtectionSummary from "./ContactProtectionSummary";
import type { ContactProtectionSummary as Summary } from "@shared/contact-protection-filters";

afterEach(cleanup);
const empty: Summary = {
  globallyUnsubscribed: false, recoveryHold: false, sourceSubscriptions: [],
  activeHolds: [], releasedHolds: [], retainedHolds: [],
};
describe("contact row protection summary", () => {
  it("never treats missing evidence or an absence of holds as permission", () => {
    render(<ContactProtectionSummary summary={empty} />);
    expect(screen.getByText("No imported subscription evidence")).toBeTruthy();
    expect(screen.getByText("No active import holds")).toBeTruthy();
    expect(screen.getByText(/Evidence only · not permission to send/)).toBeTruthy();
    expect(screen.queryByText(/sendable|eligible|ready to send/i)).toBeNull();
  });
  it("keeps unsubscribe, historical subscription, active and reviewed holds distinct", () => {
    render(<ContactProtectionSummary summary={{
      ...empty, globallyUnsubscribed: true, sourceSubscriptions: ["subscribed","never_subscribed"],
      activeHolds: ["catch-all","historical_bounce"], retainedHolds: ["catch-all"],
      releasedHolds: ["no_affirmative_permission"],
    }} />);
    for (const label of ["Globally unsubscribed","Imported as subscribed","Imported as never subscribed",
      "Reviewed · retained: Catch-all address","Active hold: Historical bounce","Reviewed · released: No affirmative permission"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("No active import holds")).toBeNull();
  });
  it("does not present a recovery hold as a genuine unsubscribe", () => {
    render(<ContactProtectionSummary summary={{ ...empty, recoveryHold: true }} />);
    expect(screen.getByText("Recovery hold")).toBeTruthy();
    expect(screen.queryByText("Globally unsubscribed")).toBeNull();
  });
  it("does not silently treat a missing projection as a clean status", () => {
    render(<ContactProtectionSummary />);
    expect(screen.getByText(/Protection summary unavailable/)).toBeTruthy();
    expect(screen.queryByText("No active import holds")).toBeNull();
  });
});
