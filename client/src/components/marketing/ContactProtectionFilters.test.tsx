// @vitest-environment jsdom
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import ContactProtectionFilters from "./ContactProtectionFilters";
import { contactProtectionFilterSchema, IMPORT_HOLD_FILTERS, type ContactProtectionFilters as Values } from "@shared/contact-protection-filters";

afterEach(cleanup);
function Harness() {
  const [filters, setFilters] = useState<Values>(contactProtectionFilterSchema.parse({}));
  return <><ContactProtectionFilters value={filters} onChange={setFilters} />
    <output data-testid="filters">{JSON.stringify(filters)}</output></>;
}
const values = () => JSON.parse(screen.getByTestId("filters").textContent!);
describe("contact protection filter controls", () => {
  it("combines independent subscription and active hold filters", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Subscription evidence"), {target:{value:"subscribed"}});
    fireEvent.change(screen.getByLabelText("Active import holds"), {target:{value:"catch-all"}});
    expect(values()).toEqual({subscription:"subscribed",importHold:"catch-all",contactView:""});
    expect(screen.getByText(/No active import holds does not mean permission to send/)).toBeTruthy();
    const holdSelect = screen.getByLabelText("Active import holds") as HTMLSelectElement;
    expect(holdSelect.options.length).toBe(IMPORT_HOLD_FILTERS.length);
  });
  it("opens and closes the Wix correction view without retaining contradictory protection filters", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Subscription evidence"), {target:{value:"unsubscribed"}});
    fireEvent.change(screen.getByLabelText("Active import holds"), {target:{value:"none"}});
    const button = screen.getByRole("button", {name:"Wix correction needed"});
    fireEvent.click(button);
    expect(values()).toEqual({subscription:"",importHold:"",contactView:"wix_correction_needed"});
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/excluding known global unsubscribes/)).toBeTruthy();
    fireEvent.click(button);
    expect(values()).toEqual({subscription:"",importHold:"",contactView:""});
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });
  it.each([
    {subscription:"made_up"}, {importHold:"'; DROP TABLE marketing_contacts"},
    {contactView:"all_tenants"}, {subscription:["subscribed","unsubscribed"]},
  ])("rejects unsupported or ambiguous filter values: %j", input => {
    expect(contactProtectionFilterSchema.safeParse(input).success).toBe(false);
  });
});
