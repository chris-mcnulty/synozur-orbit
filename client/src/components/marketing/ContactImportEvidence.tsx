import { useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  importHoldLabel,
  importHoldEvidenceType,
  type ContactImportEvidenceRow,
  type ImportHoldReviewInput,
} from "@shared/contact-import-review";
import { ConfirmImportedPermission, type ImportPermissionResult } from "./ConfirmImportedPermission";

export default function ContactImportEvidence({ contactId }: { contactId: string }) {
  const scope = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  return <Evidence key={`${scope}:${contactId}`} contactId={contactId} scope={scope} />;
}

function Evidence({ contactId, scope }: { contactId: string; scope: string }) {
  const [completed, setCompleted] = useState<Record<string, ImportPermissionResult>>({});
  const { data, isError, isLoading, refetch } = useQuery<ContactImportEvidenceRow[]>({
    queryKey: ["/api/marketing-contacts", contactId, "import-protections", scope],
    staleTime: 0,
    queryFn: async () => {
      if (scope !== getTabContextSnapshot()) throw new Error("Workspace changed");
      const res = await fetch(`/api/marketing-contacts/${contactId}/import-protections`);
      if (!res.ok) throw new Error("Could not load import protections");
      return res.json();
    },
  });

  if (isLoading) {
    return <div aria-label="Loading import protections" className="rounded-md border p-3 space-y-2">
      <div className="h-4 w-48 animate-pulse rounded bg-muted" />
      <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
    </div>;
  }
  if (isError) return <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
    <p role="alert">Import protection status could not be confirmed. Do not assume this contact is ready to email.</p>
    <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => refetch()}>Retry</Button>
  </div>;
  if (!data?.length) return null;

  return <div className="space-y-3">
    {data.map(row => {
      const completedKey = `${row.id}:${row.currentEmail}`;
      const mailboxKey = `${completedKey}:mailbox`;
      const result = completed[completedKey];
      const canConfirmPermission =
        row.subscription === "never_subscribed" &&
        !row.unsubscribed &&
        row.activeHolds.includes("no_affirmative_permission") &&
        row.canReview;
      const hasOtherHolds = row.activeHolds.some(hold => hold !== "no_affirmative_permission");

      return <section key={row.id} className="rounded-md border p-3 text-sm">
        <div className="space-y-1">
          <p className="font-medium">Imported contact status</p>
          <p className="text-muted-foreground">Email address: <span className="break-all text-foreground">{row.currentEmail}</span></p>
          {row.unsubscribed
            ? <p className="text-amber-700 dark:text-amber-400">This contact has an unsubscribe on record. It remains protected.</p>
            : row.activeHolds.includes("no_affirmative_permission")
              ? <p className="text-amber-700 dark:text-amber-400">Permission for marketing email has not been confirmed.</p>
              : <p className="text-muted-foreground">No open permission hold from this import.</p>}
          {hasOtherHolds && <p className="text-amber-700 dark:text-amber-400">
            Other delivery restrictions still apply: {row.activeHolds.filter(hold => hold !== "no_affirmative_permission").map(importHoldLabel).join(", ")}.
          </p>}
          {!!row.remainingBlockers?.length && <div className="pt-1 text-xs text-amber-700 dark:text-amber-400">
            <p className="font-medium">Other local restrictions:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {row.remainingBlockers.map((blocker, index) => <li key={`${index}:${blocker}`}>{blocker}</li>)}
            </ul>
          </div>}
        </div>

        {(canConfirmPermission || result) && <ConfirmImportedPermission
          key={`${scope}:${contactId}:${row.id}:${row.currentEmail}`}
          contactId={contactId}
          scope={scope}
          row={row}
          canConfirm={canConfirmPermission}
          previousResult={result}
          onCompleted={next => {
            if (scope !== getTabContextSnapshot()) return;
            setCompleted(previous => ({
              ...previous, [completedKey]: next, ...(previous[mailboxKey] ? { [mailboxKey]: next } : {}),
            }));
          }}
        />}
        {!row.canReview && row.activeHolds.length > 0 &&
          <p className="mt-2 text-xs text-muted-foreground">A domain or global admin can review imported permission holds.</p>}
        {((row.canReview && !row.unsubscribed && row.activeHolds.includes("catch-all")) || completed[mailboxKey]) &&
          <ConfirmImportedPermission
            key={`${scope}:${contactId}:${mailboxKey}`}
            purpose="mailbox" contactId={contactId} scope={scope} row={row}
            canConfirm={row.canReview && !row.unsubscribed && row.activeHolds.includes("catch-all")}
            previousResult={completed[mailboxKey]}
            onCompleted={next => {
              if (scope !== getTabContextSnapshot()) return;
              setCompleted(previous => ({
                ...previous, [mailboxKey]: next, ...(previous[completedKey] ? { [completedKey]: next } : {}),
              }));
            }}
          />}

        {(hasOtherHolds || row.activeHolds.includes("no_affirmative_permission") || row.reviews.length > 0) &&
          <details className="mt-3 border-t pt-2">
            <summary className="cursor-pointer select-none text-xs font-medium text-muted-foreground">
              More import details and review history
            </summary>
            <div className="mt-3 space-y-3 text-xs">
              <div className="space-y-1 text-muted-foreground">
                <p>Imported {new Date(row.createdAt).toLocaleString()} · Source subscription: {humanize(row.subscription)}</p>
                <p>Source evidence: {Object.entries(row.evidence ?? {}).filter(([, value]) => value).map(([key, value]) => `${humanize(key)}: ${value}`).join(" · ") || "No source evidence provided."}</p>
                {row.activeHolds.length > 0
                  ? <p>Open imported holds: {row.activeHolds.map(importHoldLabel).join(", ")}. Clearing one hold does not change independent restrictions.</p>
                  : <p>No open holds from this import. This alone does not establish provider or category eligibility.</p>}
              </div>
              {row.canReview && row.activeHolds.length > 0 &&
                <HoldReview key={`${row.id}:${row.activeHolds.join(",")}`} row={row} contactId={contactId} scope={scope} />}
              {row.reviews.length > 0 && <details className="rounded-sm border p-2">
                <summary className="cursor-pointer font-medium">Immutable review history ({row.reviews.length})</summary>
                {row.reviews.map(review => <div key={review.id} className="my-2 space-y-1 break-words border-l pl-2">
                  <p>{["admin_mailbox_confirmation", "admin_bulk_mailbox_confirmation"].includes(review.permissionBasis ?? "")
                    ? "Administrator confirmed a known, working mailbox"
                    : review.permissionBasis === "wix_admin_confirmation"
                    ? "Administrator confirmed existing permission"
                    : `${review.decision === "release" ? "Released" : "Retained"}: ${importHoldLabel(review.hold)}`} · {new Date(review.createdAt).toLocaleString()}</p>
                  <p>Reviewer: {review.reviewerId} · Address: {review.reviewedEmail}</p>
                  <p>Reason / note: {review.reason || "No note provided."}</p>
                  {review.permissionBasis !== "wix_admin_confirmation" && <>
                    <p>Evidence: {humanize(review.evidenceType)} · {new Date(review.evidenceObservedAt).toLocaleString()}</p>
                    {review.permissionBasis === "wix_entry_correction" && <p>Wix data-entry correction: documented existing marketing permission.</p>}
                    <p>Reference: {review.evidenceReference}</p>
                    <p>{review.evidenceSummary}</p>
                  </>}
                </div>)}
              </details>}
            </div>
          </details>}
      </section>;
    })}
    <p className="px-1 text-xs text-muted-foreground">
      Permission review does not send email or override unsubscribes, other local restrictions, category rules, or provider eligibility. Eligibility is checked again when sending.
    </p>
  </div>;
}

function humanize(value: string) {
  return value.replaceAll("_", " ");
}

function HoldReview({ row, contactId, scope }: { row: ContactImportEvidenceRow; contactId: string; scope: string }) {
  const [open, setOpen] = useState(false);
  const [hold, setHold] = useState(row.activeHolds[0]);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [summary, setSummary] = useState("");
  const [observedAt, setObservedAt] = useState("");
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (decision: "release" | "retain") => {
      if (scope !== getTabContextSnapshot()) throw new Error("Workspace changed. Reopen the contact before reviewing.");
      const body: ImportHoldReviewInput = {
        hold, decision, reason, evidenceType: importHoldEvidenceType(hold),
        evidenceReference: reference, evidenceSummary: summary,
        evidenceObservedAt: new Date(observedAt).toISOString(), expectedEmail: row.currentEmail,
        permissionBasis: "new_permission",
        existingPermissionConfirmed: false,
      };
      await apiRequest("POST", `/api/marketing-contacts/${contactId}/import-protections/${row.id}/reviews`, body);
    },
    onSuccess: () => {
      if (scope !== getTabContextSnapshot()) return;
      setOpen(false);
      setReason(""); setReference(""); setSummary(""); setObservedAt("");
      client.invalidateQueries({ queryKey: ["/api/marketing-contacts", contactId, "import-protections", scope] });
    },
  });
  const prefix = `import-review-${row.id}`;
  const observedTime = observedAt ? new Date(observedAt).getTime() : NaN;
  const importedTime = new Date(row.createdAt).getTime();
  const now = Date.now();
  const validEvidenceDate = Number.isFinite(observedTime) &&
    Number.isFinite(importedTime) &&
    observedTime > importedTime &&
    observedTime >= now - 30 * 24 * 60 * 60 * 1000 &&
    observedTime <= now;
  const valid = reason.trim().length >= 10 && reference.trim().length >= 10 && summary.trim().length >= 20 && validEvidenceDate;

  return <div className="space-y-2">
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(!open)} disabled={mutation.isPending}>
      Review imported hold
    </Button>
    {mutation.isSuccess && <p role="status">Review recorded. Other delivery restrictions still apply.</p>}
    {open && <div className="space-y-2 rounded-md border p-3">
      <Label htmlFor={`${prefix}-hold`}>Hold to review</Label>
      <select id={`${prefix}-hold`} value={hold} onChange={event => { setHold(event.target.value); setObservedAt(""); }} className="w-full rounded-md border bg-background p-2" disabled={mutation.isPending}>
        {row.activeHolds.map(value => <option key={value} value={value}>{importHoldLabel(value)}</option>)}
      </select>
      <p className="text-muted-foreground">For new permission or a specific delivery-risk resolution, provide evidence collected after this import, within the last 30 days, and not in the future. Engagement alone is not permission.</p>
      <Label htmlFor={`${prefix}-reason`}>Review reason</Label>
      <Textarea id={`${prefix}-reason`} value={reason} onChange={event => setReason(event.target.value)} maxLength={4000} disabled={mutation.isPending} />
      <p className="text-xs text-muted-foreground">At least 10 characters.</p>
      <Label htmlFor={`${prefix}-reference`}>Supporting evidence reference</Label>
      <Input id={`${prefix}-reference`} placeholder="Record ID, document reference or URL" value={reference} onChange={event => setReference(event.target.value)} maxLength={2000} disabled={mutation.isPending} />
      <p className="text-xs text-muted-foreground">At least 10 characters.</p>
      <Label htmlFor={`${prefix}-summary`}>How the evidence resolves this hold</Label>
      <Textarea id={`${prefix}-summary`} value={summary} onChange={event => setSummary(event.target.value)} maxLength={8000} disabled={mutation.isPending} />
      <p className="text-xs text-muted-foreground">At least 20 characters.</p>
      <Label htmlFor={`${prefix}-observed`}>Evidence collected at</Label>
      <Input id={`${prefix}-observed`} type="datetime-local" value={observedAt} onChange={event => setObservedAt(event.target.value)} disabled={mutation.isPending} />
      <p className="text-xs text-muted-foreground">Required: after import, within the last 30 days, and no future date.</p>
      <p>Your reviewer identity and decision are permanently recorded. Releasing a hold does not subscribe the contact or authorize a send.</p>
      {mutation.isError && <p role="alert" className="text-destructive">{mutation.error.message}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!valid || mutation.isPending} onClick={() => mutation.mutate("retain")}>Record and retain hold</Button>
        <Button type="button" size="sm" variant="outline" disabled={!valid || mutation.isPending} onClick={() => mutation.mutate("release")}>Record and release selected hold</Button>
      </div>
    </div>}
  </div>;
}
