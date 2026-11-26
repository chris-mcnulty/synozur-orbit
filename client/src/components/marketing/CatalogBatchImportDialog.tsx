import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Image as ImageIcon, Loader2, RotateCcw, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";

type ImportRow = {
  id: string; url: string; status: "pending" | "extracting" | "ready" | "failed" | "duplicate" | "imported";
  error?: string; existingAssetId?: string; title?: string; description?: string; content?: string;
  leadImageUrl?: string; imageWarning?: string;
};
type ImportJob = { id: string; rows: ImportRow[] };
type RowDraft = ImportRow & { topics: string; imageConfirmed: boolean };

export function CatalogBatchImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const contextSnapshot = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  const lastContext = useRef(contextSnapshot);
  const [rawUrls, setRawUrls] = useState("");
  const [jobId, setJobId] = useState("");
  const [sharedTopics, setSharedTopics] = useState("");
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: knownTopics = [] } = useQuery<string[]>({
    queryKey: ["/api/content-topic-tags", contextSnapshot],
    enabled: open,
    queryFn: async () => { const r = await fetch("/api/content-topic-tags", { credentials: "include" }); return r.ok ? r.json() : []; },
  });
  useEffect(() => {
    if (lastContext.current === contextSnapshot) return;
    lastContext.current = contextSnapshot;
    setJobId(""); setDrafts({}); setRawUrls(""); setSharedTopics("");
  }, [contextSnapshot]);
  const urls = useMemo(() => {
    const seen = new Set<string>();
    return rawUrls.split(/[\n,\t ]+/).map(v => v.trim()).filter(Boolean).filter(value => {
      let normalized = value.toLowerCase().replace(/#.*$/, "").replace(/\/+$/, "");
      try { const url = new URL(value); normalized = `${url.protocol.toLowerCase()}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, "")}${url.search}`; } catch { /* backend validates malformed URLs */ }
      if (seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });
  }, [rawUrls]);
  const importMutation = useMutation({
    mutationFn: async () => {
      const expectedContext = contextSnapshot;
      if (expectedContext !== getTabContextSnapshot() || expectedContext !== lastContext.current) throw new Error("Workspace changed. Start this import in the selected workspace.");
      const r = await fetch("/api/catalog-imports", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ urls }),
      });
      if (expectedContext !== getTabContextSnapshot()) throw new Error("Workspace changed. This import response was discarded.");
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Could not start import");
      return r.json() as Promise<ImportJob>;
    },
    onSuccess: job => { setJobId(job.id); setRawUrls(""); },
    onError: (e: Error) => toast({ title: "Import could not start", description: e.message, variant: "destructive" }),
  });
  const { data: job } = useQuery<ImportJob>({
    queryKey: ["/api/catalog-imports", contextSnapshot, jobId],
    enabled: !!jobId && open,
    refetchInterval: q => {
      const rows = (q.state.data as ImportJob | undefined)?.rows ?? [];
      return rows.some(row => row.status === "pending" || row.status === "extracting") ? 1500 : false;
    },
    queryFn: async () => {
      const expectedContext = contextSnapshot;
      const r = await fetch(`/api/catalog-imports/${jobId}`, { credentials: "include" });
      if (expectedContext !== getTabContextSnapshot()) throw new Error("Workspace changed. This import review was discarded.");
      if (!r.ok) throw new Error("Could not load import review");
      return r.json();
    },
  });
  useEffect(() => {
    if (!job) return;
    setDrafts(previous => {
      const next = { ...previous };
      for (const row of job.rows) {
        if (!next[row.id]) next[row.id] = { ...row, topics: "", imageConfirmed: false };
        else if (next[row.id].status !== row.status) {
          next[row.id] = { ...next[row.id], ...row, topics: next[row.id].topics, imageConfirmed: next[row.id].imageConfirmed };
        } else {
          next[row.id] = { ...next[row.id], status: row.status, error: row.error, existingAssetId: row.existingAssetId, imageWarning: row.imageWarning };
        }
      }
      return next;
    });
  }, [job]);
  const retryMutation = useMutation({
    mutationFn: async (rowIds: string[]) => {
      const expectedContext = contextSnapshot;
      if (expectedContext !== getTabContextSnapshot() || expectedContext !== lastContext.current) throw new Error("Workspace changed. Retry from the selected workspace.");
      const r = await fetch(`/api/catalog-imports/${jobId}/retry`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rowIds }),
      });
      if (expectedContext !== getTabContextSnapshot()) throw new Error("Workspace changed. The retry response was discarded.");
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Retry failed");
      return r.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/api/catalog-imports", contextSnapshot, jobId] }),
    onError: (e: Error) => toast({ title: "Retry failed", description: e.message, variant: "destructive" }),
  });
  const saveMutation = useMutation({
    mutationFn: async () => {
      const expectedContext = contextSnapshot;
      if (expectedContext !== getTabContextSnapshot() || expectedContext !== lastContext.current) throw new Error("Workspace changed. Review the import in the selected workspace.");
      const rows = (job?.rows ?? []).filter(row => row.status === "ready").map(row => {
        const draft = drafts[row.id];
        return { id: row.id, title: draft.title?.trim() || "", description: draft.description || "", leadImageUrl: draft.leadImageUrl || "", content: draft.content || "", topics: draft.topics.split(",").map(x => x.trim()).filter(Boolean), imageConfirmed: draft.imageConfirmed };
      });
      if (rows.some(r => !r.title)) throw new Error("Every selected row needs a title.");
      if (rows.some(r => !r.leadImageUrl.trim())) throw new Error("Add the correct print artwork image for every row before importing.");
      if (rows.some(r => !r.imageConfirmed)) throw new Error("Confirm the artwork for each row before importing.");
      const known = new Set(knownTopics.map(topic => topic.toLocaleLowerCase()));
      const topics = Array.from(new Set([
        ...sharedTopics.split(",").map(value => value.trim()),
        ...rows.flatMap(row => row.topics),
      ].filter(Boolean))).filter(topic => !known.has(topic.toLocaleLowerCase()));
      for (const name of topics) {
        if (expectedContext !== getTabContextSnapshot()) throw new Error("Workspace changed. The import was discarded.");
        const tagResponse = await fetch("/api/content-topic-tags", {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
        });
        if (!tagResponse.ok && tagResponse.status !== 409) throw new Error((await tagResponse.json().catch(() => ({}))).error || `Could not save topic “${name}”`);
      }
      if (expectedContext !== getTabContextSnapshot()) throw new Error("Workspace changed. The import was discarded.");
      const r = await fetch(`/api/catalog-imports/${jobId}/import`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sharedTopics: sharedTopics.split(",").map(x => x.trim()).filter(Boolean), rows }),
      });
      if (expectedContext !== getTabContextSnapshot()) throw new Error("Workspace changed. The import response was discarded.");
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Import failed");
      return r.json();
    },
    onSuccess: (result: ImportJob) => {
      qc.invalidateQueries({ queryKey: ["/api/content-assets"] });
      qc.invalidateQueries({ queryKey: ["/api/content-topic-tags"] });
      qc.setQueryData(["/api/catalog-imports", contextSnapshot, jobId], result);
      toast({ title: "Catalog assets imported", description: "Your reviewed pages are now in Digital/Web Assets." });
      // Keep failed/pending pages visible and retryable after importing the ready rows.
      if (result.rows.some(row => !["imported", "duplicate"].includes(row.status))) return;
      setJobId(""); setDrafts({}); setSharedTopics(""); onOpenChange(false);
    },
    onError: (e: Error) => toast({ title: "Review needed", description: e.message, variant: "destructive" }),
  });
  const update = (id: string, patch: Partial<RowDraft>) => setDrafts(v => ({ ...v, [id]: { ...v[id], ...patch } }));
  const readyRows = job?.rows.filter(row => row.status === "ready") ?? [];
  const failedRows = job?.rows.filter(row => row.status === "failed") ?? [];
  const finishedRows = job?.rows.filter(row => ["ready", "failed", "duplicate", "imported"].includes(row.status)).length ?? 0;
  const close = (value: boolean) => {
    if (!value) { setJobId(""); setDrafts({}); setRawUrls(""); setSharedTopics(""); }
    onOpenChange(value);
  };
  return <Dialog open={open} onOpenChange={close}>
    <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Upload className="h-5 w-5 text-primary" /> Import catalog pages</DialogTitle>
        <DialogDescription>Extract public landing pages, review every artwork choice, then save each print as a Digital/Web Asset.</DialogDescription>
      </DialogHeader>
      {!jobId ? <div className="space-y-4">
        <div><Label>Landing-page URLs · up to 100</Label><Textarea rows={7} value={rawUrls} onChange={e => setRawUrls(e.target.value)} placeholder={"https://catalog.example/print-one\nhttps://catalog.example/print-two"} />
          <div className="mt-1 flex justify-between text-xs text-muted-foreground"><span>One URL per line. Repeated URLs are de-duplicated.</span><span>{urls.length} / 100</span></div></div>
        <Button onClick={() => importMutation.mutate()} disabled={!urls.length || urls.length > 100 || importMutation.isPending}>
          {importMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}Extract pages
        </Button>
      </div> : <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 p-3">
          <p className="text-sm font-medium">Review queue <span className="text-muted-foreground font-normal">· {finishedRows}/{job?.rows.length ?? 0} resolved</span></p>
          {failedRows.length > 0 && <Button size="sm" variant="outline" onClick={() => retryMutation.mutate(failedRows.map(row => row.id))} disabled={retryMutation.isPending}><RotateCcw className="h-4 w-4 mr-2" />Retry {failedRows.length} failed</Button>}
        </div>
        <div><Label>Shared topics</Label><Input value={sharedTopics} onChange={e => setSharedTopics(e.target.value)} placeholder="Product, Summer collection" /><p className="mt-1 text-xs text-muted-foreground">Comma-separated topics added to every imported print.</p></div>
        <div className="space-y-3">
          {(job?.rows ?? []).map(row => {
            const draft = drafts[row.id] ?? row as RowDraft;
            return <section key={row.id} className="rounded-lg border p-3 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><p className="font-medium text-sm truncate">{draft.title || row.url}</p><p className="text-xs text-muted-foreground truncate">{row.url}</p></div>
                <Badge variant={row.status === "ready" ? "secondary" : row.status === "failed" ? "destructive" : "outline"}>{row.status}</Badge>
              </div>
              {row.status === "failed" && <div className="flex items-center justify-between text-sm text-destructive"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" />{row.error || "Extraction failed"}</span><Button size="sm" variant="ghost" onClick={() => retryMutation.mutate([row.id])}><RotateCcw className="h-4 w-4 mr-1" />Retry</Button></div>}
              {row.status === "duplicate" && <p className="text-xs text-muted-foreground">Already exists in this catalog. It will not be overwritten.</p>}
              {row.status === "pending" || row.status === "extracting" ? <div className="h-16 animate-pulse rounded bg-muted" /> : null}
              {row.status === "ready" && <>
                {draft.leadImageUrl ? <img src={draft.leadImageUrl} alt="Artwork preview" className="max-h-64 w-full rounded-md object-contain bg-muted/30" /> : <div className="flex h-28 items-center justify-center gap-2 rounded-md border border-dashed text-xs text-muted-foreground"><ImageIcon className="h-4 w-4" />No artwork found — add the print image URL below</div>}
                {row.imageWarning && <p className="text-xs text-amber-700 flex gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{row.imageWarning}</p>}
                <div className="grid gap-3 sm:grid-cols-2"><div><Label>Print title</Label><Input value={draft.title || ""} onChange={e => update(row.id, { title: e.target.value })} /></div>
                  <div><Label>Artwork image URL</Label><Input value={draft.leadImageUrl || ""} onChange={e => update(row.id, { leadImageUrl: e.target.value, imageConfirmed: false })} placeholder="Use the print artwork, not the site logo" /></div></div>
                <Label className="flex items-center gap-2 text-xs font-normal"><input type="checkbox" disabled={!draft.leadImageUrl?.trim()} checked={draft.imageConfirmed} onChange={e => update(row.id, { imageConfirmed: e.target.checked })} />I reviewed this artwork for this print. Do not import with an unverified image.</Label>
                <Textarea rows={2} value={draft.description || ""} onChange={e => update(row.id, { description: e.target.value })} placeholder="Description" />
                <Input value={draft.topics} onChange={e => update(row.id, { topics: e.target.value })} placeholder="Per-print topics, comma separated" />
                {draft.content && <details><summary className="cursor-pointer text-xs text-muted-foreground">Extracted page text · editable</summary><Textarea className="mt-2 text-xs" rows={5} value={draft.content} onChange={e => update(row.id, { content: e.target.value })} /></details>}
              </>}
            </section>;
          })}
        </div>
        <div className="flex justify-between gap-2 border-t pt-3"><Button variant="ghost" onClick={() => { setJobId(""); setDrafts({}); }}>Start another batch</Button><Button onClick={() => saveMutation.mutate()} disabled={!readyRows.length || saveMutation.isPending || readyRows.some(row => !drafts[row.id]?.imageConfirmed || !drafts[row.id]?.leadImageUrl?.trim())}>{saveMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Import {readyRows.length} reviewed assets</Button></div>
      </div>}
    </DialogContent>
  </Dialog>;
}
