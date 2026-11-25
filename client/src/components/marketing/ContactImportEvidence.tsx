import { useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { importHoldEvidenceType, type ContactImportEvidenceRow, type ImportHoldReviewInput } from "@shared/contact-import-review";

export default function ContactImportEvidence({ contactId }: { contactId: string }) {
  const scope = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  return <Evidence key={`${scope}:${contactId}`} contactId={contactId} scope={scope} />;
}

function Evidence({ contactId, scope }: { contactId: string; scope: string }) {
  const { data, isError } = useQuery<ContactImportEvidenceRow[]>({
    queryKey: ["/api/marketing-contacts", contactId, "import-protections", scope],
    staleTime: 0,
    queryFn: async () => {
      if (scope !== getTabContextSnapshot()) throw new Error("Workspace changed");
      const res = await fetch(`/api/marketing-contacts/${contactId}/import-protections`);
      if (!res.ok) throw new Error("Could not load import protections");
      return res.json();
    },
  });
  if (isError) return <p className="text-xs text-destructive">Import protection evidence could not be loaded. Do not assume this contact is sendable.</p>;
  if (!data?.length) return null;
  return <div className="rounded-md border p-3 space-y-3 text-xs">
    <p className="font-semibold">Imported subscription and delivery evidence</p>
    {data.map(row => <div key={row.id} className="space-y-2 border-t pt-2">
      <p>Imported {new Date(row.createdAt).toLocaleString()} · Source subscription: {row.subscription.replaceAll("_", " ")}{row.unsubscribed ? " · Global unsubscribe remains blocked" : ""}</p>
      <p>Review address: {row.currentEmail}</p>
      {row.activeHolds.length > 0
        ? <p className="text-amber-600 dark:text-amber-400">Independent send holds: {row.activeHolds.join(", ")}. Changing preferences does not release these holds.</p>
        : <p>No active holds from this import for the review address. This is not permission to send.</p>}
      <p>Validation: {[row.evidence.validationStatus, row.evidence.validationSubstatus, row.evidence.validationDate].filter(Boolean).join(" · ") || "Not provided"}</p>
      <p>Historical activity: {row.evidence.activity || "Not provided"} {row.evidence.activityDate}</p>
      {row.canReview && row.activeHolds.length > 0 && <HoldReview key={`${row.id}:${row.activeHolds.join(",")}`} row={row} contactId={contactId} scope={scope} />}
      {!row.canReview && row.activeHolds.length > 0 && <p className="text-muted-foreground">Only a domain or global admin can review these holds.</p>}
      {row.reviews.length > 0 && <details>
        <summary className="cursor-pointer font-medium">Immutable review history ({row.reviews.length})</summary>
        {row.reviews.map(review => <div key={review.id} className="border-l pl-2 my-2 space-y-1 break-words">
          <p>{review.decision === "release" ? "Released" : "Retained"}: {review.hold} · {new Date(review.createdAt).toLocaleString()}</p>
          <p>Reviewer: {review.reviewerId} · Address: {review.reviewedEmail}</p>
          <p>Reason: {review.reason}</p>
          <p>Evidence: {review.evidenceType.replaceAll("_", " ")} · {new Date(review.evidenceObservedAt).toLocaleString()}</p>
           {review.permissionBasis === "wix_entry_correction" && <p>Wix data-entry correction: documented existing marketing permission.</p>}
          <p>Reference: {review.evidenceReference}</p><p>{review.evidenceSummary}</p>
        </div>)}
      </details>}
    </div>)}
    <p className="text-muted-foreground">A review only resolves the selected imported hold for the reviewed address. Global unsubscribes, recovery holds, other import risks and provider category permission remain independent. No provider opt-in or automatic validation is performed.</p>
  </div>;
}

function HoldReview({ row, contactId, scope }: { row: ContactImportEvidenceRow; contactId: string; scope: string }) {
  const [open, setOpen] = useState(false);
  const [hold, setHold] = useState(row.activeHolds[0]);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [summary, setSummary] = useState("");
  const [observedAt, setObservedAt] = useState("");
  const [permissionBasis, setPermissionBasis] = useState<"new_permission" | "wix_entry_correction">("new_permission");
  const [confirmed, setConfirmed] = useState(false);
  const canCorrect = row.subscription === "never_subscribed" && !row.unsubscribed && hold === "no_affirmative_permission";
  const correction = canCorrect && permissionBasis === "wix_entry_correction";
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (decision: "release" | "retain") => {
      if (scope !== getTabContextSnapshot()) throw new Error("Workspace changed. Reopen the contact before reviewing.");
      const body: ImportHoldReviewInput = {
        hold, decision, reason, evidenceType: importHoldEvidenceType(hold),
        evidenceReference: reference, evidenceSummary: summary,
        evidenceObservedAt: new Date(observedAt).toISOString(), expectedEmail: row.currentEmail,
        permissionBasis: correction ? "wix_entry_correction" : "new_permission",
        existingPermissionConfirmed: correction && confirmed,
      };
      await apiRequest("POST", `/api/marketing-contacts/${contactId}/import-protections/${row.id}/reviews`, body);
    },
    onSuccess: () => {
      if (scope !== getTabContextSnapshot()) return;
      setOpen(false);
      setReason(""); setReference(""); setSummary(""); setObservedAt(""); setConfirmed(false); setPermissionBasis("new_permission");
      client.invalidateQueries({ queryKey: ["/api/marketing-contacts"] });
    },
  });
  const prefix = `import-review-${row.id}`;
  const valid = reason.trim().length >= 10 && reference.trim().length >= 10 && summary.trim().length >= 20 && !!observedAt && (!correction || confirmed);
  return <div className="space-y-2">
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(!open)} disabled={mutation.isPending}>Review imported hold</Button>
    {mutation.isSuccess && <p role="status">Review recorded. Other delivery restrictions still apply.</p>}
    {open && <div className="rounded-md border p-3 space-y-2">
      <Label htmlFor={`${prefix}-hold`}>Hold to review</Label>
      <select id={`${prefix}-hold`} value={hold} onChange={e => { setHold(e.target.value); setPermissionBasis("new_permission"); setConfirmed(false); setObservedAt(""); }} className="w-full rounded-md border bg-background p-2" disabled={mutation.isPending}>
        {row.activeHolds.map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}
      </select>
      {canCorrect && <>
        <Label htmlFor={`${prefix}-basis`}>Permission review basis</Label>
        <select id={`${prefix}-basis`} value={permissionBasis} onChange={e => {
          setPermissionBasis(e.target.value as typeof permissionBasis); setConfirmed(false); setObservedAt("");
        }} className="w-full rounded-md border bg-background p-2" disabled={mutation.isPending}>
          <option value="new_permission">New recipient permission</option>
          <option value="wix_entry_correction">Correct Wix data-entry error</option>
        </select>
      </>}
      {correction
        ? <p>Document existing marketing permission for this exact email address and explain why Wix incorrectly recorded “never subscribed.” Existing evidence may predate this import and be older than 30 days. Being manually added, address validity or engagement alone is not permission. This does not override an unsubscribe or any other delivery block.</p>
        : <p>Required evidence: {importHoldEvidenceType(hold) === "affirmative_permission" ? "new affirmative permission from the recipient" : "resolution of this specific delivery risk"}. Engagement alone is insufficient. Evidence must be newer than this import and no more than 30 days old.</p>}
      <Label htmlFor={`${prefix}-reason`}>Review reason</Label>
      <Textarea id={`${prefix}-reason`} value={reason} onChange={e => setReason(e.target.value)} maxLength={4000} disabled={mutation.isPending} />
      <Label htmlFor={`${prefix}-reference`}>Supporting evidence reference</Label>
      <Input id={`${prefix}-reference`} placeholder="Record ID, document reference or URL" value={reference} onChange={e => setReference(e.target.value)} maxLength={2000} disabled={mutation.isPending} />
      <Label htmlFor={`${prefix}-summary`}>How the evidence resolves this hold</Label>
      <Textarea id={`${prefix}-summary`} value={summary} onChange={e => setSummary(e.target.value)} maxLength={8000} disabled={mutation.isPending} />
      <Label htmlFor={`${prefix}-observed`}>{correction ? "Existing permission dated" : "Evidence collected at"}</Label>
      <Input id={`${prefix}-observed`} type="datetime-local" value={observedAt} onChange={e => setObservedAt(e.target.value)} disabled={mutation.isPending} />
      {correction && <label className="flex items-start gap-2">
        <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={mutation.isPending} />
        <span>I confirm documented existing marketing permission for this email address, and that Wix’s “never subscribed” status was a data-entry error, not a recipient unsubscribe.</span>
      </label>}
      <p>Your reviewer identity and this decision will be permanently recorded. Release does not subscribe the contact or authorize a send.</p>
      {mutation.isError && <p role="alert" className="text-destructive">{mutation.error.message}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!valid || mutation.isPending} onClick={() => mutation.mutate("retain")}>Record and retain hold</Button>
        <Button type="button" size="sm" variant="outline" disabled={!valid || mutation.isPending} onClick={() => mutation.mutate("release")}>Record and release selected hold</Button>
      </div>
    </div>}
  </div>;
}
