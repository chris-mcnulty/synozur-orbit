import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

interface Props {
  campaignId: string;
  queryKey: unknown[];
  canEdit: boolean;
  goal: string | null;
  message?: string | null;
  callToAction?: string | null;
  notes?: string | null;
  draftingNotes: string | null;
}

/**
 * Shows what every outreach draft in this campaign already uses, so the seller
 * only says it once, plus editable standing notes for all drafts.
 */
export default function CampaignDraftingBrief({
  campaignId, queryKey, canEdit, goal, message, callToAction, notes, draftingNotes,
}: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(draftingNotes ?? "");
  useEffect(() => setValue(draftingNotes ?? ""), [draftingNotes]);

  const save = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", `/api/sales-outreach/campaigns/${campaignId}`, { draftingNotes: value.trim() || null });
      return res.json();
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKey, updated);
      toast({ title: "Drafting notes saved", description: "Every new draft in this campaign will use them." });
    },
    onError: (err: unknown) => toast({ title: "Could not save notes", description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });

  const known = [
    { label: "Goal", value: goal },
    { label: "Key message", value: message },
    { label: "Ask", value: callToAction },
    { label: "Campaign notes", value: notes },
  ].filter((row) => row.value?.trim());
  const dirty = value.trim() !== (draftingNotes ?? "").trim();

  return (
    <Card data-testid="card-drafting-brief">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base"><FileText className="h-4 w-4" />What every draft already knows</CardTitle>
        <CardDescription>
          Orbit uses this for every person in the campaign. You don't need to repeat it when drafting. For each person, add only what's specific to them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {known.length > 0 ? (
          <dl className="grid gap-2 text-sm sm:grid-cols-[8rem_1fr]">
            {known.map((row) => (
              <div key={row.label} className="contents">
                <dt className="font-medium text-muted-foreground">{row.label}</dt>
                <dd className="whitespace-pre-wrap">{row.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">No goal or message saved yet. Use Edit campaign configuration or Update from a brief to add them once.</p>
        )}
        <div className="space-y-1.5">
          <label htmlFor="campaign-drafting-notes" className="text-sm font-medium">Notes for every draft</label>
          <p className="text-xs text-muted-foreground">Facts and direction you'd otherwise repeat, such as "I'm in New York Tuesday to Thursday next week and want 30-minute coffee meetings." Answers you choose to keep from "Clarify before drafting" are added here.</p>
          <Textarea
            id="campaign-drafting-notes"
            value={value}
            rows={4}
            maxLength={6000}
            disabled={!canEdit || save.isPending}
            onChange={(e) => setValue(e.target.value.slice(0, 6000))}
            data-testid="input-drafting-notes"
          />
          {canEdit && (
            <div className="flex justify-end">
              <Button size="sm" onClick={() => save.mutate()} disabled={!dirty || save.isPending} data-testid="button-save-drafting-notes">
                {save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save notes
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
