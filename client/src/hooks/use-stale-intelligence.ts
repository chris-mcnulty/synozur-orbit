import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useFeatureFlagWithLoading } from "@/hooks/useFeatureFlag";
import { getFullStalenessInfo, checkArtifactFreshness } from "@/lib/staleness";
import { getTabMarketId } from "@/lib/tabContext";
import { companyWorkspaceHref } from "@/lib/company-workspace";
import { SocialRefreshContextChangedError, refreshCompetitorSocial } from "@/lib/social-refresh";

export interface StaleItem {
  id: string;
  /** "source" = raw data (website/social crawl); "artifact" = generated output built from that data. */
  type: "source" | "artifact";
  category: "competitor" | "baseline" | "social" | "analysis" | "battlecard" | "gtm" | "messaging";
  name: string;
  message: string;
  lastUpdated: string | null;
  targetId?: string;
  priority: number;
  href: string;
}

async function getJson<T>(url: string, fallback: T): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) return fallback;
  return res.json();
}

/**
 * Stale sources and outdated generated artifacts, plus a one-click refresh
 * for each. Shared by the Needs Attention page (the single attention queue)
 * and the Research Overview's stale-data card so both always agree.
 * Query keys match the rest of the app, so React Query dedupes the fetches.
 */
export function useStaleIntelligence() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [refreshingIds, setRefreshingIds] = useState<Set<string>>(new Set());
  const marketId = getTabMarketId();

  // Generated artifacts are plan-gated. Only query the ones this plan can
  // use (and only once that's known): a gated request returns 403
  // upgradeRequired, which the global fetch interceptor turns into an
  // upgrade modal just for opening the page.
  const battlecardsFlag = useFeatureFlagWithLoading("battlecards");
  const gtmFlag = useFeatureFlagWithLoading("gtmPlan");
  const messagingFlag = useFeatureFlagWithLoading("messagingFramework");
  const canBattlecards = !battlecardsFlag.isLoading && battlecardsFlag.enabled;
  const canGtm = !gtmFlag.isLoading && gtmFlag.enabled;
  const canMessaging = !messagingFlag.isLoading && messagingFlag.enabled;

  const competitorsQ = useQuery<any[]>({
    queryKey: ["/api/competitors", marketId],
    queryFn: () => getJson("/api/competitors", []),
  });
  const profileQ = useQuery<any>({
    queryKey: ["/api/company-profile", marketId],
    queryFn: () => getJson("/api/company-profile", null),
  });
  const analysisQ = useQuery<any>({
    queryKey: ["/api/analysis", marketId],
    queryFn: () => getJson("/api/analysis", null),
  });
  const battleCardsQ = useQuery<any[]>({
    queryKey: ["/api/battlecards", marketId],
    queryFn: () => getJson("/api/battlecards", []),
    enabled: canBattlecards,
  });
  const companyProfile = profileQ.data;
  const gtmQ = useQuery<any>({
    queryKey: ["/api/baseline/recommendations/gtm_plan", marketId],
    queryFn: () => getJson("/api/baseline/recommendations/gtm_plan", null),
    enabled: !!companyProfile && canGtm,
  });
  const messagingQ = useQuery<any>({
    queryKey: ["/api/baseline/recommendations/messaging_framework", marketId],
    queryFn: () => getJson("/api/baseline/recommendations/messaging_framework", null),
    enabled: !!companyProfile && canMessaging,
  });

  const competitors = competitorsQ.data ?? [];
  const analysis = analysisQ.data;
  const battleCards = battleCardsQ.data ?? [];
  const gtmPlan = gtmQ.data;
  const messagingFramework = messagingQ.data;

  const sourceDates: string[] = [
    ...(companyProfile?.lastFullCrawl ? [companyProfile.lastFullCrawl] : []),
    ...competitors.map((c: any) => c.lastFullCrawl).filter(Boolean),
    ...competitors.map((c: any) => c.lastSocialCrawl).filter(Boolean),
  ];

  const items: StaleItem[] = [];

  if (companyProfile) {
    const staleness = getFullStalenessInfo(companyProfile.lastFullCrawl);
    if (staleness.level === "stale" || staleness.level === "never") {
      items.push({
        id: `baseline-${companyProfile.id}`,
        type: "source",
        category: "baseline",
        name: "Company Baseline",
        message: staleness.level === "never" ? "Website not yet crawled" : `Website data is ${staleness.timeAgo} old`,
        lastUpdated: companyProfile.lastFullCrawl,
        targetId: companyProfile.id,
        priority: 1,
        href: companyWorkspaceHref("overview"),
      });
    }
  }

  competitors.forEach((competitor: any) => {
    const websiteStaleness = getFullStalenessInfo(competitor.lastFullCrawl);
    if (websiteStaleness.level === "stale" || websiteStaleness.level === "never") {
      items.push({
        id: `competitor-website-${competitor.id}`,
        type: "source",
        category: "competitor",
        name: competitor.name,
        message: websiteStaleness.level === "never" ? "Website not yet crawled" : `Website data is ${websiteStaleness.timeAgo} old`,
        lastUpdated: competitor.lastFullCrawl,
        targetId: competitor.id,
        priority: 2,
        href: `/app/competitors/${competitor.id}`,
      });
    }
    if (competitor.linkedInUrl) {
      const socialStaleness = getFullStalenessInfo(competitor.lastSocialCrawl);
      if (socialStaleness.level === "stale" || socialStaleness.level === "never") {
        items.push({
          id: `competitor-social-${competitor.id}`,
          type: "source",
          category: "social",
          name: competitor.name,
          message: socialStaleness.level === "never" ? "Social data not yet fetched" : `Social data is ${socialStaleness.timeAgo} old`,
          lastUpdated: competitor.lastSocialCrawl,
          targetId: competitor.id,
          priority: 3,
          href: `/app/competitors/${competitor.id}`,
        });
      }
    }
  });

  if (analysis?.createdAt) {
    const analysisDataDate = analysis.generatedFromDataAsOf || analysis.createdAt;
    const freshness = checkArtifactFreshness(analysisDataDate, sourceDates);
    if (freshness.isStale) {
      items.push({
        id: "artifact-analysis",
        type: "artifact",
        category: "analysis",
        name: "Analysis",
        message: freshness.label,
        lastUpdated: analysisDataDate,
        priority: 4,
        href: companyWorkspaceHref("analysis"),
      });
    }
  }

  const oldestBattlecard = battleCards.length > 0
    ? battleCards.reduce((oldest: any, bc: any) => {
        const bcDate = new Date(bc.generatedFromDataAsOf || bc.lastGeneratedAt || bc.createdAt).getTime();
        const oldDate = new Date(oldest.generatedFromDataAsOf || oldest.lastGeneratedAt || oldest.createdAt).getTime();
        return bcDate < oldDate ? bc : oldest;
      }, battleCards[0])
    : null;

  if (oldestBattlecard) {
    const bcDataDate = oldestBattlecard.generatedFromDataAsOf || oldestBattlecard.lastGeneratedAt || oldestBattlecard.createdAt;
    const freshness = checkArtifactFreshness(bcDataDate, sourceDates);
    if (freshness.isStale) {
      items.push({
        id: "artifact-battlecards",
        type: "artifact",
        category: "battlecard",
        name: `Battle Cards (${battleCards.length})`,
        message: freshness.label,
        lastUpdated: bcDataDate,
        priority: 5,
        href: "/app/battlecards",
      });
    }
  }

  if (gtmPlan?.lastGeneratedAt) {
    const gtmDataDate = gtmPlan.generatedFromDataAsOf || gtmPlan.lastGeneratedAt;
    const freshness = checkArtifactFreshness(gtmDataDate, sourceDates);
    if (freshness.isStale) {
      items.push({
        id: "artifact-gtm",
        type: "artifact",
        category: "gtm",
        name: "GTM Plan",
        message: freshness.label,
        lastUpdated: gtmDataDate,
        priority: 6,
        href: companyWorkspaceHref("gtm-plan"),
      });
    }
  }

  if (messagingFramework?.lastGeneratedAt) {
    const mfDataDate = messagingFramework.generatedFromDataAsOf || messagingFramework.lastGeneratedAt;
    const freshness = checkArtifactFreshness(mfDataDate, sourceDates);
    if (freshness.isStale) {
      items.push({
        id: "artifact-messaging",
        type: "artifact",
        category: "messaging",
        name: "Messaging Framework",
        message: freshness.label,
        lastUpdated: mfDataDate,
        priority: 7,
        href: companyWorkspaceHref("messaging"),
      });
    }
  }

  items.sort((a, b) => a.priority - b.priority);

  const refresh = async (item: StaleItem) => {
    setRefreshingIds((prev) => new Set(prev).add(item.id));
    try {
      // Report success only when the server accepted the work.
      const post = async (url: string, body?: unknown) => {
        const res = await fetch(url, {
          method: "POST",
          credentials: "include",
          ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error || `Request failed (${res.status})`);
        }
        return res;
      };
      if (item.category === "baseline" && item.targetId) {
        await post(`/api/company-profile/${item.targetId}/crawl`);
      } else if (item.category === "competitor" && item.targetId) {
        await post(`/api/competitors/${item.targetId}/crawl`);
      } else if (item.category === "social" && item.targetId) {
        await refreshCompetitorSocial(item.targetId);
      } else if (item.category === "analysis") {
        await post("/api/analysis/generate", { analysisType: "full" });
      } else if (item.category === "battlecard") {
        for (const bc of battleCards) {
          await post(`/api/battlecards/generate/${bc.competitorId}`);
        }
      } else if (item.category === "gtm") {
        await post("/api/baseline/recommendations/gtm_plan/generate");
      } else if (item.category === "messaging") {
        await post("/api/baseline/recommendations/messaging_framework/generate");
      }
      // Crawls answer 202 and finish later; the job indicator's completion
      // hook (useJobCompletionToasts) refetches this data when they're done.
      toast({ title: "Refresh started", description: `${item.name} is being refreshed` });
      for (const key of [
        "/api/analysis",
        "/api/battlecards",
        "/api/baseline/recommendations/gtm_plan",
        "/api/baseline/recommendations/messaging_framework",
        "/api/competitors",
        "/api/company-profile",
      ]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    } catch (error) {
      if (error instanceof SocialRefreshContextChangedError) return;
      toast({
        title: `Couldn't refresh ${item.name}`,
        description: error instanceof Error ? error.message : "Failed to start refresh",
        variant: "destructive",
      });
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  return {
    items,
    sources: items.filter((i) => i.type === "source"),
    artifacts: items.filter((i) => i.type === "artifact"),
    refresh,
    refreshingIds,
    isLoading: competitorsQ.isLoading || profileQ.isLoading,
  };
}
