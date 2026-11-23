import { describe, expect, it } from "vitest";
import { isUnusedSocialPost } from "./unused-social-posts";

describe("unused social post cleanup", () => {
  it.each(["draft", "approved", "rejected", "archived"])("includes undated %s leftovers", status => {
    expect(isUnusedSocialPost({ status })).toBe(true);
  });

  it.each(["scheduled", "published", "posted", "exported", "scheduled_external", "delivered", "publishing", "publish_failed", "failed", "deleted"])(
    "protects %s posts even without a date", status => {
      expect(isUnusedSocialPost({ status })).toBe(false);
    },
  );

  it.each([
    { scheduledDate: "2026-12-01" },
    { publishedAt: "2026-11-21" },
    { publishedUrl: "https://example.com/post" },
    { publishClaimToken: "claim" },
    { publishClaimOwner: "worker" },
    { publishClaimExpiresAt: "2020-01-01" }, // Expiry never makes cleanup safe.
    { publishAttemptCount: 1 },
    { publishNextAttemptAt: "2026-12-01" },
    { publishError: "Outcome unknown" },
  ])("protects delivery state %j even if status is approved", delivery => {
    expect(isUnusedSocialPost({ status: "approved", ...delivery })).toBe(false);
  });
});
