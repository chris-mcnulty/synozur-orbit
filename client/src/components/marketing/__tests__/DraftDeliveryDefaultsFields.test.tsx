// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  contactsEnabled: true,
  audiences: [
    { id: "seg-1", name: "Enterprise CIOs", memberCount: 48, source: "static" },
  ] as Array<{ id: string; name: string; memberCount: number; source?: string }>,
}));

vi.mock("@/hooks/useFeatureFlag", () => ({
  useFeatureFlagWithLoading: () => ({ enabled: state.contactsEnabled, isLoading: false }),
}));
vi.mock("@/lib/tabContext", () => ({
  getTabTenantId: () => "tenant-a",
  getTabMarketId: () => "market-a",
}));

import { DraftDeliveryDefaultsFields, type DraftSenderIdentityOption, type DraftRecipientListOption } from "../DraftDeliveryDefaultsFields";

const SENDERS: DraftSenderIdentityOption[] = [
  { id: "sender-1", name: "Editorial", email: "editorial@example.com", replyToEmail: null, isDefault: true },
  { id: "sender-2", name: "Events", email: "events@example.com", replyToEmail: null, isDefault: false },
];

const LISTS: DraftRecipientListOption[] = [
  { id: "list-1", name: "VIP Invitees", recipientCount: 25 },
];

function Harness({
  prefix = "create",
  onSnapshot,
}: {
  prefix?: "create" | "edit";
  onSnapshot?: (snapshot: {
    senderIdentityId: string;
    audienceType: "none" | "segment" | "list";
    marketingSegmentId: string;
    recipientListId: string;
  }) => void;
}) {
  const [senderIdentityId, setSenderIdentityId] = useState("");
  const [audienceType, setAudienceType] = useState<"none" | "segment" | "list">("none");
  const [marketingSegmentId, setMarketingSegmentId] = useState("");
  const [recipientListId, setRecipientListId] = useState("");

  onSnapshot?.({ senderIdentityId, audienceType, marketingSegmentId, recipientListId });

  return (
    <DraftDeliveryDefaultsFields
      prefix={prefix}
      heading={prefix === "create" ? "Delivery Defaults (optional)" : "Delivery Defaults"}
      senderIdentityId={senderIdentityId}
      onSenderIdentityIdChange={setSenderIdentityId}
      audienceType={audienceType}
      onAudienceTypeChange={setAudienceType}
      marketingSegmentId={marketingSegmentId}
      onMarketingSegmentIdChange={setMarketingSegmentId}
      recipientListId={recipientListId}
      onRecipientListIdChange={setRecipientListId}
      senderIdentities={SENDERS}
      defaultSenderIdentity={SENDERS[0]}
      recipientLists={LISTS}
      audiencesEnabled={true}
    />
  );
}

const fetchMock = vi.fn(async () => ({ ok: true, json: async () => state.audiences }));

function mount(prefix: "create" | "edit" = "create", onSnapshot?: Parameters<typeof Harness>[0]["onSnapshot"]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness prefix={prefix} onSnapshot={onSnapshot} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.contactsEnabled = true;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DraftDeliveryDefaultsFields", () => {
  it("lets editors pick an optional sender and switch between audience and recipient list in create mode", async () => {
    let latest = {
      senderIdentityId: "",
      audienceType: "none" as "none" | "segment" | "list",
      marketingSegmentId: "",
      recipientListId: "",
    };
    mount("create", snapshot => { latest = snapshot; });

    expect(screen.getByTestId("create-delivery-defaults-section")).toBeTruthy();

    const senderSelect = screen.getByTestId("select-create-sender-identity") as HTMLSelectElement;
    expect(senderSelect.value).toBe("");
    fireEvent.change(senderSelect, { target: { value: "sender-2" } });
    expect(latest.senderIdentityId).toBe("sender-2");

    fireEvent.click(screen.getByTestId("button-create-audience-segment"));
    expect(latest.audienceType).toBe("segment");
    expect(await screen.findByTestId("select-create-audience")).toBeTruthy();

    fireEvent.click(screen.getByTestId("button-create-audience-list"));
    expect(latest.audienceType).toBe("list");
    expect(latest.marketingSegmentId).toBe("");
    expect(screen.getByTestId("select-create-recipient-list")).toBeTruthy();

    fireEvent.click(screen.getByTestId("button-create-audience-none"));
    expect(latest.audienceType).toBe("none");
    expect(latest.marketingSegmentId).toBe("");
    expect(latest.recipientListId).toBe("");
  });

  it("preserves edit-prefixed test ids for the Edit Email dialog", () => {
    mount("edit");
    expect(screen.getByTestId("edit-delivery-defaults-section")).toBeTruthy();
    expect(screen.getByTestId("select-edit-sender-identity")).toBeTruthy();
    expect(screen.getByTestId("button-edit-audience-none")).toBeTruthy();
    expect(screen.getByTestId("button-edit-audience-segment")).toBeTruthy();
    expect(screen.getByTestId("button-edit-audience-list")).toBeTruthy();
  });
});
