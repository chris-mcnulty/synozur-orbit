import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2, AlertTriangle, CalendarClock, Eye, Megaphone, Handshake, Telescope,
  Database, Sparkles, Lightbulb,
} from "lucide-react";
import { getTabMarketId } from "@/lib/tabContext";
import { useUser } from "@/lib/userContext";
import { useStaleIntelligence, type StaleItem } from "@/hooks/use-stale-intelligence";
import { useFeatureFlagWithLoading } from "@/hooks/useFeatureFlag";
import { sourcesHref } from "@/lib/sources";

/**
 * The one attention queue: approvals, failures, stale data, high-impact
 * signals and action items that need someone, gathered from every area.
 * The Needs Attention page lists it; Home shows its counts. Both read this
 * hook, so the numbers on Home always match the page.
 */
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

export type AttentionFilter = "all" | "approvals" | "failures" | "stale" | "signals" | "actions";

export const ATTENTION_FILTERS: { id: AttentionFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "approvals", label: "Approvals" },
  { id: "failures", label: "Failures" },
  { id: "stale", label: "Stale data" },
  { id: "signals", label: "Signals" },
  { id: "actions", label: "Action items" },
];

export function parseAttentionFilter(value: string | null): AttentionFilter {
  return ATTENTION_FILTERS.some((f) => f.id === value) ? (value as AttentionFilter) : "all";
}

export type AttentionTone = "amber" | "red" | "sky";
export interface AttentionItem {
  id: string; title: string; subtitle?: string; href: string; when?: string | null;
  /** Inline action (e.g. Refresh) shown at the end of the row instead of the arrow. */
  action?: { label: string; busy: boolean; onClick: () => void };
}
export interface AttentionSection {
  key: string; group: Exclude<AttentionFilter, "all">; label: string; icon: typeof CheckCircle2;
  area: string; areaIcon: typeof Megaphone; tone: AttentionTone; items: AttentionItem[]; viewAllHref: string;
}

export const ATTENTION_TONE: Record<AttentionTone, { dot: string; ring: string }> = {
  amber: { dot: "bg-amber-500", ring: "text-amber-600 dark:text-amber-400" },
  red: { dot: "bg-destructive", ring: "text-destructive" },
  sky: { dot: "bg-sky-500", ring: "text-sky-600 dark:text-sky-400" },
};

export function useAttentionQueue() {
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

  const sections = useMemo<AttentionSection[]>(() => {
    const postHref = (p: CalendarPost, fallback: string) =>
      p.campaignId ? `/app/marketing/campaigns/${p.campaignId}#posts` : fallback;

    const drafts = posts.filter((p) => p.status === "draft");
    const failed = posts.filter((p) => p.status === "publish_failed" || p.publishError);
    const unscheduled = posts.filter((p) => p.status === "approved" && !p.scheduledDate && p.deliveryMode !== "csv");
    const highSignals = activity.filter((a) => a.impact === "High");
    // Action items that need someone now. Items assigned to me or starred are
    // real commitments; high-impact suggestions nobody has accepted or assigned
    // are listed separately so they are never presented as assigned work.
    // The full list (and its filters) lives on Action Items.
    const openActions = actionItems.filter((i) => i.status !== "dismissed" && i.status !== "hidden" && i.status !== "accepted");
    const isMine = (i: ActionItemRow) => !!user?.id && i.assignedTo === user.id;
    const myActions = openActions.filter((i) => isMine(i) || i.isPriority);
    const suggestedActions = openActions.filter((i) => !isMine(i) && !i.isPriority && !i.assignedTo && i.impact === "High");

    const staleRow = (s: StaleItem): AttentionItem => ({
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

    const out: AttentionSection[] = [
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
        area: "Research", areaIcon: Telescope, tone: "amber", viewAllHref: sourcesHref("refresh"),
        items: stale.sources.map(staleRow),
      },
      {
        key: "stale-artifacts", group: "stale", label: "Outdated generated artifacts", icon: Sparkles,
        area: "Research", areaIcon: Telescope, tone: "amber", viewAllHref: sourcesHref("refresh"),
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
        key: "action-items", group: "actions", label: "Action items assigned to you or starred", icon: Lightbulb,
        area: "Research", areaIcon: Telescope, tone: "sky", viewAllHref: "/app/action-items",
        items: myActions.map((i) => ({
          id: i.id,
          title: i.title,
          subtitle: [isMine(i) ? "Assigned to you" : "Starred", i.source, i.productName].filter(Boolean).join(" · "),
          href: `/app/action-items?id=${encodeURIComponent(i.id)}`,
          when: i.createdAt,
        })),
      },
      {
        key: "suggested-actions", group: "actions", label: "Suggested action items to review (not assigned)", icon: Lightbulb,
        area: "Research", areaIcon: Telescope, tone: "sky", viewAllHref: "/app/action-items",
        items: suggestedActions.map((i) => ({
          id: i.id,
          title: i.title,
          subtitle: ["Suggestion · high impact · accept, assign or dismiss", i.productName].filter(Boolean).join(" · "),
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

  return { sections, countByGroup, isLoading, stale };
}
