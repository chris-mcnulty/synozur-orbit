import { useEffect, useMemo, useRef } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, CheckCircle2, XCircle, Clock, Activity, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { sourcesHref } from "@/lib/sources";

interface Job {
  id: string;
  jobType: string;
  status: "pending" | "running" | "completed" | "failed" | string;
  targetName?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

const JOB_LABELS: Record<string, string> = {
  websiteCrawl: "Website crawl",
  socialMonitor: "Social monitor",
  websiteMonitor: "Website monitor",
  productMonitor: "Product monitor",
  fullRegeneration: "Full regeneration",
};

const jobLabel = (t: string) => JOB_LABELS[t] ?? t;
const isActive = (s: string) => s === "running" || s === "pending";

function statusIcon(status: string) {
  if (status === "running") return <Loader2 className="w-4 h-4 animate-spin text-blue-500" />;
  if (status === "completed") return <CheckCircle2 className="w-4 h-4 text-green-500" />;
  if (status === "failed") return <XCircle className="w-4 h-4 text-destructive" />;
  return <Clock className="w-4 h-4 text-muted-foreground" />;
}

interface ActiveJobsResponse {
  active: { id: string; type: string; target: string | null; startedAt: string | null }[];
  count: number;
}

/** Data a finished job may have changed; refetched when one completes. */
const REFRESHED_BY_JOBS = [
  "/api/competitors",
  "/api/company-profile",
  "/api/analysis",
  "/api/battlecards",
  "/api/baseline/recommendations/gtm_plan",
  "/api/baseline/recommendations/messaging_framework",
  "/api/activity",
];

function useActiveJobs() {
  return useQuery<ActiveJobsResponse>({
    queryKey: ["/api/jobs/active"],
    queryFn: async () => {
      const r = await fetch("/api/jobs/active", { credentials: "include" });
      if (!r.ok) return { active: [], count: 0 };
      return r.json();
    },
    refetchInterval: 8000,
  });
}

function useRecentJobs() {
  return useQuery<Job[]>({
    queryKey: ["/api/jobs/recent"],
    queryFn: async () => {
      const r = await fetch("/api/jobs/recent?limit=10", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
    refetchInterval: 8000,
  });
}

/**
 * The newest ten job runs for this tenant, plus any job still running that
 * isn't among them (an older crawl, or a shared job), so the indicator never
 * shows "nothing running" while work is in flight. Both feeds read the same
 * scheduled_job_runs rows, so ids line up.
 */
function useJobFeed(): Job[] {
  const { data: recent = [] } = useRecentJobs();
  const { data: active } = useActiveJobs();
  return useMemo(() => {
    const known = new Set(recent.map((j) => j.id));
    const stillRunning: Job[] = (active?.active ?? [])
      .filter((a) => !known.has(a.id))
      .map((a) => ({ id: a.id, jobType: a.type, status: "running", targetName: a.target, startedAt: a.startedAt }));
    return [...stillRunning, ...recent];
  }, [recent, active]);
}

/**
 * Toasts the moment a background job finishes, and refetches the data such
 * jobs change (crawls answer 202 and update sources later, so a Refresh in
 * Needs Attention clears once its job is done). Mount exactly once (AppLayout
 * does) — the indicator itself is rendered in both the mobile and desktop
 * headers, so keeping the toast side effect here avoids duplicate toasts.
 * Shares the indicator's query key, so React Query makes one request.
 */
export function useJobCompletionToasts() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const seen = useRef<Map<string, string> | null>(null);
  const seenActive = useRef<Set<string> | null>(null);
  const { data: jobs = [] } = useRecentJobs();
  const { data: active } = useActiveJobs();

  const refreshJobData = () => {
    for (const key of REFRESHED_BY_JOBS) queryClient.invalidateQueries({ queryKey: [key] });
  };

  // A running job outside the recent window finishing just drops out of the
  // active feed; refresh data when that happens too (no toast: status unknown).
  useEffect(() => {
    if (!active) return;
    const prev = seenActive.current;
    const next = new Set(active.active.map((a) => a.id));
    if (prev && Array.from(prev).some((id) => !next.has(id))) refreshJobData();
    seenActive.current = next;
  }, [active]);

  // Notify when a job we last saw as active finishes. Seed the map on first
  // load (ref starts null) so we don't toast jobs that were already done.
  useEffect(() => {
    const prev = seen.current;
    const next = new Map<string, string>();
    for (const j of jobs) next.set(j.id, j.status);
    if (prev) {
      let finished = false;
      for (const j of jobs) {
        if (isActive(prev.get(j.id) ?? "") && !isActive(j.status)) {
          finished = true;
          if (j.status === "completed") {
            toast({ title: `${jobLabel(j.jobType)} finished`, description: j.targetName ?? undefined });
          } else if (j.status === "failed") {
            toast({ title: `${jobLabel(j.jobType)} failed`, description: j.targetName ?? "Open Sources & Freshness to retry.", variant: "destructive" });
          }
        }
      }
      if (finished) refreshJobData();
    }
    seen.current = next;
  }, [jobs, toast]);
}

/**
 * The one background-job indicator in the header (it replaced the separate
 * "active jobs" spinner). Surfaces the work Orbit is doing asynchronously
 * (crawls, monitors, regenerations) so users don't have to keep re-checking.
 * Reads recent history plus every still-running job (useJobFeed).
 */
export function JobActivityIndicator({ className }: { className?: string }) {
  const jobs = useJobFeed();

  const inFlight = jobs.filter((j) => isActive(j.status)).length;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn("relative h-8 w-8 text-muted-foreground hover:text-foreground", className)}
          aria-label={inFlight > 0 ? `${inFlight} background job${inFlight === 1 ? "" : "s"} running` : "Background jobs"}
          data-testid="job-activity-trigger"
        >
          {inFlight > 0 ? <Loader2 className="w-[18px] h-[18px] animate-spin" /> : <Activity size={18} />}
          {inFlight > 0 && (
            <span
              className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-semibold flex items-center justify-center"
              data-testid="job-activity-count"
            >
              {inFlight}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between px-3 py-2.5 border-b">
          <span className="text-sm font-semibold">Background jobs</span>
          {inFlight > 0 && <Badge variant="secondary" className="text-[10px]">{inFlight} running</Badge>}
        </div>
        <div className="max-h-80 overflow-y-auto">
          {jobs.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">No recent jobs.</p>
          ) : (
            jobs.map((j) => (
              <div
                key={j.id}
                className={cn("flex items-center gap-2.5 px-3 py-2 border-b last:border-b-0", isActive(j.status) && "bg-muted/40")}
                data-testid={`job-row-${j.id}`}
              >
                {statusIcon(j.status)}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{jobLabel(j.jobType)}</div>
                  {j.targetName && <div className="text-xs text-muted-foreground truncate">{j.targetName}</div>}
                </div>
                {isActive(j.status) && j.startedAt ? (
                  <span className="text-[10px] text-muted-foreground shrink-0">
                    started {new Date(j.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                  </span>
                ) : j.completedAt ? (
                  <span className="text-[10px] text-muted-foreground shrink-0">
                    {new Date(j.completedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                  </span>
                ) : null}
              </div>
            ))
          )}
        </div>
        <Link
          href={sourcesHref("refresh")}
          className="flex items-center justify-between px-3 py-2.5 border-t text-xs font-medium text-primary hover:bg-muted/40"
          data-testid="job-activity-view-all"
        >
          Refresh &amp; jobs <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </PopoverContent>
    </Popover>
  );
}
