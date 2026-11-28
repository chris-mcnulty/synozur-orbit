import { describe, expect, it } from "vitest";
import { emailSendRecipientCounts, emailSendReportingCounts } from "../email-send-reporting";

describe("send history counts", () => {
  it("reports four selected, three attempted and one skipped without changing the old attempted count", () => {
    const recipients = ["a", "b", "c"].map(email => ({ email, status: "sent" }));
    recipients.push({ email: "held", status: "suppressed" });
    expect(emailSendRecipientCounts(3, recipients)).toEqual({ selectedRecipientCount: 4, skippedCount: 1 });
  });
  it("does not double-count a late skip already included in an old recipient count", () => {
    expect(emailSendRecipientCounts(4, [
      { email: "a", status: "sent" }, { email: "b", status: "sent" },
      { email: "c", status: "sent" }, { email: "held", status: "suppressed" },
    ])).toEqual({ selectedRecipientCount: 4, skippedCount: 1 });
  });
  it("reports all-skipped audiences without invented failures", () => {
    expect(emailSendRecipientCounts(0, [{ email: "held", status: "suppressed" }]))
      .toEqual({ selectedRecipientCount: 1, skippedCount: 1 });
  });
  it("does not invent exclusions in old history with no saved rows", () => {
    expect(emailSendRecipientCounts(3, [])).toEqual({ selectedRecipientCount: 3, skippedCount: 0 });
  });
  it("deduplicates email identities and recognizes old active-prospect suppression rows", () => {
    expect(emailSendRecipientCounts(0, [{ email: "Held@Example.test", status: "suppressed" }, { email: "held@example.test", status: "suppressed" }]))
      .toEqual({ selectedRecipientCount: 1, skippedCount: 1 });
  });
  it("normalizes SQL count strings at the API boundary", () => {
    expect(emailSendReportingCounts(3, "4" as any, "1" as any)).toEqual({ selectedRecipientCount: 4, skippedCount: 1 });
  });
});
