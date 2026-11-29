import React from "react";
import { useStaleIntelligence } from "@/hooks/use-stale-intelligence";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RefreshCw, AlertTriangle, Globe, Linkedin, Building2, Swords, BarChart2, Rocket, MessageCircle, FileText, ChevronRight, Loader2 } from "lucide-react";
import { Link } from "wouter";

interface NeedsAttentionCardProps {
  className?: string;
}

/**
 * Research Overview card listing stale sources and outdated artifacts.
 * Shares its data with the Needs Attention page (useStaleIntelligence), which
 * is the single attention queue — "View all" opens it filtered to stale data.
 */
export function NeedsAttentionCard({ className }: NeedsAttentionCardProps) {
  const { items: suggestions, sources: sourceIssues, artifacts: artifactIssues, refresh: handleRefresh, refreshingIds } = useStaleIntelligence();

  const getIcon = (category: string) => {
    switch (category) {
      case "baseline": return <Building2 className="w-3.5 h-3.5" />;
      case "competitor": return <Globe className="w-3.5 h-3.5" />;
      case "social": return <Linkedin className="w-3.5 h-3.5" />;
      case "analysis": return <BarChart2 className="w-3.5 h-3.5" />;
      case "battlecard": return <Swords className="w-3.5 h-3.5" />;
      case "gtm": return <Rocket className="w-3.5 h-3.5" />;
      case "messaging": return <MessageCircle className="w-3.5 h-3.5" />;
      default: return <AlertTriangle className="w-3.5 h-3.5" />;
    }
  };

  if (suggestions.length === 0) return null;

  return (
    <Card className={`border-amber-200 dark:border-amber-800/50 bg-amber-50/30 dark:bg-amber-950/10 ${className}`} data-testid="card-needs-attention">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            Stale data
            <Badge variant="secondary" className="text-xs">{suggestions.length}</Badge>
          </CardTitle>
          <Link href="/app/inbox?filter=stale">
            <Button variant="ghost" size="sm" className="text-xs h-7" data-testid="link-intelligence-health">
              View All <ChevronRight className="w-3.5 h-3.5 ml-1" />
            </Button>
          </Link>
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-2">
        {sourceIssues.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Stale Sources</p>
            {sourceIssues.slice(0, 3).map(suggestion => (
              <div key={suggestion.id} className="flex items-center justify-between gap-2 py-1.5 px-2 rounded-md bg-background/60" data-testid={`attention-item-${suggestion.id}`}>
                <div className="flex items-center gap-2 min-w-0">
                  <div className="p-1 rounded bg-amber-500/10 text-amber-600 shrink-0">{getIcon(suggestion.category)}</div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{suggestion.name}</p>
                    <p className="text-xs text-muted-foreground">{suggestion.message}</p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="gap-1 h-7 text-xs shrink-0"
                  onClick={() => handleRefresh(suggestion)}
                  disabled={refreshingIds.has(suggestion.id)}
                  data-testid={`btn-refresh-${suggestion.id}`}
                >
                  {refreshingIds.has(suggestion.id) ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                  Refresh
                </Button>
              </div>
            ))}
            {sourceIssues.length > 3 && (
              <p className="text-xs text-muted-foreground pl-2">+{sourceIssues.length - 3} more stale sources</p>
            )}
          </div>
        )}
        {artifactIssues.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Outdated Artifacts</p>
            {artifactIssues.slice(0, 3).map(suggestion => (
              <div key={suggestion.id} className="flex items-center justify-between gap-2 py-1.5 px-2 rounded-md bg-background/60" data-testid={`attention-item-${suggestion.id}`}>
                <div className="flex items-center gap-2 min-w-0">
                  <div className="p-1 rounded bg-amber-500/10 text-amber-600 shrink-0">{getIcon(suggestion.category)}</div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{suggestion.name}</p>
                    <p className="text-xs text-muted-foreground">{suggestion.message}</p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="gap-1 h-7 text-xs shrink-0"
                  onClick={() => handleRefresh(suggestion)}
                  disabled={refreshingIds.has(suggestion.id)}
                  data-testid={`btn-rebuild-${suggestion.id}`}
                >
                  {refreshingIds.has(suggestion.id) ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                  Rebuild
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
