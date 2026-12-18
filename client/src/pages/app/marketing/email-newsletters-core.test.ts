import { describe, expect, it } from "vitest";
import {
  buildDraftDeliveryPayload,
  buildSavedNewsletterSearchParams,
  deriveEditDeliveryDefaults,
  deriveSendDialogDefaults,
  formatDateTimeLocalInput,
  fetchSavedNewsletterDetailForContext,
  isCurrentDeliveryConfirmation,
  type DeliveryConfirmation,
} from "./email-newsletters-core";

describe("saved newsletter management query", () => {
  it("sends pagination and filters to the server without requesting body fields", () => {
    const params = new URLSearchParams(buildSavedNewsletterSearchParams({
      page: 3,
      pageSize: 25,
      q: "  launch notes ",
      status: "approved",
      label: "__unlabeled",
      campaignId: "campaign-4",
      from: "2026-02-01",
      to: "2026-02-28",
    }));

    expect(Object.fromEntries(params)).toEqual({
      page: "3",
      pageSize: "25",
      status: "approved",
      label: "__unlabeled",
      campaignId: "campaign-4",
      q: "launch notes",
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(params.has("htmlBody")).toBe(false);
    expect(params.has("sections")).toBe(false);
  });

  it("omits optional empty search and date filters", () => {
    const params = new URLSearchParams(buildSavedNewsletterSearchParams({
      page: 1, status: "all", label: "all", campaignId: "all", q: " ",
    }));
    expect(params.has("q")).toBe(false);
    expect(params.has("from")).toBe(false);
    expect(params.has("to")).toBe(false);
  });
});

describe("bulk delivery confirmation freshness", () => {
  const confirmation: DeliveryConfirmation = {
    emailId: "email-12",
    context: '["tenant-a","market-b"]',
    mode: "contacts",
    fingerprint: "selection-3",
  };

  it("accepts the exact pending email, workspace, mode and audience", () => {
    expect(isCurrentDeliveryConfirmation(confirmation, { ...confirmation })).toBe(true);
  });

  it.each([
    ["different newsletter", { ...confirmation, emailId: "email-13" }],
    ["different workspace", { ...confirmation, context: '["tenant-c","market-b"]' }],
    ["different send mode", { ...confirmation, mode: "list" }],
    ["changed audience", { ...confirmation, fingerprint: "selection-4" }],
  ])("rejects a stale confirmation after %s", (_change, current) => {
    expect(isCurrentDeliveryConfirmation(confirmation, current)).toBe(false);
  });

  it("rejects a missing confirmation", () => {
    expect(isCurrentDeliveryConfirmation(null, confirmation)).toBe(false);
  });

  it("loads a deep-linked email directly by id, independently of the current list page", async () => {
    let requestedUrl = "";
    const fullRecord = { id: "off-page", htmlBody: "<p>Full content</p>" };
    const result = await fetchSavedNewsletterDetailForContext(
      "off-page",
      "tenant-market",
      () => "tenant-market",
      async (input, init) => {
        requestedUrl = String(input);
        expect(init?.credentials).toBe("include");
        return new Response(JSON.stringify(fullRecord), { status: 200 });
      },
    );
    expect(requestedUrl).toBe("/api/email/saved/off-page");
    expect(result).toEqual(fullRecord);
  });

  it("does not issue a detail request when the workspace context is already stale", async () => {
    let requested = false;
    await expect(fetchSavedNewsletterDetailForContext(
      "email-12",
      "old-context",
      () => "new-context",
      async () => {
        requested = true;
        return new Response("{}", { status: 200 });
      },
    )).rejects.toThrow("Workspace context changed");
    expect(requested).toBe(false);
  });
});

describe("send dialog pre-population from draft defaults", () => {
  const now = new Date("2026-06-15T12:00:00Z");

  it("selects Audience mode, pre-fills sender and future scheduled date", () => {
    const future = new Date("2026-06-20T15:30:00Z");
    const result = deriveSendDialogDefaults({
      senderIdentityId: "sender-1",
      marketingSegmentId: "seg-42",
      recipientListId: null,
      scheduledAt: future.toISOString(),
    }, now);

    expect(result).toEqual({
      sendMode: "segment",
      sendSegmentId: "seg-42",
      sendListId: "",
      sendSenderIdentityId: "sender-1",
      sendScheduleAt: formatDateTimeLocalInput(future),
    });
  });

  it("selects Recipient list mode when draft targets a list and ignores past scheduledAt", () => {
    const result = deriveSendDialogDefaults({
      senderIdentityId: "sender-2",
      marketingSegmentId: null,
      recipientListId: "list-9",
      scheduledAt: "2026-06-01T09:00:00Z",
    }, now);

    expect(result).toEqual({
      sendMode: "list",
      sendSegmentId: "",
      sendListId: "list-9",
      sendSenderIdentityId: "sender-2",
      sendScheduleAt: "",
    });
  });

  it("defaults to Test mode when no audience is saved, while preserving saved sender", () => {
    const result = deriveSendDialogDefaults({
      senderIdentityId: "sender-3",
      marketingSegmentId: null,
      recipientListId: null,
      scheduledAt: null,
    }, now);

    expect(result).toEqual({
      sendMode: "test",
      sendSegmentId: "",
      sendListId: "",
      sendSenderIdentityId: "sender-3",
      sendScheduleAt: "",
    });
  });

  it("maps draft delivery fields into Edit Email defaults", () => {
    expect(deriveEditDeliveryDefaults({
      senderIdentityId: "sender-1",
      marketingSegmentId: "seg-1",
      recipientListId: null,
    })).toEqual({
      senderIdentityId: "sender-1",
      audienceType: "segment",
      marketingSegmentId: "seg-1",
      recipientListId: "",
    });

    expect(deriveEditDeliveryDefaults({
      senderIdentityId: null,
      marketingSegmentId: null,
      recipientListId: "list-1",
    })).toEqual({
      senderIdentityId: "",
      audienceType: "list",
      marketingSegmentId: "",
      recipientListId: "list-1",
    });

    expect(deriveEditDeliveryDefaults({})).toEqual({
      senderIdentityId: "",
      audienceType: "none",
      marketingSegmentId: "",
      recipientListId: "",
    });
  });

  it("builds mutually exclusive delivery payloads for POST /api/email/saved and PATCH", () => {
    expect(buildDraftDeliveryPayload({
      senderIdentityId: "  sender-1  ",
      audienceType: "segment",
      marketingSegmentId: " seg-42 ",
      recipientListId: "list-ignored",
    })).toEqual({
      senderIdentityId: "sender-1",
      marketingSegmentId: "seg-42",
      recipientListId: null,
    });

    expect(buildDraftDeliveryPayload({
      senderIdentityId: "",
      audienceType: "list",
      marketingSegmentId: "seg-ignored",
      recipientListId: "list-7",
    })).toEqual({
      senderIdentityId: null,
      marketingSegmentId: null,
      recipientListId: "list-7",
    });

    expect(buildDraftDeliveryPayload({
      senderIdentityId: "sender-2",
      audienceType: "none",
      marketingSegmentId: "seg-ignored",
      recipientListId: "list-ignored",
    })).toEqual({
      senderIdentityId: "sender-2",
      marketingSegmentId: null,
      recipientListId: null,
    });
  });
});
