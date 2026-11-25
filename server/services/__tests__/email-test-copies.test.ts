import { describe, expect, it, vi } from "vitest";
import { sendTestCopies } from "../email-test-copies";
import { selectedContactIdsSchema, testRecipientsSchema } from "@shared/audience-selection";

it("counts dispatcher suppression details when no scalar count is returned", async () => {
  const result = await sendTestCopies(["held@example.test"], async () => ({
    sentCount: 0, failedCount: 0, suppressed: [{ reason: "unsubscribed" }],
  }));
  expect(result.suppressedCount).toBe(1);
});

describe("selected recipients and separate test copies", () => {
  it("normalizes and deduplicates selected addresses across domains", () => {
    expect(testRecipientsSchema.parse(["Me@Synozur.test ", "me@chrismcnulty.test", "me@yahoo.test", "me@synozur.test"]))
      .toEqual(["me@synozur.test", "me@chrismcnulty.test", "me@yahoo.test"]);
    expect(selectedContactIdsSchema.parse({ contactIds: ["one", "two", "one"] }).contactIds).toEqual(["one", "two"]);
  });
  it("rejects malformed, empty and oversized test audiences", () => {
    for (const value of [[], ["not an address"], Array.from({ length: 11 }, (_, i) => `${i}@example.test`)]) {
      expect(testRecipientsSchema.safeParse(value).success).toBe(false);
    }
    expect(selectedContactIdsSchema.safeParse({ contactIds: [] }).success).toBe(false);
  });
  it("delivers one copy per unique address and reports suppressed and failed recipients accurately", async () => {
    const deliver = vi.fn(async (email: string) => {
      if (email.startsWith("failed")) throw new Error("Provider unavailable");
      return { sendId: email, sentCount: email.startsWith("held") ? 0 : 1, failedCount: 0, suppressedCount: email.startsWith("held") ? 1 : 0 };
    });
    const result = await sendTestCopies(["ok@example.test", "held@example.test", "failed@example.test", "ok@example.test"], deliver);
    expect(deliver.mock.calls.map(args => args[0])).toEqual(["ok@example.test", "held@example.test", "failed@example.test"]);
    expect(result).toMatchObject({ sentCount: 1, failedCount: 1, suppressedCount: 1 });
    expect(result.results[2]).toEqual({ email: "failed@example.test", error: "Provider unavailable" });
  });
});
