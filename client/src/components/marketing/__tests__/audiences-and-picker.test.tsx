// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const runtime = vi.hoisted(() => ({
  context: JSON.stringify(["tenant-a", "market-a"]),
  listeners: [] as Array<() => void>,
  fetch: vi.fn(),
  legacyGroups: [] as Array<{ id: string; name: string }>,
  role: "Domain Admin",
  failSegmentRename: false,
}));

vi.mock("@/lib/tabContext", () => ({
  getTabContextSnapshot: () => runtime.context,
  getTabContextEpoch: () => 0,
  getTabTenantId: () => JSON.parse(runtime.context)[0],
  getTabMarketId: () => JSON.parse(runtime.context)[1],
  subscribeTabContext: (listener: () => void) => {
    runtime.listeners.push(listener);
    return () => { runtime.listeners = runtime.listeners.filter(item => item !== listener); };
  },
}));
vi.mock("@/pages/app/marketing/segments", () => ({
  SegmentDialog: ({ open }: { open: boolean }) => open ? <div role="dialog">Dynamic audience rule editor</div> : null,
}));
vi.mock("@/pages/app/marketing/sends", () => ({ default: () => <div>Existing recipient-list manager</div> }));
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { role: runtime.role } }) }));

import AudienceMembersPanel from "../AudienceMembersPanel";
import ContactRecipientPicker, { type MarketingContact } from "../ContactRecipientPicker";

const rulesAudience = { id: "rules-1", name: "Opened newsletter", source: "rules", memberCount: 2, ruleJson: { logic: "AND", conditions: [] } };
const staticAudience = { id: "static-1", name: "Launch group", source: "static", memberCount: 2 };
const memberRows = [
  { contactId: "contact-1", email: "one@tenant-a.example", firstName: "One" },
  { contactId: "contact-2", email: "two@tenant-a.example", firstName: "Two" },
];
const response = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });

function mount(node: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
  return queryClient;
}

function PickerHarness() {
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  return <ContactRecipientPicker mode="campaign" selectedIds={selectedIds} onSelectedIdsChange={setSelectedIds} />;
}

function ModeSwitchPickerHarness() {
  const [mode, setMode] = React.useState<"campaign" | "test">("campaign");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [selectedContacts, setSelectedContacts] = React.useState<MarketingContact[]>([]);
  const [typedEmails, setTypedEmails] = React.useState<string[]>([]);
  return <>
    <button type="button" onClick={() => {
      setMode(current => current === "campaign" ? "test" : "campaign");
      setSelectedIds([]);
      setSelectedContacts([]);
      setTypedEmails([]);
    }}>Switch recipient mode</button>
    <p data-testid="selected-contact-emails">{selectedContacts.map(contact => contact.email).join(",")}</p>
    <ContactRecipientPicker
      mode={mode}
      selectedIds={selectedIds}
      onSelectedIdsChange={setSelectedIds}
      onSelectedContactsChange={setSelectedContacts}
      typedEmails={typedEmails}
      onTypedEmailsChange={setTypedEmails}
    />
  </>;
}

describe("unified audiences and recipient picker", () => {
  beforeEach(() => {
    runtime.context = JSON.stringify(["tenant-a", "market-a"]);
    runtime.listeners = [];
    runtime.legacyGroups = [];
    runtime.role = "Domain Admin";
    runtime.failSegmentRename = false;
    runtime.fetch.mockReset().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/marketing-segments" && method === "GET") return response([rulesAudience, staticAudience]);
      if (url === "/api/marketing-segments/rules-1" && method === "PATCH") return runtime.failSegmentRename
        ? new Response(JSON.stringify({ error: "Name is unavailable." }), { status: 409, headers: { "Content-Type": "application/json" } })
        : response({ ...rulesAudience, name: JSON.parse(String(init?.body)).name });
      if (url === "/api/marketing-segments/static-1" && method === "DELETE") return new Response(null, { status: 204 });
      if (url === "/api/marketing-contacts/segments" && method === "GET") return response(runtime.legacyGroups);
      if (url.startsWith("/api/marketing-segments/") && url.includes("/members") && method === "GET") {
        return response({ members: memberRows, total: 2, page: 1, limit: 25 });
      }
      if (url === "/api/marketing-segments/rules-1/freeze" && method === "POST") return response({ ...rulesAudience, source: "static", memberCount: 2 });
      if (url === "/api/marketing-segments/static-1/members" && method === "DELETE") return response({ memberCount: 0 });
      if (url === "/api/marketing-segments" && method === "POST") return response({ id: "static-new", name: "Newly saved", source: "static", memberCount: 0 });
      if (url.startsWith("/api/marketing-contacts?")) {
        const page = new URL(url, "http://localhost").searchParams.get("page");
        return response({
          data: page === "2"
            ? [{ id: "contact-page-2", email: "second@other-domain.example", firstName: "Second" }]
            : [{ id: "contact-page-1", email: "first@tenant-a.example", firstName: "First" }],
          pagination: { page: Number(page), totalPages: 2, total: 2 },
        });
      }
      throw new Error(`Unexpected mocked request: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", runtime.fetch);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("freezes a rule audience after explicit consequence confirmation", async () => {
    mount(<AudienceMembersPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Opened newsletter/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Convert to static" }));
    expect(await screen.findByText(/Rules stop updating membership/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Freeze current members" }));
    await waitFor(() => expect(runtime.fetch).toHaveBeenCalledWith(
      "/api/marketing-segments/rules-1/freeze",
      expect.objectContaining({ method: "POST" }),
    ));
  });

  it("selects and confirms bulk member removal from a static audience", async () => {
    mount(<AudienceMembersPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Launch group/ }));
    await screen.findByText("one@tenant-a.example");
    fireEvent.click(screen.getByLabelText("Select all on this page"));
    fireEvent.click(screen.getByRole("button", { name: "Remove selected (2)" }));
    expect(await screen.findByText(/permanently removes 2 contacts/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove members" }));
    await waitFor(() => {
      const call = runtime.fetch.mock.calls.find(([url, init]) => String(url) === "/api/marketing-segments/static-1/members" && init?.method === "DELETE");
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ contactIds: ["contact-1", "contact-2"] });
    });
  });

  it("creates a static audience directly from Audiences", async () => {
    mount(<AudienceMembersPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "New static" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Newly saved" } });
    fireEvent.click(screen.getByRole("button", { name: "Create audience" }));
    await waitFor(() => {
      const call = runtime.fetch.mock.calls.find(([url, init]) => String(url) === "/api/marketing-segments" && init?.method === "POST");
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ source: "static", name: "Newly saved" });
    });
  });

  it("renames a rule audience through the explicit, prefilled dialog", async () => {
    mount(<AudienceMembersPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Opened newsletter/ }));
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const name = screen.getByLabelText("Name") as HTMLInputElement;
    expect(name.value).toBe("Opened newsletter");
    const save = screen.getByRole("button", { name: "Save name" }) as HTMLButtonElement;
    fireEvent.change(name, { target: { value: "   " } });
    expect(save.disabled).toBe(true);
    fireEvent.change(name, { target: { value: "  New title  " } });
    fireEvent.click(save);
    await waitFor(() => {
      const call = runtime.fetch.mock.calls.find(([url, init]) => String(url) === "/api/marketing-segments/rules-1" && init?.method === "PATCH");
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ name: "New title" });
    });
  });

  it("does not delete a static audience before confirmation and cancel makes no request", async () => {
    mount(<AudienceMembersPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Launch group/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/removes its membership, not Marketing Contacts/)).toBeTruthy();
    expect(runtime.fetch.mock.calls.some(([url, init]) => String(url) === "/api/marketing-segments/static-1" && init?.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(runtime.fetch.mock.calls.some(([url, init]) => String(url) === "/api/marketing-segments/static-1" && init?.method === "DELETE")).toBe(false);
  });

  it("deletes an audience only after confirmation and reports API failures without closing rename", async () => {
    mount(<AudienceMembersPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Launch group/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete audience" }));
    await waitFor(() => expect(runtime.fetch).toHaveBeenCalledWith(
      "/api/marketing-segments/static-1",
      expect.objectContaining({ method: "DELETE" }),
    ));
    runtime.failSegmentRename = true;
    fireEvent.click(screen.getByRole("button", { name: /Opened newsletter/ }));
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    expect((await screen.findByText("Name is unavailable.")).textContent).toContain("Name is unavailable.");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps mirrored audiences read-only and hides management actions for non-admins", async () => {
    runtime.role = "Standard User";
    runtime.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/marketing-segments" && (init?.method ?? "GET") === "GET") return response([{ id: "mirror", name: "Synced audience", source: "hubspot_list", memberCount: 1 }]);
      if (url === "/api/marketing-contacts/segments") return response([]);
      if (url.startsWith("/api/marketing-segments/mirror/members")) return response({ members: [], total: 0 });
      throw new Error(`Unexpected mocked request: ${String(init?.method ?? "GET")} ${url}`);
    });
    mount(<AudienceMembersPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Synced audience/ }));
    expect(await screen.findByText("Manage this audience in HubSpot.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("shows earlier legacy contact groups inline only when data exists and keeps them collapsed", async () => {
    runtime.legacyGroups = [{ id: "legacy-a", name: "Prior saved audience" }];
    mount(<AudienceMembersPanel legacyGroupsManager={<div>Legacy group editor</div>} />);
    const summary = await screen.findByText(/Earlier saved contact groups/);
    const details = summary.closest("details");
    expect(details?.open).toBe(false);
    expect(within(details as HTMLElement).getByText("Legacy group editor")).toBeTruthy();
  });

  it("retains selections across contact-search pages and follows totalPages", async () => {
    mount(<PickerHarness />);
    await screen.findByText("first@tenant-a.example");
    const firstPageCheckbox = screen.getAllByRole("checkbox")[0];
    fireEvent.click(firstPageCheckbox);
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("second@other-domain.example");
    expect(screen.getByText("first@tenant-a.example")).toBeTruthy();
    expect(runtime.fetch).toHaveBeenCalledWith(expect.stringContaining("page=2"), expect.anything());
  });

  it("drops prior contact records when parent selection props clear during a mode switch", async () => {
    mount(<ModeSwitchPickerHarness />);
    await screen.findByText("first@tenant-a.example");
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByTestId("selected-contact-emails").textContent).toContain("first@tenant-a.example");
    fireEvent.click(screen.getByRole("button", { name: "Switch recipient mode" }));
    expect(screen.getByTestId("selected-contact-emails").textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("second@other-domain.example");
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.getByTestId("selected-contact-emails").textContent).toBe("second@other-domain.example");
  });

  it("does not apply a queued static-audience create after the tenant context changes", async () => {
    let resolveCreate!: (value: Response) => void;
    runtime.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/marketing-segments" && (init?.method ?? "GET") === "GET") return response([rulesAudience, staticAudience]);
      if (url === "/api/marketing-segments" && init?.method === "POST") return new Promise<Response>(resolve => { resolveCreate = resolve; });
      throw new Error(`Unexpected request ${url}`);
    });
    mount(<AudienceMembersPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "New static" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Stale audience" } });
    fireEvent.click(screen.getByRole("button", { name: "Create audience" }));
    await waitFor(() => expect(resolveCreate).toBeTypeOf("function"));
    await act(async () => {
      runtime.context = JSON.stringify(["tenant-b", "market-b"]);
      runtime.listeners.forEach(listener => listener());
      resolveCreate(response({ id: "should-not-select", name: "Stale audience", source: "static", memberCount: 0 }));
    });
    expect(await screen.findByText("Select an audience to inspect its current members.")).toBeTruthy();
    expect(runtime.fetch.mock.calls.filter(([url, init]) => String(url).includes("should-not-select")).length).toBe(0);
  });
});
