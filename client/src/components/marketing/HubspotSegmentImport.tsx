import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, ChevronRight, RefreshCw, Search, Users } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { contactManagementRequest, getContactManagementScope } from "@/lib/contact-management-request";
import { subscribeTabContext } from "@/lib/tabContext";
import { useUser } from "@/lib/userContext";
import { Link } from "wouter";

type ImportMode = "mirror" | "copy";
type Job = {
  id: string; listId: string; listName: string; mode: ImportMode; name?: string;
  status: "queued" | "running" | "completed" | "failed"; segmentId: string | null;
  created: number; updated: number; skipped: number; failed: number; processed: number;
  total: number; error: string | null;
};
type Source = { listId: string; name: string; memberCount: number };
type Segment = { id: string; name: string; hubspotListId?: string | null; hubspotListName?: string | null; lastHubspotSyncAt?: number | string | null };
type ImportDraft = { scope: string; source: Source; mode: ImportMode; name: string; description: string; requestKey: string };

function pendingDraftKey(scope: string) {
  // Request execution uses the epoch; intentional recovery uses the same
  // tenant/market even after returning to it or reloading this browser tab.
  return `orbit:hubspot-segment-import:${scope.slice(0, scope.lastIndexOf(":"))}`;
}

function readPendingDraft(scope: string): ImportDraft | null {
  try {
    const raw = sessionStorage.getItem(pendingDraftKey(scope));
    if (!raw) return null;
    const draft = JSON.parse(raw) as ImportDraft;
    return pendingDraftKey(draft.scope) === pendingDraftKey(scope) && draft.requestKey ? { ...draft, scope } : null;
  } catch { return null; }
}

function writePendingDraft(draft: ImportDraft) {
  try { sessionStorage.setItem(pendingDraftKey(draft.scope), JSON.stringify(draft)); } catch { /* Best-effort browser recovery. */ }
}

function clearPendingDraft(scope: string) {
  try { sessionStorage.removeItem(pendingDraftKey(scope)); } catch { /* Best-effort browser recovery. */ }
}

function newRequestKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, char => {
      const random = Math.random() * 16 | 0;
      return (char === "x" ? random : (random & 3 | 8)).toString(16);
    });
}

function displayDate(value?: number | string | null) {
  if (!value) return "Not synced yet";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not synced yet" : date.toLocaleString();
}

/** HubSpot segment import and mirror resync controls. Scope is captured when the dialog opens. */
export default function HubspotSegmentImport({
  segment,
  onAudienceSelected,
}: {
  segment?: Segment;
  onAudienceSelected?: (id: string) => void;
}) {
  const { user } = useUser();
  const queryClient = useQueryClient();
  const role = String(user?.role ?? "").toLowerCase().replace(/[\s_-]/g, "");
  const canWrite = ["domainadmin", "globaladmin"].includes(role);
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState(() => getContactManagementScope());
  const [step, setStep] = useState<"choose" | "review">("choose");
  const [mode, setMode] = useState<ImportMode>("mirror");
  const [source, setSource] = useState<Source | null>(null);
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [requestKey, setRequestKey] = useState("");
  const [actionError, setActionError] = useState("");
  const [failedAttempt, setFailedAttempt] = useState(false);
  const [pollingJobs, setPollingJobs] = useState(false);
  const [submitPending, setSubmitPending] = useState(false);
  const [resyncPending, setResyncPending] = useState(false);
  const [retryingJobs, setRetryingJobs] = useState<string[]>([]);
  const [resolvedJob, setResolvedJob] = useState<Job | null>(null);
  const priorStatuses = useRef(new Map<string, Job["status"]>());
  const initiatedJobs = useRef(new Set<string>());

  useEffect(() => subscribeTabContext(() => {
    const current = getContactManagementScope();
    if (current !== scope) {
      setOpen(false);
      setScope(current);
      setStep("choose");
      setSource(null);
      setSearch("");
      setName("");
      setDescription("");
      setRequestKey("");
      setActionError("");
      setFailedAttempt(false);
      setPollingJobs(false);
      setSubmitPending(false);
      setResyncPending(false);
      setRetryingJobs([]);
      setResolvedJob(null);
      priorStatuses.current.clear();
      initiatedJobs.current.clear();
    }
  }), [scope]);

  const start = () => {
    const captured = getContactManagementScope();
    setScope(captured);
    const pendingDraft = readPendingDraft(captured);
    setResolvedJob(null);
    setStep(pendingDraft ? "review" : "choose");
    setSource(pendingDraft?.source ?? null);
    setMode(pendingDraft?.mode ?? "mirror");
    setName(pendingDraft?.name ?? "");
    setDescription(pendingDraft?.description ?? "");
    setRequestKey(pendingDraft?.requestKey ?? "");
    setSearch("");
    setActionError(pendingDraft ? "An earlier request may have reached Orbit. Retry this exact import to recover its result; its request key is preserved." : "");
    setFailedAttempt(!!pendingDraft);
    setOpen(true);
  };
  const scoped = !!scope && scope === getContactManagementScope();
  const sourcesQuery = useQuery<{ connected: boolean; lists: Source[]; error?: string }>({
    queryKey: ["/api/marketing-segments/hubspot/sources", scope],
    queryFn: () => contactManagementRequest(scope, "/api/marketing-segments/hubspot/sources"),
    enabled: open && scoped,
  });
  const jobsQuery = useQuery<Job[] | { jobs: Job[] }>({
    queryKey: ["/api/marketing-segments/hubspot/imports", scope],
    queryFn: () => contactManagementRequest(scope, "/api/marketing-segments/hubspot/imports"),
    enabled: scoped && (open || !!segment || pollingJobs),
    refetchInterval: query => {
      const payload = query.state.data;
      const jobs = Array.isArray(payload) ? payload : payload?.jobs ?? [];
      return jobs.some(job => job.status === "queued" || job.status === "running") ? 2500 : false;
    },
  });
  const listedJobs = useMemo(() => Array.isArray(jobsQuery.data) ? jobsQuery.data : jobsQuery.data?.jobs ?? [], [jobsQuery.data]);
  const running = listedJobs.some(job => job.status === "queued" || job.status === "running");
  useEffect(() => setPollingJobs(running), [running]);
  const liveJobQueries = useQueries({ queries: listedJobs.filter(job => job.status === "queued" || job.status === "running").map(job => ({
    queryKey: ["/api/marketing-segments/hubspot/imports", scope, job.id],
    queryFn: () => contactManagementRequest(scope, `/api/marketing-segments/hubspot/imports/${encodeURIComponent(job.id)}`) as Promise<Job>,
    refetchInterval: 2500,
    enabled: scoped && (open || !!segment || running),
  })) });
  const jobs = useMemo(() => listedJobs.map(job => liveJobQueries.find(query => query.data?.id === job.id)?.data ?? job), [listedJobs, liveJobQueries]);
  const jobPollingError = jobsQuery.isError || liveJobQueries.some(query => query.isError);
  const visibleSources = (sourcesQuery.data?.lists ?? []).filter(item => item.name.toLowerCase().includes(search.trim().toLowerCase()));
  useEffect(() => {
    if (!scoped) {
      priorStatuses.current.clear();
      return;
    }
    for (const job of jobs) {
      const previous = priorStatuses.current.get(job.id);
      if (job.status === "completed" && (previous === "queued" || previous === "running")) void refreshAudiences(job, initiatedJobs.current.has(job.id));
      priorStatuses.current.set(job.id, job.status);
    }
  }, [jobs, scope]);

  const refreshAudiences = async (job: Job, navigate = true) => {
    if (getContactManagementScope() !== scope || !job.segmentId) return;
    await queryClient.invalidateQueries({ queryKey: ["/api/marketing-segments"] });
    await queryClient.invalidateQueries({ queryKey: ["/api/marketing-contacts"] });
    if (getContactManagementScope() !== scope) return;
    if (navigate) onAudienceSelected?.(job.segmentId);
  };

  const upsertJob = (job: Job) => {
    initiatedJobs.current.add(job.id);
    queryClient.setQueryData<Job[] | { jobs: Job[] }>(["/api/marketing-segments/hubspot/imports", scope], old => {
      const prior = Array.isArray(old) ? old : old?.jobs ?? [];
      const next = [job, ...prior.filter(item => item.id !== job.id)];
      return Array.isArray(old) ? next : { jobs: next };
    });
  };

  const submitImport = async () => {
    if (!source || !requestKey || !scoped || !canWrite || submitPending) return;
    const draft: ImportDraft = { scope, source, mode, name: name.trim(), description: description.trim(), requestKey };
    writePendingDraft(draft);
    setSubmitPending(true);
    setActionError("");
    try {
      const job = await contactManagementRequest(scope, "/api/marketing-segments/hubspot/imports", "POST", {
        listId: draft.source.listId, mode: draft.mode, ...(draft.mode === "copy" ? { name: draft.name, description: draft.description || undefined } : {}),
        requestKey: draft.requestKey,
      }) as Job;
      if (getContactManagementScope() !== scope) return;
      clearPendingDraft(scope);
      setFailedAttempt(false);
      setRequestKey("");
      setResolvedJob(job);
      upsertJob(job);
      if (job.status === "completed") await refreshAudiences(job);
      setOpen(false);
    } catch (error) {
      if (getContactManagementScope() === scope) {
        const rejectedBeforeCreation = [400, 404, 422].includes((error as { status?: number })?.status ?? 0);
        setFailedAttempt(!rejectedBeforeCreation);
        if (rejectedBeforeCreation) {
          clearPendingDraft(scope);
          setStep("choose");
        }
        setActionError(error instanceof Error ? error.message : "Import could not be started. Retry safely.");
      }
      // Keep requestKey: a network failure may have reached the server.
    } finally {
      if (getContactManagementScope() === scope) setSubmitPending(false);
    }
  };

  const retryJob = async (job: Job) => {
    const captured = scope;
    if (getContactManagementScope() !== captured || retryingJobs.includes(job.id)) return;
    setRetryingJobs(current => [...current, job.id]);
    try {
      const updated = await contactManagementRequest(captured, `/api/marketing-segments/hubspot/imports/${encodeURIComponent(job.id)}/retry`, "POST") as Job;
      if (getContactManagementScope() !== captured) return;
      upsertJob(updated);
      await jobsQuery.refetch();
      if (updated.status === "completed") await refreshAudiences(updated);
    } catch (error) {
      if (getContactManagementScope() === captured) setActionError(error instanceof Error ? error.message : "Retry failed.");
    } finally {
      if (getContactManagementScope() === captured) setRetryingJobs(current => current.filter(id => id !== job.id));
    }
  };

  const resync = async () => {
    if (!segment?.id || !scoped || !canWrite || resyncPending) return;
    const captured = getContactManagementScope();
    setResyncPending(true);
    setActionError("");
    try {
      const job = await contactManagementRequest(captured, `/api/marketing-segments/${encodeURIComponent(segment.id)}/hubspot-import`, "POST") as Job;
      if (getContactManagementScope() !== captured) return;
      upsertJob(job);
      await jobsQuery.refetch();
      if (job.status === "completed") await refreshAudiences(job);
    } catch (error) {
      if (getContactManagementScope() === captured) setActionError(error instanceof Error ? error.message : "Resync could not be started.");
    } finally {
      if (getContactManagementScope() === captured) setResyncPending(false);
    }
  };

  if (segment) {
    const segmentJobs = jobs.filter(job => job.segmentId === segment.id || (job.mode === "mirror" && !!segment.hubspotListId && job.listId === segment.hubspotListId));
    const segmentResyncRunning = segmentJobs.some(job => job.mode === "mirror" && (job.status === "queued" || job.status === "running"));
    return <div className="flex flex-col items-start gap-2 sm:items-end">
    <Badge variant="secondary">Mirrored from HubSpot · read-only</Badge>
    <p className="text-xs text-muted-foreground">Manage this audience in HubSpot.</p>
    <p className="text-xs text-muted-foreground">{segment.hubspotListName || segment.name} · List ID {segment.hubspotListId || "—"} · last successful sync {displayDate(segment.lastHubspotSyncAt)}</p>
    <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">Refresh is manual or performed before a send; membership does not sync continuously.</p>
    {canWrite && <Button size="sm" variant="outline" onClick={resync} disabled={!scoped || resyncPending || segmentResyncRunning}><RefreshCw className={`mr-2 h-3.5 w-3.5 ${resyncPending || segmentResyncRunning ? "animate-spin" : ""}`} />{resyncPending ? "Starting resync…" : segmentResyncRunning ? "Sync in progress" : "Re-sync now"}</Button>}
    {actionError && <p role="alert" className="max-w-xs text-xs text-destructive">{actionError}</p>}
    {jobPollingError && <JobPollingAlert onRetry={() => { void jobsQuery.refetch(); void Promise.all(liveJobQueries.map(query => query.refetch())); }} />}
    <RecentJobs jobs={segmentJobs} canWrite={canWrite} onRetry={retryJob} retryingJobs={retryingJobs} onOpen={refreshAudiences} />
  </div>;
  }

  return <>
    <Button size="sm" variant="outline" onClick={start}><Users className="mr-2 h-4 w-4" />Import HubSpot segment</Button>
    {resolvedJob && <div className="mt-2 flex items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs"><span>Latest import: {resolvedJob.listName} · {jobs.find(job => job.id === resolvedJob.id)?.status || resolvedJob.status}</span><Button variant="ghost" size="sm" className="h-7" onClick={start}>Start another import</Button></div>}
    {!open && actionError && <p role="alert" className="mt-2 text-xs text-destructive">{actionError}</p>}
    {!open && jobPollingError && (jobs.length > 0 || !!resolvedJob) && <JobPollingAlert onRetry={() => { void jobsQuery.refetch(); }} />}
    {!open && jobs.length > 0 && <details className="mt-2 text-xs" open={running || !!resolvedJob || undefined}>
      <summary className="cursor-pointer text-muted-foreground">Import progress and recent results</summary>
      <RecentJobs jobs={jobs} canWrite={canWrite} onRetry={retryJob} retryingJobs={retryingJobs} onOpen={refreshAudiences} />
    </details>}
    <Dialog open={open} onOpenChange={value => { if (!value) { setOpen(false); setStep("choose"); setActionError(""); } }}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import HubSpot segment</DialogTitle>
          <DialogDescription>Bring an existing list into Orbit audiences. This never sends email, changes consent, or writes to HubSpot.</DialogDescription>
        </DialogHeader>
        {step === "choose" && jobs.length > 0 && <RecentJobs jobs={jobs} canWrite={canWrite} onRetry={retryJob} retryingJobs={retryingJobs} onOpen={job => { void refreshAudiences(job); setOpen(false); }} />}
        {jobPollingError && <JobPollingAlert onRetry={() => { void jobsQuery.refetch(); void Promise.all(liveJobQueries.map(query => query.refetch())); }} />}
        {!canWrite && <Alert><AlertDescription>Only Domain Admins and Global Admins can import or resync lists.</AlertDescription></Alert>}
        {step === "choose" ? <>
          <div className="space-y-3">
            <div className="flex gap-2 rounded-md border p-1">
              <button type="button" disabled={failedAttempt} onClick={() => { setMode("mirror"); setRequestKey(newRequestKey()); }} className={`flex-1 rounded px-3 py-2 text-left text-sm disabled:opacity-60 ${mode === "mirror" ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}><span className="block font-medium">Keep synced with HubSpot</span><span className="text-xs">Read-only membership; refresh manually or before a send.</span></button>
              <button type="button" disabled={failedAttempt} onClick={() => { setMode("copy"); setRequestKey(newRequestKey()); }} className={`flex-1 rounded px-3 py-2 text-left text-sm disabled:opacity-60 ${mode === "copy" ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}><span className="block font-medium">Create editable Orbit copy</span><span className="text-xs">A static audience you can manage in Orbit.</span></button>
            </div>
            {mode === "copy" && <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="hubspot-copy-name">Orbit audience name</Label><Input id="hubspot-copy-name" disabled={failedAttempt} maxLength={120} value={name} onChange={event => { setName(event.target.value); setRequestKey(newRequestKey()); }} placeholder={source?.name ?? "Audience name"} /></div>
              <div className="space-y-1"><Label htmlFor="hubspot-copy-description">Description</Label><Textarea id="hubspot-copy-description" disabled={failedAttempt} rows={2} maxLength={2000} value={description} onChange={event => { setDescription(event.target.value); setRequestKey(newRequestKey()); }} placeholder="Optional" /></div>
            </div>}
            {sourcesQuery.isLoading ? <div aria-label="Loading HubSpot lists" className="space-y-2">{[0, 1, 2].map(item => <div key={item} className="h-12 animate-pulse rounded-md bg-muted" />)}</div> :
              sourcesQuery.isError ? <Alert variant="destructive"><AlertDescription className="flex items-center justify-between gap-2"><span>{(sourcesQuery.error as Error)?.message || "HubSpot lists could not be loaded."}</span><Button size="sm" variant="outline" onClick={() => sourcesQuery.refetch()}>Retry</Button></AlertDescription></Alert> :
              !sourcesQuery.data?.connected ? <div className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">{sourcesQuery.data?.error || "HubSpot is disconnected."} <Link href="/app/settings?tab=connections#hubspot-integration" className="ml-1 font-medium text-primary underline">Reconnect HubSpot in Settings → Integrations</Link></div> :
              <div className="space-y-2">
                <div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-9" aria-label="Search HubSpot lists" placeholder="Search lists by name" value={search} onChange={event => setSearch(event.target.value)} /></div>
                {visibleSources.length === 0 ? <p className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">{search ? "No lists match that search." : "No HubSpot lists are available."}</p> :
                <div className="max-h-56 space-y-1 overflow-y-auto">{visibleSources.map(item => <button type="button" key={item.listId} disabled={failedAttempt} onClick={() => { setSource(item); setName(item.name); setRequestKey(newRequestKey()); setActionError(""); }} className={`flex w-full items-center justify-between rounded-md border p-3 text-left disabled:opacity-60 ${source?.listId === item.listId ? "border-primary bg-primary/5" : "hover:bg-muted/50"}`}><span className="min-w-0"><span className="block truncate text-sm font-medium">{item.name}</span><span className="font-mono text-xs text-muted-foreground">ID {item.listId}</span></span><span className="flex items-center gap-3 text-xs text-muted-foreground"><span>{item.memberCount.toLocaleString()} members</span>{source?.listId === item.listId && <Check className="h-4 w-4 text-primary" />}</span></button>)}</div>}
              </div>}
            <p className="text-xs leading-relaxed text-muted-foreground">Mirrors refresh only when an operator runs a refresh or Orbit refreshes before a send; this is not continuous sync. Importing does not send, alter consent, or mutate HubSpot.</p>
          </div>
          {actionError && <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>}
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={!source || !canWrite || (mode === "copy" && !name.trim()) || sourcesQuery.isLoading || failedAttempt} onClick={() => setStep("review")}>Review import <ChevronRight className="ml-1 h-4 w-4" /></Button></DialogFooter>
        </> : <>
          <div className="space-y-3 rounded-md border bg-muted/20 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Review import</p>
            <p className="text-sm"><strong>{source?.name}</strong> · {source?.memberCount.toLocaleString()} members</p>
            <p className="text-sm">{mode === "mirror" ? "Keep synced with HubSpot — membership is read-only in Orbit." : `Create editable Orbit copy — ${name.trim()}`}</p>
            {mode === "copy" && description.trim() && <p className="text-xs text-muted-foreground">{description.trim()}</p>}
            <p className="text-xs text-muted-foreground">You can refresh a mirror manually or before a send; it does not continuously sync. No email will be sent, consent changed, or HubSpot data modified.</p>
            <p className="text-xs text-muted-foreground">Contacts without an email, duplicates, and contacts protected by Orbit rules may be skipped. Skipped and failed totals appear in the job report.</p>
          </div>
          {actionError && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{actionError} Retry uses the same request key to avoid duplicate imports.</AlertDescription></Alert>}
          <DialogFooter><Button variant="outline" disabled={failedAttempt || submitPending} onClick={() => setStep("choose")}>Back</Button><Button disabled={!canWrite || !scoped || !source || submitPending} onClick={submitImport}>{submitPending ? "Importing…" : failedAttempt ? "Retry import" : "Confirm import"}</Button></DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}

function JobPollingAlert({ onRetry }: { onRetry: () => void }) {
  return <Alert variant="destructive" className="max-w-sm"><AlertCircle className="h-4 w-4" /><AlertDescription className="flex items-center justify-between gap-2"><span>Import status could not be refreshed.</span><Button size="sm" variant="outline" onClick={onRetry}>Retry status</Button></AlertDescription></Alert>;
}

function RecentJobs({ jobs, canWrite, onRetry, retryingJobs = [], onOpen }: { jobs: Job[]; canWrite: boolean; onRetry: (job: Job) => void; retryingJobs?: string[]; onOpen?: (job: Job) => void }) {
  const recent = jobs.slice(0, 4);
  if (!recent.length) return null;
  return <div className="w-full space-y-1.5 border-t pt-2">
    <p className="text-[11px] font-medium text-muted-foreground">Recent HubSpot imports</p>
    {recent.map(job => <div key={job.id} className="flex items-start justify-between gap-2 text-xs">
      <div className="min-w-0"><span className="block truncate font-medium">{job.listName}</span><span className="text-muted-foreground">{job.mode === "mirror" ? "Mirror" : "Orbit copy"} · {job.processed.toLocaleString()}/{job.total.toLocaleString()} processed</span>
        <span className="block text-muted-foreground">{job.created.toLocaleString()} created · {job.updated.toLocaleString()} updated · {job.skipped.toLocaleString()} skipped · {job.failed.toLocaleString()} failed</span>
        {job.error && <span className="block text-destructive">{job.error}</span>}
        {job.skipped > 0 && <span className="block text-muted-foreground">May include missing-email, duplicate, or protected contacts.</span>}
        {job.status === "completed" && job.segmentId && onOpen && <Button size="sm" variant="link" className="h-auto px-0 py-1" onClick={() => onOpen(job)}>Open audience</Button>}
      </div>
      <div className="flex shrink-0 items-center gap-1"><Badge variant={job.status === "failed" ? "destructive" : job.status === "completed" ? "secondary" : "outline"}>{job.status}</Badge>{job.status === "failed" && canWrite && <Button size="sm" variant="outline" className="h-7 px-2" disabled={retryingJobs.includes(job.id)} onClick={() => onRetry(job)}><RefreshCw className="mr-1 h-3 w-3" />{retryingJobs.includes(job.id) ? "Retrying…" : "Retry"}</Button>}</div>
    </div>)}
  </div>;
}
