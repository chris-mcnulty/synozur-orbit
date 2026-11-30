import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, Check, Loader2, RefreshCw, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getTabContextEpoch, getTabContextHeaders, getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import { WRITING_PERSPECTIVE_OPTIONS, type WritingPerspective } from "@shared/writing-perspective";

export interface BulkPerspectivePost {
  id: string;
  status: string;
  publishAttemptCount?: number | null;
  publishedAt?: string | null;
  publishedUrl?: string | null;
  publishClaimToken?: string | null;
  publishClaimOwner?: string | null;
  publishClaimExpiresAt?: string | null;
  publishNextAttemptAt?: string | null;
  content: string;
  editedContent?: string | null;
  platform: string;
  socialAccountId?: string | null;
}

interface PreviewResult {
  id: string;
  before: string;
  after: string;
  token: string;
  platform: string;
}
interface RowState { state: "queued" | "previewing" | "success" | "failed" | "applying" | "applied"; result?: PreviewResult; error?: string; needsPreview?: boolean; selected?: boolean }
interface Props {
  campaignId: string;
  selectedIds: string[];
  posts: BulkPerspectivePost[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied: (count: number) => void;
}

const eligible = (post: BulkPerspectivePost) =>
  post.status === "draft" &&
  !(post.publishAttemptCount && post.publishAttemptCount > 0) &&
   !post.publishedAt && !post.publishedUrl && !post.publishClaimToken &&
   !post.publishClaimOwner && !post.publishClaimExpiresAt && !post.publishNextAttemptAt;

export default function BulkPerspectiveDialog({ campaignId, selectedIds, posts, open, onOpenChange, onApplied }: Props) {
  const contextRevision = useSyncExternalStore(
    subscribeTabContext,
    () => JSON.stringify([getTabContextSnapshot(), getTabContextEpoch()]),
    () => JSON.stringify([getTabContextSnapshot(), getTabContextEpoch()]),
  );
  const context = getTabContextSnapshot();
  const contextEpoch = getTabContextEpoch();
  const selectionKey = selectedIds.slice().sort().join(",");
  const eligiblePosts = useMemo(() => {
    const selected = new Set(selectedIds);
    return posts.filter(post => selected.has(post.id) && eligible(post));
  }, [posts, selectionKey]);
  const excludedCount = Math.max(0, selectedIds.length - eligiblePosts.length);
  const [perspective, setPerspective] = useState<WritingPerspective>("first_person_company");
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [fatalError, setFatalError] = useState("");
  const requestVersion = useRef(0);
  const busyRef = useRef(false);
  const activeContext = useRef({ context, epoch: contextEpoch, campaignId });
  activeContext.current = { context, epoch: contextEpoch, campaignId };
  const openedContext = useRef<{ context: string; epoch: number; campaignId: string } | null>(null);
  const current = useCallback((capture: { context: string; epoch: number; campaignId: string }, version: number) =>
    requestVersion.current === version &&
    getTabContextSnapshot() === capture.context &&
    getTabContextEpoch() === capture.epoch &&
    activeContext.current.context === capture.context &&
    activeContext.current.epoch === capture.epoch &&
    activeContext.current.campaignId === capture.campaignId,
  []);

  const reset = useCallback(() => {
    requestVersion.current++;
    busyRef.current = false;
    setRows({});
    setProgress({ done:  0, total: 0 });
    setRunning(false);
    setApplying(false);
    setFatalError("");
  }, []);

  useEffect(() => () => { requestVersion.current++; }, []);

  useEffect(() => {
    if (!open) {
      openedContext.current = null;
      reset();
      return;
    }
    const next = { context, epoch: contextEpoch, campaignId };
    const previous = openedContext.current;
    if (previous && (previous.context !== next.context || previous.epoch !== next.epoch || previous.campaignId !== next.campaignId)) reset();
    openedContext.current = next;
  }, [open, context, contextEpoch, contextRevision, campaignId, reset]);

  useEffect(() => {
    if (!open) return;
    const expected = { context, epoch: contextEpoch, campaignId };
    const unsubscribe = subscribeTabContext(() => {
      if (getTabContextSnapshot() !== expected.context || getTabContextEpoch() !== expected.epoch) {
        requestVersion.current++;
        busyRef.current = false;
        setRunning(false);
        setApplying(false);
        setRows({});
        setProgress({ done: 0, total: 0 });
        setFatalError("Workspace changed. Results were cleared; reopen this action to start again.");
      }
    });
    return unsubscribe;
  }, [open, context, contextEpoch, contextRevision, campaignId]);

  const runPreview = useCallback(async (ids: string[]) => {
    if (busyRef.current || !ids.length) return;
    const capture = { context, epoch: contextEpoch, campaignId };
    if (!current(capture, requestVersion.current)) return;
    busyRef.current = true;
    const version = ++requestVersion.current;
    const headers = { ...getTabContextHeaders(), "Content-Type": "application/json" };
    setRunning(true);
    setFatalError("");
    setProgress({ done: 0, total: ids.length });
    setRows(previous => {
      const next = { ...previous };
      ids.forEach(id => { next[id] = { state: "queued" }; });
      return next;
    });
    let done = 0;
    let stoppedByServiceLimit = false;
    for (let index = 0; index < ids.length; index++) {
      const postId = ids[index];
      if (!current(capture, version)) break;
      setRows(previous => ({ ...previous, [postId]: { state: "previewing" } }));
      try {
        if (!current(capture, version)) break;
        const response = await fetch(`/api/generated-posts/${encodeURIComponent(postId)}/perspective-preview`, {
          method: "POST", credentials: "include", headers, body: JSON.stringify({ writingPerspective: perspective }),
        });
        if (!current(capture, version)) break;
        const body = await response.json().catch(() => ({}));
        if (!current(capture, version)) break;
        if (!response.ok) {
          const message = typeof body.error === "string" ? body.error : "Preview failed.";
          setRows(previous => ({ ...previous, [postId]: { state: "failed", error: message, needsPreview: response.status === 409 } }));
          if ([401, 403, 429].includes(response.status)) {
            setFatalError(`${message} Further previews were stopped.`);
            stoppedByServiceLimit = true;
          }
        } else {
          const result = body as PreviewResult;
          if (result.id !== postId || !result.token || typeof result.after !== "string" || typeof result.before !== "string") {
            setRows(previous => ({ ...previous, [postId]: { state: "failed", error: "Preview response was incomplete." } }));
          } else {
            setRows(previous => ({ ...previous, [postId]: { state: "success", result } }));
          }
        }
      } catch (error) {
        if (!current(capture, version)) break;
        setRows(previous => ({ ...previous, [postId]: { state: "failed", error: error instanceof Error ? error.message : "Preview failed." } }));
      }
      done++;
      setProgress({ done, total: ids.length });
      if (stoppedByServiceLimit) {
        const notSubmitted = ids.slice(index + 1);
        setRows(previous => Object.fromEntries(Object.entries(previous).map(([id, row]) =>
          notSubmitted.includes(id) ? [id, { state: "failed", error: "Not submitted because the service stopped further previews." }] : [id, row],
        )));
        break;
      }
    }
    if (current(capture, version)) {
      busyRef.current = false;
      setRunning(false);
    }
  }, [context, contextEpoch, campaignId, perspective, current]);

  const start = () => runPreview(eligiblePosts.map(post => post.id));
  const retryFailed = () => runPreview(Object.entries(rows).filter(([, row]) => row.state === "failed").map(([id]) => id));
  const selectedSuccesses = Object.entries(rows).filter(([, row]) => row.state === "success" && row.result);
  const selectedToApply = selectedSuccesses.filter(([id]) => rows[id]?.selected !== false);

  const applySelected = async () => {
    if (busyRef.current || !selectedToApply.length) return;
    const capture = { context, epoch: contextEpoch, campaignId };
    if (!current(capture, requestVersion.current)) return;
    busyRef.current = true;
    const version = ++requestVersion.current;
    const headers = { ...getTabContextHeaders(), "Content-Type": "application/json" };
    setApplying(true);
    setFatalError("");
    let appliedCount = 0;
    for (const [postId, row] of selectedToApply) {
      if (!current(capture, version)) break;
      setRows(previous => ({ ...previous, [postId]: { ...previous[postId], state: "applying" } }));
      try {
        if (!current(capture, version)) break;
        const response = await fetch(`/api/generated-posts/${encodeURIComponent(postId)}/perspective-apply`, {
          method: "POST", credentials: "include", headers, body: JSON.stringify({ token: row.result!.token }),
        });
        if (!current(capture, version)) break;
        const body = await response.json().catch(() => ({}));
        if (!current(capture, version)) break;
        if (response.ok && body.status === "applied" && body.id === postId) {
          appliedCount++;
          setRows(previous => ({ ...previous, [postId]: { ...previous[postId], state: "applied" } }));
        } else {
          const conflict = response.status === 409;
          const message = typeof body.error === "string" ? body.error : "Could not apply this draft.";
          setRows(previous => ({ ...previous, [postId]: { ...previous[postId], state: "failed", error: message, needsPreview: conflict } }));
          if ([401, 403, 429].includes(response.status)) {
            setFatalError(`${message} Further applies were stopped.`);
            break;
          }
        }
      } catch (error) {
        if (!current(capture, version)) break;
        setRows(previous => ({ ...previous, [postId]: { ...previous[postId], state: "failed", error: error instanceof Error ? error.message : "Could not apply this draft." } }));
      }
    }
    if (current(capture, version)) {
      busyRef.current = false;
      setApplying(false);
      if (appliedCount) onApplied(appliedCount);
    }
  };

  const setSelected = (postId: string, checked: boolean) =>
    setRows(previous => ({ ...previous, [postId]: { ...previous[postId], selected: checked } } as Record<string, RowState>));
  const cancelPreviews = () => {
    requestVersion.current++;
    busyRef.current = false;
    setRunning(false);
    setRows(previous => Object.fromEntries(Object.entries(previous).map(([id, row]) =>
      row.state === "queued" || row.state === "previewing"
        ? [id, { ...row, state: "failed", error: "Preview cancelled." }]
        : [id, row],
    )));
  };

  const appliedCount = Object.values(rows).filter(row => row.state === "applied").length;

  return (
    <Dialog open={open} onOpenChange={next => { if (!running && !applying) onOpenChange(next); }}>
      <DialogContent className="max-w-4xl max-h-[90dvh] overflow-y-auto" data-testid="bulk-perspective-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><WandSparkles className="h-4 w-4" /> Change writing perspective</DialogTitle>
          <DialogDescription>Preview each eligible draft before applying. Only draft text changes; images, schedules, links, and hashtags are preserved. Changed drafts require normal review and approval.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="max-w-sm">
            <label className="mb-1.5 block text-xs font-medium" htmlFor="bulk-writing-perspective">New perspective</label>
            <Select value={perspective} onValueChange={value => setPerspective(value as WritingPerspective)} disabled={running || applying || Object.keys(rows).length > 0}>
              <SelectTrigger id="bulk-writing-perspective" data-testid="bulk-perspective-select"><SelectValue /></SelectTrigger>
              <SelectContent>{WRITING_PERSPECTIVE_OPTIONS.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
            <p><strong>{eligiblePosts.length}</strong> eligible of <strong>{selectedIds.length}</strong> selected. <strong>{excludedCount}</strong> excluded; only drafts with no publish attempts, publication, or active claim can be changed.</p>
            <p className="mt-1 text-xs text-muted-foreground">Brand guidance and future account defaults are not changed.</p>
          </div>
          {fatalError && <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{fatalError}</div>}
          {progress.total > 0 && <div aria-live="polite" className="text-xs text-muted-foreground">Preview progress: {progress.done} of {progress.total}{running ? " in progress" : ""}</div>}
          {eligiblePosts.length > 0 && Object.keys(rows).length === 0 && <Button onClick={start} disabled={running} data-testid="bulk-perspective-preview">{running ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Previewing…</> : "Preview drafts"}</Button>}
          {Object.entries(rows).length > 0 && (
            <div className="space-y-3">
              {Object.entries(rows).map(([postId, row]) => {
                const post = posts.find(item => item.id === postId);
                return <article key={postId} className="rounded-md border p-3" data-testid={`perspective-row-${postId}`}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      {row.state === "success" && <Checkbox checked={row.selected !== false} onCheckedChange={value => setSelected(postId, value === true)} aria-label={`Select ${postId} to apply`} data-testid={`perspective-select-${postId}`} />}
                      <span>{post?.platform ?? row.result?.platform ?? "Draft"} · {postId}</span>
                    </div>
                    <span className="text-xs text-muted-foreground">{row.state === "previewing" ? "Preparing preview…" : row.state === "applied" ? "Applied" : row.state === "applying" ? "Applying…" : row.state === "success" ? "Ready to review" : row.state === "failed" ? row.needsPreview ? "Needs re-preview" : "Preview or apply failed" : "Queued"}</span>
                  </div>
                  {row.result && <div className="grid gap-3 md:grid-cols-2">
                    <div className="min-w-0 rounded bg-muted/40 p-3"><p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Before</p><p className="whitespace-pre-wrap break-words text-sm">{row.result.before}</p></div>
                    <div className="min-w-0 rounded bg-primary/5 p-3"><p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">After</p><p className="whitespace-pre-wrap break-words text-sm">{row.result.after}</p></div>
                  </div>}
                  {row.error && <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-destructive"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{row.error}{row.needsPreview ? " Run preview again before applying." : ""}</p>}
                </article>;
              })}
            </div>
          )}
          {appliedCount > 0 && <p role="status" className="flex items-center gap-1.5 text-sm text-emerald-700"><Check className="h-4 w-4" />{appliedCount} draft{appliedCount === 1 ? "" : "s"} applied. Results remain visible; applied drafts cannot be replayed.</p>}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex gap-2">
            {Object.values(rows).some(row => row.state === "failed") && <Button variant="outline" onClick={retryFailed} disabled={running || applying} data-testid="bulk-perspective-retry"><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Retry failed previews</Button>}
            {selectedToApply.length > 0 && <Button onClick={applySelected} disabled={running || applying} data-testid="bulk-perspective-apply">{applying ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Applying…</> : `Apply ${selectedToApply.length} selected draft${selectedToApply.length === 1 ? "" : "s"}`}</Button>}
          </div>
          <Button variant="outline" onClick={() => { if (running) cancelPreviews(); else { requestVersion.current++; setApplying(false); onOpenChange(false); } }} disabled={applying} data-testid="bulk-perspective-close">{running ? "Cancel previews" : "Close"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
