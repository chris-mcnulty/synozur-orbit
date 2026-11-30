import { useState } from "react";
import { Check, Image as ImageIcon, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export interface ArtworkChoice {
  id: string;
  name: string;
  url: string;
  source?: string;
  details?: string;
}

export function ArtworkChoicePicker({
  label,
  options,
  selectedId,
  onSelect,
  emptyLabel = "No images available",
}: {
  label: string;
  options: ArtworkChoice[];
  selectedId?: string | null;
  onSelect: (id: string) => void;
  emptyLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [inspect, setInspect] = useState<ArtworkChoice | null>(null);
  const selected = options.find((option) => option.id === selectedId);
  return (
    <>
      <Button type="button" variant="outline" className="h-auto min-h-10 w-full justify-start gap-3 py-2 text-left" onClick={() => setOpen(true)}>
        {selected?.url ? <img src={selected.url} alt="" className="h-12 w-16 shrink-0 rounded border bg-muted/30 object-contain" /> : <span className="flex h-12 w-16 shrink-0 items-center justify-center rounded border bg-muted/30"><ImageIcon className="h-5 w-5 text-muted-foreground" /></span>}
        <span className="min-w-0 flex-1">
          <span className="block text-xs text-muted-foreground">{label}</span>
          <span className="block truncate text-sm">{selected ? selected.name : "Choose an image…"}</span>
          {selected && <span className="block truncate font-mono text-[10px] text-muted-foreground">{selected.id}</span>}
        </span>
        <Maximize2 className="h-4 w-4 shrink-0 text-muted-foreground" />
      </Button>
      <Dialog open={open} onOpenChange={(value) => { setOpen(value); if (!value) setInspect(null); }}>
        <DialogContent className="max-w-4xl">
          <DialogHeader><DialogTitle>{inspect ? "Inspect artwork before choosing" : label}</DialogTitle></DialogHeader>
          {inspect ? (
            <div className="space-y-3">
              <div className="flex max-h-[62vh] min-h-48 items-center justify-center rounded-md border bg-muted/20 p-2">
                <img src={inspect.url} alt={inspect.name} className="max-h-[60vh] max-w-full object-contain" />
              </div>
              <div className="space-y-1 text-sm">
                <p className="font-medium">{inspect.name}</p>
                <p className="break-all font-mono text-xs text-muted-foreground">ID {inspect.id}</p>
                <p className="text-xs text-muted-foreground">{inspect.source || "Image"}{inspect.details ? ` · ${inspect.details}` : ""}</p>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setInspect(null)}>Back to images</Button>
                <Button type="button" onClick={() => { onSelect(inspect.id); setInspect(null); setOpen(false); }} className="gap-2">
                  <Check className="h-4 w-4" />Use this image
                </Button>
              </div>
            </div>
          ) : options.length ? (
            <div className="grid max-h-[68vh] gap-3 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {options.map((option) => {
                const isSelected = selectedId === option.id;
                return (
                  <button key={option.id} type="button" className={`overflow-hidden rounded-md border text-left transition-colors hover:border-primary ${isSelected ? "border-primary ring-2 ring-primary/30" : ""}`} onClick={() => setInspect(option)}>
                    <span className="relative flex aspect-video items-center justify-center bg-muted/20 p-2">
                      <img src={option.url} alt={option.name} className="max-h-full max-w-full object-contain" loading="lazy" />
                      {isSelected && <span className="absolute right-2 top-2 rounded bg-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground">Current choice</span>}
                      <span className="absolute bottom-2 right-2 rounded bg-background/90 p-1"><Maximize2 className="h-3.5 w-3.5" /></span>
                    </span>
                    <span className="block space-y-1 p-2">
                      <span className="block truncate text-sm font-medium">{option.name}</span>
                      <span className="block break-all font-mono text-[10px] text-muted-foreground">{option.id}</span>
                      <span className="block truncate text-[10px] text-muted-foreground">{option.source || "Image"}{option.details ? ` · ${option.details}` : ""}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : <p className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">{emptyLabel}</p>}
        </DialogContent>
      </Dialog>
    </>
  );
}
