import { describe, expect, it } from "vitest";
import { parseRecipientEmails } from "./ContactRecipientPicker";
import { normalizeRecipientEmail, uniqueRecipientEmails } from "@/lib/email-recipients";

describe("recipient email normalization", () => {
  it.each([null, undefined, "", "  \t\n", "not-an-email"])("does not count %j as a recipient", email => {
    expect(normalizeRecipientEmail(email)).toBeNull();
    expect(uniqueRecipientEmails([email])).toEqual([]);
  });

  it("normalizes and deduplicates all sources consistently", () => {
    expect(uniqueRecipientEmails([null, "", "  ", " One@Example.com ", "one@example.com", "TWO@example.com"]))
      .toEqual(["one@example.com", "two@example.com"]);
  });
});

describe("parseRecipientEmails", () => {
  it("normalizes case, separators, and duplicate addresses", () => {
    expect(parseRecipientEmails("One@Example.com, two@example.org\none@example.com")).toEqual({
      emails: ["one@example.com", "two@example.org"],
      invalid: [],
    });
  });

  it("keeps malformed entries visible for correction", () => {
    expect(parseRecipientEmails("ok@example.com,not-an-email")).toEqual({
      emails: ["ok@example.com"],
      invalid: ["not-an-email"],
    });
  });
});
