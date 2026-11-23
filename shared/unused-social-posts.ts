/** Only never-attempted, undated leftovers qualify for permanent cleanup. */
export const UNUSED_POST_STATUSES = ["draft", "approved", "rejected", "archived"] as const;

export interface CleanupPost {
  status: string;
  scheduledDate?: unknown;
  publishedAt?: unknown;
  publishedUrl?: unknown;
  publishClaimToken?: unknown;
  publishClaimOwner?: unknown;
  publishClaimExpiresAt?: unknown;
  publishAttemptCount?: number | null;
  publishNextAttemptAt?: unknown;
  publishError?: unknown;
}

export function isUnusedSocialPost(post: CleanupPost): boolean {
  return (UNUSED_POST_STATUSES as readonly string[]).includes(post.status)
    && !post.scheduledDate && !post.publishedAt && !post.publishedUrl
    && !post.publishClaimToken && !post.publishClaimOwner && !post.publishClaimExpiresAt
    && !post.publishNextAttemptAt && !post.publishError
    && (post.publishAttemptCount ?? 0) === 0;
}
