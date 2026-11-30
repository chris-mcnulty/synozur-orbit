import { useState, useMemo, useEffect, useSyncExternalStore } from "react";
import { thumbnailUrl } from "@/components/ui/optimized-thumbnail";
import { useParams, Link } from "wouter";
import AppLayout from "@/components/layout/AppLayout";
import EventBulkExportDialog from "@/components/marketing/EventBulkExportDialog";
import { EventArtworkScope, EventPostArtworkRepair, orderEventArtwork } from "@/components/marketing/EventArtworkScope";
import { ArtworkChoicePicker } from "@/components/marketing/ArtworkChoicePicker";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getTabMarketId } from "@/lib/tabContext";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import { rejectedBatchAccountIds } from "@/lib/conference-regeneration";
import { archiveEventPoolImage } from "@/lib/conference-image-pool";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeft, Plus, Trash2, Image as ImageIcon, Sparkles, Upload, RefreshCw, Calendar, Download, Pencil, CheckCircle2, Ban, X, ExternalLink } from "lucide-react";
import type { EventPresence } from "@shared/conference-meetings";

interface Speaker {
  name: string;
  isStaff: boolean;
}
interface Session {
  id: string;
  title: string;
  speaker?: string | null;
  speakers?: Speaker[] | null;
  sessionType?: string | null;
  track?: string | null;
  room?: string | null;
  sessionStart?: string | null;
  abstract?: string | null;
  url?: string | null;
  sortOrder: number;
}

const SESSION_TYPE_OPTIONS = ["BREAKOUT", "WORKSHOP", "KEYNOTE", "MEETUP"];

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

// Session times are floating wall-clock values stored as UTC. Always render in
// UTC so the time shows exactly as it was entered, regardless of viewer timezone.
function formatSessionDateTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    timeZone: "UTC",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

// "YYYY-MM-DDTHH:mm" in UTC — used for CSV export and datetime-local editing so
// the wall-clock round-trips without timezone shifting.
function toWallClock(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

// "YYYY-MM-DD" in UTC for <input type="date"> round-tripping without tz shift.
function toDateInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

function speakersDisplay(s: Session): string {
  if (s.speakers && s.speakers.length) {
    return s.speakers.map((sp) => (sp.isStaff ? `${sp.name} (staff)` : sp.name)).join(", ");
  }
  return s.speaker ?? "";
}

// ─── CSV helpers (export round-trips with the bulk importer) ──────────────────
function csvEscape(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
function speakersToCell(speakers?: Speaker[] | null, legacy?: string | null): string {
  if (speakers && speakers.length) {
    return speakers.map((s) => (s.isStaff ? `${s.name} *` : s.name)).join("; ");
  }
  return legacy ?? "";
}
function parseSpeakersCell(cell: string): Speaker[] {
  return cell
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const isStaff = /\*\s*$/.test(s);
      return { name: s.replace(/\*\s*$/, "").trim(), isStaff };
    })
    .filter((s) => s.name);
}
function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === delim) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}
function exportSessionsCsv(eventName: string, sessions: Session[]): void {
  const header = ["Title", "Type", "Speakers", "Track", "Room", "Start", "URL"];
  const lines = [header.join(",")];
  for (const s of sessions) {
    lines.push(
      [
        s.title ?? "",
        s.sessionType ?? "",
        speakersToCell(s.speakers, s.speaker),
        s.track ?? "",
        s.room ?? "",
        toWallClock(s.sessionStart),
        s.url ?? "",
      ]
        .map((v) => csvEscape(String(v)))
        .join(","),
    );
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(eventName || "event").replace(/[^\w.-]+/g, "_")}-sessions.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
interface ConfImage {
  id: string;
  brandAssetId?: string | null;
  sessionId?: string | null;
  role: string;
  source: string;
  name?: string | null;
  imagePrompt?: string | null;
  templateAssetId?: string | null;
  backgroundId?: string | null;
  sourceImageId?: string | null;
  fileUrl?: string | null;
  overlayHeadline?: string | null;
  overlaySupportingText?: string | null;
  renderDirty?: boolean;
  renderError?: string | null;
  sourceRequired?: boolean;
  reviewRequired?: boolean;
  contextToken?: string | null;
  status: string;
  createdAt: string;
}
interface ConferenceBackground {
  id: string;
  name?: string | null;
  fileUrl: string;
  fileType?: string | null;
  categoryName?: string | null;
  createdAt?: string | null;
}
interface Conference {
  id: string;
  name: string;
  description?: string | null;
  location?: string | null;
  website?: string | null;
  eventHashtag?: string | null;
  discountStatement?: string | null;
  boothDetails?: string | null;
  thematicBrief?: string | null;
  alwaysHashtags?: string[] | null;
  startDate?: string | null;
  endDate?: string | null;
  promoStartDate?: string | null;
  promoEndDate?: string | null;
  includeSaturday?: boolean;
  includeSunday?: boolean;
  postsPerDay: number;
  anchorPostCount: number;
  variantsPerPost: number;
  campaignId?: string | null;
  status: string;
  sessions: Session[];
  images: ConfImage[];
  selectedImageIds?: string[] | null;
  eventLogoFileUrl?: string | null;
  eventLogoFileType?: string | null;
  presence?: EventPresence | null;
}
interface Post {
  id: string;
  socialAccountId?: string | null;
  platform: string;
  content: string;
  hashtags?: string[];
  postRole?: string | null;
  conferenceSessionId?: string | null;
  variantGroup?: string | null;
  scheduledDate?: string | null;
  overrideImageUrl?: string | null;
  status: string;
  deliveryMode?: string | null;
  exportedAt?: string | null;
  publishedAt?: string | null;
  publishClaimToken?: string | null;
  publishAttemptCount?: number | null;
}
interface SocialAccount {
  id: string;
  platform: string;
  accountName: string;
}
interface BrandAsset {
  id: string;
  name: string;
  fileUrl?: string | null;
  fileType?: string | null;
  status?: string;
  categoryName?: string | null;
  createdAt?: string | null;
}

async function uploadFile(file: File): Promise<string> {
  const reqRes = await fetch("/api/uploads/request-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type }),
  });
  if (!reqRes.ok) throw new Error((await reqRes.json().catch(() => ({}))).error || "Upload request failed");
  const { uploadURL, objectPath } = await reqRes.json();
  const putRes = await fetch(uploadURL, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
  if (!putRes.ok) throw new Error("File upload failed");
  return objectPath;
}

const CONFERENCE_TABS = ["sessions", "graphics", "generate"] as const;
type ConferenceTab = typeof CONFERENCE_TABS[number];

function getConferenceTabFromHash(): ConferenceTab {
  const hash = window.location.hash.replace("#", "");
  return (CONFERENCE_TABS as readonly string[]).includes(hash) ? (hash as ConferenceTab) : "sessions";
}

export default function ConferenceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const contextSnapshot = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<ConferenceTab>(getConferenceTabFromHash);
  const confKey = ["/api/conferences", getTabMarketId(), id, contextSnapshot];

  useEffect(() => {
    const onHashChange = () => setActiveTab(getConferenceTabFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    setActiveTab(getConferenceTabFromHash());
  }, [id]);

  const { data: conf, isLoading } = useQuery<Conference>({
    queryKey: confKey,
    queryFn: async () => {
      const r = await fetch(`/api/conferences/${id}`, { credentials: "include" });
      if (!r.ok) throw new Error("Not found");
      return r.json();
    },
  });

  // Accounts are scoped to the event's own market (the active context always
  // matches the conference's market, since the page 404s otherwise). This keeps
  // each client/market's social accounts isolated — never shared across markets.
  const { data: accounts = [] } = useQuery<SocialAccount[]>({
    queryKey: ["/api/social-accounts", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/social-accounts", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
  });

  const { data: brandAssets = [] } = useQuery<BrandAsset[]>({
    queryKey: ["/api/brand-assets", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/brand-assets", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
  });

  const { data: backgrounds = [], refetch: refetchBackgrounds } = useQuery<ConferenceBackground[]>({
    queryKey: ["/api/conferences", getTabMarketId(), id, "backgrounds"],
    queryFn: async () => {
      const r = await fetch(`/api/conferences/${id}/backgrounds`, { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: !!id,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: confKey });
    refetchBackgrounds();
  };
  const imageTemplates = brandAssets.filter((a) => {
    const type = (a.fileType || "").toLowerCase();
    return !!a.fileUrl?.trim() && (
      type.startsWith("image/") ||
      ["image", "png", "jpg", "jpeg", "svg", "webp", "gif", "bmp"].includes(type) ||
      /\.(png|jpe?g|gif|webp|svg|bmp|ico)(\?|$)/i.test(a.fileUrl)
    );
  });

  if (isLoading) {
    return (
      <AppLayout>
        <div className="p-6 max-w-6xl mx-auto">Loading…</div>
      </AppLayout>
    );
  }
  if (!conf) {
    return (
      <AppLayout>
        <div className="p-6 max-w-6xl mx-auto">Event not found.</div>
      </AppLayout>
    );
  }

  const imageBySession = new Map<string, ConfImage>();
  const anchorImages: ConfImage[] = [];
  for (const img of conf.images) {
    if (img.sessionId) imageBySession.set(img.sessionId, img);
    else if (img.role === "anchor") anchorImages.push(img);
  }
  anchorImages.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  return (
    <AppLayout>
      <div className="p-6 max-w-6xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/app/marketing/conferences">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="w-4 h-4" />
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold">{conf.name}</h1>
            <p className="text-sm text-muted-foreground">
              {conf.location ? `${conf.location} · ` : ""}
              {conf.sessions.length} sessions · {conf.postsPerDay} posts/day · {conf.variantsPerPost} variations/post
            </p>
          </div>
          {conf.status === "archived" && <Badge variant="secondary">Archived</Badge>}
          <div className="ml-auto flex items-center gap-2">
            {conf.campaignId && (
              <Link href={`/app/marketing/campaigns/${conf.campaignId}`}>
                <Button variant="outline" size="sm" className="gap-1.5" data-testid="button-view-campaign">
                  <ExternalLink className="w-3.5 h-3.5" />
                  View Campaign
                </Button>
              </Link>
            )}
            <EditEventDialog conf={conf} onSaved={refresh} />
          </div>
        </div>

        <Card className="border-[#d9ded5] bg-[#f5f4ec] shadow-none">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="font-serif text-lg text-[#2c443b]">Shared event presence</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">Event coordination shared with the ABM meeting workspace. Private ABM goals, target accounts, availability, and relationship notes are not shown here.</p>
              </div>
              {conf.presence && <Badge variant="outline" className="border-[#cbd8cd] bg-[#e5ede5] text-[#315849]">{conf.presence.confirmation === "confirmed" ? "Confirmed" : "Proposed"}</Badge>}
            </div>
          </CardHeader>
          <CardContent>
            {conf.presence ? (
              <div className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <div><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#718077]">Timezone</p><p className="mt-1 text-[#33493f]">{conf.presence.timezone || "UTC"}</p></div>
                <div><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#718077]">Team</p><p className="mt-1 whitespace-pre-wrap text-[#33493f]">{conf.presence.team || "Not set"}</p></div>
                <div><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#718077]">Attendance dates</p><p className="mt-1 whitespace-pre-wrap text-[#33493f]">{conf.presence.attendanceDates || "Not set"}</p></div>
                <div><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#718077]">Meeting locations</p><p className="mt-1 whitespace-pre-wrap text-[#33493f]">{conf.presence.meetingLocations || "Not set"}</p></div>
                <div className="sm:col-span-2"><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#718077]">Activities</p><p className="mt-1 whitespace-pre-wrap text-[#33493f]">{conf.presence.activities || "Not set"}</p></div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No shared event presence details yet. They can be added from an event-linked ABM campaign.</p>
            )}
          </CardContent>
        </Card>

        <Tabs value={activeTab} onValueChange={(tab) => {
          setActiveTab(tab as ConferenceTab);
          window.history.replaceState(null, "", window.location.pathname + window.location.search + "#" + tab);
        }}>
          <TabsList>
            <TabsTrigger value="sessions">Sessions</TabsTrigger>
            <TabsTrigger value="graphics">Graphics</TabsTrigger>
            <TabsTrigger value="generate">Generate & Review</TabsTrigger>
          </TabsList>

          <TabsContent value="sessions" className="pt-4">
            <SessionsTab conferenceId={conf.id} eventName={conf.name} sessions={conf.sessions} onChange={refresh} />
          </TabsContent>

          <TabsContent value="graphics" className="pt-4">
              <GraphicsTab
                key={`${conf.id}:${contextSnapshot}`}
              conf={conf}
              anchorImages={anchorImages}
              imageBySession={imageBySession}
              templates={imageTemplates}
              backgrounds={backgrounds}
              onChange={refresh}
            />
          </TabsContent>

          <TabsContent value="generate" className="pt-4">
            <GenerateTab key={`${conf.id}:${contextSnapshot}`} conferenceId={conf.id} eventName={conf.name} accounts={accounts} sessions={conf.sessions} images={conf.images}
              selectedImageIds={conf.selectedImageIds ?? null} onArtworkChange={refresh} eventContext={{ eventName: conf.name, startDate: conf.startDate, endDate: conf.endDate, website: conf.website }}
              onOpenGraphics={(image) => {
                setActiveTab("graphics");
                window.history.replaceState(null, "", window.location.pathname + window.location.search + "#graphics");
                if (image?.id) window.setTimeout(() => document.getElementById(`event-artwork-slot-${image.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
              }} />
          </TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}

// ─── Edit event details ──────────────────────────────────────────────────────────

function EditEventDialog({ conf, onSaved }: { conf: Conference; onSaved: () => void }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(() => buildEventForm(conf));

  // Campaigns this event can roll up under (its promotion posts then appear in
  // the campaign's master view).
  const { data: campaignOptions = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["/api/campaigns", getTabMarketId(), "for-event-link"],
    queryFn: async () => {
      // Only active campaigns — archived/completed and draft duplicates are hidden.
      const r = await fetch("/api/campaigns?status=active", { credentials: "include" });
      if (!r.ok) return [];
      const data = await r.json();
      return Array.isArray(data) ? data : data?.items ?? [];
    },
    enabled: open,
  });

  // Re-seed the form whenever the dialog is opened so it reflects the latest data.
  useEffect(() => {
    if (open) setForm(buildEventForm(conf));
  }, [open, conf]);

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: form.name.trim(),
        description: form.description || null,
        location: form.location || null,
        website: form.website || null,
        eventHashtag: form.eventHashtag || null,
        discountStatement: form.discountStatement || null,
        boothDetails: form.boothDetails.trim() || null,
        thematicBrief: form.thematicBrief || null,
        alwaysHashtags: form.alwaysHashtags.split(/[,\s]+/).map((t) => t.trim()).filter(Boolean),
        startDate: form.startDate ? new Date(form.startDate).toISOString() : null,
        endDate: form.endDate ? new Date(form.endDate).toISOString() : null,
        promoStartDate: form.promoStartDate ? new Date(form.promoStartDate).toISOString() : null,
        promoEndDate: form.promoEndDate ? new Date(form.promoEndDate).toISOString() : null,
        postsPerDay: form.postsPerDay,
        anchorPostCount: form.anchorPostCount,
        variantsPerPost: form.variantsPerPost,
        includeSaturday: form.includeSaturday,
        includeSunday: form.includeSunday,
        campaignId: form.campaignId || null,
      };
      const r = await fetch(`/api/conferences/${conf.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to save");
      return r.json();
    },
    onSuccess: () => {
      setOpen(false);
      onSaved();
      toast({ title: "Event updated" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" data-testid="button-edit-event">
          <Pencil className="w-4 h-4 mr-1" /> Edit event
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit event</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="grid gap-2">
            <Label>Event name *</Label>
            <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} data-testid="input-edit-event-name" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>Location</Label>
              <Input value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} placeholder="Chicago, IL" />
            </div>
            <div className="grid gap-2">
              <Label>Event hashtag</Label>
              <Input value={form.eventHashtag} onChange={(e) => setForm((f) => ({ ...f, eventHashtag: e.target.value }))} placeholder="#MSIgnite" />
            </div>
          </div>
          <div className="grid gap-2">
            <Label>Event website / registration link</Label>
            <Input value={form.website} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))} placeholder="https://techcon365seattle.com" />
            <p className="text-xs text-muted-foreground">The AI uses this URL as the call-to-action link in generated posts.</p>
          </div>
          <div className="grid gap-2">
            <Label>Registration offer / discount code</Label>
            <Input
              value={form.discountStatement}
              onChange={(e) => setForm((f) => ({ ...f, discountStatement: e.target.value }))}
              placeholder="e.g. Save $200 with registration code SYNOZUR200"
              data-testid="input-edit-discount-statement"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="edit-event-booth">Booth details (only if we have a booth)</Label>
            <Input
              id="edit-event-booth"
              value={form.boothDetails}
              onChange={(e) => setForm((f) => ({ ...f, boothDetails: e.target.value }))}
              placeholder="e.g. Booth 42 in the expo hall"
              data-testid="input-edit-booth-details"
            />
            <p className="text-xs text-muted-foreground">Leave blank if there is no booth. Generated posts will not invite attendees to a booth.</p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>Event start</Label>
              <Input type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
            </div>
            <div className="grid gap-2">
              <Label>Event end</Label>
              <Input type="date" value={form.endDate} onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} />
            </div>
          </div>

          <div className="rounded-md border p-3 space-y-4">
            <div className="text-sm font-medium">Promotion window & cadence</div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>Promotion start</Label>
                <Input type="date" value={form.promoStartDate} onChange={(e) => setForm((f) => ({ ...f, promoStartDate: e.target.value }))} />
              </div>
              <div className="grid gap-2">
                <Label>Promotion end</Label>
                <Input type="date" value={form.promoEndDate} onChange={(e) => setForm((f) => ({ ...f, promoEndDate: e.target.value }))} />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="grid gap-2">
                <Label>Posts per day</Label>
                <Input type="number" min={1} max={12} value={form.postsPerDay} onChange={(e) => setForm((f) => ({ ...f, postsPerDay: Number(e.target.value) }))} />
              </div>
              <div className="grid gap-2">
                <Label>Anchor posts</Label>
                <Input type="number" min={1} max={2} value={form.anchorPostCount} onChange={(e) => setForm((f) => ({ ...f, anchorPostCount: Number(e.target.value) }))} />
              </div>
              <div className="grid gap-2">
                <Label>Copy variations</Label>
                <Input type="number" min={2} max={3} value={form.variantsPerPost} onChange={(e) => setForm((f) => ({ ...f, variantsPerPost: Number(e.target.value) }))} />
              </div>
            </div>
            <div className="flex items-center gap-6">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.includeSaturday} onCheckedChange={(v) => setForm((f) => ({ ...f, includeSaturday: v }))} />
                Post Saturdays
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.includeSunday} onCheckedChange={(v) => setForm((f) => ({ ...f, includeSunday: v }))} />
                Post Sundays
              </label>
            </div>
          </div>

          <div className="grid gap-2">
            <Label>Always-on hashtags</Label>
            <Input value={form.alwaysHashtags} onChange={(e) => setForm((f) => ({ ...f, alwaysHashtags: e.target.value }))} placeholder="comma or space separated" />
          </div>
          <div className="grid gap-2">
            <Label>Event description</Label>
            <Textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Public-facing description of the event. Used verbatim in outreach messages when this event is linked to a sales campaign."
              data-testid="textarea-edit-event-description"
            />
          </div>
          <div className="grid gap-2">
            <Label>Theme / brief (guides AI copy & graphics)</Label>
            <Textarea rows={3} value={form.thematicBrief} onChange={(e) => setForm((f) => ({ ...f, thematicBrief: e.target.value }))} />
            <p className="text-xs text-muted-foreground">Used as a fallback event description for outreach if the field above is empty.</p>
          </div>
          <div className="grid gap-2">
            <Label>Parent campaign (optional)</Label>
            <Select
              value={form.campaignId || "none"}
              onValueChange={(v) => setForm((f) => ({ ...f, campaignId: v === "none" ? "" : v }))}
            >
              <SelectTrigger data-testid="select-event-campaign">
                <SelectValue placeholder="Not linked to a campaign" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not linked to a campaign</SelectItem>
                {/* Preserve an existing link to a non-active (e.g. archived)
                    campaign so the selection doesn't render blank and the link
                    isn't silently dropped on save. */}
                {form.campaignId && !campaignOptions.some((c) => c.id === form.campaignId) && (
                  <SelectItem value={form.campaignId}>Currently linked campaign (inactive)</SelectItem>
                )}
                {campaignOptions.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Link this event to a campaign so its posts roll up in the campaign view.</p>
            {/* Warn when the user is about to remove or change an existing campaign link.
                The campaign detail page shows an "origin" banner for events whose
                campaignId points at it — changing this field will silently remove
                that banner on the old campaign. */}
            {conf.campaignId && form.campaignId !== conf.campaignId && (
              <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded px-2 py-1.5" data-testid="warning-campaign-change">
                This event will no longer appear as an origin on the{" "}
                {form.campaignId
                  ? "previous campaign's"
                  : "current campaign's"}{" "}
                detail page. The conference origin banner there will be removed.
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!form.name.trim() || save.isPending} data-testid="button-save-event">
            {save.isPending ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function buildEventForm(conf: Conference) {
  return {
    name: conf.name ?? "",
    description: conf.description ?? "",
    location: conf.location ?? "",
    website: conf.website ?? "",
    eventHashtag: conf.eventHashtag ?? "",
    discountStatement: conf.discountStatement ?? "",
    boothDetails: conf.boothDetails ?? "",
    thematicBrief: conf.thematicBrief ?? "",
    alwaysHashtags: (conf.alwaysHashtags ?? []).join(" "),
    startDate: toDateInput(conf.startDate),
    endDate: toDateInput(conf.endDate),
    promoStartDate: toDateInput(conf.promoStartDate),
    promoEndDate: toDateInput(conf.promoEndDate),
    postsPerDay: conf.postsPerDay ?? 2,
    anchorPostCount: conf.anchorPostCount ?? 2,
    variantsPerPost: conf.variantsPerPost ?? 3,
    includeSaturday: !!conf.includeSaturday,
    includeSunday: !!conf.includeSunday,
    campaignId: conf.campaignId ?? "",
  };
}

// ─── Sessions ──────────────────────────────────────────────────────────────────

function SessionsTab({
  conferenceId,
  eventName,
  sessions,
  onChange,
}: {
  conferenceId: string;
  eventName: string;
  sessions: Session[];
  onChange: () => void;
}) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [sessionType, setSessionType] = useState("");
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [sessionStart, setSessionStart] = useState("");
  const [room, setRoom] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);

  const add = useMutation({
    mutationFn: async () => {
      const r = await fetch(`/api/conferences/${conferenceId}/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title,
          sessionType: sessionType || undefined,
          speakers: speakers.filter((s) => s.name.trim()),
          sessionStart: sessionStart || undefined,
          room: room.trim() || undefined,
        }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed");
      return r.json();
    },
    onSuccess: () => {
      setTitle("");
      setSessionType("");
      setSpeakers([]);
      setSessionStart("");
      setRoom("");
      onChange();
      toast({ title: "Session added" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const bulkImport = useMutation({
    mutationFn: async () => {
      // Parse pasted rows: title, type, speakers, track, room, start(ISO/date), url.
      // Tab or comma separated, with quote support so it round-trips with export.
      const lines = bulkText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const delim = lines[0]?.includes("\t") ? "\t" : ",";
      const rows = lines
        .map((line) => splitCsvLine(line, delim))
        .filter((cols, idx) => !(idx === 0 && (cols[0] || "").toLowerCase() === "title")) // skip header row
        .map((cols) => {
          const [t, type, speakersCell, track, room, start, url] = cols.map((c) => (c || "").trim());
          return {
            title: t,
            sessionType: type || undefined,
            speakers: parseSpeakersCell(speakersCell || ""),
            track: track || undefined,
            room: room || undefined,
            // Send the raw string; the server validates/parses it (invalid
            // timestamps become null rather than crashing the import here).
            sessionStart: start || undefined,
            url: url || undefined,
          };
        })
        .filter((s) => s.title);
      const r = await fetch(`/api/conferences/${conferenceId}/sessions/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ sessions: rows }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Import failed");
      return r.json();
    },
    onSuccess: (data: { created: number }) => {
      setBulkText("");
      setBulkOpen(false);
      onChange();
      toast({ title: `Imported ${data.created} sessions` });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const remove = useMutation({
    mutationFn: async (sid: string) => {
      const r = await fetch(`/api/conference-sessions/${sid}`, { method: "DELETE", credentials: "include" });
      if (!r.ok) throw new Error("Delete failed");
    },
    onSuccess: onChange,
  });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center justify-between">
            Add a session
            <Button variant="outline" size="sm" onClick={() => setBulkOpen((v) => !v)} data-testid="button-toggle-bulk">
              {bulkOpen ? "Single entry" : "Bulk paste / CSV"}
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {bulkOpen ? (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                One session per line. Columns (tab or comma separated):{" "}
                <code>title, type, speakers, track, room, start, url</code>. Only title is required. List multiple
                speakers separated by <code>;</code> and add <code>*</code> after a name to mark them as your staff
                (e.g. <code>Jane Doe *; John External</code>). A header row is optional. Use Export CSV to get a
                ready-to-edit template.
              </p>
              <Textarea
                rows={6}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={"Building Agents with Claude, KEYNOTE, Jane Doe *; John External, AI Track, Room 101, 2026-09-15 14:00, https://…"}
                data-testid="textarea-bulk-sessions"
              />
              <Button onClick={() => bulkImport.mutate()} disabled={!bulkText.trim() || bulkImport.isPending}>
                {bulkImport.isPending ? "Importing…" : "Import sessions"}
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-[2fr,1fr,1fr] items-end">
                <div className="grid gap-1">
                  <Label>Title *</Label>
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} data-testid="input-session-title" />
                </div>
                <div className="grid gap-1">
                  <Label>Type</Label>
                  <Select value={sessionType || "none"} onValueChange={(v) => setSessionType(v === "none" ? "" : v)}>
                    <SelectTrigger data-testid="select-session-type">
                      <SelectValue placeholder="None" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {SESSION_TYPE_OPTIONS.map((t) => (
                        <SelectItem key={t} value={t}>
                          {titleCase(t)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1">
                  <Label>Start</Label>
                  <Input type="datetime-local" value={sessionStart} onChange={(e) => setSessionStart(e.target.value)} />
                  <p className="text-xs text-muted-foreground">Enter the time as it appears in the event's local schedule. It displays exactly as typed.</p>
                </div>
              </div>

              <div className="grid gap-1">
                <Label htmlFor="new-session-room">Meeting room</Label>
                <Input
                  id="new-session-room"
                  value={room}
                  onChange={(e) => setRoom(e.target.value)}
                  placeholder="e.g. Room 101"
                  data-testid="input-session-room"
                />
              </div>

              <div className="grid gap-1">
                <Label>Speakers</Label>
                <div className="space-y-2">
                  {speakers.map((sp, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <Input
                        value={sp.name}
                        placeholder="Speaker name"
                        onChange={(e) =>
                          setSpeakers((arr) => arr.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                        }
                        data-testid={`input-speaker-name-${i}`}
                      />
                      <label className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                        <Switch
                          checked={sp.isStaff}
                          onCheckedChange={(v) =>
                            setSpeakers((arr) => arr.map((x, j) => (j === i ? { ...x, isStaff: v } : x)))
                          }
                          data-testid={`switch-speaker-staff-${i}`}
                        />
                        Our staff
                      </label>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSpeakers((arr) => arr.filter((_, j) => j !== i))}
                        data-testid={`button-remove-speaker-${i}`}
                      >
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </Button>
                    </div>
                  ))}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSpeakers((arr) => [...arr, { name: "", isStaff: false }])}
                    data-testid="button-add-speaker"
                  >
                    <Plus className="w-4 h-4 mr-1" /> Add speaker
                  </Button>
                </div>
              </div>

              <div className="flex justify-end">
                <Button onClick={() => add.mutate()} disabled={!title.trim() || add.isPending} data-testid="button-add-session">
                  <Plus className="w-4 h-4 mr-1" /> Add session
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center justify-between gap-2">
            Sessions ({sessions.length})
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportSessionsCsv(eventName, sessions)}
              disabled={sessions.length === 0}
              data-testid="button-export-sessions"
            >
              <Download className="w-4 h-4 mr-1" /> Export CSV
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {sessions.length === 0 ? (
            <div className="rounded-md border border-dashed p-4 space-y-1">
              <p className="text-sm font-medium">No sessions added</p>
              <p className="text-sm text-muted-foreground">This event can still be promoted as a main-event campaign. Add sessions only if you want session-specific posts and graphics.</p>
            </div>
          ) : (
            <ul className="divide-y">
              {sessions.map((s) => {
                const meta = [speakersDisplay(s) || null, s.track, formatSessionDateTime(s.sessionStart) || null]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li key={s.id} className="py-2 flex items-center justify-between gap-3" data-testid={`row-session-${s.id}`}>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-medium truncate">{s.title}</p>
                        {s.sessionType && (
                          <Badge variant="outline" className="text-[10px] shrink-0">
                            {titleCase(s.sessionType)}
                          </Badge>
                        )}
                      </div>
                      {meta && <p className="text-xs text-muted-foreground truncate">{meta}</p>}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <EditSessionDialog session={s} onSaved={onChange} />
                      <Button variant="ghost" size="sm" onClick={() => remove.mutate(s.id)} data-testid={`button-delete-session-${s.id}`}>
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function EditSessionDialog({ session, onSaved }: { session: Session; onSaved: () => void }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(session.title);
  const [sessionType, setSessionType] = useState(session.sessionType ?? "");
  const [track, setTrack] = useState(session.track ?? "");
  const [room, setRoom] = useState(session.room ?? "");
  const [url, setUrl] = useState(session.url ?? "");
  const [sessionStart, setSessionStart] = useState(toWallClock(session.sessionStart));
  const [speakers, setSpeakers] = useState<Speaker[]>(
    session.speakers && session.speakers.length
      ? session.speakers
      : session.speaker
        ? [{ name: session.speaker, isStaff: false }]
        : [],
  );

  // Re-seed all fields from the latest session data when the dialog opens.
  useEffect(() => {
    if (!open) return;
    setTitle(session.title);
    setSessionType(session.sessionType ?? "");
    setTrack(session.track ?? "");
    setRoom(session.room ?? "");
    setUrl(session.url ?? "");
    setSessionStart(toWallClock(session.sessionStart));
    setSpeakers(
      session.speakers && session.speakers.length
        ? session.speakers
        : session.speaker
          ? [{ name: session.speaker, isStaff: false }]
          : [],
    );
  }, [open, session]);

  const save = useMutation({
    mutationFn: async () => {
      const r = await fetch(`/api/conference-sessions/${session.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title,
          sessionType: sessionType || null,
          track: track || null,
          room: room || null,
          url: url || null,
          sessionStart: sessionStart || null,
          speakers: speakers.filter((s) => s.name.trim()),
        }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to save");
      return r.json();
    },
    onSuccess: () => {
      setOpen(false);
      onSaved();
      toast({ title: "Session updated" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" data-testid={`button-edit-session-${session.id}`}>
          <Pencil className="w-4 h-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit session</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="grid gap-1">
            <Label>Title *</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} data-testid="input-edit-session-title" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <Label>Type</Label>
              <Select value={sessionType || "none"} onValueChange={(v) => setSessionType(v === "none" ? "" : v)}>
                <SelectTrigger data-testid="select-edit-session-type">
                  <SelectValue placeholder="None" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {SESSION_TYPE_OPTIONS.map((t) => (
                    <SelectItem key={t} value={t}>
                      {titleCase(t)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label>Start</Label>
              <Input type="datetime-local" value={sessionStart} onChange={(e) => setSessionStart(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <Label>Track</Label>
              <Input value={track} onChange={(e) => setTrack(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label>Room</Label>
              <Input value={room} onChange={(e) => setRoom(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-1">
            <Label>Session URL</Label>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          </div>
          <div className="grid gap-1">
            <Label>Speakers</Label>
            <div className="space-y-2">
              {speakers.map((sp, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    value={sp.name}
                    placeholder="Speaker name"
                    onChange={(e) => setSpeakers((arr) => arr.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    data-testid={`input-edit-speaker-name-${i}`}
                  />
                  <label className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                    <Switch
                      checked={sp.isStaff}
                      onCheckedChange={(v) => setSpeakers((arr) => arr.map((x, j) => (j === i ? { ...x, isStaff: v } : x)))}
                    />
                    Our staff
                  </label>
                  <Button variant="ghost" size="sm" onClick={() => setSpeakers((arr) => arr.filter((_, j) => j !== i))}>
                    <Trash2 className="w-4 h-4 text-destructive" />
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSpeakers((arr) => [...arr, { name: "", isStaff: false }])}
                data-testid="button-edit-add-speaker"
              >
                <Plus className="w-4 h-4 mr-1" /> Add speaker
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!title.trim() || save.isPending} data-testid="button-save-session">
            {save.isPending ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Graphics ──────────────────────────────────────────────────────────────────

function GraphicsTab({
  conf,
  anchorImages,
  imageBySession,
  templates,
  backgrounds,
  onChange,
}: {
  conf: Conference;
  anchorImages: ConfImage[];
  imageBySession: Map<string, ConfImage>;
  templates: BrandAsset[];
  backgrounds: ConferenceBackground[];
  onChange: () => void;
}) {
  const { toast } = useToast();
  const [imageLink, setImageLink] = useState("");
  const [libraryAssetId, setLibraryAssetId] = useState("");
  const queryClient = useQueryClient();
  const invalidateBrandAssets = () => queryClient.invalidateQueries({ queryKey: ["/api/brand-assets"] });
  const activeAnchors = anchorImages.filter((img) => img.status !== "archived");
  const activeImages = conf.images.filter((img) => img.status !== "archived");
  const addAnchor = async (body: Record<string, unknown>, success: string) => {
    try {
      const r = await fetch(`/api/conferences/${conf.id}/images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ role: "anchor", ...body }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to add image");
      onChange();
      invalidateBrandAssets();
      toast({ title: success });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const uploadAnchor = async (file: File) => {
    try {
      const objectPath = await uploadFile(file);
      await addAnchor({ source: "uploaded", fileUrl: objectPath, fileType: file.type, name: file.name }, "Image added to event pool");
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const addLinkedAnchor = async () => {
    const url = imageLink.trim();
    if (!url) return;
    await addAnchor({ source: "uploaded", fileUrl: url }, "Image link added to event pool");
    setImageLink("");
  };

  const addLibraryAnchor = async () => {
    const asset = templates.find((item) => item.id === libraryAssetId);
    if (!asset) return;
    await addAnchor({ source: "uploaded", brandAssetId: asset.id, fileUrl: null, name: asset.name }, "Library image added to event pool");
    setLibraryAssetId("");
  };

  const replaceAnchorFromLibrary = async (imageId: string, brandAssetId: string) => {
    try {
      const r = await fetch(`/api/conference-images/${imageId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ source: "uploaded", brandAssetId, fileUrl: null }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to select Visual Asset");
      onChange();
      invalidateBrandAssets();
      toast({ title: "Event image updated", description: "The event now links to the selected Visual Asset." });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const addBlankAnchor = () => addAnchor({ source: "logo_composite" }, "Composite anchor added");

  const addVariant = async (original: ConfImage) => {
    await addAnchor({
      source: "logo_composite",
      sourceImageId: original.id,
      overlayHeadline: original.overlayHeadline ?? "",
      overlaySupportingText: original.overlaySupportingText ?? "",
    }, "Separate composite variant added");
  };

  const archiveAnchor = async (imgId: string) => {
    try {
      await archiveEventPoolImage(imgId);
      onChange();
      toast({ title: "Image archived" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const removeEventLogo = async () => {
    try {
      const r = await fetch(`/api/conferences/${conf.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ eventLogoFileUrl: null, eventLogoFileType: null }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to remove event logo");
      onChange();
      toast({ title: "Event logo removed" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const uploadEventLogo = async (file: File) => {
    try {
      const objectPath = await uploadFile(file);
      const r = await fetch(`/api/conferences/${conf.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ eventLogoFileUrl: objectPath, eventLogoFileType: file.type }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to save event logo");
      onChange();
      toast({ title: "Event logo uploaded" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const uploadBackground = async (file: File) => {
    try {
      const objectPath = await uploadFile(file);
      const r = await fetch(`/api/conferences/${conf.id}/backgrounds`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ fileUrl: objectPath, fileType: file.type, name: file.name, fileSize: file.size }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to save background");
      onChange();
      invalidateBrandAssets();
      toast({ title: "Location photo added" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const deleteBackground = async (bgId: string) => {
    try {
      const r = await fetch(`/api/conference-backgrounds/${bgId}`, { method: "DELETE", credentials: "include" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to remove photo");
      onChange();
      invalidateBrandAssets();
    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }); }
  };

  return (
    <div className="space-y-4">
      <EventArtworkScope
        conferenceId={conf.id}
        images={conf.images.map((image) => ({
          ...image,
          sessionTitle: image.sessionId ? conf.sessions.find((session) => session.id === image.sessionId)?.title : undefined,
          sessionStart: image.sessionId ? conf.sessions.find((session) => session.id === image.sessionId)?.sessionStart : undefined,
        }))}
        selectedImageIds={conf.selectedImageIds ?? null}
        onSaved={onChange}
        context={{ eventName: conf.name, startDate: conf.startDate, endDate: conf.endDate, website: conf.website }}
        onOpenGraphics={(image) => { if (image?.id) document.getElementById(`event-artwork-slot-${image.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }}
      />
      {/* ── Conference Media ─────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Conference media</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* Event logo */}
          <div className="space-y-2">
            <p className="text-sm font-medium">Event / conference logo</p>
            <p className="text-xs text-muted-foreground">Used as the centred event mark in hero composites.</p>
            <div className="flex items-center gap-3">
              {conf.eventLogoFileUrl && (
                <div className="h-14 w-28 rounded border bg-muted/40 flex items-center justify-center overflow-hidden">
                  <img src={conf.eventLogoFileUrl} alt="Event logo" className="max-h-full max-w-full object-contain" />
                </div>
              )}
              <label className="inline-flex">
                <input
                  type="file"
                  accept="image/*,.svg"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && uploadEventLogo(e.target.files[0])}
                  data-testid="input-upload-event-logo"
                />
                <Button asChild variant="outline" size="sm">
                  <span><Upload className="w-3.5 h-3.5 mr-1" /> {conf.eventLogoFileUrl ? "Replace" : "Upload logo"}</span>
                </Button>
              </label>
              {conf.eventLogoFileUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={removeEventLogo}
                  data-testid="button-remove-event-logo"
                >
                  <X className="w-3.5 h-3.5 mr-1" /> Remove
                </Button>
              )}
            </div>
          </div>

          {/* Location background photos */}
          <div className="space-y-2">
            <p className="text-sm font-medium">Location / venue photos</p>
            <p className="text-xs text-muted-foreground">Background images for the hero composite. Upload one or more; pick one per image slot.</p>
            <div className="flex flex-wrap gap-2">
              {backgrounds.map((bg) => (
                <div key={bg.id} className="relative group rounded border overflow-hidden bg-muted/40 w-28 h-16 flex items-center justify-center">
                  <img src={thumbnailUrl(bg.fileUrl, 320)} alt={bg.name || "background"} className="w-full h-full object-cover" loading="lazy" />
                  <button
                    className="absolute top-0.5 right-0.5 opacity-0 group-hover:opacity-100 transition-opacity bg-background/80 rounded-full p-0.5 text-destructive"
                    onClick={() => deleteBackground(bg.id)}
                    data-testid={`button-delete-bg-${bg.id}`}
                    title="Remove"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
              <label className="inline-flex">
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && uploadBackground(e.target.files[0])}
                  data-testid="input-upload-background"
                />
                <Button asChild variant="outline" size="sm" className="h-16 w-28 flex-col gap-1">
                  <span>
                    <Plus className="w-4 h-4" />
                    <span className="text-xs">Add photo</span>
                  </span>
                </Button>
              </label>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Event image pool ─────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center justify-between gap-2">
            Event image pool
            <span className="text-xs text-muted-foreground font-normal">
              {activeAnchors.length} of 20 active images
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Add up to 20 active event images. Images rotate per account; volume is set by the promotion window and cadence.
            Archive images you no longer want in rotation. A composite variant is a separate image and never edits its source.
          </p>
          <div className="flex flex-wrap items-end gap-3 rounded-md border p-3">
            <label className="inline-flex">
              <input type="file" accept="image/*" className="hidden" disabled={activeAnchors.length >= 20}
                onChange={(e) => { const file = e.target.files?.[0]; if (file) uploadAnchor(file); e.currentTarget.value = ""; }}
                data-testid="input-upload-anchor" />
              <Button asChild variant="outline" size="sm" disabled={activeAnchors.length >= 20}>
                <span><Upload className="w-4 h-4 mr-1" /> Upload image</span>
              </Button>
            </label>
            <div className="flex min-w-[240px] flex-1 gap-2">
              <Input value={imageLink} onChange={(e) => setImageLink(e.target.value)} placeholder="https://… image URL"
                aria-label="Image URL" disabled={activeAnchors.length >= 20} />
              <Button variant="outline" size="sm" onClick={addLinkedAnchor} disabled={!imageLink.trim() || activeAnchors.length >= 20}>
                Add link
              </Button>
            </div>
            <Button variant="outline" size="sm" onClick={addBlankAnchor} disabled={activeAnchors.length >= 20}>
              <Plus className="w-4 h-4 mr-1" /> New composite
            </Button>
              <div className="flex min-w-[250px] flex-1 gap-2">
                <ArtworkChoicePicker label="Add from Visual Assets" options={templates.filter((asset) => !!asset.fileUrl).map((asset) => ({
                  id: asset.id, name: asset.name, url: asset.fileUrl!, source: "Visual Assets", details: asset.fileType || "Image", categoryName: asset.categoryName, createdAt: asset.createdAt,
                }))} selectedId={libraryAssetId} onSelect={setLibraryAssetId} emptyLabel="No image assets available." />
                <Button variant="outline" size="sm" onClick={addLibraryAnchor} disabled={!libraryAssetId || activeAnchors.length >= 20}>
                  Add library image
                </Button>
              </div>
          </div>
            <p className="text-xs text-muted-foreground">Selecting a library image links the original asset; it is not uploaded or copied.</p>
          {activeAnchors.length >= 20 && <p className="text-xs text-amber-700">The 20-image active pool limit is reached. Archive an image before adding another.</p>}
          {activeAnchors.length === 0 ? (
            <p className="text-sm text-muted-foreground rounded-md border border-dashed p-5 text-center">No active images yet. Upload, link, or create a composite above.</p>
          ) : activeAnchors.map((img, idx) => (
            <div key={img.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <p className="text-sm font-medium">Event image {idx + 1}</p>
                <div className="flex gap-1">
                  {img.fileUrl && (
                    <Button variant="outline" size="sm" onClick={() => addVariant(img)} disabled={activeAnchors.length >= 20}
                      title={activeAnchors.length >= 20 ? "Archive an image to make room" : "Create a separate editable composite from this image"}>
                      <Plus className="w-3.5 h-3.5 mr-1" /> Add variant
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => archiveAnchor(img.id)} data-testid={`button-archive-anchor-${img.id}`}
                    title="Archive from active pool">
                    <Trash2 className="w-3.5 h-3.5 text-destructive mr-1" /> Archive
                  </Button>
                </div>
              </div>
              {img.source === "uploaded" ? (
                <div className="flex items-start gap-4">
                  {(img.fileUrl || templates.find((asset) => asset.id === img.brandAssetId)?.fileUrl) && <a href={img.fileUrl || templates.find((asset) => asset.id === img.brandAssetId)?.fileUrl || undefined} target="_blank" rel="noreferrer" className="block w-48 shrink-0">
                    <img src={thumbnailUrl(img.fileUrl || templates.find((asset) => asset.id === img.brandAssetId)!.fileUrl!, 480)} alt={img.name || "Original event image"} className="aspect-video w-full rounded border object-cover" />
                    <span className="text-xs text-primary underline">{img.brandAssetId ? "Open Visual Asset" : "Open full-size original"}</span>
                  </a>}
                  <div className="text-xs text-muted-foreground space-y-1">
                    <p>{img.brandAssetId ? "This event image retains the source Visual Asset reference saved here; later library changes do not update it. Choose a replacement explicitly to use another source." : "Original uploaded or linked image. Use “Add branded variant” to add text without replacing this original."}</p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Label className="text-xs">Replace from Visual Assets</Label>
                      <ArtworkChoicePicker label="Replace from Visual Assets" options={templates.filter((asset) => !!asset.fileUrl).map((asset) => ({
                        id: asset.id, name: asset.name, url: asset.fileUrl!, source: "Visual Assets", details: asset.fileType || "Image", categoryName: asset.categoryName, createdAt: asset.createdAt,
                      }))} onSelect={(assetId) => { void replaceAnchorFromLibrary(img.id, assetId); }} emptyLabel="No image assets available." />
                    </div>
                    {img.renderDirty && <p className="text-amber-700">Not ready for generation. Upload this image again as a new pool choice.</p>}
                    {img.renderError && <p className="text-destructive" role="alert">{img.renderError}</p>}
                  </div>
                </div>
              ) : <ImageSlot conferenceId={conf.id} role="anchor" sessionId={null} image={img} templates={templates}
                backgrounds={backgrounds} sourceImages={activeImages} isAnchor onChange={onChange} />}
            </div>
          ))}
        </CardContent>
      </Card>

      {/* ── Session graphics ─────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Session graphics — one per session (1:1)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {conf.sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sessions needed for a webinar or main-event promotion. Use the event image pool above.</p>
          ) : (
            conf.sessions.map((s) => (
              <div key={s.id} className="rounded-md border p-3">
                <p className="font-medium mb-2 truncate">{s.title}</p>
                <ImageSlot
                  conferenceId={conf.id}
                  role="session"
                  sessionId={s.id}
                  image={imageBySession.get(s.id)}
                  templates={templates}
                  backgrounds={backgrounds}
                  sourceImages={activeImages}
                  isAnchor={false}
                  onChange={onChange}
                />
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ImageSlot({
  conferenceId,
  role,
  sessionId,
  image,
  templates,
  backgrounds,
  sourceImages,
  isAnchor,
  onChange,
}: {
  conferenceId: string;
  role: string;
  sessionId: string | null;
  image?: ConfImage;
  templates: BrandAsset[];
  backgrounds: ConferenceBackground[];
  sourceImages: ConfImage[];
  isAnchor: boolean;
  onChange: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [source, setSource] = useState<string>(image?.source === "ai_generated" ? (isAnchor ? "logo_composite" : "template_composite") : (image?.source || (isAnchor ? "logo_composite" : "template_composite")));
  const [prompt, setPrompt] = useState(image?.imagePrompt || "");
  const [templateId, setTemplateId] = useState(image?.templateAssetId || "");
  const [backgroundId, setBackgroundId] = useState(image?.backgroundId || "");
  const [sourceImageId, setSourceImageId] = useState(image?.sourceImageId || "");
  const [useBrandBackground, setUseBrandBackground] = useState(false);
  const [overlayHeadline, setOverlayHeadline] = useState(image?.overlayHeadline || "");
  const [overlaySupportingText, setOverlaySupportingText] = useState(image?.overlaySupportingText || "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSource(image?.source === "ai_generated" ? (isAnchor ? "logo_composite" : "template_composite") : (image?.source || (isAnchor ? "logo_composite" : "template_composite")));
    setPrompt(image?.imagePrompt || "");
    setTemplateId(image?.templateAssetId || "");
    setBackgroundId(image?.backgroundId || "");
    setSourceImageId(image?.sourceImageId || "");
    setUseBrandBackground(false);
    setOverlayHeadline(image?.overlayHeadline || "");
    setOverlaySupportingText(image?.overlaySupportingText || "");
  }, [image?.id, image?.source, image?.imagePrompt, image?.templateAssetId, image?.backgroundId, image?.sourceImageId, image?.overlayHeadline, image?.overlaySupportingText, image?.sourceRequired, isAnchor]);

  const payload = (overrides: Partial<ConfImage> & { fileUrl?: string } = {}) => ({
    source: isAnchor ? "logo_composite" : source,
    imagePrompt: prompt,
    templateAssetId: templateId || null,
    backgroundId: backgroundId || null,
    sourceImageId: sourceImageId || null,
    overlayHeadline: overlayHeadline || null,
    overlaySupportingText: overlaySupportingText || null,
    useBrandBackground,
    ...overrides,
  });

  const ensureImage = async (overrides: Partial<ConfImage> & { fileUrl?: string }) => {
    if (!image) {
      const r = await fetch(`/api/conferences/${conferenceId}/images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          role,
          sessionId,
          ...payload(),
          ...overrides,
        }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to create image");
      return (await r.json()) as ConfImage;
    }
    const r = await fetch(`/api/conference-images/${image.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        ...payload(),
        ...overrides,
      }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to update image");
    return (await r.json()) as ConfImage;
  };

  const render = async () => {
    setBusy(true);
    try {
      const img = await ensureImage({});
      const r = await fetch(`/api/conference-images/${img.id}/render`, { method: "POST", credentials: "include" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Render failed");
      onChange();
      queryClient.invalidateQueries({ queryKey: ["/api/brand-assets"] });
      toast({ title: "Graphic generated" });
    } catch (e: any) {
      onChange();
      toast({ title: "Error", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const onUpload = async (file: File) => {
    setBusy(true);
    try {
      const objectPath = await uploadFile(file);
      await ensureImage({ source: "uploaded", fileUrl: objectPath, brandAssetId: null } as any);
      onChange();
      queryClient.invalidateQueries({ queryKey: ["/api/brand-assets"] });
      toast({ title: "Image uploaded" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const onSelectLibraryImage = async (brandAssetId: string) => {
    setBusy(true);
    try {
      await ensureImage({ source: "uploaded", brandAssetId, fileUrl: null } as any);
      onChange();
      queryClient.invalidateQueries({ queryKey: ["/api/brand-assets"] });
      toast({ title: "Visual Asset source saved", description: "This event retains the source reference saved here; later library edits do not update it automatically." });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div id={`event-artwork-slot-${image?.id || sessionId || "anchor"}`} className="grid gap-3 md:grid-cols-[160px,1fr] items-start">
      <div>
        <div className="aspect-video rounded-md border bg-muted/40 flex items-center justify-center overflow-hidden">
          {image?.fileUrl ? (
            <a href={image.fileUrl} target="_blank" rel="noreferrer" title="Open original image at full size" className="block h-full w-full">
              <img src={thumbnailUrl(image.fileUrl, 480)} alt={image.name || "Original event graphic"} className="w-full h-full object-cover" loading="lazy" />
            </a>
          ) : image?.brandAssetId && templates.find((asset) => asset.id === image.brandAssetId)?.fileUrl ? (
            <img src={thumbnailUrl(templates.find((asset) => asset.id === image.brandAssetId)!.fileUrl!, 480)} alt={image.name || "Selected Visual Asset"} className="w-full h-full object-cover" loading="lazy" />
          ) : <ImageIcon className="w-6 h-6 text-muted-foreground" />}
        </div>
        {image?.fileUrl && <a href={image.fileUrl} target="_blank" rel="noreferrer" className="mt-1 block text-xs text-primary underline">Open full-size original</a>}
        {image?.renderDirty && <p className="mt-1 text-xs text-amber-700">Stale preview — excluded from generation until a successful render.</p>}
        {image?.renderError && <p className="mt-1 text-xs text-destructive" role="alert">Last render failed: {image.renderError} The previous preview is retained, but excluded until a successful render.</p>}
      </div>
      <div className="space-y-3">
        {!isAnchor && <div className="grid gap-1">
          <Label className="text-xs">Source</Label>
          <Select value={source} onValueChange={setSource}>
            <SelectTrigger className="h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="template_composite">Brand image + text overlay</SelectItem>
              <SelectItem value="uploaded">Upload my own</SelectItem>
            </SelectContent>
          </Select>
        </div>}

        {!isAnchor && source === "template_composite" && (
          <div className="grid gap-1">
            <Label className="text-xs">Background template (from Brand Library)</Label>
            <ArtworkChoicePicker
              label="Choose a branded background"
              options={templates.filter((t) => !!t.fileUrl).map((t) => ({ id: t.id, name: t.name, url: t.fileUrl!, source: "Brand Library", details: t.fileType || "Image", categoryName: t.categoryName, createdAt: t.createdAt }))}
              selectedId={templateId}
              onSelect={setTemplateId}
              emptyLabel="No image assets found."
            />
          </div>
        )}

        {isAnchor && (
          <div className="grid gap-2">
            <Label className="text-xs">Composite background (optional)</Label>
            <Button type="button" variant="outline" size="sm" onClick={() => {
              setTemplateId(""); setBackgroundId(""); setSourceImageId(""); setUseBrandBackground(true);
            }}>Use branded gradient</Button>
            {image?.sourceRequired && !templateId && !backgroundId && !sourceImageId && !useBrandBackground &&
              <p className="text-xs text-destructive">The selected source was removed. Choose another source or explicitly use the branded gradient.</p>}
            <ArtworkChoicePicker
              label="Brand Library background (optional)"
              options={templates.filter((t) => !!t.fileUrl).map((t) => ({ id: t.id, name: t.name, url: t.fileUrl!, source: "Brand Library", details: t.fileType || "Image", categoryName: t.categoryName, createdAt: t.createdAt }))}
              selectedId={templateId}
              onSelect={(value) => { setTemplateId(value); setBackgroundId(""); setSourceImageId(""); }}
              emptyLabel="No image assets found."
            />
            <ArtworkChoicePicker
              label="Event background (optional)"
              options={backgrounds.map((bg) => ({ id: bg.id, name: bg.name || bg.fileUrl.split("/").pop() || bg.id, url: bg.fileUrl, source: "Event background", details: bg.fileType || "Background", categoryName: bg.categoryName, createdAt: bg.createdAt }))}
              selectedId={backgroundId}
              onSelect={(value) => { setBackgroundId(value); setTemplateId(""); setSourceImageId(""); }}
              emptyLabel="No event backgrounds available."
            />
            <ArtworkChoicePicker
              label="Use another event image (optional)"
              options={sourceImages.filter((candidate) => candidate.id !== image?.id && !!candidate.fileUrl && !candidate.renderDirty && !candidate.renderError).map((candidate) => ({
                id: candidate.id, name: candidate.name || `Event image ${candidate.id.slice(0, 6)}`, url: candidate.fileUrl!, source: candidate.source, details: candidate.role, createdAt: candidate.createdAt,
              }))}
              selectedId={sourceImageId}
              onSelect={(value) => { setSourceImageId(value); setTemplateId(""); setBackgroundId(""); }}
              emptyLabel="No successfully rendered event images are available."
            />
            <p className="text-xs text-muted-foreground">Choose a Brand Library asset, event background, another successfully rendered event image, or leave all three clear for the intentional branded gradient. Event logo is optional.</p>
          </div>
        )}

        {isAnchor && (
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label className="text-xs">Overlay headline <span className="font-normal text-muted-foreground">{overlayHeadline.length}/180</span></Label>
              <Input maxLength={180} value={overlayHeadline} onChange={(e) => setOverlayHeadline(e.target.value)} placeholder="Optional headline" />
            </div>
            <div className="grid gap-1">
              <Label className="text-xs">Supporting text <span className="font-normal text-muted-foreground">{overlaySupportingText.length}/240</span></Label>
              <Input maxLength={240} value={overlaySupportingText} onChange={(e) => setOverlaySupportingText(e.target.value)} placeholder="Optional supporting text" />
            </div>
          </div>
        )}

        {!isAnchor && source === "uploaded" && (
          <div className="grid gap-1">
            <Label className="text-xs">Or select an original from Visual Assets</Label>
            <ArtworkChoicePicker
              label="Select an original from Visual Assets"
              options={templates.filter((asset) => !!asset.fileUrl).map((asset) => ({ id: asset.id, name: asset.name, url: asset.fileUrl!, source: "Visual Assets", details: asset.fileType || "Image", categoryName: asset.categoryName, createdAt: asset.createdAt }))}
              selectedId={image?.brandAssetId}
              onSelect={onSelectLibraryImage}
              emptyLabel="No image assets available."
            />
            <p className="text-xs text-muted-foreground">This links the library file without uploading or copying it.</p>
          </div>
        )}

        <div className="flex items-center gap-2">
          {source === "uploaded" ? (
            <label className="inline-flex">
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])}
              />
              <Button asChild size="sm" disabled={busy}>
                <span>
                  <Upload className="w-4 h-4 mr-1" /> {busy ? "Uploading…" : "Upload"}
                </span>
              </Button>
            </label>
          ) : (
            <Button size="sm" onClick={render} disabled={busy}>
              <Sparkles className="w-4 h-4 mr-1" /> {busy ? "Working…" : image?.fileUrl ? "Regenerate" : "Generate"}
            </Button>
          )}
          {isAnchor && (
            <Button variant="outline" size="sm" onClick={async () => {
              setBusy(true);
              try {
                await ensureImage({});
                onChange();
                queryClient.invalidateQueries({ queryKey: ["/api/brand-assets"] });
                toast({ title: "Overlay controls saved", description: "The current preview is marked stale until regenerated." });
              } catch (e: any) {
                toast({ title: "Error", description: e.message, variant: "destructive" });
              } finally { setBusy(false); }
            }} disabled={busy || !image}>
              Save overlay
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Generate & Review ──────────────────────────────────────────────────────────

function GenerateTab({
  conferenceId,
  eventName,
  accounts,
  sessions,
  images,
  selectedImageIds,
  onArtworkChange,
  eventContext,
  onOpenGraphics,
}: {
  conferenceId: string;
  eventName: string;
  accounts: SocialAccount[];
  sessions: Session[];
  images: ConfImage[];
  selectedImageIds: string[] | null;
  onArtworkChange: () => void;
  eventContext: { eventName: string; startDate?: string | null; endDate?: string | null; website?: string | null };
  onOpenGraphics: (image?: ConfImage) => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [polling, setPolling] = useState(false);
  const [filterPlatform, setFilterPlatform] = useState("all");
  const [filterSessionId, setFilterSessionId] = useState("all");
  const [showRejected, setShowRejected] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const selectedArtwork = orderEventArtwork(images.map((image) => ({
    ...image,
    sessionStart: image.sessionId ? sessions.find((session) => session.id === image.sessionId)?.sessionStart : undefined,
  })).filter((image) => image.status !== "archived" && selectedImageIds?.includes(image.id)));
  const orderedImageIds = selectedArtwork.map((image) => image.id);
  const artworkReady =
    selectedArtwork.some((image) => image.role === "anchor" && !image.sessionId) &&
    selectedArtwork.length === (selectedImageIds?.length ?? 0) &&
    selectedArtwork.every((image) => !!image.fileUrl && !!image.contextToken && !image.renderDirty && !image.renderError && !image.reviewRequired);

  const { data: status } = useQuery<{ status: string; errorMessage?: string | null }>({
    queryKey: ["/api/conferences", getTabMarketId(), conferenceId, "gen-status"],
    queryFn: async () => {
      const r = await fetch(`/api/conferences/${conferenceId}/generate-posts-status`, { credentials: "include" });
      return r.ok ? r.json() : { status: "unknown" };
    },
    refetchInterval: polling ? 2500 : false,
  });

  const { data: posts = [], refetch: refetchPosts } = useQuery<Post[]>({
    queryKey: ["/api/conferences", getTabMarketId(), conferenceId, "posts"],
    queryFn: async () => {
      const r = await fetch(`/api/conferences/${conferenceId}/posts`, { credentials: "include" });
      return r.ok ? r.json() : [];
    },
  });

  // Stop polling + refresh posts once generation settles.
  useEffect(() => {
    if (polling && status && (status.status === "completed" || status.status === "failed")) {
      setPolling(false);
      refetchPosts();
      onArtworkChange();
      if (status.status === "failed") {
        toast({ title: "Generation failed", description: status.errorMessage || undefined, variant: "destructive" });
      } else {
        toast({ title: "Posts generated" });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polling, status?.status]);

  const generate = useMutation({
    mutationFn: async (options?: { accountIds: string[] }) => {
      if (!artworkReady || !orderedImageIds.length) throw new Error("Select and review current rendered event artwork before generating.");
      const imageById = new Map(selectedArtwork.map((image) => [image.id, image]));
      const imageSnapshots = orderedImageIds.map((imageId) => {
        const image = imageById.get(imageId);
        if (!image?.fileUrl || !image.contextToken) throw new Error("Artwork changed since preview. Reload the event and inspect it again.");
        return { id: image.id, fileUrl: image.fileUrl, contextToken: image.contextToken };
      });
      const scopeResponse = await fetch(`/api/conferences/${conferenceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ selectedImageIds: orderedImageIds }),
      });
      if (!scopeResponse.ok) throw new Error((await scopeResponse.json().catch(() => ({}))).error || "Could not save artwork selection");
      const r = await fetch(`/api/conferences/${conferenceId}/generate-posts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          socialAccountIds: options?.accountIds ?? selected,
          imageIds: orderedImageIds,
          imageSnapshots,
          generateImages: false,
          tzOffset: new Date().getTimezoneOffset(),
        }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to start");
      return r.json();
    },
    onSuccess: () => {
      queryClient.setQueryData(
        ["/api/conferences", getTabMarketId(), conferenceId, "gen-status"],
        { status: "pending" },
      );
      setPolling(true);
      setSelectedKeys(new Set());
      toast({ title: "Generating posts…", description: "This runs in the background." });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const approveGroup = useMutation({
    mutationFn: async ({ postIds, action }: { postIds: string[]; action: "approve" | "csv_only" | "unapprove" | "reject" | "unreject" }) => {
      const r = await fetch(`/api/conferences/${conferenceId}/posts/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ postIds, action }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to update posts");
    },
    onSuccess: () => refetchPosts(),
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const bulkApprove = useMutation({
    mutationFn: async ({ platform, action }: { platform: string; action: "approve" | "csv_only" | "unapprove" }) => {
      const r = await fetch(`/api/conferences/${conferenceId}/posts/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ platform, action }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to update posts");
    },
    onSuccess: (_, vars) => {
      refetchPosts();
      const label = vars.action === "approve" ? "Approved — CSV-only delivery stays unchanged" : vars.action === "csv_only" ? "Approved for CSV-only delivery" : "Reset to draft";
      toast({ title: label });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const groups = useMemo(() => groupPosts(posts), [posts]);
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  // Platforms that have connected accounts (for showing Twitter hint)
  const connectedPlatforms = useMemo(() => new Set(accounts.map((a) => a.platform)), [accounts]);

  // Group counts per platform for bulk-approve card
  const platformGroups = useMemo(() => {
    const map = new Map<string, PostGroup[]>();
    for (const g of groups) {
      if (g.approvalState === "rejected") continue;
      if (!map.has(g.platform)) map.set(g.platform, []);
      map.get(g.platform)!.push(g);
    }
    return map;
  }, [groups]);

  // Filtered view for the review list
  const visibleGroups = useMemo(() => {
    return groups.filter((g) => {
      if (g.approvalState === "rejected" && !showRejected) return false;
      if (filterPlatform !== "all" && g.platform !== filterPlatform) return false;
      if (filterSessionId !== "all") {
        if (filterSessionId === "__anchor__") { if (g.postRole !== "anchor") return false; }
        else { if (g.sessionId !== filterSessionId) return false; }
      }
      return true;
    });
  }, [groups, showRejected, filterPlatform, filterSessionId]);

  const rejectedCount = useMemo(() => groups.filter((g) => g.approvalState === "rejected").length, [groups]);
  const recoveryAccountIds = rejectedBatchAccountIds(posts, accounts);

  // Per-group selection helpers
  const toggleKey = (key: string) => setSelectedKeys((prev) => {
    const next = new Set(prev);
    next.has(key) ? next.delete(key) : next.add(key);
    return next;
  });
  const clearSelection = () => setSelectedKeys(new Set());
  const selectAllVisible = () => setSelectedKeys(new Set(visibleGroups.map((g) => g.key)));

  return (
    <div className="space-y-4">
      <EventBulkExportDialog open={exportOpen} onOpenChange={setExportOpen}
        events={[{ id: conferenceId, name: eventName, status: "active" }]} />
      <EventArtworkScope
        conferenceId={conferenceId}
        images={images.map((image) => ({
          ...image,
          sessionTitle: image.sessionId ? sessions.find((session) => session.id === image.sessionId)?.title : undefined,
          sessionStart: image.sessionId ? sessions.find((session) => session.id === image.sessionId)?.sessionStart : undefined,
        }))}
        selectedImageIds={selectedImageIds}
        onSaved={onArtworkChange}
        mode="generate"
        context={eventContext}
        onOpenGraphics={onOpenGraphics}
      />
      <EventPostArtworkRepair
        conferenceId={conferenceId}
        posts={posts}
        images={images}
        onRepaired={() => { void refetchPosts(); }}
      />
      {rejectedCount > 0 && (
        <Card className="border-destructive/40" data-testid="rejected-batch-recovery">
          <CardHeader>
            <CardTitle className="text-base">Create a fresh batch for rejected accounts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {rejectedCount} posts were rejected. Generate a new draft batch using the event's current details.
              Existing drafts, approvals, and historical posts are preserved; this only appends new posts for those accounts.
              Leave Booth details blank if you do not have a booth.
            </p>
            {recoveryAccountIds.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                The original accounts are no longer available. Select accounts below to generate a new batch.
              </p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Accounts: {accounts.filter((a) => recoveryAccountIds.includes(a.id)).map((a) => `${a.accountName} · ${a.platform}`).join(", ")}
                </p>
                <Button
                  data-testid="button-generate-fresh-rejected-batch"
                  disabled={generate.isPending || polling || approveGroup.isPending || !artworkReady}
                  onClick={() => {
                    setSelected(recoveryAccountIds);
                    generate.mutate({ accountIds: recoveryAccountIds });
                  }}
                >
                  <RefreshCw className={`w-4 h-4 mr-1 ${polling ? "animate-spin" : ""}`} />
                  {polling ? "Generating…" : "Generate another draft batch"}
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Generate posts</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label className="text-xs">Publish to accounts</Label>
            {accounts.length === 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="text-sm text-muted-foreground">No social accounts are connected for this market.</p>
                <Link href="/app/marketing/social-accounts" className="text-sm font-medium text-primary underline underline-offset-2" data-testid="link-event-social-accounts-empty">
                  Connect Social Accounts
                </Link>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2 mt-2">
                {accounts.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => toggle(a.id)}
                    className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                      selected.includes(a.id) ? "bg-primary text-primary-foreground border-primary" : "bg-muted"
                    }`}
                  >
                    {a.accountName} · {a.platform}
                  </button>
                ))}
              </div>
            )}
            {!connectedPlatforms.has("twitter") && !connectedPlatforms.has("x_post") && (
              <p className="text-xs text-muted-foreground mt-2">
                Want to generate X/Twitter posts?{" "}
                <Link href="/app/marketing/social-accounts" className="font-medium text-primary underline underline-offset-2" data-testid="link-event-social-accounts-x">
                  Open Social Accounts
                </Link>{" "}
                and it will appear here.
              </p>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            {sessions.length === 0
              ? "No sessions are listed, so generation will create main-event anchor posts only. Post volume is determined by the promotion window and cadence above; event images rotate per account."
              : `Generates ${sessions.length} session posts plus anchor posts, each with multiple copy variations, scheduled across your promotion window. Event images rotate per account.`}{" "}
            This appends a new draft batch and preserves every existing post, including historical and published posts. Image selection changes rotation only; it never changes post volume.
          </p>

          <Button
            onClick={() => generate.mutate(undefined)}
            disabled={selected.length === 0 || generate.isPending || polling || !artworkReady}
          >
            <RefreshCw className={`w-4 h-4 mr-1 ${polling ? "animate-spin" : ""}`} />
            {polling ? "Generating…" : "Generate new draft batch"}
          </Button>
        </CardContent>
      </Card>

      {posts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Approve posts for publishing</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Generated posts are drafts. <strong>Approve</strong> posts on a connected account and Orbit will
              auto-publish them on schedule. Mark others as <strong>CSV-only</strong> to export them for external
              schedulers (Buffer, Hootsuite, SocialPilot, etc.) instead.
            </p>
            {Array.from(platformGroups.entries()).map(([platform, pgs]) => {
              const approvedCount = pgs.filter((g) => g.approvalState === "approved").length;
              const csvCount = pgs.filter((g) => g.approvalState === "csv_only").length;
              const draftCount = pgs.length - approvedCount - csvCount;
              const isLinkedIn = platform === "linkedin";
              const hasAccount = connectedPlatforms.has(platform) || connectedPlatforms.has(platform.replace("x_post", "twitter"));
              return (
                <div key={platform} className="rounded-md border p-3 space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium capitalize">{platform === "twitter" || platform === "x_post" ? "X / Twitter" : platform}</span>
                      <span className="text-xs text-muted-foreground">{pgs.length} post{pgs.length !== 1 ? "s" : ""}</span>
                      {approvedCount > 0 && (
                        <Badge variant="default" className="text-xs gap-1">
                          <CheckCircle2 className="w-3 h-3" />{approvedCount} approved
                        </Badge>
                      )}
                      {csvCount > 0 && (
                        <Badge variant="secondary" className="text-xs gap-1">
                          <Ban className="w-3 h-3" />{csvCount} CSV-only
                        </Badge>
                      )}
                      {draftCount > 0 && (
                        <Badge variant="outline" className="text-xs">{draftCount} draft</Badge>
                      )}
                    </div>
                    {hasAccount ? (
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="default"
                          className="gap-1.5 h-7 text-xs"
                          disabled={bulkApprove.isPending}
                          onClick={() => bulkApprove.mutate({ platform, action: "approve" })}
                          data-testid={`button-approve-all-${platform}`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />Approve all
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5 h-7 text-xs"
                          disabled={bulkApprove.isPending}
                          onClick={() => bulkApprove.mutate({ platform, action: "csv_only" })}
                          data-testid={`button-csvonly-all-${platform}`}
                        >
                          <Ban className="w-3.5 h-3.5" />CSV-only
                        </Button>
                        {(approvedCount > 0 || csvCount > 0) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-muted-foreground"
                            disabled={bulkApprove.isPending}
                            onClick={() => bulkApprove.mutate({ platform, action: "unapprove" })}
                          >
                            Reset
                          </Button>
                        )}
                      </div>
                    ) : (
                      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {isLinkedIn ? "Connect a LinkedIn account to approve for auto-publish" : "No connected account — use CSV export"}
                        <Link href="/app/marketing/social-accounts" className="font-medium text-primary underline underline-offset-2" data-testid={`link-event-social-accounts-${platform}`}>
                          Social Accounts
                        </Link>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <CardTitle className="text-base">
              Review ({groups.filter(g => g.approvalState !== "rejected").length} posts
              {rejectedCount > 0 && `, ${rejectedCount} rejected`})
            </CardTitle>
            {posts.length > 0 && (
              <div className="flex items-center gap-2">
                <Button variant="outline" className="gap-2" onClick={() => setExportOpen(true)} data-testid="button-export-csv-event">
                  <Download className="w-4 h-4" />Export CSV
                </Button>
              </div>
            )}
          </div>

          {/* Filter toolbar */}
          {groups.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Select value={filterPlatform} onValueChange={(v) => { setFilterPlatform(v); clearSelection(); }}>
                <SelectTrigger className="h-7 w-36 text-xs">
                  <SelectValue placeholder="All platforms" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All platforms</SelectItem>
                  {Array.from(new Set(groups.map(g => g.platform))).sort().map(p => (
                    <SelectItem key={p} value={p} className="capitalize">{p === "twitter" || p === "x_post" ? "X / Twitter" : p}</SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={filterSessionId} onValueChange={(v) => { setFilterSessionId(v); clearSelection(); }}>
                <SelectTrigger className="h-7 w-40 text-xs">
                  <SelectValue placeholder="All targets" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All targets</SelectItem>
                  <SelectItem value="__anchor__">Anchor posts</SelectItem>
                  {sessions.filter(s => s.id).map(s => (
                    <SelectItem key={s.id} value={s.id}>{s.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {rejectedCount > 0 && (
                <button
                  className={`h-7 px-2 rounded text-xs border transition-colors ${showRejected ? "bg-destructive/10 border-destructive/30 text-destructive" : "border-input text-muted-foreground hover:bg-muted"}`}
                  onClick={() => setShowRejected(v => !v)}
                >
                  {showRejected ? "Hide" : "Show"} {rejectedCount} rejected
                </button>
              )}

              {(filterPlatform !== "all" || filterSessionId !== "all" || showRejected) && (
                <button className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground" onClick={() => { setFilterPlatform("all"); setFilterSessionId("all"); setShowRejected(false); clearSelection(); }}>
                  Clear filters
                </button>
              )}
            </div>
          )}
        </CardHeader>

        <CardContent className="space-y-3">
          {/* Bulk action bar */}
          {selectedKeys.size > 0 && (
            <div className="flex items-center gap-2 rounded-md bg-muted/60 border px-3 py-2 flex-wrap">
              <span className="text-xs text-muted-foreground">{selectedKeys.size} selected</span>
              <div className="flex items-center gap-1.5 ml-auto flex-wrap">
                <Button size="sm" variant="default" className="h-7 text-xs gap-1"
                  disabled={approveGroup.isPending}
                  onClick={() => { approveGroup.mutate({ postIds: visibleGroups.filter(g => selectedKeys.has(g.key)).flatMap(g => g.variants.map(v => v.id)), action: "approve" }); clearSelection(); }}>
                  <CheckCircle2 className="w-3 h-3" />Approve
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs gap-1"
                  disabled={approveGroup.isPending}
                  onClick={() => { approveGroup.mutate({ postIds: visibleGroups.filter(g => selectedKeys.has(g.key)).flatMap(g => g.variants.map(v => v.id)), action: "csv_only" }); clearSelection(); }}>
                  <Ban className="w-3 h-3" />CSV only
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-xs gap-1 text-destructive hover:text-destructive"
                  disabled={approveGroup.isPending}
                  onClick={() => { approveGroup.mutate({ postIds: visibleGroups.filter(g => selectedKeys.has(g.key)).flatMap(g => g.variants.map(v => v.id)), action: "reject" }); clearSelection(); }}>
                  <X className="w-3 h-3" />Reject
                </Button>
                {visibleGroups.some(g => selectedKeys.has(g.key) && g.approvalState === "rejected") && (
                  <Button size="sm" variant="ghost" className="h-7 text-xs gap-1"
                    disabled={approveGroup.isPending}
                    onClick={() => { approveGroup.mutate({ postIds: visibleGroups.filter(g => selectedKeys.has(g.key)).flatMap(g => g.variants.map(v => v.id)), action: "unreject" }); clearSelection(); }}>
                    <RefreshCw className="w-3 h-3" />Restore
                  </Button>
                )}
                <button className="text-xs text-muted-foreground hover:text-foreground ml-1" onClick={clearSelection}>Deselect all</button>
              </div>
            </div>
          )}

          {/* Select all / none bar */}
          {visibleGroups.length > 0 && selectedKeys.size === 0 && (
            <div className="flex items-center gap-2">
              <button className="text-xs text-primary hover:underline" onClick={selectAllVisible}>Select all {visibleGroups.length}</button>
            </div>
          )}

          {groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">No posts yet. Generate to see drafts here.</p>
          ) : visibleGroups.length === 0 ? (
            <p className="text-sm text-muted-foreground">No posts match the current filters.</p>
          ) : (
            visibleGroups.map((g) => {
              const isSelected = selectedKeys.has(g.key);
              const isRejected = g.approvalState === "rejected";
              const sessionName = g.sessionId ? sessions.find(s => s.id === g.sessionId)?.title : null;
              return (
                <div
                  key={g.key}
                  className={`rounded-md border p-3 transition-colors ${isSelected ? "border-primary bg-primary/5" : ""} ${isRejected ? "opacity-50" : ""}`}
                >
                  <div className="flex items-start gap-2 mb-2 flex-wrap">
                    {/* Checkbox */}
                    <button
                      className={`mt-0.5 h-4 w-4 shrink-0 rounded border flex items-center justify-center transition-colors ${isSelected ? "bg-primary border-primary" : "border-muted-foreground/50 hover:border-primary"}`}
                      onClick={() => toggleKey(g.key)}
                      aria-label={isSelected ? "Deselect" : "Select"}
                    >
                      {isSelected && <span className="text-[9px] text-primary-foreground font-bold leading-none">✓</span>}
                    </button>

                    <div className="flex items-center gap-2 flex-1 flex-wrap">
                      <Badge variant={g.postRole === "anchor" ? "default" : "secondary"}>
                        {g.postRole === "anchor" ? "Anchor" : sessionName ?? "Session"}
                      </Badge>
                      <span className="text-xs text-muted-foreground capitalize">{g.platform === "twitter" || g.platform === "x_post" ? "X / Twitter" : g.platform}</span>
                      {g.approvalState === "approved" && <Badge variant="default" className="text-xs gap-1 bg-green-600"><CheckCircle2 className="w-3 h-3" />Approved</Badge>}
                      {g.approvalState === "csv_only" && <Badge variant="secondary" className="text-xs gap-1"><Ban className="w-3 h-3" />CSV-only</Badge>}
                      {g.approvalState === "rejected" && <Badge variant="destructive" className="text-xs gap-1"><X className="w-3 h-3" />Rejected</Badge>}
                      {g.scheduledDate && (
                        <span className="text-xs text-muted-foreground flex items-center gap-1">
                          <Calendar className="w-3 h-3" />{new Date(g.scheduledDate).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                        </span>
                      )}
                    </div>

                    {/* Per-post actions */}
                    <div className="flex items-center gap-1">
                      {!isRejected && g.approvalState !== "approved" && connectedPlatforms.has(g.platform) && (
                        <Button size="sm" variant="ghost" className="h-6 text-xs gap-1 text-green-600 hover:text-green-700 hover:bg-green-50" disabled={approveGroup.isPending}
                          onClick={() => approveGroup.mutate({ postIds: g.variants.map(v => v.id), action: "approve" })}>
                          <CheckCircle2 className="w-3 h-3" />Approve
                        </Button>
                      )}
                      {!isRejected && g.approvalState !== "csv_only" && (
                        <Button size="sm" variant="ghost" className="h-6 text-xs gap-1 text-muted-foreground" disabled={approveGroup.isPending}
                          onClick={() => approveGroup.mutate({ postIds: g.variants.map(v => v.id), action: "csv_only" })}>
                          <Ban className="w-3 h-3" />CSV
                        </Button>
                      )}
                      {!isRejected ? (
                        <Button size="sm" variant="ghost" className="h-6 text-xs gap-1 text-muted-foreground hover:text-destructive" disabled={approveGroup.isPending}
                          onClick={() => approveGroup.mutate({ postIds: g.variants.map(v => v.id), action: "reject" })}>
                          <X className="w-3 h-3" />Reject
                        </Button>
                      ) : (
                        <Button size="sm" variant="ghost" className="h-6 text-xs gap-1 text-muted-foreground" disabled={approveGroup.isPending}
                          onClick={() => approveGroup.mutate({ postIds: g.variants.map(v => v.id), action: "unreject" })}>
                          <RefreshCw className="w-3 h-3" />Restore
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-[120px,1fr]">
                    <div className="aspect-video rounded border bg-muted/40 flex items-center justify-center overflow-hidden">
                      {g.imageUrl ? <img src={g.imageUrl} alt="graphic" className="w-full h-full object-cover" /> : <ImageIcon className="w-5 h-5 text-muted-foreground" />}
                    </div>
                    <div className="space-y-2">
                      {g.variants.map((v, i) => (
                        <div key={v.id} className="text-sm">
                          <span className="text-xs font-semibold text-muted-foreground">Variation {i + 1}</span>
                          <p className="whitespace-pre-wrap">{v.content}</p>
                          {v.hashtags && v.hashtags.length > 0 && (
                            <p className="text-xs text-primary mt-0.5">{v.hashtags.map(h => `#${h}`).join(" ")}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}

interface PostGroup {
  key: string;
  postRole?: string | null;
  platform: string;
  scheduledDate?: string | null;
  imageUrl?: string | null;
  sessionId?: string | null;
  variants: Post[];
  approvalState?: "approved" | "csv_only" | "rejected" | "draft";
}

function groupPosts(posts: Post[]): PostGroup[] {
  const map = new Map<string, PostGroup>();
  for (const p of posts) {
    const key = p.variantGroup || p.id;
    if (!map.has(key)) {
      map.set(key, {
        key,
        postRole: p.postRole,
        platform: p.platform,
        scheduledDate: p.scheduledDate,
        imageUrl: p.overrideImageUrl,
        sessionId: p.conferenceSessionId ?? null,
        variants: [],
      });
    }
    map.get(key)!.variants.push(p);
  }
  const groups = Array.from(map.values());
  for (const g of groups) {
    const rejected = g.variants.every((v) => v.status === "rejected");
    const approved = !rejected && g.variants.every((v) => v.status === "approved");
    const csvOnly = !rejected && g.variants.every((v) => v.deliveryMode === "csv");
    g.approvalState = rejected ? "rejected" : csvOnly ? "csv_only" : approved ? "approved" : "draft";
  }
  return groups.sort((a, b) => {
    if (a.postRole === "anchor" && b.postRole !== "anchor") return -1;
    if (b.postRole === "anchor" && a.postRole !== "anchor") return 1;
    return (a.scheduledDate || "").localeCompare(b.scheduledDate || "");
  });
}
