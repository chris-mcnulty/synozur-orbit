// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { navigate } from "wouter/use-browser-location";

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/layout/AppLayout", () => ({ default: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { role: "Standard User" } }) }));
import ContactsPage from "../contacts";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("maps bookmarked filters to the list API without restoring contact review or send authority", async () => {
  navigate("/app/marketing/contacts?search=Ada&stage=lead&origin=import&subscription=never_subscribed&importHold=none&contactView=wix_correction_needed&page=3&selectedContact=private&reviewForm=approve&canSend=true&tenantDomain=other",
    { replace: true });
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    data: [], pagination: { page: 3, pageSize: 25, total: 100, totalPages: 4 },
  }) });
  vi.stubGlobal("fetch", fetchMock);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ContactsPage />
  </QueryClientProvider>);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const request = new URL(fetchMock.mock.calls[0][0], "https://example.test");
  expect(Object.fromEntries(request.searchParams)).toEqual({
    page: "3", pageSize: "25", q: "Ada", lifecycle: "lead", source: "import",
    subscription: "never_subscribed", importHold: "none", contactView: "wix_correction_needed",
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: /Review filters/ }).getAttribute("aria-expanded")).toBe("true");
  expect(fetchMock.mock.calls.every(call => !call[1]?.method || call[1].method === "GET")).toBe(true);
  fireEvent.click(screen.getByText("Clear all filters"));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(fetchMock.mock.calls[1][0]).toBe("/api/marketing-contacts?page=1&pageSize=25");
  expect((screen.getByPlaceholderText("Search by name, email, or company…") as HTMLInputElement).value).toBe("");
});

it("opens edit from the contact row without opening its detail drawer", async () => {
  navigate("/app/marketing/contacts", { replace: true });
  const contact = {
    id: "contact-1", tenantDomain: "orbit.test", email: "ada@orbit.test",
    firstName: "Ada", lastName: "Lovelace", company: "Analytical Engines",
    jobTitle: "Mathematician", linkedinUrl: null, lifecycleStage: "lead",
    hubspotContactId: null, source: "manual", sourceProspectId: null,
    lastEventAt: null, createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z", prospectStatus: null,
    prospectIcpScore: null, outreachCampaignId: null, outreachCampaignName: null,
  };
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    data: [contact], pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
  }) });
  vi.stubGlobal("fetch", fetchMock);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ContactsPage />
  </QueryClientProvider>);

  const editButton = await screen.findByRole("button", { name: "Edit" });
  fireEvent.click(editButton);
  expect(await screen.findByText("Edit contact")).toBeTruthy();
  expect(screen.queryByText("HubSpot linked")).toBeNull();
  expect(fetchMock.mock.calls.every(([url]) => String(url).includes("/api/marketing-contacts?"))).toBe(true);
});
