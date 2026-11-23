import { and, eq, inArray, isNull } from "drizzle-orm";
import { generatedPosts, marketingLinks } from "@shared/schema";
import { db } from "../db";

export const POST_DELETE_PUBLISH_CONFLICT =
  "This post cannot be deleted while publishing is in progress or a previous publish result is unconfirmed. Wait for publishing to finish; if the claim has expired, check the social platform and resolve the publish result first.";

/**
 * Unlike unused-batch cleanup, intentional single-post cancellation allows
 * scheduled posts. Never release even an expired claim here: its provider call
 * may still complete. PostgreSQL rechecks this predicate after concurrent writes.
 */
export async function deleteSocialPost(
  tenantDomain: string,
  postId: string,
  options: { campaignId?: string; archiveWrappedLinks?: boolean } = {},
): Promise<"deleted" | "not_found" | "publishing"> {
  const scope = and(
    eq(generatedPosts.id, postId),
    eq(generatedPosts.tenantDomain, tenantDomain),
    options.campaignId === undefined ? undefined : eq(generatedPosts.campaignId, options.campaignId),
  );

  return db.transaction(async (tx) => {
    const [post] = await tx.delete(generatedPosts).where(and(
      scope,
      isNull(generatedPosts.publishClaimToken),
      isNull(generatedPosts.publishClaimOwner),
      isNull(generatedPosts.publishClaimExpiresAt),
    )).returning({
      id: generatedPosts.id,
      campaignId: generatedPosts.campaignId,
      content: generatedPosts.content,
    });

    if (!post) {
      const [existing] = await tx.select({ id: generatedPosts.id }).from(generatedPosts).where(scope);
      return existing ? "publishing" : "not_found";
    }

    // Do not archive live tracking links when deletion loses a race to publish.
    // Keep link archival and deletion in one transaction so either both commit
    // or neither does.
    if (options.archiveWrappedLinks && post.campaignId && post.content) {
      const slugs = [...post.content.matchAll(/\/r\/([a-z0-9]+)/gi)].map(m => m[1]);
      if (slugs.length > 0) {
        await tx.update(marketingLinks).set({ status: "archived", updatedAt: new Date() }).where(and(
          eq(marketingLinks.tenantDomain, tenantDomain),
          eq(marketingLinks.campaignId, post.campaignId),
          eq(marketingLinks.source, "post-wrap"),
          inArray(marketingLinks.slug, slugs),
        ));
      }
    }
    return "deleted";
  });
}
