import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ClipboardCheck, Loader2, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { DRAFT_BATCH_MAX, draftBatchCounts } from "@shared/outreach-draft-batch";
import type { OutreachDraftBatchItem } from "@shared/schema";
import { lacksChannel, roleLine } from "@/components/sales/contact-reach";

/** What the panel can show about each person in a run, looked up from the campaign's contacts. */
export interface BatchPerson {
  title?: string | null;
  companyName?: string | null;
  email?: string | null;
  linkedinUrl?: string | null;
}
export type BatchPeople = Map<string, BatchPerson>;

function PersonLabel({ name, person }: { name: string; person?: BatchPerson }) {
  const role = roleLine(person);
  return <><span className="font-medium">{name}</span>{role && <span className="text-xs text-muted-foreground"> · {role}</span>}</>;
}

export interface DraftBatchRun {
  id: string;
  campaignId: string;
  channel: "email" | "linkedin";
  status: "running" | "done" | "cancelled";
  items: OutreachDraftBatchItem[];
  createdAt: string;
}

export interface PendingDraft {
  id: string;
  prospectId: string;
  prospectName: string;
  prospectTitle?: string | null;
  prospectCompany?: string | null;
  prospectEmail?: string | null;
  prospectLinkedinUrl?: string | null;
  complianceFlags?: { pass?: boolean } | null;
  channel: "email" | "linkedin";
  subject: string | null;
  body: string | null;
  stepNumber: number;
  status: string;
}

export const draftBatchKey = (campaignId: string) => ["/api/sales-outreach/campaigns", campaignId, "draft-batches", "latest"];
export const pendingDraftsKey = (campaignId: string) => ["/api/sales-outreach/campaigns", campaignId, "pending-drafts"];

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Could not load. Please retry.");
  return res.json();
}

export function useLatestDraftBatch(campaignId: string, enabled: boolean) {
  return useQuery<DraftBatchRun | null>({
    queryKey: draftBatchKey(campaignId),
    queryFn: async () => {
      const batch = await getJson<DraftBatchRun | null>(`/api/sales-outreach/campaigns/${encodeURIComponent(campaignId)}/draft-batches/latest`);
      // No run yet (or an unexpected shape): show nothing rather than break the page.
      return batch && Array.isArray(batch.items) ? batch : null;
    },
    enabled,
    refetchInterval: (query) => query.state.data?.status === "running" ? 3000 : false,
  });
}

export function usePendingDrafts(campaignId: string) {
  return useQuery<PendingDraft[]>({
    queryKey: pendingDraftsKey(campaignId),
    queryFn: async () => {
      const drafts = await getJson<PendingDraft[]>(`/api/sales-outreach/campaigns/${encodeURIComponent(campaignId)}/pending-drafts`);
      return Array.isArray(drafts) ? drafts : [];
    },
  });
}

function useStartBatch(campaignId: string, onStarted?: () => void) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (body: { prospectIds: string[]; channel: "email" | "linkedin"; note?: string }) => {
      const res = await apiRequest("POST", `/api/sales-outreach/campaigns/${campaignId}/draft-batches`, body);
      return res.json() as Promise<DraftBatchRun>;
    },
    onSuccess: (batch) => {
      queryClient.setQueryData(draftBatchKey(campaignId), batch);
      onStarted?.();
      toast({ title: `Drafting for ${batch.items.length} ${batch.items.length === 1 ? "contact" : "contacts"}`, description: "You can leave this page. Come back and click Review drafts when it's done." });
    },
    onError: (err: unknown) => toast({ title: "Could not start drafting", description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
}

/** "Draft for selected" button + confirmation, placed with the other bulk actions. */
export function BatchDraftButton({ campaignId, selectedIds, channels, canEdit, running, onStarted, people }: {
  campaignId: string; selectedIds: string[]; channels: string[]; canEdit: boolean; running: boolean; onStarted: () => void; people?: BatchPeople;
}) {
  const [ids, setIds] = useState<string[] | null>(null);
  const [channel, setChannel] = useState<"email" | "linkedin">(channels.includes("email") ? "email" : "linkedin");
  const start = useStartBatch(campaignId, () => { setIds(null); onStarted(); });
  const tooMany = selectedIds.length > DRAFT_BATCH_MAX;
  const count = ids?.length ?? 0;
  const missing = (ids ?? []).filter(id => { const person = people?.get(id); return !!person && lacksChannel(person, channel); });
  return <>
    <Button size="sm" className="mb-3 h-8 text-xs" disabled={!canEdit || !selectedIds.length || tooMany || running}
      title={running ? "Orbit is already drafting for this campaign." : tooMany ? `Select up to ${DRAFT_BATCH_MAX} contacts.` : undefined}
      onClick={() => { start.reset(); setIds([...selectedIds]); }} data-testid="button-batch-draft-open">
      <Sparkles className="mr-1.5 h-3.5 w-3.5" />Draft for {selectedIds.length} selected
    </Button>
    <Dialog open={!!ids} onOpenChange={open => { if (!open && !start.isPending) setIds(null); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Draft for {count} {count === 1 ? "contact" : "contacts"}</DialogTitle>
          <DialogDescription>
            Orbit writes one draft per person from your campaign brief, your notes for every draft, and what it knows about each person. Nothing is sent. Every draft waits for you in Review drafts.
          </DialogDescription>
        </DialogHeader>
        {channels.length > 1 && <fieldset className="space-y-2 text-sm">
          <legend className="mb-1 font-medium">Draft as</legend>
          {(["email", "linkedin"] as const).filter(c => channels.includes(c)).map(c => (
            <label key={c} className="flex items-center gap-2">
              <input type="radio" name="batch-channel" checked={channel === c} onChange={() => setChannel(c)} />
              {c === "email" ? "Email" : "LinkedIn message"}
            </label>
          ))}
        </fieldset>}
        {missing.length > 0 && <div className="rounded-md border border-amber-500/30 bg-amber-500/[0.06] p-3 text-sm" data-testid="batch-draft-missing-reach">
          <p className="font-medium">{missing.length} of {count} {missing.length === 1 ? "has" : "have"} no {channel === "email" ? "email address" : "LinkedIn profile"}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Orbit can still draft for them, but you will need to add the {channel === "email" ? "email address" : "LinkedIn profile"} before sending.</p>
        </div>}
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Drafting takes about 15–30 seconds per person and runs in the background.</li>
          <li>People who already have a draft waiting are not drafted again.</li>
          <li>People with past emails, notes or a messaging group are set aside for you to review first.</li>
          <li>Each draft counts toward your monthly drafting limit.</li>
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => setIds(null)} disabled={start.isPending}>Cancel</Button>
          <Button onClick={() => ids && start.mutate({ prospectIds: ids, channel })} disabled={start.isPending || !count} data-testid="button-batch-draft-start">
            {start.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Start drafting
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

/** Progress of the latest run plus the entry point to review drafts one after another. */
export function DraftBatchPanel({ campaignId, batch, pendingCount, canEdit, onReview, onReviewContact, onSeeAll, people }: {
  campaignId: string;
  batch: DraftBatchRun | null | undefined;
  pendingCount: number;
  canEdit: boolean;
  onReview: () => void;
  onReviewContact: (prospectId: string) => void;
  /** Opens the full list of waiting drafts (approve / discard in bulk). */
  onSeeAll?: () => void;
  people?: BatchPeople;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [answer, setAnswer] = useState("");
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const start = useStartBatch(campaignId, () => setAnswer(""));
  const cancel = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/sales-outreach/draft-batches/${batch!.id}/cancel`, {})).json(),
    onSuccess: (updated: DraftBatchRun) => queryClient.setQueryData(draftBatchKey(campaignId), updated),
    onError: (err: unknown) => toast({ title: "Could not stop drafting", description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });

  const showBatch = !!batch && batch.id !== dismissedId;
  if (!showBatch && pendingCount === 0) return null;

  const counts = batch ? draftBatchCounts(batch.items) : null;
  const total = batch?.items.length ?? 0;
  const running = batch?.status === "running";
  const finished = counts ? total - counts.queued - (running ? counts.drafting : 0) : 0;
  const needsInput = batch?.items.filter(i => i.status === "needs_input") ?? [];
  const needsReview = batch?.items.filter(i => i.status === "needs_review") ?? [];
  const failed = batch?.items.filter(i => i.status === "failed") ?? [];
  const skipped = batch?.items.filter(i => i.status === "skipped") ?? [];
  const drafted = batch?.items.filter(i => i.status === "drafted") ?? [];
  const questions = [...new Set(needsInput.flatMap(i => i.questions ?? []))].slice(0, 6);
  const current = batch?.items.find(i => i.status === "drafting");

  return (
    <Card className="mb-4" data-testid="card-draft-batch">
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {showBatch ? <>
              <p className="flex items-center gap-2 text-sm font-medium">
                {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                {running ? `Drafting ${finished + 1 > total ? total : finished + 1} of ${total}` : batch!.status === "cancelled" ? "Drafting stopped" : "Drafting finished"}
                {current && running && <span className="truncate font-normal text-muted-foreground">· {current.name}{roleLine(people?.get(current.prospectId)) && ` (${roleLine(people?.get(current.prospectId))})`}</span>}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground" data-testid="text-draft-batch-summary">
                {counts!.drafted} drafted
                {needsInput.length > 0 && ` · ${needsInput.length} need an answer`}
                {needsReview.length > 0 && ` · ${needsReview.length} to review first`}
                {skipped.length > 0 && ` · ${skipped.length} skipped`}
                {failed.length > 0 && ` · ${failed.length} failed`}
              </p>
            </> : <p className="text-sm font-medium">{pendingCount} {pendingCount === 1 ? "draft is" : "drafts are"} waiting for review</p>}
          </div>
          <div className="flex gap-2">
            {running && canEdit && <Button size="sm" variant="outline" onClick={() => cancel.mutate()} disabled={cancel.isPending} data-testid="button-draft-batch-stop">
              <Square className="mr-1.5 h-3.5 w-3.5" />Stop
            </Button>}
            {pendingCount > 0 && onSeeAll && <Button size="sm" variant="outline" onClick={onSeeAll} data-testid="button-see-all-drafts">
              See all drafts
            </Button>}
            {pendingCount > 0 && <Button size="sm" onClick={onReview} data-testid="button-review-drafts">
              <ClipboardCheck className="mr-1.5 h-4 w-4" />Review drafts ({pendingCount})
            </Button>}
            {showBatch && !running && <Button size="sm" variant="ghost" onClick={() => setDismissedId(batch!.id)}>Hide</Button>}
          </div>
        </div>
        {showBatch && running && <Progress value={total ? (finished / total) * 100 : 0} aria-label="Drafting progress" />}

        {showBatch && needsInput.length > 0 && !running && (
          <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/[0.06] p-3" data-testid="draft-batch-needs-input">
            <p className="text-sm font-medium">Orbit needs one answer for {needsInput.map(i => i.name).join(", ")}</p>
            {questions.length > 0 && <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">{questions.map(q => <li key={q}>{q}</li>)}</ol>}
            <Textarea rows={3} maxLength={6000} value={answer} onChange={e => setAnswer(e.target.value)} disabled={!canEdit || start.isPending}
              placeholder="Answer once. Orbit saves it to Notes for every draft and retries these contacts." data-testid="input-draft-batch-answer" />
            <div className="flex justify-end">
              <Button size="sm" disabled={!canEdit || !answer.trim() || start.isPending}
                onClick={() => start.mutate({ prospectIds: needsInput.map(i => i.prospectId), channel: batch!.channel, note: answer })}
                data-testid="button-draft-batch-answer">
                {start.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save answer and retry {needsInput.length}
              </Button>
            </div>
          </div>
        )}

        {showBatch && needsReview.length > 0 && (
          <div className="space-y-1.5" data-testid="draft-batch-needs-review">
            <p className="text-sm font-medium">Review these contacts first</p>
            <p className="text-xs text-muted-foreground">They have past emails, notes, a messaging group, or event details to check. Open one to review and draft it.</p>
            <ul className="divide-y rounded-md border">
              {needsReview.map(item => <li key={item.prospectId} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0"><PersonLabel name={item.name} person={people?.get(item.prospectId)} />{item.message && <span className="block text-xs text-muted-foreground">{item.message}</span>}</span>
                <Button size="sm" variant="outline" className="shrink-0" disabled={!canEdit} onClick={() => onReviewContact(item.prospectId)}>Review and draft</Button>
              </li>)}
            </ul>
          </div>
        )}

        {showBatch && drafted.length > 0 && (
          <details className="text-sm" data-testid="draft-batch-drafted-list">
            <summary className="cursor-pointer text-muted-foreground">{drafted.length} drafted</summary>
            <ul className="mt-2 space-y-1">
              {drafted.map(item => <li key={item.prospectId}><PersonLabel name={item.name} person={people?.get(item.prospectId)} /></li>)}
            </ul>
          </details>
        )}

        {showBatch && !running && (failed.length > 0 || skipped.length > 0) && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">{failed.length + skipped.length} not drafted</summary>
            <ul className="mt-2 space-y-1">
              {[...failed, ...skipped].map(item => <li key={item.prospectId}><PersonLabel name={item.name} person={people?.get(item.prospectId)} />{item.message && <span className="text-muted-foreground"> · {item.message}</span>}</li>)}
            </ul>
            {failed.length > 0 && canEdit && <Button size="sm" variant="outline" className="mt-2" disabled={start.isPending}
              onClick={() => start.mutate({ prospectIds: failed.map(i => i.prospectId), channel: batch!.channel })}>Retry {failed.length} failed</Button>}
          </details>
        )}
      </CardContent>
    </Card>
  );
}
