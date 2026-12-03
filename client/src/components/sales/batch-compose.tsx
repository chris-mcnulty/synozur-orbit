import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Loader2, ShieldAlert } from "lucide-react";
import { LINKEDIN_FORMAT_LABELS, OUTREACH_INTENT_LABELS, linkedinCharLimit, type LinkedInFormat, type OutreachIntent } from "@shared/linkedin-outreach";
import { apiRequest } from "@/lib/queryClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { outreachError } from "./use-outreach-context";

/** Matches the server's batch limit (outreach-batch-core MAX_BATCH_SIZE). */
export const MAX_BATCH = 50;
const EMAIL_LIMIT = 1500;
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

type Channel = "email" | "linkedin";
export interface BaseDraft {
  channel: Channel; linkedinFormat: LinkedInFormat; intent: OutreachIntent;
  subject: string; body: string; guidance: string;
}
export interface BatchPreviewPerson {
  prospectId: string; name: string; email: string | null; title: string | null; companyName: string | null;
  readiness: "ready" | "review" | "blocked"; reason: string | null; fingerprint: string; activityCount: number;
  lastActivity: { direction: string; channel: string; outcome: string; occurredAt: string; sender: string; message: string; reply: string } | null;
}
export interface BatchItem { prospectId: string; name: string; status: "queued" | "drafting" | "drafted" | "failed" | "skipped"; touchId?: string | null; error?: string | null }
interface Flag { kind: string; detail: string }
export interface BatchDraft {
  id: string; prospectId: string; channel: Channel; linkedinFormat: LinkedInFormat | null; subject: string | null; body: string | null; status: string;
  complianceFlags: { pass: boolean; flags: Flag[] } | null;
  prospect: { id: string; name: string; email: string | null; title: string | null; companyName: string | null; linkedinUrl: string | null } | null;
}
export interface Batch {
  id: string; channel: Channel; linkedinFormat: LinkedInFormat | null; intent: OutreachIntent | null;
  baseSubject: string | null; baseBody: string; guidance: string | null; status: string; running: boolean; createdAt: string;
  counts: { total: number; queued: number; drafting: number; drafted: number; failed: number; skipped: number };
  items: BatchItem[]; drafts: BatchDraft[];
}
type BatchSummary = Omit<Batch, "items" | "drafts"> & { awaitingApproval: number };
type ApproveResult = { touchId: string; ok: boolean; error?: string; webLink?: string; deliveryNote?: string };

export const batchKey = (id: string) => ["/api/sales-outreach/batches", id];
export const batchesKey = (campaignId: string) => ["/api/sales-outreach/campaigns", campaignId, "batches"];
const emptyBase = (channel: Channel): BaseDraft => ({ channel, linkedinFormat: "direct_message", intent: "outreach", subject: "", body: "", guidance: "" });
const limitFor = (base: Pick<BaseDraft, "channel" | "linkedinFormat">) => base.channel === "email" ? EMAIL_LIMIT : linkedinCharLimit(base.linkedinFormat);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const peopleCount = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/**
 * Write one message, then draft a personalized version for each selected
 * person. Every version is a normal pending draft: reviewed here side by side
 * with the base message and approved by the seller. Nothing is sent.
 */
export default function BatchCompose({ campaignId, selectedIds, channels, canEdit, onChanged }: {
  campaignId: string; selectedIds: string[]; channels: string[]; canEdit: boolean; onChanged: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const offered = (["email", "linkedin"] as Channel[]).filter((c) => channels.includes(c));
  const [ids, setIds] = useState<string[] | null>(null);
  const [step, setStep] = useState<"write" | "people">("write");
  const [base, setBase] = useState<BaseDraft>(() => emptyBase(offered[0] ?? "email"));
  const [preview, setPreview] = useState<BatchPreviewPerson[] | null>(null);
  const [included, setIncluded] = useState<Set<string>>(new Set());
  const [activeBatch, setActiveBatch] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useQuery<BatchSummary[]>({ queryKey: batchesKey(campaignId), enabled: canEdit });
  const tooMany = selectedIds.length > MAX_BATCH;

  const previewMutation = useMutation({
    mutationFn: async (vars: { ids: string[]; channel: Channel }) =>
      (await apiRequest("POST", `/api/sales-outreach/campaigns/${campaignId}/batches/preview`, { prospectIds: vars.ids, channel: vars.channel })).json() as Promise<BatchPreviewPerson[]>,
    onSuccess: (people) => {
      setPreview(people);
      setIncluded(new Set(people.filter((p) => p.readiness === "ready").map((p) => p.prospectId)));
      setStep("people");
    },
  });
  const startMutation = useMutation({
    mutationFn: async () => {
      const people = (preview ?? []).filter((p) => included.has(p.prospectId) && p.readiness !== "blocked");
      return (await apiRequest("POST", `/api/sales-outreach/campaigns/${campaignId}/batches`, {
        prospectIds: people.map((p) => p.prospectId),
        channel: base.channel,
        linkedinFormat: base.channel === "linkedin" ? base.linkedinFormat : null,
        intent: base.intent,
        baseSubject: base.channel === "email" ? base.subject : null,
        baseBody: base.body,
        guidance: base.guidance || null,
        fingerprints: Object.fromEntries(people.map((p) => [p.prospectId, p.fingerprint])),
      })).json() as Promise<{ id: string }>;
    },
    onSuccess: ({ id }) => {
      setIds(null);
      setActiveBatch(id);
      void qc.invalidateQueries({ queryKey: batchesKey(campaignId) });
    },
  });

  function open(people: string[], start?: BaseDraft) {
    previewMutation.reset(); startMutation.reset();
    setPreview(null); setStep("write");
    if (start) setBase(start);
    else if (!offered.includes(base.channel)) setBase(emptyBase(offered[0] ?? "email"));
    setIds(people);
  }

  const limit = limitFor(base);
  const writeValid = !!base.body.trim() && (base.channel !== "email" || !!base.subject.trim());
  const groups = {
    ready: (preview ?? []).filter((p) => p.readiness === "ready"),
    review: (preview ?? []).filter((p) => p.readiness === "review"),
    blocked: (preview ?? []).filter((p) => p.readiness === "blocked"),
  };
  const includedCount = (preview ?? []).filter((p) => p.readiness !== "blocked" && included.has(p.prospectId)).length;
  const toggle = (id: string, on: boolean) => setIncluded((prev) => { const next = new Set(prev); if (on) next.add(id); else next.delete(id); return next; });
  const pendingReviews = (history.data ?? []).reduce((sum, b) => sum + b.awaitingApproval, 0);

  return <>
    <div className="mb-3 flex flex-wrap gap-2">
      <Button variant="outline" size="sm" className="h-8 text-xs" disabled={!canEdit || !selectedIds.length || tooMany || !offered.length}
        title={tooMany ? `Select up to ${MAX_BATCH} people to draft together.` : undefined}
        onClick={() => open([...selectedIds])} data-testid="batch-compose-open">
        {tooMany ? `Draft together (max ${MAX_BATCH})` : `Draft one message for ${peopleCount(selectedIds.length)}`}
      </Button>
      {(history.data?.length ?? 0) > 0 && <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setHistoryOpen(true)} data-testid="batch-history-open">
        Batch drafts{pendingReviews ? ` (${pendingReviews} to review)` : ""}
      </Button>}
    </div>

    <Dialog open={!!ids} onOpenChange={(o) => { if (!o && !startMutation.isPending && !previewMutation.isPending) setIds(null); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{step === "write" ? "Write one message" : "Who to draft for"}</DialogTitle>
          <DialogDescription>
            {step === "write"
              ? `Orbit writes a personalized version for each of the ${peopleCount(ids?.length ?? 0)} you selected, using what it knows about them. You review and approve every draft. Nothing is sent.`
              : "Check correspondence before including anyone with recorded history. People who can't be drafted are listed with the reason."}
          </DialogDescription>
        </DialogHeader>

        {step === "write" ? <fieldset disabled={previewMutation.isPending} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {offered.length > 1 && <label className="space-y-1.5 text-sm font-medium">Channel
              <select className={selectClass} value={base.channel} onChange={(e) => setBase({ ...base, channel: e.target.value as Channel })} data-testid="batch-channel">
                <option value="email">Email</option><option value="linkedin">LinkedIn</option>
              </select></label>}
            {base.channel === "linkedin" && <label className="space-y-1.5 text-sm font-medium">LinkedIn message
              <select className={selectClass} value={base.linkedinFormat} onChange={(e) => setBase({ ...base, linkedinFormat: e.target.value as LinkedInFormat })}>
                {(Object.keys(LINKEDIN_FORMAT_LABELS) as LinkedInFormat[]).map((f) => <option key={f} value={f}>{LINKEDIN_FORMAT_LABELS[f]}</option>)}
              </select></label>}
            <label className="space-y-1.5 text-sm font-medium">Intent
              <select className={selectClass} value={base.intent} onChange={(e) => setBase({ ...base, intent: e.target.value as OutreachIntent })}>
                {(Object.keys(OUTREACH_INTENT_LABELS) as OutreachIntent[]).map((i) => <option key={i} value={i}>{OUTREACH_INTENT_LABELS[i]}</option>)}
              </select></label>
          </div>
          {base.channel === "email" && <label className="block space-y-1.5 text-sm font-medium">Subject
            <Input value={base.subject} maxLength={200} onChange={(e) => setBase({ ...base, subject: e.target.value })} data-testid="batch-subject" /></label>}
          <label className="block space-y-1.5 text-sm font-medium">Message
            <Textarea rows={10} value={base.body} maxLength={6000} onChange={(e) => setBase({ ...base, body: e.target.value })}
              placeholder={"Hi [First name],\n\nWrite the message once. Placeholders like [First name] or {{company}} are filled in for each person."} data-testid="batch-body" />
            <span className={`block text-xs font-normal ${base.body.length > limit ? "text-amber-600" : "text-muted-foreground"}`}>
              {base.body.length} characters. Each personalized version is kept under {limit}.
            </span>
          </label>
          <label className="block space-y-1.5 text-sm font-medium">What to personalize <span className="font-normal text-muted-foreground">(optional)</span>
            <Textarea rows={2} value={base.guidance} maxLength={1000} onChange={(e) => setBase({ ...base, guidance: e.target.value })}
              placeholder="e.g. Open with something specific to their role. Keep the rest as written." /></label>
          {previewMutation.isError && <p role="alert" className="text-sm text-destructive">{outreachError(previewMutation.error)}</p>}
        </fieldset> : <div className="space-y-4">
          <PeopleGroup title={`Ready (${groups.ready.length})`} people={groups.ready} render={(p) =>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={included.has(p.prospectId)} onChange={(e) => toggle(p.prospectId, e.target.checked)} />
              <span><span className="font-medium">{p.name}</span><Detail person={p} /></span></label>} />
          <PeopleGroup title={`Review their history first (${groups.review.length})`} people={groups.review} render={(p) =>
            <div className="space-y-1.5 rounded-md border p-2.5 text-sm">
              <div><span className="font-medium">{p.name}</span><Detail person={p} /></div>
              {p.lastActivity && <p className="text-xs text-muted-foreground">
                Last recorded: {p.lastActivity.direction === "inbound" ? "reply from them" : "message from " + p.lastActivity.sender} via {p.lastActivity.channel}, {new Date(p.lastActivity.occurredAt).toLocaleDateString()}
                {p.lastActivity.outcome ? ` · ${p.lastActivity.outcome.replace(/_/g, " ")}` : ""}
                {p.lastActivity.message ? <span className="mt-1 block whitespace-pre-wrap break-words">“{p.lastActivity.message}”</span> : null}
                {p.lastActivity.reply ? <span className="mt-1 block whitespace-pre-wrap break-words">Reply: “{p.lastActivity.reply}”</span> : null}
                {p.activityCount > 1 ? <span className="mt-1 block">{plural(p.activityCount - 1, "earlier entry")} not shown.</span> : null}
              </p>}
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={included.has(p.prospectId)} onChange={(e) => toggle(p.prospectId, e.target.checked)} data-testid={`batch-include-${p.prospectId}`} />
                <span>Include. I reviewed this history and another message is appropriate.</span></label>
            </div>} />
          <PeopleGroup title={`Can't draft (${groups.blocked.length})`} people={groups.blocked} render={(p) =>
            <p className="text-sm"><span className="font-medium">{p.name}</span> <span className="text-muted-foreground">· {p.reason}</span></p>} />
          {startMutation.isError && <p role="alert" className="text-sm text-destructive">{outreachError(startMutation.error)}</p>}
        </div>}

        <DialogFooter>
          {step === "write" ? <>
            <Button variant="outline" onClick={() => setIds(null)}>Cancel</Button>
            <Button disabled={!writeValid || previewMutation.isPending} onClick={() => ids && previewMutation.mutate({ ids, channel: base.channel })} data-testid="batch-next">
              {previewMutation.isPending ? "Checking contacts…" : "Next: check contacts"}
            </Button>
          </> : <>
            <Button variant="outline" disabled={startMutation.isPending} onClick={() => setStep("write")}>Back</Button>
            <Button disabled={!includedCount || startMutation.isPending} onClick={() => startMutation.mutate()} data-testid="batch-start">
              {startMutation.isPending ? "Starting…" : `Draft ${plural(includedCount, "message")}`}
            </Button>
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {activeBatch && <BatchReview batchId={activeBatch} onClose={() => { setActiveBatch(null); void qc.invalidateQueries({ queryKey: batchesKey(campaignId) }); }}
      onChanged={onChanged}
      onRetry={(retryIds, batch) => {
        setActiveBatch(null);
        open(retryIds, { channel: batch.channel, linkedinFormat: batch.linkedinFormat ?? "direct_message", intent: batch.intent ?? "outreach",
          subject: batch.baseSubject ?? "", body: batch.baseBody, guidance: batch.guidance ?? "" });
        toast({ title: "Same message, ready to draft again", description: `For the ${peopleCount(retryIds.length)} who weren't drafted.` });
      }} />}

    <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Batch drafts</DialogTitle><DialogDescription>Your recent batches in this campaign. Open one to review and approve its drafts.</DialogDescription></DialogHeader>
        <ul className="space-y-2">{(history.data ?? []).map((b) => <li key={b.id} className="flex items-center justify-between gap-3 rounded-md border p-2.5 text-sm">
          <div className="min-w-0"><p className="truncate font-medium">{b.baseSubject || b.baseBody.slice(0, 60)}</p>
            <p className="text-xs text-muted-foreground">{new Date(b.createdAt).toLocaleString()} · {b.channel === "email" ? "Email" : "LinkedIn"} · {b.counts.drafted} drafted{b.counts.failed + b.counts.skipped ? `, ${b.counts.failed + b.counts.skipped} not drafted` : ""}{b.running ? " · drafting…" : ""}</p></div>
          <Button size="sm" variant={b.awaitingApproval ? "default" : "outline"} onClick={() => { setHistoryOpen(false); setActiveBatch(b.id); }}>
            {b.awaitingApproval ? `Review ${b.awaitingApproval}` : "Open"}
          </Button></li>)}</ul>
      </DialogContent>
    </Dialog>
  </>;
}

function PeopleGroup({ title, people, render }: { title: string; people: BatchPreviewPerson[]; render: (p: BatchPreviewPerson) => ReactNode }) {
  if (!people.length) return null;
  return <section className="space-y-2"><h3 className="text-sm font-semibold">{title}</h3><ul className="space-y-1.5">{people.map((p) => <li key={p.prospectId}>{render(p)}</li>)}</ul></section>;
}

function Detail({ person }: { person: Pick<BatchPreviewPerson, "title" | "companyName" | "email"> }) {
  const detail = [person.title, person.companyName, person.email].filter(Boolean).join(" · ");
  return detail ? <span className="text-muted-foreground"> · {detail}</span> : null;
}

/** Progress, each person's version side by side with the base, and Approve selected. */
export function BatchReview({ batchId, onClose, onChanged, onRetry }: {
  batchId: string; onClose: () => void; onChanged: () => void; onRetry: (prospectIds: string[], batch: Batch) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const query = useQuery<Batch>({ queryKey: batchKey(batchId), refetchInterval: (q) => (q.state.data?.running ? 2000 : false) });
  const batch = query.data;
  const [edits, setEdits] = useState<Record<string, { subject: string; body: string }>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<Record<string, ApproveResult>>({});
  const wasRunning = useRef(false);

  // Refresh the prospect list as drafting finishes (statuses move to review).
  useEffect(() => {
    if (wasRunning.current && batch && !batch.running) onChanged();
    wasRunning.current = !!batch?.running;
  }, [batch?.running]); // eslint-disable-line react-hooks/exhaustive-deps

  const pending = (batch?.drafts ?? []).filter((d) => d.status === "draft_pending_approval");
  const approvable = pending.filter((d) => d.complianceFlags?.pass !== false);
  const notDrafted = (batch?.items ?? []).filter((i) => i.status === "failed" || i.status === "skipped");
  const valueOf = (d: BatchDraft) => edits[d.id] ?? { subject: d.subject ?? "", body: d.body ?? "" };
  const dirty = (d: BatchDraft) => !!edits[d.id] && (edits[d.id].subject !== (d.subject ?? "") || edits[d.id].body !== (d.body ?? ""));
  const refresh = () => qc.invalidateQueries({ queryKey: batchKey(batchId) });

  const save = useMutation({
    mutationFn: async (d: BatchDraft) => {
      const v = valueOf(d);
      await apiRequest("PATCH", `/api/sales-outreach/touches/${d.id}`, { ...(d.channel === "email" ? { subject: v.subject } : {}), body: v.body });
      return v;
    },
    // Clear the edit only if it is still exactly what was saved.
    onSuccess: (saved, d) => {
      setEdits((prev) => {
        const current = prev[d.id];
        if (!current || current.subject !== saved.subject || current.body !== saved.body) return prev;
        const { [d.id]: _saved, ...rest } = prev;
        return rest;
      });
      void refresh();
    },
    onError: (error) => toast({ title: "Couldn't save the edit", description: outreachError(error), variant: "destructive" }),
  });

  const approve = useMutation({
    mutationFn: async (touchIds: string[]) => {
      const failed: ApproveResult[] = [];
      const ready: string[] = [];
      // Save edits first so Outlook receives the reviewed text.
      for (const id of touchIds) {
        const d = pending.find((x) => x.id === id);
        if (!d) continue;
        if (!dirty(d)) { ready.push(id); continue; }
        try { await save.mutateAsync(d); ready.push(id); }
        catch (error) { failed.push({ touchId: id, ok: false, error: `Edit not saved: ${outreachError(error)}` }); }
      }
      const approved: ApproveResult[] = ready.length
        ? (await (await apiRequest("POST", "/api/sales-outreach/touches/approve-batch", { touchIds: ready })).json()).results
        : [];
      return [...approved, ...failed];
    },
    onSuccess: (list) => {
      setResults((prev) => ({ ...prev, ...Object.fromEntries(list.map((r) => [r.touchId, r])) }));
      setSelected(new Set(list.filter((r) => !r.ok).map((r) => r.touchId)));
      const ok = list.filter((r) => r.ok).length;
      toast({ title: `${plural(ok, "draft")} approved`, description: list.length > ok ? `${list.length - ok} need attention. See the notes on each draft.` : "Email drafts are in your Outlook Drafts folder, ready for you to send." });
      void refresh(); onChanged();
      void qc.invalidateQueries({ queryKey: ["/api/sales-outreach/pending-approvals"] });
    },
    onError: (error) => toast({ title: "Approval failed", description: outreachError(error), variant: "destructive" }),
  });

  const toggle = (id: string, on: boolean) => setSelected((prev) => { const next = new Set(prev); if (on) next.add(id); else next.delete(id); return next; });
  const selectedPending = approvable.filter((d) => selected.has(d.id)).map((d) => d.id);
  const counts = batch?.counts;
  // Editing and approval wait for an in-flight save, so nothing typed meanwhile is lost.
  const busy = approve.isPending || save.isPending;

  return <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl">
      <DialogHeader>
        <DialogTitle>Review batch drafts</DialogTitle>
        <DialogDescription>
          {!batch ? "Loading…" : batch.running
            ? `Drafting… ${counts!.drafted + counts!.failed + counts!.skipped} of ${counts!.total} done. You can start reviewing drafts as they arrive.`
            : `${plural(counts!.drafted, "draft")} written${counts!.failed + counts!.skipped ? `, ${counts!.failed + counts!.skipped} not drafted` : ""}. Edit any draft, then approve the ones you want. Email drafts go to your Outlook Drafts folder for you to send.`}
        </DialogDescription>
      </DialogHeader>
      {query.isError && <div role="alert" className="space-y-2 text-sm"><p>{outreachError(query.error)}</p><Button variant="outline" size="sm" onClick={() => query.refetch()}>Retry</Button></div>}
      {batch && <div className="space-y-4">
        {batch.running && <div className="h-1.5 w-full overflow-hidden rounded bg-muted" aria-hidden><div className="h-full bg-primary transition-all" style={{ width: `${Math.round(100 * (counts!.total - counts!.queued - counts!.drafting) / Math.max(counts!.total, 1))}%` }} /></div>}

        {notDrafted.length > 0 && <section role="status" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Not drafted ({notDrafted.length})</h3>
            {!batch.running && <Button size="sm" variant="outline" onClick={() => onRetry(notDrafted.map((i) => i.prospectId), batch)} data-testid="batch-retry">Draft these again</Button>}</div>
          <ul className="space-y-1">{notDrafted.map((i) => <li key={i.prospectId}><span className="font-medium">{i.name}</span> <span className="text-muted-foreground">· {i.error}</span></li>)}</ul>
        </section>}

        {(batch.drafts.length > 0) && <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={approvable.length > 0 && selectedPending.length === approvable.length}
            disabled={!approvable.length || busy} onChange={(e) => setSelected(e.target.checked ? new Set(approvable.map((d) => d.id)) : new Set())} data-testid="batch-select-all" />
            Select all pending ({approvable.length})</label>
          <Button disabled={!selectedPending.length || busy} onClick={() => approve.mutate(selectedPending)} data-testid="batch-approve">
            {approve.isPending ? <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />Approving…</> : `Approve selected (${selectedPending.length})`}
          </Button>
        </div>}

        <ul className="space-y-3">{batch.drafts.map((d) => {
          const v = valueOf(d);
          const isPending = d.status === "draft_pending_approval";
          const blocked = d.complianceFlags?.pass === false;
          const result = results[d.id];
          const flags = d.complianceFlags?.flags ?? [];
          const limit = d.channel === "email" ? EMAIL_LIMIT : linkedinCharLimit(d.linkedinFormat);
          return <li key={d.id} className="rounded-lg border p-3" data-testid={`batch-draft-${d.id}`}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label className="flex min-w-0 items-center gap-2 text-sm">
                {isPending && <input type="checkbox" checked={selected.has(d.id)} disabled={blocked || busy} onChange={(e) => toggle(d.id, e.target.checked)} aria-label={`Select draft for ${d.prospect?.name ?? "contact"}`} />}
                <span className="truncate font-medium">{d.prospect?.name ?? "Contact"}</span>
                <span className="truncate text-muted-foreground">{[d.prospect?.title, d.prospect?.companyName, d.channel === "email" ? d.prospect?.email : null].filter(Boolean).join(" · ")}</span>
              </label>
              <div className="flex items-center gap-2">
                {d.channel === "linkedin" && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { void navigator.clipboard?.writeText(v.body); toast({ title: "Copied" }); }}><Copy className="mr-1 h-3 w-3" />Copy</Button>}
                {d.channel === "linkedin" && d.prospect?.linkedinUrl && <a className="text-xs text-primary underline" href={d.prospect.linkedinUrl} target="_blank" rel="noreferrer">Profile</a>}
                <Badge variant={isPending ? "outline" : "secondary"}>{isPending ? "Pending review" : d.status === "approved" ? "Approved" : d.status.replace(/_/g, " ")}</Badge>
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-md bg-muted/40 p-2.5 text-xs text-muted-foreground">
                <p className="mb-1 font-medium uppercase tracking-wide">Base message</p>
                {batch.baseSubject && <p className="mb-1 font-medium">{batch.baseSubject}</p>}
                <p className="whitespace-pre-wrap break-words">{batch.baseBody}</p>
              </div>
              <div className="space-y-2">
                {d.channel === "email" && <Input aria-label={`Subject for ${d.prospect?.name ?? "contact"}`} value={v.subject} disabled={!isPending || busy}
                  onChange={(e) => setEdits((prev) => ({ ...prev, [d.id]: { ...v, subject: e.target.value } }))} />}
                <Textarea aria-label={`Message for ${d.prospect?.name ?? "contact"}`} rows={9} value={v.body} disabled={!isPending || busy}
                  onChange={(e) => setEdits((prev) => ({ ...prev, [d.id]: { ...v, body: e.target.value } }))} />
                <div className="flex items-center justify-between text-xs">
                  <span className={v.body.length > limit ? "text-amber-600" : "text-muted-foreground"}>{v.body.length} / {limit}</span>
                  {isPending && dirty(d) && <Button size="sm" variant="outline" className="h-7 text-xs" disabled={save.isPending || busy} onClick={() => save.mutate(d)}>Save edit</Button>}
                </div>
              </div>
            </div>
            {flags.length > 0 && <ul className={`mt-2 space-y-0.5 rounded-md border p-2 text-xs ${blocked ? "border-destructive/50" : "border-amber-500/40"}`}>
              {blocked && <li className="flex items-center gap-1 font-medium text-destructive"><ShieldAlert className="h-3.5 w-3.5" />Can't be approved until this is resolved.</li>}
              {flags.map((f, i) => <li key={i} className="text-muted-foreground"><span className="mr-1.5 font-mono uppercase">{f.kind.replace(/_/g, " ")}</span>{f.detail}</li>)}
            </ul>}
            {result && <p role="status" className={`mt-2 text-xs ${result.ok ? "text-emerald-600" : "text-destructive"}`}>
              {result.ok ? (result.deliveryNote ?? "In your Outlook Drafts folder, ready to send.") : result.error}
            </p>}
          </li>;
        })}</ul>
        {!batch.running && !batch.drafts.length && !notDrafted.length && <p className="text-sm text-muted-foreground">No drafts in this batch.</p>}
      </div>}
      <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>Close</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
