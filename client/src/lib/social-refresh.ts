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

/** Refreshes one competitor's social data. Throws SocialRefreshError when the server rejects it. */
export async function refreshCompetitorSocial(competitorId: string): Promise<{ results?: Array<{ hasChanges?: boolean }> }> {
  const res = await fetch(competitorSocialRefreshUrl(competitorId), { method: "POST", credentials: "include" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new SocialRefreshError(data?.error || `Social refresh failed (${res.status})`, res.status);
  }
  return data;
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
export async function refreshCompetitorsSocial(competitors: SocialProfileTarget[]): Promise<SocialRefreshSummary> {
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
      await refreshCompetitorSocial(competitor.id);
      summary.refreshed += 1;
    } catch (error) {
      summary.failed += 1;
      summary.error = error instanceof Error ? error.message : "Social refresh failed";
      if (error instanceof SocialRefreshError && error.blocksBatch) {
        summary.stoppedEarly = true;
        break;
      }
    }
  }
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
