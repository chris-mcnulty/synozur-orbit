import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import { OptimizedThumbnail, thumbnailUrl } from "@/components/ui/optimized-thumbnail";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getTabMarketId, getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { PaginationFooter, type PaginatedEnvelope, usePersistedPageSize } from "@/components/ui/pagination-footer";
import {
  Library, Plus, Search, ExternalLink, Trash2, Lock, Globe, Loader2, AlertTriangle,
  ImageIcon, Sparkles, Tag, Filter, Settings, ChevronDown, X, Megaphone,
  Download, Upload, LayoutGrid, List, RefreshCw, Mail, Package, Link, FileText,
  Archive, RotateCcw, Share2, CheckCircle, XCircle, AlertCircle, Calendar, FileDown, Pencil, Zap
} from "lucide-react";
import { useLocation } from "wouter";
import { useToast } from "@/hooks/use-toast";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuCheckboxItem, DropdownMenuTrigger,
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import {
  Collapsible, CollapsibleContent, CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { exportContentAssetsToCSV, parseCSV } from "@/lib/csv-export";
import { ContentTableSkeleton, ContentCardGridSkeleton } from "@/components/ui/skeletons";
import { RepurposeDialog } from "@/components/marketing/RepurposeDialog";
import { WebsitePublishDialog } from "@/components/marketing/WebsitePublishDialog";
import WebsiteMcpImportDialog from "@/components/marketing/WebsiteMcpImportDialog";
import { itemDeepLinkHref } from "@/lib/marketing-deep-links";
import { CatalogBatchImportDialog } from "@/components/marketing/CatalogBatchImportDialog";
import { SeoTitleSuffixHint } from "@/components/marketing/SeoTitleSuffixHint";
import { ClipTitleSuffixesButton } from "@/components/marketing/ClipTitleSuffixesDialog";
import { RegenerateSelectedSummaries } from "@/components/marketing/RegenerateSelectedSummaries";
import { DraftWritingPerspectiveControl, useGenerationWritingPerspective } from "@/components/marketing/writing-perspective";
import { selectionForContext, toggleSelectedId } from "@/components/marketing/catalog-selection";

interface ContentAsset {
  id: string;
  title: string;
  description?: string;
  url?: string;
  content?: string;
  aiSummary?: string;
  leadImageUrl?: string;
  extractionStatus?: string;
  fileType?: string;
  categoryId?: string;
  productIds?: string[];
  assetType?: string;
  solutionAreaIds?: string[];
  tags?: { seasons?: string[]; locations?: string[]; topics?: string[] };
  status: string;
  capturedViaExtension: boolean;
  repurposedFromAssetId?: string | null;
  assetDate?: string | null;
  isExternal?: boolean;
  websitePostId?: string | null;
  websitePostSlug?: string | null;
  createdAt: string;
  postCount?: number;
}

interface SolutionArea {
  id: string;
  name: string;
  color?: string;
}

interface Category {
  id: string;
  name: string;
}

interface Product {
  id: string;
  name: string;
  isBaseline: boolean;
}

interface ExtractionResult {
  title: string;
  description: string;
  content: string;
  leadImageUrl: string | null;
  aiSummary: string | null;
  siteName: string | null;
  extractionWarning?: boolean;
}

const SEASON_OPTIONS = [
  "Spring", "Summer", "Fall", "Winter", "Q1", "Q2", "Q3", "Q4",
  "Holiday", "Back to School", "Year End",
];

const TOPIC_OPTIONS = [
  "Modern Workplace", "Digital Transformation", "Cloud", "Security",
  "AI & Machine Learning", "Collaboration", "Productivity", "Remote Work",
  "Sustainability", "Innovation", "Leadership", "Customer Success",
];

const ASSET_TYPE_LABELS: Record<string, string> = {
  workshop: "Workshop",
  case_study: "Case Study",
  app: "App",
  model: "Model",
  blog_post: "Blog Post",
  whitepaper: "Whitepaper",
  video: "Video",
  other: "Other",
  landing_page: "Landing page",
};

export default function ContentLibraryPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"added" | "date">("added");
  const [assetTypeFilter, setAssetTypeFilter] = useState<string>("all");
  const [solutionAreaFilter, setSolutionAreaFilter] = useState<string>("all");
  const [statusTab, setStatusTab] = useState<string>("active");
  const [viewMode, setViewMode] = useState<"cards" | "table">("table");
  const [manageCategoriesOpen, setManageCategoriesOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [detailAsset, setDetailAsset] = useState<ContentAsset | null>(null);
  const summaryWritingPerspective = useGenerationWritingPerspective(detailAsset?.id ?? "no-asset");
  const [repurposeTarget, setRepurposeTarget] = useState<{ id: string; title?: string } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    title: "", description: "", url: "", content: "", leadImageUrl: "",
    categoryId: "", productIds: [] as string[],
    tags: { seasons: [] as string[], locations: [] as string[], topics: [] as string[] },
    aiSummary: "", assetType: "other", solutionAreaIds: [] as string[],
    assetDate: "", isExternal: false,
  });
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [bulkGenerating, setBulkGenerating] = useState(false);
  const [bulkQueuedCount, setBulkQueuedCount] = useState(0);
  const importFileRef = useRef<HTMLInputElement>(null);
  const leadImageUploadRef = useRef<HTMLInputElement>(null);
  const activeEditAssetIdRef = useRef<string | null>(null);
  const [showBrandImagePicker, setShowBrandImagePicker] = useState(false);
  const [uploadingLeadImage, setUploadingLeadImage] = useState(false);
  const [downloadingDocx, setDownloadingDocx] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(true);
  const [pendingScrollToPosts, setPendingScrollToPosts] = useState(false);
  const [catalogImportOpen, setCatalogImportOpen] = useState(false);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [topicFilter, setTopicFilter] = useState<string[]>([]);
  const [tagMatch, setTagMatch] = useState<"any" | "all">("any");
  const [groupBy, setGroupBy] = useState<"none" | "category" | "topic">("none");
  const [newTopic, setNewTopic] = useState("");
  const [bulkTopicAdd, setBulkTopicAdd] = useState("");
  const [bulkTopicRemove, setBulkTopicRemove] = useState("");
  const contextSnapshot = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  const selectionContextRef = useRef(contextSnapshot);
  const formContextRef = useRef(contextSnapshot);
  const postsAnchorRef = useRef<HTMLDivElement | null>(null);

  const [urlInput, setUrlInput] = useState("");
  const [extractionResult, setExtractionResult] = useState<ExtractionResult | null>(null);
  const [formStep, setFormStep] = useState<"url" | "review">("url");
  const [duplicateAsset, setDuplicateAsset] = useState<ContentAsset | null>(null);

  const normalizeUrl = (u: string) => {
    try {
      const url = new URL(u.trim().toLowerCase());
      return url.origin + url.pathname.replace(/\/+$/, "");
    } catch { return u.trim().toLowerCase().replace(/\/+$/, ""); }
  };

  const checkDuplicateUrl = (url: string): ContentAsset | null => {
    if (!url.trim()) return null;
    const norm = normalizeUrl(url);
    return assets.find(a => a.url && normalizeUrl(a.url) === norm) || null;
  };

  const [form, setForm] = useState({
    title: "", description: "", url: "", content: "", aiSummary: "",
    leadImageUrl: "", categoryId: "", productIds: [] as string[],
    tags: { seasons: [] as string[], locations: [] as string[], topics: [] as string[] },
    assetType: "other", solutionAreaIds: [] as string[],
  });

  const resetForm = () => {
    setForm({
      title: "", description: "", url: "", content: "", aiSummary: "",
      leadImageUrl: "", categoryId: "", productIds: [],
      tags: { seasons: [], locations: [], topics: [] },
      assetType: "other", solutionAreaIds: [],
    });
    setUrlInput("");
    setExtractionResult(null);
    setFormStep("url");
  };

  const { data: tenantInfo } = useQuery<{ features?: Record<string, boolean> }>({
    queryKey: ["/api/tenant/info"],
    queryFn: async () => {
      const r = await fetch("/api/tenant/info", { credentials: "include" });
      return r.ok ? r.json() : {};
    },
  });

  const isAllowed = useFeatureFlag("contentLibrary");

  const [assetPage, setAssetPage] = useState(1);
  const [ASSETS_PAGE_SIZE, setAssetsPageSize] = usePersistedPageSize("content-library");
  const debouncedAssetSearch = useDebouncedValue(search, 300);

  useEffect(() => {
    setAssetPage(1);
  }, [debouncedAssetSearch, statusTab, ASSETS_PAGE_SIZE, categoryFilter, sourceFilter, assetTypeFilter, solutionAreaFilter, sortBy, topicFilter, tagMatch]);
  useEffect(() => {
    setGeneratingSummary(false);
  }, [detailAsset?.id]);
  useEffect(() => {
    const previousContext = selectionContextRef.current;
    setSelectedAssetIds(ids => selectionForContext(ids, previousContext, contextSnapshot));
    selectionContextRef.current = contextSnapshot;
    if (previousContext !== contextSnapshot) {
      formContextRef.current = contextSnapshot;
      setAddOpen(false);
      setEditOpen(false);
      setDetailAsset(null);
      setGeneratingSummary(false);
      activeEditAssetIdRef.current = null;
      setCatalogImportOpen(false);
      resetForm();
    }
  }, [contextSnapshot]);

  const serverStatusParam = statusTab === "archived" ? "archived" : undefined;
  const serverCategoryParam = categoryFilter === "all" ? undefined : categoryFilter;
  const serverSourceParam = sourceFilter === "all" ? undefined : sourceFilter;
  const serverAssetTypeParam = assetTypeFilter === "all" ? undefined : assetTypeFilter;
  const serverSolutionAreaParam = solutionAreaFilter === "all" ? undefined : solutionAreaFilter;

  const { data: assetsPage, isLoading, isError, refetch } = useQuery<PaginatedEnvelope<ContentAsset>>({
    queryKey: [
      "/api/content-assets",
      contextSnapshot,
      getTabMarketId(),
      "paginated",
      { page: assetPage, pageSize: ASSETS_PAGE_SIZE, q: debouncedAssetSearch, status: serverStatusParam, categoryId: serverCategoryParam, source: serverSourceParam, assetType: serverAssetTypeParam, solutionAreaId: serverSolutionAreaParam, sort: sortBy, topics: topicFilter, tagMatch },
    ],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(assetPage), pageSize: String(ASSETS_PAGE_SIZE) });
      if (debouncedAssetSearch) params.set("q", debouncedAssetSearch);
      if (serverStatusParam) params.set("status", serverStatusParam);
      if (serverCategoryParam) params.set("categoryId", serverCategoryParam);
      if (serverSourceParam) params.set("source", serverSourceParam);
      if (serverAssetTypeParam) params.set("assetType", serverAssetTypeParam);
      if (serverSolutionAreaParam) params.set("solutionAreaId", serverSolutionAreaParam);
      if (topicFilter.length) params.set("topics", JSON.stringify(topicFilter));
      if (topicFilter.length) params.set("tagMatch", tagMatch);
      if (sortBy === "date") params.set("sort", "date");
      const r = await fetch(`/api/content-assets?${params.toString()}`, { credentials: "include" });
      if (!r.ok) return { items: [], total: 0, hasMore: false, page: assetPage, pageSize: ASSETS_PAGE_SIZE };
      return r.json();
    },
    enabled: isAllowed,
    placeholderData: (prev) => prev,
  });

  const assets: ContentAsset[] = assetsPage?.items ?? [];
  const assetsTotal = assetsPage?.total ?? 0;
  const assetsHasMore = assetsPage?.hasMore ?? false;

  const { data: topicTags = [] } = useQuery<string[]>({
    queryKey: ["/api/content-topic-tags", contextSnapshot, getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/content-topic-tags", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
  });
  const createTopicTag = useMutation({
    mutationFn: async (name: string) => {
      const startedInContext = getTabContextSnapshot();
      if (startedInContext !== contextSnapshot || startedInContext !== formContextRef.current) throw new Error("Workspace changed. Create the topic in the selected workspace.");
      const r = await fetch("/api/content-topic-tags", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      if (startedInContext !== getTabContextSnapshot()) throw new Error("Workspace changed. The topic response was discarded.");
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Could not create topic");
      return r.json();
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/content-topic-tags"] }); setNewTopic(""); },
    onError: (e: Error) => toast({ title: "Topic not saved", description: e.message, variant: "destructive" }),
  });
  const bulkTopics = useMutation({
    mutationFn: async () => {
      const startedInContext = getTabContextSnapshot();
      if (startedInContext !== contextSnapshot || startedInContext !== selectionContextRef.current) throw new Error("Workspace changed. Select assets again in the current workspace.");
      const r = await fetch("/api/content-assets/bulk-topics", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetIds: selectedAssetIds, add: bulkTopicAdd.split(",").map(v => v.trim()).filter(Boolean), remove: bulkTopicRemove.split(",").map(v => v.trim()).filter(Boolean) }) });
      if (startedInContext !== getTabContextSnapshot()) throw new Error("Workspace changed. This bulk update was discarded.");
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Bulk topic update failed");
      return r.json() as Promise<{ updated: number }>;
    },
    onSuccess: data => { setSelectedAssetIds([]); setBulkTopicAdd(""); setBulkTopicRemove(""); queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] }); queryClient.invalidateQueries({ queryKey: ["/api/content-topic-tags"] }); toast({ title: "Topics updated", description: `${data.updated} selected assets updated. Other tag dimensions were kept.` }); },
    onError: (e: Error) => toast({ title: "Topics not updated", description: e.message, variant: "destructive" }),
  });
  const toggleSelectedAsset = (assetId: string) => {
    selectionContextRef.current = getTabContextSnapshot();
    setSelectedAssetIds(ids => toggleSelectedId(ids, assetId));
  };

  const { data: categories = [] } = useQuery<Category[]>({
    queryKey: ["/api/content-categories", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/content-categories", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  const { data: marketProducts = [] } = useQuery<Product[]>({
    queryKey: ["/api/marketing/products", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/marketing/products", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  const { data: solutionAreas = [] } = useQuery<SolutionArea[]>({
    queryKey: ["/api/solution-areas", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/solution-areas", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  interface BrandAsset { id: string; name: string; fileUrl: string | null; url: string | null; fileType: string | null; categoryId?: string | null; }
  interface BrandAssetCategory { id: string; name: string; }
  const { data: brandAssets = [] } = useQuery<BrandAsset[]>({
    queryKey: ["/api/brand-assets", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/brand-assets", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed && showBrandImagePicker,
  });
  const { data: brandAssetCategories = [] } = useQuery<BrandAssetCategory[]>({
    queryKey: ["/api/brand-asset-categories", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/brand-asset-categories", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed && showBrandImagePicker,
  });
  const [brandPickerCategory, setBrandPickerCategory] = useState<string>("all");
  const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"]);
  const brandImages = brandAssets.filter(ba => {
    const url = ba.fileUrl || ba.url || "";
    const ft = (ba.fileType ?? "").toLowerCase();
    // Extract the file extension from the URL path before any CDN transform
    // suffix (e.g. Wix: "~mv2.jpeg/v1/fill/w_5472,h_…" → "jpeg").
    const urlExt = (() => {
      const path = url.split("?")[0];             // drop query string
      const filename = path.split("/").find(seg => /\.[a-z]{2,5}($|\/)/i.test(seg)) ?? "";
      return filename.split(".").pop()?.toLowerCase() ?? "";
    })();
    // Accept: MIME like "image/jpeg", bare "image" (stored by Wix import),
    // a bare extension ("jpg", "png" …), or a recognised extension in the URL.
    const isImage =
      ft.startsWith("image/") ||
      ft === "image" ||
      IMAGE_EXTS.has(ft) ||
      IMAGE_EXTS.has(urlExt);
    if (!isImage) return false;
    if (brandPickerCategory !== "all" && ba.categoryId !== brandPickerCategory) return false;
    return true;
  });

  const [importDialogOpen, setImportDialogOpen] = useState(false);

  const { data: suggestions = [] } = useQuery<any[]>({
    queryKey: ["/api/suggested-content-assets", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/suggested-content-assets", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  const dismissSuggestion = useMutation({
    mutationFn: async (id: string) => {
      await fetch(`/api/suggested-content-assets/${id}/dismiss`, { method: "POST", credentials: "include" });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/suggested-content-assets"] }),
  });

  const dismissAllSuggestions = useMutation({
    mutationFn: async () => {
      await fetch("/api/suggested-content-assets/dismiss-all", { method: "POST", credentials: "include" });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/suggested-content-assets"] }),
  });

  const handleAcceptSuggestion = (suggestion: any) => {
    setUrlInput(suggestion.url);
    setForm(f => ({ ...f, title: suggestion.title, url: suggestion.url }));
    setAddOpen(true);
    extractMutation.mutate(suggestion.url);
    dismissSuggestion.mutate(suggestion.id);
  };

  useEffect(() => {
    if (isAllowed && categories.length === 0) {
      fetch("/api/content-categories/seed-defaults", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
      }).then(r => {
        if (r.ok) queryClient.invalidateQueries({ queryKey: ["/api/content-categories"] });
      });
    }
  }, [isAllowed, categories.length]);

  const extractMutation = useMutation({
    mutationFn: async (url: string) => {
      const r = await fetch("/api/content-assets/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ url }),
      });
      if (!r.ok) throw new Error((await r.json()).error);
      return r.json() as Promise<ExtractionResult>;
    },
    onSuccess: (result) => {
      setExtractionResult(result);
      setForm(f => ({
        ...f,
        title: result.title || f.title,
        description: result.description || f.description,
        url: urlInput,
        content: result.content || f.content,
        aiSummary: result.aiSummary || "",
        leadImageUrl: result.leadImageUrl || "",
      }));
      setFormStep("review");
    },
    onError: (err: Error) => toast({ title: "Extraction failed", description: err.message, variant: "destructive" }),
  });

  const createMutation = useMutation({
    mutationFn: async (data: typeof form) => {
      const startedInContext = getTabContextSnapshot();
      if (startedInContext !== contextSnapshot || startedInContext !== formContextRef.current) throw new Error("Workspace changed. Reopen the asset form in the selected workspace.");
      const r = await fetch("/api/content-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...data,
          extractionStatus: extractionResult ? "extracted" : "manual",
          tags: data.tags,
          productIds: data.productIds.length ? data.productIds : null,
          assetType: data.assetType || "other",
          solutionAreaIds: data.solutionAreaIds.length ? data.solutionAreaIds : null,
        }),
      });
      if (!r.ok) throw new Error((await r.json()).error);
      const created = await r.json();
      if (startedInContext !== getTabContextSnapshot()) throw new Error("Workspace changed while saving. The previous workspace response was discarded.");
      return created;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
      setAddOpen(false);
      resetForm();
      toast({ title: "Content asset added" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/content-assets/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({ error: "Delete failed" }));
        throw new Error(err.error);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
      toast({ title: "Content asset archived" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const restoreMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/content-assets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status: "active" }),
      });
      if (!r.ok) throw new Error("Restore failed");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
      toast({ title: "Content asset restored" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const permanentDeleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/content-assets/${id}?permanent=true`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({ error: "Delete failed" }));
        throw new Error(err.error);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
      toast({ title: "Content asset permanently deleted" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const editMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: typeof editForm }) => {
      const startedInContext = getTabContextSnapshot();
      if (startedInContext !== contextSnapshot || startedInContext !== formContextRef.current) throw new Error("Workspace changed. Reopen the asset in the selected workspace.");
      const r = await fetch(`/api/content-assets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: data.title,
          description: data.description,
          url: data.url || null,
          content: data.content || null,
          leadImageUrl: data.leadImageUrl || null,
          categoryId: data.categoryId || null,
          productIds: data.productIds.length ? data.productIds : null,
          tags: data.tags,
          aiSummary: data.aiSummary || null,
          assetType: data.assetType || "other",
          solutionAreaIds: data.solutionAreaIds.length ? data.solutionAreaIds : null,
          assetDate: data.assetDate ? new Date(data.assetDate).toISOString() : null,
          isExternal: data.isExternal,
        }),
      });
      if (!r.ok) throw new Error((await r.json()).error);
      const updated = await r.json();
      if (startedInContext !== getTabContextSnapshot()) throw new Error("Workspace changed while saving. The previous workspace response was discarded.");
      return updated;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
      setEditOpen(false);
      toast({ title: "Asset updated" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // Synozur website (www) — push the asset as a blog draft via the per-tenant
  // MCP connection. Button only shows when the website is connected.
  const { data: websiteStatus } = useQuery<{ connected: boolean }>({
    queryKey: ["/api/integrations/website/status"],
    queryFn: async () => {
      const r = await fetch("/api/integrations/website/status", { credentials: "include" });
      return r.ok ? r.json() : { connected: false };
    },
  });
  const websiteConnected = !!websiteStatus?.connected;
  const [websitePublishOpen, setWebsitePublishOpen] = useState(false);

  const { data: referencingEmails = [] } = useQuery<{ id: string; subject: string; platform: string | null; label: string | null; createdAt: string }[]>({
    queryKey: ["/api/content-assets", getTabMarketId(), detailAsset?.id, "emails"],
    queryFn: async () => {
      const r = await fetch(`/api/content-assets/${detailAsset!.id}/emails`, { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: !!detailAsset,
  });

  type ReferencingPost = {
    id: string;
    content: string;
    platform: string;
    status: string;
    publishedAt: string | null;
    publishError: string | null;
    scheduledDate: string | null;
    deliveryMode: string | null;
    campaignId: string | null;
    createdAt: string;
  };

  const { data: referencingPosts = [] } = useQuery<ReferencingPost[]>({
    queryKey: ["/api/content-assets", getTabMarketId(), detailAsset?.id, "posts"],
    queryFn: async () => {
      const r = await fetch(`/api/content-assets/${detailAsset!.id}/posts`, { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: !!detailAsset,
  });

  useEffect(() => {
    if (!pendingScrollToPosts || referencingPosts.length === 0) return;
    const timer = setTimeout(() => {
      postsAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      setPendingScrollToPosts(false);
    }, 100);
    return () => clearTimeout(timer);
  }, [pendingScrollToPosts, referencingPosts.length]);

  function getReferencingPostStage(post: ReferencingPost) {
    if (post.publishedAt || post.status === "published")
      return { label: "Posted", cls: "bg-green-600 text-white border-green-600", Icon: CheckCircle };
    if (post.status === "rejected")
      return { label: "Rejected", cls: "text-orange-600 border-orange-300", Icon: XCircle };
    if (post.status === "publish_failed" || post.publishError)
      return { label: "Failed", cls: "text-red-600 border-red-300", Icon: AlertCircle };
    if (post.status === "exported" || post.status === "scheduled_external")
      return { label: "Exported", cls: "text-blue-600 border-blue-300", Icon: FileDown };
    if (post.status === "approved") {
      if (!post.scheduledDate)
        return { label: "Approved", cls: "text-amber-600 border-amber-300", Icon: Calendar };
      if (post.deliveryMode === "csv")
        return { label: "Approved", cls: "text-sky-600 border-sky-300", Icon: FileDown };
      return { label: "Scheduled", cls: "text-emerald-600 border-emerald-300", Icon: Zap };
    }
    return { label: "Draft", cls: "text-muted-foreground border-muted-foreground/40", Icon: Pencil };
  }

  const downloadDocx = async (asset: ContentAsset) => {
    if (detailAsset && (editForm.title !== detailAsset.title || (editForm.content || "") !== (detailAsset.content || ""))) {
      toast({ title: "Save first", description: "Save your changes, then download so the document matches.", variant: "destructive" });
      return;
    }
    if (!asset.content?.trim()) {
      toast({ title: "Nothing to export", description: "This asset has no written content yet.", variant: "destructive" });
      return;
    }
    setDownloadingDocx(true);
    try {
      const res = await fetch(`/api/content-assets/${asset.id}/download/docx`, {
        credentials: "include",
      });
      if (!res.ok) {
        let msg = "Failed to download Word document";
        try { msg = (await res.json()).error || msg; } catch {}
        throw new Error(msg);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safe = (asset.title || "Content_Draft").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Content_Draft";
      a.download = `${safe}_${new Date().toISOString().split("T")[0]}.docx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast({ title: "Downloaded", description: "Branded Word document saved." });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Failed to download Word document", variant: "destructive" });
    } finally {
      setDownloadingDocx(false);
    }
  };

  const openEditDialog = (asset: ContentAsset, opts?: { scrollToPosts?: boolean }) => {
    activeEditAssetIdRef.current = asset.id;
    setEditForm({
      title: asset.title,
      description: asset.description || "",
      url: asset.url || "",
      content: asset.content || "",
      leadImageUrl: asset.leadImageUrl || "",
      categoryId: asset.categoryId || "",
      productIds: asset.productIds || [],
      tags: {
        seasons: asset.tags?.seasons || [],
        locations: asset.tags?.locations || [],
        topics: asset.tags?.topics || [],
      },
      aiSummary: asset.aiSummary || "",
      assetType: asset.assetType || "other",
      solutionAreaIds: asset.solutionAreaIds || [],
      assetDate: asset.assetDate ? asset.assetDate.slice(0, 10) : "",
      isExternal: !!asset.isExternal,
    });
    setDetailAsset(asset);
    setPendingScrollToPosts(!!opts?.scrollToPosts);
    setEditOpen(true);
  };

  const uploadLeadImageOverride = async (file: File) => {
    if (!detailAsset) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: "Choose an image file", variant: "destructive" });
      return;
    }
    setUploadingLeadImage(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const uploadRes = await fetch("/api/integrations/website/upload-media", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      if (!uploadRes.ok) {
        throw new Error((await uploadRes.json().catch(() => ({}))).error || "Image upload failed");
      }
      const uploaded = await uploadRes.json() as { url: string };
      const saveRes = await fetch(`/api/content-assets/${detailAsset.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ leadImageUrl: uploaded.url }),
      });
      if (!saveRes.ok) {
        throw new Error((await saveRes.json().catch(() => ({}))).error || "Could not save replacement image");
      }
      const updated = await saveRes.json() as ContentAsset;
      if (activeEditAssetIdRef.current === detailAsset.id) {
        setEditForm(f => ({ ...f, leadImageUrl: uploaded.url }));
        setDetailAsset(updated);
      }
      queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/content-assets", detailAsset.id, "posts"] });
      toast({
        title: "Replacement image saved",
        description: "Unpublished social posts using the old asset image were updated too.",
      });
    } catch (err) {
      toast({
        title: "Upload failed",
        description: err instanceof Error ? err.message : "Could not upload the replacement image.",
        variant: "destructive",
      });
    } finally {
      setUploadingLeadImage(false);
    }
  };

  useEffect(() => {
    if (!isAllowed) return;
    const assetId = new URLSearchParams(window.location.search).get("asset");
    if (!assetId) return;
    fetch(`/api/content-assets/${assetId}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((asset: ContentAsset | null) => {
        if (asset) openEditDialog(asset);
      })
      .finally(() => {
        const url = new URL(window.location.href);
        url.searchParams.delete("asset");
        window.history.replaceState({}, "", url.pathname + url.search);
      });
  }, [isAllowed]);

  const toggleEditTag = (type: "seasons" | "locations" | "topics", value: string) => {
    setEditForm(f => ({
      ...f,
      tags: {
        ...f.tags,
        [type]: f.tags[type].includes(value)
          ? f.tags[type].filter(v => v !== value)
          : [...f.tags[type], value],
      },
    }));
  };

  const toggleEditProduct = (productId: string) => {
    setEditForm(f => ({
      ...f,
      productIds: f.productIds.includes(productId)
        ? f.productIds.filter(id => id !== productId)
        : [...f.productIds, productId],
    }));
  };

  const handleBulkGenerateSummaries = async () => {
    setBulkGenerating(true);
    setBulkQueuedCount(0);
    try {
      const r = await fetch("/api/content-assets/generate-summaries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({}),
      });
      if (!r.ok) {
        const data = await r.json();
        throw new Error(data.error || "Failed to start bulk generation");
      }
      const data = await r.json();
      if (data.queued) {
        setBulkQueuedCount(data.queued);
        toast({ title: "Generating summaries", description: `${data.queued} assets queued for AI summary generation. This will run in the background — refresh the page in a few minutes to see results.` });
        setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
          setBulkGenerating(false);
        }, 10000);
      } else {
        toast({ title: "All done", description: "All active assets already have AI summaries." });
        setBulkGenerating(false);
      }
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
      setBulkGenerating(false);
    }
  };

  const handleRegenerateAllSummaries = async () => {
    if (!assets?.length) return;
    setBulkGenerating(true);
    setBulkQueuedCount(0);
    try {
      const allIds = assets.map((a) => a.id);
      const r = await fetch("/api/content-assets/generate-summaries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ assetIds: allIds }),
      });
      if (!r.ok) {
        const data = await r.json();
        throw new Error(data.error || "Failed to start regeneration");
      }
      const data = await r.json();
      if (data.queued) {
        setBulkQueuedCount(data.queued);
        toast({ title: "Regenerating all summaries", description: `${data.queued} assets queued for AI summary regeneration. This will run in the background — refresh the page in a few minutes to see results.` });
        setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
          setBulkGenerating(false);
        }, 15000);
      } else {
        toast({ title: "No assets", description: "No content assets found to regenerate." });
        setBulkGenerating(false);
      }
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
      setBulkGenerating(false);
    }
  };

  const handleGenerateSummary = async () => {
    if (!detailAsset) return;
    const actionContext = contextSnapshot;
    const assetId = detailAsset.id;
    const writingPerspective = summaryWritingPerspective.value;
    const isCurrentAction = () =>
      getTabContextSnapshot() === actionContext && activeEditAssetIdRef.current === assetId;
    if (!isCurrentAction()) return;
    setGeneratingSummary(true);
    try {
      const r = await fetch(`/api/content-assets/${assetId}/generate-summary`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ writingPerspective }),
      });
      if (!r.ok) {
        const data = await r.json().catch(() => ({}));
        if (!isCurrentAction()) return;
        throw new Error(data.error || "Failed to generate summary");
      }
      const data = await r.json();
      if (!isCurrentAction()) return;
      setEditForm(f => ({ ...f, aiSummary: data.aiSummary }));
      queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
      toast({ title: "AI summary generated" });
    } catch (err: any) {
      if (isCurrentAction()) {
        toast({ title: "Error", description: err.message, variant: "destructive" });
      }
    } finally {
      if (isCurrentAction()) setGeneratingSummary(false);
    }
  };

  const saveLeadImageMutation = useMutation({
    mutationFn: async ({ assetId, name }: { assetId: string; name: string }) => {
      const r = await fetch(`/api/content-assets/${assetId}/save-lead-image`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name }),
      });
      if (!r.ok) throw new Error((await r.json()).error);
      return r.json();
    },
    onSuccess: () => {
      toast({ title: "Image saved to Visual/Brand Assets" });
      queryClient.invalidateQueries({ queryKey: ["/api/brand-assets"] });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const createCategoryMutation = useMutation({
    mutationFn: async (name: string) => {
      const r = await fetch("/api/content-categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name }),
      });
      if (!r.ok) throw new Error((await r.json()).error);
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/content-categories"] });
      setNewCategoryName("");
      toast({ title: "Category added" });
    },
  });

  const deleteCategoryMutation = useMutation({
    mutationFn: async (id: string) => {
      await fetch(`/api/content-categories/${id}`, { method: "DELETE", credentials: "include" });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/content-categories"] }),
  });

  // Search, status, category, and source are all applied server-side.
  const filtered = assets;

  const groupedByCategory = () => {
    const groups: Record<string, ContentAsset[]> = {};
    for (const asset of filtered) {
      const catName = categoryName(asset.categoryId) || "Uncategorized";
      if (!groups[catName]) groups[catName] = [];
      groups[catName].push(asset);
    }
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  };
  const groupedByTopic = () => {
    const groups: Record<string, ContentAsset[]> = {};
    for (const asset of filtered) {
      const labels = asset.tags?.topics?.length ? asset.tags.topics : ["Untagged"];
      for (const label of labels) (groups[label] ??= []).push(asset);
    }
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  };

  const categoryName = (id?: string) => categories.find(c => c.id === id)?.name;
  const productName = (id: string) => marketProducts.find(p => p.id === id)?.name;

  const toggleTag = (type: "seasons" | "locations" | "topics", value: string) => {
    setForm(f => ({
      ...f,
      tags: {
        ...f.tags,
        [type]: f.tags[type].includes(value)
          ? f.tags[type].filter(v => v !== value)
          : [...f.tags[type], value],
      },
    }));
  };

  const toggleProduct = (productId: string) => {
    setForm(f => ({
      ...f,
      productIds: f.productIds.includes(productId)
        ? f.productIds.filter(id => id !== productId)
        : [...f.productIds, productId],
    }));
  };

  const handleExportCSV = async () => {
    let allAssets: ContentAsset[] = [];
    try {
      const params = new URLSearchParams();
      if (statusTab === "archived") params.set("status", "archived");
      const url = "/api/content-assets" + (params.toString() ? `?${params.toString()}` : "");
      const r = await fetch(url, { credentials: "include" });
      if (!r.ok) throw new Error("fetch failed");
      allAssets = await r.json();
    } catch {
      toast({ title: "Export failed", description: "Could not fetch assets.", variant: "destructive" });
      return;
    }
    const rows = allAssets.map(a => ({
      title: a.title,
      description: a.description || "",
      url: a.url || "",
      category: categoryName(a.categoryId) || "",
      status: a.status,
      fileType: a.fileType || "",
      createdDate: new Date(a.createdAt).toLocaleDateString(),
    }));
    exportContentAssetsToCSV(rows, "content-library");
    toast({ title: "CSV exported", description: `${rows.length} assets exported.` });
  };

  const handleImportCSV = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const rows = parseCSV(text);
    if (rows.length === 0) {
      toast({ title: "Import failed", description: "No valid rows found in CSV.", variant: "destructive" });
      return;
    }

    let imported = 0;
    let failed = 0;
    const neededCategories = new Set<string>();
    for (const row of rows) {
      const catName = (row["Category"] || "").trim();
      if (catName && !categories.find(c => c.name.toLowerCase() === catName.toLowerCase())) {
        neededCategories.add(catName);
      }
    }

    const createdCategoryMap: Record<string, string> = {};
    for (const catName of neededCategories) {
      try {
        const r = await fetch("/api/content-categories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ name: catName }),
        });
        if (r.ok) {
          const cat = await r.json();
          createdCategoryMap[catName.toLowerCase()] = cat.id;
        }
      } catch {}
    }

    if (neededCategories.size > 0) {
      await queryClient.invalidateQueries({ queryKey: ["/api/content-categories"] });
    }

    for (const row of rows) {
      const title = row["Title"] || "";
      if (!title.trim()) { failed++; continue; }
      const catName = (row["Category"] || "").trim();
      const matchedCategory = categories.find(c => c.name.toLowerCase() === catName.toLowerCase());
      const categoryId = matchedCategory?.id || createdCategoryMap[catName.toLowerCase()] || null;

      const activeRaw = row["ACTIVE"] || row["Active"] || "";
      let status = "active";
      if (row["Status"]) {
        status = row["Status"].toLowerCase() === "archived" ? "archived" : "active";
      } else if (activeRaw) {
        status = activeRaw.toUpperCase() === "FALSE" ? "archived" : "active";
      }

      const imageUrl = row["Image URL"] || row["Image Url"] || "";

      try {
        const r = await fetch("/api/content-assets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            title,
            description: row["Description"] || "",
            url: row["URL"] || row["Url"] || "",
            categoryId,
            fileType: (row["File Type"] || "").toLowerCase() || undefined,
            status,
            leadImageUrl: imageUrl || undefined,
            extractionStatus: row["Captured"] || imageUrl ? "captured" : "manual",
          }),
        });
        if (r.ok) imported++; else failed++;
      } catch { failed++; }
    }

    queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
    queryClient.invalidateQueries({ queryKey: ["/api/content-categories"] });
    const catNote = neededCategories.size > 0 ? ` ${neededCategories.size} new categories created.` : "";
    toast({
      title: "Import complete",
      description: `${imported} assets imported${failed > 0 ? `, ${failed} failed` : ""}.${catNote}`,
    });
    if (importFileRef.current) importFileRef.current.value = "";
  };

  const renderAssetCard = (asset: ContentAsset) => (
    <Card
      key={asset.id}
      className="group cursor-pointer hover:border-primary/40 transition-colors"
      onClick={() => openEditDialog(asset)}
      data-testid={`card-content-asset-${asset.id}`}
    >
      {asset.leadImageUrl && (
        <OptimizedThumbnail
          src={asset.leadImageUrl}
          containerClassName="rounded-t-lg rounded-b-none"
        />
      )}
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <input aria-label={`Select ${asset.title}`} type="checkbox" checked={selectedAssetIds.includes(asset.id)} onClick={e => e.stopPropagation()} onChange={() => toggleSelectedAsset(asset.id)} className="mt-1 accent-primary" />
            <CardTitle className="text-base leading-tight">{asset.title}</CardTitle>
          </div>
          {asset.status === "archived" ? (
            <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0 h-7 w-7 text-green-500 hover:text-green-600"
                onClick={e => { e.stopPropagation(); restoreMutation.mutate(asset.id); }}
                title="Restore"
                data-testid={`button-restore-${asset.id}`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0 h-7 w-7 text-destructive hover:text-destructive"
                onClick={e => { e.stopPropagation(); if (window.confirm("Permanently delete this asset? This cannot be undone.")) permanentDeleteMutation.mutate(asset.id); }}
                title="Permanently delete"
                data-testid={`button-perm-delete-${asset.id}`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="icon"
              className="opacity-0 group-hover:opacity-100 shrink-0 h-7 w-7"
              onClick={e => { e.stopPropagation(); deleteMutation.mutate(asset.id); }}
              title="Archive"
              data-testid={`button-archive-${asset.id}`}
            >
              <Archive className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 mt-1">
          {asset.assetDate && (
            <Badge variant="outline" className="text-xs" data-testid={`badge-asset-date-${asset.id}`}>
              <Calendar className="w-2.5 h-2.5 mr-0.5" />
              {new Date(asset.assetDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
            </Badge>
          )}
          {asset.capturedViaExtension && <Badge variant="secondary" className="text-xs">Captured</Badge>}
          {asset.extractionStatus === "extracted" && <Badge variant="secondary" className="text-xs"><Sparkles className="w-2.5 h-2.5 mr-0.5" />AI Extracted</Badge>}
          {asset.aiSummary && <Badge variant="secondary" className="text-xs text-primary"><Sparkles className="w-2.5 h-2.5 mr-0.5" />Summarized</Badge>}
          {categoryName(asset.categoryId) && <Badge variant="outline" className="text-xs">{categoryName(asset.categoryId)}</Badge>}
          {asset.status === "archived" && <Badge variant="secondary" className="text-xs">Archived</Badge>}
          {asset.productIds?.map(pid => (
            <Badge key={pid} variant="outline" className="text-xs text-primary">{productName(pid) || pid}</Badge>
          ))}
          {(asset.postCount ?? 0) > 0 && (
            <button
              type="button"
              onClick={e => { e.stopPropagation(); openEditDialog(asset, { scrollToPosts: true }); }}
              data-testid={`badge-post-count-${asset.id}`}
              className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/20 transition-colors"
            >
              <Share2 className="w-2.5 h-2.5" />
              {asset.postCount} {asset.postCount === 1 ? "post" : "posts"}
            </button>
          )}
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-2">
        {asset.description && <p className="text-sm text-muted-foreground line-clamp-2">{asset.description}</p>}
        {asset.aiSummary && <p className="text-xs text-muted-foreground line-clamp-2 italic">{asset.aiSummary}</p>}
        {asset.url && (
          <a
            href={asset.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 text-xs text-primary hover:underline min-w-0"
            onClick={e => e.stopPropagation()}
          >
            <ExternalLink className="w-3 h-3 shrink-0" />
            <span className="truncate">{asset.url}</span>
          </a>
        )}
        <div className="flex flex-wrap items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs gap-1 px-2"
            onClick={e => { e.stopPropagation(); navigate(`/app/marketing/email-newsletters?assetId=${asset.id}`); }}
            data-testid={`button-generate-email-${asset.id}`}
          >
            <Mail className="w-3 h-3" /> Email
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs gap-1 px-2"
            onClick={e => { e.stopPropagation(); navigate(`/app/marketing/campaigns?preselect=${asset.id}`); }}
            data-testid={`button-create-campaign-${asset.id}`}
          >
            <Megaphone className="w-3 h-3" /> Campaign
          </Button>
          {/* contentRepurposing is an opt-OUT flag: enabled unless explicitly set
              to false, so `!== false` (default-true, including while tenant info
              loads) is deliberate — it intentionally differs from useFeatureFlag's
              post-load `=== true` semantics used for opt-in plan features. */}
          {tenantInfo?.features?.contentRepurposing !== false && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs gap-1 px-2"
              onClick={e => { e.stopPropagation(); setRepurposeTarget({ id: asset.id, title: asset.title }); }}
              data-testid={`button-repurpose-${asset.id}`}
            >
              <Sparkles className="w-3 h-3" /> Repurpose
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs gap-1 px-2"
            onClick={e => {
              e.stopPropagation();
              const params = new URLSearchParams({
                fromAsset: asset.id,
                name: asset.title,
                ...(asset.description ? { description: asset.description } : {}),
                ...(asset.url ? { url: asset.url } : {}),
              });
              navigate(`/app/products?${params.toString()}`);
            }}
            data-testid={`button-create-product-${asset.id}`}
          >
            <Package className="w-3 h-3" /> Product
          </Button>
          {asset.repurposedFromAssetId && asset.content?.trim() && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs gap-1 px-2"
              disabled={downloadingDocx}
              onClick={e => { e.stopPropagation(); downloadDocx(asset); }}
              data-testid={`button-download-docx-${asset.id}`}
            >
              <Download className="w-3 h-3" /> Word
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-1">
          {asset.assetType && asset.assetType !== "other" && (
            <Badge variant="outline" className="text-[10px] border-primary/40 text-primary">{ASSET_TYPE_LABELS[asset.assetType] ?? asset.assetType}</Badge>
          )}
          {asset.tags?.topics?.map(t => <Badge key={t} variant="secondary" className="text-[10px]">{t}</Badge>)}
          {asset.tags?.seasons?.map(s => <Badge key={s} variant="secondary" className="text-[10px]">{s}</Badge>)}
        </div>
      </CardContent>
    </Card>
  );

  if (!isAllowed) {
    return (
      <AppLayout>
        <div className="p-6 max-w-7xl mx-auto flex items-center justify-center min-h-[60vh]">
          <Card className="max-w-md text-center" data-testid="card-locked-content-library">
            <CardHeader>
              <div className="mx-auto mb-4 p-4 bg-primary/10 rounded-full w-fit">
                <Lock className="w-10 h-10 text-primary" />
              </div>
              <CardTitle>Digital/Web Assets</CardTitle>
              <CardDescription>Available on the Enterprise plan. Manage URLs, articles, and web-based content assets to power your campaigns, social posts, and email generation.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild className="w-full" data-testid="button-contact-sales-content">
                <a href="mailto:contactus@synozur.com?subject=Enterprise Plan Inquiry - Digital Web Assets">Contact Sales</a>
              </Button>
            </CardContent>
          </Card>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="p-6 max-w-7xl mx-auto space-y-6">
        <div className="page-header-gradient-bar rounded-lg p-6 bg-card">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-content-library-title">
                <Library className="w-6 h-6" /> Digital/Web Assets
              </h1>
              <p className="text-muted-foreground text-sm mt-1">
                Manage web content used to generate posts.
              </p>
            </div>
            {/* Hidden CSV input */}
            <input
              ref={importFileRef}
              type="file"
              accept=".csv"
              className="hidden"
              onChange={handleImportCSV}
              data-testid="input-import-csv-content"
            />

            {/* Header actions — responsive: secondary group collapses on mobile */}
            <div className="flex items-center gap-2 flex-wrap justify-end">

              {/* Import / Export dropdown */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="gap-1.5" data-testid="button-importexport-menu">
                    <Upload className="w-4 h-4" />
                    <span className="hidden sm:inline">Import / Export</span>
                    <ChevronDown className="w-3 h-3 opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Get content in</DropdownMenuLabel>
                  {websiteConnected && (
                    <DropdownMenuItem onClick={() => setImportDialogOpen(true)} data-testid="button-import-from-website">
                      <Globe className="w-4 h-4 mr-2 text-muted-foreground" /> Import from website
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => importFileRef.current?.click()} data-testid="button-import-csv-content">
                    <Upload className="w-4 h-4 mr-2 text-muted-foreground" /> Import CSV
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Export</DropdownMenuLabel>
                  <DropdownMenuItem onClick={handleExportCSV} disabled={filtered.length === 0} data-testid="button-export-csv-content">
                    <Download className="w-4 h-4 mr-2 text-muted-foreground" /> Export CSV
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              {/* AI Summaries dropdown */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="gap-1.5" disabled={bulkGenerating} data-testid="button-summaries-menu">
                    {bulkGenerating
                      ? <Loader2 className="w-4 h-4 animate-spin" />
                      : <Sparkles className="w-4 h-4" />}
                    <span className="hidden sm:inline">
                      {bulkGenerating ? `AI Summaries${bulkQueuedCount ? ` (${bulkQueuedCount})` : ""}…` : "AI Summaries"}
                    </span>
                    <ChevronDown className="w-3 h-3 opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuItem onClick={handleBulkGenerateSummaries} disabled={bulkGenerating} data-testid="button-generate-all-summaries">
                    <Sparkles className="w-4 h-4 mr-2 text-muted-foreground" />
                    <div>
                      <p className="text-sm">Generate missing</p>
                      <p className="text-xs text-muted-foreground">Only assets without a summary</p>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={handleRegenerateAllSummaries}
                    disabled={bulkGenerating}
                    className="text-destructive focus:text-destructive focus:bg-destructive/10"
                    data-testid="button-regenerate-all-summaries"
                  >
                    <AlertTriangle className="w-4 h-4 mr-2 flex-shrink-0" />
                    <div>
                      <p className="text-sm font-medium">Regenerate all</p>
                      <p className="text-xs opacity-70">Overwrites every existing summary</p>
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <ClipTitleSuffixesButton contextSnapshot={contextSnapshot} />

              {/* Categories — icon only to save space */}
              <Button variant="outline" size="sm" onClick={() => setManageCategoriesOpen(true)} title="Manage categories" data-testid="button-manage-categories">
                <Settings className="w-4 h-4" />
                <span className="sr-only">Categories</span>
              </Button>

              {/* Add Asset — hero CTA, splits into add-manually + import-from-website on mobile via same dropdown */}
              <Dialog open={addOpen} onOpenChange={v => { setAddOpen(v); if (!v) { resetForm(); setDuplicateAsset(null); } }}>
                <DialogTrigger asChild>
                  <Button data-testid="button-add-content-asset"><Plus className="w-4 h-4 mr-1.5" />Add Asset</Button>
                </DialogTrigger>
                <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>{formStep === "url" ? "Add Content Asset" : "Review Extracted Content"}</DialogTitle>
                    <DialogDescription>
                      {formStep === "url"
                        ? "Paste a URL to automatically extract content, or enter details manually."
                        : "Review and adjust the extracted content before saving."}
                    </DialogDescription>
                  </DialogHeader>

                  {formStep === "url" ? (
                    <div className="space-y-4">
                      <div className="border rounded-lg p-4 bg-muted/30">
                        <Label className="text-sm font-medium">Extract from URL</Label>
                        <p className="text-xs text-muted-foreground mb-2">
                          Paste a URL and Orbit will fetch the title, description, content, and lead image automatically.
                        </p>
                        <div className="flex gap-2">
                          <Input
                            value={urlInput}
                            onChange={e => { setUrlInput(e.target.value); setDuplicateAsset(null); }}
                            placeholder="https://example.com/blog-post"
                            data-testid="input-extract-url"
                          />
                          <Button
                            onClick={() => {
                              const dup = checkDuplicateUrl(urlInput);
                              if (dup) {
                                setDuplicateAsset(dup);
                              } else {
                                setDuplicateAsset(null);
                                extractMutation.mutate(urlInput);
                              }
                            }}
                            disabled={!urlInput.trim() || extractMutation.isPending}
                            data-testid="button-extract-url"
                          >
                            {extractMutation.isPending ? (
                              <><Loader2 className="w-4 h-4 mr-1 animate-spin" /> Extracting...</>
                            ) : (
                              <><Globe className="w-4 h-4 mr-1" /> Extract</>
                            )}
                          </Button>
                        </div>
                        {duplicateAsset && (
                          <div className="mt-2 border border-yellow-500/50 bg-yellow-500/10 rounded-lg p-3 space-y-2" data-testid="duplicate-url-warning">
                            <div className="flex items-start gap-2">
                              <AlertTriangle className="w-4 h-4 text-yellow-500 mt-0.5 shrink-0" />
                              <div className="text-sm">
                                <p className="font-medium text-yellow-500">Duplicate URL detected</p>
                                <p className="text-muted-foreground mt-0.5">
                                  This URL already exists as "<span className="font-medium">{duplicateAsset.title}</span>"
                                  {duplicateAsset.categoryId && categoryName(duplicateAsset.categoryId) && (
                                    <> in {categoryName(duplicateAsset.categoryId)}</>
                                  )}.
                                </p>
                              </div>
                            </div>
                            <div className="flex gap-2 ml-6">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setDuplicateAsset(null);
                                  extractMutation.mutate(urlInput);
                                }}
                                data-testid="button-extract-anyway"
                              >
                                Extract Anyway
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setDuplicateAsset(null);
                                  openEditDialog(duplicateAsset);
                                  setAddOpen(false);
                                }}
                                data-testid="button-view-existing"
                              >
                                View Existing
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="relative">
                        <div className="absolute inset-0 flex items-center"><span className="w-full border-t" /></div>
                        <div className="relative flex justify-center text-xs uppercase"><span className="bg-background px-2 text-muted-foreground">or enter manually</span></div>
                      </div>

                      <div>
                        <Label>Title *</Label>
                        <Input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="Asset title" data-testid="input-content-title" />
                        <SeoTitleSuffixHint title={form.title} url={form.url} onClip={clipped => setForm(f => ({ ...f, title: clipped }))} testIdPrefix="input-content-title-seo" />
                      </div>
                      <div>
                        <Label>Description</Label>
                        <Input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="Short description" data-testid="input-content-description" />
                      </div>
                      <div>
                        <Label>Content</Label>
                        <Textarea value={form.content} onChange={e => setForm(f => ({ ...f, content: e.target.value }))} placeholder="Paste content here..." rows={5} data-testid="input-content-body" />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label>Category</Label>
                          <Select value={form.categoryId || "none"} onValueChange={v => setForm(f => ({ ...f, categoryId: v === "none" ? "" : v }))}>
                            <SelectTrigger data-testid="select-content-category"><SelectValue placeholder="Select category" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">No category</SelectItem>
                              {categories.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Asset Type</Label>
                          <Select value={form.assetType} onValueChange={v => setForm(f => ({ ...f, assetType: v }))}>
                            <SelectTrigger data-testid="select-content-asset-type"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {Object.entries(ASSET_TYPE_LABELS).map(([v, l]) => (
                                <SelectItem key={v} value={v}>{l}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <div>
                        <Label>Products</Label>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" className="w-full justify-between text-left font-normal" data-testid="button-select-products">
                              {form.productIds.length ? `${form.productIds.length} selected` : "Select products"}
                              <ChevronDown className="w-4 h-4 ml-2 opacity-50" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent className="w-64 max-h-48 overflow-y-auto">
                            {marketProducts.length === 0 ? (
                              <div className="px-2 py-1 text-sm text-muted-foreground">No products in this market</div>
                            ) : marketProducts.map(p => (
                              <DropdownMenuCheckboxItem
                                key={p.id}
                                checked={form.productIds.includes(p.id)}
                                onCheckedChange={() => toggleProduct(p.id)}
                              >
                                {p.name}
                              </DropdownMenuCheckboxItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>

                      {solutionAreas.length > 0 && (
                        <div>
                          <Label>Solution Areas</Label>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="outline" className="w-full justify-between text-left font-normal" data-testid="button-select-solution-areas">
                                {form.solutionAreaIds.length ? `${form.solutionAreaIds.length} selected` : "Select solution areas"}
                                <ChevronDown className="w-4 h-4 ml-2 opacity-50" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent className="w-64 max-h-48 overflow-y-auto">
                              {solutionAreas.map(a => (
                                <DropdownMenuCheckboxItem
                                  key={a.id}
                                  checked={form.solutionAreaIds.includes(a.id)}
                                  onCheckedChange={() => setForm(f => ({
                                    ...f,
                                    solutionAreaIds: f.solutionAreaIds.includes(a.id)
                                      ? f.solutionAreaIds.filter(id => id !== a.id)
                                      : [...f.solutionAreaIds, a.id],
                                  }))}
                                >
                                  {a.name}
                                </DropdownMenuCheckboxItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      )}

                      <Collapsible>
                        <CollapsibleTrigger asChild>
                          <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground">
                            <Tag className="w-4 h-4 mr-1" /> Tags & Classifications <ChevronDown className="w-4 h-4 ml-auto" />
                          </Button>
                        </CollapsibleTrigger>
                        <CollapsibleContent className="space-y-3 pt-2">
                          <div>
                            <Label className="text-xs text-muted-foreground">Topics</Label>
                            <div className="flex flex-wrap gap-1.5 mt-1">
                              {[...new Set([...TOPIC_OPTIONS, ...topicTags])].map(t => (
                                <Badge
                                  key={t}
                                  variant={form.tags.topics.includes(t) ? "default" : "outline"}
                                  className="cursor-pointer text-xs"
                                  onClick={() => toggleTag("topics", t)}
                                  data-testid={`tag-topic-${t.toLowerCase().replace(/\s+/g, "-")}`}
                                >{t}</Badge>
                              ))}
                            </div>
                          </div>
                          <div>
                            <Label className="text-xs text-muted-foreground">Seasons / Timing</Label>
                            <div className="flex flex-wrap gap-1.5 mt-1">
                              {SEASON_OPTIONS.map(s => (
                                <Badge
                                  key={s}
                                  variant={form.tags.seasons.includes(s) ? "default" : "outline"}
                                  className="cursor-pointer text-xs"
                                  onClick={() => toggleTag("seasons", s)}
                                  data-testid={`tag-season-${s.toLowerCase().replace(/\s+/g, "-")}`}
                                >{s}</Badge>
                              ))}
                            </div>
                          </div>
                        </CollapsibleContent>
                      </Collapsible>

                      <Button
                        className="w-full"
                        disabled={!form.title.trim() || createMutation.isPending}
                        onClick={() => createMutation.mutate(form)}
                        data-testid="button-save-content-asset"
                      >
                        {createMutation.isPending ? "Saving..." : "Save Asset"}
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {extractionResult?.extractionWarning && (
                        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3" data-testid="extraction-warning-notice">
                          <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                          <p className="text-sm text-amber-700 dark:text-amber-400">
                            We couldn't read that page automatically — you may want to edit the title and description before saving.
                          </p>
                        </div>
                      )}
                      {form.leadImageUrl && (
                        <div className="relative rounded-lg overflow-hidden bg-muted aspect-video">
                          <img
                            src={form.leadImageUrl}
                            alt="Lead image"
                            className="w-full h-full object-cover"
                            onError={e => (e.currentTarget.style.display = "none")}
                            data-testid="img-extracted-lead"
                          />
                          <div className="absolute bottom-2 right-2">
                            <Badge variant="secondary" className="text-xs"><ImageIcon className="w-3 h-3 mr-1" /> Lead Image</Badge>
                          </div>
                        </div>
                      )}

                      <div>
                        <Label>Title *</Label>
                        <Input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} data-testid="input-review-title" />
                        <SeoTitleSuffixHint title={form.title} url={form.url || urlInput} onClip={clipped => setForm(f => ({ ...f, title: clipped }))} testIdPrefix="input-review-title-seo" />
                      </div>
                      <div>
                        <Label>Description</Label>
                        <Input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} data-testid="input-review-description" />
                      </div>
                      <div>
                        <Label className="flex items-center gap-1">
                          <Sparkles className="w-3.5 h-3.5 text-primary" /> AI Summary
                        </Label>
                        <Textarea
                          value={form.aiSummary}
                          onChange={e => setForm(f => ({ ...f, aiSummary: e.target.value }))}
                          rows={4}
                          className="text-sm"
                          data-testid="input-review-ai-summary"
                        />
                        <p className="text-xs text-muted-foreground mt-1">This summary is used when generating social posts and emails.</p>
                      </div>

                      <Collapsible>
                        <CollapsibleTrigger asChild>
                          <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground">
                            Extracted Content <ChevronDown className="w-4 h-4 ml-auto" />
                          </Button>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <Textarea
                            value={form.content}
                            onChange={e => setForm(f => ({ ...f, content: e.target.value }))}
                            rows={8}
                            className="text-xs font-mono"
                            data-testid="input-review-content"
                          />
                        </CollapsibleContent>
                      </Collapsible>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label>Category</Label>
                          <Select value={form.categoryId || "none"} onValueChange={v => setForm(f => ({ ...f, categoryId: v === "none" ? "" : v }))}>
                            <SelectTrigger data-testid="select-review-category"><SelectValue placeholder="Select category" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">No category</SelectItem>
                              {categories.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Asset Type</Label>
                          <Select value={form.assetType} onValueChange={v => setForm(f => ({ ...f, assetType: v }))}>
                            <SelectTrigger data-testid="select-review-asset-type"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {Object.entries(ASSET_TYPE_LABELS).map(([v, l]) => (
                                <SelectItem key={v} value={v}>{l}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <div>
                        <Label>Products</Label>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" className="w-full justify-between text-left font-normal" data-testid="button-review-products">
                              {form.productIds.length ? `${form.productIds.length} selected` : "Select products"}
                              <ChevronDown className="w-4 h-4 ml-2 opacity-50" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent className="w-64 max-h-48 overflow-y-auto">
                            {marketProducts.length === 0 ? (
                              <div className="px-2 py-1 text-sm text-muted-foreground">No products in this market</div>
                            ) : marketProducts.map(p => (
                              <DropdownMenuCheckboxItem
                                key={p.id}
                                checked={form.productIds.includes(p.id)}
                                onCheckedChange={() => toggleProduct(p.id)}
                              >
                                {p.name}
                              </DropdownMenuCheckboxItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>

                      {solutionAreas.length > 0 && (
                        <div>
                          <Label>Solution Areas</Label>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="outline" className="w-full justify-between text-left font-normal" data-testid="button-review-solution-areas">
                                {form.solutionAreaIds.length ? `${form.solutionAreaIds.length} selected` : "Select solution areas"}
                                <ChevronDown className="w-4 h-4 ml-2 opacity-50" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent className="w-64 max-h-48 overflow-y-auto">
                              {solutionAreas.map(a => (
                                <DropdownMenuCheckboxItem
                                  key={a.id}
                                  checked={form.solutionAreaIds.includes(a.id)}
                                  onCheckedChange={() => setForm(f => ({
                                    ...f,
                                    solutionAreaIds: f.solutionAreaIds.includes(a.id)
                                      ? f.solutionAreaIds.filter(id => id !== a.id)
                                      : [...f.solutionAreaIds, a.id],
                                  }))}
                                >
                                  {a.name}
                                </DropdownMenuCheckboxItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      )}

                      <Collapsible>
                        <CollapsibleTrigger asChild>
                          <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground">
                            <Tag className="w-4 h-4 mr-1" /> Tags & Classifications <ChevronDown className="w-4 h-4 ml-auto" />
                          </Button>
                        </CollapsibleTrigger>
                        <CollapsibleContent className="space-y-3 pt-2">
                          <div>
                            <Label className="text-xs text-muted-foreground">Topics</Label>
                            <div className="flex flex-wrap gap-1.5 mt-1">
                              {[...new Set([...TOPIC_OPTIONS, ...topicTags])].map(t => (
                                <Badge
                                  key={t}
                                  variant={form.tags.topics.includes(t) ? "default" : "outline"}
                                  className="cursor-pointer text-xs"
                                  onClick={() => toggleTag("topics", t)}
                                >{t}</Badge>
                              ))}
                            </div>
                          </div>
                          <div>
                            <Label className="text-xs text-muted-foreground">Seasons / Timing</Label>
                            <div className="flex flex-wrap gap-1.5 mt-1">
                              {SEASON_OPTIONS.map(s => (
                                <Badge
                                  key={s}
                                  variant={form.tags.seasons.includes(s) ? "default" : "outline"}
                                  className="cursor-pointer text-xs"
                                  onClick={() => toggleTag("seasons", s)}
                                >{s}</Badge>
                              ))}
                            </div>
                          </div>
                        </CollapsibleContent>
                      </Collapsible>

                      <div className="flex gap-2">
                        <Button variant="outline" onClick={() => setFormStep("url")} className="flex-1" data-testid="button-back-to-url">
                          Back
                        </Button>
                        <Button
                          className="flex-1"
                          disabled={!form.title.trim() || createMutation.isPending}
                          onClick={() => createMutation.mutate(form)}
                          data-testid="button-save-extracted-asset"
                        >
                          {createMutation.isPending ? "Saving..." : "Save Asset"}
                        </Button>
                      </div>
                    </div>
                  )}
                </DialogContent>
              </Dialog>
              <Button variant="outline" onClick={() => setCatalogImportOpen(true)} data-testid="button-catalog-batch-import">
                <Upload className="w-4 h-4 mr-1.5" /> Import pages
              </Button>
            </div>
          </div>
        </div>

        <div className="flex gap-3 items-center">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input className="pl-9" placeholder="Search assets..." value={search} onChange={e => setSearch(e.target.value)} data-testid="input-search-content" />
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <div className="flex items-center bg-muted rounded-md p-0.5" data-testid="status-toggle-content">
              <button
                onClick={() => setStatusTab("active")}
                className={`px-3 py-1 rounded text-xs font-medium transition-colors ${statusTab === "active" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                data-testid="button-status-active-content"
              >
                Active
              </button>
              <button
                onClick={() => setStatusTab("archived")}
                className={`px-3 py-1 rounded text-xs font-medium transition-colors flex items-center gap-1 ${statusTab === "archived" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                data-testid="button-status-archived-content"
              >
                <Archive className="w-3 h-3" /> Archived
                {statusTab === "archived" && assetsTotal > 0 && (
                  <span className="bg-muted-foreground/20 rounded-full px-1.5 text-[10px]">{assetsTotal}</span>
                )}
              </button>
            </div>
            <Button
              variant={viewMode === "table" ? "secondary" : "ghost"}
              size="icon"
              className="h-8 w-8"
              onClick={() => setViewMode("table")}
              data-testid="button-view-table-content"
            >
              <List className="w-4 h-4" />
            </Button>
            <Button
              variant={viewMode === "cards" ? "secondary" : "ghost"}
              size="icon"
              className="h-8 w-8"
              onClick={() => setViewMode("cards")}
              data-testid="button-view-cards-content"
            >
              <LayoutGrid className="w-4 h-4" />
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-3">
          <span className="text-xs font-medium text-muted-foreground flex items-center gap-1"><Tag className="h-3.5 w-3.5" />Topics</span>
          <div className="flex flex-wrap gap-1.5">
            {topicTags.map(topic => <Button key={topic} size="sm" variant={topicFilter.includes(topic) ? "default" : "outline"} className="h-7 text-xs" onClick={() => setTopicFilter(value => value.includes(topic) ? value.filter(t => t !== topic) : [...value, topic])}>{topic}</Button>)}
            {topicTags.length === 0 && <span className="text-xs text-muted-foreground">No saved topics yet</span>}
          </div>
          <Select value={tagMatch} onValueChange={v => setTagMatch(v as "any" | "all")}>
            <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="any">Match any</SelectItem><SelectItem value="all">Match all</SelectItem></SelectContent>
          </Select>
          {topicFilter.length > 0 && <Button size="sm" variant="ghost" className="h-7" onClick={() => setTopicFilter([])}>Clear</Button>}
          <Select value={groupBy} onValueChange={v => { setGroupBy(v as "none" | "category" | "topic"); if (v !== "none") setViewMode("cards"); }}>
            <SelectTrigger className="h-8 w-40 text-xs"><SelectValue placeholder="Group assets" /></SelectTrigger>
            <SelectContent><SelectItem value="none">No grouping</SelectItem><SelectItem value="category">Group by category</SelectItem><SelectItem value="topic">Group by topic</SelectItem></SelectContent>
          </Select>
          <div className="ml-auto flex min-w-[220px] gap-1">
            <Input value={newTopic} onChange={e => setNewTopic(e.target.value)} placeholder="Create reusable topic" className="h-8 text-xs" onKeyDown={e => { if (e.key === "Enter" && newTopic.trim()) { e.preventDefault(); createTopicTag.mutate(newTopic.trim()); } }} />
            <Button size="sm" className="h-8" disabled={!newTopic.trim() || createTopicTag.isPending} onClick={() => createTopicTag.mutate(newTopic.trim())}>Add</Button>
          </div>
        </div>
        {selectedAssetIds.length > 0 && <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
          <RegenerateSelectedSummaries assetIds={selectedAssetIds} selectionContext={selectionContextRef.current} />
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium">{selectedAssetIds.length} selected across pages</p>
            <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => navigate(`/app/marketing/campaigns?assets=${encodeURIComponent(selectedAssetIds.join(","))}`)}><Megaphone className="h-4 w-4 mr-1.5" />Create campaign with selection</Button><Button size="sm" variant="ghost" onClick={() => setSelectedAssetIds([])}>Clear selection</Button></div></div>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Input value={bulkTopicAdd} onChange={e => setBulkTopicAdd(e.target.value)} placeholder="Add topics (comma separated)" className="h-8 text-xs" />
            <Input value={bulkTopicRemove} onChange={e => setBulkTopicRemove(e.target.value)} placeholder="Remove topics (comma separated)" className="h-8 text-xs" />
            <Button size="sm" onClick={() => bulkTopics.mutate()} disabled={bulkTopics.isPending || (!bulkTopicAdd.trim() && !bulkTopicRemove.trim())}>{bulkTopics.isPending ? "Saving…" : "Apply topics"}</Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Only topic tags change; season and location tags and product associations remain untouched.</p>
        </div>}

        <div className="flex items-center gap-2 flex-wrap" data-testid="category-pills-content">
          <button
            onClick={() => setCategoryFilter("all")}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors ${categoryFilter === "all" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
            data-testid="pill-category-all"
          >
            All <span className="bg-white/20 rounded-full px-1.5 text-[10px]">{assetsTotal}</span>
          </button>
          {categories.map(cat => (
            <button
              key={cat.id}
              onClick={() => setCategoryFilter(cat.id === categoryFilter ? "all" : cat.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors ${categoryFilter === cat.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
              data-testid={`pill-category-${cat.name.toLowerCase().replace(/\s+/g, "-")}`}
            >
              {cat.name}
            </button>
          ))}
          <button
            onClick={() => setCategoryFilter(categoryFilter === "__uncategorized" ? "all" : "__uncategorized")}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors ${categoryFilter === "__uncategorized" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
            data-testid="pill-category-uncategorized"
          >
            Uncategorized
          </button>
          <Select value={sourceFilter} onValueChange={setSourceFilter}>
            <SelectTrigger className="h-7 w-[140px] text-xs" data-testid="select-source-filter-content">
              <SelectValue placeholder="Source" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sources</SelectItem>
              <SelectItem value="manual">Manually added</SelectItem>
              <SelectItem value="captured">Captured</SelectItem>
              <SelectItem value="repurposed">Repurposed drafts</SelectItem>
            </SelectContent>
          </Select>
          <Select value={assetTypeFilter} onValueChange={setAssetTypeFilter}>
            <SelectTrigger className="h-7 w-[140px] text-xs" data-testid="select-asset-type-filter-content">
              <SelectValue placeholder="Asset type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {Object.entries(ASSET_TYPE_LABELS).map(([v, l]) => (
                <SelectItem key={v} value={v}>{l}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {solutionAreas.length > 0 && (
            <Select value={solutionAreaFilter} onValueChange={setSolutionAreaFilter}>
              <SelectTrigger className="h-7 w-[160px] text-xs" data-testid="select-solution-area-filter-content">
                <SelectValue placeholder="Solution area" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All areas</SelectItem>
                {solutionAreas.map(a => (
                  <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select value={sortBy} onValueChange={v => setSortBy(v as "added" | "date")}>
            <SelectTrigger className="h-7 w-[160px] text-xs" data-testid="select-sort-content">
              <SelectValue placeholder="Sort" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="added">Recently added</SelectItem>
              <SelectItem value="date">Content date</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {suggestions.length > 0 && (
          <Collapsible open={suggestionsOpen} onOpenChange={setSuggestionsOpen}>
            <Card className="border-primary/20 bg-primary/[0.02]">
              <CollapsibleTrigger asChild>
                <button className="w-full text-left px-4 py-3 flex items-center justify-between hover:bg-primary/5 transition-colors rounded-lg" data-testid="btn-toggle-suggestions">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-primary" />
                    <span className="text-sm font-medium">Suggested from your website</span>
                    <Badge variant="secondary" className="text-xs">{suggestions.length}</Badge>
                  </div>
                  <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${suggestionsOpen ? "rotate-180" : ""}`} />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="px-4 pb-3">
                  <p className="text-xs text-muted-foreground mb-3">
                    Pages discovered during your website crawl that could work well as marketing content assets. Add them to your library or dismiss.
                  </p>
                  <div className="space-y-2 max-h-[320px] overflow-y-auto">
                    {suggestions.map((s: any) => (
                      <div key={s.id} className="flex items-center gap-3 p-2.5 rounded-lg border bg-card hover:bg-muted/30 transition-colors group" data-testid={`suggested-asset-${s.id}`}>
                        <div className="w-8 h-8 rounded bg-primary/10 flex items-center justify-center flex-shrink-0">
                          <Globe className="w-4 h-4 text-primary" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium truncate">{s.title}</div>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-xs text-muted-foreground truncate max-w-[250px]">{s.url?.replace(/^https?:\/\//, "")}</span>
                            {s.suggestedCategory && (
                              <Badge variant="outline" className="text-[10px] h-4 shrink-0">{s.suggestedCategory}</Badge>
                            )}
                          </div>
                          {s.reason && (
                            <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-1">{s.reason}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                          <Button
                            size="sm"
                            variant="default"
                            className="h-7 text-xs"
                            onClick={() => handleAcceptSuggestion(s)}
                            data-testid={`btn-accept-suggestion-${s.id}`}
                          >
                            <Plus className="w-3 h-3 mr-1" /> Add
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-muted-foreground"
                            onClick={() => dismissSuggestion.mutate(s.id)}
                            data-testid={`btn-dismiss-suggestion-${s.id}`}
                          >
                            <X className="w-3 h-3" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                  {suggestions.length > 3 && (
                    <div className="flex justify-end mt-2">
                      <Button variant="ghost" size="sm" className="text-xs text-muted-foreground" onClick={() => dismissAllSuggestions.mutate()} data-testid="btn-dismiss-all-suggestions">
                        Dismiss All
                      </Button>
                    </div>
                  )}
                </div>
              </CollapsibleContent>
            </Card>
          </Collapsible>
        )}

        {isError && !assetsPage ? (
          <Card><CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <AlertTriangle className="h-8 w-8 text-destructive" />
            <p className="text-sm text-muted-foreground">Digital/Web Assets could not be loaded.</p>
            <Button variant="outline" onClick={() => refetch()}>Retry</Button>
          </CardContent></Card>
        ) : isLoading && !assetsPage ? (
          viewMode === "table" ? (
            <ContentTableSkeleton count={6} />
          ) : (
            <ContentCardGridSkeleton count={6} />
          )
        ) : filtered.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground" data-testid="text-empty-content">
              {assetsTotal === 0 && !debouncedAssetSearch
                ? "No content assets yet. Click \"Add Content\" to get started by pasting a URL or entering content manually."
                : "No assets match your search or filter."}
            </CardContent>
          </Card>
        ) : viewMode === "table" ? (
          <div className="rounded-lg border overflow-hidden animate-in fade-in duration-200 motion-reduce:animate-none">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/30">
                  <th className="text-left py-2.5 px-4 font-semibold text-xs uppercase tracking-wider text-muted-foreground">Content</th>
                  <th className="text-left py-2.5 px-3 font-semibold text-xs uppercase tracking-wider text-muted-foreground">Category</th>
                  <th className="text-left py-2.5 px-3 font-semibold text-xs uppercase tracking-wider text-muted-foreground">Status</th>
                  <th className="text-left py-2.5 px-3 font-semibold text-xs uppercase tracking-wider text-muted-foreground">AI Extraction</th>
                  <th className="text-left py-2.5 px-3 font-semibold text-xs uppercase tracking-wider text-muted-foreground">Date</th>
                  <th className="text-left py-2.5 px-3 font-semibold text-xs uppercase tracking-wider text-muted-foreground">Added</th>
                  <th className="text-right py-2.5 px-4 font-semibold text-xs uppercase tracking-wider text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(asset => (
                  <tr key={asset.id} className="border-b last:border-0 hover:bg-muted/20 transition-colors" data-testid={`table-row-${asset.id}`}>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-3">
                        <input aria-label={`Select ${asset.title}`} type="checkbox" checked={selectedAssetIds.includes(asset.id)} onClick={e => e.stopPropagation()} onChange={() => toggleSelectedAsset(asset.id)} className="accent-primary" />
                        {asset.leadImageUrl ? (
                          <img src={thumbnailUrl(asset.leadImageUrl, 160)} alt="" className="w-8 h-8 rounded object-cover flex-shrink-0" loading="lazy" />
                        ) : (
                          <div className="w-8 h-8 rounded bg-muted flex items-center justify-center flex-shrink-0">
                            <FileText className="w-4 h-4 text-muted-foreground" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <button
                            onClick={() => openEditDialog(asset)}
                            className="text-sm font-medium hover:text-primary transition-colors truncate block max-w-[280px] text-left"
                            data-testid={`link-asset-title-${asset.id}`}
                          >
                            {asset.title}
                          </button>
                          {(asset.postCount ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={e => { e.stopPropagation(); openEditDialog(asset, { scrollToPosts: true }); }}
                              data-testid={`badge-post-count-${asset.id}`}
                              className="inline-flex items-center gap-1 mt-0.5 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/20 transition-colors"
                            >
                              <Share2 className="w-2.5 h-2.5" />
                              {asset.postCount} {asset.postCount === 1 ? "post" : "posts"}
                            </button>
                          )}
                          {asset.url && (
                            <a href={asset.url} target="_blank" rel="noopener noreferrer" className="text-xs text-muted-foreground hover:text-primary truncate block max-w-[280px]">
                              {asset.url.replace(/^https?:\/\//, "").substring(0, 40)}...
                            </a>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap gap-1">
                        {asset.categoryId ? (
                          <Badge variant="outline" className="text-xs">{categoryName(asset.categoryId) || "—"}</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                        {asset.assetType && asset.assetType !== "other" && (
                          <Badge variant="outline" className="text-[10px] border-primary/40 text-primary">{ASSET_TYPE_LABELS[asset.assetType] ?? asset.assetType}</Badge>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <Badge className={`text-xs ${asset.status === "active" ? "bg-green-500/20 text-green-400 border-green-500/50" : "bg-gray-500/20 text-gray-400 border-gray-500/50"}`}>
                        {asset.status === "active" ? "Active" : "Archived"}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3">
                      {asset.extractionStatus === "completed" ? (
                        <span className="text-xs text-green-400 flex items-center gap-1"><Globe className="w-3 h-3" /> Completed</span>
                      ) : asset.extractionStatus === "pending" ? (
                        <span className="text-xs text-yellow-400 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Pending</span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs whitespace-nowrap" data-testid={`text-asset-date-${asset.id}`}>
                      {asset.assetDate ? (
                        <span className="text-foreground">{new Date(asset.assetDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-muted-foreground whitespace-nowrap">
                      {new Date(asset.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-1 justify-end">
                        {asset.url && (
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => extractMutation.mutate(asset.id)} data-testid={`button-extract-${asset.id}`}>
                            <RefreshCw className="w-3 h-3 mr-1" /> Extract
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => openEditDialog(asset)} data-testid={`button-view-${asset.id}`}>
                          View
                        </Button>
                        {asset.repurposedFromAssetId && asset.content?.trim() && (
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={downloadingDocx} onClick={() => downloadDocx(asset)} data-testid={`button-download-docx-${asset.id}`}>
                            <Download className="w-3 h-3 mr-1" /> Word
                          </Button>
                        )}
                        {asset.status === "archived" ? (
                          <>
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-green-500 hover:text-green-600" onClick={() => restoreMutation.mutate(asset.id)} title="Restore" data-testid={`button-restore-table-${asset.id}`}>
                              <RotateCcw className="w-3.5 h-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" onClick={() => { if (window.confirm("Permanently delete this asset? This cannot be undone.")) permanentDeleteMutation.mutate(asset.id); }} title="Permanently delete" data-testid={`button-perm-delete-table-${asset.id}`}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </>
                        ) : (
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-foreground" onClick={() => deleteMutation.mutate(asset.id)} title="Archive" data-testid={`button-archive-table-${asset.id}`}>
                            <Archive className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 items-start animate-in fade-in duration-200 motion-reduce:animate-none">
            {groupBy === "topic" ? groupedByTopic().map(([name, group]) => <section key={name} className="contents"><h3 className="col-span-full -mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{name}<Badge variant="outline" className="text-[10px]">{group.length}</Badge></h3>{group.map(renderAssetCard)}</section>)
              : groupBy === "category" ? groupedByCategory().map(([name, group]) => <section key={name} className="contents"><h3 className="col-span-full -mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{name}<Badge variant="outline" className="text-[10px]">{group.length}</Badge></h3>{group.map(renderAssetCard)}</section>)
              : filtered.map(renderAssetCard)}
          </div>
        )}

        {assetsTotal > 0 && (
          <PaginationFooter
            page={assetPage}
            pageSize={ASSETS_PAGE_SIZE}
            total={assetsTotal}
            hasMore={assetsHasMore}
            onPrev={() => setAssetPage((p) => Math.max(1, p - 1))}
            onNext={() => setAssetPage((p) => p + 1)}
            onPageChange={(p) => setAssetPage(p)}
            onPageSizeChange={(s) => { setAssetsPageSize(s); setAssetPage(1); }}
            testIdPrefix="content-pagination"
          />
        )}

        {/* Multi-format repurposer */}
        <RepurposeDialog
          assetId={repurposeTarget?.id ?? null}
          assetTitle={repurposeTarget?.title}
          open={!!repurposeTarget}
          onOpenChange={(o) => !o && setRepurposeTarget(null)}
          onOpenLibraryAsset={(id) => {
            fetch(`/api/content-assets/${id}`, { credentials: "include" })
              .then((r) => (r.ok ? r.json() : null))
              .then((a: ContentAsset | null) => { if (a) openEditDialog(a); });
          }}
          onViewPosts={() => navigate("/app/marketing/schedule?view=social")}
          onGenerated={() => {
            queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
            if (repurposeTarget?.id) {
              queryClient.invalidateQueries({ queryKey: ["/api/content-assets", repurposeTarget.id, "posts"] });
            }
          }}
        />

        {/* Edit Asset Dialog */}
        <Dialog open={editOpen} onOpenChange={v => {
          if (!v && uploadingLeadImage) return;
          setEditOpen(v);
          if (!v) {
            activeEditAssetIdRef.current = null;
            setDetailAsset(null);
            setShowBrandImagePicker(false);
            setBrandPickerCategory("all");
          }
        }}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            {detailAsset && (
              <>
                <DialogHeader>
                  <DialogTitle>Edit Content Asset</DialogTitle>
                  <DialogDescription>
                    Modify the asset details below. Changes are saved immediately.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                  <div>
                    <Label className="flex items-center gap-1 mb-1"><ImageIcon className="w-3.5 h-3.5" /> Lead Image</Label>
                    {editForm.leadImageUrl ? (
                      <div className="relative rounded-lg overflow-hidden bg-muted aspect-video">
                        <img src={editForm.leadImageUrl} alt="" className="w-full h-full object-cover" onError={e => (e.currentTarget.style.display = "none")} />
                        <div className="absolute bottom-2 right-2 flex gap-1">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => saveLeadImageMutation.mutate({ assetId: detailAsset.id, name: `Image from ${detailAsset.title}` })}
                            disabled={saveLeadImageMutation.isPending}
                            data-testid="button-save-to-brand"
                          >
                            <ImageIcon className="w-3.5 h-3.5 mr-1" />
                            {saveLeadImageMutation.isPending ? "Saving..." : "Save to Visual/Brand Assets"}
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => setEditForm(f => ({ ...f, leadImageUrl: "" }))}
                            data-testid="button-remove-lead-image"
                          >
                            <X className="w-3.5 h-3.5 mr-1" /> Remove
                          </Button>
                        </div>
                      </div>
                    ) : null}
                    <div className="flex gap-2 mt-1">
                      <Input
                        value={editForm.leadImageUrl}
                        onChange={e => setEditForm(f => ({ ...f, leadImageUrl: e.target.value }))}
                        placeholder="Paste image URL..."
                        className="flex-1"
                        data-testid="input-edit-lead-image-url"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0 gap-1"
                        onClick={() => leadImageUploadRef.current?.click()}
                        disabled={uploadingLeadImage}
                        data-testid="button-upload-lead-image"
                      >
                        {uploadingLeadImage
                          ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          : <Upload className="w-3.5 h-3.5" />}
                        {uploadingLeadImage ? "Uploading..." : "Upload"}
                      </Button>
                      <input
                        ref={leadImageUploadRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={e => {
                          const file = e.target.files?.[0];
                          if (file) void uploadLeadImageOverride(file);
                          e.currentTarget.value = "";
                        }}
                        data-testid="input-upload-lead-image"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0 gap-1"
                        onClick={() => setShowBrandImagePicker(!showBrandImagePicker)}
                        data-testid="button-pick-brand-image"
                      >
                        <Library className="w-3.5 h-3.5" />
                        {showBrandImagePicker ? "Hide" : "Visual/Brand Assets"}
                      </Button>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Upload a clean replacement for social delivery, paste a URL, or choose from Visual/Brand Assets.
                    </p>
                    {showBrandImagePicker && (
                      <div className="border rounded-lg p-3 mt-2 bg-muted/30 space-y-2">
                        <div className="flex items-center justify-between">
                          <Label className="text-xs text-muted-foreground">Select an image from Visual/Brand Assets</Label>
                          {brandAssetCategories.length > 0 && (
                            <span className="text-[10px] text-muted-foreground">{brandImages.length} image{brandImages.length !== 1 ? "s" : ""}</span>
                          )}
                        </div>
                        {/* Category filter pills */}
                        {brandAssetCategories.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => setBrandPickerCategory("all")}
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors ${brandPickerCategory === "all" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
                              data-testid="pill-brand-picker-all"
                            >
                              All
                            </button>
                            {brandAssetCategories.map(cat => (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() => setBrandPickerCategory(brandPickerCategory === cat.id ? "all" : cat.id)}
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors ${brandPickerCategory === cat.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
                                data-testid={`pill-brand-picker-${cat.id}`}
                              >
                                {cat.name}
                              </button>
                            ))}
                          </div>
                        )}
                        {brandImages.length > 0 ? (
                          <div className="grid grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                            {brandImages.map(ba => {
                              const imgUrl = ba.fileUrl || ba.url || "";
                              return (
                                <button
                                  key={ba.id}
                                  type="button"
                                  className="relative rounded border overflow-hidden aspect-square hover:ring-2 ring-primary transition-all bg-card"
                                  onClick={() => {
                                    setEditForm(f => ({ ...f, leadImageUrl: imgUrl }));
                                    setShowBrandImagePicker(false);
                                  }}
                                  data-testid={`button-brand-image-${ba.id}`}
                                >
                                  <img src={thumbnailUrl(imgUrl, 320)} alt={ba.name} className="w-full h-full object-cover" loading="lazy" onError={e => (e.currentTarget.style.display = "none")} />
                                  <div className="absolute bottom-0 left-0 right-0 bg-black/60 px-1 py-0.5">
                                    <p className="text-[9px] text-white truncate">{ba.name}</p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            {brandPickerCategory !== "all" ? "No images in this category." : "No images found in Visual/Brand Assets."}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div>
                    <Label>Title *</Label>
                    <Input value={editForm.title} onChange={e => setEditForm(f => ({ ...f, title: e.target.value }))} data-testid="input-edit-content-title" />
                        <SeoTitleSuffixHint title={editForm.title} url={editForm.url} onClip={clipped => setEditForm(f => ({ ...f, title: clipped }))} testIdPrefix="input-edit-content-title-seo" />
                  </div>
                  <div>
                    <Label>Description</Label>
                    <Textarea value={editForm.description} onChange={e => setEditForm(f => ({ ...f, description: e.target.value }))} rows={3} data-testid="input-edit-content-description" />
                  </div>
                  <div>
                    <Label className="flex items-center gap-1"><Link className="w-3.5 h-3.5" /> Source URL</Label>
                    <Input value={editForm.url} onChange={e => setEditForm(f => ({ ...f, url: e.target.value }))} placeholder="https://..." data-testid="input-edit-content-url" />
                  </div>

                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground">
                        <FileText className="w-4 h-4 mr-1" /> Full Content / Body Text <ChevronDown className="w-4 h-4 ml-auto" />
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pt-2">
                      <Textarea
                        value={editForm.content}
                        onChange={e => setEditForm(f => ({ ...f, content: e.target.value }))}
                        rows={8}
                        placeholder="Full article text, blog post body, or other content..."
                        data-testid="input-edit-content-body"
                      />
                    </CollapsibleContent>
                  </Collapsible>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <Label className="flex items-center gap-1"><Sparkles className="w-3.5 h-3.5 text-primary" /> AI Summary</Label>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleGenerateSummary}
                        disabled={generatingSummary}
                        data-testid="button-generate-ai-summary"
                      >
                        {generatingSummary ? (
                          <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> Generating...</>
                        ) : (
                          <><Sparkles className="w-3.5 h-3.5 mr-1" /> {editForm.aiSummary ? "Regenerate" : "Generate"} Summary</>
                        )}
                      </Button>
                    </div>
                    <div className="max-w-sm mb-2">
                      <DraftWritingPerspectiveControl
                        kind="asset"
                        draftId={detailAsset?.id}
                        id="summary-writing-perspective"
                        value={summaryWritingPerspective.value}
                        onChange={summaryWritingPerspective.setValue}
                      />
                    </div>
                    <Textarea value={editForm.aiSummary} onChange={e => setEditForm(f => ({ ...f, aiSummary: e.target.value }))} rows={6} placeholder={generatingSummary ? "Generating AI summary..." : "Click 'Generate Summary' to create an AI-powered summary for this asset"} data-testid="input-edit-content-ai-summary" />
                  </div>

                  <div className="border rounded-lg p-3 space-y-3 bg-muted/30">
                    <Label className="flex items-center gap-1 text-sm font-medium"><Package className="w-3.5 h-3.5" /> Product & Category</Label>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label className="text-xs text-muted-foreground">Category</Label>
                        <Select value={editForm.categoryId || "none"} onValueChange={v => setEditForm(f => ({ ...f, categoryId: v === "none" ? "" : v }))}>
                          <SelectTrigger data-testid="select-edit-content-category"><SelectValue placeholder="Select" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">No category</SelectItem>
                            {categories.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label className="text-xs text-muted-foreground">Asset Type</Label>
                        <Select value={editForm.assetType} onValueChange={v => setEditForm(f => ({ ...f, assetType: v }))}>
                          <SelectTrigger data-testid="select-edit-content-asset-type"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {Object.entries(ASSET_TYPE_LABELS).map(([v, l]) => (
                              <SelectItem key={v} value={v}>{l}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label className="text-xs text-muted-foreground">Date</Label>
                        <Input
                          type="date"
                          value={editForm.assetDate}
                          onChange={e => setEditForm(f => ({ ...f, assetDate: e.target.value }))}
                          data-testid="input-edit-content-date"
                        />
                        <p className="text-[11px] text-muted-foreground mt-1">When it went live / published.</p>
                      </div>
                      <div>
                        <Label className="text-xs text-muted-foreground">Source</Label>
                        <div className="flex items-center gap-2 h-9">
                          <Switch
                            checked={editForm.isExternal}
                            onCheckedChange={v => setEditForm(f => ({ ...f, isExternal: v }))}
                            data-testid="switch-edit-content-external"
                          />
                          <span className="text-sm">{editForm.isExternal ? "External" : "Created in Orbit"}</span>
                        </div>
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">Linked Products</Label>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="outline" className="w-full justify-between text-left font-normal" data-testid="button-edit-select-products">
                            {editForm.productIds.length ? `${editForm.productIds.length} selected` : "Select products"}
                            <ChevronDown className="w-4 h-4 ml-2 opacity-50" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent className="w-64 max-h-48 overflow-y-auto">
                          {marketProducts.map(p => (
                            <DropdownMenuCheckboxItem
                              key={p.id}
                              checked={editForm.productIds.includes(p.id)}
                              onCheckedChange={() => toggleEditProduct(p.id)}
                            >
                              {p.name}
                            </DropdownMenuCheckboxItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    {solutionAreas.length > 0 && (
                      <div>
                        <Label className="text-xs text-muted-foreground">Solution Areas</Label>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" className="w-full justify-between text-left font-normal" data-testid="button-edit-select-solution-areas">
                              {editForm.solutionAreaIds.length ? `${editForm.solutionAreaIds.length} selected` : "Select solution areas"}
                              <ChevronDown className="w-4 h-4 ml-2 opacity-50" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent className="w-64 max-h-48 overflow-y-auto">
                            {solutionAreas.map(a => (
                              <DropdownMenuCheckboxItem
                                key={a.id}
                                checked={editForm.solutionAreaIds.includes(a.id)}
                                onCheckedChange={() => setEditForm(f => ({
                                  ...f,
                                  solutionAreaIds: f.solutionAreaIds.includes(a.id)
                                    ? f.solutionAreaIds.filter(id => id !== a.id)
                                    : [...f.solutionAreaIds, a.id],
                                }))}
                              >
                                {a.name}
                              </DropdownMenuCheckboxItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {editForm.solutionAreaIds.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {editForm.solutionAreaIds.map(sid => {
                              const area = solutionAreas.find(a => a.id === sid);
                              return area ? (
                                <Badge key={sid} variant="secondary" className="gap-1 text-xs">
                                  {area.name}
                                  <X className="w-3 h-3 cursor-pointer" onClick={() => setEditForm(f => ({ ...f, solutionAreaIds: f.solutionAreaIds.filter(id => id !== sid) }))} />
                                </Badge>
                              ) : null;
                            })}
                          </div>
                        )}
                      </div>
                    )}
                    {editForm.productIds.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {editForm.productIds.map(pid => {
                          const prod = marketProducts.find(p => p.id === pid);
                          return prod ? (
                            <Badge key={pid} variant="secondary" className="gap-1">
                              {prod.name}
                              <X className="w-3 h-3 cursor-pointer" onClick={() => toggleEditProduct(pid)} />
                            </Badge>
                          ) : null;
                        })}
                      </div>
                    )}
                  </div>

                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground">
                        <Tag className="w-4 h-4 mr-1" /> Tags & Classifications <ChevronDown className="w-4 h-4 ml-auto" />
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="space-y-3 pt-2">
                      <div>
                        <Label className="text-xs text-muted-foreground">Topics</Label>
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          {[...new Set([...TOPIC_OPTIONS, ...topicTags])].map(t => (
                            <Badge
                              key={t}
                              variant={editForm.tags.topics.includes(t) ? "default" : "outline"}
                              className="cursor-pointer text-xs"
                              onClick={() => toggleEditTag("topics", t)}
                            >{t}</Badge>
                          ))}
                        </div>
                      </div>
                      <div>
                        <Label className="text-xs text-muted-foreground">Seasons / Timing</Label>
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          {SEASON_OPTIONS.map(s => (
                            <Badge
                              key={s}
                              variant={editForm.tags.seasons.includes(s) ? "default" : "outline"}
                              className="cursor-pointer text-xs"
                              onClick={() => toggleEditTag("seasons", s)}
                            >{s}</Badge>
                          ))}
                        </div>
                      </div>
                    </CollapsibleContent>
                  </Collapsible>

                  {referencingEmails.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-muted-foreground" />
                        <span className="text-sm font-medium">Referenced in Emails</span>
                        <Badge variant="secondary" className="text-xs px-1.5 py-0" data-testid="badge-referencing-email-count">{referencingEmails.length}</Badge>
                      </div>
                      <div className="space-y-1 max-h-36 overflow-y-auto">
                        {referencingEmails.map(email => (
                          <button
                            key={email.id}
                            type="button"
                            className="w-full flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-muted/60 transition-colors border border-border/50"
                            onClick={() => {
                              setEditOpen(false);
                              setDetailAsset(null);
                              navigate(`/app/marketing/email-newsletters?emailId=${email.id}`);
                            }}
                            data-testid={`button-referencing-email-${email.id}`}
                          >
                            <Mail className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                            <span className="flex-1 truncate">{email.subject}</span>
                            {email.label && (
                              <Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0">{email.label}</Badge>
                            )}
                            <ExternalLink className="w-3 h-3 shrink-0 text-muted-foreground/60" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {referencingPosts.length > 0 && (
                    <div className="space-y-1.5" ref={postsAnchorRef}>
                      <div className="flex items-center gap-1.5">
                        <Share2 className="w-3.5 h-3.5 text-muted-foreground" />
                        <span className="text-sm font-medium">Referenced in Posts</span>
                        <Badge variant="secondary" className="text-xs px-1.5 py-0" data-testid="badge-referencing-post-count">{referencingPosts.length}</Badge>
                      </div>
                      <div className="space-y-1 max-h-36 overflow-y-auto">
                        {referencingPosts.map(post => {
                          const stage = getReferencingPostStage(post);
                          const StageIcon = stage.Icon;
                          const excerpt = (post.content || "").replace(/\n/g, " ").slice(0, 80) + ((post.content || "").length > 80 ? "…" : "");
                          return (
                            <button
                              key={post.id}
                              type="button"
                              className="w-full flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-muted/60 transition-colors border border-border/50"
                              onClick={() => {
                                const href = itemDeepLinkHref({ itemType: "social", itemId: post.id, campaignId: post.campaignId });
                                setEditOpen(false);
                                setDetailAsset(null);
                                if (href) navigate(href);
                              }}
                              data-testid={`button-referencing-post-${post.id}`}
                            >
                              <Share2 className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                              <span className="flex-1 truncate">{excerpt || post.platform}</span>
                              <Badge variant="outline" className={`text-[10px] px-1 py-0 shrink-0 gap-0.5 ${stage.cls}`}>
                                <StageIcon className="w-2.5 h-2.5" /> {stage.label}
                              </Badge>
                              <Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0 capitalize">{post.platform}</Badge>
                              <ExternalLink className="w-3 h-3 shrink-0 text-muted-foreground/60" />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      className="flex-1 gap-2"
                      onClick={() => {
                        setEditOpen(false);
                        setDetailAsset(null);
                        navigate(`/app/marketing/email-newsletters?assetId=${detailAsset.id}`);
                      }}
                      data-testid="button-generate-email-from-detail"
                    >
                      <Mail className="w-4 h-4" /> Generate Email
                    </Button>
                    <Button
                      variant="outline"
                      className="flex-1 gap-2"
                      onClick={() => {
                        setEditOpen(false);
                        setDetailAsset(null);
                        navigate(`/app/marketing/campaigns?preselect=${detailAsset.id}`);
                      }}
                      data-testid="button-create-campaign-from-detail"
                    >
                      <Megaphone className="w-4 h-4" /> Instant Campaign
                    </Button>
                    <Button
                      variant="outline"
                      className="flex-1 gap-2"
                      onClick={() => {
                        setEditOpen(false);
                        setDetailAsset(null);
                        const params = new URLSearchParams({
                          fromAsset: detailAsset.id,
                          name: detailAsset.title,
                          ...(detailAsset.description ? { description: detailAsset.description } : {}),
                          ...(detailAsset.url ? { url: detailAsset.url } : {}),
                        });
                        navigate(`/app/products?${params.toString()}`);
                      }}
                      data-testid="button-create-product-from-detail"
                    >
                      <Package className="w-4 h-4" /> Create Product
                    </Button>
                    <Button
                      variant="outline"
                      className="flex-1 gap-2"
                      disabled={downloadingDocx || !editForm.content?.trim()}
                      onClick={() => downloadDocx({ ...detailAsset, title: editForm.title, content: editForm.content })}
                      data-testid="button-download-docx"
                    >
                      <Download className="w-4 h-4" /> {downloadingDocx ? "Preparing..." : "Download Word"}
                    </Button>
                    {websiteConnected && (
                      <Button
                        variant="outline"
                        className="flex-1 gap-2"
                        disabled={!editForm.content?.trim()}
                        onClick={() => setWebsitePublishOpen(true)}
                        data-testid="button-push-website"
                      >
                        <Globe className="w-4 h-4" />
                        {detailAsset.websitePostSlug ? "On website ✓" : "Post to website"}
                      </Button>
                    )}
                    <Button
                      className="flex-1"
                      disabled={!editForm.title.trim() || editMutation.isPending || uploadingLeadImage}
                      onClick={() => editMutation.mutate({ id: detailAsset.id, data: editForm })}
                      data-testid="button-save-edit-content"
                    >
                      {uploadingLeadImage ? "Uploading image..." : editMutation.isPending ? "Saving..." : "Save Changes"}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>

        <WebsitePublishDialog asset={detailAsset} open={websitePublishOpen} onOpenChange={setWebsitePublishOpen} />
        <WebsiteMcpImportDialog
          open={importDialogOpen}
          onOpenChange={setImportDialogOpen}
          onImported={() => {
            queryClient.invalidateQueries({ queryKey: ["/api/content-assets"] });
            queryClient.invalidateQueries({ queryKey: ["/api/conferences"] });
          }}
        />

        {/* Manage Categories Dialog */}
        <Dialog open={manageCategoriesOpen} onOpenChange={setManageCategoriesOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Manage Content Categories</DialogTitle>
              <DialogDescription>Add, edit, or remove content categories for your tenant.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="flex gap-2">
                <Input
                  value={newCategoryName}
                  onChange={e => setNewCategoryName(e.target.value)}
                  placeholder="New category name"
                  data-testid="input-new-category"
                />
                <Button
                  size="sm"
                  disabled={!newCategoryName.trim() || createCategoryMutation.isPending}
                  onClick={() => createCategoryMutation.mutate(newCategoryName)}
                  data-testid="button-add-category"
                >
                  Add
                </Button>
              </div>
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {categories.map(c => (
                  <div key={c.id} className="flex items-center justify-between py-1.5 px-2 rounded hover:bg-muted/50" data-testid={`category-item-${c.id}`}>
                    <span className="text-sm">{c.name}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      onClick={() => deleteCategoryMutation.mutate(c.id)}
                      data-testid={`button-delete-category-${c.id}`}
                    >
                      <X className="w-3 h-3" />
                    </Button>
                  </div>
                ))}
                {categories.length === 0 && <p className="text-sm text-muted-foreground text-center py-4">No categories yet.</p>}
              </div>
            </div>
          </DialogContent>
        </Dialog>
        <CatalogBatchImportDialog open={catalogImportOpen} onOpenChange={setCatalogImportOpen} />
      </div>
    </AppLayout>
  );
}
