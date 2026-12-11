import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";

interface MarketsData {
  markets: Array<{ id: string; name: string; status?: string }>;
  activeMarketId: string | null;
}

export default function CampaignMoveMarketDialog({ open, onOpenChange, campaignId, campaignName, campaignMarketId }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaignId: string;
  campaignName: string;
  campaignMarketId: string | null | undefined;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; blockers: string[] } | null>(null);
  const { data } = useQuery<MarketsData>({
    queryKey: ["/api/markets"],
    queryFn: async () => {
      const response = await fetch("/api/markets", { credentials: "include" });
      if (!response.ok) throw new Error("Failed to load markets");
      return response.json();
    },
    enabled: open,
  });
  useEffect(() => { if (!open) { setTarget(""); setError(null); } }, [open]);
  const choices = (data?.markets ?? []).filter((m) => m.id !== campaignMarketId && (!m.status || m.status === "active"));
  const current = data?.markets?.find((m) => m.id === campaignMarketId);
  const targetName = choices.find((m) => m.id === target)?.name;

  async function move() {
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/sales-outreach/campaigns/${campaignId}/move-market`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ marketId: target }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError({ message: body.error || "Could not move the campaign.", blockers: body.blockers ?? [] }); return; }
      await queryClient.invalidateQueries();
      toast({ title: `Moved to ${body.marketName}`, description: `${body.movedContacts} contact${body.movedContacts === 1 ? "" : "s"} moved with the campaign.` });
      onOpenChange(false);
    } catch {
      setError({ message: "Could not move the campaign. Nothing was changed. Please retry.", blockers: [] });
    } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Move campaign to another market</DialogTitle>
          <DialogDescription>
            "{campaignName}" is in {current ? <strong>{current.name}</strong> : "its current market"}. Its contacts and draft history move with it. Contact records and past correspondence are shared across markets and stay as they are.
          </DialogDescription>
        </DialogHeader>
        {choices.length === 0 ? (
          <p className="text-sm text-muted-foreground">There are no other active markets to move this campaign to.</p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="move-market-target">Move to</Label>
            <Select value={target} onValueChange={(v) => { setTarget(v); setError(null); }}>
              <SelectTrigger id="move-market-target" data-testid="select-move-market"><SelectValue placeholder="Choose a market" /></SelectTrigger>
              <SelectContent>{choices.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}</SelectContent>
            </Select>
            {targetName && <p className="text-xs text-muted-foreground">After the move, switch to {targetName} to work on this campaign's contacts.</p>}
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            <p>{error.message}</p>
            {error.blockers.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs">{error.blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!target || busy} onClick={move} data-testid="button-confirm-move-market">
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{targetName ? `Move to ${targetName}` : "Move"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
