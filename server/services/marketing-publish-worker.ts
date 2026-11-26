/**
 * Marketing publish worker — Task #97
 *
 * Polls the database for `generated_posts` rows that:
 *   - status = 'approved'
 *   - scheduled_date <= now() AND >= 7 days ago (stale-backlog guard)
 *   - publish_next_attempt_at IS NULL OR <= now() (for retries)
 *   - belong to a campaign × social_account where auto_publish = true
 *   - the campaign is still `active` (completed/archived/deleted campaigns excluded)
 *   - the social account is connected (has encrypted_access_token)
 *
 * For each row, dispatches to the appropriate SocialPublisher and persists
 * the outcome (status: published | publish_failed) plus a row in
 * `social_publish_attempts` for the audit trail. Transient failures are
 * re-queued with exponential backoff up to MAX_ATTEMPTS; permanent failures
 * (token expired, missing author, platform unsupported) skip retries.
 *
 * The worker is invoked from `scheduled-jobs.ts` on a short interval. Each
 * tick processes a small batch with a per-tenant rate cap to prevent
 * runaway publishing.
 */

import { db } from "../db";
import { resolveSocialPostImages, withPublishImage } from "./social-post-images";
import { eq, and, lte, gte, isNotNull, or, isNull, sql, ne, inArray } from "drizzle-orm";
import { randomUUID } from "crypto";
import {
  generatedPosts,
  socialAccounts,
  campaignSocialAccounts,
  campaigns,
  socialPublishAttempts,
  marketingAuditLog,
  type GeneratedPost,
  type SocialAccount,
} from "@shared/schema";
import { getPublisher, type PublishResult } from "./social-publishers";
import { encryptSecret } from "../utils/encryption";
import { checkFeatureAccessAsync } from "./plan-policy";
import { tenants } from "@shared/schema";
import {
  CampaignAccountLinkError,
  ensureCampaignSocialAccountLink,
} from "./campaign-social-account-link";

// LinkedIn and other platforms enforce daily caps and flag rapid-fire posting
// as spam. Keep per-tick batch small and space posts out within each tick so
// the pattern looks human-paced. At 3 posts per tick every 2 min = 90/hour
// max, well under LinkedIn's ~150 posts/day limit and not triggering burst
// spam detection.
const MAX_POSTS_PER_TICK = 3;
const DELAY_BETWEEN_POSTS_MS = 12_000; // 12 seconds between posts within a tick
const MAX_PER_TENANT_PER_DAY = Number(process.env.MARKETING_DAILY_PUBLISH_CAP || 25);
const MAX_ATTEMPTS = 5;
export const PUBLISH_CLAIM_TTL_MS = 15 * 60_000;
export const PUBLISH_CLAIM_BUSY_MESSAGE =
  "This post is already being published by another request. Wait for it to finish before trying again.";
export const PUBLISH_CLAIM_EXPIRED_MESSAGE =
  "A previous publish request expired before Orbit could confirm the result. Check the social platform before retrying this post.";

// Exponential backoff in minutes for retries (1-indexed by attempt count).
const RETRY_BACKOFF_MINUTES = [5, 15, 60, 240, 1440];

// Permanent error codes — no point retrying these on the same record.
const PERMANENT_ERROR_CODES = new Set([
  "platform_unsupported",
  "not_connected",
  "missing_author",
  "token_decrypt_failed",
  "token_expired",
  // Refresh token rejected by the platform — no point retrying with the same
  // invalid token. The account must be reconnected before future attempts.
  "token_refresh_failed",
  // Bluesky: createSession rejected the stored app password (invalid or revoked).
  // Retrying with the same credentials will always fail — reconnect required.
  "session_failed",
  // X returned a provider-level authorization/configuration rejection. Retrying
  // the same grant cannot work; the app permission must be fixed and regranted.
  "write_permission_missing",
  // LinkedIn rejected an actual organization post for the selected page. This
  // is authoritative; unlike an ACL listing mismatch, retrying cannot help.
  "page_admin_access_lost",
]);

const NON_CONSUMING_ERROR_CODES = new Set([
  "write_permission_missing",
  "page_admin_access_lost",
]);

// Image-related error codes (Task #777). Confirmed-permanent image errors
// (missing from own storage, auth-gated path) are non-retryable — the image
// must be replaced. Transient image errors keep retrying but on a faster
// early backoff so a healthy image publishes within minutes, not hours.
// image_required: the platform (Instagram) mandates an image and the post has
// none — retrying can never succeed until the user sets one.
const PERMANENT_IMAGE_ERROR_CODES = new Set(["image_not_found", "image_forbidden", "image_required"]);
const TRANSIENT_IMAGE_ERROR_CODES = new Set(["image_fetch_failed", "image_upload_failed"]);
const IMAGE_ERROR_CODES = new Set([...PERMANENT_IMAGE_ERROR_CODES, ...TRANSIENT_IMAGE_ERROR_CODES]);

// Faster early backoff for transient image errors (minutes).
const IMAGE_RETRY_BACKOFF_MINUTES = [2, 5, 15, 60, 240];

/** Error codes that indicate the stored credentials are no longer valid. */
const AUTH_ERROR_CODES = new Set([
  "not_connected",
  "token_decrypt_failed",
  "token_expired",
  "token_refresh_failed",
  // Bluesky: createSession rejected the stored app password (invalid or revoked).
  "session_failed",
  "write_permission_missing",
  "page_admin_access_lost",
]);

export function nextPublishFailureAttemptCount(
  previousAttempts: number,
  errorCode: string | null | undefined,
): number {
  return errorCode && NON_CONSUMING_ERROR_CODES.has(errorCode)
    ? previousAttempts
    : previousAttempts + 1;
}

export function canPublishFromAccountStatus(status: string): boolean {
  return status === "active";
}

const dailyCounters = new Map<string, { day: string; count: number }>();

function bumpAndCheckDailyCap(tenantDomain: string): boolean {
  const today = new Date().toISOString().slice(0, 10);
  const cur = dailyCounters.get(tenantDomain);
  if (!cur || cur.day !== today) {
    dailyCounters.set(tenantDomain, { day: today, count: 1 });
    return true;
  }
  if (cur.count >= MAX_PER_TENANT_PER_DAY) return false;
  cur.count += 1;
  return true;
}

type PublishClaim = {
  token: string;
  owner: string;
  expiresAt: Date;
};

type PublishClaimResult =
  | { status: "acquired"; claim: PublishClaim }
  | { status: "busy" }
  | { status: "expired_recovered" };

function publishClaimOwnershipWhere(postId: string, claim: PublishClaim) {
  return and(
    eq(generatedPosts.id, postId),
    eq(generatedPosts.publishClaimToken, claim.token),
    eq(generatedPosts.publishClaimOwner, claim.owner),
  );
}

/**
 * Atomically claim a post before any provider call begins.
 *
 * Expired claims are deliberately recovered to publish_failed instead of
 * being acquired by this request. A provider request may still be running
 * after its lease expires, so immediately stealing the claim would turn a
 * slow response into an automatic duplicate post. Recovery leaves the post
 * available to the existing explicit/manual retry flow.
 */
async function acquirePublishClaim(
  postId: string,
  owner: string,
  allowedStatuses: string[],
  automatic = false,
): Promise<PublishClaimResult> {
  const now = new Date();
  const claim: PublishClaim = {
    token: randomUUID(),
    owner,
    expiresAt: new Date(now.getTime() + PUBLISH_CLAIM_TTL_MS),
  };

  const claimed = await db
    .update(generatedPosts)
    .set({
      publishClaimToken: claim.token,
      publishClaimOwner: claim.owner,
      publishClaimExpiresAt: claim.expiresAt,
      updatedAt: now,
    })
    .where(
      and(
        eq(generatedPosts.id, postId),
        inArray(generatedPosts.status, allowedStatuses),
        isNull(generatedPosts.publishClaimToken),
        // Recheck at claim time: the export flow may have reserved CSV ownership
        // after this worker loaded its candidate snapshot.
        ...(automatic ? [or(isNull(generatedPosts.deliveryMode), ne(generatedPosts.deliveryMode, "csv"))] : []),
      ),
    )
    .returning({ id: generatedPosts.id });

  if (claimed.length > 0) {
    return { status: "acquired", claim };
  }

  const recovered = await db
    .update(generatedPosts)
    .set({
      status: "publish_failed",
      publishError: PUBLISH_CLAIM_EXPIRED_MESSAGE,
      publishNextAttemptAt: null,
      publishClaimToken: null,
      publishClaimOwner: null,
      publishClaimExpiresAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(generatedPosts.id, postId),
        inArray(generatedPosts.status, allowedStatuses),
        isNotNull(generatedPosts.publishClaimToken),
        isNotNull(generatedPosts.publishClaimExpiresAt),
        lte(generatedPosts.publishClaimExpiresAt, now),
      ),
    )
    .returning({ id: generatedPosts.id });

  return recovered.length > 0
    ? { status: "expired_recovered" }
    : { status: "busy" };
}

async function releasePublishClaim(postId: string, claim: PublishClaim): Promise<boolean> {
  const released = await db
    .update(generatedPosts)
    .set({
      publishClaimToken: null,
      publishClaimOwner: null,
      publishClaimExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(publishClaimOwnershipWhere(postId, claim))
    .returning({ id: generatedPosts.id });
  return released.length > 0;
}

export async function recoverExpiredPublishClaims(): Promise<number> {
  const now = new Date();
  const recovered = await db
    .update(generatedPosts)
    .set({
      status: "publish_failed",
      publishError: PUBLISH_CLAIM_EXPIRED_MESSAGE,
      publishNextAttemptAt: null,
      publishClaimToken: null,
      publishClaimOwner: null,
      publishClaimExpiresAt: null,
      updatedAt: now,
    })
    .where(
      and(
        inArray(generatedPosts.status, ["approved", "publish_failed"]),
        isNotNull(generatedPosts.publishClaimToken),
        isNotNull(generatedPosts.publishClaimExpiresAt),
        lte(generatedPosts.publishClaimExpiresAt, now),
      ),
    )
    .returning({ id: generatedPosts.id });

  if (recovered.length > 0) {
    console.warn(
      `[Marketing Publish Worker] Recovered ${recovered.length} expired publish claim(s); manual review required before retry.`,
    );
  }
  return recovered.length;
}

async function markPublished(
  post: GeneratedPost,
  account: SocialAccount,
  claim: PublishClaim,
  result: PublishResult,
  attemptedBy: string | null,
): Promise<boolean> {
  const updated = await db
    .update(generatedPosts)
    .set({
      status: "published",
      publishedAt: new Date(),
      publishedUrl: result.publishedUrl ?? null,
      publishError: null,
      publishNextAttemptAt: null,
      imageIssue: null,
      // Asset-level image replacement can occur while this provider call is
      // in flight. Preserve the exact override that this successful attempt
      // actually used; a failed attempt leaves the replacement ready for retry.
      overrideImageUrl: post.overrideImageUrl ?? null,
      publishAttemptCount: (post.publishAttemptCount ?? 0) + 1,
      publishClaimToken: null,
      publishClaimOwner: null,
      publishClaimExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(publishClaimOwnershipWhere(post.id, claim))
    .returning({ id: generatedPosts.id });

  if (updated.length === 0) return false;

  await db.insert(socialPublishAttempts).values({
    postId: post.id,
    socialAccountId: account.id,
    tenantDomain: post.tenantDomain,
    platform: post.platform,
    status: "success",
    publishedUrl: result.publishedUrl ?? null,
    errorCode: null,
    errorMessage: null,
    responsePayload: toJsonPayload(result.responsePayload),
    attemptedBy,
  });
  await db.insert(marketingAuditLog).values({
    tenantDomain: post.tenantDomain,
    marketId: account.marketId ?? null,
    userId: attemptedBy,
    action: "social_publish",
    entityType: "generated_post",
    entityId: post.id,
    status: "ok",
    message: attemptedBy
      ? `Manually published to ${post.platform}`
      : `Published to ${post.platform}`,
    details: { url: result.publishedUrl, accountId: account.id },
  });
  return true;
}

let inFlight = false;

export async function tickMarketingPublishWorker(): Promise<{ processed: number; published: number; failed: number }> {
  // Recovery is global and independent of current publish eligibility. A post
  // may have become stale, paused, disconnected, campaign-closed, or CSV-only
  // while its former owner was crashed/hung; none of those changes may leave
  // an expired database claim stranded forever.
  try {
    await recoverExpiredPublishClaims();
  } catch (recoveryErr) {
    console.error("[Marketing Publish Worker] Expired-claim recovery failed:", recoveryErr);
  }

  if (inFlight) {
    // Recovery above still runs while the prior provider request is in flight.
    return { processed: 0, published: 0, failed: 0 };
  }
  inFlight = true;
  let published = 0;
  let failed = 0;
  let processed = 0;
  try {
    const now = new Date();
    // Posts scheduled more than 7 days ago are treated as stale — they were
    // likely already exported to CSV, manually posted, or represent a backlog
    // from before auto-publish was active. Skipping them prevents surprise
    // bulk-posting of old content.
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    // Two paths: campaign-linked posts must be on a campaign-social-account
    // link with autoPublish=true; standalone posts (campaignId IS NULL) are
    // self-authorizing — being approved + scheduled is enough.
    console.log(`[Marketing Publish Worker] Tick started — checking for posts due by ${now.toISOString()}`);

    const candidates = await db
      .select({
        post: generatedPosts,
        account: socialAccounts,
      })
      .from(generatedPosts)
      .innerJoin(socialAccounts, eq(socialAccounts.id, generatedPosts.socialAccountId))
      .leftJoin(
        campaignSocialAccounts,
        and(
          eq(campaignSocialAccounts.campaignId, generatedPosts.campaignId),
          eq(campaignSocialAccounts.socialAccountId, generatedPosts.socialAccountId),
        ),
      )
      .leftJoin(campaigns, eq(campaigns.id, generatedPosts.campaignId))
      .where(
        and(
          eq(generatedPosts.status, "approved"),
          isNotNull(generatedPosts.scheduledDate),
          lte(generatedPosts.scheduledDate, now),
          // Skip posts older than 7 days — stale backlog, likely already handled.
          gte(generatedPosts.scheduledDate, sevenDaysAgo),
          or(
            isNull(generatedPosts.publishNextAttemptAt),
            lte(generatedPosts.publishNextAttemptAt, now),
          ),
          // Active claims are owned by another request. Expired claims remain
          // visible so this tick can recover them to publish_failed without
          // making another provider call.
          or(
            isNull(generatedPosts.publishClaimToken),
            lte(generatedPosts.publishClaimExpiresAt, now),
          ),
          // Naturalistic delay gate: skip posts that haven't reached their
          // jitter-deferred time yet. publishNotBefore IS NULL means the worker
          // hasn't applied jitter yet (handled below on first pick-up).
          or(
            isNull(generatedPosts.publishNotBefore),
            lte(generatedPosts.publishNotBefore, now),
          ),
          isNotNull(socialAccounts.encryptedAccessToken),
          eq(socialAccounts.status, "active"),
          // Skip accounts where the user has manually paused auto-publishing.
          eq(socialAccounts.publishingPaused, false),
          // Standalone (no campaign) OR a campaign link with autoPublish=true.
          or(
            isNull(generatedPosts.campaignId),
            eq(campaignSocialAccounts.autoPublish, true),
          ),
          // Skip posts explicitly reserved for CSV export only.
          or(
            isNull(generatedPosts.deliveryMode),
            ne(generatedPosts.deliveryMode, "csv"),
          ),
          // Only auto-publish posts from active campaigns. Posts tied to
          // completed, archived, or deleted campaigns are considered "closed"
          // and must not be published automatically — they may have already
          // been exported to CSV or manually posted. Standalone posts
          // (campaignId IS NULL) are always eligible.
          or(
            isNull(generatedPosts.campaignId),
            eq(campaigns.status, "active"),
          ),
        ),
      )
      .limit(MAX_POSTS_PER_TICK);

    console.log(`[Marketing Publish Worker] Found ${candidates.length} eligible candidate(s)`, candidates.map(c => ({
      id: c.post.id,
      platform: c.post.platform,
      scheduledDate: c.post.scheduledDate,
      socialAccountId: c.post.socialAccountId,
      campaignId: c.post.campaignId,
      deliveryMode: c.post.deliveryMode,
    })));

    // ── Same-minute stagger ─────────────────────────────────────────────────
    // If two or more posts share the same scheduled minute, spread the 2nd,
    // 3rd, etc. out by a random 2–6 minutes each (chained, so they never
    // land on the same minute as each other either). The updated rows are
    // written back to the DB and skipped this tick — they'll be picked up in
    // a later tick once their new scheduledDate arrives.
    {
      const minuteKey = (d: Date) => Math.floor(d.getTime() / 60_000);
      // Group by minute bucket
      const groups = new Map<number, Array<{ postId: string; baseTime: Date }>>();
      for (const { post } of candidates) {
        if (!post.scheduledDate || post.exactSchedule) continue;
        const t = new Date(post.scheduledDate);
        const key = minuteKey(t);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push({ postId: post.id, baseTime: t });
      }
      const staggeredIds = new Set<string>();
      for (const group of groups.values()) {
        if (group.length <= 1) continue;
        let prevTime = group[0].baseTime;
        for (let i = 1; i < group.length; i++) {
          const jitterMin = 2 + Math.floor(Math.random() * 5); // 2–6 minutes
          const newTime = new Date(prevTime.getTime() + jitterMin * 60_000);
          await db
            .update(generatedPosts)
            .set({ scheduledDate: newTime, updatedAt: new Date() })
            .where(eq(generatedPosts.id, group[i].postId));
          console.log(
            `[PublishWorker] Staggered post ${group[i].postId} by +${jitterMin}min → ${newTime.toISOString()}`,
          );
          staggeredIds.add(group[i].postId);
          prevTime = newTime;
        }
      }
      // Remove staggered posts from this tick's work list
      candidates.splice(
        0,
        candidates.length,
        ...candidates.filter(({ post }) => !staggeredIds.has(post.id)),
      );
    }

    // ── Naturalistic posting delay (jitter) ────────────────────────────────
    // For posts where publishNotBefore is still null (first pick-up) and the
    // tenant has jitter enabled and the post doesn't request an exact schedule,
    // assign a random 0–600 s delay and skip this tick. The post re-enters the
    // queue once publishNotBefore has passed.
    const MAX_JITTER_SECONDS = 600;
    const jitterEnabledCache = new Map<string, boolean>();
    const isJitterEnabled = async (tenantDomain: string): Promise<boolean> => {
      const cached = jitterEnabledCache.get(tenantDomain);
      if (cached !== undefined) return cached;
      try {
        const [t] = await db
          .select({ socialPostingJitterEnabled: tenants.socialPostingJitterEnabled })
          .from(tenants)
          .where(eq(tenants.domain, tenantDomain));
        const enabled = t?.socialPostingJitterEnabled ?? true;
        jitterEnabledCache.set(tenantDomain, enabled);
        return enabled;
      } catch {
        jitterEnabledCache.set(tenantDomain, true);
        return true;
      }
    };

    const jitteredIds = new Set<string>();
    for (const { post } of candidates) {
      if (post.publishNotBefore !== null) continue; // already assigned a slot
      if ((post as any).exactSchedule) continue;     // user wants exact time
      if (!await isJitterEnabled(post.tenantDomain)) continue;

      const delaySec = Math.floor(Math.random() * (MAX_JITTER_SECONDS + 1));
      const publishNotBefore = new Date(now.getTime() + delaySec * 1000);
      await db
        .update(generatedPosts)
        .set({ publishNotBefore, updatedAt: new Date() } as any)
        .where(eq(generatedPosts.id, post.id));
      console.log(
        `[PublishWorker] Jitter: post ${post.id} deferred by +${delaySec}s → publishes at ${publishNotBefore.toISOString()}`,
      );
      jitteredIds.add(post.id);
    }
    // Remove jittered posts from this tick's work list (they'll be picked up later).
    candidates.splice(
      0,
      candidates.length,
      ...candidates.filter(({ post }) => !jitteredIds.has(post.id)),
    );

    // Cache plan-gate decisions per tenant for the duration of this tick so
    // we don't re-query for every candidate row. Worker re-checks ensure a
    // tenant downgrade after a post is scheduled is honored before publish.
    const planGateCache = new Map<string, boolean>();
    const isAllowed = async (tenantDomain: string): Promise<boolean> => {
      const cached = planGateCache.get(tenantDomain);
      if (cached !== undefined) return cached;
      let plan = "free";
      try {
        const [t] = await db.select({ plan: tenants.plan }).from(tenants)
          .where(eq(tenants.domain, tenantDomain));
        plan = t?.plan || "free";
      } catch {}
      const gate = await checkFeatureAccessAsync(plan, "directPublishing");
      planGateCache.set(tenantDomain, gate.allowed);
      return gate.allowed;
    };

    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    for (const row of candidates) {
      // Pace posts: wait before each post (except the first) so they go out
      // 12 seconds apart — looks human, avoids LinkedIn burst-spam detection.
      if (processed > 0) await sleep(DELAY_BETWEEN_POSTS_MS);
      const { post, account } = row;

      const claimResult = await acquirePublishClaim(
        post.id,
        `worker:${process.pid}:${randomUUID()}`,
        ["approved"],
        true,
      );
      if (claimResult.status === "busy") {
        console.log(`[Marketing Publish Worker] Post ${post.id} is already claimed; skipping.`);
        continue;
      }
      if (claimResult.status === "expired_recovered") {
        console.warn(
          `[Marketing Publish Worker] Recovered expired claim for post ${post.id}; manual review required before retry.`,
        );
        continue;
      }
      const { claim } = claimResult;
      processed += 1;

      if (!await isAllowed(post.tenantDomain)) {
        const updated = await db
          .update(generatedPosts)
          .set({
            status: "publish_failed",
            publishError: "Direct publishing is not enabled on this tenant's plan.",
            publishNextAttemptAt: null,
            publishClaimToken: null,
            publishClaimOwner: null,
            publishClaimExpiresAt: null,
            updatedAt: new Date(),
          })
          .where(publishClaimOwnershipWhere(post.id, claim))
          .returning({ id: generatedPosts.id });
        if (updated.length > 0) {
          await db.insert(marketingAuditLog).values({
            tenantDomain: post.tenantDomain,
            marketId: account.marketId ?? null,
            userId: null,
            action: "social_publish",
            entityType: "generated_post",
            entityId: post.id,
            status: "error",
            message: "Plan does not include direct publishing",
            details: { platform: post.platform },
          });
        }
        failed += 1;
        continue;
      }
      if (!bumpAndCheckDailyCap(post.tenantDomain)) {
        await releasePublishClaim(post.id, claim);
        await db.insert(marketingAuditLog).values({
          tenantDomain: post.tenantDomain,
          marketId: account.marketId ?? null,
          userId: null,
          action: "rate_limited",
          entityType: "generated_post",
          entityId: post.id,
          status: "warning",
          message: `Daily publish cap of ${MAX_PER_TENANT_PER_DAY} reached`,
          details: { platform: post.platform },
        });
        continue;
      }

      const publisher = getPublisher(post.platform);
      if (!publisher || !publisher.supported) {
        await markFailed(post.id, account.id, post.platform, post.tenantDomain, {
          success: false,
          errorCode: "platform_unsupported",
          errorMessage: `Direct publishing is not implemented for ${post.platform}.`,
        }, post.publishAttemptCount ?? 0, claim);
        failed += 1;
        continue;
      }

      let liveAccount = account;
      let result: PublishResult;
      try {
        // Re-fetch the account row immediately before publishing. The
        // candidates list was loaded at tick start; if an earlier post in
        // this tick refreshed this account's token, X has already rotated
        // the refresh token (single-use). Publishing with the stale
        // in-memory copy triggers refresh-token reuse, which makes X revoke
        // the whole grant — the account then fails with "token was invalid"
        // until the user reconnects, only to be burned again next tick.
        const [freshAccount] = await db.select().from(socialAccounts)
          .where(eq(socialAccounts.id, account.id));
        liveAccount = freshAccount ?? account;
        Object.assign(post, await withPublishImage(post));
        result = await publisher.publish({ account: liveAccount, post });
      } catch (err: any) {
        try {
          await markFailed(post.id, account.id, post.platform, post.tenantDomain, {
            success: false,
            errorCode: "exception",
            errorMessage: err?.message || String(err),
          }, post.publishAttemptCount ?? 0, claim);
        } catch (recordErr) {
          console.error(
            `[Marketing Publish Worker] Failed to record provider exception for post ${post.id}:`,
            recordErr,
          );
        }
        failed += 1;
        continue;
      }

      // Persistence after a provider response is intentionally outside the
      // provider try/catch. A confirmed provider success must never be turned
      // into a retry merely because a later database write failed.
      if (result.refreshedAccessToken) {
        try {
          await db.update(socialAccounts).set({
            encryptedAccessToken: encryptSecret(result.refreshedAccessToken),
            encryptedRefreshToken: result.refreshedRefreshToken
              ? encryptSecret(result.refreshedRefreshToken)
              : liveAccount.encryptedRefreshToken,
            tokenExpiresAt: result.refreshedTokenExpiresAt ?? liveAccount.tokenExpiresAt,
            updatedAt: new Date(),
          }).where(eq(socialAccounts.id, account.id));
        } catch (tokenPersistErr) {
          console.error(
            `[Marketing Publish Worker] Provider responded for post ${post.id}, but refreshed tokens could not be persisted:`,
            tokenPersistErr,
          );
        }
      }

      if (result.success) {
        try {
          const recorded = await markPublished(post, account, claim, result, null);
          if (recorded) {
            published += 1;
          } else {
            console.error(
              `[Marketing Publish Worker] Provider accepted post ${post.id}, but claim ownership was lost before completion.`,
            );
            failed += 1;
          }
        } catch (completionErr) {
          // Leave the claim intact. A later tick will recover it to an
          // unconfirmed failure for manual review, never an automatic repost.
          console.error(
            `[Marketing Publish Worker] Provider accepted post ${post.id}, but completion could not be recorded:`,
            completionErr,
          );
          failed += 1;
        }
      } else {
        try {
          await markFailed(
            post.id,
            account.id,
            post.platform,
            post.tenantDomain,
            result,
            post.publishAttemptCount ?? 0,
            claim,
          );
        } catch (failurePersistErr) {
          console.error(
            `[Marketing Publish Worker] Provider failure for post ${post.id} could not be recorded:`,
            failurePersistErr,
          );
        }
        failed += 1;
      }
    }
  } finally {
    inFlight = false;
  }
  return { processed, published, failed };
}

function toJsonPayload(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value) || typeof value === "object") return value as Record<string, unknown> | unknown[];
  return null;
}

export function getPublishFailureDisposition(errorCode: string | null, prevAttempts: number) {
  const requiresRemediation = Boolean(
    errorCode && NON_CONSUMING_ERROR_CODES.has(errorCode),
  );
  const attemptCount = nextPublishFailureAttemptCount(prevAttempts, errorCode);
  const isPermanentImageError = errorCode ? PERMANENT_IMAGE_ERROR_CODES.has(errorCode) : false;
  const isPermanent =
    (errorCode ? PERMANENT_ERROR_CODES.has(errorCode) : false) ||
    isPermanentImageError;
  return {
    requiresRemediation,
    attemptCount,
    isPermanentImageError,
    shouldRetry: !isPermanent && attemptCount < MAX_ATTEMPTS,
  };
}

/**
 * Persist a failed publish attempt. Transient failures (network, 5xx,
 * unknown errorCode) re-queue the post with exponential backoff while
 * `attemptCount < MAX_ATTEMPTS`. Permanent failures or attempts exhausted
 * mark the post as `publish_failed` so the user must intervene.
 */
async function markFailed(
  postId: string,
  accountId: string,
  platform: string,
  tenantDomain: string,
  result: { success: boolean; errorCode?: string; errorMessage?: string; responsePayload?: unknown },
  prevAttempts = 0,
  claim: PublishClaim,
): Promise<boolean> {
  const errorCode = result.errorCode ?? null;
  const disposition = getPublishFailureDisposition(errorCode, prevAttempts);
  const newAttemptCount = disposition.attemptCount;
  const isPermanentImageError = disposition.isPermanentImageError;
  const isImageError = errorCode ? IMAGE_ERROR_CODES.has(errorCode) : false;
  const shouldRetry = disposition.shouldRetry;
  // Stamp the typed image code on the post so the UI can show a distinct
  // "Image problem" badge instead of a generic publish failure.
  const imageIssuePatch = isImageError ? { imageIssue: errorCode } : {};

  let updated: Array<{ id: string }>;
  if (shouldRetry) {
    // Transient image errors use a faster early backoff: a momentary storage
    // or network blip should never push a healthy image hours out.
    const schedule = isImageError ? IMAGE_RETRY_BACKOFF_MINUTES : RETRY_BACKOFF_MINUTES;
    const backoffMins = schedule[Math.min(newAttemptCount - 1, schedule.length - 1)];
    const nextAttemptAt = new Date(Date.now() + backoffMins * 60_000);
    updated = await db
      .update(generatedPosts)
      .set({
        // keep status as 'approved' so the worker re-picks it up after backoff
        status: "approved",
        publishError: result.errorMessage ?? "Publish failed",
        publishAttemptCount: newAttemptCount,
        publishNextAttemptAt: nextAttemptAt,
        publishClaimToken: null,
        publishClaimOwner: null,
        publishClaimExpiresAt: null,
        ...imageIssuePatch,
        updatedAt: new Date(),
      })
      .where(publishClaimOwnershipWhere(postId, claim))
      .returning({ id: generatedPosts.id });
  } else {
    updated = await db
      .update(generatedPosts)
      .set({
        status: "publish_failed",
        publishError: isPermanentImageError
          ? (result.errorMessage ?? "The post's image is broken — replace the image, then retry.")
          : (result.errorMessage ?? "Publish failed"),
        publishAttemptCount: newAttemptCount,
        publishNextAttemptAt: null,
        publishClaimToken: null,
        publishClaimOwner: null,
        publishClaimExpiresAt: null,
        ...imageIssuePatch,
        updatedAt: new Date(),
      })
      .where(publishClaimOwnershipWhere(postId, claim))
      .returning({ id: generatedPosts.id });
  }

  if (updated.length === 0) return false;

  const isAuthError = errorCode ? AUTH_ERROR_CODES.has(errorCode) : false;
  // Use the sentinel "needs_reauth" for auth errors so the Social Accounts UI
  // banner (data-testid banner-reauth-*) can trigger for any platform.
  // All other errors store the raw message so operators can see what went wrong.
  await db.update(socialAccounts).set({
    lastPublishError: isAuthError ? "needs_reauth" : (result.errorMessage ?? "Publish failed"),
    ...(isAuthError ? { status: "needs_reconnect" } : {}),
    updatedAt: new Date(),
  }).where(eq(socialAccounts.id, accountId));

  await db.insert(socialPublishAttempts).values({
    postId,
    socialAccountId: accountId,
    tenantDomain,
    platform,
    status: shouldRetry ? "retry_scheduled" : "error",
    errorCode,
    errorMessage: result.errorMessage ?? null,
    responsePayload: toJsonPayload(result.responsePayload),
  });

  await db.insert(marketingAuditLog).values({
    tenantDomain,
    marketId: null,
    userId: null,
    action: "social_publish",
    entityType: "generated_post",
    entityId: postId,
    status: shouldRetry ? "warning" : "error",
    message: result.errorMessage ?? "Publish failed",
    details: {
      platform,
      errorCode,
      attempt: newAttemptCount,
      maxAttempts: MAX_ATTEMPTS,
      retrying: shouldRetry,
      remediationRequired: disposition.requiresRemediation,
    },
  });
  return true;
}

/**
 * Manual one-shot publish — used by the "Publish now" UI button. Bypasses
 * the schedule check but still respects platform support, the daily cap,
 * and approval gating (only `approved` or `publish_failed` posts may be
 * published manually — never drafts or already-published posts).
 */
export async function publishPostNow(
  postId: string,
  attemptedBy: string,
): Promise<{
  success: boolean;
  publishedUrl?: string | null;
  errorMessage?: string;
  errorCode?: "publish_in_progress" | "publish_outcome_unknown";
}> {
  const [row] = await db
    .select({ post: generatedPosts, account: socialAccounts })
    .from(generatedPosts)
    .leftJoin(socialAccounts, eq(socialAccounts.id, generatedPosts.socialAccountId))
    .where(eq(generatedPosts.id, postId));
  if (!row) return { success: false, errorMessage: "Post not found" };
  const { post, account } = row;
  if (!account) {
    return { success: false, errorMessage: "No social account linked to this post. Open the post and assign an account before publishing." };
  }
  if (account.tenantDomain !== post.tenantDomain) {
    return { success: false, errorMessage: "The assigned social account is not available in this workspace." };
  }
  if (!canPublishFromAccountStatus(account.status)) {
    return {
      success: false,
      errorMessage: "Reconnect this social account before publishing. Deleted, replaced, or disconnected account records cannot be used.",
    };
  }
  if (post.status !== "approved" && post.status !== "publish_failed") {
    return {
      success: false,
      errorMessage: `Post must be approved before publishing (current status: ${post.status}).`,
    };
  }
  if (!account.encryptedAccessToken) {
    return { success: false, errorMessage: "Account is not connected" };
  }
  try {
    await ensureCampaignSocialAccountLink({
      campaignId: post.campaignId,
      socialAccountId: account.id,
      tenantDomain: post.tenantDomain,
    });
  } catch (err) {
    if (err instanceof CampaignAccountLinkError) {
      return { success: false, errorMessage: err.message };
    }
    throw err;
  }

  const claimResult = await acquirePublishClaim(
    post.id,
    `manual:${attemptedBy}:${randomUUID()}`,
    ["approved", "publish_failed"],
  );
  if (claimResult.status === "busy") {
    return {
      success: false,
      errorCode: "publish_in_progress",
      errorMessage: PUBLISH_CLAIM_BUSY_MESSAGE,
    };
  }
  if (claimResult.status === "expired_recovered") {
    return {
      success: false,
      errorCode: "publish_outcome_unknown",
      errorMessage: PUBLISH_CLAIM_EXPIRED_MESSAGE,
    };
  }
  const { claim } = claimResult;

  if (!bumpAndCheckDailyCap(post.tenantDomain)) {
    await releasePublishClaim(post.id, claim);
    return { success: false, errorMessage: `Daily publish cap of ${MAX_PER_TENANT_PER_DAY} reached` };
  }
  const publisher = getPublisher(post.platform);
  if (!publisher || !publisher.supported) {
    await markFailed(post.id, account.id, post.platform, post.tenantDomain, {
      success: false,
      errorCode: "platform_unsupported",
      errorMessage: `Direct publishing is not implemented for ${post.platform}.`,
    }, post.publishAttemptCount ?? 0, claim);
    return { success: false, errorMessage: `Direct publishing is not implemented for ${post.platform}.` };
  }

  let result: PublishResult;
  try {
    Object.assign(post, await withPublishImage(post));
    result = await publisher.publish({ account, post, attemptedBy });
  } catch (err: any) {
    const errorMessage = err?.message || String(err);
    try {
      const recorded = await markFailed(post.id, account.id, post.platform, post.tenantDomain, {
        success: false,
        errorCode: "exception",
        errorMessage,
      }, post.publishAttemptCount ?? 0, claim);
      return recorded
        ? { success: false, errorMessage }
        : {
            success: false,
            errorCode: "publish_outcome_unknown",
            errorMessage: PUBLISH_CLAIM_EXPIRED_MESSAGE,
          };
    } catch {
      return {
        success: false,
        errorCode: "publish_outcome_unknown",
        errorMessage: PUBLISH_CLAIM_EXPIRED_MESSAGE,
      };
    }
  }

  // Once the provider has answered, persistence failures must not enter the
  // provider-failure retry path. In particular, a confirmed success can never
  // be re-queued just because token or completion storage had a transient error.
  if (result.refreshedAccessToken) {
    try {
      await db.update(socialAccounts).set({
        encryptedAccessToken: encryptSecret(result.refreshedAccessToken),
        encryptedRefreshToken: result.refreshedRefreshToken
          ? encryptSecret(result.refreshedRefreshToken)
          : account.encryptedRefreshToken,
        tokenExpiresAt: result.refreshedTokenExpiresAt ?? account.tokenExpiresAt,
        updatedAt: new Date(),
      }).where(eq(socialAccounts.id, account.id));
    } catch (tokenPersistErr) {
      console.error(
        `[Manual Publish] Provider responded for post ${post.id}, but refreshed tokens could not be persisted:`,
        tokenPersistErr,
      );
    }
  }

  if (result.success) {
    try {
      const recorded = await markPublished(post, account, claim, result, attemptedBy);
      if (!recorded) {
        return {
          success: false,
          errorCode: "publish_outcome_unknown",
          errorMessage: PUBLISH_CLAIM_EXPIRED_MESSAGE,
        };
      }
      return { success: true, publishedUrl: result.publishedUrl };
    } catch {
      // Keep the claim in place until bounded expiry recovery terminalizes it.
      return {
        success: false,
        errorCode: "publish_outcome_unknown",
        errorMessage: PUBLISH_CLAIM_EXPIRED_MESSAGE,
      };
    }
  }

  try {
    const recorded = await markFailed(
      post.id,
      account.id,
      post.platform,
      post.tenantDomain,
      result,
      post.publishAttemptCount ?? 0,
      claim,
    );
    return recorded
      ? { success: false, errorMessage: result.errorMessage }
      : {
          success: false,
          errorCode: "publish_outcome_unknown",
          errorMessage: PUBLISH_CLAIM_EXPIRED_MESSAGE,
        };
  } catch {
    return {
      success: false,
      errorCode: "publish_outcome_unknown",
      errorMessage: PUBLISH_CLAIM_EXPIRED_MESSAGE,
    };
  }
}

/**
 * Pre-flight image validation (Task #777) — runs alongside the publish tick.
 *
 * Looks ahead at approved posts due within the next PREFLIGHT_LOOKAHEAD_HOURS
 * and verifies each post's image (single, override, and carousel slides)
 * actually resolves. Posts with broken/missing images are flagged with a
 * typed `imageIssue` code and an audit-log entry so operators fix them
 * before the send window — instead of discovering the problem via failed
 * publishes at the scheduled time.
 *
 * For Instagram, this also serves as the public-reachability pre-flight:
 * its Graph API fetches images itself, so a post whose image is missing
 * from public storage (or is a relative URL with no public base URL to
 * absolutize against) is flagged too.
 */
const PREFLIGHT_LOOKAHEAD_HOURS = Number(process.env.MARKETING_IMAGE_PREFLIGHT_LOOKAHEAD_HOURS || 24);
const PREFLIGHT_RECHECK_MINUTES = 30;
const PREFLIGHT_MAX_POSTS_PER_TICK = 20;

export async function preflightImageCheck(): Promise<{ checked: number; flagged: number; cleared: number }> {
  const { checkImageResolvable } = await import("./social-publishers/image-retrieval");
  const now = new Date();
  const horizon = new Date(now.getTime() + PREFLIGHT_LOOKAHEAD_HOURS * 3_600_000);
  const recheckBefore = new Date(now.getTime() - PREFLIGHT_RECHECK_MINUTES * 60_000);

  const rows = await db
    .select({ post: generatedPosts })
    .from(generatedPosts)
    .where(
      and(
        eq(generatedPosts.status, "approved"),
        isNotNull(generatedPosts.scheduledDate),
        lte(generatedPosts.scheduledDate, horizon),
        gte(generatedPosts.scheduledDate, new Date(now.getTime() - 7 * 24 * 3_600_000)),
        or(
          isNull(generatedPosts.deliveryMode),
          ne(generatedPosts.deliveryMode, "csv"),
        ),
        // Skip posts checked recently (unless never checked).
        or(
          isNull(generatedPosts.imageCheckedAt),
          lte(generatedPosts.imageCheckedAt, recheckBefore),
        ),
      ),
    )
    .limit(PREFLIGHT_MAX_POSTS_PER_TICK);

  let checked = 0;
  let flagged = 0;
  let cleared = 0;

  const resolvedPosts = await resolveSocialPostImages(rows.map(row => row.post));
  for (const post of resolvedPosts) {
    // Collect every image the publish path will need — platform-aware, so
    // preflight validates exactly what the publisher will use.
    const urls: string[] = [];
    const isCarousel = (post as any).postFormat === "carousel";
    if (post.platform === "instagram") {
      // Instagram's publisher uses ONLY overrideImageUrl (leadImageUrl is
      // never consulted) and requires one.
      const u = post.leadImageUrl;
      if (u) urls.push(u);
    } else if (isCarousel && Array.isArray((post as any).carouselSlides)) {
      for (const s of (post as any).carouselSlides as Array<{ imageUrl?: string | null }>) {
        if (typeof s.imageUrl === "string" && s.imageUrl.length > 0) urls.push(s.imageUrl);
      }
    } else {
      const u = (post as any).overrideImageUrl ?? (post as any).leadImageUrl ?? null;
      if (u) urls.push(u);
    }

    let issue: { code: string; message: string; url: string } | null = null;
    let sawTransient = false;

    // Instagram-specific pre-flight: the Graph API fetches the image itself,
    // so a post without an overrideImageUrl (or a relative URL with no public
    // base to absolutize against) is guaranteed to fail at publish time.
    if (post.platform === "instagram") {
      const u = urls[0];
      if (!u) {
        issue = {
          code: "image_required",
          message: "Instagram requires an image. Set an image on the post (Change Image 🖼) before its scheduled time.",
          url: "",
        };
      } else if (u.startsWith("/")) {
        const hasPublicBase = Boolean(
          process.env.PUBLIC_APP_URL || process.env.REPLIT_DEPLOYMENT_URL || process.env.REPLIT_DEV_DOMAIN,
        );
        if (!hasPublicBase) {
          issue = {
            code: "image_forbidden",
            message: "Instagram requires a publicly reachable image URL, but no public app URL is configured to absolutize this image path.",
            url: u,
          };
        }
      }
    }

    if (!issue) {
      for (const url of urls) {
        const res = await checkImageResolvable(url);
        if (!res.ok) {
          if (res.transient) {
            // Storage/network hiccup during preflight — don't flag; recheck
            // next sweep. Leave imageCheckedAt untouched so it retries soon.
            sawTransient = true;
            break;
          }
          issue = { code: res.code ?? "image_fetch_failed", message: res.message ?? "Image did not resolve", url };
          break;
        }
      }
    }

    if (sawTransient) continue;
    checked += 1;

    if (issue) {
      // Only audit-log on transition to flagged (avoid log spam on rechecks).
      const alreadyFlagged = (post as any).imageIssue === issue.code;
      await db.update(generatedPosts).set({
        imageIssue: issue.code,
        imageCheckedAt: new Date(),
        updatedAt: new Date(),
      }).where(eq(generatedPosts.id, post.id));
      if (!alreadyFlagged) {
        await db.insert(marketingAuditLog).values({
          tenantDomain: post.tenantDomain,
          marketId: null,
          userId: null,
          action: "image_preflight",
          entityType: "generated_post",
          entityId: post.id,
          status: "warning",
          message: `Image problem detected before scheduled publish: ${issue.message}`,
          details: { platform: post.platform, errorCode: issue.code, imageUrl: issue.url },
        });
        flagged += 1;
        console.warn(`[Image Preflight] Post ${post.id} flagged (${issue.code}): ${issue.url}`);
      }
    } else {
      const patch: Record<string, unknown> = { imageCheckedAt: new Date(), updatedAt: new Date() };
      if ((post as any).imageIssue) {
        patch.imageIssue = null; // image was fixed — clear the flag
        cleared += 1;
      }
      await db.update(generatedPosts).set(patch).where(eq(generatedPosts.id, post.id));
    }
  }

  if (flagged > 0 || cleared > 0) {
    console.log(`[Image Preflight] checked=${checked} flagged=${flagged} cleared=${cleared}`);
  }
  return { checked, flagged, cleared };
}

// ---------------------------------------------------------------------------
// LinkedIn page-admin health check
// ---------------------------------------------------------------------------

/**
 * In-memory throttle: track the last time we checked each account so we
 * don't hammer the LinkedIn API on every tick.  Keyed by social-account id.
 */
const linkedInAdminCheckLastRun = new Map<string, number>();
const LINKEDIN_ADMIN_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours

/**
 * Proactively verify that every active LinkedIn account can still post to its
 * configured company page.  If the ACL check fails (page admin access was
 * revoked), the account is transitioned to `needs_reconnect` so the Social
 * Accounts health badge surfaces the problem before the next scheduled post
 * hits a silent "You are not permitted to perform this action" failure.
 *
 * Each account is re-checked at most once every 4 hours (in-process throttle).
 * The function is cheap on no-op ticks: zero network calls when nothing is due.
 */
export async function tickLinkedInAdminHealthCheck(): Promise<{ checked: number; flagged: number }> {
  const { LinkedInPublisher } = await import("./social-publishers/linkedin");
  const publisher = new LinkedInPublisher();

  const now = Date.now();

  // Find active LinkedIn accounts that post as a company page (organization author).
  // Personal-profile authors (person URN) are never in organizationAcls so we
  // skip them here — checkPageAdminAccess also guards against this, but filtering
  // at query time avoids unnecessary API calls.
  const accounts = await db
    .select()
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.platform, "linkedin"),
        eq(socialAccounts.status, "active"),
        isNotNull(socialAccounts.encryptedAccessToken),
        isNotNull(socialAccounts.authorUrn),
        eq(socialAccounts.authorMode, "organization"),
      ),
    );

  let checked = 0;
  let flagged = 0;

  for (const account of accounts) {
    // Throttle: skip if checked recently.
    const lastRun = linkedInAdminCheckLastRun.get(account.id) ?? 0;
    if (now - lastRun < LINKEDIN_ADMIN_CHECK_INTERVAL_MS) continue;
    linkedInAdminCheckLastRun.set(account.id, now);

    try {
      const result = await publisher.checkPageAdminAccess({
        encryptedAccessToken: account.encryptedAccessToken,
        tokenExpiresAt: account.tokenExpiresAt,
        authorUrn: account.authorUrn,
      });
      checked += 1;

      if (!result.ok) {
        const reason = result.reason ?? "LinkedIn page admin access lost — reconnect the account.";

        // A successful OAuth callback has already established the selected
        // page. LinkedIn's ACL finder can return incomplete successful
        // snapshots, including repeatedly, so absence from that list is not an
        // authoritative revocation signal. Preserve the selected author and
        // keep the connection active. An actual rejected organization POST is
        // typed as page_admin_access_lost and will disable the account.
        const previouslyAuthorizedForSelectedPage = Boolean(
          result.observedAuthors &&
          (account.availableAuthors ?? []).some(author => author.urn === account.authorUrn),
        );
        if (previouslyAuthorizedForSelectedPage) {
          const mergedAuthors = [
            ...(account.availableAuthors ?? []),
            ...result.observedAuthors!,
          ].filter((author, index, authors) =>
            authors.findIndex(candidate => candidate.urn === author.urn) === index
          );
          console.warn(
            `[LinkedIn Admin Check] Account ${account.id} returned a conflicting page list; ` +
            "keeping the connection active until an actual publish is rejected.",
          );
          await db.update(socialAccounts).set({
            availableAuthors: mergedAuthors,
            updatedAt: new Date(),
          }).where(eq(socialAccounts.id, account.id));
          continue;
        }

        console.warn(`[LinkedIn Admin Check] Account ${account.id} lost page admin access: ${reason}`);

        await db.update(socialAccounts).set({
          status: "needs_reconnect",
          lastPublishError: reason,
          updatedAt: new Date(),
        }).where(eq(socialAccounts.id, account.id));

        await db.insert(marketingAuditLog).values({
          tenantDomain: account.tenantDomain,
          marketId: account.marketId ?? null,
          userId: null,
          action: "social_account_health",
          entityType: "social_account",
          entityId: account.id,
          status: "warning",
          message: `LinkedIn page admin access lost: ${reason}`,
          details: { platform: "linkedin", authorUrn: account.authorUrn },
        });

        flagged += 1;
      }
    } catch (err: any) {
      // Unexpected error — log and move on; don't flip the account status on a bug.
      console.warn(`[LinkedIn Admin Check] Unexpected error for account ${account.id}:`, err?.message || err);
    }
  }

  if (checked > 0) {
    console.log(`[LinkedIn Admin Check] checked=${checked} flagged=${flagged}`);
  }
  return { checked, flagged };
}

/**
 * Sweep for missed posts — runs on a short interval (every 5 min).
 *
 * Any `approved` post whose scheduledDate is more than 5 days in the past is
 * transitioned to `missed`. Missed posts are NOT eligible for auto-publishing
 * until an operator explicitly reschedules them (which resets status → approved).
 */
export async function sweepMissedPosts(): Promise<{ marked: number }> {
  const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
  // Only mark posts from active campaigns as missed. Posts from completed /
  // archived / deleted campaigns were intentionally not published — they
  // should not surface in the "rescue" queue.
  const activeCampaignIds = db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(eq(campaigns.status, "active"));
  const result = await db
    .update(generatedPosts)
    .set({ status: "missed", updatedAt: new Date() })
    .where(
      and(
        eq(generatedPosts.status, "approved"),
        isNotNull(generatedPosts.scheduledDate),
        lte(generatedPosts.scheduledDate, fiveDaysAgo),
        or(
          isNull(generatedPosts.campaignId),
          inArray(generatedPosts.campaignId, activeCampaignIds),
        ),
      ),
    );
  const marked = (result as any)?.rowCount ?? 0;
  if (marked > 0) {
    console.log(`[Missed Post Sweep] Marked ${marked} overdue post(s) as missed.`);
  }
  return { marked };
}
