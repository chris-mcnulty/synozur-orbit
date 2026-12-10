import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ExternalLink, FileText, Library, Loader2, Plus, Search, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { getTabMarketId, getTabTenantId } from "@/lib/tabContext";

export interface CollateralItemDto {
  id: string;
  label: string | null;
  injectAtStep: number | null;
  sortOrder: number;
  keyPoints: string[];
  keyPointsReviewed: boolean;
  asset: { id: string; title: string; url: string | null; isExternal: boolean; assetType: string } | null;
  link: string | null;
  /** An uploaded file, sent through each person's own Orbit link. */
  hosted?: boolean;
  /** People it went to (approved or sent), and how many opened it. */
  opens?: { sent: number; opened: number };
}
interface Candidate {
  id: string; title: string; url: string | null; isExternal: boolean; assetType: string;
  summary: string | null; topics: string[]; shareable: boolean; hosted?: boolean; inPack: boolean;
}

const collateralPath = (campaignId: string) => `/api/sales-outreach/campaigns/${encodeURIComponent(campaignId)}/collateral`;
export const collateralKey = (campaignId: string) => [collateralPath(campaignId), getTabTenantId(), getTabMarketId()];
export const collateralTitle = (item: Pick<CollateralItemDto, "label" | "asset">) => item.label?.trim() || item.asset?.title || "Untitled asset";

/** The campaign's collateral pack, in the order drafts feature it. */
export function useCollateralPack(campaignId: string) {
  return useQuery<CollateralItemDto[]>({
    queryKey: collateralKey(campaignId),
    queryFn: async () => (await apiRequest("GET", collateralPath(campaignId))).json(),
  });
}

// apiRequest errors carry the server's message.
const errorText = (err: unknown) => (err instanceof Error && err.message) || "Something went wrong.";

function KeyPointsEditor({ item, canEdit, busy, onSave, onConfirm }: { item: CollateralItemDto; canEdit: boolean; busy: boolean; onSave: (points: string[]) => void; onConfirm: () => void }) {
  const initial = item.keyPoints.join("\n");
  const [text, setText] = useState(initial);
  useEffect(() => setText(initial), [initial]);
  const dirty = text !== initial;
  if (!canEdit) {
    return item.keyPoints.length
      ? <ul className="list-disc pl-5 text-sm text-muted-foreground space-y-0.5">{item.keyPoints.map((p) => <li key={p}>{p}</li>)}</ul>
      : <p className="text-xs text-muted-foreground">No key points yet.</p>;
  }
  return (
    <div className="space-y-1.5">
      {!item.keyPointsReviewed && item.keyPoints.length > 0 && !dirty && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/[0.06] px-2.5 py-1.5 text-xs" data-testid={`key-points-unreviewed-${item.id}`}>
          <span>Not reviewed yet. Orbit suggested these from the summary; check they frame the piece the way you want before drafts use them.</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={onConfirm} data-testid={`button-confirm-key-points-${item.id}`}>Looks right</Button>
        </div>
      )}
      <Textarea
        rows={Math.min(6, Math.max(2, item.keyPoints.length + 1))}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="One point per line: what the asset says that drafts may cite."
        aria-label={`Key points for ${collateralTitle(item)}`}
        data-testid={`textarea-key-points-${item.id}`}
      />
      {dirty && (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => onSave(text.split("\n"))} data-testid={`button-save-key-points-${item.id}`}>Save key points</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setText(initial)}>Cancel</Button>
        </div>
      )}
    </div>
  );
}

function AddFromLibraryDialog({ campaignId, open, onOpenChange, onAdd, adding }: {
  campaignId: string; open: boolean; onOpenChange: (open: boolean) => void; onAdd: (assetId: string) => void; adding: string | null;
}) {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const candidates = useQuery<Candidate[]>({
    queryKey: [...collateralKey(campaignId), "candidates", debounced],
    queryFn: async () => (await apiRequest("GET", `${collateralPath(campaignId)}/candidates${debounced ? `?q=${encodeURIComponent(debounced)}` : ""}`)).json(),
    enabled: open,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add collateral from your library</DialogTitle>
          <DialogDescription>White papers, articles and case studies from Digital/Web Assets. Each person gets their own link; uploaded files are sent that way without being made public.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search by title or description…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search library assets" />
        </div>
        {candidates.isLoading ? (
          <div className="h-24 animate-pulse rounded bg-muted" aria-label="Loading library assets" />
        ) : candidates.isError ? (
          <p role="alert" className="text-sm text-destructive">The library couldn't load{candidates.error instanceof Error && candidates.error.message ? `: ${candidates.error.message}` : "."} <Button variant="link" className="h-auto p-0" onClick={() => candidates.refetch()}>Retry</Button></p>
        ) : !candidates.data?.length ? (
          <p className="text-sm text-muted-foreground" data-testid="text-no-candidates">No matching assets. Add papers and articles in Digital/Web Assets first.</p>
        ) : (
          <ul className="divide-y" data-testid="list-collateral-candidates">
            {candidates.data.map((c) => (
              <li key={c.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium text-sm">{c.title}</p>
                  <div className="flex flex-wrap gap-1">
                    {c.isExternal && <Badge variant="outline" className="text-[10px]">External article</Badge>}
                    {c.topics.slice(0, 3).map((t) => <Badge key={t} variant="secondary" className="text-[10px]">{t}</Badge>)}
                  </div>
                  {c.summary && <p className="text-xs text-muted-foreground line-clamp-2">{c.summary}</p>}
                  {c.hosted && <p className="text-xs text-muted-foreground">Uploaded file: sent as each person's private Orbit link, not published.</p>}
                  {!c.shareable && <p className="text-xs text-amber-700 dark:text-amber-400">No web address or file to send.</p>}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={c.inPack || !c.shareable || !!adding}
                  onClick={() => onAdd(c.id)}
                  data-testid={`button-add-collateral-${c.id}`}
                >
                  {adding === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : c.inPack ? "In pack" : <><Plus className="h-3.5 w-3.5 mr-1" />Add</>}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The campaign's collateral pack. Drafts feature one item per cadence step,
 * as a link from the seller's own mailbox, in pack order, skipping anything
 * the person already received. An item can be pinned to a specific step.
 */
export function CollateralPackCard({ campaignId, canEdit }: { campaignId: string; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const pack = useCollateralPack(campaignId);
  const [addOpen, setAddOpen] = useState(false);
  const [error, setError] = useState("");
  const items = pack.data ?? [];

  const change = useMutation({
    mutationFn: async (action:
      | { type: "add"; assetId: string }
      | { type: "update"; id: string; patch: { keyPoints?: string[]; keyPointsReviewed?: true; injectAtStep?: number | null } }
      | { type: "remove"; id: string }
      | { type: "order"; itemIds: string[] }) => {
      const base = collateralPath(campaignId);
      const res = action.type === "add" ? await apiRequest("POST", base, { contentAssetId: action.assetId })
        : action.type === "update" ? await apiRequest("PATCH", `${base}/${encodeURIComponent(action.id)}`, action.patch)
        : action.type === "remove" ? await apiRequest("DELETE", `${base}/${encodeURIComponent(action.id)}`)
        : await apiRequest("PUT", `${base}/order`, { itemIds: action.itemIds });
      return (await res.json()) as CollateralItemDto[];
    },
    onSuccess: (next) => {
      setError("");
      queryClient.setQueryData(collateralKey(campaignId), next);
      queryClient.invalidateQueries({ queryKey: [...collateralKey(campaignId), "candidates"] });
    },
    onError: (err) => setError(errorText(err)),
  });
  const busy = change.isPending;
  const adding = change.isPending && change.variables?.type === "add" ? change.variables.assetId : null;
  const move = (index: number, delta: number) => {
    const ids = items.map((i) => i.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + delta, 0, id);
    change.mutate({ type: "order", itemIds: ids });
  };

  return (
    <Card data-testid="card-collateral-pack">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2"><Library className="h-4 w-4" /> Collateral</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Each draft features the next item here, as that person's own link, skipping anything they already received. Drafts cite only the key points you keep. Pin an item to put it on a specific cadence step (one item per step; pinning moves an earlier pin). Opens are counted per person; automated link checkers can occasionally count as opens.
            </p>
          </div>
          {canEdit && <Button size="sm" variant="outline" onClick={() => setAddOpen(true)} data-testid="button-add-collateral"><Plus className="h-3.5 w-3.5 mr-1" />Add from library</Button>}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {pack.isLoading ? (
          <div className="h-16 animate-pulse rounded bg-muted" aria-label="Loading collateral" />
        ) : pack.isError ? (
          <p role="alert" className="text-sm text-destructive">Collateral couldn't load. <Button variant="link" className="h-auto p-0" onClick={() => pack.refetch()}>Retry</Button></p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="text-no-collateral">No collateral yet. Drafts follow the campaign brief without featuring an asset.</p>
        ) : (
          <ol className="space-y-3" data-testid="list-collateral">
            {items.map((item, index) => (
              <li key={item.id} className="rounded-lg border p-3 space-y-2" data-testid={`collateral-item-${item.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-sm flex items-center gap-1.5">
                      <span className="text-muted-foreground tabular-nums">{index + 1}.</span>
                      <FileText className="h-3.5 w-3.5 shrink-0" />
                      {collateralTitle(item)}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                      {item.asset?.isExternal && <Badge variant="outline" className="text-[10px]">External, credited</Badge>}
                      {item.link
                        ? <a href={item.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground underline underline-offset-2">Open link <ExternalLink className="h-3 w-3" /></a>
                        : item.hosted
                          ? <span className="text-muted-foreground">Uploaded file, sent as each person's private link</span>
                          : <span className="text-amber-700 dark:text-amber-400">Nothing to link: drafts will name it only.</span>}
                      {!!item.opens?.sent && (
                        <span className="text-muted-foreground" data-testid={`text-collateral-opens-${item.id}`}>
                          · Opened by {item.opens.opened} of {item.opens.sent} {item.opens.sent === 1 ? "person" : "people"}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <select
                      className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                      value={item.injectAtStep ?? ""}
                      disabled={!canEdit || busy}
                      onChange={(e) => change.mutate({ type: "update", id: item.id, patch: { injectAtStep: e.target.value ? Number(e.target.value) : null } })}
                      aria-label={`Cadence step for ${collateralTitle(item)}`}
                      data-testid={`select-collateral-step-${item.id}`}
                    >
                      <option value="">In order</option>
                      {Array.from({ length: 8 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Step {n} only</option>)}
                    </select>
                    {canEdit && (
                      <>
                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy || index === 0} onClick={() => move(index, -1)} aria-label={`Move ${collateralTitle(item)} up`}><ArrowUp className="h-3.5 w-3.5" /></Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy || index === items.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${collateralTitle(item)} down`}><ArrowDown className="h-3.5 w-3.5" /></Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} onClick={() => change.mutate({ type: "remove", id: item.id })} aria-label={`Remove ${collateralTitle(item)}`} data-testid={`button-remove-collateral-${item.id}`}><Trash2 className="h-3.5 w-3.5" /></Button>
                      </>
                    )}
                  </div>
                </div>
                <KeyPointsEditor item={item} canEdit={canEdit} busy={busy} onSave={(keyPoints) => change.mutate({ type: "update", id: item.id, patch: { keyPoints } })}
                  onConfirm={() => change.mutate({ type: "update", id: item.id, patch: { keyPointsReviewed: true } })} />
              </li>
            ))}
          </ol>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </CardContent>
      {canEdit && <AddFromLibraryDialog campaignId={campaignId} open={addOpen} onOpenChange={setAddOpen} adding={adding} onAdd={(assetId) => change.mutate({ type: "add", assetId })} />}
    </Card>
  );
}
