import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GeneratedPost } from "@shared/schema";
import {
  assertPerspectiveCopyPreserved, canCorrectDraftPerspective, draftPerspectiveFingerprint,
  signPerspectivePreview, verifyPerspectivePreview, type PerspectivePreview,
} from "../bulk-post-perspective";

const post = {
  id: "post", status: "draft", content: "I invite you on Dec 9 at 11 AM.",
  updatedAt: new Date("2026-11-30T12:00:00Z"), publishAttemptCount: 0,
  overrideImageUrl: "/public-objects/event.png", scheduledDate: new Date("2026-12-04"),
} as GeneratedPost;

describe("bulk draft perspective safety", () => {
  beforeEach(() => vi.stubEnv("SESSION_SECRET", "test-only-perspective-signing-key"));
  afterEach(() => vi.unstubAllEnvs());

  it("allows only unattempted draft posts", () => {
    expect(canCorrectDraftPerspective(post)).toBe(true);
    for (const status of ["approved", "published", "exported", "deleted", "rejected", "publish_failed"]) {
      expect(canCorrectDraftPerspective({ ...post, status })).toBe(false);
    }
    for (const change of [
      { publishedAt: new Date() }, { publishedUrl: "https://social.test/post" }, { publishAttemptCount: 1 },
      { publishClaimToken: "claim" }, { publishClaimOwner: "worker" },
      { publishClaimExpiresAt: new Date() }, { publishNextAttemptAt: new Date() },
    ]) expect(canCorrectDraftPerspective({ ...post, ...change })).toBe(false);
  });

  it("fingerprints content, images, dates, account and status changes", () => {
    const fingerprint = draftPerspectiveFingerprint(post);
    for (const change of [
      { content: "changed" }, { editedContent: "manual edit" }, { status: "approved" },
      { overrideImageUrl: "/another.png" }, { scheduledDate: new Date("2026-12-05") },
      { socialAccountId: "another-account" },
    ]) expect(draftPerspectiveFingerprint({ ...post, ...change })).not.toBe(fingerprint);
  });

  it("ignores object key order in JSONB snapshots", () => {
    expect(draftPerspectiveFingerprint({ ...post, repurposeMeta: { a: 1, b: 2 } } as any))
      .toBe(draftPerspectiveFingerprint({ ...post, repurposeMeta: { b: 2, a: 1 } } as any));
  });

  const payload = (): PerspectivePreview => ({
    postId: post.id, tenantDomain: "company.test", marketId: "market", userId: "operator",
    fingerprint: draftPerspectiveFingerprint(post), perspective: "first_person_company",
    after: "Join us on Dec 9 at 11 AM.", model: "test-model", expiresAt: Date.now() + 60_000,
  });
  it("round-trips signed previews", () => {
    const preview = payload();
    expect(verifyPerspectivePreview(signPerspectivePreview(preview))).toEqual(preview);
  });
  it("rejects tampered, malformed and expired previews", () => {
    const token = signPerspectivePreview(payload());
    const [body, sig] = token.split(".");
    const changed = JSON.parse(Buffer.from(body, "base64url").toString());
    changed.after = "An unauthorized rewrite";
    const forged = `${Buffer.from(JSON.stringify(changed)).toString("base64url")}.${sig}`;
    for (const invalid of [forged, "", "not.a.token", null, `${token}.extra`, "a".repeat(100_001)]) {
      expect(verifyPerspectivePreview(invalid)).toBeNull();
    }
    expect(verifyPerspectivePreview(signPerspectivePreview({ ...payload(), expiresAt: Date.now() - 1 }))).toBeNull();
  });
  it("fails explicitly if signing is not configured", () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => signPerspectivePreview(payload())).toThrow("No drafts were changed");
  });

  const before = "I'll discuss AI on Dec 9 at 11 AM. Join https://event.test/register #TribalNet";
  it("allows re-voicing without changing factual tokens", () => {
    expect(() => assertPerspectiveCopyPreserved(before,
      "Join the AI discussion on Dec 9 at 11 AM. Register https://event.test/register #TribalNet")).not.toThrow();
  });
  it.each([
    "Join the AI discussion on Dec 2 at 11 AM. Register https://event.test/register #TribalNet",
    "Join the AI discussion on Dec 9 at 11 AM. Register https://other.test/register #TribalNet",
    "Join the AI discussion on Dec 9 at 11 AM. Register https://event.test/register #Different",
    "Join the AI discussion on Dec 9 at 11 AM. Register https://event.test/register",
    "",
    "Invented narration ".repeat(100),
  ])("rejects changed facts or unusable corrections", (after) => {
    expect(() => assertPerspectiveCopyPreserved(before, after)).toThrow();
  });
});
