// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTabTenantId } from "@/lib/tabContext";
vi.mock("../HubspotRolloutReadiness", () => ({ default: () => <div>Administrative email checks</div> }));
import HubspotEmailDiagnostics from "../HubspotEmailDiagnostics";

beforeEach(() => { sessionStorage.clear(); setTabTenantId("first"); });
afterEach(cleanup);
const eligible = { connected: true, outboundAllowed: true, isAdmin: true };
describe("HubSpot settings diagnostics", () => {
  it.each([
    { ...eligible, connected: false }, { ...eligible, outboundAllowed: false }, { ...eligible, isAdmin: false },
  ])("does not show irrelevant checks for %j", props => {
    const { container } = render(<HubspotEmailDiagnostics {...props} />);
    expect(container.textContent).toBe("");
  });
  it("only mounts diagnostic queries after an administrator opens the disclosure", () => {
    const { container } = render(<HubspotEmailDiagnostics {...eligible} />);
    expect(screen.queryByText("Administrative email checks")).toBeNull();
    const details = container.querySelector("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(screen.getByText("Administrative email checks")).toBeTruthy();
    details.open = false;
    fireEvent(details, new Event("toggle"));
    expect(screen.queryByText("Administrative email checks")).toBeNull();
  });
  it("closes diagnostics when changing workspace", async () => {
    const { container } = render(<HubspotEmailDiagnostics {...eligible} />);
    const details = container.querySelector("details")!;
    details.open = true; fireEvent(details, new Event("toggle"));
    expect(screen.getByText("Administrative email checks")).toBeTruthy();
    await act(async () => setTabTenantId("second"));
    expect(screen.queryByText("Administrative email checks")).toBeNull();
    expect(container.querySelector("details")?.open).toBe(false);
  });
});
