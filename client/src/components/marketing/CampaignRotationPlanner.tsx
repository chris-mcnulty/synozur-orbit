import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, CheckCircle2, Image as ImageIcon, Loader2, Shuffle, StopCircle, WandSparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import { useToast } from "@/hooks/use-toast";
import { itemDeepLinkHref } from "@/lib/marketing-deep-links";
import { RotationScheduleDialog } from "./RotationScheduleDialog";

type Asset = { id: string; title: string; leadImageUrl?: string; url?: string; status?: string };
type Account = { id: string; platform: string; accountName: string; status?: string };
type Day = { date: string; scheduledAt: string; assetId: string };
type Slot = { id: string; date: string; assetId: string; socialAccountId: string; scheduledAt: string; postScheduledDate?: string | null; status: "pending" | "generating" | "generated" | "failed"; postId?: string; error?: string };
type Plan = { id: string; seed: string; startDate: string; numberOfDays: number; postingTime: string; timeZone: string; includeSaturday: boolean; includeSunday: boolean; assetIds: string[]; accountIds: string[]; confirmed: boolean; days: Day[]; uncoveredAssetIds: string[] };
type Rotation = { plan: Plan | null; slots: Slot[]; running: boolean; progress?: { total: number; processed: number; failed: number } | null };

async function request(path: string, method = "GET", body?: unknown) {
  const expectedContext = getTabContextSnapshot();
  const response = await fetch(path, {
    method, credentials: "include",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (expectedContext !== getTabContextSnapshot()) throw new Error("Workspace changed. The previous rotation action was discarded.");
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Rotation request failed");
  return response.status === 204 ? null : response.json().catch(() => null);
}

export function CampaignRotationPlanner({ campaignId, assets, accounts, initial, autoOpen, onCancelSetup }: {
  campaignId: string; assets: Asset[]; accounts: Account[];
  initial?: { startDate?: string; numberOfDays?: number; includeSaturday?: boolean; includeSunday?: boolean };
  autoOpen?: boolean;
  /** Lets a campaign without a plan close the setup form instead of showing a standing card. */
  onCancelSetup?: () => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const context = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  const [configure, setConfigure] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [assetIds, setAssetIds] = useState<string[]>([]);
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [startDate, setStartDate] = useState(initial?.startDate?.slice(0, 10) || new Date().toISOString().slice(0, 10));
  const [numberOfDays, setNumberOfDays] = useState(initial?.numberOfDays || 7);
  const [postingTime, setPostingTime] = useState("09:00");
  const [timeZone, setTimeZone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [includeSaturday, setIncludeSaturday] = useState(!!initial?.includeSaturday);
  const [includeSunday, setIncludeSunday] = useState(!!initial?.includeSunday);
  const [scopeAtMount] = useState(context);
  // Same Orbit tracked links (UTM-tagged redirects) as campaign post generation. Instagram captions never carry links.
  const [trackLinks, setTrackLinks] = useState(true);
  const initializedAssets = useRef(false);
  const initializedAccounts = useRef(false);
  const eligibleAssets = useMemo(() => assets.filter(a => a.status !== "archived" && !!a.url && !!a.leadImageUrl), [assets]);
  const eligibleAccounts = useMemo(() => accounts.filter(a => !a.status || a.status === "active"), [accounts]);
  useEffect(() => {
    if (!initializedAssets.current && eligibleAssets.length) {
      initializedAssets.current = true;
      setAssetIds(eligibleAssets.map(a => a.id));
    }
    if (!initializedAccounts.current && eligibleAccounts.length) {
      initializedAccounts.current = true;
      setAccountIds(eligibleAccounts.map(a => a.id));
    }
  }, [eligibleAssets, eligibleAccounts]);
  useEffect(() => {
    if (context !== scopeAtMount) {
      setAssetIds([]); setAccountIds([]); setConfigure(false);
      setScheduleOpen(false);
    }
  }, [context, scopeAtMount]);
  const queryKey = ["/api/campaigns", campaignId, "rotation", context];
  const { data, isLoading, isError, refetch } = useQuery<Rotation>({
    queryKey,
    queryFn: () => request(`/api/campaigns/${campaignId}/rotation`),
    refetchInterval: query => (query.state.data as Rotation | undefined)?.running ? 1800 : false,
  });
  useEffect(() => {
    if (autoOpen && data && !data.plan) setConfigure(true);
  }, [autoOpen, data]);
  const invalidate = () => qc.invalidateQueries({ queryKey });
  const mutation = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) => {
      if (getTabContextSnapshot() !== scopeAtMount) throw new Error("Workspace changed. Reopen the campaign to continue this rotation.");
      return request(`/api/campaigns/${campaignId}/rotation${path}`, method, body);
    },
    onSuccess: async (_result, variables) => {
      if (variables.path === "") setConfigure(false);
      await invalidate();
      if (getTabContextSnapshot() === scopeAtMount) await qc.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}`] });
    },
    onError: (e: Error) => toast({ title: "Rotation not updated", description: e.message, variant: "destructive" }),
  });
  const plan = data?.plan;
  const assetById = useMemo(() => new Map(assets.map(a => [a.id, a])), [assets]);
  const accountById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts]);
  const generated = data?.slots.filter(slot => slot.status === "generated" && slot.postId).length ?? 0;
  const failed = data?.slots.filter(slot => slot.status === "failed").length ?? 0;
  useEffect(() => {
    if (!plan || context !== scopeAtMount) return;
    // Worker completion is observed by polling, not just the initial POST.
    qc.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/generated-posts`] });
    qc.invalidateQueries({ queryKey: ["/api/generated-posts/calendar"] });
    qc.invalidateQueries({ queryKey: ["/api/marketing-calendar"] });
  }, [campaignId, generated, plan?.confirmed, data?.running, context, scopeAtMount, qc]);
  const total = data?.slots.length ? data.slots.length : (plan?.days.length ?? 0) * (plan?.accountIds.length ?? 0);
  const missing = Math.max(0, total - generated);
  const run = data?.running ? data.progress : null;
  const runLabel = run && run.total ? `Writing ${Math.min(run.total, run.processed + 1)} of ${run.total}…` : "Writing drafts…";
  const generateLabel = failed ? `Retry missing (${missing})` : generated ? `Generate remaining ${missing}` : `Generate all ${missing} drafts`;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
  const savePlan = () => mutation.mutate({ path: "", method: "POST", body: { startDate, numberOfDays: Math.min(365, Math.max(1, Number(numberOfDays))), postingTime, timeZone, includeSaturday, includeSunday, assetIds, accountIds } });
  if (isLoading) return <Card><CardHeader><div className="h-5 w-52 animate-pulse rounded bg-muted" /><div className="h-4 w-72 animate-pulse rounded bg-muted" /></CardHeader><CardContent><div className="h-28 animate-pulse rounded bg-muted" /></CardContent></Card>;
  return <Card className="overflow-hidden border-primary/25">
    <CardHeader className="bg-primary/[0.035]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><CardTitle className="flex items-center gap-2 text-lg"><CalendarClock className="h-5 w-5 text-primary" /> Daily rotation</CardTitle><CardDescription className="mt-1">One featured item each eligible day. Every selected account gets its own platform-ready draft.</CardDescription></div>
        {plan && <Badge variant={plan.confirmed ? "secondary" : "outline"}>{plan.confirmed ? "Dates confirmed" : "Preview only"}</Badge>}
      </div>
    </CardHeader>
    <CardContent className="space-y-4 pt-5">
      {isError && <div className="flex items-center justify-between rounded-md border border-destructive/30 p-3 text-sm"><span className="text-destructive">Could not load the saved rotation.</span><Button variant="outline" size="sm" onClick={() => refetch()}>Retry</Button></div>}
      {!plan && !configure ? <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">Promote a set of assets, such as products or event sessions, with a saved daily order and a separate review draft for each active account.</p>
        <Button variant="outline" onClick={() => setConfigure(true)}>Set up daily rotation</Button>
      </div> : !plan || configure ? <>
        <p className="text-sm text-muted-foreground">Choose the items and accounts for this bounded run. The saved order stays fixed until you deliberately reshuffle it.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div><Label>First posting date</Label><Input type="date" min={today} value={startDate} onChange={e => setStartDate(e.target.value)} /></div>
          <div><Label>Eligible days · 1–365</Label><Input type="number" min={1} max={365} value={numberOfDays} onChange={e => setNumberOfDays(Number(e.target.value))} /></div>
          <div><Label>Posting time</Label><Input type="time" value={postingTime} onChange={e => setPostingTime(e.target.value)} /></div>
          <div><Label>IANA timezone</Label><Input value={timeZone} onChange={e => setTimeZone(e.target.value)} placeholder="America/Los_Angeles" /></div>
        </div>
        <div className="flex flex-wrap gap-5">
          <label className="flex items-center gap-2 text-sm"><Switch checked={includeSaturday} onCheckedChange={setIncludeSaturday} />Include Saturday</label>
          <label className="flex items-center gap-2 text-sm"><Switch checked={includeSunday} onCheckedChange={setIncludeSunday} />Include Sunday</label>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <fieldset className="space-y-2"><legend className="mb-2 text-sm font-medium">Featured items · {assetIds.length} selected</legend><div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">{eligibleAssets.map(asset => <label key={asset.id} className="flex cursor-pointer items-center gap-2 rounded p-1.5 hover:bg-muted"><input type="checkbox" checked={assetIds.includes(asset.id)} onChange={() => toggle(assetIds, setAssetIds, asset.id)} className="accent-primary" /><img src={asset.leadImageUrl} alt="" className="h-8 w-10 rounded object-cover" /><span className="text-sm">{asset.title}</span></label>)}{!eligibleAssets.length && <p className="p-2 text-xs text-muted-foreground">No eligible items yet. Each item needs an active asset, a landing-page URL, and an image.</p>}{assets.some(a => a.status !== "archived" && (!a.url || !a.leadImageUrl)) && <p className="px-2 text-[11px] text-amber-700">Items without both a landing-page URL and an image cannot be scheduled in this rotation.</p>}</div></fieldset>
          <fieldset className="space-y-2"><legend className="mb-2 text-sm font-medium">Publishing accounts · {accountIds.length} selected</legend><div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">{eligibleAccounts.map(account => <label key={account.id} className="flex cursor-pointer items-center gap-2 rounded p-2 hover:bg-muted"><input type="checkbox" checked={accountIds.includes(account.id)} onChange={() => toggle(accountIds, setAccountIds, account.id)} className="accent-primary" /><Badge variant="outline">{account.platform}</Badge><span className="text-sm">{account.accountName}</span></label>)}{!eligibleAccounts.length && <p className="p-2 text-xs text-muted-foreground">No active campaign accounts are available for this rotation.</p>}</div></fieldset>
        </div>
        <div className="flex flex-wrap justify-between gap-2 border-t pt-3"><p className="text-xs text-muted-foreground">Expected drafts: {numberOfDays * accountIds.length} · eligible day count is bounded by weekdays/weekends above.{startDate && startDate < today ? " Choose a future date so generated drafts can be confirmed." : ""}</p><div className="flex gap-2">{(plan || onCancelSetup) && <Button variant="ghost" onClick={() => plan ? setConfigure(false) : onCancelSetup?.()}>Cancel</Button>}<Button onClick={savePlan} disabled={mutation.isPending || !assetIds.length || !accountIds.length || !startDate || startDate < today || !timeZone.trim() || numberOfDays < 1 || numberOfDays > 365}>{mutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save rotation</Button></div></div>
      </> : <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{plan.numberOfDays} publishing days · {plan.accountIds.length} accounts · {total} posts · {plan.postingTime} {plan.timeZone}</p>
          <div className="flex flex-wrap gap-2">
            {!plan.confirmed && !generated && <Button size="sm" variant="outline" onClick={() => mutation.mutate({ path: "/reshuffle", method: "POST" })} disabled={mutation.isPending}><Shuffle className="mr-1.5 h-4 w-4" />Reshuffle order</Button>}
            {!plan.confirmed && !generated && <Button size="sm" variant="outline" onClick={() => {
              setAssetIds([...plan.assetIds]); setAccountIds([...plan.accountIds]); setStartDate(plan.startDate); setNumberOfDays(plan.numberOfDays);
              setPostingTime(plan.postingTime); setTimeZone(plan.timeZone); setIncludeSaturday(plan.includeSaturday); setIncludeSunday(plan.includeSunday); setConfigure(true);
            }}>Edit plan</Button>}
            {data?.running ? <Button size="sm" variant="destructive" onClick={() => mutation.mutate({ path: "/cancel", method: "POST" })}><StopCircle className="mr-1.5 h-4 w-4" />Cancel batch</Button> : <Button size="sm" onClick={() => mutation.mutate({ path: "/generate", method: "POST", body: { trackLinks } })} disabled={!missing || mutation.isPending}><WandSparkles className="mr-1.5 h-4 w-4" />{generateLabel}</Button>}
            {!data?.running && missing > 0 && <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Wrap purchase links in Orbit tracked links with UTM tags. Instagram captions never include links."><Switch checked={trackLinks} onCheckedChange={setTrackLinks} aria-label="Track links with UTM tags" />Track links (UTM)</label>}
            {generated > 0 && <Button size="sm" variant="secondary" onClick={() => setScheduleOpen(true)} disabled={mutation.isPending || data?.running}><CheckCircle2 className="mr-1.5 h-4 w-4" />Review / apply dates</Button>}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-md bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Generated</p><p className="text-xl font-semibold">{generated}<span className="text-sm font-normal text-muted-foreground"> / {total}</span></p></div>
          <div className="rounded-md bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Failed / missing</p><p className="text-xl font-semibold">{failed} / {missing}</p></div>
          <div className="rounded-md bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Run state</p><p className="flex items-center gap-1.5 text-sm font-medium" aria-live="polite">{data?.running ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />{runLabel}</> : plan.confirmed ? "Confirmed for review" : failed ? `${failed} failed · retry to fill them` : "Saved preview"}</p>{data?.running && run?.failed ? <p className="text-xs text-destructive">{run.failed} failed so far; the run continues.</p> : null}</div>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={total ? Math.round(generated / total * 100) : 0} aria-valuemin={0} aria-valuemax={100} aria-label="Rotation draft generation progress">
          <div className="h-full rounded-full bg-primary" style={{ width: `${total ? Math.round(generated / total * 100) : 0}%` }} />
        </div>
        {!data?.running && failed > 0 && <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <p className="font-medium text-destructive">{failed} planned {failed === 1 ? "draft" : "drafts"} could not be written. Retry missing regenerates only these.</p>
          <ul className="mt-1.5 max-h-32 space-y-0.5 overflow-y-auto text-xs text-muted-foreground">{(data?.slots ?? []).filter(slot => slot.status === "failed").map(slot => {
            const account = accountById.get(slot.socialAccountId);
            return <li key={slot.id}><span className="font-mono">{slot.date}</span> · {account?.platform || "Account"} · {account?.accountName || slot.socialAccountId}{slot.error ? ` — ${slot.error}` : ""}</li>;
          })}</ul>
        </div>}
        {plan.uncoveredAssetIds.length > 0 && <div className="flex gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm"><AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" /><span>Not featured in this shorter run: {plan.uncoveredAssetIds.map(id => assetById.get(id)?.title || id).join(", ")}</span></div>}
        <div className="max-h-[420px] overflow-auto rounded-lg border">
          <div className="divide-y">{plan.days.map(day => {
            const asset = assetById.get(day.assetId);
            const daySlots = (data?.slots ?? []).filter(slot => slot.date === day.date);
            return <div key={`${day.date}-${day.assetId}`} className="grid gap-2 p-3 sm:grid-cols-[100px_1fr]">
              <div><p className="text-[11px] text-muted-foreground">Planned date</p><p className="font-mono text-xs">{day.date}</p><p className="text-xs text-muted-foreground">{new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }).format(new Date(`${day.date}T12:00:00Z`))} · {plan.postingTime} {plan.timeZone}</p></div>
              <div className="space-y-2">
                <div className="flex items-center gap-3">{asset?.leadImageUrl ? <img src={asset.leadImageUrl} alt={asset.title ? `Image: ${asset.title}` : "Featured item image"} className="h-12 w-16 rounded object-cover" /> : <div className="flex h-12 w-16 items-center justify-center rounded bg-muted"><ImageIcon className="h-4 w-4 text-muted-foreground" /></div>}<div><p className="text-sm font-medium">{asset?.title || "Featured item"}</p>{asset?.url ? <a className="text-xs text-primary hover:underline" href={asset.url} target="_blank" rel="noreferrer">Open landing page</a> : <p className="text-xs text-muted-foreground">Landing page unavailable</p>}</div></div>
                <div className="flex flex-wrap gap-1.5">{plan.accountIds.map(accountId => {
                  const account = accountById.get(accountId); const slot = daySlots.find(s => s.socialAccountId === accountId);
                  const postHref = slot?.postId ? itemDeepLinkHref({ itemType: "social", itemId: slot.postId, campaignId }) : undefined;
                  return <a key={accountId} href={postHref || "#rotation-preview"} onClick={e => { if (!postHref) e.preventDefault(); }} className="inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] hover:bg-muted">
                    <span>{account?.platform || "Account"} · {account?.accountName || accountId}</span><Badge variant={slot?.status === "generated" ? "secondary" : slot?.status === "failed" ? "destructive" : "outline"}>{slot?.status === "generated" ? slot.postScheduledDate ? "dated" : "undated" : slot?.status || "planned"}</Badge>
                    {slot?.postScheduledDate && <span title="Actual post schedule">{new Intl.DateTimeFormat(undefined, { timeZone: plan.timeZone, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(slot.postScheduledDate))}</span>}
                    {slot?.error && <span className="max-w-36 truncate text-destructive" title={slot.error}>{slot.error}</span>}
                  </a>;
                })}</div>
              </div>
            </div>;
          })}</div>
        </div>
        <p className="text-xs text-muted-foreground">Dates above are planned rotation dates, not proof that a post is scheduled. Review / apply dates schedules generated draft or approved posts for export, even with failed slots. It never approves or publishes posts.</p>
      </>}
    </CardContent>
    {scheduleOpen && plan && <RotationScheduleDialog
      key={`${campaignId}-${context}`}
      plan={plan} slots={data?.slots ?? []} assets={assets} accounts={accounts}
      onClose={() => setScheduleOpen(false)}
      send={(path, body) => {
        if (getTabContextSnapshot() !== scopeAtMount) throw new Error("Workspace changed. Reopen the campaign to continue.");
        return request(`/api/campaigns/${campaignId}/rotation${path}`, "POST", body);
      }}
      onScheduled={async () => {
        if (getTabContextSnapshot() !== scopeAtMount) return;
        await Promise.all([
          invalidate(),
          qc.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}`] }),
          qc.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/generated-posts`] }),
          qc.invalidateQueries({ queryKey: ["/api/generated-posts/calendar"] }),
          qc.invalidateQueries({ queryKey: ["/api/marketing-calendar"] }),
        ]);
      }}
    />}
  </Card>;
}
