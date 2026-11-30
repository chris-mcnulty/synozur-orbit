// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setTabMarketId, setTabTenantId } from "@/lib/tabContext";
import DeletedContacts from "../DeletedContacts";
import ContactRelationships from "../ContactRelationships";

const userState = vi.hoisted(() => ({ role: "Domain Admin" }));
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { role: userState.role } }) }));

const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
let fetchMock: ReturnType<typeof vi.fn>;
const contact = { id: "c-17", email: "ada@example.test", firstName: "Ada", lastName: "Lovelace", company: "Analytical Engines Ltd", deletedAt: "2025-02-05T12:00:00.000Z" };

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><DeletedContacts /></QueryClientProvider>);
  return client;
}

beforeEach(() => {
  userState.role = "Domain Admin";
  sessionStorage.clear();
  setTabTenantId("restore-test");
  setTabMarketId("north");
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => _url.includes("/history") ? response({ entries: [], nextOffset: null }) : init?.method === "POST"
    ? response({ restored: true })
    : response({ contacts: [contact], total: 1, page: 1, pageSize: 25 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("deleted contact restoration", () => {
  it("lists deleted contacts and requires the exact full name before restoring", async () => {
    mount();
    expect(await screen.findByText("Analytical Engines Ltd")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(screen.getByRole("heading", { name: "Restore “Ada Lovelace”?" })).toBeTruthy();
    const confirm = screen.getByLabelText("Type Ada Lovelace to confirm");
    const restore = screen.getByRole("button", { name: "Restore contact" }) as HTMLButtonElement;
    expect(restore.disabled).toBe(true);
    fireEvent.change(confirm, { target: { value: "ada lovelace" } });
    expect(restore.disabled).toBe(true);
    fireEvent.change(confirm, { target: { value: "Ada Lovelace" } });
    expect(restore.disabled).toBe(false);
    fireEvent.click(restore);
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(post![1]!.body as string)).toEqual({ confirmName: "Ada Lovelace" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await screen.findByRole("status")).textContent).toContain("Contact restored. Its delivery hold remains in place.");
  });

  it("reports list errors with retry and sends page/search parameters", async () => {
    fetchMock.mockResolvedValueOnce(response({ error: "Temporarily unavailable" }, 503));
    mount();
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Analytical Engines Ltd");
    fireEvent.change(screen.getByLabelText("Search deleted contacts"), { target: { value: "ada@" } });
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("q=ada%40"))).toBe(true));
  });

  it("does not fetch deleted identities for non-admins", () => {
    userState.role = "Standard User";
    mount();
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancels confirmation without a write, and shows identity conflicts", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    fireEvent.change(screen.getByLabelText("Type Ada Lovelace to confirm"), { target: { value: "Ada Lovelace" } });
    fetchMock.mockResolvedValueOnce(response({ error: "This identity is associated with another contact. Resolve the conflict before restoring." }, 409));
    fireEvent.click(screen.getByRole("button", { name: "Restore contact" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("discards confirmations on tenant and market switches without manual rerendering", async () => {
    mount();
    for (const switchContext of [() => setTabTenantId("other"), () => setTabMarketId("south")]) {
      fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
      fireEvent.change(screen.getByLabelText("Type Ada Lovelace to confirm"), { target: { value: "Ada Lovelace" } });
      act(switchContext);
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("blocks double submission and ignores restore success arriving in an old scope", async () => {
    let resolve!: (value: Response) => void;
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    fireEvent.change(screen.getByLabelText("Type Ada Lovelace to confirm"), { target: { value: "Ada Lovelace" } });
    fetchMock.mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
    const button = screen.getByRole("button", { name: "Restore contact" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1));
    act(() => { setTabTenantId("other"); setTabTenantId("restore-test"); });
    await act(async () => { resolve(response({ restored: true })); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("requests the next page separately and distinguishes an empty deleted list", async () => {
    fetchMock.mockResolvedValueOnce(response({ contacts: [contact], total: 26, page: 1, pageSize: 25 }));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Next page" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("page=2"))).toBe(true));
    cleanup();
    fetchMock.mockResolvedValueOnce(response({ contacts: [], total: 0, page: 1, pageSize: 25 }));
    mount();
    expect(await screen.findByText("No deleted contacts")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  });

  it("keeps the restored-history and delivery hold notice visible in contact relationships", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ContactRelationships contactId="c-17" name="Ada Lovelace" onDeleted={vi.fn()} restorationHeld /></QueryClientProvider>);
    expect((await screen.findByRole("status")).textContent).toContain("Restored record: history is retained, but audiences and delivery remain held.");
  });
});
