import { useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, ChevronDown, CircleHelp, ClipboardCheck, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";

interface ReadinessPayload {
  governed: boolean;
  mappingReady: boolean;
  category: string | null;
  subscriptionId: string | null;
  consentCheckedAt: string | null;
  counts: {
    total: number;
    linked: number;
    missingEmail: number;
    recoveryHeld: number;
    importHeld: number;
    optedOut: number;
    unknownPermission: number;
    eligible: number;
    engaged: number;
    unengaged: number;
    unknownHistory: number;
  };
  policy: { windowDays: number; minDelivered: number; applied: false };
  syncJobs: Array<{
    id: string; email: string; scope: string; category: string; status: string;
    attempts: number; lastError: string | null; updatedAt: string;
  }>;
  categories: Array<{ name: string }>;
  checklist: Array<{ key: string; label: string; verified: boolean; evidence: string | null; verifiedAt: string | null }>;
  contacts: Array<{
    id: string; email: string | null; eligibility: string; engagement: string;
    hubspotStatus: string; hubspotStatusObservedAt: string | null; hubspotHistory: string;
  }>;
}

const countItems: Array<{ key: keyof ReadinessPayload["counts"]; label: string; note: string }> = [
  { key: "total", label: "In scope", note: "Contacts evaluated for this category." },
  { key: "linked", label: "HubSpot linked", note: "A contact link exists; this alone is not permission." },
  { key: "missingEmail", label: "Missing email", note: "Cannot be considered for commercial email." },
  { key: "recoveryHeld", label: "Recovery held", note: "Historical recovery hold; current consent must be reviewed before any separate release." },
  { key: "importHeld", label: "Import protected", note: "Source subscription or delivery-risk evidence blocks sending independently of provider consent." },
  { key: "optedOut", label: "Opted out", note: "Suppressed for the selected category." },
  { key: "unknownPermission", label: "Unknown permission", note: "No affirmative permission evidence was found." },
  { key: "eligible", label: "Eligible", note: "Permission check result only; not send authorization." },
  { key: "engaged", label: "Engaged", note: "History meets the displayed evidence preview." },
  { key: "unengaged", label: "Unengaged", note: "Sufficient delivered exposure and observation time, but no recent strong engagement." },
  { key: "unknownHistory", label: "Unknown history", note: "History is unavailable; it is not treated as zero engagement." },
];

function nice(value: string) {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function dateLabel(value: string | null) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function HubspotRolloutReadiness({ isAdmin }: { isAdmin: boolean }) {
  const scope = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, () => "[null,null]");
  return <ScopedReadiness key={scope} scope={scope} isAdmin={isAdmin} />;
}

function ScopedReadiness({ isAdmin, scope }: { isAdmin: boolean; scope: string }) {
  const [selectedContacts, setSelectedContacts] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const [windowDays, setWindowDays] = useState(180);
  const [minDelivered, setMinDelivered] = useState(5);
  const [evidenceDrafts, setEvidenceDrafts] = useState<Record<string, string>>({});
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["/api/marketing-contacts/outbound-readiness", scope, category, windowDays, minDelivered];
  const assertScope = () => {
    if (getTabContextSnapshot() !== scope) throw new Error("Workspace changed. Reopen this action in the current workspace.");
  };
  const search = new URLSearchParams({ windowDays: String(windowDays), minDelivered: String(minDelivered) });
  if (category) search.set("category", category);

  const readinessQuery = useQuery<ReadinessPayload>({
    queryKey,
    queryFn: async () => {
      assertScope();
      const response = await apiRequest("GET", `/api/marketing-contacts/outbound-readiness?${search.toString()}`);
      return response.json();
    },
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["/api/marketing-contacts/outbound-readiness"] });

  const consentMutation = useMutation({
    mutationFn: async () => {
      assertScope();
      if (!category) throw new Error("Select a marketing category before checking consent.");
      const response = await apiRequest("POST", "/api/marketing-contacts/outbound-readiness/check-consent", {
        category, contactIds: selectedContacts.length ? selectedContacts : undefined,
      });
      return response.json();
    },
    onSuccess: () => {
      if (getTabContextSnapshot() !== scope) return;
      refresh();
      toast({ title: "Consent check completed", description: "Read-only category consent evidence was refreshed." });
    },
    onError: (error: Error) => toast({ title: "Consent check failed", description: error.message, variant: "destructive" }),
  });

  const retryMutation = useMutation({
    mutationFn: async (id: string) => {
      assertScope();
      const response = await apiRequest("POST", `/api/marketing-contacts/outbound-readiness/retry/${encodeURIComponent(id)}`);
      return response.json();
    },
    onSuccess: () => {
      if (getTabContextSnapshot() !== scope) return;
      refresh();
      toast({ title: "Unsubscribe retry queued" });
    },
    onError: (error: Error) => toast({ title: "Retry failed", description: error.message, variant: "destructive" }),
  });

  const checklistMutation = useMutation({
    mutationFn: async (data: { key: string; verified: boolean; evidence: string | null }) => {
      assertScope();
      const response = await apiRequest("PATCH", "/api/marketing-contacts/outbound-readiness/checklist", data);
      return response.json();
    },
    onSuccess: () => {
      if (getTabContextSnapshot() !== scope) return;
      refresh();
      toast({ title: "Checklist evidence saved" });
    },
    onError: (error: Error) => toast({ title: "Could not save checklist evidence", description: error.message, variant: "destructive" }),
  });

  const readiness = readinessQuery.data;
  const selectedCategory = category;

  return (
    <Card className="mb-5 overflow-hidden border-border/80">
      <CardHeader className="border-b bg-muted/25 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-primary" />
              Outbound rollout readiness
            </CardTitle>
            <CardDescription className="mt-1 max-w-3xl">
              Evidence for one commercial email category. Import-all is not send eligibility; unknown permission or history is never inferred as consent.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={selectedCategory || "__none"} onValueChange={(value) => setCategory(value === "__none" ? "" : value)}>
              <SelectTrigger className="h-9 w-[220px]" aria-label="Marketing subscription category">
                <SelectValue placeholder="Choose category" />
              </SelectTrigger>
              <SelectContent>
                {!readiness?.categories.length ? <SelectItem value="__none">No categories available</SelectItem> :
                  <SelectItem value="__none">Choose category</SelectItem>}
                {readiness?.categories.map((item) => <SelectItem key={item.name} value={item.name}>{item.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="sm" onClick={() => consentMutation.mutate()} disabled={!selectedCategory || consentMutation.isPending}>
              {consentMutation.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ClipboardCheck className="mr-1.5 h-4 w-4" />}
              {selectedContacts.length ? `Check ${selectedContacts.length} selected` : "Check all consent"}
            </Button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>Governance: <strong className="text-foreground">{readiness ? (readiness.governed ? "Enabled" : "Not verified") : "—"}</strong></span>
          <span>HubSpot mapping: <strong className="text-foreground">{readiness ? (readiness.mappingReady ? "Ready" : "Not ready") : "—"}</strong></span>
          <span>Subscription ID: <code className="font-mono text-foreground">{readiness?.subscriptionId || "Not mapped"}</code></span>
          <span>Consent checked: <strong className="text-foreground">{dateLabel(readiness?.consentCheckedAt ?? null)}</strong></span>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Consent diagnostics use the same inline cap as delivery (default 1,000 addresses).
          For larger populations, select a reviewed pilot in Contact evidence below. Selection checks permission only; it never enrolls or sends.
          {!!selectedContacts.length && <Button variant="link" size="sm" onClick={() => setSelectedContacts([])}>Clear selection</Button>}
        </p>
      </CardHeader>
      <CardContent className="space-y-4 pt-4">
        <div className="rounded-md border border-amber-300/70 bg-amber-50/70 px-3 py-2.5 text-xs leading-relaxed text-amber-950 dark:border-amber-900 dark:bg-amber-950/25 dark:text-amber-100">
          <strong>Not a send control.</strong> These counts and thresholds are evidence previews only. Production operations require separate authorization; a successful import or HubSpot link does not grant permission.
        </div>

        <div className="flex flex-wrap items-end gap-3 rounded-md border bg-muted/15 p-3">
          <div className="min-w-[130px]">
            <Label htmlFor="readiness-window" className="text-xs">Evidence window (days)</Label>
            <Input id="readiness-window" type="number" min={1} max={3650} value={windowDays}
              onChange={(event) => setWindowDays(Math.max(1, Number(event.target.value) || 1))}
              className="mt-1 h-8 w-32 font-mono text-sm" />
          </div>
          <div className="min-w-[130px]">
            <Label htmlFor="readiness-threshold" className="text-xs">Delivered threshold</Label>
            <Input id="readiness-threshold" type="number" min={1} value={minDelivered}
              onChange={(event) => setMinDelivered(Math.max(1, Number(event.target.value) || 1))}
              className="mt-1 h-8 w-32 font-mono text-sm" />
          </div>
          <Badge variant="outline" className="mb-1 gap-1 font-normal">
            Preview only · server policy {readiness?.policy.windowDays ?? "—"}d / {readiness?.policy.minDelivered ?? "—"} delivered · applied: no
          </Badge>
          <span className="mb-1 flex items-center gap-1 text-xs text-muted-foreground"><CircleHelp className="h-3.5 w-3.5" />Changing preview inputs never applies a send rule.</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Engaged means a recorded click or form submission in the selected window, not opens alone.
          Unengaged requires the full observation window and at least the selected number of distinct delivered emails within it.
          Other history is unknown. Generic last activity and HubSpot source history never fill these gaps.
          Permission evidence expires after 15 minutes; delivery always checks consent again.
        </p>

        {readinessQuery.isLoading ? (
          <div className="space-y-2" aria-label="Loading readiness evidence">
            {[1, 2, 3].map((index) => <div key={index} className="h-10 animate-pulse rounded bg-muted/60" />)}
          </div>
        ) : readinessQuery.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <span className="flex items-center gap-2 text-destructive"><AlertCircle className="h-4 w-4" />Could not load rollout evidence: {(readinessQuery.error as Error).message}</span>
            <Button variant="outline" size="sm" onClick={() => readinessQuery.refetch()}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Retry</Button>
          </div>
        ) : readiness ? (
          <>
            <section aria-label="Readiness counts" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {countItems.map(({ key, label, note }) => (
                <div key={key} title={note} className="rounded-md border bg-card px-3 py-2.5 transition-colors hover:bg-muted/30">
                  <div className="text-[11px] leading-tight text-muted-foreground">{label}</div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{readiness.counts[key]}</div>
                </div>
              ))}
            </section>

            <div className="grid gap-4 lg:grid-cols-2">
              <section className="rounded-md border">
                <div className="border-b px-3 py-2.5">
                  <h3 className="text-sm font-semibold">Rollout checklist</h3>
                  <p className="text-xs text-muted-foreground">Record evidence for operational readiness; these checks do not authorize sending.</p>
                </div>
                {!readiness.checklist.length ? <p className="p-3 text-xs text-muted-foreground">No checklist items returned.</p> :
                  <div className="divide-y">
                    {readiness.checklist.map((item) => (
                      <div key={item.key} className="space-y-2 p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-sm font-medium">
                              {item.verified ? <Check className="h-4 w-4 text-emerald-600" /> : <span className="h-4 w-4 rounded-full border" />}
                              {item.label}
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">Verified {dateLabel(item.verifiedAt)}</p>
                          </div>
                          {isAdmin && <div className="flex shrink-0 gap-1.5">
                            <Button variant="outline" size="sm" className="h-7"
                              disabled={checklistMutation.isPending || evidenceDrafts[item.key] === undefined}
                              onClick={() => checklistMutation.mutate({ key: item.key, verified: item.verified, evidence: evidenceDrafts[item.key] ?? item.evidence })}>
                              Save evidence
                            </Button>
                            <Button variant={item.verified ? "outline" : "secondary"} size="sm" className="h-7"
                              disabled={checklistMutation.isPending}
                              onClick={() => checklistMutation.mutate({ key: item.key, verified: !item.verified, evidence: evidenceDrafts[item.key] ?? item.evidence })}>
                              {item.verified ? "Mark unverified" : "Verify"}
                            </Button>
                          </div>}
                        </div>
                        {isAdmin ? <Textarea value={evidenceDrafts[item.key] ?? item.evidence ?? ""}
                          onChange={(event) => setEvidenceDrafts((drafts) => ({ ...drafts, [item.key]: event.target.value }))}
                          placeholder="Evidence or reference (optional)" rows={2} className="min-h-[54px] text-xs" /> :
                          <p className="rounded bg-muted/30 px-2 py-1.5 text-xs text-muted-foreground">{item.evidence || "No evidence recorded."}</p>}
                      </div>
                    ))}
                  </div>}
                {!isAdmin && <p className="border-t px-3 py-2 text-xs text-muted-foreground">Checklist evidence editing is limited to admins.</p>}
              </section>

              <section className="rounded-md border">
                <div className="border-b px-3 py-2.5">
                  <h3 className="text-sm font-semibold">Unsubscribe sync outcomes</h3>
                  <p className="text-xs text-muted-foreground">Failed work remains visible; retries are admin-only.</p>
                </div>
                {!readiness.syncJobs.length ? <p className="p-3 text-xs text-muted-foreground">No pending sync work returned.</p> :
                  <div className="max-h-[320px] divide-y overflow-auto">
                    {readiness.syncJobs.map((job) => (
                      <div key={job.id} className="flex items-start justify-between gap-3 p-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium">{job.email}</span>
                            <Badge variant={job.status.toLowerCase().includes("fail") ? "destructive" : "secondary"}>{nice(job.status)}</Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">{job.scope} · {job.category} · {job.attempts} attempt{job.attempts === 1 ? "" : "s"} · {dateLabel(job.updatedAt)}</p>
                          {job.lastError && <p className="break-words text-xs text-destructive">{job.lastError}</p>}
                        </div>
                        {isAdmin && job.status.toLowerCase().includes("fail") && <Button variant="outline" size="sm" className="h-7 shrink-0"
                          disabled={retryMutation.isPending} onClick={() => retryMutation.mutate(job.id)}>
                          <RefreshCw className="mr-1 h-3 w-3" />Retry
                        </Button>}
                      </div>
                    ))}
                  </div>}
              </section>
            </div>

            <details className="group rounded-md border">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold">
                Contact-level evidence <span className="text-xs font-normal text-muted-foreground">{readiness.contacts.length} records · expand to inspect reasons, history, and source status</span>
                <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
              </summary>
              <div className="overflow-x-auto border-t">
                {readiness.contacts.length ? <table className="w-full min-w-[900px] text-left text-xs">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr><th className="px-3 py-2 font-medium">Contact</th><th className="px-3 py-2 font-medium">Permission result</th><th className="px-3 py-2 font-medium">Engagement</th><th className="px-3 py-2 font-medium">HubSpot source status</th><th className="px-3 py-2 font-medium">Status observed</th><th className="px-3 py-2 font-medium">History evidence</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {readiness.contacts.map((contact) => <tr key={contact.id} className="align-top hover:bg-muted/20">
                      <td className="px-3 py-2">
                        <div className="font-medium">
                          {isAdmin && contact.email && <input type="checkbox" className="mr-2"
                            aria-label={`Select ${contact.email} for consent diagnostics`}
                            checked={selectedContacts.includes(contact.id)}
                            onChange={event => setSelectedContacts(current => event.target.checked
                              ? [...current,contact.id] : current.filter(id => id !== contact.id))} />}
                          {contact.email || "Email missing"}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">{contact.id}</div>
                      </td>
                      <td className="px-3 py-2"><Badge variant={contact.eligibility.toLowerCase().includes("eligible") ? "secondary" : "outline"}>{nice(contact.eligibility)}</Badge></td>
                      <td className="px-3 py-2">{nice(contact.engagement)}</td>
                      <td className="px-3 py-2">{contact.hubspotStatus ? nice(contact.hubspotStatus) : "Unknown"}</td>
                      <td className="whitespace-nowrap px-3 py-2">{dateLabel(contact.hubspotStatusObservedAt)}</td>
                      <td className="max-w-[340px] whitespace-pre-wrap px-3 py-2 text-muted-foreground">{contact.hubspotHistory || "History unknown; no evidence supplied."}</td>
                    </tr>)}
                  </tbody>
                </table> : <p className="p-3 text-xs text-muted-foreground">No contact evidence returned for this category.</p>}
              </div>
            </details>
          </>
        ) : <p className="text-sm text-muted-foreground">No rollout evidence returned.</p>}
      </CardContent>
    </Card>
  );
}
