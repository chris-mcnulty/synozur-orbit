import { Fragment, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTabMarketId, getTabTenantId, subscribeTabContext } from "@/lib/tabContext";
import { getContactManagementScope as getTabContextSnapshot } from "@/lib/contact-management-request";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import ContactRecipientPicker from "./ContactRecipientPicker";
import { AlertTriangle, ArrowRight, RefreshCw, UserRoundPlus, X, Pencil, Trash2 } from "lucide-react";
import { SegmentDialog, type Segment } from "@/pages/app/marketing/segments";
import SendsPage from "@/pages/app/marketing/sends";
import { useUser } from "@/lib/userContext";
import AudienceCleanup from "./AudienceCleanup";
import HubspotSegmentImport from "./HubspotSegmentImport";

export interface MarketingSegment extends Partial<Omit<Segment, "source">> {
  id: string;
  name: string;
  description?: string | null;
  source?: string;
  memberCount: number;
  isActive?: boolean;
  hubspotListId?: string | null;
  hubspotListName?: string | null;
  lastHubspotSyncAt?: string | null;
  ruleJson?: Segment["ruleJson"];
  lastRefreshedAt?: string | null;
}

interface Member {
  id?: string;
  contactId?: string;
  email: string;
  name?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

interface MembersPage {
  members: Member[];
  data?: Member[];
  total?: number;
  page?: number;
  limit?: number;
  pagination?: { page?: number; pageSize?: number; total?: number; hasNextPage?: boolean };
}

function assertCurrentContext(expectedContext: string) {
  if (getTabContextSnapshot() !== expectedContext) throw new Error("Workspace context changed. This action was cancelled.");
}

async function requestJson(url: string, method = "GET", body?: unknown, expectedContext = getTabContextSnapshot()) {
  assertCurrentContext(expectedContext);
  const response = await fetch(url, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  assertCurrentContext(expectedContext);
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}

/** Unified rules/static audiences and the existing delivery-list manager. */
export default function AudienceMembersPanel({ legacyGroupsManager }: { legacyGroupsManager?: ReactNode }) {
  const client = useQueryClient();
  const { user: currentUser } = useUser();
  const [context, setContext] = useState(getTabContextSnapshot());
  const [selectedId, setSelectedId] = useState<string | null>(() => new URLSearchParams(window.location.search).get("audience"));
  const [memberPage, setMemberPage] = useState(1);
  const [memberSearch, setMemberSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [removeSelectedOpen, setRemoveSelectedOpen] = useState(false);
  const [rulesDialogOpen, setRulesDialogOpen] = useState(false);
  const [editingRuleSegment, setEditingRuleSegment] = useState<Segment | undefined>();
  const [staticDialogOpen, setStaticDialogOpen] = useState(false);
  const [staticName, setStaticName] = useState("");
  const [staticDescription, setStaticDescription] = useState("");
  const [freezeConfirm, setFreezeConfirm] = useState<MarketingSegment | null>(null);
  const [segmentAction, setSegmentAction] = useState<{ kind: "rename" | "delete"; segment: MarketingSegment; context: string } | null>(null);
  const [segmentNameDraft, setSegmentNameDraft] = useState("");
  const [segmentActionError, setSegmentActionError] = useState("");
  const marketId = getTabMarketId();
  const tenantId = getTabTenantId();
  useEffect(() => subscribeTabContext(() => {
    const next = getTabContextSnapshot();
    if (next !== context) {
      setContext(next);
      setSelectedId(null);
      setMemberPage(1);
      setMemberSearch("");
      setAddOpen(false);
      setPickedIds([]);
      setSelectedMemberIds([]);
      setRemoveSelectedOpen(false);
      setRulesDialogOpen(false);
      setStaticDialogOpen(false);
      setFreezeConfirm(null);
      setSegmentAction(null);
      setSegmentNameDraft("");
      setSegmentActionError("");
    }
  }), [context]);

  const segmentsQuery = useQuery<MarketingSegment[]>({
    queryKey: ["/api/marketing-segments", tenantId, marketId],
    queryFn: () => requestJson("/api/marketing-segments", "GET", undefined, context),
  });
  const segments = segmentsQuery.data ?? [];
  const selected = segments.find(segment => segment.id === selectedId) ?? null;
  const membersQuery = useQuery<MembersPage>({
    queryKey: ["/api/marketing-segments", tenantId, marketId, selectedId, "members", memberPage, 25, memberSearch],
    queryFn: () => requestJson(`/api/marketing-segments/${selectedId}/members?page=${memberPage}&limit=25${memberSearch ? `&q=${encodeURIComponent(memberSearch)}` : ""}`, "GET", undefined, context),
    enabled: !!selectedId,
  });
  const legacyGroupsQuery = useQuery<Array<{ id: string; name: string }>>({
    queryKey: ["/api/marketing-contacts/segments", tenantId, marketId],
    queryFn: async () => {
      const response = await fetch("/api/marketing-contacts/segments", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load earlier saved contact groups.");
      return response.json();
    },
  });
  const freezeMutation = useMutation({
    mutationFn: ({ id, context }: { id: string; context: string }) => requestJson(`/api/marketing-segments/${id}/freeze`, "POST", undefined, context),
    onSuccess: (segment: MarketingSegment, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      client.setQueryData<MarketingSegment[]>(["/api/marketing-segments", tenantId, marketId], old => old?.map(item => item.id === segment.id ? segment : item));
      client.invalidateQueries({ queryKey: ["/api/marketing-segments", tenantId, marketId, segment.id, "members"] });
      setFreezeConfirm(null);
    },
  });
  const addMutation = useMutation({
    mutationFn: ({ id, contactIds, context }: { id: string; contactIds: string[]; context: string }) => requestJson(`/api/marketing-segments/${id}/members`, "POST", { contactIds }, context),
    onSuccess: (_, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      client.invalidateQueries({ queryKey: ["/api/marketing-segments", tenantId, marketId] });
      client.invalidateQueries({ queryKey: ["/api/marketing-segments", tenantId, marketId, selectedId, "members"] });
      setAddOpen(false);
      setPickedIds([]);
    },
  });
  const removeMutation = useMutation({
    mutationFn: ({ id, contactIds, context }: { id: string; contactIds: string[]; context: string }) => requestJson(`/api/marketing-segments/${id}/members`, "DELETE", { contactIds }, context),
    onSuccess: (_, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      client.invalidateQueries({ queryKey: ["/api/marketing-segments", tenantId, marketId] });
      client.invalidateQueries({ queryKey: ["/api/marketing-segments", tenantId, marketId, selectedId, "members"] });
      setSelectedMemberIds([]);
      setRemoveSelectedOpen(false);
    },
  });
  const createStaticMutation = useMutation({
    mutationFn: ({ name, description, context }: { name: string; description: string; context: string }) =>
      requestJson("/api/marketing-segments", "POST", { source: "static", name, description: description || null }, context),
    onSuccess: (segment: MarketingSegment, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      client.invalidateQueries({ queryKey: ["/api/marketing-segments", tenantId, marketId] });
      setSelectedId(segment.id);
      setStaticDialogOpen(false);
      setStaticName("");
      setStaticDescription("");
    },
  });
  const segmentActionMutation = useMutation({
    mutationFn: async ({ id, kind, name, context }: { id: string; kind: "rename" | "delete"; name?: string; context: string }) => {
      await requestJson(`/api/marketing-segments/${id}`, kind === "rename" ? "PATCH" : "DELETE", kind === "rename" ? { name } : undefined, context);
      return { id, kind, name };
    },
    onSuccess: ({ id, kind, name }, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      client.invalidateQueries({ queryKey: ["/api/marketing-segments", tenantId, marketId] });
      client.invalidateQueries({ queryKey: ["/api/marketing-segments"] });
      client.invalidateQueries({ queryKey: ["/api/email-recipient-lists"] });
      if (kind === "delete" && selectedId === id) {
        setSelectedId(null);
        setSelectedMemberIds([]);
      }
      setSegmentAction(null);
      setSegmentNameDraft("");
      setSegmentActionError("");
    },
    onError: (error, variables) => {
      if (getTabContextSnapshot() === variables.context) setSegmentActionError(error instanceof Error ? error.message : "Audience update failed.");
    },
  });
  const currentMembers = membersQuery.data?.members ?? membersQuery.data?.data ?? [];
  const total = membersQuery.data?.pagination?.total ?? membersQuery.data?.total ?? selected?.memberCount ?? 0;
  const hasNext = membersQuery.data?.pagination?.hasNextPage ?? (memberPage * (membersQuery.data?.pagination?.pageSize ?? membersQuery.data?.limit ?? 25) < total);
  const role = String(currentUser?.role ?? "").toLowerCase().replace(/[\s_-]/g, "");
  const canManageSegments = ["domainadmin", "globaladmin"].includes(role);
  const canManageSelectedSegment = canManageSegments && (selected?.source === "rules" || selected?.source === "static");

  if (segmentsQuery.isLoading) return <div className="space-y-3 p-5" aria-label="Loading audiences">{[0, 1, 2].map(i => <div key={i} className="h-16 animate-pulse rounded-lg bg-muted" />)}</div>;
  if (segmentsQuery.isError) return <Alert variant="destructive" className="m-5"><AlertDescription className="flex items-center justify-between gap-3"><span>Audiences could not be loaded.</span><Button size="sm" variant="outline" onClick={() => segmentsQuery.refetch()}>Retry</Button></AlertDescription></Alert>;

  return (
    <Fragment>
    <div className="grid min-h-[560px] md:grid-cols-[minmax(220px,300px)_1fr]">
      <aside className="border-b p-4 md:border-b-0 md:border-r">
        <div className="mb-3 flex items-center justify-between gap-2"><div><h2 className="font-semibold">Audiences</h2><p className="text-xs text-muted-foreground">Rules and saved contact groups</p></div></div>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <Button size="sm" variant="outline" onClick={() => { setEditingRuleSegment(undefined); setRulesDialogOpen(true); }}>New rules</Button>
          <Button size="sm" onClick={() => setStaticDialogOpen(true)}>New static</Button>
        </div>
        <div className="mb-4"><HubspotSegmentImport onAudienceSelected={setSelectedId} /></div>
        {segments.length === 0 ? <div className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">No audiences yet. Create a rule-based audience or choose contacts from a campaign.</div> :
          <div className="space-y-1">{segments.map(segment => <button key={segment.id} type="button" onClick={() => { setSelectedId(segment.id); setMemberPage(1); setSelectedMemberIds([]); }} className={`w-full rounded-md border px-3 py-2.5 text-left transition-colors hover:bg-muted/50 ${selectedId === segment.id ? "border-primary/40 bg-primary/5" : "border-transparent"}`}>
            <span className="flex items-center justify-between gap-2"><span className="truncate text-sm font-medium">{segment.name}</span><ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /></span>
            <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground"><span>{segment.memberCount.toLocaleString()} members</span><Badge variant="outline" className="h-5 text-[10px]">{segment.source === "hubspot_list" ? "HubSpot mirror" : segment.source === "static" ? "Static" : "Rules"}</Badge></span>
          </button>)}</div>}
        <a href="#legacy-recipient-lists" className="mt-5 block border-t pt-4 text-xs font-medium text-primary underline-offset-4 hover:underline">Recipient lists</a>
      </aside>
      <main className="min-w-0 p-4 md:p-6">
        {!selected ? <div className="flex min-h-64 items-center justify-center text-center text-sm text-muted-foreground">Select an audience to inspect its current members.</div> : (
          <div className="space-y-5">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div><div className="flex items-center gap-2"><h3 className="text-xl font-semibold">{selected.name}</h3><Badge variant="outline">{selected.source === "hubspot_list" ? "HubSpot mirror" : selected.source === "static" ? "Static snapshot" : "Rule-based"}</Badge></div>
                {selected.description && <p className="mt-1 text-sm text-muted-foreground">{selected.description}</p>}
                 <p className="mt-2 text-xs text-muted-foreground">{selected.memberCount.toLocaleString()} current members{selected.source === "static" ? " · membership changes only when edited" : selected.source === "hubspot_list" ? " · membership reflects the most recent HubSpot import" : " · membership updates from matching rules"}</p>
              </div>
                {selected.source === "hubspot_list" ? <HubspotSegmentImport segment={selected} onAudienceSelected={setSelectedId} /> : <div className="flex flex-wrap gap-2">{selected.source === "static" ? <Button onClick={() => setAddOpen(true)}><UserRoundPlus className="mr-2 h-4 w-4" />Add contacts</Button> : <><Button variant="outline" onClick={() => { setEditingRuleSegment(selected as unknown as Segment); setRulesDialogOpen(true); }}>Edit rules</Button><Button variant="outline" onClick={() => setFreezeConfirm(selected)} disabled={freezeMutation.isPending}><RefreshCw className="mr-2 h-4 w-4" />Convert to static</Button></>}{canManageSelectedSegment && <><Button variant="outline" onClick={() => { setSegmentAction({ kind: "rename", segment: selected, context: getTabContextSnapshot() }); setSegmentNameDraft(selected.name); setSegmentActionError(""); }}><Pencil className="mr-2 h-4 w-4" />Rename</Button><Button variant="destructive" onClick={() => { setSegmentAction({ kind: "delete", segment: selected, context: getTabContextSnapshot() }); setSegmentActionError(""); }}><Trash2 className="mr-2 h-4 w-4" />Delete</Button></>}</div>}
            </header>
            <AudienceCleanup kind="marketing" id={selected.id} />
            {freezeMutation.isError && <Alert variant="destructive"><AlertDescription>{freezeMutation.error instanceof Error ? freezeMutation.error.message : "Conversion failed."}</AlertDescription></Alert>}
            {addMutation.isError && <Alert variant="destructive"><AlertDescription>{addMutation.error instanceof Error ? addMutation.error.message : "Could not add contacts."}</AlertDescription></Alert>}
            {removeMutation.isError && <Alert variant="destructive"><AlertDescription>{removeMutation.error instanceof Error ? removeMutation.error.message : "Could not remove member."}</AlertDescription></Alert>}
            {createStaticMutation.isError && <Alert variant="destructive"><AlertDescription>{createStaticMutation.error instanceof Error ? createStaticMutation.error.message : "Could not create a static audience."}</AlertDescription></Alert>}
            <div className="flex flex-wrap items-center justify-between gap-2"><Input aria-label="Search audience members" className="max-w-sm" placeholder="Search members by email or name" value={memberSearch} onChange={event => { setMemberSearch(event.target.value); setMemberPage(1); setSelectedMemberIds([]); }} /><div className="flex items-center gap-3"><span className="text-xs text-muted-foreground">Page {memberPage} · {total.toLocaleString()} members</span>{selected.source === "static" && selectedMemberIds.length > 0 && <Button size="sm" variant="destructive" onClick={() => setRemoveSelectedOpen(true)}>Remove selected ({selectedMemberIds.length})</Button>}</div></div>
            {membersQuery.isLoading ? <div className="space-y-2">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded bg-muted" />)}</div> :
              membersQuery.isError ? <Alert variant="destructive"><AlertDescription className="flex items-center justify-between"><span>Members could not be loaded.</span><Button size="sm" variant="outline" onClick={() => membersQuery.refetch()}>Retry</Button></AlertDescription></Alert> :
              currentMembers.length === 0 ? <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">No members on this page.</div> :
              <div className="space-y-2">
              {selected.source === "static" && <label className="flex w-fit cursor-pointer items-center gap-2 text-xs text-muted-foreground"><Checkbox checked={currentMembers.length > 0 && currentMembers.every(member => selectedMemberIds.includes(member.contactId || member.id || ""))} onCheckedChange={checked => {
                const pageIds = currentMembers.map(member => member.contactId || member.id).filter((id): id is string => !!id);
                setSelectedMemberIds(current => checked === true ? [...new Set([...current, ...pageIds])] : current.filter(id => !pageIds.includes(id)));
              }} />Select all on this page</label>}
              <div className="divide-y rounded-md border">{currentMembers.map(member => <div key={member.contactId ?? member.id ?? member.email} className="flex items-center gap-3 px-3 py-2.5">
                {selected.source === "static" && <Checkbox checked={selectedMemberIds.includes(member.contactId || member.id || "")} disabled={!(member.contactId || member.id)} onCheckedChange={checked => {
                  const contactId = member.contactId || member.id;
                  if (!contactId) return;
                  setSelectedMemberIds(current => checked === true ? [...new Set([...current, contactId])] : current.filter(id => id !== contactId));
                }} />}
                 <span className="min-w-0 flex-1"><span className="block truncate text-sm">{member.name || [member.firstName, member.lastName].filter(Boolean).join(" ") || member.email || "Unnamed contact"}</span><span className="block truncate font-mono text-xs text-muted-foreground">{member.email || "No email address"}</span></span>
                 {selected.source === "static" && <Button size="icon" variant="ghost" aria-label={`Remove ${member.email || member.name || "contact"}`} disabled={removeMutation.isPending || !(member.contactId || member.id)} onClick={() => removeMutation.mutate({ id: selected.id, contactIds: [member.contactId || member.id || ""], context: getTabContextSnapshot() })}><X className="h-4 w-4" /></Button>}
              </div>)}</div></div>}
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={memberPage <= 1 || membersQuery.isFetching} onClick={() => setMemberPage(value => value - 1)}>Previous</Button><Button variant="outline" disabled={!hasNext || membersQuery.isFetching} onClick={() => setMemberPage(value => value + 1)}>Next</Button></div>
          </div>
        )}
      </main>
      <Dialog open={!!freezeConfirm} onOpenChange={open => { if (!open && !freezeMutation.isPending) setFreezeConfirm(null); }}>
        <DialogContent><DialogHeader><DialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-amber-600" />Convert audience to static?</DialogTitle><DialogDescription>This freezes the current saved membership of “{freezeConfirm?.name}”. Rules stop updating membership; future changes require manual add or remove. If this audience syncs to an outbound HubSpot list, that sync will be detached, but the provider list itself will not be changed. This cannot be undone.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setFreezeConfirm(null)}>Keep rules</Button><Button onClick={() => freezeConfirm && freezeMutation.mutate({ id: freezeConfirm.id, context: getTabContextSnapshot() })} disabled={freezeMutation.isPending}>{freezeMutation.isPending ? "Freezing…" : "Freeze current members"}</Button></DialogFooter></DialogContent>
      </Dialog>
      <Dialog open={addOpen} onOpenChange={open => { setAddOpen(open); if (!open) setPickedIds([]); }}>
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Add contacts to {selected?.name}</DialogTitle><DialogDescription>Only existing contacts in this tenant can be added. Static audiences do not refresh automatically.</DialogDescription></DialogHeader><ContactRecipientPicker mode="campaign" selectedIds={pickedIds} onSelectedIdsChange={setPickedIds} /><DialogFooter><Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button><Button disabled={!selected || !pickedIds.length || pickedIds.length > 500 || addMutation.isPending} onClick={() => selected && addMutation.mutate({ id: selected.id, contactIds: pickedIds, context: getTabContextSnapshot() })}>{addMutation.isPending ? "Adding…" : `Add ${pickedIds.length} contacts`}</Button></DialogFooter></DialogContent>
      </Dialog>
      <Dialog open={removeSelectedOpen} onOpenChange={open => setRemoveSelectedOpen(open)}>
        <DialogContent><DialogHeader><DialogTitle>Remove selected members?</DialogTitle><DialogDescription>This permanently removes {selectedMemberIds.length} contacts from this static audience only. Their contact records and other audiences are unchanged.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setRemoveSelectedOpen(false)}>Cancel</Button><Button variant="destructive" disabled={!selected || removeMutation.isPending} onClick={() => selected && removeMutation.mutate({ id: selected.id, contactIds: selectedMemberIds, context: getTabContextSnapshot() })}>{removeMutation.isPending ? "Removing…" : "Remove members"}</Button></DialogFooter></DialogContent>
      </Dialog>
      <Dialog open={staticDialogOpen} onOpenChange={open => { setStaticDialogOpen(open); if (!open) { setStaticName(""); setStaticDescription(""); } }}>
        <DialogContent><DialogHeader><DialogTitle>New static audience</DialogTitle><DialogDescription>Static audiences keep exactly the contacts you add. They never refresh from rules.</DialogDescription></DialogHeader><div className="space-y-3"><div className="space-y-1.5"><Label htmlFor="static-audience-name">Name</Label><Input id="static-audience-name" value={staticName} maxLength={120} onChange={event => setStaticName(event.target.value)} placeholder="Spring product launch" /></div><div className="space-y-1.5"><Label htmlFor="static-audience-description">Description</Label><Textarea id="static-audience-description" value={staticDescription} onChange={event => setStaticDescription(event.target.value)} rows={3} /></div></div><DialogFooter><Button variant="outline" onClick={() => setStaticDialogOpen(false)}>Cancel</Button><Button disabled={!staticName.trim() || createStaticMutation.isPending} onClick={() => createStaticMutation.mutate({ name: staticName.trim(), description: staticDescription.trim(), context: getTabContextSnapshot() })}>{createStaticMutation.isPending ? "Creating…" : "Create audience"}</Button></DialogFooter></DialogContent>
      </Dialog>
      <SegmentDialog key={editingRuleSegment?.id ?? "new-rule-segment"} open={rulesDialogOpen} onClose={() => { setRulesDialogOpen(false); setEditingRuleSegment(undefined); }} segment={editingRuleSegment} />
      <Dialog open={!!segmentAction} onOpenChange={open => { if (!open && !segmentActionMutation.isPending) { setSegmentAction(null); setSegmentNameDraft(""); setSegmentActionError(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{segmentAction?.kind === "rename" ? "Rename audience" : `Delete “${segmentAction?.segment.name}”?`}</DialogTitle>
            <DialogDescription>{segmentAction?.kind === "rename"
              ? "Choose a name for this audience. Renaming does not change its members or send anything."
              : "Deleting this group removes its membership, not Marketing Contacts, subscriptions, opt-outs, or past delivery records. This cannot be undone. Cancel or finish any upcoming or active email deliveries using this audience first."}</DialogDescription>
          </DialogHeader>
          {segmentAction?.kind === "rename" && <div className="space-y-1.5"><Label htmlFor="rename-audience-name">Name</Label><Input id="rename-audience-name" value={segmentNameDraft} maxLength={200} onChange={event => setSegmentNameDraft(event.target.value)} autoFocus /></div>}
          {segmentActionError && <Alert variant="destructive"><AlertDescription>{segmentActionError}</AlertDescription></Alert>}
          <DialogFooter>
            <Button variant="outline" disabled={segmentActionMutation.isPending} onClick={() => { setSegmentAction(null); setSegmentNameDraft(""); setSegmentActionError(""); }}>Cancel</Button>
            <Button variant={segmentAction?.kind === "delete" ? "destructive" : "default"} disabled={!segmentAction || segmentActionMutation.isPending || (segmentAction.kind === "rename" && !segmentNameDraft.trim())}
              onClick={() => segmentAction && segmentActionMutation.mutate({ id: segmentAction.segment.id, kind: segmentAction.kind, name: segmentNameDraft.trim(), context: segmentAction.context })}>
              {segmentActionMutation.isPending ? "Saving…" : segmentAction?.kind === "rename" ? "Save name" : "Delete audience"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    <section id="legacy-recipient-lists" className="mt-6 rounded-lg border bg-background"><SendsPage embeddedTab="lists" /></section>
    {legacyGroupsQuery.data && legacyGroupsQuery.data.length > 0 && <details open={new URLSearchParams(window.location.search).has("legacyAudience") || undefined} className="mt-4 rounded-lg border bg-background p-4">
      <summary className="cursor-pointer select-none text-sm font-medium">Earlier saved contact groups <span className="ml-1 text-xs font-normal text-muted-foreground">({legacyGroupsQuery.data.length})</span></summary>
      <div className="mt-4">{legacyGroupsManager}</div>
    </details>}
    </Fragment>
  );
}
