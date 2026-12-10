/**
 * Lists library assets whose titles end with a website SEO suffix
 * ("… | The Synozur Alliance") and clips the ones the user keeps checked.
 * The entry point only shows when there is something to clean up.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Scissors } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { getTabMarketId } from "@/lib/tabContext";

interface Candidate {
  id: string;
  title: string;
  status: string;
  clipped: string;
  suffix: string;
}

// Under the content-assets key so any asset save refreshes the count.
const QUERY_KEY = ["/api/content-assets", "title-suffixes"];

export function ClipTitleSuffixesButton({ contextSnapshot }: { contextSnapshot: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const { data, isLoading } = useQuery<{ items: Candidate[] }>({
    queryKey: [...QUERY_KEY, contextSnapshot, getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/content-assets/title-suffixes", { credentials: "include" });
      if (!r.ok) return { items: [] };
      return r.json();
    },
  });
  const items = data?.items ?? [];

  // Everything starts checked each time the list opens; the user unticks
  // any title where the ending should stay.
  useEffect(() => {
    if (open) setSelected(new Set(items.map(i => i.id)));
  }, [open, data]);

  const clipMutation = useMutation({
    mutationFn: async () => {
      const payload = items.filter(i => selected.has(i.id)).map(i => ({ id: i.id, title: i.clipped }));
      const r = await fetch("/api/content-assets/clip-titles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ items: payload }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Could not update titles");
      return j as { updated: number; skipped: number };
    },
    onSuccess: ({ updated, skipped }) => {
      qc.invalidateQueries({ queryKey: ["/api/content-assets"] });
      qc.invalidateQueries({ queryKey: QUERY_KEY });
      setOpen(false);
      toast({
        title: `${updated} title${updated === 1 ? "" : "s"} cleaned up`,
        description: skipped > 0 ? `${skipped} skipped because the title changed since the list loaded.` : undefined,
      });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  if (isLoading || items.length === 0) return null;

  const toggle = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allChecked = selected.size === items.length;

  return (
    <>
      <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={() => setOpen(true)} title="Remove website-name endings from asset titles" data-testid="button-clean-up-titles">
        <Scissors className="w-4 h-4" />
        <span className="hidden sm:inline">Clean up titles ({items.length})</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Clean up asset titles</DialogTitle>
            <DialogDescription>
              These titles end with a website name or tagline that repeats in newsletters and posts. Untick any you want to keep as they are.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox checked={allChecked} onCheckedChange={() => setSelected(allChecked ? new Set() : new Set(items.map(i => i.id)))} data-testid="checkbox-clip-all" />
              Select all
            </label>
            <span>{selected.size} of {items.length} selected</span>
          </div>
          <div className="max-h-[55vh] overflow-y-auto divide-y rounded-md border">
            {items.map(item => (
              <label key={item.id} className="flex items-start gap-3 px-3 py-2.5 cursor-pointer hover:bg-muted/40" data-testid={`row-clip-title-${item.id}`}>
                <Checkbox className="mt-0.5" checked={selected.has(item.id)} onCheckedChange={() => toggle(item.id)} data-testid={`checkbox-clip-title-${item.id}`} />
                <div className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{item.clipped}</span>
                  <span className="text-muted-foreground line-through decoration-muted-foreground/60"> {item.suffix}</span>
                  {item.status !== "active" && <Badge variant="outline" className="ml-2 text-[10px]">{item.status}</Badge>}
                </div>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setOpen(false)} data-testid="button-cancel-clip-titles">Cancel</Button>
            <Button onClick={() => clipMutation.mutate()} disabled={selected.size === 0 || clipMutation.isPending} data-testid="button-confirm-clip-titles">
              {clipMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : `Clean up ${selected.size} title${selected.size === 1 ? "" : "s"}`}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
