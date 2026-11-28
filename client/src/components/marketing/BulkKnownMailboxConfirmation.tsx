import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getTabContextHeaders, getTabContextSnapshot } from "@/lib/tabContext";
import { canReviewImportHolds, type BulkKnownMailboxPreview, type BulkKnownMailboxResult, type KnownMailboxContact } from "@shared/contact-import-review";

export interface SelectedMailboxContact {
  id: string;
  email: string;
  name: string;
}

interface Props {
  selected: SelectedMailboxContact[];
  role?: string;
  scope: string;
  onComplete: () => void;
}

async function responseError(response: Response) {
  const body = await response.json().catch(() => ({}));
  return typeof body.error === "string" ? body.error : `Request failed (${response.status})`;
}

export default function BulkKnownMailboxConfirmation({ selected, role, scope, onComplete }: Props) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<BulkKnownMailboxPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<BulkKnownMailboxResult | null>(null);
  const requestLock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const allowed = canReviewImportHolds(role ?? "");

  const close = () => {
    if (pending) return;
    setOpen(false);
    setPreview(null);
    setConfirmed(false);
    setNote("");
    setError("");
    setStale(false);
    setResult(null);
  };

  const requestPreview = async (contacts: KnownMailboxContact[], expectedScope: string) => {
    if (!mounted.current || requestLock.current) return;
    if (expectedScope !== scope || getTabContextSnapshot() !== expectedScope) {
      setError("The active tenant or market changed. Reopen this action in the current workspace.");
      return;
    }
    requestLock.current = true;
    setPending(true);
    setError("");
    setPreview(null);
    setConfirmed(false);
    setStale(false);
    setResult(null);
    try {
      const response = await fetch("/api/marketing-contacts/known-mailboxes/preview", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getTabContextHeaders() },
        body: JSON.stringify({ contacts }),
      });
      if (!mounted.current || getTabContextSnapshot() !== expectedScope) return;
      if (!response.ok) throw new Error(await responseError(response));
      const nextPreview = await response.json() as BulkKnownMailboxPreview;
      if (!mounted.current || getTabContextSnapshot() !== expectedScope) return;
      setPreview(nextPreview);
    } catch (cause) {
      if (mounted.current && getTabContextSnapshot() === expectedScope) setError(cause instanceof Error ? cause.message : "Could not preview selected addresses.");
    } finally {
      requestLock.current = false;
      if (mounted.current) setPending(false);
    }
  };

  const begin = () => {
    if (!allowed || selected.length === 0 || selected.length > 500 || requestLock.current || pending) return;
    const expectedScope = scope;
    if (getTabContextSnapshot() !== expectedScope) return;
    setOpen(true);
    setPreview(null);
    setError("");
    const contacts = selected.map(({ id, email }) => ({ contactId: id, expectedEmail: email }));
    void requestPreview(contacts, expectedScope);
  };

  const submit = async () => {
    if (!preview || !confirmed || pending || requestLock.current || !allowed) return;
    const expectedScope = getTabContextSnapshot();
    if (expectedScope !== scope) {
      setError("The active tenant or market changed. Reopen this action in the current workspace.");
      return;
    }
    requestLock.current = true;
    setPending(true);
    setError("");
    try {
      const contacts = selected.map(({ id, email }) => ({ contactId: id, expectedEmail: email }));
      const response = await fetch("/api/marketing-contacts/known-mailboxes/confirm", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getTabContextHeaders() },
        body: JSON.stringify({ contacts, previewToken: preview.previewToken, confirmed: true, ...(note.trim() ? { note: note.trim() } : {}) }),
      });
      if (!mounted.current || getTabContextSnapshot() !== expectedScope) return;
      if (response.status === 409) {
        setStale(true);
        setPreview(null);
        setConfirmed(false);
        setError("Protection details changed since this preview. Review a fresh preview before confirming.");
        return;
      }
      if (!response.ok) throw new Error(await responseError(response));
      const result = await response.json() as BulkKnownMailboxResult;
      if (!mounted.current || getTabContextSnapshot() !== expectedScope) return;
      queryClient.invalidateQueries({ queryKey: ["/api/marketing-contacts"] });
      selected.forEach(({ id }) => {
        queryClient.invalidateQueries({ queryKey: ["/api/marketing-contacts", id, "detail"] });
        queryClient.invalidateQueries({ queryKey: ["/api/marketing-contacts", id, "import-protections"] });
      });
      setResult(result);
      setPreview(null);
      onComplete();
    } catch (cause) {
      if (mounted.current && getTabContextSnapshot() === expectedScope) setError(cause instanceof Error ? cause.message : "Could not confirm selected addresses.");
    } finally {
      requestLock.current = false;
      if (mounted.current) setPending(false);
    }
  };

  return (
    <>
      {allowed && (
        <div className="flex flex-wrap items-center gap-3 py-2" data-testid="bulk-known-mailbox-actions">
          <span className="text-sm text-muted-foreground" aria-live="polite">{selected.length} selected</span>
          <Button size="sm" variant="outline" onClick={begin} disabled={selected.length === 0 || selected.length > 500 || pending}>
            <ShieldCheck className="mr-1.5 h-4 w-4" /> Mark selected addresses as known good
          </Button>
          {selected.length > 0 && <Button size="sm" variant="ghost" onClick={onComplete}>Clear selection</Button>}
          {selected.length > 500 && <span className="text-xs text-destructive">Select no more than 500 contacts at a time.</span>}
        </div>
      )}
      <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl" onEscapeKeyDown={(event) => pending && event.preventDefault()} onInteractOutside={(event) => pending && event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Confirm known mailboxes</DialogTitle>
            <DialogDescription>Confirm that these addresses are known, working mailboxes. This does not grant email permission or send email.</DialogDescription>
          </DialogHeader>
          {result && <div className="space-y-2 rounded-md border border-emerald-200 bg-emerald-50/70 p-4 text-sm dark:border-emerald-900 dark:bg-emerald-950/30" role="status">
            <p className="font-medium text-emerald-800 dark:text-emerald-300">Known-mailbox confirmation complete</p>
            <p>{result.confirmedCount} confirmed · {result.releasedHoldCount} address-review flags cleared · {result.skippedCount} skipped</p>
            <p className="text-xs text-muted-foreground">No messages were sent. Other email restrictions remain in effect.</p>
          </div>}
          {pending && !preview && !result ? <div className="space-y-2 py-3" aria-label="Loading preview">
            <div className="h-4 w-2/3 animate-pulse rounded bg-muted" /><div className="h-4 w-full animate-pulse rounded bg-muted" /><div className="h-4 w-4/5 animate-pulse rounded bg-muted" />
          </div> : null}
          {preview && <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-3 text-sm">
              <p className="font-medium">{preview.eligibleCount} eligible · {preview.skippedCount} skipped of {preview.selectedCount} selected</p>
              <p className="mt-1 text-xs text-muted-foreground">Only catch-all, role-based, and narrowly dependent address-review flags can be cleared. Unsubscribes, bounces, complaints, permission restrictions, and provider restrictions remain. No email will be sent.</p>
            </div>
            <ul className="max-h-52 space-y-2 overflow-y-auto rounded-md border p-3">
              {preview.contacts.map((item) => <li key={item.contactId} className="text-sm">
                <div className="flex items-start gap-2">
                  {item.status === "eligible" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
                  <div className="min-w-0 flex-1">
                    <p className="break-all font-medium">{item.email}</p>
                    {item.name && <p className="text-xs text-muted-foreground">{item.name}</p>}
                    {item.status === "eligible" && item.holdsToRelease.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Will clear: {item.holdsToRelease.join(", ")}</p>}
                    {item.status === "skipped" && <p className="mt-1 text-xs text-amber-700">{item.reason || "No eligible address review flag can be cleared."}</p>}
                  </div>
                </div>
              </li>)}
            </ul>
            <div className="space-y-2">
              <div className="flex items-start gap-2">
                <Checkbox id="known-mailbox-confirmed" checked={confirmed} onCheckedChange={(value) => setConfirmed(value === true)} />
                <Label htmlFor="known-mailbox-confirmed" className="text-sm leading-5">I confirm these selected addresses are known, working mailboxes.</Label>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="known-mailbox-note">Note <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Textarea id="known-mailbox-note" value={note} maxLength={4000} onChange={(event) => setNote(event.target.value)} placeholder="Add a short note for this confirmation" />
              </div>
            </div>
          </div>}
          {error && <p role="alert" className="flex items-start gap-2 text-sm text-destructive"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
          <DialogFooter className="gap-2 sm:gap-0">
            {result ? <Button onClick={close}>Done</Button> : <Button variant="outline" onClick={close} disabled={pending}>Cancel</Button>}
            {!result && !stale && !preview && error && !pending && <Button variant="outline" onClick={() => requestPreview(selected.map(({ id, email }) => ({ contactId: id, expectedEmail: email })), scope)}>Retry preview</Button>}
            {!result && stale && <Button variant="outline" onClick={() => requestPreview(selected.map(({ id, email }) => ({ contactId: id, expectedEmail: email })), scope)} disabled={pending}>Review fresh preview</Button>}
            {!result && <Button onClick={submit} disabled={!preview || !confirmed || pending || preview.eligibleCount === 0}>Confirm eligible addresses</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
