// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { navigate } from "wouter/use-browser-location";
import { useContactReviewFilters } from "./use-contact-review-filters";
import ContactProtectionFilters from "@/components/marketing/ContactProtectionFilters";

function ReviewQueue() {
  const { update, clear, ...state } = useContactReviewFilters();
  return <>
    <output data-testid="state">{JSON.stringify(state)}</output>
    <input aria-label="Search" value={state.search} onChange={e => update({ search: e.target.value })} />
    <button onClick={() => update({ stage: "lead" })}>Lead</button>
    <button onClick={() => update({ origin: "import" })}>Import</button>
    <ContactProtectionFilters value={state} onChange={update} />
    <button onClick={() => update({ page: state.page + 1 })}>Next</button>
    <button onClick={clear}>Clear</button>
  </>;
}
const state = () => JSON.parse(screen.getByTestId("state").textContent!);
const path = "/app/marketing/contacts";
beforeEach(() => { navigate(path, { replace: true }); });
afterEach(cleanup);

describe("contact review URL navigation", () => {
  it("restores all six filters and pagination when a bookmark is reopened", () => {
    navigate(`${path}?search=Ada+%26+Co&stage=lead&origin=import&subscription=never_subscribed&importHold=permission_review&contactView=wix_correction_needed&page=3`);
    const view = render(<ReviewQueue />);
    const expected = { search: "Ada & Co", stage: "lead", origin: "import", subscription: "never_subscribed",
      importHold: "permission_review", contactView: "wix_correction_needed", page: 3 };
    expect(state()).toEqual(expected);
    view.unmount();
    render(<ReviewQueue />);
    expect(state()).toEqual(expected);
    expect((screen.getByLabelText("Subscription evidence") as HTMLSelectElement).value).toBe("never_subscribed");
  });

  it.each([
    ["search", () => fireEvent.change(screen.getByLabelText("Search"), { target: { value: "Ada" } })],
    ["stage", () => fireEvent.click(screen.getByText("Lead"))],
    ["origin", () => fireEvent.click(screen.getByText("Import"))],
    ["subscription", () => fireEvent.change(screen.getByLabelText("Subscription evidence"), { target: { value: "unsubscribed" } })],
    ["importHold", () => fireEvent.change(screen.getByLabelText("Active import holds"), { target: { value: "none" } })],
    ["contactView", () => fireEvent.click(screen.getByText("Wix correction needed"))],
  ])("resets pagination when %s changes", (_key, change) => {
    navigate(`${path}?page=4&unrelated=keep#queue`);
    render(<ReviewQueue />);
    change();
    expect(state().page).toBe(1);
    expect(window.location.search).toContain("unrelated=keep");
    expect(window.location.hash).toBe("#queue");
  });

  it("tracks real Back and Forward, including clearing explicit URL filters", async () => {
    navigate(`${path}?subscription=never_subscribed&page=4`, { replace: true });
    render(<ReviewQueue />);
    fireEvent.change(screen.getByLabelText("Active import holds"), { target: { value: "delivery_risk" } });
    fireEvent.click(screen.getByText("Next"));
    expect(state().page).toBe(2);
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(state().page).toBe(1));
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(state().page).toBe(4));
    expect(state().importHold).toBe("");
    await act(async () => { window.history.forward(); });
    await waitFor(() => expect(state().importHold).toBe("delivery_risk"));
    fireEvent.click(screen.getByText("Clear"));
    expect(state()).toEqual({ search: "", stage: "", origin: "", subscription: "", importHold: "", contactView: "", page: 1 });
    expect(window.location.search).toBe("");
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(state().subscription).toBe("never_subscribed"));
  });

  it("lets explicit navigation replace every old filter without merging saved state", () => {
    localStorage.setItem("contact-review", JSON.stringify({ subscription: "subscribed" }));
    navigate(`${path}?search=old&subscription=never_subscribed`);
    render(<ReviewQueue />);
    act(() => navigate(`${path}?origin=hubspot`));
    expect(state()).toEqual({ search: "", stage: "", origin: "hubspot", subscription: "", importHold: "", contactView: "", page: 1 });
    localStorage.clear();
  });

  it("keeps the Wix shortcut's existing filter reset behavior", () => {
    navigate(`${path}?search=Ada&stage=lead&origin=import&subscription=subscribed&importHold=none&page=5`);
    render(<ReviewQueue />);
    fireEvent.click(screen.getByText("Wix correction needed"));
    expect(state()).toEqual({ search: "Ada", stage: "lead", origin: "import", subscription: "", importHold: "",
      contactView: "wix_correction_needed", page: 1 });
    fireEvent.click(screen.getByText("Wix correction needed"));
    expect(state().contactView).toBe("");
  });
});
