import { and, eq, inArray, isNull } from "drizzle-orm";
import { generatedPosts } from "@shared/schema";
import { UNUSED_POST_STATUSES } from "@shared/unused-social-posts";

/** Rechecked atomically by DELETE, so a concurrent schedule/claim protects the post. */
export function unusedSocialPostsWhere(tenantDomain: string, campaignId: string, ids: string[]) {
  return and(
    eq(generatedPosts.tenantDomain, tenantDomain),
    eq(generatedPosts.campaignId, campaignId),
    inArray(generatedPosts.id, ids),
    inArray(generatedPosts.status, [...UNUSED_POST_STATUSES]),
    isNull(generatedPosts.scheduledDate),
    isNull(generatedPosts.publishedAt),
    isNull(generatedPosts.publishedUrl),
    isNull(generatedPosts.publishClaimToken),
    isNull(generatedPosts.publishClaimOwner),
    isNull(generatedPosts.publishClaimExpiresAt),
    isNull(generatedPosts.publishNextAttemptAt),
    isNull(generatedPosts.publishError),
    eq(generatedPosts.publishAttemptCount, 0),
  );
}
