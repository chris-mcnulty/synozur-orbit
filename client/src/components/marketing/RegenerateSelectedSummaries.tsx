import { useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";

const selectionKey = (ids: string[]) => JSON.stringify([...new Set(ids)].sort());

export function RegenerateSelectedSummaries({ assetIds, selectionContext }: {
  assetIds: string[];
  selectionContext: string;
}) {
  const context = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  const [confirmation, setConfirmation] = useState<{ assetIds: string[]; context: string } | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const regenerate = async () => {
    if (pendingRef.current || !confirmation) return;
    const request = confirmation;
    if (request.context !== getTabContextSnapshot() || selectionContext !== request.context ||
      selectionKey(request.assetIds) !== selectionKey(assetIds)) {
      setConfirmation(null);
      toast({ title: "Selection changed", description: "Review the assets in this workspace and confirm again.", variant: "destructive" });
      return;
    }
    pendingRef.current = true;
    setPending(true);
    try {
      const response = await fetch("/api/content-assets/generate-summaries", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assetIds: request.assetIds }),
      });
      const result = await response.json();
      if (getTabContextSnapshot() !== request.context) return;
      if (!response.ok) throw new Error(result.error || "Could not queue AI summaries.");
      setConfirmation(null);
      queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
      toast(result.queued > 0 ? {
        title: "AI summaries queued",
        description: `${result.queued} selected assets queued. This runs in the background; refresh the library later to see the updated summaries.`,
      } : {
        title: "No summaries queued",
        description: "The selected assets were not found in this workspace. Refresh the library and select them again.",
      });
    } catch (error) {
      if (getTabContextSnapshot() === request.context) {
        toast({ title: "Summaries not queued", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  return <>
    <Button
      size="sm"
      variant="outline"
      disabled={pending || !assetIds.length || assetIds.length > 1000 || selectionContext !== context}
      onClick={() => setConfirmation({ assetIds: [...new Set(assetIds)], context: getTabContextSnapshot() })}
      data-testid="button-regenerate-selected-summaries"
    >
      {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
      Regenerate AI summaries
    </Button>
    <AlertDialog open={!!confirmation && confirmation.context === context} onOpenChange={open => { if (!open && !pendingRef.current) setConfirmation(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Regenerate selected AI summaries?</AlertDialogTitle>
          <AlertDialogDescription>
            Replace the AI summaries for {confirmation?.assetIds.length ?? 0} selected assets, including selections on other pages.
            Only AI summaries will change. Descriptions, titles, images, links and tags stay unchanged.
            New summaries use the current generation rules and the assets’ existing source content.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={event => { event.preventDefault(); void regenerate(); }}>
            {pending ? "Queueing…" : "Regenerate summaries"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
