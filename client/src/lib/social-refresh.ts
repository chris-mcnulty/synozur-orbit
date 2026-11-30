/**
 * Competitor social refresh.
 *
 * The route is `POST /api/competitors/:id/monitor-social`. There is no
 * `/api/competitors/:id/refresh-social`; only the company profile has a
 * `/refresh-social` route. Several pages used the missing route, so their
 * social refresh silently 404'd. Every competitor social refresh goes
 * through here instead.
 *
 * The route runs synchronously (it returns once the profiles are fetched),
 * needs a LinkedIn or Instagram URL on the competitor, and is metered
 * (manual action "linkedinRefresh"), so a plan or quota rejection is a 403.
 */

import { getTabContextEpoch, getTabContextHeaders, getTabContextSnapshot } from "./tabContext";

export interface SocialRefreshContext {
  epoch: number;
  snapshot: string;
}

export class SocialRefreshContextChangedError extends Error {
  constructor() {
    super("Workspace changed; the remaining social refreshes were cancelled.");
    this.name = "SocialRefreshContextChangedError";
  }
}

export function captureSocialRefreshContext(): SocialRefreshContext {
  return { epoch: getTabContextEpoch(), snapshot: getTabContextSnapshot() };
}

export function assertSocialRefreshContext(context: SocialRefreshContext): void {
  if (context.epoch !== getTabContextEpoch() || context.snapshot !== getTabContextSnapshot()) {
    throw new SocialRefreshContextChangedError();
  }
}

export interface SocialProfileTarget {
  id: string;
  linkedInUrl?: string | null;
  instagramUrl?: string | null;
}

export class SocialRefreshError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "SocialRefreshError";
  }

  /** Auth, plan or quota rejection: every further request would fail the same way. */
  get blocksBatch(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

export function competitorSocialRefreshUrl(competitorId: string): string {
  return `/api/competitors/${encodeURIComponent(competitorId)}/monitor-social`;
}

/** The route rejects competitors without a LinkedIn or Instagram URL. */
export function hasSocialProfile(competitor: Pick<SocialProfileTarget, "linkedInUrl" | "instagramUrl">): boolean {
  return !!(competitor.linkedInUrl || competitor.instagramUrl);
}

interface SocialPlatformResult {
  platform: string;
  status: "success" | "blocked" | "error" | "no_url";
  hasChanges?: boolean;
  message?: string;
}

/** An HTTP 200 can still contain failed or blocked platform fetches. */
export async function refreshCompetitorSocial(
  competitorId: string,
  context = captureSocialRefreshContext(),
): Promise<{ results: SocialPlatformResult[] }> {
  assertSocialRefreshContext(context);
  try {
    const res = await fetch(competitorSocialRefreshUrl(competitorId), {
      method: "POST",
      credentials: "include",
      headers: getTabContextHeaders(),
    });
    assertSocialRefreshContext(context);
    const data = await res.json().catch(() => null);
    assertSocialRefreshContext(context);
    if (!res.ok) {
      throw new SocialRefreshError(
        typeof data?.error === "string" ? data.error : `Social refresh failed (${res.status})`,
        res.status,
      );
    }
    if (data?.success !== true || !Array.isArray(data.results) || data.results.length === 0) {
      throw new SocialRefreshError("The server returned no social profile refresh results.", 502);
    }
    const results: SocialPlatformResult[] = data.results;
    const successful = results.filter(result => result?.status === "success");
    const unsuccessful = results.filter(result => result?.status !== "success");
    if (unsuccessful.length > 0) {
      const details = unsuccessful.map(result =>
        `${result?.platform || "Social profile"}: ${result?.message || result?.status || "invalid result"}`,
      ).join("; ");
      throw new SocialRefreshError(
        `Updated ${successful.length} of ${results.length} social profiles. ${details}`,
        502,
      );
    }
    return { results };
  } catch (error) {
    // A late success, JSON error, or HTTP failure belongs to the original
    // workspace, not the one the user may have switched to meanwhile.
    assertSocialRefreshContext(context);
    throw error;
  }
}

export interface SocialRefreshSummary {
  /** Competitors with a LinkedIn or Instagram URL. */
  eligible: number;
  refreshed: number;
  failed: number;
  /** Competitors without a social URL, which aren't sent. */
  skipped: number;
  /** True when an auth, plan or quota rejection stopped the batch. */
  stoppedEarly: boolean;
  /** The last server error message, if any request failed. */
  error?: string;
}

/**
 * Refreshes every competitor that has a social profile, one at a time.
 * Continues past a single competitor's failure, but stops at the first auth,
 * plan or quota rejection so it doesn't repeat a metered request that can't
 * succeed (or re-open the upgrade modal for each competitor).
 */
export async function refreshCompetitorsSocial(
  competitors: SocialProfileTarget[],
  context = captureSocialRefreshContext(),
): Promise<SocialRefreshSummary> {
  assertSocialRefreshContext(context);
  const targets = competitors.filter(hasSocialProfile);
  const summary: SocialRefreshSummary = {
    eligible: targets.length,
    refreshed: 0,
    failed: 0,
    skipped: competitors.length - targets.length,
    stoppedEarly: false,
  };
  for (const competitor of targets) {
    try {
      await refreshCompetitorSocial(competitor.id, context);
      summary.refreshed += 1;
    } catch (error) {
      if (error instanceof SocialRefreshContextChangedError) throw error;
      summary.failed += 1;
      summary.error = error instanceof Error ? error.message : "Social refresh failed";
      if (error instanceof SocialRefreshError && error.blocksBatch) {
        summary.stoppedEarly = true;
        break;
      }
    }
  }
  assertSocialRefreshContext(context);
  return summary;
}

/** Toast copy for a batch refresh result. */
export function describeSocialRefresh(summary: SocialRefreshSummary): {
  title: string;
  description: string;
  variant?: "destructive";
} {
  const plural = (n: number) => `${n} competitor${n === 1 ? "" : "s"}`;
  const skippedNote = summary.skipped > 0
    ? ` Skipped ${plural(summary.skipped)} without a LinkedIn or Instagram URL.`
    : "";
  if (summary.eligible === 0) {
    return {
      title: "No social profiles to refresh",
      description: "Add a LinkedIn or Instagram URL to a competitor first.",
    };
  }
  if (summary.failed === 0) {
    return { title: "Social data refreshed", description: `Updated ${plural(summary.refreshed)}.${skippedNote}` };
  }
  return {
    title: summary.stoppedEarly ? "Social refresh stopped" : "Some social refreshes failed",
    description: `Updated ${summary.refreshed} of ${plural(summary.eligible)}.${summary.error ? ` ${summary.error}` : ""}${skippedNote}`,
    variant: "destructive",
  };
}
