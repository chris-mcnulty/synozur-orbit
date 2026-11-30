import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { writingPerspectiveSchema, type WritingPerspective } from "@shared/writing-perspective";
import type { GeneratedPost } from "@shared/schema";

export function canCorrectDraftPerspective(post: GeneratedPost): boolean {
  return post.status === "draft" && !post.publishedAt && !post.publishedUrl
    && !post.publishClaimToken && !post.publishClaimOwner && !post.publishClaimExpiresAt
    && !post.publishAttemptCount && !post.publishNextAttemptAt;
}

function canonical(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, val]) => `${JSON.stringify(key)}:${canonical(val)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function draftPerspectiveFingerprint(post: GeneratedPost): string {
  return createHash("sha256").update(canonical(post)).digest("hex");
}

export interface PerspectivePreview {
  postId: string;
  tenantDomain: string;
  marketId: string | null;
  userId: string;
  fingerprint: string;
  perspective: WritingPerspective;
  after: string;
  model: string;
  expiresAt: number;
}

function signingKey(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("Preview signing is unavailable. No drafts were changed.");
  return secret;
}

export function signPerspectivePreview(preview: PerspectivePreview): string {
  const body = Buffer.from(JSON.stringify(preview)).toString("base64url");
  return `${body}.${createHmac("sha256", signingKey()).update(`post-perspective:v1:${body}`).digest("base64url")}`;
}

export function verifyPerspectivePreview(token: unknown, now = Date.now()): PerspectivePreview | null {
  if (typeof token !== "string" || token.length > 100_000) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  try {
    const expected = createHmac("sha256", signingKey()).update(`post-perspective:v1:${body}`).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const preview = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!preview || typeof preview.postId !== "string" || typeof preview.tenantDomain !== "string"
      || !(preview.marketId === null || typeof preview.marketId === "string")
      || typeof preview.userId !== "string" || typeof preview.fingerprint !== "string"
      || !writingPerspectiveSchema.safeParse(preview.perspective).success
      || typeof preview.after !== "string" || !preview.after.trim() || preview.after.length > 30_000
      || typeof preview.model !== "string" || !Number.isFinite(preview.expiresAt) || preview.expiresAt <= now) return null;
    return preview;
  } catch {
    return null;
  }
}

/** Re-voicing cannot change the factual tokens or destinations in the saved copy. */
export function assertPerspectiveCopyPreserved(before: string, after: string): void {
  if (!after.trim() || after.length > Math.max(before.length * 1.5, before.length + 120)) {
    throw new Error("The correction changed too much text. This draft was not changed; retry its preview.");
  }
  const tokens = (text: string, re: RegExp) => JSON.stringify([...(text.match(re) ?? [])].sort());
  for (const re of [/https?:\/\/[^\s<>"']+/g, /#[\p{L}\p{N}_]+/gu, /\b\d+(?:[.,:/-]\d+)*%?\b/g]) {
    if (tokens(before, re) !== tokens(after, re)) {
      throw new Error("The correction changed a link, hashtag or number. This draft was not changed; retry its preview.");
    }
  }
}
