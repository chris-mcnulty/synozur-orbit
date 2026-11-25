import { describe, expect, it } from "vitest";
import {
  contactProtectionFilterSchema, readContactReviewLocation, writeContactReviewLocation,
} from "./contact-protection-filters";

describe("contact review URL validation", () => {
  it("defaults malformed fields independently without weakening server validation", () => {
    expect(readContactReviewLocation("?subscription=send_now&importHold=none&contactView=all&stage=admin&origin=evil&page=-1"))
      .toEqual({ search: "", stage: "", origin: "", subscription: "", importHold: "none", contactView: "", page: 1 });
    expect(contactProtectionFilterSchema.safeParse({ subscription: "send_now" }).success).toBe(false);
  });
  it.each(["0", "-3", "1.5", "Infinity", "9007199254740992", "2x", "01", ""])("rejects invalid page %s", page => {
    expect(readContactReviewLocation(`?page=${page}`).page).toBe(1);
  });
  it("ignores duplicate fields, overlong search, and all action or authorization state", () => {
    const value = readContactReviewLocation(`?search=${"x".repeat(501)}&subscription=subscribed&subscription=unsubscribed&page=2&page=3&selectedContact=abc&reviewForm=approve&canSend=true&tenantId=other`);
    expect(value).toEqual({ search: "", stage: "", origin: "", subscription: "", importHold: "", contactView: "", page: 1 });
  });
  it("serializes only allowed filter values and preserves unrelated URL parameters", () => {
    const query = writeContactReviewLocation("?unrelated=ok&page=7", {
      search: "Ada & Co", subscription: "subscribed", selectedContact: "private",
    } as any);
    const params = new URLSearchParams(query);
    expect(params.get("search")).toBe("Ada & Co");
    expect(params.get("unrelated")).toBe("ok");
    expect(params.has("page")).toBe(false);
    expect(params.has("selectedContact")).toBe(false);
  });
});
