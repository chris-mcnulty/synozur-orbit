import { describe, expect, it } from "vitest";
import { parseRecipientEmails } from "./ContactRecipientPicker";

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
