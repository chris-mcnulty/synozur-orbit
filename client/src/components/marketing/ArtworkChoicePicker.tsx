import { useMemo, useState } from "react";
import { Image as ImageIcon, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VisualAssetBrowser, type VisualAssetBrowserItem } from "@/components/marketing/VisualAssetBrowser";

export type ArtworkChoice = VisualAssetBrowserItem;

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
  const selected = options.find((option) => option.id === selectedId);
  const sourceSignature = useMemo(
    () => options.map((option) => JSON.stringify(option)).join("\u0001"),
    [options],
  );

  return (
    <>
      <Button type="button" variant="outline" className="h-auto min-h-10 w-full justify-start gap-3 py-2 text-left" onClick={() => setOpen(true)}>
        {selected?.url
          ? <img src={selected.url} alt="" className="h-12 w-16 shrink-0 rounded border bg-muted/30 object-contain" />
          : <span className="flex h-12 w-16 shrink-0 items-center justify-center rounded border bg-muted/30"><ImageIcon className="h-5 w-5 text-muted-foreground" /></span>}
        <span className="min-w-0 flex-1">
          <span className="block text-xs text-muted-foreground">{label}</span>
          <span className="block truncate text-sm">{selected ? selected.name : "Choose an image…"}</span>
          {selected && <span className="block truncate font-mono text-[10px] text-muted-foreground">{selected.id}</span>}
        </span>
        <Maximize2 className="h-4 w-4 shrink-0 text-muted-foreground" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl">
          <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
          <VisualAssetBrowser
            key={sourceSignature}
            options={options}
            selectedId={selectedId}
            emptyLabel={emptyLabel}
            thumbnailFit="contain"
            selectAfterInspect
            testIdPrefix="artwork-choice"
            onSelect={(asset) => {
              if (!options.some((option) => option.id === asset.id && option.url === asset.url)) return;
              onSelect(asset.id);
              setOpen(false);
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
