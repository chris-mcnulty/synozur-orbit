// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { navigate } from "wouter/use-browser-location";
import { setTabMarketId, setTabTenantId } from "@/lib/tabContext";

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/layout/AppLayout", () => ({ default: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { role: "Domain Admin" } }) }));
import ContactsPage from "../contacts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setTabTenantId(null);
  setTabMarketId(null);
});

it("selects only emailed contacts, supports select-all exceptions, and previews the exact remaining selection", async () => {
  navigate("/app/marketing/contacts", { replace: true });
  const contacts = [
    { id: "c1", tenantDomain: "orbit.test", email: "ada@orbit.test", firstName: "Ada", lastName: "Lovelace", company: null, jobTitle: null, linkedinUrl: null, lifecycleStage: "lead", hubspotContactId: null, source: "manual", sourceProspectId: null, lastEventAt: null, createdAt: "2026-01-01", updatedAt: "2026-01-01", prospectStatus: null, prospectIcpScore: null, outreachCampaignId: null, outreachCampaignName: null },
    { id: "c2", tenantDomain: "orbit.test", email: "grace@orbit.test", firstName: "Grace", lastName: "Hopper", company: null, jobTitle: null, linkedinUrl: null, lifecycleStage: "lead", hubspotContactId: null, source: "manual", sourceProspectId: null, lastEventAt: null, createdAt: "2026-01-01", updatedAt: "2026-01-01", prospectStatus: null, prospectIcpScore: null, outreachCampaignId: null, outreachCampaignName: null },
    { id: "c3", tenantDomain: "orbit.test", email: "", firstName: "No", lastName: "Address", company: null, jobTitle: null, linkedinUrl: null, lifecycleStage: "lead", hubspotContactId: null, source: "manual", sourceProspectId: null, lastEventAt: null, createdAt: "2026-01-01", updatedAt: "2026-01-01", prospectStatus: null, prospectIcpScore: null, outreachCampaignId: null, outreachCampaignName: null },
  ];
  const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).includes("/known-mailboxes/preview")) return { ok: true, json: async () => ({
      selectedCount: 1, eligibleCount: 0, skippedCount: 1, previewToken: "preview",
      contacts: [{ contactId: "c1", email: "ada@orbit.test", name: "Ada Lovelace", holdsToRelease: [], status: "skipped", reason: "No eligible hold." }],
    }) };
    return { ok: true, json: async () => ({ data: contacts, pagination: { page: 1, pageSize: 25, total: 3, totalPages: 1 } }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ContactsPage /></QueryClientProvider>);

  const selectAll = await screen.findByRole("checkbox", { name: "Select all contacts on this page" });
  const ada = screen.getByRole("checkbox", { name: "Select ada@orbit.test" });
  const grace = screen.getByRole("checkbox", { name: "Select grace@orbit.test" });
  expect(screen.getAllByRole("checkbox").length).toBe(4);
  expect((screen.getAllByRole("checkbox")[3] as HTMLButtonElement).disabled).toBe(true);
  expect(ada.hasAttribute("disabled")).toBe(false);
  fireEvent.click(selectAll);
  expect(screen.getByText("2 selected")).toBeTruthy();
  fireEvent.click(grace);
  expect(screen.getByText("1 selected")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Mark selected addresses as known good/ }));
  await screen.findByText("No eligible hold.");
  const previewCall = fetchMock.mock.calls.find(([url]) => String(url).includes("/known-mailboxes/preview"));
  expect(JSON.parse(previewCall?.[1]?.body as string)).toEqual({
    contacts: [{ contactId: "c1", expectedEmail: "ada@orbit.test" }],
  });
});

it("drops a contact selection on actual tenant and market context changes", async () => {
  navigate("/app/marketing/contacts", { replace: true });
  const contact = {
    id: "scope-contact", tenantDomain: "orbit.test", email: "ada@orbit.test", firstName: "Ada", lastName: "Lovelace",
    company: null, jobTitle: null, linkedinUrl: null, lifecycleStage: "lead", hubspotContactId: null, source: "manual",
    sourceProspectId: null, lastEventAt: null, createdAt: "2026-01-01", updatedAt: "2026-01-01",
    prospectStatus: null, prospectIcpScore: null, outreachCampaignId: null, outreachCampaignName: null,
  };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    data: [contact], pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
  }) }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ContactsPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Select ada@orbit.test" }));
  expect(screen.getByText("1 selected")).toBeTruthy();
  setTabTenantId("tenant-two");
  await screen.findByText("0 selected");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Select ada@orbit.test" }));
  expect(screen.getByText("1 selected")).toBeTruthy();
  setTabMarketId("market-two");
  await screen.findByText("0 selected");
});
