import { useEffect, useMemo, useState } from "react";
import { Check, Image as ImageIcon, Maximize2, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";

export interface EventArtwork {
  id: string;
  role: string;
  sessionId?: string | null;
  source: string;
  fileUrl?: string | null;
  name?: string | null;
  createdAt: string;
  status: string;
  renderDirty?: boolean;
  renderError?: string | null;
  reviewRequired?: boolean;
  contextToken?: string | null;
  sessionTitle?: string;
  sessionStart?: string | null;
}

export interface ArtworkContext {
  eventName: string;
  startDate?: string | null;
  endDate?: string | null;
  website?: string | null;
}

export function orderEventArtwork(images: EventArtwork[]) {
  return [...images].sort((left, right) => {
    const leftAnchor = left.role === "anchor" && !left.sessionId;
    const rightAnchor = right.role === "anchor" && !right.sessionId;
    if (leftAnchor !== rightAnchor) return leftAnchor ? -1 : 1;
    const leftDate = leftAnchor ? left.createdAt : left.sessionStart || left.createdAt;
    const rightDate = rightAnchor ? right.createdAt : right.sessionStart || right.createdAt;
    return new Date(leftDate).getTime() - new Date(rightDate).getTime() || left.id.localeCompare(right.id);
  });
}

export interface ArtworkPost {
  id: string;
  platform: string;
  content: string;
  status: string;
  scheduledDate?: string | null;
  publishedAt?: string | null;
  exportedAt?: string | null;
  publishClaimToken?: string | null;
  publishAttemptCount?: number | null;
  deliveryMode?: string | null;
}

function labelDate(value?: string | null) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function dateTimeLabel(value?: string | null) {
  if (!value) return "Not set";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not set"
    : `${date.toLocaleString(undefined, { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC`;
}

export function EventArtworkScope({
  conferenceId,
  images,
  selectedImageIds,
  onSaved,
  mode = "graphics",
  context,
  onOpenGraphics,
}: {
  conferenceId: string;
  images: EventArtwork[];
  selectedImageIds: string[] | null;
  onSaved: () => void;
  mode?: "graphics" | "generate";
  context?: ArtworkContext;
  onOpenGraphics?: (image?: EventArtwork) => void;
}) {
  const { toast } = useToast();
  const active = useMemo(() => orderEventArtwork(images.filter((image) => image.status !== "archived")), [images]);
  const initialIds = selectedImageIds ?? [];
  const [selected, setSelected] = useState<string[]>(initialIds);
  const [saving, setSaving] = useState(false);
  const [inspect, setInspect] = useState<EventArtwork | null>(null);
  const [reviewConfirm, setReviewConfirm] = useState<EventArtwork | null>(null);

  useEffect(() => {
    setSelected(selectedImageIds ?? []);
  }, [JSON.stringify(selectedImageIds ?? [])]);

  const selectedSet = new Set(selected);
  const selectedImages = active.filter((image) => selectedSet.has(image.id));
  const anchorSelected = selectedImages.some((image) => image.role === "anchor" && !image.sessionId);
  const missingIds = selected.filter((imageId) => !active.some((image) => image.id === imageId));
  const needsReview = selectedImages.filter((image) => image.reviewRequired);
  const stale = selectedImages.filter((image) => image.renderDirty || image.renderError);
  const unrendered = selectedImages.filter((image) => !image.fileUrl);
  const missingContext = selectedImages.some((image) => !image.contextToken);
  const ready = anchorSelected && selectedImages.length > 0 && missingIds.length === 0 && needsReview.length === 0 && stale.length === 0 && unrendered.length === 0 && !missingContext;

  const persist = async (next: string[]) => {
    if (next.some((imageId) => !active.some((image) => image.id === imageId))) {
      toast({ title: "Remove unavailable artwork first", description: "The saved selection includes an archived or missing image. Keep a current anchor selected, then remove unavailable IDs.", variant: "destructive" });
      return;
    }
    if (!next.some((imageId) => active.some((image) => image.id === imageId && image.role === "anchor" && !image.sessionId))) {
      toast({ title: "Keep at least one event anchor", description: "An anchor graphic is required for event promotion.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const orderedNext = active.filter((image) => next.includes(image.id)).map((image) => image.id);
      const response = await fetch(`/api/conferences/${conferenceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ selectedImageIds: orderedNext }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Could not save artwork selection");
      // Let the refetched server selection drive both these checkboxes and the
      // parent's Generate action; never display a scope it cannot submit yet.
      onSaved();
    } catch (error) {
      toast({ title: "Selection not saved", description: error instanceof Error ? error.message : "Try again.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const toggle = (image: EventArtwork) => {
    const next = selectedSet.has(image.id)
      ? selected.filter((id) => id !== image.id)
      : [...selected.filter((id) => active.some((candidate) => candidate.id === id)), image.id];
    void persist(next);
  };

  const acknowledge = async () => {
    if (!reviewConfirm?.fileUrl || !reviewConfirm.contextToken) {
      toast({ title: "Artwork review unavailable", description: "Reload the event to get the current review token.", variant: "destructive" });
      return;
    }
    try {
      const response = await fetch(`/api/conference-images/${encodeURIComponent(reviewConfirm.id)}/review-artwork`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ fileUrl: reviewConfirm.fileUrl, contextToken: reviewConfirm.contextToken }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Could not record artwork review");
      toast({ title: "Visual review recorded", description: "The artwork was marked reviewed for these event details." });
      setReviewConfirm(null);
      onSaved();
    } catch (error) {
      toast({ title: "Review not recorded", description: error instanceof Error ? error.message : "Try again.", variant: "destructive" });
    }
  };

  const imageCard = (image: EventArtwork) => {
    const chosen = selectedSet.has(image.id);
    const imageLabel = image.sessionTitle || (image.role === "anchor" ? "Event anchor" : "Session artwork");
    return (
      <div key={image.id} className={`overflow-hidden rounded-md border bg-background ${chosen ? "border-primary ring-1 ring-primary/40" : "border-border"}`}>
        <div className="relative">
          <button type="button" className="block w-full" onClick={() => setInspect(image)} aria-label={`Inspect ${imageLabel} ${image.id}`}>
            {image.fileUrl ? <img src={image.fileUrl} alt={image.name || imageLabel} className="aspect-video w-full bg-muted/30 object-contain" /> : <div className="flex aspect-video items-center justify-center bg-muted"><ImageIcon className="h-6 w-6 text-muted-foreground" /></div>}
          </button>
          <Button type="button" size="icon" variant="secondary" className="absolute right-2 top-2 h-8 w-8" onClick={() => setInspect(image)} aria-label="Enlarge artwork">
            <Maximize2 className="h-4 w-4" />
          </Button>
          {chosen && <Badge className="absolute left-2 top-2 gap-1"><Check className="h-3 w-3" />Selected</Badge>}
        </div>
        <div className="space-y-2 p-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <Checkbox aria-label={`Use ${image.name || imageLabel} (${image.id})`} checked={chosen} disabled={saving || (chosen && image.role === "anchor" && !image.sessionId && selectedImages.filter((item) => item.role === "anchor" && !item.sessionId).length === 1)} onCheckedChange={() => toggle(image)} />
            <span className="min-w-0 break-words">{image.name || imageLabel}<span className="block text-xs font-normal text-muted-foreground">{imageLabel}</span></span>
          </label>
          <div className="space-y-1 text-[11px] text-muted-foreground">
            <p className="break-all font-mono">ID {image.id}</p>
            <div className="flex flex-wrap gap-x-3 gap-y-1"><span>Source: {image.source}</span><span>Added: {labelDate(image.createdAt)}</span><span>{image.role === "anchor" ? "Event pool" : "Session pool"}</span></div>
          </div>
          {!image.fileUrl && <div className="rounded bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">This image is in the pool but has no current render yet. Render it in Graphics before selecting it for generation.
            {onOpenGraphics && <Button size="sm" variant="outline" className="ml-2 h-7" onClick={() => onOpenGraphics(image)}>Open Graphics</Button>}
          </div>}
          {image.renderDirty || image.renderError ? (
            <p className="flex items-center gap-1.5 text-xs text-amber-700"><TriangleAlert className="h-3.5 w-3.5 shrink-0" />{image.renderError ? "Render failed — fix in Graphics" : "Stale render — refresh in Graphics before generation"}</p>
          ) : null}
          {!image.contextToken && <p className="text-xs text-amber-700">Current artwork context is unavailable. Reload the event before using this image.</p>}
          {image.reviewRequired ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
              <span>Review the printed event details.</span>
              <Button size="sm" variant="outline" className="h-7" disabled={!image.fileUrl} onClick={() => { setInspect(image); setReviewConfirm(image); }}>Review artwork</Button>
            </div>
          ) : image.fileUrl && image.contextToken && !image.renderDirty && !image.renderError ? <p className="flex items-center gap-1 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />{image.source === "uploaded" ? "Reviewed" : "Rendered"} for current event details</p> : <p className="text-xs text-muted-foreground">Review status applies to the current render after it is refreshed.</p>}
        </div>
      </div>
    );
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span>{mode === "generate" ? "Exact artwork scope" : "Current event artwork"}</span>
          <Badge variant={ready ? "secondary" : "outline"}>{selectedImages.length} selected</Badge>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Choose the event anchor and any session graphics for this event's posts. For main-event-only posts, anchors rotate oldest-first. With sessions, selected anchors and session moments are shuffled together; each session keeps its own graphic. Image count does not change post volume.
          {selectedImageIds === null && <strong className="ml-1 text-foreground">No selection is saved yet — choose deliberately; legacy images are not assumed.</strong>}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {active.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{active.map(imageCard)}</div> : (
          <div className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">No active rendered artwork yet. Add and render graphics in the Graphics tab.</div>
        )}
        {missingIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 p-3 text-sm">
            <p className="text-destructive">One or more previously selected images are no longer active. Choose a current image, then remove unavailable IDs.</p>
            <Button type="button" variant="outline" size="sm" disabled={saving || !anchorSelected} onClick={() => void persist(selected.filter((imageId) => active.some((image) => image.id === imageId)))}>
              Remove unavailable IDs
            </Button>
          </div>
        )}
        {mode === "generate" && (
          <div className={`rounded-md border p-3 text-sm ${ready ? "border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/20" : "border-amber-300 bg-amber-50/60 dark:bg-amber-950/20"}`}>
            {ready ? "Ready: the selected rendered previews above are the exact image pool sent to generation." : "Generation is blocked until at least one anchor is selected and every selected image has a current context, render, and visual review. Resolve stale composites in Graphics first."}
          </div>
        )}
        {saving && <p className="flex items-center gap-2 text-xs text-muted-foreground"><RefreshCw className="h-3 w-3 animate-spin" />Saving artwork scope…</p>}
      </CardContent>
      <Dialog open={!!inspect} onOpenChange={(open) => { if (!open) { setInspect(null); setReviewConfirm(null); } }}>
        <DialogContent className="max-w-4xl">
          <DialogHeader><DialogTitle>{inspect?.name || inspect?.sessionTitle || "Artwork inspection"} <span className="font-mono text-xs font-normal text-muted-foreground">· {inspect?.id}</span></DialogTitle></DialogHeader>
          {inspect?.fileUrl && <img src={inspect.fileUrl} alt={inspect.name || "Full-size event artwork"} className="max-h-[68vh] w-full rounded-md border bg-muted/30 object-contain" />}
          {inspect && <div className="space-y-2 text-xs text-muted-foreground">
            <p className="break-all font-mono">Artwork ID: {inspect.id}</p>
            <div className="flex flex-wrap gap-x-5 gap-y-1"><span>Source: {inspect.source}</span><span>Added: {labelDate(inspect.createdAt)}</span><span>Type: {inspect.role === "anchor" ? "Event anchor" : "Session graphic"}</span></div>
          </div>}
          {reviewConfirm && inspect?.id === reviewConfirm.id && context && (
            <div className="grid gap-2 rounded-md border bg-muted/30 p-3 text-sm sm:grid-cols-2">
              <div><span className="text-xs text-muted-foreground">Current event</span><p className="font-medium">{context.eventName}</p></div>
              <div><span className="text-xs text-muted-foreground">Event date / time</span><p>{dateTimeLabel(context.startDate)}{context.endDate && context.endDate !== context.startDate ? ` – ${dateTimeLabel(context.endDate)}` : ""}</p></div>
              {inspect.sessionTitle && <div><span className="text-xs text-muted-foreground">Artwork session</span><p className="font-medium">{inspect.sessionTitle}</p></div>}
              {inspect.sessionStart && <div><span className="text-xs text-muted-foreground">Session date / time</span><p>{dateTimeLabel(inspect.sessionStart)}</p></div>}
              <div className="sm:col-span-2"><span className="text-xs text-muted-foreground">Registration website</span><p className="break-all">{context.website || "Not set"}</p></div>
            </div>
          )}
          {reviewConfirm && inspect?.id === reviewConfirm.id && (
            <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/25">
              <p className="font-medium">Confirm the image itself—not OCR or an automatic update.</p>
              <p className="text-muted-foreground">Check the printed event name, date, time, and registration details against the current event. Orbit does not read or change artwork text automatically.</p>
              <Button onClick={acknowledge} className="gap-2"><ShieldCheck className="h-4 w-4" />I checked the printed details</Button>
            </div>
          )}
          {inspect?.reviewRequired && !reviewConfirm && <Button variant="outline" onClick={() => setReviewConfirm(inspect)}>Confirm visual review</Button>}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export function EventPostArtworkRepair({ conferenceId, posts, images, onRepaired }: {
  conferenceId: string;
  posts: ArtworkPost[];
  images: EventArtwork[];
  onRepaired: () => void;
}) {
  const { toast } = useToast();
  const [postIds, setPostIds] = useState<string[]>([]);
  const [imageId, setImageId] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [inspect, setInspect] = useState<EventArtwork | null>(null);
  const eligible = posts.filter((post) =>
    ["draft", "approved"].includes(post.status) && post.deliveryMode !== "csv" && post.deliveryMode !== "csv_only" &&
    !post.scheduledDate && !post.publishedAt && !post.exportedAt &&
    !post.publishClaimToken && !(post.publishAttemptCount && post.publishAttemptCount > 0)
  );
  const replacementPool = images.filter((image) => image.status !== "archived" && !!image.fileUrl && !image.reviewRequired && !image.renderDirty && !image.renderError);
  const chosenImage = replacementPool.find((image) => image.id === imageId);
  const togglePost = (id: string) => setPostIds((old) => old.includes(id) ? old.filter((value) => value !== id) : [...old, id]);
  const commit = async () => {
    if (!chosenImage?.fileUrl || !chosenImage.contextToken || postIds.length === 0) return;
    if (!window.confirm(`Replace artwork on exactly ${postIds.length} selected post${postIds.length === 1 ? "" : "s"}? The operation is all-or-nothing and never changes post copy.`)) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/conferences/${conferenceId}/replace-post-artwork`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ postIds, imageId: chosenImage.id, fileUrl: chosenImage.fileUrl, contextToken: chosenImage.contextToken }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Artwork replacement failed");
      toast({ title: "Post artwork replaced", description: typeof data.updated === "number" ? `${data.updated} posts updated. Post copy and history were preserved.` : "Replacement completed. Post copy and history were preserved." });
      setPostIds([]);
      onRepaired();
      setOpen(false);
    } catch (error) {
      toast({ title: "No posts changed", description: error instanceof Error ? error.message : "Try again.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex justify-end">
      {eligible.length > 0 && replacementPool.length > 0 && <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>Repair artwork on existing drafts</Button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl">
          <DialogHeader><DialogTitle>Repair artwork on existing drafts</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Select exact eligible posts, then choose a reviewed current image. Posts already scheduled, published, exported, claimed, attempted, or marked CSV delivery are excluded. The server rechecks eligibility and applies replacements atomically.</p>
          <div className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="max-h-52 space-y-2 overflow-y-auto rounded-md border p-2">
            {eligible.length ? eligible.map((post) => <label key={post.id} className="flex cursor-pointer items-start gap-2 rounded p-2 hover:bg-muted/50">
              <Checkbox checked={postIds.includes(post.id)} onCheckedChange={() => togglePost(post.id)} />
              <span className="min-w-0"><span className="block font-mono text-xs">{post.id}</span><span className="block truncate text-xs text-muted-foreground">{post.platform} · {post.status} · {(post.content || "").slice(0, 72)}</span></span>
            </label>) : <p className="p-3 text-sm text-muted-foreground">No posts currently match the local eligibility checks.</p>}
          </div>
          <div className="max-h-52 space-y-2 overflow-y-auto rounded-md border p-2">
            {replacementPool.length ? replacementPool.map((image) => <button type="button" key={image.id} onClick={() => setImageId(image.id)} className={`flex w-full items-center gap-3 rounded border p-2 text-left ${imageId === image.id ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "border-transparent hover:bg-muted/50"}`}>
              <img src={image.fileUrl!} alt={image.name || "Replacement artwork"} className="h-14 w-20 rounded bg-muted/30 object-contain" />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{image.name || image.role}</span><span className="block font-mono text-[10px] text-muted-foreground">{image.id}</span><span className="text-[10px] text-muted-foreground">{labelDate(image.createdAt)} · {image.source}</span></span>
              {imageId === image.id && <Check className="h-4 w-4 text-primary" />}
            </button>) : <p className="p-3 text-sm text-muted-foreground">No reviewed, current rendered images are available.</p>}
          </div>
        </div>
        {chosenImage && <div className="flex items-center gap-3 rounded-md border p-2"><button type="button" onClick={() => setInspect(chosenImage)} aria-label="Enlarge selected replacement"><img src={chosenImage.fileUrl!} alt="Selected replacement preview" className="h-16 w-24 rounded bg-muted/30 object-contain" /></button><p className="break-all text-xs text-muted-foreground">Exact replacement preview · {chosenImage.id} · {labelDate(chosenImage.createdAt)}</p></div>}
        <Button onClick={commit} disabled={!postIds.length || !chosenImage || busy} className="gap-2">{busy ? "Replacing…" : `Replace artwork on ${postIds.length} selected post${postIds.length === 1 ? "" : "s"}`}</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!inspect} onOpenChange={(isOpen) => { if (!isOpen) setInspect(null); }}><DialogContent className="max-w-4xl"><DialogHeader><DialogTitle>Replacement artwork preview</DialogTitle></DialogHeader>{inspect?.fileUrl && <img src={inspect.fileUrl} alt="Full-size replacement artwork" className="max-h-[70vh] w-full bg-muted/20 object-contain" />}<p className="break-all font-mono text-xs text-muted-foreground">{inspect?.id}</p></DialogContent></Dialog>
    </div>
  );
}
