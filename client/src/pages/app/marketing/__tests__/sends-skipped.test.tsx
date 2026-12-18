// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const runtime = vi.hoisted(() => ({
  fetch: vi.fn(),
  context: JSON.stringify(["tenant-a", "market-a"]),
}));

vi.mock("@/lib/tabContext", () => ({
  getTabContextSnapshot: () => runtime.context,
  getTabContextEpoch: () => 0,
  getTabTenantId: () => "tenant-a",
  getTabMarketId: () => "market-a",
  subscribeTabContext: () => () => undefined,
}));
vi.mock("@/components/layout/AppLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/useFeatureFlag", () => ({ useFeatureFlag: () => true }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import SendsPage from "../sends";

const response = (payload: unknown) => new Response(JSON.stringify(payload), {
  status: 200,
  headers: { "Content-Type": "application/json" },
});
const emptySend = {
  id: "send-1",
  emailId: null,
  subject: "April field notes",
  totalRecipients: 3,
  sentCount: 3,
  failedCount: 0,
  bounceCount: 0,
  unsubscribeCount: 0,
  spamCount: 0,
  openCount: 0,
  clickCount: 0,
  deliveredCount: 3,
  status: "completed",
  scheduledAt: null,
  createdAt: "2026-04-01T12:00:00Z",
  completedAt: "2026-04-01T12:01:00Z",
  errorMessage: null,
};
const recipient = (id: string, email: string, patch: Record<string, unknown> = {}) => ({
  id, email, name: null, status: "sent", suppressionReason: null, errorMessage: null,
  sentAt: null, deliveredAt: null, bouncedAt: null, unsubscribedAt: null, openedAt: null,
  clickedAt: null, openCount: 0, clickCount: 0, hubspotContactId: null, hsSyncStatus: null,
  ...patch,
});
const recipients3 = [
  recipient("r1", "one@example.test"),
  recipient("r2", "two@example.test"),
  recipient("r3", "three@example.test"),
];

function setup(sends: unknown[], detail: unknown) {
  runtime.fetch.mockReset().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/email-sends") return response(sends);
    if (url === "/api/email-sends/send-1") return response(detail);
    if (url === "/api/email-recipient-lists") return response([]);
    if (url === "/api/email-suppressions") return response([]);
    if (url === "/api/email-sender-identities") return response([]);
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", runtime.fetch);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><SendsPage /></QueryClientProvider>);
}

async function openDetail() {
  fireEvent.click(await screen.findByTestId("card-send-send-1"));
}

describe("skipped recipient reporting", () => {
  it("ignores missing addresses and case duplicates in legacy recipient counts", async () => {
    const oldSend = { ...emptySend, totalRecipients: 0, selectedRecipientCount: undefined };
    setup([oldSend], {
      ...oldSend,
      recipients: [
        recipient("null", "", { email: null }), recipient("empty", ""),
        recipient("space", "   "), recipient("mixed", " One@Example.com "),
        recipient("duplicate", "one@example.com"),
      ],
    });
    await openDetail();
    expect((await screen.findByTestId("stat-selected-send-1")).textContent).toBe("1");
  });

  beforeEach(() => {
    runtime.context = JSON.stringify(["tenant-a", "market-a"]);
    window.history.replaceState({}, "", "/");
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("reports four selected, three sent, and a catch-all recipient skipped", async () => {
    const skipped = recipient("r4", "four@example.test", {
      status: "suppressed", suppressionReason: "unknown", errorMessage: "Catch-all address",
    });
    setup([{ ...emptySend, selectedRecipientCount: 4, skippedCount: 1 }], {
      ...emptySend, selectedRecipientCount: 4, skippedCount: 1, recipients: [...recipients3, skipped],
    });
    expect((await screen.findByTestId("badge-selected-send-1")).textContent).toContain("4 selected");
    expect(screen.getByTestId("badge-sent-send-1").textContent).toContain("3 sent");
    expect(screen.getByTestId("badge-skipped-send-1").textContent).toContain("1 skipped");
    await openDetail();
    expect((await screen.findByTestId("stat-selected-send-1")).textContent).toContain("4");
    expect(screen.getByTestId("stat-skipped-send-1").textContent).toContain("1");
    expect((await screen.findByTestId("badge-skipped-r4")).textContent).toContain("Skipped");
    expect(screen.getByTestId("text-skipped-reason-r4").textContent).toContain("Catch-all address");
    expect(screen.queryByText("0 opens")).toBeNull();
  });

  it("shows an all-skipped send and an export entry without inventing delivery", async () => {
    const skipped = recipient("r4", "four@example.test", {
      status: "suppressed", suppressionReason: "import_protection", errorMessage: null,
    });
    setup([{ ...emptySend, totalRecipients: 0, sentCount: 0, selectedRecipientCount: 1, skippedCount: 1 }], {
      ...emptySend, totalRecipients: 0, sentCount: 0, selectedRecipientCount: 1, skippedCount: 1, recipients: [skipped],
    });
    await openDetail();
    expect((await screen.findByTestId("stat-selected-send-1")).textContent).toContain("1");
    expect(screen.getByTestId("stat-sent-send-1").textContent).toContain("0");
    expect(screen.getByTestId("text-skipped-reason-r4").textContent).toContain("Import review required");
    fireEvent.click(screen.getByTestId("button-toggle-skipped-recipients"));
    expect(await screen.findByTestId("button-download-skipped-csv")).toBeTruthy();
  });

  it("keeps legacy sends honest and gives active prospects a readable reason", async () => {
    const oldSend = { ...emptySend, totalRecipients: 3, selectedRecipientCount: undefined, skippedCount: undefined };
    setup([oldSend], {
      ...oldSend,
      recipients: [...recipients3, recipient("r4", "four@example.test", {
        status: "suppressed", suppressionReason: "active_prospect", errorMessage: null,
      })],
    });
    expect((await screen.findByTestId("badge-selected-send-1")).textContent).toContain("3 selected");
    expect(screen.queryByTestId("badge-skipped-send-1")).toBeNull();
    await openDetail();
    expect((await screen.findByTestId("text-skipped-reason-r4")).textContent).toContain("Active sales prospect");
    expect(screen.getByTestId("stat-selected-send-1").textContent).toContain("4");
    expect(screen.getByTestId("stat-skipped-send-1").textContent).toContain("1");
  });

  it("uses saved selected and skipped counts when every address was skipped", async () => {
    const allSkippedSend = { ...emptySend, totalRecipients: 0, sentCount: 0, selectedRecipientCount: 2, skippedCount: 2 };
    setup([allSkippedSend], {
      ...allSkippedSend,
      recipients: [
        recipient("r1", "one@example.test", { status: "suppressed", suppressionReason: "hubspotoptout" }),
        recipient("r2", "two@example.test", { status: "suppressed", suppressionReason: "subscription_opt_out" }),
      ],
    });
    expect((await screen.findByTestId("badge-selected-send-1")).textContent).toContain("2 selected");
    await openDetail();
    expect((await screen.findByTestId("text-skipped-reason-r1")).textContent).toContain("Unsubscribed in HubSpot");
    expect(screen.getByTestId("text-skipped-reason-r2").textContent).toContain("Unsubscribed from this email category");
  });

  it("shows readable labels for unengaged and non-marketing send-time exclusions", async () => {
    const skippedSend = { ...emptySend, totalRecipients: 1, sentCount: 1, selectedRecipientCount: 3, skippedCount: 2 };
    setup([skippedSend], {
      ...skippedSend,
      recipients: [
        recipient("r1", "one@example.test"),
        recipient("r2", "two@example.test", { status: "suppressed", suppressionReason: "unengaged_contact" }),
        recipient("r3", "three@example.test", { status: "suppressed", suppressionReason: "non_marketing_contact" }),
      ],
    });
    await openDetail();
    expect((await screen.findByTestId("text-skipped-reason-r2")).textContent).toContain("Unengaged contact");
    expect(screen.getByTestId("text-skipped-reason-r3").textContent).toContain("Non-marketing contact");
  });
});
