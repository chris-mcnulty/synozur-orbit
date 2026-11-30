import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useUser } from "@/lib/userContext";
import { ActionCostTooltip } from "@/components/ui/ActionCostTooltip";
import {
  RefreshCw,
  Globe,
  Newspaper,
  Linkedin,
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
  Zap,
  Target,
  Building2,
  Calendar,
  History,
  Play,
  AlertCircle,
  Square,
  Ban,
  FileText,
  BarChart2,
  Rocket,
  MessageCircle,
  Brain,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { checkArtifactFreshness, formatShortDate, getFullStalenessInfo } from "@/lib/staleness";
import { getTabMarketId } from "@/lib/tabContext";
import { getHubspotEnrichmentHistorySummary } from "@/lib/hubspot-enrichment";
import StalenessDot from "@/components/ui/StalenessDot";
import { companyWorkspaceHref } from "@/lib/company-workspace";
import { SocialRefreshContextChangedError, assertSocialRefreshContext, captureSocialRefreshContext, describeSocialRefresh, refreshCompetitorsSocial } from "@/lib/social-refresh";

interface QuickAction {
  id: string;
  label: string;
  description: string;
  icon: React.ReactNode;
  count: number;
  lastUpdated: string | null;
  action: () => Promise<void>;
  loading: boolean;
}

export default function RefreshCenter() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useUser();
  const [loadingActions, setLoadingActions] = useState<Set<string>>(new Set());
  const [cancellingJobs, setCancellingJobs] = useState<Set<string>>(new Set());

  const isAdmin = user?.role === "Global Admin" || user?.role === "Domain Admin";
  const isGlobalAdmin = user?.role === "Global Admin";

  const { data: competitors = [] } = useQuery({
    queryKey: ["/api/competitors", getTabMarketId()],
    queryFn: async () => {
      const res = await fetch("/api/competitors", { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });

  const { data: companyProfile } = useQuery({
    queryKey: ["/api/company-profile", getTabMarketId()],
    queryFn: async () => {
      const res = await fetch("/api/company-profile", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
  });

  const { data: activeJobs = { active: [], count: 0 } } = useQuery({
    queryKey: ["/api/jobs/active"],
    queryFn: async () => {
      const res = await fetch("/api/jobs/active", { credentials: "include" });
      if (!res.ok) return { active: [], count: 0 };
      return res.json();
    },
    refetchInterval: 3000,
  });

  const { data: recentJobs = [] } = useQuery({
    queryKey: ["/api/jobs/recent"],
    queryFn: async () => {
      const res = await fetch("/api/jobs/recent?limit=20", { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    refetchInterval: 5000,
  });

  const { data: queueStatus } = useQuery({
    queryKey: ["/api/admin/queue-status"],
    queryFn: async () => {
      const res = await fetch("/api/admin/queue-status", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
    refetchInterval: 3000,
    enabled: isGlobalAdmin,
  });

  const { data: analysis } = useQuery({
    queryKey: ["/api/analysis", getTabMarketId()],
    queryFn: async () => {
      const res = await fetch("/api/analysis", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
  });

  const { data: battleCards = [] } = useQuery({
    queryKey: ["/api/battlecards", getTabMarketId()],
    queryFn: async () => {
      const res = await fetch("/api/battlecards", { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });

  const { data: gtmPlan } = useQuery({
    queryKey: ["/api/baseline/recommendations/gtm_plan", getTabMarketId()],
    queryFn: async () => {
      const res = await fetch("/api/baseline/recommendations/gtm_plan", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
  });

  const { data: messagingFramework } = useQuery({
    queryKey: ["/api/baseline/recommendations/messaging_framework", getTabMarketId()],
    queryFn: async () => {
      const res = await fetch("/api/baseline/recommendations/messaging_framework", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
  });

  const { data: latestBriefing } = useQuery({
    queryKey: ["/api/intelligence-briefings/latest", getTabMarketId()],
    queryFn: async () => {
      const res = await fetch("/api/intelligence-briefings/latest", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
  });

  const setActionLoading = (id: string, loading: boolean) => {
    setLoadingActions((prev) => {
      const next = new Set(prev);
      if (loading) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const refreshCompetitorWebsites = async () => {
    setActionLoading("websites", true);
    try {
      for (const competitor of competitors) {
        await fetch(`/api/competitors/${competitor.id}/crawl`, {
          method: "POST",
          credentials: "include",
        });
      }
      toast({ title: "Website crawls started", description: `Queued ${competitors.length} competitor websites for refresh` });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/recent"] });
    } catch (error) {
      toast({ title: "Error", description: "Failed to start website crawls", variant: "destructive" });
    } finally {
      setActionLoading("websites", false);
    }
  };

  const refreshCompetitorSocial = async () => {
    setActionLoading("social", true);
    try {
      // Runs each competitor's social check in turn (skipping ones with no
      // LinkedIn or Instagram URL) and reports what actually happened.
      toast(describeSocialRefresh(await refreshCompetitorsSocial(competitors)));
      queryClient.invalidateQueries({ queryKey: ["/api/competitors"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/recent"] });
    } catch (error) {
      if (error instanceof SocialRefreshContextChangedError) return;
      toast({ title: "Error", description: "Failed to start social refresh", variant: "destructive" });
    } finally {
      setActionLoading("social", false);
    }
  };

  const refreshCompanyProfile = async () => {
    if (!companyProfile) return;
    setActionLoading("baseline", true);
    try {
      await fetch(`/api/company-profile/${companyProfile.id}/crawl`, {
        method: "POST",
        credentials: "include",
      });
      toast({ title: "Baseline refresh started", description: "Your company profile is being refreshed" });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/recent"] });
    } catch (error) {
      toast({ title: "Error", description: "Failed to start baseline refresh", variant: "destructive" });
    } finally {
      setActionLoading("baseline", false);
    }
  };

  const refreshNews = async () => {
    setActionLoading("news", true);
    try {
      await fetch("/api/data-sources/news/refresh", {
        method: "POST",
        credentials: "include",
      });
      toast({ title: "News scan started", description: "Scanning for recent news mentions" });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/recent"] });
    } catch (error) {
      toast({ title: "Error", description: "Failed to start news scan", variant: "destructive" });
    } finally {
      setActionLoading("news", false);
    }
  };

  const refreshAllData = async () => {
    const socialContext = captureSocialRefreshContext();
    setActionLoading("all", true);
    try {
      // Baseline website crawl
      if (companyProfile) {
        assertSocialRefreshContext(socialContext);
        await fetch(`/api/company-profile/${companyProfile.id}/crawl`, {
          method: "POST",
          credentials: "include",
        });
      }
      // Competitor website crawls
      for (const competitor of competitors) {
        assertSocialRefreshContext(socialContext);
        await fetch(`/api/competitors/${competitor.id}/crawl`, {
          method: "POST",
          credentials: "include",
        });
      }
      // Social refresh for every competitor with a LinkedIn or Instagram URL
      const social = await refreshCompetitorsSocial(competitors, socialContext);
      // News scan
      try {
        assertSocialRefreshContext(socialContext);
        await fetch("/api/data-sources/news/refresh", {
          method: "POST",
          credentials: "include",
        });
      } catch (error) {
        if (error instanceof SocialRefreshContextChangedError) throw error;
      }
      assertSocialRefreshContext(socialContext);
      toast({
        title: "Full refresh started",
        description: `Queued baseline + ${competitors.length} websites + news scan; refreshed ${social.refreshed} of ${social.eligible} social profiles`,
      });
      if (social.failed > 0) toast(describeSocialRefresh(social));
      queryClient.invalidateQueries({ queryKey: ["/api/competitors"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/recent"] });
    } catch (error) {
      if (error instanceof SocialRefreshContextChangedError) return;
      toast({ title: "Error", description: "Failed to start full refresh", variant: "destructive" });
    } finally {
      setActionLoading("all", false);
    }
  };

  const cancelJobById = async (jobId: string, jobType: string) => {
    setCancellingJobs((prev) => new Set(prev).add(jobId));
    try {
      const res = await fetch(`/api/admin/jobs/${jobId}/cancel`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to cancel job");
      }
      toast({ title: "Job cancelled", description: `${formatJobType(jobType)} has been stopped` });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/active"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs/recent"] });
    } catch (error: any) {
      toast({ title: "Error", description: error.message || "Failed to cancel job", variant: "destructive" });
    } finally {
      setCancellingJobs((prev) => {
        const next = new Set(prev);
        next.delete(jobId);
        return next;
      });
    }
  };

  const cancelAllJobs = async () => {
    const jobTypes = ["websiteCrawl", "socialMonitor", "websiteMonitor", "productMonitor"];
    let cancelled = 0;
    let failed = 0;

    for (const jobType of jobTypes) {
      try {
        await fetch("/api/admin/jobs/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ jobType }),
        });
      } catch {}
    }

    for (const job of activeJobs.active) {
      try {
        const res = await fetch(`/api/admin/jobs/${job.id}/cancel`, {
          method: "POST",
          credentials: "include",
        });
        if (res.ok) {
          cancelled++;
        } else {
          failed++;
        }
      } catch {
        failed++;
      }
    }

    if (failed > 0 && cancelled > 0) {
      toast({ title: "Partial success", description: `Stopped ${cancelled} job(s), ${failed} could not be cancelled` });
    } else if (failed > 0) {
      toast({ title: "Error", description: "Failed to stop jobs", variant: "destructive" });
    } else {
      toast({ title: "All jobs cancelled", description: "All running operations have been stopped" });
    }

    queryClient.invalidateQueries({ queryKey: ["/api/jobs/active"] });
    queryClient.invalidateQueries({ queryKey: ["/api/jobs/recent"] });
  };

  const getOldestUpdate = (items: any[], field: string): string | null => {
    if (!items.length) return null;
    const dates = items
      .map((i) => i[field])
      .filter(Boolean)
      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
    return dates[0] || null;
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "running":
        return <Loader2 className="w-4 h-4 animate-spin text-blue-500" />;
      case "completed":
        return <CheckCircle2 className="w-4 h-4 text-green-500" />;
      case "failed":
        return <XCircle className="w-4 h-4 text-red-500" />;
      default:
        return <Clock className="w-4 h-4 text-gray-500" />;
    }
  };

  const getStatusBadge = (status: string) => {
    const variants: Record<string, { variant: "default" | "secondary" | "destructive" | "outline"; label: string }> = {
      running: { variant: "default", label: "Running" },
      completed: { variant: "secondary", label: "Completed" },
      failed: { variant: "destructive", label: "Failed" },
      pending: { variant: "outline", label: "Pending" },
    };
    const config = variants[status] || variants.pending;
    return <Badge variant={config.variant}>{config.label}</Badge>;
  };

  const formatJobType = (jobType: string): string => {
    const labels: Record<string, string> = {
      websiteCrawl: "Website Crawl",
      socialMonitor: "Social Monitor",
      websiteMonitor: "Website Monitor",
      productMonitor: "Product Monitor",
      fullRegeneration: "Full Regeneration",
      trialReminder: "Trial Reminder",
      weeklyDigest: "Weekly Digest",
    };
    return labels[jobType] || jobType;
  };

  const formatDuration = (startedAt: string | null, completedAt: string | null): string => {
    if (!startedAt) return "-";
    const start = new Date(startedAt).getTime();
    const end = completedAt ? new Date(completedAt).getTime() : Date.now();
    const duration = Math.floor((end - start) / 1000);
    if (duration < 60) return `${duration}s`;
    const minutes = Math.floor(duration / 60);
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${minutes % 60}m`;
  };

  const formatTimeAgo = (date: string): string => {
    const now = new Date();
    const then = new Date(date);
    const diffMs = now.getTime() - then.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);
    
    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    return `${diffDays}d ago`;
  };

  const jobStats = {
    running: recentJobs.filter((j: any) => j.status === "running").length,
    completed: recentJobs.filter((j: any) => j.status === "completed").length,
    failed: recentJobs.filter((j: any) => j.status === "failed").length,
  };

  return (
    <AppLayout>
      <div className="p-6 max-w-7xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
              <RefreshCw className="w-6 h-6" />
              Intelligence Health
            </h1>
            <p className="text-muted-foreground mt-1">
              Monitor data freshness and manage refresh operations
            </p>
          </div>
          <ActionCostTooltip
            jobType="crawl"
            itemCount={Math.max(1, (competitors as any[]).length)}
            title="Refresh everything"
            note="Crawls all competitor websites, social profiles, and news"
            disabled={loadingActions.has("all")}
          >
            <Button 
              onClick={refreshAllData} 
              disabled={loadingActions.has("all")}
              className="gap-2"
              data-testid="refresh-all-button"
            >
              {loadingActions.has("all") ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Zap className="w-4 h-4" />
              )}
              Refresh Everything
            </Button>
          </ActionCostTooltip>
        </div>

        {isGlobalAdmin && queueStatus && (
          <Card data-testid="queue-status-card">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2">
                  {queueStatus.active > 0 || queueStatus.pending > 0 ? (
                    <Loader2 className={cn("w-4 h-4", queueStatus.active > 0 && "animate-spin")} />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-green-500" />
                  )}
                  Job Queue
                  {queueStatus.paused && <Badge variant="destructive" className="ml-2">Paused</Badge>}
                  {queueStatus.active === 0 && queueStatus.pending === 0 && (
                    <Badge variant="outline" className="ml-2 text-green-500 border-green-500/40" data-testid="badge-queue-empty">
                      Empty — all work drained
                    </Badge>
                  )}
                </CardTitle>
                <div className="flex items-center gap-4 text-sm">
                  <span className="flex items-center gap-1" data-testid="text-queue-active">
                    <div className={cn("w-2 h-2 rounded-full", queueStatus.active > 0 ? "bg-blue-500 animate-pulse" : "bg-muted-foreground/30")} />
                    {queueStatus.active} active
                  </span>
                  <span className="flex items-center gap-1 text-muted-foreground" data-testid="text-queue-pending">
                    <Clock className="w-3 h-3" />
                    {queueStatus.pending} waiting
                  </span>
                </div>
              </div>
            </CardHeader>
            {(queueStatus.activeJobs?.length > 0 || queueStatus.pendingJobs?.length > 0) && (
              <CardContent className="pt-0">
                <div className="space-y-1.5">
                  {queueStatus.activeJobs?.map((job: any) => (
                    <div key={job.id} className="flex items-center justify-between text-sm py-1 px-2 bg-blue-500/5 rounded" data-testid={`queue-job-active-${job.id}`}>
                      <div className="flex items-center gap-2">
                        <Loader2 className="w-3 h-3 animate-spin text-blue-500" />
                        <Badge variant="outline" className="text-xs">{job.type}</Badge>
                        <span className="text-muted-foreground truncate max-w-[300px]">{job.label}</span>
                      </div>
                      <span className="text-xs text-muted-foreground">{job.runningSec}s</span>
                    </div>
                  ))}
                  {queueStatus.pendingJobs?.slice(0, 5).map((job: any) => (
                    <div key={job.id} className="flex items-center justify-between text-sm py-1 px-2 rounded" data-testid={`queue-job-pending-${job.id}`}>
                      <div className="flex items-center gap-2">
                        <Clock className="w-3 h-3 text-muted-foreground" />
                        <Badge variant="secondary" className="text-xs">{job.type}</Badge>
                        <span className="text-muted-foreground truncate max-w-[300px]">{job.label}</span>
                      </div>
                      <span className="text-xs text-muted-foreground">waiting {job.waitingSec}s</span>
                    </div>
                  ))}
                  {queueStatus.pendingJobs?.length > 5 && (
                    <div className="text-xs text-muted-foreground text-center py-1">
                      +{queueStatus.pendingJobs.length - 5} more queued
                    </div>
                  )}
                </div>
              </CardContent>
            )}
          </Card>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
          <Card 
            className={cn(
              "cursor-pointer transition-all hover:border-primary/50",
              loadingActions.has("baseline") && "opacity-75"
            )}
            onClick={() => !loadingActions.has("baseline") && refreshCompanyProfile()}
            data-testid="quick-action-baseline"
          >
            <CardContent className="pt-6">
              <div className="flex items-start justify-between">
                <div className="p-2 bg-blue-500/10 rounded-lg">
                  <Building2 className="w-6 h-6 text-blue-500" />
                </div>
                {loadingActions.has("baseline") ? (
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                ) : (
                  <StalenessDot lastUpdated={companyProfile?.lastFullCrawl} />
                )}
              </div>
              <h3 className="font-semibold mt-4">Refresh Baseline</h3>
              <p className="text-sm text-muted-foreground mt-1">
                Your company profile
              </p>
            </CardContent>
          </Card>

          <Card 
            className={cn(
              "cursor-pointer transition-all hover:border-primary/50",
              loadingActions.has("websites") && "opacity-75"
            )}
            onClick={() => !loadingActions.has("websites") && refreshCompetitorWebsites()}
            data-testid="quick-action-websites"
          >
            <CardContent className="pt-6">
              <div className="flex items-start justify-between">
                <div className="p-2 bg-green-500/10 rounded-lg">
                  <Globe className="w-6 h-6 text-green-500" />
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">{competitors.length}</Badge>
                  {loadingActions.has("websites") ? (
                    <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                  ) : (
                    <StalenessDot lastUpdated={getOldestUpdate(competitors, "lastFullCrawl")} />
                  )}
                </div>
              </div>
              <h3 className="font-semibold mt-4">Refresh Websites</h3>
              <p className="text-sm text-muted-foreground mt-1">
                All competitor websites
              </p>
            </CardContent>
          </Card>

          <Card 
            className={cn(
              "cursor-pointer transition-all hover:border-primary/50",
              loadingActions.has("social") && "opacity-75"
            )}
            onClick={() => !loadingActions.has("social") && refreshCompetitorSocial()}
            data-testid="quick-action-social"
          >
            <CardContent className="pt-6">
              <div className="flex items-start justify-between">
                <div className="p-2 bg-purple-500/10 rounded-lg">
                  <Linkedin className="w-6 h-6 text-purple-500" />
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">{competitors.length}</Badge>
                  {loadingActions.has("social") ? (
                    <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                  ) : (
                    <StalenessDot lastUpdated={getOldestUpdate(competitors, "lastSocialCrawl")} />
                  )}
                </div>
              </div>
              <h3 className="font-semibold mt-4">Refresh Social</h3>
              <p className="text-sm text-muted-foreground mt-1">
                LinkedIn profiles
              </p>
            </CardContent>
          </Card>

          <Card
            className={cn(
              "cursor-pointer transition-all hover:border-primary/50",
              loadingActions.has("news") && "opacity-75"
            )}
            onClick={() => !loadingActions.has("news") && refreshNews()}
            data-testid="quick-action-news"
          >
            <CardContent className="pt-6">
              <div className="flex items-start justify-between">
                <div className="p-2 bg-amber-500/10 rounded-lg">
                  <Newspaper className="w-6 h-6 text-amber-500" />
                </div>
                <div className="flex items-center gap-2">
                  {loadingActions.has("news") ? (
                    <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                  ) : null}
                </div>
              </div>
              <h3 className="font-semibold mt-4">Scan News</h3>
              <p className="text-sm text-muted-foreground mt-1">
                News &amp; press mentions
              </p>
            </CardContent>
          </Card>

          <Card className="bg-muted/30">
            <CardContent className="pt-6">
              <div className="flex items-start justify-between">
                <div className="p-2 bg-orange-500/10 rounded-lg">
                  <History className="w-6 h-6 text-orange-500" />
                </div>
                <div className="text-right">
                  <div className="text-2xl font-bold">{activeJobs.count}</div>
                  <div className="text-xs text-muted-foreground">Active</div>
                </div>
              </div>
              <h3 className="font-semibold mt-4">Job Queue</h3>
              <div className="flex items-center gap-3 mt-2 text-sm">
                <span className="flex items-center gap-1 text-green-500">
                  <CheckCircle2 className="w-3 h-3" /> {jobStats.completed}
                </span>
                <span className="flex items-center gap-1 text-red-500">
                  <XCircle className="w-3 h-3" /> {jobStats.failed}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card data-testid="card-artifact-freshness">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Target className="w-4 h-4" />
              Artifact Freshness
            </CardTitle>
            <CardDescription>How current your generated intelligence artifacts are relative to source data</CardDescription>
          </CardHeader>
          <CardContent>
            {(() => {
              const allSourceDates = [
                companyProfile?.lastFullCrawl,
                ...competitors.map((c: any) => c.lastFullCrawl),
                ...competitors.filter((c: any) => c.linkedInUrl).map((c: any) => c.lastSocialCrawl),
                ...competitors.filter((c: any) => c.pricingPageUrl).map((c: any) => c.lastPricingCheck),
              ].filter(Boolean);

              const artifacts = [
                { icon: <BarChart2 className="w-4 h-4" />, label: "Competitive Analysis", date: analysis?.generatedFromDataAsOf || analysis?.createdAt, link: companyWorkspaceHref("analysis") },
                { icon: <FileText className="w-4 h-4" />, label: "Battle Cards", date: battleCards.length > 0 ? new Date(Math.min(...battleCards.map((bc: any) => new Date(bc.generatedFromDataAsOf || bc.lastGeneratedAt || bc.createdAt).getTime()))).toISOString() : null, link: "/app/battlecards" },
                { icon: <Rocket className="w-4 h-4" />, label: "GTM Plan", date: gtmPlan?.generatedFromDataAsOf || gtmPlan?.lastGeneratedAt, link: companyWorkspaceHref("gtm-plan") },
                { icon: <MessageCircle className="w-4 h-4" />, label: "Messaging Framework", date: messagingFramework?.generatedFromDataAsOf || messagingFramework?.lastGeneratedAt, link: companyWorkspaceHref("messaging") },
                { icon: <Brain className="w-4 h-4" />, label: "Intelligence Report", date: latestBriefing?.generatedAt || latestBriefing?.createdAt, link: "/app/briefings?view=market" },
              ];

              const getAgeStatus = (dateStr: string | null | undefined) => {
                if (!dateStr) return null;
                const ageDays = Math.floor((Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24));
                if (ageDays > 30) return { label: `${ageDays} days old`, level: "stale" as const };
                if (ageDays > 14) return { label: `${ageDays} days old`, level: "aging" as const };
                return null;
              };

              return (
                <div className="space-y-3">
                  {artifacts.map((a, idx) => {
                    const freshness = a.date ? checkArtifactFreshness(a.date, allSourceDates) : null;
                    const ageStatus = getAgeStatus(a.date);
                    const isStale = freshness?.isStale || ageStatus?.level === "stale";
                    const isAging = !isStale && ageStatus?.level === "aging";
                    return (
                      <div key={idx} className="flex items-center justify-between py-2 px-3 rounded-lg bg-muted/30 hover:bg-muted/50 transition-colors" data-testid={`artifact-freshness-${idx}`}>
                        <div className="flex items-center gap-3">
                          <div className={cn("p-1.5 rounded", isStale ? "bg-red-500/10 text-red-600" : isAging ? "bg-amber-500/10 text-amber-600" : a.date ? "bg-green-500/10 text-green-600" : "bg-muted text-muted-foreground")}>
                            {a.icon}
                          </div>
                          <div>
                            <div className="text-sm font-medium">{a.label}</div>
                            <div className="text-xs text-muted-foreground">
                              {a.date ? `Generated ${formatShortDate(a.date)}` : "Not yet generated"}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {freshness?.isStale ? (
                            <Badge variant="outline" className="text-xs text-amber-700 border-amber-300 bg-amber-50 dark:text-amber-300 dark:border-amber-700/60 dark:bg-amber-950/60">{freshness.label}</Badge>
                          ) : isStale && ageStatus ? (
                            <Badge variant="outline" className="text-xs text-red-700 border-red-300 bg-red-50 dark:text-red-300 dark:border-red-700/60 dark:bg-red-950/60">Stale ({ageStatus.label})</Badge>
                          ) : isAging && ageStatus ? (
                            <Badge variant="outline" className="text-xs text-amber-700 border-amber-300 bg-amber-50 dark:text-amber-300 dark:border-amber-700/60 dark:bg-amber-950/60">Aging ({ageStatus.label})</Badge>
                          ) : a.date ? (
                            <Badge variant="outline" className="text-xs text-green-700 border-green-300 bg-green-50 dark:text-green-300 dark:border-green-700/60 dark:bg-green-950/60">Current</Badge>
                          ) : (
                            <Badge variant="outline" className="text-xs text-muted-foreground">Pending</Badge>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </CardContent>
        </Card>

        <Tabs defaultValue="active" className="space-y-4">
          <TabsList>
            <TabsTrigger value="active" className="gap-2">
              <Play className="w-4 h-4" />
              Active Jobs
              {activeJobs.count > 0 && (
                <Badge variant="default" className="ml-1">{activeJobs.count}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="history" className="gap-2">
              <History className="w-4 h-4" />
              Job History
            </TabsTrigger>
            <TabsTrigger value="schedule" className="gap-2">
              <Calendar className="w-4 h-4" />
              Scheduled
            </TabsTrigger>
          </TabsList>

          <TabsContent value="active">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg">Active Jobs</CardTitle>
                    <CardDescription>Currently running refresh operations</CardDescription>
                  </div>
                  {isAdmin && activeJobs.active.length > 0 && (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={cancelAllJobs}
                      className="gap-2"
                      data-testid="stop-all-jobs-button"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Stop All
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {activeJobs.active.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    <CheckCircle2 className="w-12 h-12 mx-auto mb-3 opacity-30" />
                    <p className="font-medium">No active jobs</p>
                    <p className="text-sm mt-1">All operations are complete</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {activeJobs.active.map((job: any) => (
                      <div key={job.id} className="p-4 rounded-lg border bg-blue-50/50 dark:bg-blue-950/20 border-blue-200 dark:border-blue-800">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-3">
                            <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
                            <div>
                              <span className="font-medium">{formatJobType(job.type)}</span>
                              {job.target && (
                                <p className="text-sm text-muted-foreground">{job.target}</p>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-sm text-muted-foreground">
                              {formatDuration(job.startedAt, null)}
                            </span>
                            {isAdmin && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cancelJobById(job.id, job.type);
                                }}
                                disabled={cancellingJobs.has(job.id)}
                                className="gap-1.5 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 h-8 px-2"
                                data-testid={`cancel-job-${job.id}`}
                              >
                                {cancellingJobs.has(job.id) ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Square className="w-3.5 h-3.5" />
                                )}
                                Stop
                              </Button>
                            )}
                          </div>
                        </div>
                        <Progress value={50} className="h-2" />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="history">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Job History</CardTitle>
                <CardDescription>Recent refresh operations and their results</CardDescription>
              </CardHeader>
              <CardContent>
                {recentJobs.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    <History className="w-12 h-12 mx-auto mb-3 opacity-30" />
                    <p className="font-medium">No job history</p>
                    <p className="text-sm mt-1">Run a refresh to see history here</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {recentJobs.map((job: any) => {
                      const enrichment = job.jobType === "hubspotSync"
                        ? getHubspotEnrichmentHistorySummary(job.result)
                        : null;
                      return (
                      <div
                        key={job.id}
                        className={cn(
                          "flex items-center justify-between p-3 rounded-lg border",
                          job.status === "running" && "bg-blue-50/50 dark:bg-blue-950/20 border-blue-200 dark:border-blue-800",
                          (job.status === "failed" || enrichment?.status === "failed") && "bg-red-50/50 dark:bg-red-950/20 border-red-200 dark:border-red-800"
                        )}
                      >
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          {getStatusIcon(job.status)}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-sm truncate">{formatJobType(job.jobType)}</span>
                              {getStatusBadge(job.status)}
                            </div>
                            {job.targetName && (
                              <p className="text-xs text-muted-foreground truncate">{job.targetName}</p>
                            )}
                            {job.errorMessage && (
                              <p className="text-xs text-red-500 truncate mt-1">{job.errorMessage}</p>
                            )}
                            {enrichment && (
                              <div
                                className={cn(
                                  "mt-1 text-xs",
                                  enrichment.status === "failed" && "text-red-600 dark:text-red-400",
                                  enrichment.status === "partial" && "text-amber-700 dark:text-amber-400",
                                  enrichment.status === "completed" && "text-muted-foreground",
                                )}
                                data-testid={`hubspot-enrichment-history-${job.id}`}
                              >
                                <p className="font-medium">
                                  {enrichment.headline}
                                  {enrichment.completedAt ? ` · ${new Date(enrichment.completedAt).toLocaleString()}` : ""}
                                </p>
                                <p>{enrichment.details}</p>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0 ml-4">
                          <p className="text-xs text-muted-foreground">
                            {formatDuration(job.startedAt, job.completedAt)}
                          </p>
                          {job.completedAt && (
                            <p className="text-xs text-muted-foreground">
                              {formatTimeAgo(job.completedAt)}
                            </p>
                          )}
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="schedule">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Scheduled Operations</CardTitle>
                <CardDescription>Automatic refresh schedules</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex items-center justify-between p-4 rounded-lg border">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-blue-500/10 rounded-lg">
                        <Globe className="w-5 h-5 text-blue-500" />
                      </div>
                      <div>
                        <p className="font-medium">Website Monitor</p>
                        <p className="text-sm text-muted-foreground">Checks for competitor website changes</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <Badge variant="secondary">Every 6 hours</Badge>
                      <p className="text-xs text-muted-foreground mt-1">Automatic</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-4 rounded-lg border">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-purple-500/10 rounded-lg">
                        <Linkedin className="w-5 h-5 text-purple-500" />
                      </div>
                      <div>
                        <p className="font-medium">Social Monitor</p>
                        <p className="text-sm text-muted-foreground">Updates LinkedIn profiles</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <Badge variant="secondary">Every 12 hours</Badge>
                      <p className="text-xs text-muted-foreground mt-1">Automatic</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-4 rounded-lg border">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-green-500/10 rounded-lg">
                        <Newspaper className="w-5 h-5 text-green-500" />
                      </div>
                      <div>
                        <p className="font-medium">Weekly Digest</p>
                        <p className="text-sm text-muted-foreground">Email summary of competitor activity</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <Badge variant="secondary">Weekly</Badge>
                      <p className="text-xs text-muted-foreground mt-1">Mondays 9am</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}
