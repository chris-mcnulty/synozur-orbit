import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { getTabContextSnapshot } from "@/lib/tabContext";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ContactImportEvidenceRow, ImportPermissionConfirmationInput, ImportMailboxConfirmationInput } from "@shared/contact-import-review";

export type ImportPermissionResult = {
  remainingBlockers?: string[];
};

type ConfirmImportedPermissionProps = {
  contactId: string;
  scope: string;
  row: ContactImportEvidenceRow;
  canConfirm: boolean;
  previousResult?: ImportPermissionResult;
  onCompleted: (result: ImportPermissionResult) => void;
  purpose?: "permission" | "mailbox";
};

export function ConfirmImportedPermission({
  contactId,
  scope,
  row,
  canConfirm,
  previousResult,
  onCompleted,
  purpose = "permission",
}: ConfirmImportedPermissionProps) {
  const mailbox = purpose === "mailbox";
  const actionTitle = mailbox ? "Confirm known mailbox" : "Correct imported email permission";
  const resultTitle = mailbox ? "Catch-all hold cleared" : "Permission hold cleared";
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState("");
  const submitLock = useRef(false);
  const mounted = useRef(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const contextIsCurrent = () => mounted.current && scope === getTabContextSnapshot() &&
    queryClient.getQueryData<ContactImportEvidenceRow[]>([
      "/api/marketing-contacts", contactId, "import-protections", scope,
    ])?.some(current => current.id === row.id && current.currentEmail === row.currentEmail) === true;
  const mutation = useMutation<ImportPermissionResult, Error, ImportPermissionConfirmationInput | ImportMailboxConfirmationInput>({
    mutationFn: async input => {
      if (!contextIsCurrent()) throw new Error("Workspace changed. Reopen the contact before confirming.");
      const response = await apiRequest(
        "POST",
        `/api/marketing-contacts/${contactId}/import-protections/${row.id}/reviews`,
        input,
      );
      if (!contextIsCurrent()) throw new Error("Workspace changed. Reopen the contact to check the result.");
      if (!response.ok) {
        let message = `Could not record confirmation (HTTP ${response.status}).`;
        try {
          const body = await response.clone().json();
          if (typeof body?.message === "string") message = body.message;
          else if (typeof body?.error === "string") message = body.error;
        } catch {
          const text = await response.clone().text().catch(() => "");
          if (text) message = text;
        }
        throw new Error(message);
      }

      let body: { ok?: boolean; decision?: string; remainingBlockers?: unknown };
      try {
        body = await response.json();
      } catch {
        throw new Error("The confirmation could not be recorded. Please retry.");
      }
      if (!contextIsCurrent()) throw new Error("Workspace changed. Reopen the contact to check the result.");
      if (body.ok !== true || body.decision !== "release") {
        throw new Error("The confirmation could not be recorded. Please retry.");
      }
      const remainingBlockers = Array.isArray(body.remainingBlockers) &&
        body.remainingBlockers.every((blocker): blocker is string => typeof blocker === "string")
        ? body.remainingBlockers
        : undefined;
      return { remainingBlockers };
    },
    onSuccess: result => {
      if (!contextIsCurrent()) return;
      onCompleted(result);
      setOpen(false);
      setConfirmed(false);
      setNote("");
      queryClient.invalidateQueries({ queryKey: ["/api/marketing-contacts", contactId, "import-protections", scope] });
      queryClient.invalidateQueries({ queryKey: ["/api/marketing-contacts"] });
    },
    onSettled: () => { submitLock.current = false; },
  });

  const prefix = `${purpose}-confirm-${row.id}`;
  const visibleResult = previousResult ?? mutation.data;
  const canStartCorrection = canConfirm && !visibleResult;

  return <div className="mt-3 space-y-2">
    {visibleResult && <div role="status" className="rounded-md border border-emerald-700/20 bg-emerald-700/5 p-3">
      <p className="font-semibold text-emerald-800 dark:text-emerald-300">{resultTitle}</p>
      {visibleResult.remainingBlockers
        ? visibleResult.remainingBlockers.length > 0
          ? <div className="mt-1 text-xs text-muted-foreground">
            <p>Other local restrictions still apply:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {visibleResult.remainingBlockers.map((blocker, index) => <li key={`${index}:${blocker}`}>{blocker}</li>)}
            </ul>
          </div>
          : <p className="mt-1 text-xs text-muted-foreground">No other local restrictions found.</p>
        : <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">Other restriction status could not be confirmed. This does not mean the contact is ready to email.</p>}
      <p className="mt-1 text-xs text-muted-foreground">Eligibility is checked again when sending. No email was sent.</p>
    </div>}
    {canStartCorrection && !open
      ? <Button type="button" size="sm" variant="outline" onClick={() => {
        setConfirmed(false);
        setNote("");
        mutation.reset();
        setOpen(true);
      }}>
        {actionTitle}
      </Button>
      : canStartCorrection && <div className="space-y-3 rounded-md border bg-muted/20 p-3">
        <div>
          <h3 className="font-semibold">{actionTitle}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{mailbox
            ? `Confirm that ${row.currentEmail} is a known, working mailbox. This clears only the imported catch-all hold. It does not grant marketing permission, remove other protections, run external verification, or send email.`
            : "Confirm an existing permission for this address when Wix incorrectly marked the person as never subscribed. This does not change any other delivery restriction."}</p>
        </div>
        <label htmlFor={`${prefix}-confirmed`} className="flex cursor-pointer items-start gap-2 text-sm leading-5">
          <input
            id={`${prefix}-confirmed`}
            type="checkbox"
            checked={confirmed}
            onChange={event => setConfirmed(event.target.checked)}
            disabled={mutation.isPending}
            className="mt-1 size-4 shrink-0 accent-primary"
          />
          <span>{mailbox ? `I confirm ${row.currentEmail} is a known, working mailbox.`
            : "I confirm this person already gave permission to receive marketing email at this address, and Wix’s “never subscribed” status was incorrect."}</span>
        </label>
        <div className="space-y-1">
          <Label htmlFor={`${prefix}-note`}>Note (optional)</Label>
          <Textarea
            id={`${prefix}-note`}
            value={note}
            onChange={event => setNote(event.target.value)}
            maxLength={4000}
            placeholder="Add context for the review history"
            disabled={mutation.isPending}
            rows={2}
          />
        </div>
        {mutation.isError && <p role="alert" className="text-sm text-destructive">{mutation.error.message}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!confirmed || mutation.isPending}
            onClick={() => {
              if (submitLock.current || !confirmed) return;
              submitLock.current = true;
              const input: ImportPermissionConfirmationInput | ImportMailboxConfirmationInput = {
                mode: mailbox ? "confirm_known_mailbox" : "confirm_existing_permission",
                expectedEmail: row.currentEmail,
                confirmed: true,
                ...(note.trim() ? { note: note.trim() } : {}),
              };
              mutation.mutate(input);
            }}
          >
            {mutation.isPending ? "Confirming…" : mailbox ? "Confirm mailbox and clear catch-all hold" : "Confirm existing permission"}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={mutation.isPending} onClick={() => {
            setOpen(false);
            setConfirmed(false);
            setNote("");
            mutation.reset();
          }}>Cancel</Button>
        </div>
      </div>}
  </div>;
}
