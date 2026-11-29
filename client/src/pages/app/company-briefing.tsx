/**
 * Unified Executive Summary ("Briefing Room") — one cross-area, market-scoped
 * AI-synthesized report spanning Research, Strategy, Marketing, and Sales.
 * On-demand generation here; the optional weekly auto-run (plan-gated) is set
 * in Briefings → Schedule & delivery with every other recurring report.
 * Rendered as the "Executive" view of /app/briefings.
 */
import React from "react";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { getTabMarketId, getTabTenantId } from "@/lib/tabContext";
import {
  Sparkles, Loader2, RefreshCw, Globe, Crosshair, Megaphone, Handshake, ListChecks, CalendarClock,
} from "lucide-react";

interface SummarySection {
  key: string;
  title: string;
  body: string;
  highlights?: string[];
}

interface SummaryRun {
  id: string;
  status: "generating" | "completed" | "failed";
  trigger: string;
  error?: string | null;
  createdAt: string;
  completedAt?: string | null;
  summaryData?: { scope?: { marketId: string; companyName: string; marketName: string }; headline: string; sections: SummarySection[] } | null;
}

const SECTION_ICONS: Record<string, React.ElementType> = {
  market_position: Globe,
  where_to_play: Crosshair,
  marketing_execution: Megaphone,
  sales_development: Handshake,
  executive_actions: ListChecks,
};

export default function CompanyBriefingPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const marketId = getTabMarketId();
  const tenantId = getTabTenantId();
  const latestKey = ["/api/executive-summary/latest", tenantId, marketId];
  const scopeHeaders: Record<string, string> = {
    ...(tenantId ? { "X-Active-Tenant-Id": tenantId } : {}),
    ...(marketId ? { "X-Active-Market-Id": marketId } : {}),
  };

  const { data: latest, isLoading, error: loadError } = useQuery<SummaryRun | null>({
    queryKey: latestKey,
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/executive-summary/latest", { credentials: "include", headers: scopeHeaders, signal });
      if (!res.ok) throw new Error("Unable to load this market's briefing");
      return res.json();
    },
    // Poll while a run is in flight so the report appears without a refresh.
    refetchInterval: (query) => (query.state.data?.status === "generating" ? 4000 : false),
  });

  const generate = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/executive-summary/generate", { method: "POST", credentials: "include", headers: scopeHeaders });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to start generation");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/executive-summary/latest"] });
      toast({ title: "Generating", description: "Your executive summary is being prepared — it will appear here shortly." });
    },
    onError: (error: Error) => toast({ title: "Error", description: error.message, variant: "destructive" }),
  });

  const isGenerating = latest?.status === "generating" || generate.isPending;
  const report = latest?.status === "completed" && latest.summaryData?.scope
    && (!marketId || latest.summaryData.scope.marketId === marketId) ? latest.summaryData : null;

  return (
    <AppLayout>
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold flex items-center gap-2">
              <Sparkles className="h-6 w-6 text-primary" /> Executive Briefing
            </h1>
            <p className="text-muted-foreground mt-1">
              Market-specific intelligence, strategy, marketing, and sales.
              {report?.scope && <> — {report.scope.companyName} ({report.scope.marketName})</>}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="sm" asChild>
              <Link href="/app/briefings?view=schedule" data-testid="link-briefing-schedule">
                <CalendarClock className="h-4 w-4 mr-2" /> Schedule &amp; delivery
              </Link>
            </Button>
            <Button onClick={() => generate.mutate()} disabled={isGenerating} data-testid="button-generate-summary">
              {isGenerating ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Generating…</>
              ) : (
                <><RefreshCw className="h-4 w-4 mr-2" /> {report ? "Regenerate" : "Generate summary"}</>
              )}
            </Button>
          </div>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : loadError ? (
          <Card><CardContent className="py-6 text-destructive">{loadError.message}</CardContent></Card>
        ) : latest?.status === "failed" ? (
          <Card className="border-destructive/50">
            <CardHeader>
              <CardTitle className="text-destructive text-base">Last run failed</CardTitle>
              <CardDescription>{latest.error || "Generation failed. Try again."}</CardDescription>
            </CardHeader>
          </Card>
        ) : null}

        {report ? (
          <>
            <Card>
              <CardContent className="pt-6">
                <p className="text-lg font-medium" data-testid="text-headline">{report.headline}</p>
                <p className="text-xs text-muted-foreground mt-2">
                  Generated {latest?.completedAt ? new Date(latest.completedAt).toLocaleString() : ""}
                  {latest?.trigger === "scheduled" && <Badge variant="secondary" className="ml-2">Scheduled</Badge>}
                </p>
              </CardContent>
            </Card>
            {report.sections?.map((section) => {
              const Icon = SECTION_ICONS[section.key] ?? Sparkles;
              const html = DOMPurify.sanitize(marked.parse(section.body || "") as string);
              return (
                <Card key={section.key} data-testid={`card-section-${section.key}`}>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Icon className="h-4 w-4 text-primary" /> {section.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {section.highlights && section.highlights.length > 0 && (
                      <ul className="space-y-1">
                        {section.highlights.map((h, i) => (
                          <li key={i} className="flex items-start gap-2 text-sm">
                            <span className="text-primary mt-0.5">•</span>
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="prose prose-sm dark:prose-invert max-w-none text-muted-foreground" dangerouslySetInnerHTML={{ __html: html }} />
                  </CardContent>
                </Card>
              );
            })}
          </>
        ) : !isLoading && !loadError && !latest ? (
          <Card>
            <CardContent className="py-12 text-center space-y-3">
              <Sparkles className="h-8 w-8 mx-auto text-muted-foreground" />
              <p className="font-medium">No summary generated for this market</p>
              <p className="text-sm text-muted-foreground">
                Generate this market's first executive summary. It pulls together competitive intelligence,
                market segments and opportunities, marketing activity, and sales development into one report.
              </p>
            </CardContent>
          </Card>
        ) : latest?.status === "generating" ? (
          <Card>
            <CardContent className="py-12 text-center space-y-3">
              <Loader2 className="h-8 w-8 mx-auto animate-spin text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Collecting signals across all areas and writing your briefing…</p>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </AppLayout>
  );
}
