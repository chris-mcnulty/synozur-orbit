import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, ChevronsUpDown, LayoutTemplate, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { ArtworkChoicePicker, type ArtworkChoice } from "@/components/marketing/ArtworkChoicePicker";
import { getContactManagementScope as getTabContextSnapshot } from "@/lib/contact-management-request";
import {
  MAX_EMAIL_BLOCKS, MAX_FEATURED_ITEMS, MAX_GALLERY_IMAGES, cloneBlocksWithNewIds, defaultFeaturedButtonLabel,
  type EmailBlock, type FeaturedBlock, type FeaturedItem, type GalleryBlock, type GalleryImage, type HeadingBlock,
} from "@shared/email-blocks";

interface BlockOptions {
  images: Array<{ id: string; name: string; url: string; categoryName?: string | null; createdAt?: string | null }>;
  assets: Array<{ id: string; title: string; url: string | null; assetType: string; leadImageUrl?: string | null; summary?: string | null }>;
}
interface BlockTemplate { id: string; name: string; blocks: EmailBlock[]; updatedAt: string }

const newId = () => crypto.randomUUID();
const BLOCK_LABELS: Record<EmailBlock["type"], string> = {
  heading: "Heading",
  gallery: "Image gallery",
  featured: "Featured items",
};

/** Same-scope JSON request; refuses to run or apply results after a tab context switch. */
async function scopedJson(url: string, method: string, body?: unknown) {
  const context = getTabContextSnapshot();
  const response = await fetch(url, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (getTabContextSnapshot() !== context) throw new Error("Workspace context changed. This action was cancelled.");
  if (!response.ok) throw new Error(result.error || "Request failed.");
  return result;
}

function AssetCombobox({ assets, value, onChange, testId }: {
  assets: BlockOptions["assets"];
  value?: string | null;
  onChange: (id: string) => void;
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = assets.find(a => a.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="h-8 w-full justify-between text-xs font-normal" data-testid={testId}>
          <span className="truncate">{selected ? selected.title : "Choose a digital asset…"}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[360px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search digital assets…" className="text-xs" />
          <CommandList>
            <CommandEmpty>No digital assets with a URL found.</CommandEmpty>
            <CommandGroup>
              {assets.map(a => (
                <CommandItem key={a.id} value={`${a.title} ${a.id}`} onSelect={() => { onChange(a.id); setOpen(false); }} className="text-xs">
                  <Check className={`mr-2 h-3.5 w-3.5 ${a.id === value ? "opacity-100" : "opacity-0"}`} />
                  <span className="truncate">{a.title}</span>
                  <span className="ml-auto pl-2 text-[10px] text-muted-foreground">{a.assetType.replace(/_/g, " ")}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function UnavailableNote({ children }: { children: string }) {
  return <p className="text-[11px] text-amber-700 dark:text-amber-400">{children}</p>;
}

/**
 * Editor for reusable email content blocks (heading, image gallery, featured
 * items) plus named block templates. Blocks are rendered server-side with
 * Orbit's fixed layouts after the main message and before the sign-off.
 */
export function EmailBlocksEditor({ blocks, onChange, enabled }: {
  blocks: EmailBlock[];
  onChange: (blocks: EmailBlock[]) => void;
  enabled: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [saveOpen, setSaveOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<BlockTemplate | null>(null);
  const [pendingOverwrite, setPendingOverwrite] = useState<BlockTemplate | null>(null);

  const { data: options } = useQuery<BlockOptions>({ queryKey: ["/api/email/block-options"], enabled });
  const { data: templates = [] } = useQuery<BlockTemplate[]>({ queryKey: ["/api/email/block-templates"], enabled });

  const imageChoices: ArtworkChoice[] = useMemo(
    () => (options?.images ?? []).map(i => ({ id: i.id, name: i.name, url: i.url, categoryName: i.categoryName, createdAt: i.createdAt })),
    [options],
  );
  const imageIds = useMemo(() => new Set(imageChoices.map(i => i.id)), [imageChoices]);
  const assetsById = useMemo(() => new Map((options?.assets ?? []).map(a => [a.id, a])), [options]);

  const update = (id: string, patch: (b: EmailBlock) => EmailBlock) => onChange(blocks.map(b => (b.id === id ? patch(b) : b)));
  const move = (index: number, delta: number) => {
    const next = [...blocks];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    onChange(next);
  };
  const add = (type: EmailBlock["type"]) => {
    if (blocks.length >= MAX_EMAIL_BLOCKS) return;
    const block: EmailBlock = type === "heading"
      ? { id: newId(), type, text: "", intro: null }
      : type === "gallery"
        ? { id: newId(), type, title: null, columns: 3, images: [] }
        : { id: newId(), type, title: null, layout: "list", items: [] };
    onChange([...blocks, block]);
  };

  const invalidateTemplates = () => queryClient.invalidateQueries({ queryKey: ["/api/email/block-templates"] });
  const saveTemplate = useMutation({
    mutationFn: (name: string) => scopedJson("/api/email/block-templates", "POST", { name, blocks }),
    onSuccess: () => { setSaveOpen(false); setTemplateName(""); invalidateTemplates(); toast({ title: "Template saved" }); },
    onError: (e: Error) => toast({ title: "Could not save template", description: e.message, variant: "destructive" }),
  });
  const renameTemplate = useMutation({
    mutationFn: (t: { id: string; name: string }) => scopedJson(`/api/email/block-templates/${t.id}`, "PATCH", { name: t.name }),
    onSuccess: () => { setRenaming(null); invalidateTemplates(); },
    onError: (e: Error) => toast({ title: "Could not rename template", description: e.message, variant: "destructive" }),
  });
  const overwriteTemplate = useMutation({
    mutationFn: (t: { id: string; blocks: EmailBlock[] }) => scopedJson(`/api/email/block-templates/${t.id}/blocks`, "PUT", { blocks: t.blocks }),
    onSuccess: () => { invalidateTemplates(); toast({ title: "Template updated" }); },
    onError: (e: Error) => toast({ title: "Could not update template", description: e.message, variant: "destructive" }),
  });
  const deleteTemplate = useMutation({
    mutationFn: (id: string) => scopedJson(`/api/email/block-templates/${id}`, "DELETE"),
    onSuccess: () => invalidateTemplates(),
    onError: (e: Error) => toast({ title: "Could not delete template", description: e.message, variant: "destructive" }),
  });
  const insertTemplate = (t: BlockTemplate) => {
    const room = MAX_EMAIL_BLOCKS - blocks.length;
    const inserted = cloneBlocksWithNewIds(t.blocks, newId).slice(0, Math.max(0, room));
    onChange([...blocks, ...inserted]);
    if (inserted.length < t.blocks.length) {
      toast({ title: "Some blocks were not added", description: `An email can have up to ${MAX_EMAIL_BLOCKS} blocks.` });
    }
  };

  const renderHeading = (b: HeadingBlock) => (
    <div className="space-y-1.5">
      <Input className="h-8 text-xs" placeholder="Heading text" value={b.text} maxLength={160}
        onChange={e => update(b.id, x => ({ ...(x as HeadingBlock), text: e.target.value }))} data-testid={`input-block-heading-${b.id}`} />
      <Textarea className="text-xs min-h-[48px]" placeholder="Intro line (optional)" value={b.intro ?? ""} maxLength={400}
        onChange={e => update(b.id, x => ({ ...(x as HeadingBlock), intro: e.target.value }))} data-testid={`input-block-intro-${b.id}`} />
    </div>
  );

  const renderGallery = (b: GalleryBlock) => {
    const setImages = (images: GalleryImage[]) => update(b.id, x => ({ ...(x as GalleryBlock), images }));
    return (
      <div className="space-y-2">
        <div className="flex gap-2">
          <Input className="h-8 text-xs" placeholder="Gallery title (optional)" value={b.title ?? ""} maxLength={160}
            onChange={e => update(b.id, x => ({ ...(x as GalleryBlock), title: e.target.value }))} data-testid={`input-block-gallery-title-${b.id}`} />
          <Select value={String(b.columns)} onValueChange={v => update(b.id, x => ({ ...(x as GalleryBlock), columns: v === "2" ? 2 : 3 }))}>
            <SelectTrigger className="h-8 w-40 text-xs" data-testid={`select-block-gallery-columns-${b.id}`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="2">2 per row</SelectItem>
              <SelectItem value="3">3 per row</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {b.images.map((im, i) => (
          <div key={`${im.brandAssetId}-${i}`} className="space-y-1.5 rounded border p-2">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <ArtworkChoicePicker label={`Image ${i + 1}`} options={imageChoices} selectedId={im.brandAssetId}
                  onSelect={id => setImages(b.images.map((x, j) => (j === i ? { ...x, brandAssetId: id } : x)))} />
              </div>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Remove image"
                onClick={() => setImages(b.images.filter((_, j) => j !== i))} data-testid={`button-remove-gallery-image-${b.id}-${i}`}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
            {options && !imageIds.has(im.brandAssetId) && <UnavailableNote>This image is no longer available and will be left out.</UnavailableNote>}
            <div className="grid gap-1.5 sm:grid-cols-2">
              <Input className="h-7 text-xs" placeholder="Caption (optional)" value={im.caption ?? ""} maxLength={160}
                onChange={e => setImages(b.images.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)))} />
              <Input className="h-7 text-xs" placeholder="Link URL (optional)" value={im.linkUrl ?? ""}
                onChange={e => setImages(b.images.map((x, j) => (j === i ? { ...x, linkUrl: e.target.value } : x)))} />
            </div>
          </div>
        ))}
        {b.images.length < MAX_GALLERY_IMAGES && (
          <ArtworkChoicePicker key={b.images.length} label={b.images.length ? "Add another image" : "Add an image"} options={imageChoices}
            selectedId={null} emptyLabel="No images in Visual/Brand Assets yet."
            onSelect={id => setImages([...b.images, { brandAssetId: id, caption: null, linkUrl: null }])} />
        )}
      </div>
    );
  };

  const renderFeatured = (b: FeaturedBlock) => {
    const setItems = (items: FeaturedItem[]) => update(b.id, x => ({ ...(x as FeaturedBlock), items }));
    const patchItem = (i: number, patch: Partial<FeaturedItem>) => setItems(b.items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    return (
      <div className="space-y-2">
        <div className="flex gap-2">
          <Input className="h-8 text-xs" placeholder="Section title (optional)" value={b.title ?? ""} maxLength={160}
            onChange={e => update(b.id, x => ({ ...(x as FeaturedBlock), title: e.target.value }))} data-testid={`input-block-featured-title-${b.id}`} />
          <Select value={b.layout} onValueChange={v => update(b.id, x => ({ ...(x as FeaturedBlock), layout: v === "grid" ? "grid" : "list" }))}>
            <SelectTrigger className="h-8 w-40 text-xs" data-testid={`select-block-featured-layout-${b.id}`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="list">One per row</SelectItem>
              <SelectItem value="grid">2-column grid</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {b.items.map((it, i) => {
          const asset = assetsById.get(it.contentAssetId);
          return (
            <div key={`${it.contentAssetId}-${i}`} className="space-y-1.5 rounded border p-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <AssetCombobox assets={options?.assets ?? []} value={it.contentAssetId} onChange={id => patchItem(i, { contentAssetId: id })}
                    testId={`select-featured-asset-${b.id}-${i}`} />
                </div>
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Remove item"
                  onClick={() => setItems(b.items.filter((_, j) => j !== i))} data-testid={`button-remove-featured-item-${b.id}-${i}`}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
              {options && !asset && <UnavailableNote>This item is no longer available (archived, deleted, or missing a URL) and will be left out.</UnavailableNote>}
              <div className="grid gap-1.5 sm:grid-cols-2">
                <Input className="h-7 text-xs" placeholder={asset ? `Title: ${asset.title}` : "Title override"} value={it.title ?? ""} maxLength={160}
                  onChange={e => patchItem(i, { title: e.target.value })} />
                <Input className="h-7 text-xs" placeholder={`Button: ${asset ? defaultFeaturedButtonLabel(asset) : "Learn more"}`} value={it.buttonLabel ?? ""} maxLength={40}
                  onChange={e => patchItem(i, { buttonLabel: e.target.value })} />
              </div>
              <Textarea className="text-xs min-h-[44px]" placeholder={asset?.summary ? `Description: ${asset.summary.slice(0, 120)}…` : "Description override (optional)"}
                value={it.description ?? ""} maxLength={600} onChange={e => patchItem(i, { description: e.target.value })} />
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <ArtworkChoicePicker label={it.imageBrandAssetId ? "Card image" : "Card image (using the asset's own image)"} options={imageChoices}
                    selectedId={it.imageBrandAssetId ?? null} onSelect={id => patchItem(i, { imageBrandAssetId: id })} />
                </div>
                {it.imageBrandAssetId && (
                  <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => patchItem(i, { imageBrandAssetId: null })}>
                    Use asset image
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {b.items.length < MAX_FEATURED_ITEMS && (
          <AssetCombobox assets={(options?.assets ?? []).filter(a => !b.items.some(it => it.contentAssetId === a.id))} value={null}
            onChange={id => setItems([...b.items, { contentAssetId: id, title: null, description: null, imageBrandAssetId: null, buttonLabel: null }])}
            testId={`select-featured-add-${b.id}`} />
        )}
      </div>
    );
  };

  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Label className="text-xs font-semibold">Content blocks</Label>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Headings, image galleries and featured items appear after the sections above and before the general information.
          </p>
        </div>
        <div className="flex gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-7 text-xs" data-testid="button-block-templates">
                <LayoutTemplate className="mr-1 h-3.5 w-3.5" /> Templates
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="text-xs">Insert template</DropdownMenuLabel>
              {templates.length === 0 && <DropdownMenuItem disabled className="text-xs">No saved templates yet</DropdownMenuItem>}
              {templates.map(t => (
                <DropdownMenuItem key={t.id} className="text-xs" onSelect={() => insertTemplate(t)} data-testid={`menu-insert-template-${t.id}`}>
                  {t.name}
                  <span className="ml-auto text-[10px] text-muted-foreground">{t.blocks.length}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-xs" disabled={!blocks.length} onSelect={() => setSaveOpen(true)} data-testid="menu-save-template">
                Save these blocks as a template…
              </DropdownMenuItem>
              {blocks.length > 0 && templates.length > 0 ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="text-xs" data-testid="menu-update-template">
                    Update a template with these blocks
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-52">
                    {templates.map(t => (
                      <DropdownMenuItem key={t.id} className="text-xs" disabled={overwriteTemplate.isPending}
                        onSelect={() => setPendingOverwrite(t)} data-testid={`menu-update-template-${t.id}`}>
                        {t.name}
                        <span className="ml-auto text-[10px] text-muted-foreground">{t.blocks.length}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : (
                <DropdownMenuItem className="text-xs" disabled data-testid="menu-update-template">
                  Update a template with these blocks
                </DropdownMenuItem>
              )}
              <DropdownMenuItem className="text-xs" disabled={!templates.length} onSelect={() => setManageOpen(true)} data-testid="menu-manage-templates">
                Manage templates…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-7 text-xs" disabled={blocks.length >= MAX_EMAIL_BLOCKS} data-testid="button-add-block">
                <Plus className="mr-1 h-3.5 w-3.5" /> Add block
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(Object.keys(BLOCK_LABELS) as EmailBlock["type"][]).map(type => (
                <DropdownMenuItem key={type} className="text-xs" onSelect={() => add(type)} data-testid={`menu-add-block-${type}`}>
                  {BLOCK_LABELS[type]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {blocks.map((b, index) => (
        <div key={b.id} className="space-y-2 rounded-md border p-2.5" data-testid={`block-${b.type}-${b.id}`}>
          <div className="flex items-center gap-1">
            <Badge variant="outline" className="text-[10px]">{BLOCK_LABELS[b.type]}</Badge>
            <span className="flex-1" />
            <Button type="button" variant="ghost" size="icon" className="h-6 w-6" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)}>
              <ArrowUp className="h-3.5 w-3.5" />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="h-6 w-6" aria-label="Move down" disabled={index === blocks.length - 1} onClick={() => move(index, 1)}>
              <ArrowDown className="h-3.5 w-3.5" />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="h-6 w-6" aria-label="Remove block" onClick={() => onChange(blocks.filter(x => x.id !== b.id))} data-testid={`button-remove-block-${b.id}`}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
          {b.type === "heading" && renderHeading(b)}
          {b.type === "gallery" && renderGallery(b)}
          {b.type === "featured" && renderFeatured(b)}
        </div>
      ))}

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Save blocks as a template</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">Saves the block layout and selected assets. Inserting it later re-uses the current version of each asset.</p>
          <Input placeholder="Template name" value={templateName} maxLength={80} onChange={e => setTemplateName(e.target.value)} data-testid="input-template-name" />
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button size="sm" disabled={!templateName.trim() || saveTemplate.isPending} onClick={() => saveTemplate.mutate(templateName.trim())} data-testid="button-confirm-save-template">
              {saveTemplate.isPending ? "Saving..." : "Save template"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={manageOpen} onOpenChange={o => { setManageOpen(o); if (!o) setRenaming(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Block templates</DialogTitle></DialogHeader>
          <div className="space-y-1.5">
            {templates.length === 0 && <p className="text-xs text-muted-foreground">No saved templates.</p>}
            {templates.map(t => (
              <div key={t.id} className="flex items-center gap-2 rounded border px-2 py-1.5" data-testid={`row-template-${t.id}`}>
                {renaming?.id === t.id ? (
                  <>
                    <Input className="h-7 text-xs" value={renaming.name} maxLength={80} autoFocus onChange={e => setRenaming({ id: t.id, name: e.target.value })} />
                    <Button size="sm" className="h-7 text-xs" disabled={!renaming.name.trim() || renameTemplate.isPending}
                      onClick={() => renameTemplate.mutate({ id: t.id, name: renaming.name.trim() })}>Save</Button>
                    <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setRenaming(null)}>Cancel</Button>
                  </>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate text-sm">{t.name}</span>
                    <span className="text-[10px] text-muted-foreground">{t.blocks.length} block{t.blocks.length === 1 ? "" : "s"}</span>
                    <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setRenaming({ id: t.id, name: t.name })} data-testid={`button-rename-template-${t.id}`}>Rename</Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Delete template" disabled={deleteTemplate.isPending}
                      onClick={() => setPendingDelete(t)}
                      data-testid={`button-delete-template-${t.id}`}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </>
                )}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!pendingOverwrite} onOpenChange={o => { if (!o) setPendingOverwrite(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Update “{pendingOverwrite?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              The template's {pendingOverwrite?.blocks.length ?? 0} saved block{pendingOverwrite?.blocks.length === 1 ? "" : "s"} will be replaced with the {blocks.length} block{blocks.length === 1 ? "" : "s"} in this email. Emails that already use the old blocks are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={!blocks.length}
              onClick={() => { if (pendingOverwrite && blocks.length) overwriteTemplate.mutate({ id: pendingOverwrite.id, blocks }); setPendingOverwrite(null); }}
              data-testid="button-confirm-update-template">
              Update template
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!pendingDelete} onOpenChange={o => { if (!o) setPendingDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{pendingDelete?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>Emails that already use these blocks are not affected.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (pendingDelete) deleteTemplate.mutate(pendingDelete.id); setPendingDelete(null); }} data-testid="button-confirm-delete-template">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
