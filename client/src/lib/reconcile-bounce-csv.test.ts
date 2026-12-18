import { describe, expect, it } from "vitest";
import { parseBounceCsv } from "./reconcile-bounce-csv";

describe("parseBounceCsv", () => {
  it("parses Copilot bounce assessment CSVs and skips non-Suppress rows", () => {
    const csv = [
      "email,domain,recommendation,reason,bounce_code,detail",
      "a@example.com,example.com,Suppress,Address does not exist,5.4.1,550 rejected",
      "B@Example.com,example.com,Suppress (optional),Left the company (auto-reply),,No longer here",
      'keep@harvard.edu,harvard.edu,Keep for now,"Review: server error, not the address",5.4.14,Hop count exceeded',
      "a@example.com,example.com,Suppress,Duplicate,5.1.1,550 dup",
    ].join("\n");

    const result = parseBounceCsv(csv);
    expect(result.emails).toEqual(["a@example.com", "b@example.com"]);
    expect(result.skippedByRecommendation).toBe(1);
    expect(result.invalidRows).toBe(0);
  });

  it("parses plain SendGrid bounce exports and single-column lists", () => {
    const csv = [
      "email,created,reason,status",
      "hard1@test.org,1700000000,550 User unknown,5.1.1",
      "hard2@test.org,1700000001,550 Mailbox disabled,5.2.1",
      "not-an-email,1700000002,bad,5.0.0",
    ].join("\n");

    expect(parseBounceCsv(csv)).toEqual({
      emails: ["hard1@test.org", "hard2@test.org"],
      skippedByRecommendation: 0,
      invalidRows: 1,
    });

    expect(parseBounceCsv("one@a.com\ntwo@b.com\n")).toEqual({
      emails: ["one@a.com", "two@b.com"],
      skippedByRecommendation: 0,
      invalidRows: 0,
    });
  });
});
