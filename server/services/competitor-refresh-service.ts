import { storage } from "../storage";
import { enqueueCrawl } from "./job-queue";
import { captureVisualAssets } from "./visual-capture";
import { monitorCompetitorWebsite } from "./website-monitoring";
import { monitorCompetitorSocialMedia } from "./social-monitoring";

export type ManualRefreshResult = {
  success: boolean;
  analysisType: "full" | "full_with_change";
  message?: string;
  lastCrawl?: string;
  pagesCrawled?: number;
  changeScore?: number;
  hasChanges?: boolean;
  socialMonitoring?: unknown;
};

/**
 * One manual (one-off) full refresh of a competitor: a merged monitor pass that
 * stamps the usual freshness fields (lastFullCrawl / lastWebsiteMonitor /
 * previousWebsiteContent, org-synced) and bypasses profile freshness gates.
 *
 * It never changes the pause state. When the competitor is paused at run
 * time, failures do not count toward auto-pause and success does not clear
 * the failure/flag state (which would drop it from the paused list).
 */
export async function runCompetitorManualRefresh(
  competitorId: string,
  opts: { userId?: string; tenantDomain?: string; signal?: AbortSignal; analysisType?: "full" | "full_with_change" },
): Promise<ManualRefreshResult> {
  const analysisType = opts.analysisType ?? "full";
  const competitor = await storage.getCompetitor(competitorId);
  if (!competitor) return { success: false, analysisType, message: "Competitor not found" };

  captureVisualAssets(competitor.url, competitor.id).then(async (visualAssets) => {
    if (visualAssets.faviconUrl || visualAssets.screenshotUrl) {
      await storage.updateCompetitor(competitor.id, {
        faviconUrl: visualAssets.faviconUrl,
        screenshotUrl: visualAssets.screenshotUrl,
      });
      if (competitor.organizationId) {
        await storage.updateOrganization(competitor.organizationId, {
          faviconUrl: visualAssets.faviconUrl || undefined,
          screenshotUrl: visualAssets.screenshotUrl || undefined,
        }).catch(() => {});
      }
    }
  }).catch(err => console.error("Visual capture failed:", err));

  const monitorResult = await monitorCompetitorWebsite(
    competitor.id,
    opts.userId,
    opts.tenantDomain,
    opts.signal,
    // Manual always refreshes; a paused company's crawl-health state is left untouched.
    { profileRefreshIntervalMs: 0, preserveCrawlHealth: competitor.excludeFromCrawl === true },
  );

  const lastCrawl = new Date().toISOString();
  await storage.updateCompetitorLastCrawl(competitor.id, lastCrawl).catch(() => {});

  if (monitorResult.status === "no_content") {
    return { success: false, analysisType, message: monitorResult.message || "Website could not be crawled" };
  }

  let socialMonitoring: unknown = null;
  if (analysisType === "full_with_change" && (competitor.linkedInUrl || competitor.instagramUrl)) {
    try {
      socialMonitoring = await monitorCompetitorSocialMedia(competitor.id, opts.userId, opts.tenantDomain);
    } catch (socialError) {
      console.error("Social monitoring failed:", socialError);
      socialMonitoring = { error: "Social monitoring unavailable" };
    }
  }

  return {
    success: true,
    lastCrawl,
    analysisType,
    pagesCrawled: monitorResult.pagesMonitored,
    changeScore: monitorResult.changeScore,
    hasChanges: monitorResult.hasChanges,
    socialMonitoring,
  };
}

/** Queue a one-off refresh (the caller has already checked access and metering). */
export function queueCompetitorManualRefresh(
  competitor: { id: string; name: string },
  opts: { userId?: string; tenantDomain: string; analysisType?: "full" | "full_with_change" },
): void {
  enqueueCrawl(
    `crawl:manual:${competitor.name}`,
    (signal) => runCompetitorManualRefresh(competitor.id, { ...opts, signal }),
    undefined,
    { tenantDomain: opts.tenantDomain, targetId: competitor.id, targetName: competitor.name },
  ).catch((err) =>
    console.error(`[Manual Crawl] Queued crawl failed for ${competitor.name}:`, (err as Error).message),
  );
}
