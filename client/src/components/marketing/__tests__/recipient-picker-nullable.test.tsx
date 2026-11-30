// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ContactRecipientPicker, { type MarketingContact } from "../ContactRecipientPicker";

vi.mock("@/lib/tabContext", () => ({
  getTabContextSnapshot: () => "tenant-market",
  getTabTenantId: () => "tenant",
  getTabMarketId: () => "market",
  subscribeTabContext: () => () => undefined,
}));

const contacts: MarketingContact[] = [
  { id: "null", email: null, name: "No address" },
  { id: "empty", email: "", name: "Empty address" },
  { id: "space", email: "   ", name: "Whitespace address" },
  { id: "invalid", email: "not-an-email", name: "Invalid address" },
  { id: "valid", email: "  One@Example.com ", name: "Valid address" },
  { id: "duplicate", email: "one@example.com", name: "Duplicate address" },
  { id: "second", email: "two@example.com", name: "Second address" },
];
function mount(mode: "test" | "campaign", typed: string[] = []) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: contacts }))));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Harness() {
    const [ids, setIds] = useState<string[]>([]);
    const [records, setRecords] = useState<MarketingContact[]>([]);
    const [emails, setEmails] = useState(typed);
    return <>
      <button onClick={() => setIds([])}>Clear selection</button>
      <output data-testid="records">{JSON.stringify(records)}</output>
      <output data-testid="ids">{ids.join(",")}</output>
      <ContactRecipientPicker mode={mode} selectedIds={ids} onSelectedIdsChange={setIds}
        onSelectedContactsChange={setRecords} typedEmails={emails} onTypedEmailsChange={setEmails} />
    </>;
  }
  render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
  return client;
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("recipient picker with nullable contact emails", () => {
  it.each(["test", "campaign"] as const)("renders mixed contacts safely in %s mode and explains unavailable recipients", async mode => {
    mount(mode);
    await screen.findByText("No address");
    const boxes = screen.getAllByRole("checkbox") as HTMLButtonElement[];
    expect(boxes.slice(0, 4).every(box => box.disabled)).toBe(true);
    expect(boxes[4].disabled).toBe(false);
    expect(screen.getAllByText("No email address — cannot receive email")).toHaveLength(3);
    fireEvent.click(boxes[0]);
    expect(screen.getByTestId("ids").textContent).toBe("");
    fireEvent.click(boxes[4]);
    expect(screen.getByTestId("ids").textContent).toBe("valid");
  });

  it("deduplicates trimmed mixed-case addresses at the ten-recipient limit", async () => {
    mount("test", Array.from({ length: 10 }, (_, i) => i === 0 ? "ONE@example.com " : `test${i}@example.com`));
    await screen.findByText("Valid address");
    const boxes = screen.getAllByRole("checkbox") as HTMLButtonElement[];
    expect(boxes[4].disabled).toBe(false);
    expect(boxes[6].disabled).toBe(true);
    fireEvent.click(boxes[4]);
    fireEvent.click(boxes[5]);
    expect(screen.getAllByText("10/10 total test recipients").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Additional test addresses"), { target: { value: "one@EXAMPLE.com" } });
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Additional test addresses"), { target: { value: "eleven@example.com" } });
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it.each(["test", "campaign"] as const)("refreshes selected records and drops unusable addresses in %s mode", async mode => {
    const client = mount(mode);
    await screen.findByText("Valid address");
    fireEvent.click(screen.getAllByRole("checkbox")[4]);
    await act(async () => {
      client.setQueryData(["/api/marketing-contacts", "tenant", "market", "", 1, 25], {
        data: contacts.map(contact => contact.id === "valid" ? { ...contact, email: "changed@example.com" } : contact),
      });
    });
    await waitFor(() => expect(screen.getByTestId("records").textContent).toContain("changed@example.com"));
    await act(async () => {
      client.setQueryData(["/api/marketing-contacts", "tenant", "market", "", 1, 25], {
        data: contacts.map(contact => contact.id === "valid" ? { ...contact, email: null } : contact),
      });
    });
    await waitFor(() => expect(screen.getByTestId("ids").textContent).toBe(""));
    expect(screen.getByTestId("records").textContent).toBe("[]");
  });

  it("clears retained records when parent selection clears", async () => {
    mount("test");
    await screen.findByText("Valid address");
    fireEvent.click(screen.getAllByRole("checkbox")[4]);
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    await waitFor(() => expect(screen.getByTestId("records").textContent).toBe("[]"));
  });
});
