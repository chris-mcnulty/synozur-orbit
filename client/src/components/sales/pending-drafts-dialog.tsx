import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { pendingDraftsKey, type PendingDraft } from "@/components/sales/batch-drafting";
import { lacksChannel, roleLine } from "@/components/sales/contact-reach";

type BulkAction = "approve" | "discard";

/**
 * Every draft waiting for review in one campaign, with per-draft and bulk
 * approve / discard. Discarded drafts stay in history as skipped and can never
 * be approved or sent. Approval runs one draft at a time through the same
 * server checks as approving from the editor.
 */
export function PendingDraftsDialog({ campaignId, drafts, open, canEdit, onOpenChange, onOpenDraft, onChanged }: {
  campaignId: string;
  drafts: PendingDraft[];
  open: boolean;
  canEdit: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenDraft: (index: number) => void;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [selected, setSelected] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<{ action: BulkAction; ids: string[] } | null>(null);
  const [busy, setBusy] = useState<{ action: BulkAction; done: number; total: number } | null>(null);
  const [failures, setFailures] = useState<Record<string, string>>({});

  const ids = useMemo(() => new Set(drafts.map(d => d.id)), [drafts]);
  const picked = selected.filter(id => ids.has(id));
  const allPicked = drafts.length > 0 && picked.length === drafts.length;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: pendingDraftsKey(campaignId) });
    void queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/pending-approvals"] });
    void queryClient.invalidateQueries({ queryKey: ["saved-outreach-drafts"] });
    onChanged();
  };

  async function run(action: BulkAction, targetIds: string[]) {
    setConfirm(null);
    setFailures({});
    if (action === "discard") {
      setBusy({ action, done: 0, total: targetIds.length });
      try {
        const res = await apiRequest("POST", `/api/sales-outreach/campaigns/${campaignId}/pending-drafts/discard`, { touchIds: targetIds });
        const { discarded } = await res.json() as { discarded: number };
        toast({ title: `Discarded ${discarded} ${discarded === 1 ? "draft" : "drafts"}`, description: "They stay in each contact's history and can't be sent." });
        setSelected(s => s.filter(id => !targetIds.includes(id)));
      } catch (err) {
        toast({ title: "Could not discard drafts", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
      } finally { setBusy(null); refresh(); }
      return;
    }
    // Approve one at a time so each draft gets the full server checks and a clear result.
    const failed: Record<string, string> = {};
    let approved = 0;
    for (let i = 0; i < targetIds.length; i++) {
      setBusy({ action, done: i, total: targetIds.length });
      try {
        await apiRequest("POST", `/api/sales-outreach/touches/${targetIds[i]}/approve`, {});
        approved++;
      } catch (err) {
        failed[targetIds[i]] = err instanceof Error ? err.message.replace(/^\d{3}:\s*/, "") : "Approval blocked";
      }
    }
    setBusy(null);
    setFailures(failed);
    setSelected(s => s.filter(id => failed[id]));
    const failedCount = Object.keys(failed).length;
    toast({
      title: `Approved ${approved} of ${targetIds.length}`,
      description: failedCount ? `${failedCount} could not be approved. The reason is shown on each one.` : "Email drafts were created in your Outlook. Review and send them there.",
      variant: failedCount && !approved ? "destructive" : undefined,
    });
    refresh();
  }

  const working = !!busy;
  return <>
    <Dialog open={open} onOpenChange={o => { if (!working) onOpenChange(o); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl" data-testid="dialog-pending-drafts">
        <DialogHeader>
          <DialogTitle>Drafts waiting for review ({drafts.length})</DialogTitle>
          <DialogDescription>
            Open a draft to read and edit it, or approve or discard several at once. Approving an email creates a draft in your Outlook for you to send. Discarded drafts stay in the contact's history.
          </DialogDescription>
        </DialogHeader>

        {drafts.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No drafts are waiting for review.</p> : <>
          {canEdit && <div className="flex flex-wrap items-center gap-2 border-b pb-3">
            <label className="mr-auto flex items-center gap-2 text-sm">
              <Checkbox checked={allPicked} onCheckedChange={c => setSelected(c ? drafts.map(d => d.id) : [])} disabled={working} aria-label="Select all drafts" data-testid="checkbox-select-all-drafts" />
              {picked.length ? `${picked.length} selected` : "Select all"}
            </label>
            {busy && <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />
              {busy.action === "approve" ? `Approving ${busy.done + 1} of ${busy.total}` : `Discarding ${busy.total}`}</span>}
            <Button size="sm" variant="outline" disabled={!picked.length || working} onClick={() => setConfirm({ action: "discard", ids: picked })} data-testid="button-discard-selected-drafts">
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />Discard selected
            </Button>
            <Button size="sm" disabled={!picked.length || working} onClick={() => setConfirm({ action: "approve", ids: picked })} data-testid="button-approve-selected-drafts">
              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />Approve selected
            </Button>
          </div>}
          <ul className="divide-y" data-testid="list-pending-drafts">
            {drafts.map((d, index) => {
              const role = roleLine({ title: d.prospectTitle, companyName: d.prospectCompany });
              const noAddress = lacksChannel({ email: d.prospectEmail, linkedinUrl: d.prospectLinkedinUrl }, d.channel);
              const blocked = d.complianceFlags?.pass === false;
              return <li key={d.id} className="flex items-start gap-3 py-2.5" data-testid={`pending-draft-${d.id}`}>
                {canEdit && <Checkbox className="mt-1" checked={picked.includes(d.id)} disabled={working}
                  onCheckedChange={c => setSelected(s => c ? [...s, d.id] : s.filter(x => x !== d.id))} aria-label={`Select draft for ${d.prospectName}`} />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm"><span className="font-medium">{d.prospectName}</span>{role && <span className="text-xs text-muted-foreground"> · {role}</span>}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {d.channel === "email" ? "Email" : "LinkedIn"}{d.stepNumber > 1 ? ` · step ${d.stepNumber}` : ""} · {d.subject || (d.body ?? "").slice(0, 90) || "(empty draft)"}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {noAddress && <Badge variant="outline" className="border-amber-500/40 text-[10px] text-amber-700 dark:text-amber-400">No {d.channel === "email" ? "email address" : "LinkedIn profile"}, can't approve yet</Badge>}
                    {blocked && <Badge variant="outline" className="border-red-500/40 text-[10px] text-red-600"><AlertTriangle className="mr-1 h-3 w-3" />Compliance blocker</Badge>}
                    {failures[d.id] && <span className="text-xs text-red-600" data-testid={`pending-draft-error-${d.id}`}>{failures[d.id]}</span>}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="outline" className="h-8" disabled={working} onClick={() => onOpenDraft(index)} data-testid={`button-open-draft-${d.id}`}>Open</Button>
                  {canEdit && <Button size="sm" variant="ghost" className="h-8 w-8 p-0" disabled={working} onClick={() => setConfirm({ action: "discard", ids: [d.id] })} aria-label={`Discard draft for ${d.prospectName}`} data-testid={`button-discard-draft-${d.id}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>}
                </div>
              </li>;
            })}
          </ul>
        </>}
      </DialogContent>
    </Dialog>

    <AlertDialog open={!!confirm} onOpenChange={o => { if (!o) setConfirm(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{confirm?.action === "approve" ? "Approve" : "Discard"} {confirm?.ids.length} {confirm?.ids.length === 1 ? "draft" : "drafts"}?</AlertDialogTitle>
          <AlertDialogDescription>
            {confirm?.action === "approve"
              ? "Each email becomes a draft in your Outlook for you to send. LinkedIn messages are sent right away when your LinkedIn connection allows direct messages; otherwise they are marked ready for you to copy and send. Drafts blocked by a missing address, a hold, a sending limit or a compliance issue are left waiting, with the reason shown."
              : "Discarded drafts can't be approved or sent. They stay in each contact's history, and the contact goes back to being ready for a new draft."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => confirm && run(confirm.action, confirm.ids)} data-testid="button-confirm-drafts-action">
            {confirm?.action === "approve" ? "Approve" : "Discard"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
