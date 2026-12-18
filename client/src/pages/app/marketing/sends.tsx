import { useState, Fragment, useEffect } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getTabMarketId, getTabTenantId, subscribeTabContext } from "@/lib/tabContext";
import { getContactManagementScope as getTabContextSnapshot } from "@/lib/contact-management-request";
import { Lock, Send, ListPlus, Users, Ban, Trash2, Plus, AlertTriangle, ChevronDown, ChevronRight, Download, Pencil, Check, X, Upload, SlidersHorizontal } from "lucide-react";
import { Link } from "wouter";
import { audiencesHref } from "@/lib/audiences";
import { useToast } from "@/hooks/use-toast";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { useOptionalUser } from "@/lib/userContext";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { format } from "date-fns";
import AudienceCleanup from "@/components/marketing/AudienceCleanup";
import { uniqueRecipientEmails } from "@/lib/email-recipients";
import { parseBounceCsv, type ParsedBounceCsv } from "@/lib/reconcile-bounce-csv";

interface RecipientList {
  id: string;
  name: string;
  description: string | null;
  recipientCount: number;
  createdAt: string;
}

interface Recipient {
  id: string;
  email: string;
  name: string | null;
  status: string;
  createdAt: string;
}

interface Suppression {
  id: string;
  email: string;
  reason: string;
  source: string | null;
  notes: string | null;
  createdAt: string;
}

interface EmailSend {
  id: string;
  emailId: string | null;
  subject: string;
  totalRecipients: number;
  selectedRecipientCount?: number;
  skippedCount?: number;
  sentCount: number;
  failedCount: number;
  bounceCount: number;
  unsubscribeCount: number;
  spamCount: number;
  openCount: number;
  clickCount: number;
  deliveredCount: number;
  status: string;
  scheduledAt: string | null;
  createdAt: string;
  completedAt: string | null;
  errorMessage: string | null;
  isExternal?: boolean;
  hubspotEmailId?: string | null;
  hubspotEmailUrl?: string | null;
}

interface EmailSendRecipient {
  id: string;
  email: string | null;
  name: string | null;
  status: string;
  suppressionReason: string | null;
  errorMessage: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  bouncedAt: string | null;
  unsubscribedAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  openCount: number;
  clickCount: number;
  hubspotContactId: string | null;
  hsSyncStatus: string | null;
  isActiveProspect?: boolean;
}

interface HubspotSyncSummary {
  resolved: number;
  skipped: number;
  pending: number;
  error: number;
}

interface EmailSendDetail extends EmailSend {
  recipients: EmailSendRecipient[];
  hubspotSync?: HubspotSyncSummary;
  suppressedProspectCount?: number;
  selectedRecipientCount?: number;
  skippedCount?: number;
}

type SendsTab = "sends" | "lists" | "suppressions" | "senders";

interface SenderIdentity {
  id: string;
  name: string;
  email: string;
  replyToEmail: string | null;
  isDefault: boolean;
  createdAt: string;
}

function assertSendListContext(expected: string) {
  if (getTabContextSnapshot() !== expected) throw new Error("Workspace context changed. This action was cancelled.");
}

async function fetchForSendListContext(url: string, init: RequestInit, expected: string) {
  assertSendListContext(expected);
  const response = await fetch(url, init);
  assertSendListContext(expected);
  return response;
}

async function readSendListJson<T>(response: Response, expected: string): Promise<T> {
  const value = await response.json();
  assertSendListContext(expected);
  return value as T;
}

/**
 * Email Sends: delivery history and sender identities. Recipient lists and
 * suppressions belong to Audiences & Consent, which embeds this page with
 * `embeddedTab` to show just one of them.
 */
export default function SendsPage({ embeddedTab }: { embeddedTab?: "lists" | "suppressions" }) {
  const embeddedListManager = !!embeddedTab;
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const isAllowed = useFeatureFlag("directEmailDelivery");
  const PageShell = embeddedListManager ? Fragment : AppLayout;

  const [tab, setTab] = useState<SendsTab>(() => {
    if (embeddedTab) return embeddedTab;
    const requested = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("tab") : null;
    if (requested === "senders") return requested;
    return "sends";
  });
  const [drilldownSendId, setDrilldownSendId] = useState<string | null>(null);
  const [createListOpen, setCreateListOpen] = useState(false);
  const [listForm, setListForm] = useState({ name: "", description: "" });
  const [recipientsForList, setRecipientsForList] = useState<RecipientList | null>(null);
  const [listAction, setListAction] = useState<{ kind: "rename" | "delete"; list: RecipientList; context: string } | null>(null);
  const [listNameDraft, setListNameDraft] = useState("");
  const [listActionError, setListActionError] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [singleEmail, setSingleEmail] = useState("");
  const [singleName, setSingleName] = useState("");
  const [suppressEmail, setSuppressEmail] = useState("");
  const [activeContext, setActiveContext] = useState(getTabContextSnapshot());

  useEffect(() => subscribeTabContext(() => {
    const next = getTabContextSnapshot();
    if (next === activeContext) return;
    setActiveContext(next);
    setCreateListOpen(false);
    setListForm({ name: "", description: "" });
    setRecipientsForList(null);
    setListAction(null);
    setListNameDraft("");
    setListActionError("");
    setBulkText("");
    setSingleEmail("");
    setSingleName("");
    setEditingRecipientId(null);
  }), [activeContext]);

  const { data: sends = [] } = useQuery<EmailSend[]>({
    queryKey: ["/api/email-sends", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/email-sends", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
    refetchInterval: 15000,
  });

  const { data: lists = [] } = useQuery<RecipientList[]>({
    queryKey: ["/api/email-recipient-lists", getTabTenantId(), getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/email-recipient-lists", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  const { data: suppressions = [] } = useQuery<Suppression[]>({
    queryKey: ["/api/email-suppressions"],
    queryFn: async () => {
      const r = await fetch("/api/email-suppressions", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  const { data: senderIdentities = [] } = useQuery<SenderIdentity[]>({
    queryKey: ["/api/email-sender-identities"],
    queryFn: async () => {
      const r = await fetch("/api/email-sender-identities", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  const [senderForm, setSenderForm] = useState({ name: "", email: "", replyToEmail: "", isDefault: false });
  const [editingSender, setEditingSender] = useState<SenderIdentity | null>(null);
  const [editSenderDraft, setEditSenderDraft] = useState({ name: "", email: "", replyToEmail: "", isDefault: false });

  const createSenderMutation = useMutation({
    mutationFn: async (payload: typeof senderForm) => {
      const r = await fetch("/api/email-sender-identities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ...payload, replyToEmail: payload.replyToEmail || null }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Create failed");
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/email-sender-identities"] });
      setSenderForm({ name: "", email: "", replyToEmail: "", isDefault: false });
      toast({ title: "Sender identity created" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const updateSenderMutation = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<typeof editSenderDraft> }) => {
      const r = await fetch(`/api/email-sender-identities/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ...patch, replyToEmail: patch.replyToEmail || null }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Update failed");
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/email-sender-identities"] });
      setEditingSender(null);
      toast({ title: "Sender identity updated" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteSenderMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/email-sender-identities/${id}`, { method: "DELETE", credentials: "include" });
      if (!r.ok) throw new Error("Delete failed");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/email-sender-identities"] });
      toast({ title: "Sender identity deleted" });
    },
  });

  const { data: recipients = [] } = useQuery<Recipient[]>({
    queryKey: ["/api/email-recipient-lists", getTabTenantId(), getTabMarketId(), recipientsForList?.id, "recipients"],
    queryFn: async () => {
      if (!recipientsForList) return [];
      const context = getTabContextSnapshot();
      const r = await fetch(`/api/email-recipient-lists/${recipientsForList.id}/recipients`, { credentials: "include" });
      if (context !== getTabContextSnapshot()) throw new Error("Workspace context changed.");
      if (!r.ok) throw new Error("Failed to load recipients.");
      return r.json();
    },
    enabled: !!recipientsForList,
  });

  const createListMutation = useMutation({
    mutationFn: async ({ form, context }: { form: typeof listForm; context: string }) => {
      const r = await fetchForSendListContext("/api/email-recipient-lists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(form),
      }, context);
      if (!r.ok) {
        const errorBody = await readSendListJson<{ error?: string }>(r, context).catch((): { error?: string } => ({}));
        throw new Error(errorBody.error || "Create failed");
      }
      return readSendListJson(r, context);
    },
    onSuccess: (_, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      queryClient.invalidateQueries({ queryKey: ["/api/email-recipient-lists"] });
      setCreateListOpen(false);
      setListForm({ name: "", description: "" });
      toast({ title: "Recipient list created" });
    },
    onError: (err: Error, variables) => { if (getTabContextSnapshot() === variables?.context) toast({ title: "Error", description: err.message, variant: "destructive" }); },
  });

  const deleteListMutation = useMutation({
    mutationFn: async ({ id, context }: { id: string; context: string }) => {
      const r = await fetchForSendListContext(`/api/email-recipient-lists/${id}`, { method: "DELETE", credentials: "include" }, context);
      if (!r.ok) {
        const error = await r.json().catch(() => ({}));
        throw new Error(error.error || "Could not delete recipient list.");
      }
      return id;
    },
    onSuccess: (id, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      queryClient.invalidateQueries({ queryKey: ["/api/email-recipient-lists"] });
      if (recipientsForList?.id === id) setRecipientsForList(null);
      setListAction(null);
      setListActionError("");
      toast({ title: "List deleted" });
    },
    onError: (error: Error, variables) => { if (getTabContextSnapshot() === variables.context) setListActionError(error.message); },
  });

  const renameListMutation = useMutation({
    mutationFn: async ({ id, name, context }: { id: string; name: string; context: string }) => {
      const r = await fetchForSendListContext(`/api/email-recipient-lists/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name }),
      }, context);
      if (!r.ok) {
        const error = await readSendListJson<{ error?: string }>(r, context).catch((): { error?: string } => ({}));
        throw new Error(error.error || "Could not rename recipient list.");
      }
      return { id, name };
    },
    onSuccess: (result, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      queryClient.invalidateQueries({ queryKey: ["/api/email-recipient-lists"] });
      if (recipientsForList?.id === result.id) setRecipientsForList(current => current ? { ...current, name: result.name } : current);
      setListAction(null);
      setListNameDraft("");
      setListActionError("");
      toast({ title: "Recipient list renamed" });
    },
    onError: (error: Error, variables) => { if (getTabContextSnapshot() === variables.context) setListActionError(error.message); },
  });

  const addRecipientsMutation = useMutation({
    mutationFn: async ({ listId, payload, context }: { listId: string; payload: any; context: string }) => {
      const r = await fetchForSendListContext(`/api/email-recipient-lists/${listId}/recipients`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      }, context);
      if (!r.ok) {
        const errorBody = await readSendListJson<{ error?: string }>(r, context).catch((): { error?: string } => ({}));
        throw new Error(errorBody.error || "Add failed");
      }
      return readSendListJson<{ inserted: number; total: number }>(r, context);
    },
    onSuccess: (data, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      queryClient.invalidateQueries({ queryKey: ["/api/email-recipient-lists"] });
      if (recipientsForList) {
        queryClient.invalidateQueries({ queryKey: ["/api/email-recipient-lists", getTabTenantId(), getTabMarketId(), recipientsForList.id, "recipients"] });
      }
      setBulkText(""); setSingleEmail(""); setSingleName("");
      toast({ title: `Added ${data.inserted}`, description: `${data.total} total recipients in list` });
    },
    onError: (err: Error, variables) => { if (getTabContextSnapshot() === variables?.context) toast({ title: "Error", description: err.message, variant: "destructive" }); },
  });

  const removeRecipientMutation = useMutation({
    mutationFn: async ({ listId, rid, context }: { listId: string; rid: string; context: string }) => {
      const r = await fetchForSendListContext(`/api/email-recipient-lists/${listId}/recipients/${rid}`, {
        method: "DELETE",
        credentials: "include",
      }, context);
      if (!r.ok) throw new Error("Remove failed");
    },
    onSuccess: (_, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      queryClient.invalidateQueries({ queryKey: ["/api/email-recipient-lists"] });
      if (recipientsForList) {
        queryClient.invalidateQueries({ queryKey: ["/api/email-recipient-lists", getTabTenantId(), getTabMarketId(), recipientsForList.id, "recipients"] });
      }
    },
  });

  const updateRecipientMutation = useMutation({
    mutationFn: async ({ listId, rid, patch, context }: { listId: string; rid: string; patch: { name?: string | null; email?: string; status?: string }; context: string }) => {
      const r = await fetchForSendListContext(`/api/email-recipient-lists/${listId}/recipients/${rid}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(patch),
      }, context);
      if (!r.ok) {
        const errorBody = await readSendListJson<{ error?: string }>(r, context).catch((): { error?: string } => ({}));
        throw new Error(errorBody.error || "Update failed");
      }
      return readSendListJson<Recipient>(r, context);
    },
    onSuccess: (_, variables) => {
      if (getTabContextSnapshot() !== variables.context) return;
      if (recipientsForList) {
        queryClient.invalidateQueries({ queryKey: ["/api/email-recipient-lists", getTabTenantId(), getTabMarketId(), recipientsForList.id, "recipients"] });
      }
      setEditingRecipientId(null);
    },
    onError: (err: Error, variables) => { if (getTabContextSnapshot() === variables?.context) toast({ title: "Error", description: err.message, variant: "destructive" }); },
  });

  const [editingRecipientId, setEditingRecipientId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{ name: string; email: string; status: string }>({ name: "", email: "", status: "active" });

  function startEditRecipient(r: Recipient) {
    setEditingRecipientId(r.id);
    setEditDraft({ name: r.name ?? "", email: r.email, status: r.status });
  }

  function cancelEditRecipient() {
    setEditingRecipientId(null);
  }

  const addSuppressionMutation = useMutation({
    mutationFn: async (email: string) => {
      const r = await fetch("/api/email-suppressions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, reason: "manual" }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Add failed");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/email-suppressions"] });
      setSuppressEmail("");
      toast({ title: "Suppression added" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const removeSuppressionMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/email-suppressions/${id}`, { method: "DELETE", credentials: "include" });
      if (!r.ok) throw new Error("Remove failed");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/email-suppressions"] }),
  });

  if (!isAllowed) {
    return (
      <PageShell>
        <div className="p-6 max-w-7xl mx-auto flex items-center justify-center min-h-[60vh]">
          <Card className="max-w-md text-center">
            <CardHeader>
              <div className="mx-auto mb-4 p-4 bg-primary/10 rounded-full w-fit">
                <Lock className="w-10 h-10 text-primary" />
              </div>
              <CardTitle>Email Sends</CardTitle>
              <CardDescription>Direct email delivery is available on the Enterprise plan. Send campaigns directly via SendGrid with automatic suppressions, bounce handling, and unsubscribe links.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild className="w-full">
                <a href="mailto:contactus@synozur.com?subject=Enterprise Plan Inquiry - Email Delivery">Contact Sales</a>
              </Button>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className={embeddedTab === "lists" ? "p-4 space-y-4" : embeddedTab ? "space-y-4" : "p-6 max-w-7xl mx-auto space-y-6"}>
        {!embeddedListManager && <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Send className="w-6 h-6" /> Email Sends
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Track campaign deliveries and manage sender addresses. Recipient lists and suppressions are in{" "}
            <Link href={audiencesHref()} className="text-primary hover:underline" data-testid="link-audiences-consent">Audiences &amp; Consent</Link>.
          </p>
        </div>}

        <Tabs value={tab} onValueChange={(v) => setTab(v as SendsTab)}>
          <TabsList>
            {!embeddedListManager && <TabsTrigger value="sends" data-testid="tab-sends"><Send className="w-3.5 h-3.5 mr-1.5" />Sends ({sends.length})</TabsTrigger>}
            {embeddedTab === "lists" && <TabsTrigger value="lists" data-testid="tab-lists"><Users className="w-3.5 h-3.5 mr-1.5" />Recipient Lists ({lists.length})</TabsTrigger>}
            {embeddedTab === "suppressions" && <TabsTrigger value="suppressions" data-testid="tab-suppressions"><Ban className="w-3.5 h-3.5 mr-1.5" />Suppressions ({suppressions.length})</TabsTrigger>}
            {!embeddedListManager && <TabsTrigger value="senders" data-testid="tab-senders"><Send className="w-3.5 h-3.5 mr-1.5" />Senders ({senderIdentities.length})</TabsTrigger>}
          </TabsList>

          <TabsContent value="sends" className="space-y-3 mt-4">
            {sends.length === 0 ? (
              <Card><CardContent className="py-12 text-center text-muted-foreground" data-testid="text-no-sends">No email sends yet. Send a generated email from the Email Newsletters page.</CardContent></Card>
            ) : sends.map(s => (
              <Card
                key={s.id}
                data-testid={`card-send-${s.id}`}
                className={s.isExternal ? undefined : "cursor-pointer hover:bg-accent/40 transition-colors"}
                onClick={() => { if (!s.isExternal) setDrilldownSendId(s.id); }}
              >
                <CardContent className="py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium truncate" data-testid={`text-send-subject-${s.id}`}>{s.subject}</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {format(new Date(s.createdAt), "MMM d, yyyy 'at' h:mm a")}
                        {s.status === "queued" && s.scheduledAt && (
                          <> · scheduled {format(new Date(s.scheduledAt), "MMM d, h:mm a")}</>
                        )}
                      </p>
                      {s.errorMessage && (
                        <p className="text-xs text-amber-600 mt-1 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />{s.errorMessage}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                      {s.isExternal ? (
                        <>
                          <Badge variant="secondary" className="text-[10px]" data-testid={`badge-external-${s.id}`}>External / HubSpot</Badge>
                          {s.hubspotEmailUrl && (
                            <a
                              href={s.hubspotEmailUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-primary underline underline-offset-2"
                              onClick={e => e.stopPropagation()}
                              data-testid={`link-hubspot-${s.id}`}
                            >
                              View in HubSpot
                            </a>
                          )}
                        </>
                      ) : (<>
                      <Badge variant={s.status === "completed" ? "default" : s.status === "failed" ? "destructive" : "secondary"} className="capitalize">{s.status.replace(/_/g, " ")}</Badge>
                      <Badge variant="outline" className="text-[10px]" data-testid={`badge-selected-${s.id}`}>{s.selectedRecipientCount ?? s.totalRecipients + (s.skippedCount ?? 0)} selected</Badge>
                      <Badge variant="outline" className="text-[10px]" data-testid={`badge-sent-${s.id}`}>{s.sentCount} sent</Badge>
                      {(s.skippedCount ?? 0) > 0 && <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300" data-testid={`badge-skipped-${s.id}`}>{s.skippedCount} skipped</Badge>}
                      {s.deliveredCount > 0 && <Badge variant="outline" className="text-[10px] text-emerald-600 border-emerald-300" data-testid={`badge-delivered-${s.id}`}>{s.deliveredCount} delivered</Badge>}
                      {s.openCount > 0 && <Badge variant="outline" className="text-[10px] text-blue-600 border-blue-300" data-testid={`badge-opens-${s.id}`}>{s.openCount} opens</Badge>}
                      {s.clickCount > 0 && <Badge variant="outline" className="text-[10px] text-indigo-600 border-indigo-300" data-testid={`badge-clicks-${s.id}`}>{s.clickCount} clicks</Badge>}
                      {s.bounceCount > 0 && <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300">{s.bounceCount} bounced</Badge>}
                      {s.unsubscribeCount > 0 && <Badge variant="outline" className="text-[10px]">{s.unsubscribeCount} unsub</Badge>}
                      {s.spamCount > 0 && <Badge variant="outline" className="text-[10px] text-red-600 border-red-300">{s.spamCount} spam</Badge>}
                      {s.failedCount > 0 && <Badge variant="outline" className="text-[10px] text-red-600 border-red-300">{s.failedCount} failed</Badge>}
                      </>)}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </TabsContent>

          <TabsContent value="lists" className="space-y-3 mt-4">
            <div className="flex justify-end">
              <Button onClick={() => setCreateListOpen(true)} data-testid="button-new-list"><Plus className="w-4 h-4 mr-1" />New list</Button>
            </div>
            {lists.length === 0 ? (
              <Card><CardContent className="py-12 text-center text-muted-foreground" data-testid="text-no-lists">No recipient lists yet.</CardContent></Card>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {lists.map(l => (
                  <Card key={l.id} data-testid={`card-list-${l.id}`}>
                    <CardHeader className="pb-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                         <CardTitle className="min-w-0 break-words text-base">{l.name}</CardTitle>
                         <div className="flex shrink-0 items-center gap-1">
                           <Button variant="outline" size="sm" onClick={() => { setListAction({ kind: "rename", list: l, context: getTabContextSnapshot() }); setListNameDraft(l.name); setListActionError(""); }} data-testid={`button-rename-list-${l.id}`}><Pencil className="mr-1 h-3.5 w-3.5" />Rename</Button>
                           <Button variant="ghost" size="sm" className="text-destructive" onClick={() => { setListAction({ kind: "delete", list: l, context: getTabContextSnapshot() }); setListActionError(""); }} data-testid={`button-delete-list-${l.id}`}><Trash2 className="mr-1 h-3.5 w-3.5" />Delete</Button>
                         </div>
                      </div>
                      {l.description && <CardDescription>{l.description}</CardDescription>}
                    </CardHeader>
                    <CardContent className="pt-0 flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">{l.recipientCount} recipient{l.recipientCount !== 1 ? "s" : ""}</span>
                      <Button variant="outline" size="sm" onClick={() => setRecipientsForList(l)} data-testid={`button-manage-list-${l.id}`}>
                        <ListPlus className="w-3.5 h-3.5 mr-1" />Manage
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          <Dialog open={!!listAction} onOpenChange={open => { if (!open && !deleteListMutation.isPending && !renameListMutation.isPending) { setListAction(null); setListNameDraft(""); setListActionError(""); } }}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{listAction?.kind === "rename" ? "Rename recipient list" : `Delete “${listAction?.list.name}”?`}</DialogTitle>
                <DialogDescription>{listAction?.kind === "rename"
                  ? "Renaming changes only the list name. Its recipients are unchanged and no campaign will be sent."
                  : "Deleting this group removes its list entries, not Marketing Contacts, subscriptions, opt-outs, or past delivery records. This cannot be undone. Cancel or finish any upcoming or active email deliveries using this list first."}</DialogDescription>
              </DialogHeader>
              {listAction?.kind === "rename" && <div className="space-y-1.5"><Label htmlFor="rename-recipient-list-name">Name</Label><Input id="rename-recipient-list-name" value={listNameDraft} maxLength={200} onChange={event => setListNameDraft(event.target.value)} autoFocus /></div>}
              {listActionError && <p role="alert" className="text-sm text-destructive">{listActionError}</p>}
              <DialogFooter><Button variant="outline" disabled={deleteListMutation.isPending || renameListMutation.isPending} onClick={() => { setListAction(null); setListNameDraft(""); setListActionError(""); }}>Cancel</Button><Button variant={listAction?.kind === "delete" ? "destructive" : "default"} disabled={!listAction || deleteListMutation.isPending || renameListMutation.isPending || (listAction.kind === "rename" && !listNameDraft.trim())} onClick={() => {
                if (!listAction) return;
                const context = listAction.context;
                if (listAction.kind === "rename") renameListMutation.mutate({ id: listAction.list.id, name: listNameDraft.trim(), context });
                else deleteListMutation.mutate({ id: listAction.list.id, context });
              }}>{deleteListMutation.isPending || renameListMutation.isPending ? "Saving…" : listAction?.kind === "rename" ? "Save name" : "Delete list"}</Button></DialogFooter>
            </DialogContent>
          </Dialog>

          <TabsContent value="suppressions" className="space-y-3 mt-4">
            <Card>
              <CardContent className="py-4 flex gap-2">
                <Input
                  placeholder="email@example.com"
                  value={suppressEmail}
                  onChange={e => setSuppressEmail(e.target.value)}
                  data-testid="input-suppress-email"
                />
                <Button
                  onClick={() => addSuppressionMutation.mutate(suppressEmail)}
                  disabled={!suppressEmail.includes("@") || addSuppressionMutation.isPending}
                  data-testid="button-add-suppression"
                >
                  Suppress
                </Button>
              </CardContent>
            </Card>
            {suppressions.length === 0 ? (
              <Card><CardContent className="py-12 text-center text-muted-foreground" data-testid="text-no-suppressions">No suppressions. Bounces and unsubscribes will be added here automatically.</CardContent></Card>
            ) : (
              <div className="grid gap-2">
                {suppressions.map(s => (
                  <Card key={s.id} data-testid={`card-suppression-${s.id}`}>
                    <CardContent className="py-3 flex items-center gap-3">
                      <Ban className="w-4 h-4 text-muted-foreground shrink-0" />
                      <span className="font-mono text-sm flex-1 truncate">{s.email}</span>
                      <Badge variant="outline" className="capitalize text-[10px]">{s.reason}</Badge>
                      {s.source && <span className="text-[10px] text-muted-foreground">{s.source}</span>}
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => removeSuppressionMutation.mutate(s.id)} data-testid={`button-remove-suppression-${s.id}`}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="senders" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Add sender identity</CardTitle>
                <CardDescription className="text-xs">Each address must be verified as a sender in your SendGrid account before use.</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Input placeholder="Display name — e.g. Synozur Marketing" value={senderForm.name} onChange={e => setSenderForm(f => ({ ...f, name: e.target.value }))} data-testid="input-sender-name" />
                <Input placeholder="From email — e.g. hello@synozur.com" value={senderForm.email} onChange={e => setSenderForm(f => ({ ...f, email: e.target.value }))} data-testid="input-sender-email" />
                <Input placeholder="Reply-to email (optional)" value={senderForm.replyToEmail} onChange={e => setSenderForm(f => ({ ...f, replyToEmail: e.target.value }))} data-testid="input-sender-reply-to" />
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={senderForm.isDefault} onChange={e => setSenderForm(f => ({ ...f, isDefault: e.target.checked }))} data-testid="checkbox-sender-default" />
                    Set as default
                  </label>
                  <Button
                    className="ml-auto"
                    disabled={!senderForm.name.trim() || !senderForm.email.includes("@") || createSenderMutation.isPending}
                    onClick={() => createSenderMutation.mutate(senderForm)}
                    data-testid="button-add-sender"
                  ><Plus className="w-3.5 h-3.5 mr-1" />Add sender</Button>
                </div>
              </CardContent>
            </Card>
            {senderIdentities.length === 0 ? (
              <Card><CardContent className="py-12 text-center text-muted-foreground" data-testid="text-no-senders">No sender identities yet. Add one above — remember to verify the address in SendGrid first.</CardContent></Card>
            ) : (
              <div className="grid gap-2">
                {senderIdentities.map(s => (
                  <Card key={s.id} data-testid={`card-sender-${s.id}`}>
                    <CardContent className="py-3">
                      {editingSender?.id === s.id ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <Input value={editSenderDraft.name} onChange={e => setEditSenderDraft(d => ({ ...d, name: e.target.value }))} placeholder="Display name" className="h-7 text-xs" data-testid={`input-edit-sender-name-${s.id}`} />
                          <Input value={editSenderDraft.email} onChange={e => setEditSenderDraft(d => ({ ...d, email: e.target.value }))} placeholder="From email" className="h-7 text-xs font-mono" data-testid={`input-edit-sender-email-${s.id}`} />
                          <Input value={editSenderDraft.replyToEmail} onChange={e => setEditSenderDraft(d => ({ ...d, replyToEmail: e.target.value }))} placeholder="Reply-to (optional)" className="h-7 text-xs font-mono" data-testid={`input-edit-sender-reply-to-${s.id}`} />
                          <div className="flex items-center gap-2">
                            <label className="flex items-center gap-2 text-xs cursor-pointer">
                              <input type="checkbox" checked={editSenderDraft.isDefault} onChange={e => setEditSenderDraft(d => ({ ...d, isDefault: e.target.checked }))} />
                              Default
                            </label>
                            <div className="ml-auto flex gap-1">
                              <Button size="sm" className="h-7 px-2 text-xs gap-1" disabled={updateSenderMutation.isPending} onClick={() => updateSenderMutation.mutate({ id: s.id, patch: editSenderDraft })} data-testid={`button-save-sender-${s.id}`}><Check className="w-3 h-3" />Save</Button>
                              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditingSender(null)} data-testid={`button-cancel-edit-sender-${s.id}`}><X className="w-3 h-3" /></Button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-sm">{s.name}</span>
                              {s.isDefault && <Badge variant="default" className="text-[10px]">Default</Badge>}
                            </div>
                            <div className="font-mono text-xs text-muted-foreground truncate">{s.email}</div>
                            {s.replyToEmail && <div className="text-[11px] text-muted-foreground">Reply-to: {s.replyToEmail}</div>}
                          </div>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { setEditingSender(s); setEditSenderDraft({ name: s.name, email: s.email, replyToEmail: s.replyToEmail ?? "", isDefault: s.isDefault }); }} data-testid={`button-edit-sender-${s.id}`}><Pencil className="w-3.5 h-3.5" /></Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-destructive" onClick={() => deleteSenderMutation.mutate(s.id)} data-testid={`button-delete-sender-${s.id}`}><Trash2 className="w-3.5 h-3.5" /></Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>

        <Dialog open={createListOpen} onOpenChange={setCreateListOpen}>
          <DialogContent className="sm:max-w-[420px]">
            <DialogHeader>
              <DialogTitle>New recipient list</DialogTitle>
              <DialogDescription>Create a list to send emails to. You can add recipients in bulk afterwards.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label>Name</Label>
                <Input value={listForm.name} onChange={e => setListForm(f => ({ ...f, name: e.target.value }))} data-testid="input-list-name" />
              </div>
              <div>
                <Label>Description (optional)</Label>
                <Input value={listForm.description} onChange={e => setListForm(f => ({ ...f, description: e.target.value }))} data-testid="input-list-description" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setCreateListOpen(false)}>Cancel</Button>
                <Button
                  disabled={!listForm.name.trim() || createListMutation.isPending}
                  onClick={() => createListMutation.mutate({ form: listForm, context: getTabContextSnapshot() })}
                  data-testid="button-confirm-create-list"
                >
                  {createListMutation.isPending ? "Creating..." : "Create"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={!!recipientsForList} onOpenChange={v => { if (!v) setRecipientsForList(null); }}>
          <DialogContent className="sm:max-w-[640px] max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{recipientsForList?.name}</DialogTitle>
              <DialogDescription>Manage the recipients in this list.</DialogDescription>
            </DialogHeader>
            {recipientsForList && <AudienceCleanup kind="list" id={recipientsForList.id} />}
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Add a single recipient</CardTitle></CardHeader>
                <CardContent className="flex gap-2">
                  <Input placeholder="email@example.com" value={singleEmail} onChange={e => setSingleEmail(e.target.value)} data-testid="input-single-email" />
                  <Input placeholder="Name (optional)" value={singleName} onChange={e => setSingleName(e.target.value)} data-testid="input-single-name" />
                  <Button
                    disabled={!singleEmail.includes("@") || addRecipientsMutation.isPending}
                    onClick={() => recipientsForList && addRecipientsMutation.mutate({ listId: recipientsForList.id, payload: { email: singleEmail, name: singleName }, context: getTabContextSnapshot() })}
                    data-testid="button-add-single"
                  >Add</Button>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Bulk add (one per line: email,name)</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  <Textarea rows={5} value={bulkText} onChange={e => setBulkText(e.target.value)} placeholder="alice@example.com,Alice&#10;bob@example.com,Bob" data-testid="input-bulk-text" />
                  <Button
                    disabled={!bulkText.trim() || addRecipientsMutation.isPending}
                    onClick={() => recipientsForList && addRecipientsMutation.mutate({ listId: recipientsForList.id, payload: { bulkText }, context: getTabContextSnapshot() })}
                    data-testid="button-add-bulk"
                  >Add bulk</Button>
                </CardContent>
              </Card>
              <div>
                <h4 className="text-sm font-medium mb-2">Recipients ({recipients.length})</h4>
                <div className="border rounded-lg max-h-80 overflow-y-auto divide-y">
                  {recipients.length === 0 ? (
                    <p className="p-4 text-sm text-muted-foreground text-center">No recipients yet.</p>
                  ) : recipients.map(r => {
                    const isEditing = editingRecipientId === r.id;
                    const isSaving = updateRecipientMutation.isPending && editingRecipientId === r.id;
                    const statusColor = r.status === "active" ? "text-emerald-600 border-emerald-300" : r.status === "unsubscribed" ? "text-amber-600 border-amber-300" : "text-muted-foreground";
                    if (isEditing) {
                      return (
                        <div key={r.id} className="px-3 py-2.5 space-y-2 bg-muted/30" data-testid={`row-recipient-editing-${r.id}`}>
                          <div className="flex gap-2">
                            <Input
                              value={editDraft.email}
                              onChange={e => setEditDraft(d => ({ ...d, email: e.target.value }))}
                              placeholder="email@example.com"
                              className="h-7 text-xs font-mono flex-1"
                              data-testid={`input-edit-email-${r.id}`}
                            />
                            <Input
                              value={editDraft.name}
                              onChange={e => setEditDraft(d => ({ ...d, name: e.target.value }))}
                              placeholder="Name (optional)"
                              className="h-7 text-xs flex-1"
                              data-testid={`input-edit-name-${r.id}`}
                            />
                          </div>
                          <div className="flex items-center gap-2">
                            <Select value={editDraft.status} onValueChange={v => setEditDraft(d => ({ ...d, status: v }))}>
                              <SelectTrigger className="h-7 text-xs w-40" data-testid={`select-edit-status-${r.id}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="active">Active</SelectItem>
                                <SelectItem value="unsubscribed">Unsubscribed</SelectItem>
                                <SelectItem value="bounced">Bounced</SelectItem>
                                <SelectItem value="manual_remove">Manually removed</SelectItem>
                              </SelectContent>
                            </Select>
                            <div className="flex items-center gap-1 ml-auto">
                              <Button
                                size="sm"
                                className="h-7 px-2 text-xs gap-1"
                                disabled={isSaving || !editDraft.email.includes("@")}
                                onClick={() => recipientsForList && updateRecipientMutation.mutate({
                                  listId: recipientsForList.id,
                                  rid: r.id,
                                  context: getTabContextSnapshot(),
                                  patch: { name: editDraft.name.trim() || null, email: editDraft.email.trim(), status: editDraft.status },
                                })}
                                data-testid={`button-save-recipient-${r.id}`}
                              >
                                <Check className="w-3 h-3" />Save
                              </Button>
                              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={cancelEditRecipient} data-testid={`button-cancel-edit-${r.id}`}>
                                <X className="w-3 h-3" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={r.id} className="px-3 py-2 flex items-center gap-2 text-sm group" data-testid={`row-recipient-${r.id}`}>
                        <div className="flex-1 min-w-0">
                          <div className="font-mono text-xs truncate">{r.email}</div>
                          {r.name && <div className="text-[11px] text-muted-foreground truncate">{r.name}</div>}
                        </div>
                        <Badge variant="outline" className={`text-[10px] capitalize shrink-0 ${statusColor}`}>
                          {r.status === "manual_remove" ? "Removed" : r.status}
                        </Badge>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
                          onClick={() => startEditRecipient(r)}
                          title="Edit name, email, or status"
                          data-testid={`button-edit-recipient-${r.id}`}
                        >
                          <Pencil className="w-3 h-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity hover:text-destructive"
                          onClick={() => recipientsForList && removeRecipientMutation.mutate({ listId: recipientsForList.id, rid: r.id, context: getTabContextSnapshot() })}
                          title="Remove from list"
                          data-testid={`button-remove-recipient-${r.id}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
        <SendDrilldownDialog
          sendId={drilldownSendId}
          open={!!drilldownSendId}
          onOpenChange={(o) => { if (!o) setDrilldownSendId(null); }}
        />
      </div>
    </PageShell>
  );
}

function downloadSuppressedCsv(subject: string, suppressed: EmailSendRecipient[]) {
  const rows = [
    ["Email", "Name", "Status", "Skipped Reason"],
    ...suppressed.map(r => [
      r.email ?? "",
      r.name ?? "",
      r.status,
      skippedRecipientReason(r),
    ]),
  ];
  const csv = rows.map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `skipped-recipients-${subject.replace(/[^a-z0-9]/gi, "-").toLowerCase()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function skippedRecipientReason(recipient: EmailSendRecipient) {
  if (recipient.errorMessage?.trim()) return recipient.errorMessage.trim();
  const reason = recipient.suppressionReason?.toLowerCase() ?? "";
  const labels: Record<string, string> = {
    import_protection: "Import review required",
    email_opt_out: "Unsubscribed or email on hold",
    hubspot_optout: "Unsubscribed in HubSpot",
    hubspotoptout: "Unsubscribed in HubSpot",
    hubspot_permission_unknown: "HubSpot email permission not confirmed",
    subscription_opt_out: "Unsubscribed from this email category",
    active_prospect: "Active sales prospect",
    unengaged_contact: "Unengaged contact",
    non_marketing_contact: "Non-marketing contact",
    bounce: "Previously bounced",
    bounced: "Previously bounced",
    spam: "Marked as spam",
    unsubscribe: "Unsubscribed",
    unsubscribed: "Unsubscribed",
    suppression: "Suppressed from delivery",
    suppressed: "Suppressed from delivery",
  };
  if (labels[reason]) return labels[reason];
  if (reason) return reason.replace(/[_-]+/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());
  return "Not sent — reason not recorded";
}

function SendDrilldownDialog({ sendId, open, onOpenChange }: { sendId: string | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [suppressedOpen, setSuppressedOpen] = useState(false);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const user = useOptionalUser();
  const isAdmin = ["Domain Admin", "Global Admin"].includes(user?.role ?? "");

  const { data, isLoading } = useQuery<EmailSendDetail>({
    queryKey: [`/api/email-sends/${sendId}`],
    queryFn: async () => {
      const r = await fetch(`/api/email-sends/${sendId}`, { credentials: "include" });
      if (!r.ok) throw new Error("Failed to load send");
      return r.json();
    },
    enabled: !!sendId && open,
    refetchInterval: open ? 15000 : false,
  });

  const skippedRecipients = data?.recipients.filter(r => r.status === "suppressed") ?? [];
  const skippedCount = data ? data.skippedCount ?? skippedRecipients.length : 0;
  const selectedRecipientCount = data ? data.selectedRecipientCount ?? Math.max(data.totalRecipients, uniqueRecipientEmails(data.recipients.map(row => row.email)).length) : 0;
  const canReconcile = !!data && isAdmin && !data.isExternal && ["sent", "partial", "completed"].includes(data.status);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[760px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-start justify-between gap-3 pr-6">
            <div>
              <DialogTitle data-testid="text-drilldown-subject">{data?.subject ?? "Send details"}</DialogTitle>
              <DialogDescription>
                {data ? (
                  <>
                    {format(new Date(data.createdAt), "MMM d, yyyy 'at' h:mm a")}
                    {" · "}
                    {selectedRecipientCount} selected · {data.sentCount} sent · {skippedCount} skipped
                    {" · status "}
                    <span className="capitalize">{data.status.replace(/_/g, " ")}</span>
                  </>
                ) : "Loading..."}
              </DialogDescription>
            </div>
            {canReconcile && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1.5 shrink-0"
                onClick={() => setReconcileOpen(true)}
                data-testid="button-reconcile-send-stats"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Reconcile stats
              </Button>
            )}
          </div>
        </DialogHeader>
        {isLoading || !data ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              <SendStat label="Selected" value={selectedRecipientCount} testid={`stat-selected-${data.id}`} />
              <SendStat label="Sent" value={data.sentCount} testid={`stat-sent-${data.id}`} />
              <SendStat label="Skipped" value={skippedCount} testid={`stat-skipped-${data.id}`} />
              <SendStat label="Delivered" value={data.deliveredCount} testid={`stat-delivered-${data.id}`} />
              <SendStat label="Opens" value={data.openCount} testid={`stat-opens-${data.id}`} />
              <SendStat label="Clicks" value={data.clickCount} testid={`stat-clicks-${data.id}`} />
              <SendStat label="Bounced" value={data.bounceCount} testid={`stat-bounced-${data.id}`} />
              <SendStat label="Spam" value={data.spamCount} testid={`stat-spam-${data.id}`} />
              <SendStat label="Unsub" value={data.unsubscribeCount} testid={`stat-unsub-${data.id}`} />
              <SendStat label="Failed" value={data.failedCount} testid={`stat-failed-${data.id}`} />
            </div>

            {skippedCount > 0 && (
              <div className="border rounded-lg overflow-hidden" data-testid="skipped-recipients-section">
                <button
                  type="button"
                  className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50 transition-colors text-amber-800 dark:text-amber-300"
                  onClick={() => setSuppressedOpen(v => !v)}
                  data-testid="button-toggle-skipped-recipients"
                >
                  <span className="flex items-center gap-2">
                    {suppressedOpen ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
                    Skipped recipients
                    <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-400 bg-transparent" data-testid="badge-skipped-recipients">
                      {skippedCount} not sent
                    </Badge>
                  </span>
                  <span className="text-[10px] font-normal text-amber-600 dark:text-amber-400">
                    No delivery or engagement was recorded for these addresses
                  </span>
                </button>
                {suppressedOpen && (
                  <div className="flex items-center justify-between gap-3 px-3 py-2 border-t bg-muted/30">
                    <p className="text-xs text-muted-foreground">Reason details are shown beside each address below.</p>
                    {skippedRecipients.length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1.5"
                        onClick={() => downloadSuppressedCsv(data.subject, skippedRecipients)}
                        data-testid="button-download-skipped-csv"
                      >
                        <Download className="w-3 h-3" />
                        Download CSV
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}

            {data.hubspotSync && (data.hubspotSync.resolved + data.hubspotSync.skipped + data.hubspotSync.pending + data.hubspotSync.error > 0) && (
              <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="hubspot-sync-summary">
                <span className="text-muted-foreground">HubSpot sync:</span>
                <Badge variant="outline" className="text-[10px] text-green-600 border-green-300">{data.hubspotSync.resolved} synced</Badge>
                {data.hubspotSync.skipped > 0 && <Badge variant="outline" className="text-[10px] text-muted-foreground">{data.hubspotSync.skipped} unmatched</Badge>}
                {data.hubspotSync.pending > 0 && <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300">{data.hubspotSync.pending} pending</Badge>}
                {data.hubspotSync.error > 0 && <Badge variant="outline" className="text-[10px] text-red-600 border-red-300">{data.hubspotSync.error} errors</Badge>}
              </div>
            )}
            <div>
              <h4 className="text-sm font-medium mb-2">Recipients ({data.recipients.length})</h4>
              <div className="border rounded-lg max-h-[420px] overflow-y-auto divide-y">
                {data.recipients.length === 0 ? (
                  <p className="p-4 text-sm text-muted-foreground text-center" data-testid="text-drilldown-no-recipients">No recipients have been queued yet.</p>
                ) : data.recipients.map((r) => (
                  <div key={r.id} className="px-3 py-2 flex items-center gap-2 text-sm" data-testid={`row-drilldown-recipient-${r.id}`}>
                    <span className="font-mono flex-1 truncate">{r.email}</span>
                    {r.name && <span className="text-muted-foreground text-xs truncate max-w-[120px]">{r.name}</span>}
                    {r.status === "suppressed" ? (
                      <>
                        <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300" data-testid={`badge-skipped-${r.id}`}>Skipped</Badge>
                        <span className="text-xs text-amber-700 dark:text-amber-300 truncate max-w-[240px]" data-testid={`text-skipped-reason-${r.id}`} title={skippedRecipientReason(r)}>{skippedRecipientReason(r)}</span>
                      </>
                    ) : (
                      <>
                        <Badge variant="outline" className="text-[10px] capitalize">{r.status}</Badge>
                        {r.openCount > 0 && <Badge variant="outline" className="text-[10px] text-blue-600 border-blue-300">{r.openCount} open{r.openCount !== 1 ? "s" : ""}</Badge>}
                        {r.clickCount > 0 && <Badge variant="outline" className="text-[10px] text-indigo-600 border-indigo-300">{r.clickCount} click{r.clickCount !== 1 ? "s" : ""}</Badge>}
                      </>
                    )}
                    {r.isActiveProspect && r.status !== "suppressed" && <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300" data-testid={`badge-active-prospect-${r.id}`}>Active prospect</Badge>}
                    {r.hsSyncStatus === "resolved" && <Badge variant="outline" className="text-[10px] text-green-600 border-green-300" title={r.hubspotContactId ? `HubSpot contact ${r.hubspotContactId}` : undefined}>HubSpot</Badge>}
                    {r.hsSyncStatus === "skipped" && <Badge variant="outline" className="text-[10px] text-muted-foreground">no HS contact</Badge>}
                    {r.hsSyncStatus === "error" && <Badge variant="outline" className="text-[10px] text-red-600 border-red-300">HS sync error</Badge>}
                    {r.errorMessage && r.status !== "suppressed" && <span className="text-[10px] text-amber-600 truncate max-w-[200px]" title={r.errorMessage}>{r.errorMessage}</span>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
      {canReconcile && data && (
        <ReconcileStatsDialog
          send={data}
          open={reconcileOpen}
          onOpenChange={setReconcileOpen}
        />
      )}
    </Dialog>
  );
}

function ReconcileStatsDialog({ send, open, onOpenChange }: { send: EmailSendDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [deliveredCount, setDeliveredCount] = useState(String(send.deliveredCount));
  const [openCount, setOpenCount] = useState(String(send.openCount));
  const [clickCount, setClickCount] = useState(String(send.clickCount));
  const [bounceCount, setBounceCount] = useState(String(send.bounceCount));
  const [spamCount, setSpamCount] = useState(String(send.spamCount));
  const [unsubscribeCount, setUnsubscribeCount] = useState(String(send.unsubscribeCount));
  const [note, setNote] = useState("");
  const [parsedCsv, setParsedCsv] = useState<ParsedBounceCsv | null>(null);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [suppressBounced, setSuppressBounced] = useState(true);

  useEffect(() => {
    if (open) {
      setDeliveredCount(String(send.deliveredCount));
      setOpenCount(String(send.openCount));
      setClickCount(String(send.clickCount));
      setBounceCount(String(send.bounceCount));
      setSpamCount(String(send.spamCount));
      setUnsubscribeCount(String(send.unsubscribeCount));
      setNote("");
      setParsedCsv(null);
      setCsvFileName(null);
      setSuppressBounced(true);
    }
  }, [open, send.id, send.deliveredCount, send.openCount, send.clickCount, send.bounceCount, send.spamCount, send.unsubscribeCount]);

  const handleCsvUpload = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const parsed = parseBounceCsv(text);
    setParsedCsv(parsed);
    setCsvFileName(file.name);
    if (parsed.emails.length > 0 && Number(bounceCount) === 0) {
      setBounceCount(String(parsed.emails.length));
    }
  };

  const reconcileMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        deliveredCount: Number(deliveredCount),
        openCount: Number(openCount),
        clickCount: Number(clickCount),
        bounceCount: Number(bounceCount),
        spamCount: Number(spamCount),
        unsubscribeCount: Number(unsubscribeCount),
        bouncedEmails: parsedCsv?.emails ?? [],
        suppressBouncedEmails: suppressBounced,
        note: note.trim() || undefined,
      };
      const res = await fetch(`/api/email-sends/${send.id}/reconcile-stats`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Failed to reconcile stats");
      return json as { bouncedRecipientsMarked: number; suppressionsAdded: number };
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["/api/email-sends"] });
      queryClient.invalidateQueries({ queryKey: [`/api/email-sends/${send.id}`] });
      queryClient.invalidateQueries({ queryKey: ["/api/email-suppressions"] });
      const parts = ["Send statistics updated"];
      if (res.bouncedRecipientsMarked > 0) parts.push(`${res.bouncedRecipientsMarked} recipients marked bounced`);
      if (res.suppressionsAdded > 0) parts.push(`${res.suppressionsAdded} added to suppression list`);
      toast({ title: "Stats reconciled", description: parts.join(" · ") });
      onOpenChange(false);
    },
    onError: (err: Error) => {
      toast({ title: "Reconciliation failed", description: err.message, variant: "destructive" });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Reconcile send statistics</DialogTitle>
          <DialogDescription>
            Backfill summary numbers from SendGrid for this completed send (sent: {send.sentCount}), and optionally import a bounce CSV to mark bounced recipients and suppress them from future sends.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label htmlFor="reconcile-delivered" className="text-xs">Delivered</Label>
              <Input id="reconcile-delivered" type="number" min={0} max={send.sentCount || undefined} value={deliveredCount} onChange={e => setDeliveredCount(e.target.value)} data-testid="input-reconcile-delivered" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="reconcile-opens" className="text-xs">Opens</Label>
              <Input id="reconcile-opens" type="number" min={0} value={openCount} onChange={e => setOpenCount(e.target.value)} data-testid="input-reconcile-opens" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="reconcile-clicks" className="text-xs">Clicks</Label>
              <Input id="reconcile-clicks" type="number" min={0} value={clickCount} onChange={e => setClickCount(e.target.value)} data-testid="input-reconcile-clicks" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="reconcile-bounced" className="text-xs">Bounced</Label>
              <Input id="reconcile-bounced" type="number" min={0} max={send.sentCount || undefined} value={bounceCount} onChange={e => setBounceCount(e.target.value)} data-testid="input-reconcile-bounced" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="reconcile-spam" className="text-xs">Spam</Label>
              <Input id="reconcile-spam" type="number" min={0} value={spamCount} onChange={e => setSpamCount(e.target.value)} data-testid="input-reconcile-spam" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="reconcile-unsub" className="text-xs">Unsub</Label>
              <Input id="reconcile-unsub" type="number" min={0} value={unsubscribeCount} onChange={e => setUnsubscribeCount(e.target.value)} data-testid="input-reconcile-unsub" />
            </div>
          </div>

          <div className="space-y-2 border rounded-md p-3 bg-muted/20">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="reconcile-bounce-csv" className="text-xs font-medium">Optional: Import bounce CSV</Label>
              {csvFileName && (
                <button
                  type="button"
                  className="text-xs text-muted-foreground hover:text-foreground underline"
                  onClick={() => { setParsedCsv(null); setCsvFileName(null); }}
                >
                  Clear
                </button>
              )}
            </div>
            <label className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground hover:text-foreground">
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>{csvFileName ?? "Choose a SendGrid bounce export or Copilot bounce CSV…"}</span>
              <input
                id="reconcile-bounce-csv"
                type="file"
                accept=".csv,text/csv,text/plain"
                className="hidden"
                onChange={e => handleCsvUpload(e.target.files?.[0])}
                data-testid="input-reconcile-bounce-csv"
              />
            </label>
            {parsedCsv && (
              <div className="text-xs space-y-1.5 pt-1">
                <p className="text-foreground" data-testid="text-reconcile-csv-summary">
                  <strong>{parsedCsv.emails.length}</strong> bounced address{parsedCsv.emails.length === 1 ? "" : "es"} ready
                  {parsedCsv.skippedByRecommendation > 0 && ` · ${parsedCsv.skippedByRecommendation} "Keep for now" row${parsedCsv.skippedByRecommendation === 1 ? "" : "s"} skipped`}
                  {parsedCsv.invalidRows > 0 && ` · ${parsedCsv.invalidRows} invalid row${parsedCsv.invalidRows === 1 ? "" : "s"} ignored`}
                </p>
                {parsedCsv.emails.length > 0 && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox checked={suppressBounced} onCheckedChange={v => setSuppressBounced(v === true)} />
                    <span>Also add these addresses to Orbit's bounce suppression list</span>
                  </label>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="reconcile-note" className="text-xs">Audit note (optional)</Label>
            <Input
              id="reconcile-note"
              placeholder="Example: Backfilled from SendGrid Activity Feed prior to webhook setup"
              value={note}
              onChange={e => setNote(e.target.value)}
              data-testid="input-reconcile-note"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={reconcileMutation.isPending}>Cancel</Button>
          <Button onClick={() => reconcileMutation.mutate()} disabled={reconcileMutation.isPending} data-testid="button-save-reconcile-stats">
            {reconcileMutation.isPending ? "Saving…" : "Save reconciled stats"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SendStat({ label, value, testid }: { label: string; value: number; testid: string }) {
  return (
    <div className="border rounded-md p-2 text-center">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums" data-testid={testid}>{value}</p>
    </div>
  );
}
