// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setTabTenantId, setTabMarketId } from "@/lib/tabContext";
import { contactManagementRequest, getContactManagementScope } from "@/lib/contact-management-request";
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { role: "Domain Admin" } }) }));
import ContactRelationships from "../ContactRelationships";
import AudienceCleanup, { SelectedContactsEmailPreview } from "../AudienceCleanup";
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
let fetchMock: ReturnType<typeof vi.fn>;
function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  return client;
}
const preview = { name: "Friends", managed: false, total: 3, usable: 1, permissionNotice: "Availability is not permission.",
  people: [{ id: "missing", name: "Phone friend", email: null, reasons: ["No email address"] },
    { id: "bounced", name: "Bounced friend", email: "old@example.test", reasons: ["Bounce suppression"] },
    { id: "ready", name: "Other friend", email: "ok@example.test", reasons: [] }] };
beforeEach(() => {
  sessionStorage.clear(); setTabTenantId("a"); setTabMarketId("one");
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/audience-cleanup")) return json(init?.method === "POST" ? { removed: 1 } : preview);
    if (url.endsWith("/audiences")) return json([]);
    if (url.includes("/history")) return json({ entries: [], nextOffset: null });
    if (init?.method === "POST") return json({ id: "note" });
    return json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("contact management controls and context safety", () => {
  it("previews usable recipients for an ad-hoc contact selection before an audience exists", async () => {
    fetchMock.mockResolvedValueOnce(json(preview));
    mount(<SelectedContactsEmailPreview contactIds={["one", "two", "three"]} categories={[]} />);
    expect(await screen.findByText(/3 selected contacts · 1 usable email recipients · 2 currently unusable/)).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ contactIds: ["one", "two", "three"], categories: [] });
  });
  it("adds an ordinary note without an evidence form and clears the draft after save", async () => {
    mount(<ContactRelationships contactId="friend" name="Old friend" onDeleted={vi.fn()} />);
    await screen.findByText("No notes yet.");
    fireEvent.change(screen.getByLabelText("New relationship note"), { target: { value: "Met at school" } });
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url.endsWith("/notes") && init?.method === "POST")).toBe(true));
    expect(JSON.parse(fetchMock.mock.calls.find(([, init]) => init?.method === "POST")![1]!.body as string)).toEqual({ body: "Met at school" });
    await waitFor(() => expect((screen.getByLabelText("New relationship note") as HTMLTextAreaElement).value).toBe(""));
  });
  it("requires named confirmation for Delete and does nothing on cancel", async () => {
    const deleted = vi.fn();
    mount(<ContactRelationships contactId="friend" name="Old friend" onDeleted={deleted} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete contact" }));
    expect(screen.getByRole("heading", { name: "Delete “Old friend”?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete contact" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Delete contact" }).at(-1)!);
    await waitFor(() => expect(deleted).toHaveBeenCalledOnce());
    expect(await screen.findByText("Contact deleted. Change history has been retained.")).toBeTruthy();
    expect(screen.queryByLabelText("New relationship note")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restore contact" }));
    expect(screen.getByText(/Audience memberships are not restored/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Confirm restore" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Type Old friend to confirm"), { target: { value: "Old friend" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore" }));
    await screen.findByLabelText("New relationship note");
    expect(fetchMock.mock.calls.some(([url, init]) => url.endsWith("/restore") && init?.method === "POST")).toBe(true);
  });
  it("shows read-only actor, action and audience history independently of notes, with older pages", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/history")) return json({ entries: [{
        id: url.includes("offset=50") ? "older" : "change", actorId: "operator", actorName: "Alex Editor",
        origin: url.includes("offset=50") ? "automatic" : "manual", action: "audience_removed",
        changedFields: [], audienceId: "static", audienceKind: "marketing", audienceName: "Local friends",
        createdAt: "2026-11-29T10:00:00Z",
      }], nextOffset: url.includes("offset=50") ? null : 50 });
      return json([]);
    });
    mount(<ContactRelationships contactId="friend" name="Old friend" onDeleted={vi.fn()} />);
    expect(await screen.findByText("Removed from audience")).toBeTruthy();
    expect(screen.getByText(/Alex Editor/)).toBeTruthy();
    expect(screen.getByText(/Local friends/)).toBeTruthy();
    expect(screen.getByText("Local change")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Contact change history" }).querySelector("textarea")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Load older changes" }));
    await screen.findByText("Automatic source update");
    expect(screen.queryByRole("button", { name: "Load older changes" })).toBeNull();
  });
  it("retries failed history reads and never treats an error as empty history", async () => {
    let failed = false;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/history")) {
        if (!failed) { failed = true; return json({ error: "Unavailable" }, 503); }
        return json({ entries: [], nextOffset: null });
      }
      return json([]);
    });
    mount(<ContactRelationships contactId="friend" name="Friend" onDeleted={vi.fn()} />);
    await screen.findByRole("button", { name: "Retry history" });
    expect(screen.queryByText("No recorded changes yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry history" }));
    await screen.findByText("No recorded changes yet.");
  });
  it("previews cleanup counts, permits exceptions, and sends only one confirmed removal", async () => {
    mount(<AudienceCleanup kind="marketing" id="static" />);
    await screen.findByText("currently unusable", { exact: false });
    fireEvent.click(screen.getByRole("button", { name: "Review unusable email recipients" }));
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);
    fireEvent.click(checkboxes[0]);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal of 1 members" }));
    await screen.findByRole("status");
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(post![1]!.body as string)).toEqual({ ids: ["bounced"], confirmed: true });
  });
  it("discards drafts and cleanup selections on real tenant and market switches", async () => {
    mount(<><ContactRelationships contactId="friend" name="Friend" onDeleted={vi.fn()} /><AudienceCleanup kind="list" id="list" /></>);
    fireEvent.change(screen.getByLabelText("New relationship note"), { target: { value: "Private draft" } });
    await screen.findByRole("button", { name: "Review unusable email recipients" });
    fireEvent.click(screen.getByRole("button", { name: "Review unusable email recipients" }));
    act(() => { setTabTenantId("b"); setTabMarketId("two"); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((screen.getByLabelText("New relationship note") as HTMLTextAreaElement).value).toBe("");
  });
  it("rejects queued old-scope requests before capturing headers, even after switching away and back", async () => {
    const scope = getContactManagementScope();
    act(() => { setTabTenantId("b"); setTabTenantId("a"); });
    await expect(contactManagementRequest(scope, "/api/marketing-contacts/friend/notes", "POST", { body: "old" })).rejects.toThrow("cancelled");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("ignores late responses after switching away and back", async () => {
    let resolve!: (value: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>(r => { resolve = r; }));
    const result = contactManagementRequest(getContactManagementScope(), "/api/audience-cleanup/list/list");
    act(() => { setTabMarketId("two"); setTabMarketId("one"); });
    resolve(json(preview));
    await expect(result).rejects.toThrow("cancelled");
  });
  it("shows error and retry states without offering a silent empty cleanup", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "Unavailable" }, 503));
    mount(<AudienceCleanup kind="marketing" id="static" />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: "Review unusable email recipients" });
  });
  it("updates pre-send audience preview live when excludeUnengaged and marketingContactsOnly toggle", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const parsed = new URL(url, "http://localhost");
      const exUnengaged = parsed.searchParams.get("excludeUnengaged") === "1";
      const mktOnly = parsed.searchParams.get("marketingContactsOnly") === "1";
      const skippedNonMarketing = mktOnly ? 1 : 0;
      const skippedUnengaged = exUnengaged ? 2 : 0;
      return json({
        ...preview,
        total: 5,
        usable: 5 - skippedNonMarketing - skippedUnengaged,
        skippedNonMarketing,
        skippedUnengaged,
        people: preview.people,
      });
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <AudienceCleanup kind="marketing" id="static" previewOnly excludeUnengaged={false} marketingContactsOnly={false} />
      </QueryClientProvider>,
    );
    await screen.findByText("total members", { exact: false });
    expect(screen.queryByTestId("preview-filter-skips")).toBeNull();

    rerender(
      <QueryClientProvider client={client}>
        <AudienceCleanup kind="marketing" id="static" previewOnly excludeUnengaged={true} marketingContactsOnly={true} />
      </QueryClientProvider>,
    );
    const skips = await screen.findByTestId("preview-filter-skips");
    expect(skips.textContent).toContain("1 skipped as non-marketing");
    expect(skips.textContent).toContain("2 skipped as unengaged");
    expect(fetchMock.mock.calls.some(([url]) =>
      String(url).includes("excludeUnengaged=1") && String(url).includes("marketingContactsOnly=1"),
    )).toBe(true);
  });
  it("passes excludeUnengaged and marketingContactsOnly query params for selected-contacts pre-send preview", async () => {
    fetchMock.mockResolvedValueOnce(json({
      ...preview,
      total: 3,
      usable: 1,
      skippedNonMarketing: 1,
      skippedUnengaged: 1,
    }));
    mount(
      <SelectedContactsEmailPreview
        contactIds={["one", "two", "three"]}
        categories={[]}
        excludeUnengaged={true}
        marketingContactsOnly={true}
      />,
    );
    const skips = await screen.findByTestId("preview-filter-skips");
    expect(skips.textContent).toContain("1 skipped as non-marketing");
    expect(skips.textContent).toContain("1 skipped as unengaged");
    expect(String(fetchMock.mock.calls[0][0])).toContain("excludeUnengaged=1");
    expect(String(fetchMock.mock.calls[0][0])).toContain("marketingContactsOnly=1");
  });
});
