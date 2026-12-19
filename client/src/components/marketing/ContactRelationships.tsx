import { audiencesHref } from "@/lib/audiences";
import { useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import { contactManagementRequest, contactManagementQueryPrefixes, getContactManagementScope } from "@/lib/contact-management-request";
import { useUser } from "@/lib/userContext";
import ContactChangeHistory from "./ContactChangeHistory";

interface Note { id: string; body: string; authorName: string; createdAt: string; updatedAt: string }
interface Membership { id: string; name: string; kind: string; type: string; member: boolean; email?: string; entryId?: string; rules?: unknown; sourceUrl?: string | null }
interface EmailStatus {
  email: string | null;
  emailOptOut: boolean;
  emailOptOutSource: string | null;
  emailOptOutAt: string | null;
  suppressions: Array<{ id: string; email: string; reason: string; source: string | null; notes: string | null; createdAt: string }>;
  subscriptions: Array<{ id: string; name: string; isTransactional: boolean; status: "subscribed" | "opted_out"; optedOutAt: string | null }>;
}

function describeRules(rules: any): string {
  const conditions = Array.isArray(rules) ? rules : rules?.conditions ?? [];
  const text = conditions.map((rule: any) => {
    const field = String(rule.field ?? rule.eventType ?? "Activity").replace(/([A-Z])/g, " $1").toLowerCase();
    const operator = String(rule.operator ?? rule.op ?? "matches").replaceAll("_", " ");
    const value = Array.isArray(rule.value) ? rule.value.join(", ") : rule.value ?? "";
    return `${field}: ${operator}${value !== "" ? ` ${value}` : ""}${rule.withinDays ? ` within ${rule.withinDays} days` : ""}`;
  });
  return text.length ? text.join(rules?.logic === "OR" ? " OR " : " AND ") : "Matches this audience's saved rules.";
}

export default function ContactRelationships(props: { contactId: string; name: string; onDeleted: () => void; onRestored?: () => void; restorationHeld?: boolean }) {
  const context = useSyncExternalStore(subscribeTabContext, getContactManagementScope);
  return <Relationships key={`${context}:${props.contactId}`} {...props} context={context} />;
}

function Relationships({ contactId, name, onDeleted, onRestored, restorationHeld = false, context }: { contactId: string; name: string; onDeleted: () => void; onRestored?: () => void; restorationHeld?: boolean; context: string }) {
  const client = useQueryClient();
  const { user } = useUser();
  const canManage = ["Domain Admin", "Global Admin"].includes(user?.role ?? "");
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteNote, setDeleteNote] = useState<string | null>(null);
  const [contactDeleted, setContactDeleted] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreConfirmation, setRestoreConfirmation] = useState("");
  const [restoredHere, setRestoredHere] = useState(false);
  const base = `/api/marketing-contacts/${contactId}`;
  const notes = useQuery<Note[]>({ queryKey: ["/api/marketing-contacts", context, contactId, "notes"],
    queryFn: () => contactManagementRequest(context, `${base}/notes`), enabled: !contactDeleted });
  const audiences = useQuery<Membership[]>({ queryKey: ["/api/marketing-contacts", context, contactId, "audiences"],
    queryFn: () => contactManagementRequest(context, `${base}/audiences`), enabled: !contactDeleted });
  const emailStatus = useQuery<EmailStatus>({ queryKey: ["/api/marketing-contacts", context, contactId, "email-status"],
    queryFn: () => contactManagementRequest(context, `${base}/email-status`), enabled: !contactDeleted });
  const mutation = useMutation({
    mutationFn: (action: { url: string; method: string; data?: unknown; close?: boolean }) =>
      contactManagementRequest(context, action.url, action.method, action.data),
    onSuccess: (_, action) => {
      if (getContactManagementScope() !== context) return;
      for (const prefix of contactManagementQueryPrefixes) client.invalidateQueries({ queryKey: [prefix] });
      client.invalidateQueries({ queryKey: ["/api/email-suppressions"] });
      if (action.url.includes("/notes")) { setBody(""); setEditing(null); setDeleteNote(null); }
      if (action.close) { setContactDeleted(true); setDeleting(false); onDeleted(); }
      if (action.url === `${base}/restore`) { setContactDeleted(false); setRestoring(false); setRestoreConfirmation(""); setRestoredHere(true); onRestored?.(); }
    },
  });
  const [addAudience, setAddAudience] = useState(false);
  const memberships = audiences.data?.filter(a => a.member) ?? [];
  const available = audiences.data?.filter(a => !a.member && (a.type === "static" || a.kind === "list")) ?? [];
  const membershipAction = (a: Membership, action: "add" | "remove") => mutation.mutate({
    url: `${base}/audiences`, method: "POST", data: { kind: a.kind, audienceId: a.id, action, entryId: a.entryId },
  });
  if (contactDeleted) return <div className="space-y-4 border-t pt-4 mt-4">
    <p role="status" className="text-sm">Contact deleted. Change history has been retained.</p>
    <ContactChangeHistory contactId={contactId} context={context} />
    {canManage && <Button size="sm" variant="outline" onClick={() => { setRestoreConfirmation(""); setRestoring(true); }}>Restore contact</Button>}
    <Dialog open={restoring} onOpenChange={open => { if (!mutation.isPending) { setRestoring(open); setRestoreConfirmation(""); } }}>
      <DialogContent><DialogHeader><DialogTitle>Restore “{name}”?</DialogTitle>
        <DialogDescription>Restore this person to Contacts only. Audience memberships are not restored. Outreach remains on hold. Unsubscribe and bounce protections, historical sends and remote CRM records remain unchanged.</DialogDescription></DialogHeader>
        <label htmlFor="inline-restore-confirmation">Type {name} to confirm</label>
        <Input id="inline-restore-confirmation" autoComplete="off" value={restoreConfirmation} onChange={event => setRestoreConfirmation(event.target.value)} />
        {mutation.isError && <p role="alert">{mutation.error.message}</p>}
        <DialogFooter><Button variant="outline" disabled={mutation.isPending} onClick={() => setRestoring(false)}>Cancel</Button>
          <Button disabled={mutation.isPending || restoreConfirmation !== name} onClick={() => mutation.mutate({ url: `${base}/restore`, method: "POST", data: { confirmName: name } })}>{mutation.isPending ? "Restoring…" : "Confirm restore"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
  return <div className="space-y-5 border-t pt-4 mt-4">
    {(restorationHeld || restoredHere) && <div role="status" className="rounded-md border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
      Restored record: history is retained, but audiences and delivery remain held.
    </div>}
    <section className="space-y-3" aria-label="Contact notes">
      <h3 className="text-sm font-semibold">Notes</h3>
      <p className="text-xs text-muted-foreground">Relationship notes do not change email permission or delivery holds.</p>
      {notes.isLoading ? <p className="text-sm">Loading notes…</p> : notes.isError
        ? <p role="alert">Could not load notes. <Button variant="link" onClick={() => notes.refetch()}>Retry</Button></p>
        : !notes.data?.length ? <p className="text-sm text-muted-foreground">No notes yet.</p> :
        notes.data.map(note => <article key={note.id} className="rounded border p-3 space-y-2">
          <p className="text-sm whitespace-pre-wrap">{note.body}</p>
          <p className="text-xs text-muted-foreground">{note.authorName} · {new Date(note.createdAt).toLocaleString()}{note.updatedAt !== note.createdAt ? " · edited" : ""}</p>
          <div className="flex gap-2"><Button size="sm" variant="outline" disabled={mutation.isPending} onClick={() => { setEditing(note.id); setBody(note.body); }}>Edit note</Button>
            <Button size="sm" variant="ghost" disabled={mutation.isPending} onClick={() => setDeleteNote(note.id)}>Delete note</Button></div>
        </article>)}
      <Textarea aria-label={editing ? "Edit relationship note" : "New relationship note"} value={body} maxLength={10000} onChange={e => setBody(e.target.value)} placeholder="Add a relationship note…" />
      <div className="flex gap-2"><Button size="sm" disabled={!body.trim() || mutation.isPending} onClick={() => mutation.mutate({
        url: `${base}/notes${editing ? `/${editing}` : ""}`, method: editing ? "PATCH" : "POST", data: { body },
      })}>{mutation.isPending ? "Saving…" : editing ? "Save note" : "Add note"}</Button>
        {(editing || body) && <Button size="sm" variant="outline" onClick={() => { setBody(""); setEditing(null); }}>Cancel</Button>}</div>
    </section>
    <section className="space-y-2" aria-label="Audience memberships">
      <h3 className="text-sm font-semibold">Audience memberships</h3>
      <p className="text-xs text-muted-foreground">Separate from outreach campaign history. Recipient lists retain their original address.</p>
      {audiences.isLoading ? <p>Loading memberships…</p> : audiences.isError ? <p role="alert">Could not load memberships. <Button variant="link" onClick={() => audiences.refetch()}>Retry</Button></p> :
        !memberships.length ? <p className="text-sm text-muted-foreground">No audience memberships.</p> :
        memberships.map(a => <div key={`${a.kind}:${a.id}:${a.entryId ?? ""}`} className="rounded border p-3 space-y-1">
          <p className="text-sm font-medium">{a.name} <Badge variant="outline">{a.type === "hubspot_list" ? "HubSpot mirror" : a.type === "rules" ? "Rule-based" : a.type}</Badge></p>
          {a.email && <p className="text-xs">{a.email}</p>}
          {a.kind === "list" || a.type === "static" ? canManage && <Button size="sm" variant="outline" disabled={mutation.isPending} onClick={() => membershipAction(a, "remove")}>Remove from this audience</Button> :
            a.type === "hubspot_list" ? <p className="text-xs text-muted-foreground">Membership is managed in HubSpot. <a className="text-primary underline" href={a.sourceUrl || "/app/settings?tab=connections"} target={a.sourceUrl ? "_blank" : undefined} rel="noreferrer">{a.sourceUrl ? "Manage source list in HubSpot" : "Open HubSpot connection settings"}</a></p> :
            <div className="text-xs text-muted-foreground"><p>{describeRules(a.rules)}</p><a className="text-primary underline" href={audiencesHref("audiences", { [a.kind === "legacy" ? "legacyAudience" : "audience"]: a.id })}>{a.kind === "legacy" ? "Edit saved contact group rules" : "Edit audience rules or convert to static in Audiences"}</a></div>}
        </div>)}
      {canManage && <Button size="sm" variant="outline" onClick={() => setAddAudience(!addAudience)}>{addAudience ? "Cancel" : "Add to audience"}</Button>}
      {addAudience && <div className="space-y-2">{!available.length ? <p className="text-sm">No other locally managed audiences available.</p> : available.map(a =>
        <div className="flex items-center justify-between gap-2" key={`${a.kind}:${a.id}`}><span className="text-sm">{a.name} · {a.type}</span><Button size="sm" disabled={mutation.isPending} onClick={() => membershipAction(a, "add")}>Add</Button></div>)}</div>}
    </section>
    <section className="space-y-2" aria-label="Email subscriptions and blocks">
      <h3 className="text-sm font-semibold">Email subscriptions &amp; blocks</h3>
      {emailStatus.isLoading ? <p className="text-xs text-muted-foreground">Loading email status…</p> : emailStatus.isError ? (
        <p role="alert" className="text-xs text-destructive">Could not load email status. <Button variant="link" size="sm" onClick={() => emailStatus.refetch()}>Retry</Button></p>
      ) : emailStatus.data && (
        <div className="space-y-2">
          {emailStatus.data.emailOptOut && (
            <div className="rounded border border-amber-300/70 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-xs text-amber-900 dark:text-amber-200">
              {emailStatus.data.emailOptOutSource === "recovery_hold"
                ? "Contact has a recovery hold and is blocked from commercial email until reviewed."
                : `Contact is opted out of email${emailStatus.data.emailOptOutSource ? ` (${emailStatus.data.emailOptOutSource})` : ""}.`}
            </div>
          )}
          {(emailStatus.data.suppressions ?? []).length > 0 ? (
            <div className="space-y-1.5">
              {(emailStatus.data.suppressions ?? []).map(s => (
                <div key={s.id} className="rounded border border-red-300/70 bg-red-50/70 dark:bg-red-950/30 p-2.5 flex items-center justify-between gap-2" data-testid={`contact-suppression-${s.id}`}>
                  <div className="text-xs space-y-0.5">
                    <p className="font-medium text-red-900 dark:text-red-200">
                      Blocked from sending · <span className="capitalize">{s.reason.replace(/_/g, " ")}</span>
                    </p>
                    <p className="text-red-800/80 dark:text-red-300/80">
                      {s.source ? `Source: ${s.source} · ` : ""}{new Date(s.createdAt).toLocaleDateString()}
                      {s.notes ? ` · ${s.notes}` : ""}
                    </p>
                  </div>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={mutation.isPending}
                      onClick={() => mutation.mutate({ url: `${base}/suppressions/${s.id}`, method: "DELETE" })}
                      data-testid={`button-remove-suppression-${s.id}`}
                    >
                      Remove block
                    </Button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No active send blocks (suppressions) for this address.</p>
          )}
          {(emailStatus.data.subscriptions ?? []).length > 0 && (
            <div className="space-y-1 pt-1">
              <p className="text-xs font-medium text-muted-foreground">Email categories</p>
              <div className="flex flex-wrap gap-1.5">
                {(emailStatus.data.subscriptions ?? []).map(sub => (
                  <Badge
                    key={sub.id}
                    variant="outline"
                    className={sub.status === "opted_out" ? "text-xs text-amber-700 border-amber-300" : "text-xs text-green-700 border-green-300"}
                  >
                    {sub.name}: {sub.status === "opted_out" ? "Opted out" : "Subscribed"}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
    {mutation.isError && <p role="alert" className="text-sm text-destructive">{mutation.error.message}</p>}
    <ContactChangeHistory contactId={contactId} context={context} />
    <Button variant="destructive" size="sm" onClick={() => setDeleting(true)}>Delete contact</Button>
    <Dialog open={deleting || !!deleteNote} onOpenChange={open => { if (!open) { setDeleting(false); setDeleteNote(null); } }}>
      <DialogContent><DialogHeader><DialogTitle>{deleteNote ? "Delete this note?" : `Delete “${name}”?`}</DialogTitle>
        <DialogDescription>{deleteNote ? "This relationship note will be removed permanently." : "This person will leave active Contacts, contact pickers and audience targeting. Notes and linked outreach records are retained with a non-active record for history. Sent email history, unsubscribe and bounce blocks remain. Nothing is deleted from HubSpot or other audiences' contact records."}</DialogDescription></DialogHeader>
        {mutation.isError && <p role="alert" className="text-destructive">{mutation.error.message}</p>}
        <DialogFooter><Button variant="outline" disabled={mutation.isPending} onClick={() => { setDeleting(false); setDeleteNote(null); }}>Cancel</Button>
          <Button variant="destructive" disabled={mutation.isPending} onClick={() => mutation.mutate(deleteNote ? { url: `${base}/notes/${deleteNote}`, method: "DELETE" } : { url: base, method: "DELETE", data: { confirmName: contactId }, close: true })}>{mutation.isPending ? "Deleting…" : deleteNote ? "Delete note" : "Delete contact"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
