import { Link, useLocation, useSearch } from "wouter";
import { formatDistanceToNow } from "date-fns";
import { Inbox as InboxIcon, CheckCircle2, ArrowRight, Loader2, RefreshCw } from "lucide-react";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ATTENTION_FILTERS,
  ATTENTION_TONE,
  parseAttentionFilter,
  useAttentionQueue,
  type AttentionFilter,
} from "@/hooks/use-attention-queue";

/**
 * Needs Attention: the one attention queue (see useAttentionQueue), with
 * filters saved in ?filter=. The header bell links here; the Research
 * Overview's stale-data card opens it pre-filtered (?filter=stale).
 */
export default function InboxPage() {
  const search = useSearch();
  const [location, navigate] = useLocation();
  const filter = parseAttentionFilter(new URLSearchParams(search).get("filter"));
  const setFilter = (next: AttentionFilter) => {
    const path = location.split("?")[0];
    navigate(next === "all" ? path : `${path}?filter=${next}`, { replace: true });
  };
  const { sections, countByGroup, isLoading } = useAttentionQueue();

  const visible = filter === "all" ? sections : sections.filter((s) => s.group === filter);
  const total = visible.reduce((sum, s) => sum + s.items.length, 0);
  const MAX_ROWS = 6;

  return (
    <AppLayout breadcrumbs={[{ label: "Needs attention" }]}>
      <div className="p-6 max-w-4xl mx-auto space-y-5">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <InboxIcon className="w-6 h-6" /> Needs your attention
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Approvals, failures, stale data, signals and action items from Marketing, Sales and Research, in one queue.
          </p>
        </div>

        {/* Filters over one queue, so toggle buttons (aria-pressed) in a
            labelled group rather than tab semantics. */}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter what needs attention" data-testid="inbox-filters">
          {ATTENTION_FILTERS.map((f) => {
            const active = filter === f.id;
            const count = countByGroup[f.id];
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(f.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  active ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground hover:text-foreground",
                )}
                data-testid={`inbox-filter-${f.id}`}
              >
                {f.label}
                {!isLoading && count > 0 && (
                  <span className={cn("tabular-nums", active ? "opacity-90" : "text-foreground")}>{count}</span>
                )}
              </button>
            );
          })}
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-16" data-testid="inbox-loading">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : total === 0 ? (
          <Card data-testid="inbox-empty">
            <CardContent className="text-center py-16">
              <CheckCircle2 className="w-10 h-10 mx-auto mb-3 text-emerald-500" />
              <p className="text-sm font-medium">You're all caught up</p>
              <p className="text-xs text-muted-foreground mt-1">
                {filter === "all"
                  ? "Nothing is waiting on you right now."
                  : `Nothing under "${ATTENTION_FILTERS.find((f) => f.id === filter)?.label}" right now.`}
              </p>
            </CardContent>
          </Card>
        ) : (
          visible.map((s) => {
            const tone = ATTENTION_TONE[s.tone];
            const shown = s.items.slice(0, MAX_ROWS);
            const rest = s.items.length - shown.length;
            return (
              <Card key={s.key} data-testid={`inbox-section-${s.key}`}>
                <CardContent className="p-0">
                  <div className="flex items-center gap-2 px-4 py-3 border-b">
                    <s.icon className={cn("w-4 h-4", tone.ring)} />
                    <span className="text-sm font-semibold">{s.label}</span>
                    <Badge variant="secondary" className="text-[10px] tabular-nums">{s.items.length}</Badge>
                    <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      <s.areaIcon className="w-3 h-3" /> {s.area}
                    </span>
                  </div>
                  <div className="divide-y divide-border">
                    {shown.map((it) => (
                      <div key={it.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40 transition-colors">
                        <Link
                          href={it.href}
                          className="flex min-w-0 flex-1 items-center gap-3"
                          data-testid={`inbox-item-${it.id}`}
                        >
                          <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", tone.dot)} />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm truncate">{it.title}</div>
                            {it.subtitle && <div className="text-xs text-muted-foreground truncate">{it.subtitle}</div>}
                          </div>
                          {it.when && (
                            <span className="text-[10px] text-muted-foreground shrink-0">
                              {formatDistanceToNow(new Date(it.when), { addSuffix: true })}
                            </span>
                          )}
                          {!it.action && <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
                        </Link>
                        {it.action && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="gap-1 h-7 text-xs shrink-0"
                            onClick={it.action.onClick}
                            disabled={it.action.busy}
                            data-testid={`inbox-action-${it.id}`}
                          >
                            {it.action.busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                            {it.action.label}
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                  {rest > 0 && (
                    <Link
                      href={s.viewAllHref}
                      className="flex items-center justify-center gap-1 px-4 py-2.5 border-t text-xs font-medium text-primary hover:bg-muted/40"
                    >
                      View {rest} more in {s.area} <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </CardContent>
              </Card>
            );
          })
        )}
      </div>
    </AppLayout>
  );
}
