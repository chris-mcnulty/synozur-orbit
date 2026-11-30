import { useEffect, useMemo, useState } from "react";
import { Check, Maximize2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { OptimizedThumbnail } from "@/components/ui/optimized-thumbnail";

export interface VisualAssetBrowserItem {
  id: string;
  name: string;
  url: string;
  source?: string;
  details?: string;
  categoryName?: string | null;
  createdAt?: string | null;
}

interface VisualAssetBrowserProps {
  options: VisualAssetBrowserItem[];
  selectedId?: string | null;
  pageSize?: number;
  pinnedIds?: ReadonlySet<string>;
  pinnedScope?: boolean;
  emptyLabel?: string;
  thumbnailFit?: "cover" | "contain";
  selectAfterInspect?: boolean;
  onSelect?: (asset: VisualAssetBrowserItem) => void;
  onItemClick?: (asset: VisualAssetBrowserItem) => void;
  onInspect?: (asset: VisualAssetBrowserItem) => void;
  testIdPrefix?: string;
  currentChoiceLabel?: string;
}

function formatDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
}

export function VisualAssetBrowser({
  options: assets,
  selectedId,
  pageSize = 12,
  pinnedIds,
  pinnedScope = false,
  emptyLabel = "No image assets available.",
  thumbnailFit = "cover",
  selectAfterInspect = false,
  onSelect,
  onItemClick,
  onInspect,
  testIdPrefix = "visual-asset",
  currentChoiceLabel = "Current choice",
}: VisualAssetBrowserProps) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(!pinnedScope);
  const [inspected, setInspected] = useState<VisualAssetBrowserItem | null>(null);
  const sourceSignature = useMemo(
    () => assets.map((asset) => JSON.stringify(asset)).join("\u0001"),
    [assets],
  );
  const pinnedSignature = pinnedIds ? Array.from(pinnedIds).sort().join("\u0001") : "";
  const available = useMemo(() => assets.filter((asset) => !!asset.url), [assets]);
  const pinnedAssets = useMemo(
    () => pinnedIds ? available.filter((asset) => pinnedIds.has(asset.id)) : [],
    [available, pinnedIds],
  );
  const usePinned = pinnedScope && !showAll && pinnedAssets.length > 0;
  const scopedAssets = usePinned ? pinnedAssets : available;
  const categories = useMemo(
    () => Array.from(new Set(scopedAssets.map((asset) => asset.categoryName).filter((name): name is string => !!name))).sort((a, b) => a.localeCompare(b)),
    [scopedAssets],
  );
  const validCategory = category === "all" || categories.includes(category) ? category : "all";
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return scopedAssets.filter((asset) => {
      const matchesCategory = validCategory === "all" || asset.categoryName === validCategory;
      const matchesSearch = !query || `${asset.name} ${asset.id} ${asset.categoryName ?? ""} ${asset.source ?? ""}`.toLocaleLowerCase().includes(query);
      return matchesCategory && matchesSearch;
    });
  }, [scopedAssets, validCategory, search]);
  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(filtered.length / safePageSize));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(safePage * safePageSize, (safePage + 1) * safePageSize);

  useEffect(() => {
    setInspected(null);
    setPage(0);
    setCategory("all");
    setShowAll(!pinnedScope);
  }, [sourceSignature, pinnedSignature, pinnedScope]);

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  useEffect(() => {
    if (category !== validCategory) setCategory(validCategory);
  }, [category, validCategory]);

  const inspectAsset = (asset: VisualAssetBrowserItem) => {
    if (selectAfterInspect) {
      setInspected(asset);
    } else {
      onInspect?.(asset);
    }
  };

  if (inspected) {
    const currentAsset = assets.find((asset) => asset.id === inspected.id && asset.url === inspected.url);
    return (
      <div className="space-y-3">
        <div className="flex max-h-[62vh] min-h-48 items-center justify-center overflow-hidden rounded-md border bg-muted/20 p-2">
          <img src={inspected.url} alt={inspected.name} className="max-h-[60vh] max-w-full object-contain" />
        </div>
        <div className="space-y-1 text-sm">
          <p className="font-medium">{inspected.name}</p>
          <p className="break-all font-mono text-xs text-muted-foreground">ID {inspected.id}</p>
          <p className="text-xs text-muted-foreground">
            {inspected.source || "Image"}{inspected.categoryName ? ` · ${inspected.categoryName}` : ""}
            {inspected.details ? ` · ${inspected.details}` : ""}
            {inspected.createdAt ? ` · ${formatDate(inspected.createdAt)}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setInspected(null)}>Back to images</Button>
          <Button
            type="button"
            className="gap-2"
            disabled={!currentAsset}
            onClick={() => {
              if (!currentAsset) return;
              onSelect?.(currentAsset);
              setInspected(null);
            }}
          >
            <Check className="h-4 w-4" />Use this image
          </Button>
        </div>
      </div>
    );
  }

  if (!available.length) {
    return <p className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">{emptyLabel}</p>;
  }

  return (
    <div className="space-y-3">
      {pinnedScope && pinnedAssets.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {usePinned ? `${pinnedAssets.length} pinned to this campaign` : `All ${available.length} brand assets`}
          </span>
          <button
            type="button"
            className="shrink-0 text-xs text-primary hover:underline"
            onClick={() => {
              setShowAll((value) => !value);
              setPage(0);
              setCategory("all");
            }}
            data-testid="button-picker-show-all-brand"
          >
            {usePinned ? `Show all ${available.length}` : "Show campaign only"}
          </button>
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(0); }}
            placeholder="Search artwork by name or ID"
            aria-label="Search visual assets"
            className="h-8 pl-8 text-xs"
            data-testid={`${testIdPrefix}-search`}
          />
        </label>
        {categories.length > 0 && (
          <Select value={validCategory} onValueChange={(value) => { setCategory(value); setPage(0); }}>
            <SelectTrigger className="h-8 text-xs sm:w-52" data-testid={pinnedScope ? "select-picker-category" : `${testIdPrefix}-category`}>
              <SelectValue placeholder="All categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories ({scopedAssets.length})</SelectItem>
              {categories.map((name) => (
                <SelectItem key={name} value={name}>
                  {name} ({scopedAssets.filter((asset) => asset.categoryName === name).length})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {!filtered.length ? (
        <p className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">No artwork matches these filters.</p>
      ) : (
        <div className="max-h-[60vh] overflow-y-auto overscroll-contain pr-1">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {pageItems.map((asset) => {
              const isSelected = selectedId === asset.id;
              const isPinned = !!pinnedIds?.has(asset.id);
              return (
                <div
                  key={asset.id}
                  className={`min-w-0 overflow-hidden rounded-lg border p-2 transition-colors ${isSelected ? "border-primary ring-2 ring-primary/30" : isPinned ? "ring-1 ring-primary/30" : ""}`}
                >
                  <button
                    type="button"
                    className="block w-full min-w-0 text-left"
                    onClick={() => {
                      if (selectAfterInspect) setInspected(asset);
                      else onItemClick?.(asset);
                    }}
                    data-testid={testIdPrefix === "brand-asset" ? `button-brand-asset-${asset.id}` : `${testIdPrefix}-item-${asset.id}`}
                  >
                    <OptimizedThumbnail
                      src={asset.url}
                      alt={asset.name}
                      containerClassName="aspect-video w-full rounded"
                      className={thumbnailFit === "contain" ? "object-contain p-2" : "object-cover"}
                    />
                    <span className="mt-1 block truncate text-xs font-medium">{asset.name}</span>
                    <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                      {asset.source || "Image"}{asset.categoryName ? ` · ${asset.categoryName}` : asset.source === "Brand asset" ? " · Uncategorized" : ""}
                      {asset.details ? ` · ${asset.details}` : ""}
                      {asset.createdAt ? ` · ${formatDate(asset.createdAt)}` : ""}
                    </span>
                    <span className="block break-all font-mono text-[10px] text-muted-foreground">ID {asset.id}</span>
                    {isSelected && <span className="mt-1 block text-[10px] font-semibold text-primary">{currentChoiceLabel}</span>}
                  </button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="mt-1 h-7 w-full gap-1 text-xs"
                    onClick={() => inspectAsset(asset)}
                    aria-label={`Inspect full-size: ${asset.name} · ID ${asset.id}`}
                    data-testid={`${testIdPrefix}-inspect-${asset.id}`}
                  >
                    <Maximize2 className="h-3.5 w-3.5" />Inspect full-size
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-1">
          <Button
            variant="outline"
            size="sm"
            disabled={safePage === 0}
            onClick={() => setPage((value) => Math.max(0, value - 1))}
            data-testid={pinnedScope ? "button-picker-prev" : `${testIdPrefix}-prev`}
          >
            Previous
          </Button>
          <span className="text-xs text-muted-foreground">Page {safePage + 1} of {totalPages}</span>
          <Button
            variant="outline"
            size="sm"
            disabled={safePage >= totalPages - 1}
            onClick={() => setPage((value) => Math.min(totalPages - 1, value + 1))}
            data-testid={pinnedScope ? "button-picker-next" : `${testIdPrefix}-next`}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
