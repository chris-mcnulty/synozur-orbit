import { Link, useLocation } from "wouter";
import { getTabMarketId, getTabTenantId } from "@/lib/tabContext";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import {
  Activity as ActivityIcon,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Inbox as InboxIcon,
  Loader2,
  Eye,
  FileText,
  Globe,
  Handshake,
  Linkedin,
  Megaphone,
  Package,
  Rocket,
  Rss,
  Sparkles,
  Telescope,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useUser } from "@/lib/userContext";
import { ScoreTrend, type ScorePoint } from "@/components/hub/hub-charts";
import { useFeatureFlagWithLoading } from "@/hooks/useFeatureFlag";
import { ATTENTION_FILTERS, useAttentionQueue } from "@/hooks/use-attention-queue";
import { companyWorkspaceHref } from "@/lib/company-workspace";

/**
 * Global Home — the cross-area cockpit. A pure landing page, not a
 * workspace: what needs you (Needs Attention counts), live signals, the
 * latest cross-area briefing, the Orbit Score trend, and one glance-card per
 * area. Research detail (company summary, positioning, competitors, sources)
 * lives on Research → Overview (/app/dashboard), so the two pages no longer
 * show the same cards.
 */
interface LatestBriefing {
  status: "generating" | "completed" | "failed";
  completedAt?: string | null;
  summaryData?: {
    scope?: { marketId: string; companyName: string; marketName: string };
    headline: string;
    sections: { key: string; title: string }[];
  } | null;
}

export default function HomePage() {
  const [, setLocation] = useLocation();
  const { user } = useUser();

  const { data: activity = [] } = useQuery<any[]>({
    queryKey: ["/api/activity", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/activity", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  // Latest cross-area Executive Briefing (same query as Briefings), only
  // where the plan includes it: a gated request would pop the upgrade modal.
  const briefingFlag = useFeatureFlagWithLoading("executiveSummary");
  const canBriefing = !briefingFlag.isLoading && briefingFlag.enabled;
  const tenantId = getTabTenantId();
  const marketId = getTabMarketId();
  const { data: latestBriefing, isLoading: briefingLoading } = useQuery<LatestBriefing | null>({
    queryKey: ["/api/executive-summary/latest", tenantId, marketId],
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/executive-summary/latest", {
        credentials: "include",
        signal,
        headers: {
          ...(tenantId ? { "X-Active-Tenant-Id": tenantId } : {}),
          ...(marketId ? { "X-Active-Market-Id": marketId } : {}),
        },
      });
      if (!res.ok) throw new Error("Unable to load this market's briefing");
      return res.json();
    },
    enabled: canBriefing,
    // Poll while a run is in flight (as Briefings does), so a briefing started
    // elsewhere replaces "being written" here without a refresh.
    refetchInterval: (query) => (query.state.data?.status === "generating" ? 4000 : false),
  });

  // What needs someone now, across every area (same data as Needs Attention).
  const attention = useAttentionQueue();

  const { data: dashboardScores } = useQuery<{
    baseline: {
      name: string;
      id?: string;
      overallScore: number;
      innovationScore: number;
      marketPresenceScore: number;
      trend?: { previousScore: number; delta: number; direction: string } | null;
    } | null;
    competitors?: { id: string; name: string; innovationScore: number; marketPresenceScore: number }[];
    deltaVsMarket?: { absolute: number; percent: number };
  }>({
    queryKey: ["/api/dashboard/scores", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/dashboard/scores", { credentials: "include" });
      if (!r.ok) return null;
      return r.json();
    },
  });

  // Score history keys off the baseline id that /api/dashboard/scores already
  // returns — no separate company-profile fetch, and no race against the
  // scores endpoint recording the current period.
  const baselineId = dashboardScores?.baseline?.id;
  const { data: scoreHistory = [] } = useQuery<
    { period: string; overallScore: number }[]
  >({
    queryKey: ["/api/score-history", baselineId],
    queryFn: async () => {
      if (!baselineId) return [];
      const r = await fetch(`/api/score-history/baseline/${baselineId}?limit=26`, { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
    enabled: !!baselineId,
  });

  const { data: recommendations = [] } = useQuery<any[]>({
    queryKey: ["/api/recommendations", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/recommendations", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  const { data: projects = [] } = useQuery<any[]>({
    queryKey: ["/api/projects"],
    queryFn: async () => {
      const r = await fetch("/api/projects", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  const { data: battleCards = [] } = useQuery<any[]>({
    queryKey: ["/api/battlecards", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/battlecards", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  const { data: reports = [] } = useQuery<any[]>({
    queryKey: ["/api/reports", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/reports", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  const { data: marketingSummary } = useQuery<{
    totals: { campaigns: number; totalPosts: number; scheduledPosts: number; savedEmails: number };
  }>({
    queryKey: ["/api/marketing/dashboard-summary", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/marketing/dashboard-summary", { credentials: "include" });
      if (!r.ok) return { totals: { campaigns: 0, totalPosts: 0, scheduledPosts: 0, savedEmails: 0 } };
      return r.json();
    },
  });

  const firstName = user?.name?.split(" ")[0] || "there";
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  const highImpact = activity.filter((a: any) => a.impact === "High");
  // High-impact first, then newest.
  const prioritizedSignals = [...activity].sort((a: any, b: any) => {
    if ((a.impact === "High") !== (b.impact === "High")) return a.impact === "High" ? -1 : 1;
    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
  });

  const pendingRecs = recommendations.filter(
    (r: any) => r.status === "Open" || r.status === "In Progress" || r.status === "pending",
  );

  const baseline = dashboardScores?.baseline;
  const scoreDelta = baseline?.trend?.delta ?? 0;
  const briefing = latestBriefing?.status === "completed" && latestBriefing.summaryData?.scope
    && (!marketId || latestBriefing.summaryData.scope.marketId === marketId) ? latestBriefing.summaryData : null;

  // Orbit Score trend (oldest → newest) from score history.
  const scoreTrend: ScorePoint[] = [...scoreHistory]
    .reverse()
    .map((h) => ({ period: h.period, score: h.overallScore }));
  const hasScoreTrend = scoreTrend.length > 1;

  const signalIcon = (item: any) => {
    if (item.type === "website_update") return <Globe className="w-3 h-3" />;
    if (item.type === "blog_update") return <Rss className="w-3 h-3" />;
    if (item.type === "social_update") return <Linkedin className="w-3 h-3" />;
    if (item.impact === "High") return <AlertCircle className="w-3 h-3" />;
    return <Eye className="w-3 h-3" />;
  };

  const signalIconBg = (item: any) => {
    if (item.type === "blog_update") return "bg-orange-500/20 text-orange-500";
    if (item.type === "social_update") return "bg-blue-500/20 text-blue-500";
    if (item.impact === "High") return "text-destructive bg-destructive/10";
    return "text-green-500 bg-green-500/10";
  };

  const areaCards = [
    {
      id: "research",
      label: "Research",
      icon: Telescope,
      accent: "bg-sky-500",
      stat: highImpact.length > 0 ? `${highImpact.length} high-impact signal${highImpact.length === 1 ? "" : "s"}` : `${activity.length} live signals`,
      sub: pendingRecs.length > 0 ? `${pendingRecs.length} open action item${pendingRecs.length === 1 ? "" : "s"}` : "no open action items",
      cta: highImpact.length > 0 ? "Review signals" : "Open Research",
      href: highImpact.length > 0 ? "/app/activity" : "/app/dashboard",
    },
    {
      id: "product",
      label: "Product",
      icon: Package,
      accent: "bg-orange-500",
      stat: `${projects.length} product${projects.length === 1 ? "" : "s"}`,
      sub: `${battleCards.length} battle card${battleCards.length === 1 ? "" : "s"} generated`,
      cta: "Open Products",
      href: "/app/products",
    },
    {
      id: "marketing",
      label: "Marketing",
      icon: Megaphone,
      accent: "bg-primary",
      stat: `${marketingSummary?.totals?.totalPosts ?? 0} posts in flight`,
      sub: `${marketingSummary?.totals?.scheduledPosts ?? 0} scheduled · ${marketingSummary?.totals?.campaigns ?? 0} campaigns`,
      cta: "Open pipeline",
      href: "/app/marketing/schedule?view=board",
    },
    {
      id: "sales",
      label: "Sales",
      icon: Handshake,
      accent: "bg-amber-500",
      stat: `${reports.length} report${reports.length === 1 ? "" : "s"}`,
      sub: `${battleCards.length} battle card${battleCards.length === 1 ? "" : "s"} ready for sellers`,
      cta: "Open Sales",
      href: "/app/sales",
    },
  ];

  return (
    <AppLayout breadcrumbs={[]}>
      <div className="space-y-6" data-testid="page-home">
        {/* Greeting */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight">
              {greeting}, {firstName}
            </h1>
            <p className="text-muted-foreground mt-1">
              {baseline?.name ? `${baseline.name} at a glance` : "Your company at a glance"}
            </p>
          </div>
          {baseline && (
            <Link href="/app/insights/outcomes" className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-2 hover:border-primary/40 transition-colors">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Orbit Score</div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold text-primary">{Math.round(baseline.overallScore)}</span>
                  {scoreDelta !== 0 && (
                    <span className={cn("flex items-center gap-0.5 text-xs font-medium", scoreDelta > 0 ? "text-green-600" : "text-destructive")}>
                      {scoreDelta > 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                      {scoreDelta > 0 ? "+" : ""}{scoreDelta}
                    </span>
                  )}
                </div>
              </div>
            </Link>
          )}
        </div>

        {/* What needs you, across every area: counts from the Needs Attention
            queue, each opening the queue filtered to that group. */}
        <Card data-testid="home-attention">
          <CardContent className="flex flex-wrap items-center gap-3 py-4">
            <div className="flex items-center gap-2 mr-auto">
              <InboxIcon className="w-4 h-4 text-primary" />
              <span className="text-sm font-semibold">Needs your attention</span>
              {!attention.isLoading && attention.countByGroup.all > 0 && (
                <Badge variant="secondary" className="text-[10px] tabular-nums">{attention.countByGroup.all}</Badge>
              )}
            </div>
            {attention.isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
            ) : attention.countByGroup.all === 0 ? (
              <span className="text-sm text-muted-foreground flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" /> You're all caught up
              </span>
            ) : (
              ATTENTION_FILTERS.filter((f) => f.id !== "all" && attention.countByGroup[f.id] > 0).map((f) => (
                <Link
                  key={f.id}
                  href={`/app/inbox?filter=${f.id}`}
                  className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium hover:bg-muted/50"
                  data-testid={`home-attention-${f.id}`}
                >
                  <span className="tabular-nums">{attention.countByGroup[f.id]}</span> {f.label}
                </Link>
              ))
            )}
            <Link href="/app/inbox">
              <Button variant="ghost" size="sm" className="text-xs" data-testid="home-open-inbox">
                Open queue <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            </Link>
          </CardContent>
        </Card>

        {/* Live signals — first, per the front-page priority on market movement */}
        <Card data-testid="home-signals">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <ActivityIcon className="w-4 h-4 text-primary" />
              Live signals
              {highImpact.length > 0 && (
                <Badge variant="destructive" className="text-[10px]">{highImpact.length} high impact</Badge>
              )}
            </CardTitle>
            <Link href="/app/activity">
              <Button variant="ghost" size="sm" className="text-xs" data-testid="home-all-signals">
                View all <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            </Link>
          </CardHeader>
          <CardContent>
            {prioritizedSignals.length === 0 ? (
              <div className="text-center py-6">
                <ActivityIcon className="h-8 w-8 text-muted-foreground mx-auto mb-2 opacity-50" />
                <p className="text-sm text-muted-foreground">No signals yet — add competitors to start tracking.</p>
              </div>
            ) : (
              <div className="grid gap-2 md:grid-cols-2">
                {prioritizedSignals.slice(0, 6).map((item: any) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setLocation(item.competitorId ? `/app/competitors/${item.competitorId}` : "/app/activity")}
                    className="flex items-start gap-3 p-2.5 rounded-lg text-left hover:bg-muted/50 transition-colors group"
                    data-testid={`home-signal-${item.id}`}
                  >
                    <div className={cn("p-1.5 rounded-full shrink-0 mt-0.5", signalIconBg(item))}>{signalIcon(item)}</div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm truncate group-hover:text-primary transition-colors">
                          {item.competitorName || "Market"}
                        </span>
                        {item.impact === "High" && (
                          <Badge variant="outline" className="text-[10px] shrink-0 border-destructive/40 text-destructive">High</Badge>
                        )}
                        {item.createdAt && (
                          <span className="ml-auto text-[10px] text-muted-foreground shrink-0">
                            {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground line-clamp-2">
                        {item.summary || item.description || item.type?.replace(/_/g, " ")}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Latest cross-area briefing. The company baseline summary lives in
            the company workspace and on Research → Overview. */}
        <Card data-testid="home-latest-briefing">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              Latest briefing
            </CardTitle>
            <Link href="/app/briefings">
              <Button variant="ghost" size="sm" className="text-xs" data-testid="home-open-briefings">
                Briefings <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            </Link>
          </CardHeader>
          <CardContent>
            {briefingFlag.isLoading || (canBriefing && briefingLoading) ? (
              <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
            ) : !canBriefing ? (
              <div className="text-sm text-muted-foreground">
                Executive briefings aren't on your plan. Your{" "}
                <Link href={companyWorkspaceHref("summary")} className="text-primary hover:underline">company summary</Link>{" "}
                lives in your company workspace.
              </div>
            ) : briefing ? (
              <div className="space-y-2">
                <p className="text-sm font-medium" data-testid="home-briefing-headline">{briefing.headline}</p>
                {latestBriefing?.completedAt && (
                  <p className="text-xs text-muted-foreground">
                    Generated {formatDistanceToNow(new Date(latestBriefing.completedAt), { addSuffix: true })}
                  </p>
                )}
                {briefing.sections?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {briefing.sections.slice(0, 5).map((sec) => (
                      <Badge key={sec.key} variant="secondary" className="text-[10px] font-normal">{sec.title}</Badge>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  {latestBriefing?.status === "generating"
                    ? "Your briefing is being written. It will appear here shortly."
                    : "No briefing for this market yet. It pulls market position, strategy, marketing and sales into one read."}
                </p>
                <Link href="/app/briefings">
                  <Button size="sm" variant="outline">
                    Open Briefings <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                  </Button>
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Orbit Score trend. Market positioning lives on Research → Overview
            and the Positioning Map. Renders only when it has real data. */}
        {hasScoreTrend && (
          <div className="grid gap-4">
            {hasScoreTrend && (
              <Card data-testid="home-score-trend">
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-primary" />
                    Orbit Score trend
                  </CardTitle>
                  <Link href="/app/insights/outcomes">
                    <Button variant="ghost" size="sm" className="text-xs">
                      Details <ChevronRight className="w-4 h-4 ml-1" />
                    </Button>
                  </Link>
                </CardHeader>
                <CardContent>
                  <ScoreTrend data={scoreTrend} />
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* One glance-card per area */}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {areaCards.map((area) => (
            <Card key={area.id} className="relative overflow-hidden" data-testid={`home-area-${area.id}`}>
              <div className={cn("absolute inset-x-0 top-0 h-1", area.accent)} />
              <CardContent className="pt-5">
                <div className="flex items-center gap-2 mb-3">
                  <area.icon className="w-4 h-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">{area.label}</span>
                </div>
                <p className="text-base font-medium">{area.stat}</p>
                <p className="text-xs text-muted-foreground mt-0.5 mb-4">{area.sub}</p>
                <Link href={area.href}>
                  <Button variant="secondary" size="sm" className="text-xs w-full">
                    {area.cta} <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                  </Button>
                </Link>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Getting started nudge — only until the basics are in place */}
        {activity.length === 0 && projects.length === 0 && reports.length === 0 && (
          <Card className="border-dashed">
            <CardContent className="py-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Rocket className="w-5 h-5 text-primary" />
                <div>
                  <p className="text-sm font-medium">New here? Set up your workspace in five steps.</p>
                  <p className="text-xs text-muted-foreground">Company profile, competitors, first analysis, battle cards, and a report.</p>
                </div>
              </div>
              <Link href="/app/getting-started">
                <Button size="sm">
                  Getting started <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                </Button>
              </Link>
            </CardContent>
          </Card>
        )}

        <p className="text-xs text-muted-foreground flex items-center gap-1.5">
          <FileText className="w-3 h-3" />
          Looking for the research dashboard? It now lives under{" "}
          <Link href="/app/dashboard" className="text-primary hover:underline">Research → Overview</Link>.
        </p>
      </div>
    </AppLayout>
  );
}
