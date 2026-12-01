import { useMemo } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import {
  Inbox as InboxIcon, CheckCircle2, AlertTriangle, CalendarClock, Eye,
  Megaphone, Handshake, Telescope, ArrowRight, Loader2, RefreshCw, Database,
  Sparkles, Lightbulb,
} from "lucide-react";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getTabMarketId } from "@/lib/tabContext";
import { useUser } from "@/lib/userContext";
import { useStaleIntelligence, type StaleItem } from "@/hooks/use-stale-intelligence";
import { useFeatureFlagWithLoading } from "@/hooks/useFeatureFlag";

interface CalendarPost {
  id: string; status: string; scheduledDate: string | null; publishedAt: string | null;
  deliveryMode: string | null; publishError: string | null; platform: string;
  preview: string; campaignId: string | null; campaignName: string | null;
}
interface ActivityItem {
  id: string; impact?: string; competitorId?: string | null; competitorName?: string | null;
  summary?: string; description?: string; type?: string; createdAt?: string;
}
interface OutreachPending {
  prospectId: string;
  id: string; campaignId: string | null; channel: string; subject: string | null;
  createdAt: string | null; prospectName: string | null; companyName: string | null; campaignName: string | null;
}
interface ActionItemRow {
  id: string; type: string; title: string; area: string; impact: string; status: string;
  isPriority: boolean; source: string; productName: string | null; assignedTo: string | null; createdAt: string | null;
}

/**
 * The one attention queue. Approvals, failures, stale data, high-impact
 * signals and action items that need someone, gathered from every area.
 * The header bell links here; the Research Overview's stale-data card opens
 * it pre-filtered (?filter=stale).
 */
export type AttentionFilter = "all" | "approvals" | "failures" | "stale" | "signals" | "actions";

const FILTERS: { id: AttentionFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "approvals", label: "Approvals" },
  { id: "failures", label: "Failures" },
  { id: "stale", label: "Stale data" },
  { id: "signals", label: "Signals" },
  { id: "actions", label: "Action items" },
];

function parseFilter(value: string | null): AttentionFilter {
  return FILTERS.some((f) => f.id === value) ? (value as AttentionFilter) : "all";
}

type Tone = "amber" | "red" | "sky";
interface Item {
  id: string; title: string; subtitle?: string; href: string; when?: string | null;
  /** Inline action (e.g. Refresh) shown at the end of the row instead of the arrow. */
  action?: { label: string; busy: boolean; onClick: () => void };
}
interface Section {
  key: string; group: Exclude<AttentionFilter, "all">; label: string; icon: typeof InboxIcon;
  area: string; areaIcon: typeof Megaphone; tone: Tone; items: Item[]; viewAllHref: string;
}

const TONE: Record<Tone, { dot: string; ring: string }> = {
  amber: { dot: "bg-amber-500", ring: "text-amber-600 dark:text-amber-400" },
  red: { dot: "bg-destructive", ring: "text-destructive" },
  sky: { dot: "bg-sky-500", ring: "text-sky-600 dark:text-sky-400" },
};

export default function InboxPage() {
  const search = useSearch();
  const [location, navigate] = useLocation();
  const filter = parseFilter(new URLSearchParams(search).get("filter"));
  const setFilter = (next: AttentionFilter) => {
    const path = location.split("?")[0];
    navigate(next === "all" ? path : `${path}?filter=${next}`, { replace: true });
  };
  const { user } = useUser();
  const stale = useStaleIntelligence();

  // Only query areas this plan includes, once that's known: a gated request
  // returns 403 upgradeRequired, which the global fetch interceptor turns into
  // an upgrade modal just for opening the queue.
  const postsFlag = useFeatureFlagWithLoading("socialPosts");
  const outreachFlag = useFeatureFlagWithLoading("salesOutreachCampaigns");
  const canPosts = !postsFlag.isLoading && postsFlag.enabled;
  const canOutreach = !outreachFlag.isLoading && outreachFlag.enabled;

  const { data: posts = [], isLoading: postsLoading } = useQuery<CalendarPost[]>({
    queryKey: ["/api/generated-posts/calendar", getTabMarketId(), "inbox"],
    queryFn: async () => {
      const from = new Date(); from.setDate(from.getDate() - 7);
      const to = new Date(); to.setDate(to.getDate() + 90);
      const p = new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), includeUnscheduled: "true" });
      const r = await fetch(`/api/generated-posts/calendar?${p}`, { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: canPosts,
  });
  const { data: activity = [], isLoading: actLoading } = useQuery<ActivityItem[]>({
    queryKey: ["/api/activity", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/activity", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
  });
  const { data: outreach = [], isLoading: outLoading } = useQuery<OutreachPending[]>({
    queryKey: ["/api/sales-outreach/pending-approvals", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/sales-outreach/pending-approvals", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: canOutreach,
  });
  // Same key as the Action Items page, so the two share one cached fetch.
  const { data: actionItems = [], isLoading: actionsLoading } = useQuery<ActionItemRow[]>({
    queryKey: ["/api/action-items", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/action-items", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
  });

  const isLoading = postsFlag.isLoading || outreachFlag.isLoading
    || postsLoading || actLoading || outLoading || actionsLoading || stale.isLoading;

  const sections = useMemo<Section[]>(() => {
    const postHref = (p: CalendarPost, fallback: string) =>
      p.campaignId ? `/app/marketing/campaigns/${p.campaignId}#posts` : fallback;

    const drafts = posts.filter((p) => p.status === "draft");
    const failed = posts.filter((p) => p.status === "publish_failed" || p.publishError);
    const unscheduled = posts.filter((p) => p.status === "approved" && !p.scheduledDate && p.deliveryMode !== "csv");
    const highSignals = activity.filter((a) => a.impact === "High");
    // Action items that plausibly need someone now: assigned to me, starred,
    // or high impact. The full list (and its filters) lives on Action Items.
    const urgentActions = actionItems.filter((i) =>
      i.status !== "dismissed" && i.status !== "hidden" && i.status !== "accepted" &&
      ((user?.id && i.assignedTo === user.id) || i.isPriority || i.impact === "High"),
    );

    const staleRow = (s: StaleItem): Item => ({
      id: s.id,
      title: s.name,
      subtitle: s.message,
      href: s.href,
      action: {
        label: s.type === "artifact" ? "Rebuild" : "Refresh",
        busy: stale.refreshingIds.has(s.id),
        onClick: () => stale.refresh(s),
      },
    });

    const out: Section[] = [
      {
        key: "post-approvals", group: "approvals", label: "Posts awaiting approval", icon: CheckCircle2,
        area: "Marketing", areaIcon: Megaphone, tone: "amber", viewAllHref: "/app/marketing/schedule?view=board",
        items: drafts.map((p) => ({
          id: p.id,
          title: p.preview || "Untitled post",
          subtitle: `${p.platform}${p.campaignName ? ` · ${p.campaignName}` : ""}`,
          href: postHref(p, "/app/marketing/schedule?view=board"),
        })),
      },
      {
        key: "outreach-approvals", group: "approvals", label: "Outreach drafts awaiting approval", icon: CheckCircle2,
        area: "Sales", areaIcon: Handshake, tone: "amber", viewAllHref: "/app/sales/outreach",
        items: outreach.map((t) => ({
          id: t.id,
          title: t.subject || `${t.channel} message`,
          subtitle: [t.prospectName, t.companyName, t.campaignName].filter(Boolean).join(" · "),
          href: t.campaignId ? `/app/sales/outreach/${t.campaignId}?prospect=${encodeURIComponent(t.prospectId)}&draft=${encodeURIComponent(t.id)}` : "/app/sales/outreach",
          when: t.createdAt,
        })),
      },
      {
        key: "failed", group: "failures", label: "Posts that failed to publish", icon: AlertTriangle,
        area: "Marketing", areaIcon: Megaphone, tone: "red", viewAllHref: "/app/marketing/schedule?view=queue",
        items: failed.map((p) => ({
          id: p.id,
          title: p.preview || "Untitled post",
          subtitle: p.publishError || `${p.platform}${p.campaignName ? ` · ${p.campaignName}` : ""}`,
          href: postHref(p, "/app/marketing/schedule?view=queue"),
        })),
      },
      {
        key: "unscheduled", group: "approvals", label: "Approved posts not yet scheduled", icon: CalendarClock,
        area: "Marketing", areaIcon: Megaphone, tone: "sky", viewAllHref: "/app/marketing/schedule?view=queue",
        items: unscheduled.map((p) => ({
          id: p.id,
          title: p.preview || "Untitled post",
          subtitle: `${p.platform}${p.campaignName ? ` · ${p.campaignName}` : ""}`,
          href: postHref(p, "/app/marketing/schedule?view=queue"),
        })),
      },
      {
        key: "stale-sources", group: "stale", label: "Stale sources", icon: Database,
        area: "Research", areaIcon: Telescope, tone: "amber", viewAllHref: "/app/refresh-center",
        items: stale.sources.map(staleRow),
      },
      {
        key: "stale-artifacts", group: "stale", label: "Outdated generated artifacts", icon: Sparkles,
        area: "Research", areaIcon: Telescope, tone: "amber", viewAllHref: "/app/refresh-center",
        items: stale.artifacts.map(staleRow),
      },
      {
        key: "signals", group: "signals", label: "High-impact competitive signals", icon: Eye,
        area: "Research", areaIcon: Telescope, tone: "sky", viewAllHref: "/app/activity",
        items: highSignals.map((a) => ({
          id: a.id,
          title: a.summary || a.description || a.type?.replace(/_/g, " ") || "Signal",
          subtitle: a.competitorName || "Market",
          href: a.competitorId ? `/app/competitors/${a.competitorId}` : "/app/activity",
          when: a.createdAt,
        })),
      },
      {
        key: "action-items", group: "actions", label: "Action items assigned to you, starred, or high impact", icon: Lightbulb,
        area: "Research", areaIcon: Telescope, tone: "sky", viewAllHref: "/app/action-items",
        items: urgentActions.map((i) => ({
          id: i.id,
          title: i.title,
          subtitle: [
            user?.id && i.assignedTo === user.id ? "Assigned to you" : i.isPriority ? "Starred" : `${i.impact} impact`,
            i.source,
            i.productName,
          ].filter(Boolean).join(" · "),
          href: `/app/action-items?id=${encodeURIComponent(i.id)}`,
          when: i.createdAt,
        })),
      },
    ];
    return out.filter((s) => s.items.length > 0);
  }, [posts, activity, outreach, actionItems, user?.id, stale.sources, stale.artifacts, stale.refreshingIds, stale.refresh]);

  const countByGroup = useMemo(() => {
    const counts: Record<AttentionFilter, number> = { all: 0, approvals: 0, failures: 0, stale: 0, signals: 0, actions: 0 };
    for (const s of sections) {
      counts[s.group] += s.items.length;
      counts.all += s.items.length;
    }
    return counts;
  }, [sections]);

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
          {FILTERS.map((f) => {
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
                  : `Nothing under "${FILTERS.find((f) => f.id === filter)?.label}" right now.`}
              </p>
            </CardContent>
          </Card>
        ) : (
          visible.map((s) => {
            const tone = TONE[s.tone];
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
