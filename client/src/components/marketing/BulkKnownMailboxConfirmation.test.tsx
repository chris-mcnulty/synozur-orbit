// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BulkKnownMailboxConfirmation from "./BulkKnownMailboxConfirmation";
import { setTabTenantId, setTabMarketId } from "@/lib/tabContext";

const selected = [
  { id: "c-1", email: "ada@example.test", name: "Ada Lovelace" },
  { id: "c-2", email: "grace@example.test", name: "Grace Hopper" },
];
const preview = {
  selectedCount: 2, eligibleCount: 1, skippedCount: 1, previewToken: "scope-token",
  contacts: [
    { contactId: "c-1", email: "ada@example.test", name: "Ada Lovelace", holdsToRelease: ["Address verification needed: catch-all domain"], status: "eligible" },
    { contactId: "c-2", email: "grace@example.test", name: "Grace Hopper", holdsToRelease: [], status: "skipped", reason: "Unsubscribe remains in place." },
  ],
};
const renderAction = (props: Partial<ComponentProps<typeof BulkKnownMailboxConfirmation>> = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <BulkKnownMailboxConfirmation selected={selected} role="Domain Admin" scope='[null,null]' onComplete={vi.fn()} {...props} />
  </QueryClientProvider>,
);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); setTabTenantId(null); setTabMarketId(null); });

describe("bulk known mailbox confirmation", () => {
  it("previews exact selected emails, requires confirmation, sends an optional note, and reports the result", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => preview })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ confirmedCount: 1, releasedHoldCount: 1, skippedCount: 1 }) });
    vi.stubGlobal("fetch", fetchMock);
    const onComplete = vi.fn();
    renderAction({ onComplete });

    fireEvent.click(screen.getByRole("button", { name: /Mark selected addresses as known good/ }));
    await screen.findByText("Unsubscribe remains in place.");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      contacts: [
        { contactId: "c-1", expectedEmail: "ada@example.test" },
        { contactId: "c-2", expectedEmail: "grace@example.test" },
      ],
    });
    expect(screen.getByText("Will clear: Address verification needed: catch-all domain")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Confirm eligible addresses" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("I confirm these selected addresses are known, working mailboxes."));
    expect(confirm.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText(/Note/), { target: { value: "Mailbox confirmed by account team" } });
    fireEvent.click(confirm);
    await screen.findByRole("status");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      contacts: [
        { contactId: "c-1", expectedEmail: "ada@example.test" },
        { contactId: "c-2", expectedEmail: "grace@example.test" },
      ],
      previewToken: "scope-token",
      confirmed: true,
      note: "Mailbox confirmed by account team",
    });
    expect(onComplete).toHaveBeenCalledOnce();
    expect(screen.getByText(/1 confirmed · 1 address-review flags cleared · 1 skipped/)).toBeTruthy();
  });

  it("does not make requests for read-only users or an empty selection", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = renderAction({ role: "Standard User" });
    expect(screen.queryByTestId("bulk-known-mailbox-actions")).toBeNull();
    rerender(<QueryClientProvider client={new QueryClient()}>
      <BulkKnownMailboxConfirmation selected={[]} role="Domain Admin" scope='[null,null]' onComplete={vi.fn()} />
    </QueryClientProvider>);
    expect(screen.getByRole("button", { name: /Mark selected addresses as known good/ })).toHaveProperty("disabled", true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retains selection after errors and requires a fresh preview after a stale-preview conflict", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: "Preview unavailable" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => preview })
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Preview expired" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => preview });
    vi.stubGlobal("fetch", fetchMock);
    renderAction();
    fireEvent.click(screen.getByRole("button", { name: /Mark selected addresses as known good/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Preview unavailable");
    expect(screen.getByText("2 selected")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry preview" }));
    await screen.findByText("Unsubscribe remains in place.");
    fireEvent.click(screen.getByLabelText("I confirm these selected addresses are known, working mailboxes."));
    fireEvent.click(screen.getByRole("button", { name: "Confirm eligible addresses" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Protection details changed");
    expect(screen.getByRole("button", { name: "Confirm eligible addresses" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Review fresh preview" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    await screen.findByText("Unsubscribe remains in place.");
    expect(screen.getByText("2 selected")).toBeTruthy();
  });

  it("cancels without confirming", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => preview });
    vi.stubGlobal("fetch", fetchMock);
    renderAction();
    fireEvent.click(screen.getByRole("button", { name: /Mark selected addresses as known good/ }));
    await screen.findByText("Unsubscribe remains in place.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a queued action from an old workspace before issuing a preview request", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderAction();
    act(() => setTabMarketId("another-market"));
    fireEvent.click(screen.getByRole("button", { name: /Mark selected addresses as known good/ }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores a late confirmation response after unmount even if the user returns to the original workspace", async () => {
    let resolveResult!: (result: unknown) => void;
    const resultPromise = new Promise(resolve => { resolveResult = resolve; });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => preview })
      .mockResolvedValueOnce({ ok: true, json: () => resultPromise });
    vi.stubGlobal("fetch", fetchMock);
    const onComplete = vi.fn();
    const rendered = renderAction({ onComplete });
    fireEvent.click(screen.getByRole("button", { name: /Mark selected addresses as known good/ }));
    await screen.findByText("Unsubscribe remains in place.");
    fireEvent.click(screen.getByLabelText("I confirm these selected addresses are known, working mailboxes."));
    fireEvent.click(screen.getByRole("button", { name: "Confirm eligible addresses" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    act(() => {
      setTabTenantId("another-tenant");
      rendered.unmount();
      setTabTenantId(null);
    });
    await act(async () => resolveResult({ confirmedCount: 1, releasedHoldCount: 1, skippedCount: 1 }));
    expect(onComplete).not.toHaveBeenCalled();
  });
});
