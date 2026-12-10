import { useState, useMemo, useEffect, useRef, useSyncExternalStore } from "react";
import { PersonalViewControls } from "@/components/personal-view-controls";
import { usePersonalViews } from "@/hooks/use-personal-views";
import { marketingCampaignViewSchema, marketingCampaignViewDefaults } from "@/lib/personal-view-schemas";
import { thumbnailUrl } from "@/components/ui/optimized-thumbnail";
import { z } from "zod";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getTabMarketId, getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import { LayoutList, Plus, ArrowRight, Lock, Calendar, ChevronRight, ChevronLeft, Check, Copy, Search, Sparkles, Network, Share2, FileText } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { PaginationFooter, type PaginatedEnvelope, usePersistedPageSize } from "@/components/ui/pagination-footer";
import { CampaignGridSkeleton } from "@/components/ui/skeletons";
import { Link, useSearch, useLocation } from "wouter";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import { ChevronDown, Package } from "lucide-react";
import { format, addDays } from "date-fns";
import { matchesTopicFilter } from "@/components/marketing/catalog-selection";
import { CampaignBriefImport, matchPersonaIds, type ConfirmedBrief } from "@/components/campaigns/CampaignBriefImport";

interface Campaign {
  id: string;
  name: string;
  description?: string;
  status: string;
  campaignType?: string;
  objective?: string;
  goal?: string;
  audiencePersonaIds?: string[];
  startDate?: string;
  endDate?: string;
  numberOfDays?: number;
  includeSaturday?: boolean;
  includeSunday?: boolean;
  productIds?: string[];
  createdAt: string;
  childCount?: number;
  parentCampaignId?: string | null;
  postCount?: number;
  briefCount?: number;
}

interface Persona {
  id: string;
  name: string;
  role?: string;
  isIcp?: boolean;
}

const CAMPAIGN_TYPE_OPTIONS: { value: string; label: string; hint: string }[] = [
  { value: "theme", label: "Theme", hint: "Ongoing awareness push around a point of view" },
  { value: "event", label: "Event", hint: "Promote a webinar, conference, or dated event" },
  { value: "offering", label: "Offering", hint: "Launch or spotlight a product / service" },
  { value: "product_release", label: "Product release", hint: "Ramp up to a release date, then amplify for 30+ days" },
];

interface CampaignIdea {
  title: string;
  campaignType: string;
  objective: string;
  suggestedAudience: string[];
  rationale: string;
  signals: string[];
}

interface SubjectNews {
  subject: string;
  headlines: { title: string; source: string; url: string; snippet: string }[];
}

interface MarketProduct {
  id: string;
  name: string;
  isBaseline: boolean;
}

interface ContentAsset {
  id: string;
  title: string;
  description?: string;
  leadImageUrl?: string;
  url?: string;
  status?: string;
  categoryId?: string;
  createdAt?: string;
  tags?: { topics?: string[]; seasons?: string[]; locations?: string[] };
}

interface ContentCategory {
  id: string;
  name: string;
}

interface SocialAccount {
  id: string;
  platform: string;
  accountName: string;
  status?: string;
}

const STATUS_COLORS: Record<string, string> = {
  draft: "secondary",
  active: "default",
  completed: "outline",
  archived: "destructive",
  deleted: "destructive",
};

const STEPS = ["Details", "Assets", "Accounts", "Schedule"];

const stepSchemas = [
  z.object({
    name: z.string().trim().min(1, "Campaign name is required"),
  }),
  z.object({}),
  z.object({}),
  z.object({
    startDate: z.string().min(1, "Start date is required"),
    numberOfDays: z
      .number({ invalid_type_error: "Enter a number of days" })
      .int("Days must be a whole number")
      .min(1, "Must run for at least 1 day")
      .max(365, "Days cannot exceed 365"),
  }),
] as const;

function calculateEndDate(startDate: string, numberOfDays: number, includeSat: boolean, includeSun: boolean): Date {
  const start = new Date(startDate);
  let daysAdded = 0;
  let current = new Date(start);
  while (daysAdded < numberOfDays) {
    current = addDays(current, 1);
    const dow = current.getDay();
    if (dow === 0 && !includeSun) continue;
    if (dow === 6 && !includeSat) continue;
    daysAdded++;
  }
  return current;
}

export default function CampaignsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const searchString = useSearch();
  const params = new URLSearchParams(searchString);
  const preselectedAssetId = params.get("preselect");
  const handedAssetIds = Array.from(new Set((params.get("assets") || "").split(",").filter(Boolean)));
  const initialAssetIds = handedAssetIds.length ? handedAssetIds : preselectedAssetId ? [preselectedAssetId] : [];
  const briefingAction = params.get("briefingAction");
  const recommendationContext = params.get("recommendation");
  const prefillContext = briefingAction
    ? `Address this intelligence action item: ${briefingAction}`
    : recommendationContext
    ? `Address this strategic recommendation: ${recommendationContext}`
    : "";

  // Open the create flow immediately when arriving from a preselected asset
  // or an "Act on this insight" handoff (briefing/recommendation prefill).
  const isInstant = initialAssetIds.length > 0 || !!prefillContext;
  const [addOpen, setAddOpen] = useState(isInstant);
  const [step, setStep] = useState(0);
  const [stepAttempted, setStepAttempted] = useState<Record<number, boolean>>({});
  const [assetSearch, setAssetSearch] = useState("");
  const [assetCategoryFilter, setAssetCategoryFilter] = useState<string>("all");
  const [assetDateRange, setAssetDateRange] = useState<string>("all");
  const [assetTopicFilter, setAssetTopicFilter] = useState<string[]>([]);
  const [assetTagMatch, setAssetTagMatch] = useState<"any" | "all">("any");
  const [form, setForm] = useState({
    name: prefillContext ? `Campaign: ${(briefingAction || recommendationContext || "").substring(0, 50)}` : "",
    description: prefillContext,
    campaignType: "theme",
    objective: prefillContext,
    goal: "",
    selectedPersonaIds: [] as string[],
    selectedAssetIds: initialAssetIds,
    selectedSocialIds: [] as string[],
    selectedProductIds: [] as string[],
    startDate: format(new Date(), "yyyy-MM-dd"),
    numberOfDays: 7,
    includeSaturday: false,
    includeSunday: false,
    briefOnlyMode: false,
    dailyRotation: false,
    postingTime: "09:00",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  });
  const contextSnapshot = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  const contextRef = useRef(contextSnapshot);
  const initialContextRef = useRef(contextSnapshot);
  const formContextRef = useRef(contextSnapshot);
  contextRef.current = contextSnapshot;

  // Campaign ideation (step 0 assist): scan news + intelligence + grounding to
  // suggest candidate campaigns the user can adopt or bypass.
  const [ideaMessage, setIdeaMessage] = useState(prefillContext);
  const [ideaSubjects, setIdeaSubjects] = useState("");
  const [ideas, setIdeas] = useState<CampaignIdea[] | null>(null);
  const [ideaAsOf, setIdeaAsOf] = useState<string | null>(null);
  // The scanned news + adopted idea behind this campaign, frozen onto it at
  // creation as "founding signals". Cleared on reset.
  const [ideaNews, setIdeaNews] = useState<SubjectNews[]>([]);
  const [adoptedIdea, setAdoptedIdea] = useState<CampaignIdea | null>(null);
  useEffect(() => {
    if (initialContextRef.current === contextSnapshot) return;
    initialContextRef.current = contextSnapshot;
    formContextRef.current = contextSnapshot;
    setAddOpen(false);
    setForm({
      name: "", description: prefillContext, campaignType: "theme", objective: prefillContext, goal: "",
      selectedPersonaIds: [], selectedAssetIds: [], selectedSocialIds: [], selectedProductIds: [],
      startDate: format(new Date(), "yyyy-MM-dd"), numberOfDays: 7, includeSaturday: false, includeSunday: false,
      briefOnlyMode: false, dailyRotation: false, postingTime: "09:00", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    });
    setStep(0); setStepAttempted({}); setAssetSearch(""); setAssetCategoryFilter("all"); setAssetDateRange("all");
    setAssetTopicFilter([]); setAssetTagMatch("any"); setIdeaMessage(prefillContext); setIdeaSubjects("");
    setIdeas(null); setIdeaAsOf(null); setIdeaNews([]); setAdoptedIdea(null);
  }, [contextSnapshot, prefillContext]);

  const stepFieldErrors = useMemo(() => {
    const result = stepSchemas[step].safeParse(form as any);
    if (result.success) return {} as Record<string, string>;
    const errs: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path[0] as string;
      if (key && !errs[key]) errs[key] = issue.message;
    }
    return errs;
  }, [step, form]);
  const isStepValid = Object.keys(stepFieldErrors).length === 0;
  const showStepErrors = !!stepAttempted[step];

  const advanceStep = (next: number) => {
    if (!isStepValid) {
      setStepAttempted((prev) => ({ ...prev, [step]: true }));
      return;
    }
    setStep(next);
  };

  const resetForm = () => {
    setForm({
      name: "", description: "",
      campaignType: "theme", objective: "", goal: "",
      selectedPersonaIds: [],
      selectedAssetIds: initialAssetIds,
      selectedSocialIds: [],
      selectedProductIds: [],
      startDate: format(new Date(), "yyyy-MM-dd"),
      numberOfDays: 7, includeSaturday: false, includeSunday: false,
      briefOnlyMode: false,
      dailyRotation: false,
      postingTime: "09:00",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    });
    setStep(0);
    setStepAttempted({});
    setAssetSearch("");
    setAssetCategoryFilter("all");
    setAssetDateRange("all");
    setAssetTopicFilter([]);
    setAssetTagMatch("any");
    setIdeaMessage(prefillContext);
    setIdeaSubjects("");
    setIdeas(null);
    setIdeaAsOf(null);
    setIdeaNews([]);
    setAdoptedIdea(null);
  };

  const isAllowed = useFeatureFlag("campaigns");

  const [campaignPage, setCampaignPage] = useState(1);
  const [CAMPAIGNS_PAGE_SIZE, setCampaignsPageSize] = usePersistedPageSize("campaigns");
  const personalViews = usePersonalViews({ surface: "marketing-campaigns", schema: marketingCampaignViewSchema, defaults: marketingCampaignViewDefaults });
  const [campaignSearch, setCampaignSearch] = personalViews.field("campaignSearch");
  const [statusFilter, setStatusFilter] = personalViews.field("statusFilter");
  const debouncedCampaignSearch = useDebouncedValue(campaignSearch, 300);

  useEffect(() => {
    setCampaignPage(1);
  }, [debouncedCampaignSearch, CAMPAIGNS_PAGE_SIZE, statusFilter]);

  const { data: campaignsPage, isLoading } = useQuery<PaginatedEnvelope<Campaign>>({
    queryKey: ["/api/campaigns", contextSnapshot, getTabMarketId(), "paginated", { page: campaignPage, pageSize: CAMPAIGNS_PAGE_SIZE, q: debouncedCampaignSearch, status: statusFilter }],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(campaignPage), pageSize: String(CAMPAIGNS_PAGE_SIZE) });
      if (debouncedCampaignSearch) params.set("q", debouncedCampaignSearch);
      if (statusFilter !== "all") params.set("status", statusFilter);
      const r = await fetch(`/api/campaigns?${params.toString()}`, { credentials: "include" });
      if (!r.ok) return { items: [], total: 0, hasMore: false, page: campaignPage, pageSize: CAMPAIGNS_PAGE_SIZE };
      return r.json();
    },
    enabled: isAllowed,
    placeholderData: (prev) => prev,
  });

  const campaigns = campaignsPage?.items ?? [];
  const campaignsTotal = campaignsPage?.total ?? 0;
  const campaignsHasMore = campaignsPage?.hasMore ?? false;

  const { data: allAssets = [] } = useQuery<ContentAsset[]>({
    queryKey: ["/api/content-assets", contextSnapshot, getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/content-assets", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });
  const { data: topicTags = [] } = useQuery<string[]>({
    queryKey: ["/api/content-topic-tags", contextSnapshot, getTabMarketId()],
    queryFn: async () => { const r = await fetch("/api/content-topic-tags", { credentials: "include" }); return r.ok ? r.json() : []; },
  });

  const { data: categories = [] } = useQuery<ContentCategory[]>({
    queryKey: ["/api/content-categories", contextSnapshot, getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/content-categories", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  const { data: personasRaw = [] } = useQuery<Persona[]>({
    queryKey: ["/api/personas", contextSnapshot, getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/personas", { credentials: "include" });
      if (!r.ok) return [];
      const data = await r.json();
      // /api/personas may return an array or a paginated envelope.
      return Array.isArray(data) ? data : data?.items ?? [];
    },
    enabled: isAllowed,
  });
  // ICP personas first, so the audience picker leads with the canonical profiles.
  const personas = useMemo(
    () => [...personasRaw].sort((a, b) => Number(b.isIcp ?? false) - Number(a.isIcp ?? false)),
    [personasRaw],
  );

  const activeAssets = useMemo(() => allAssets.filter(a => a.status !== "archived"), [allAssets]);

  const filteredAssets = useMemo(() => {
    let list = activeAssets;
    if (assetCategoryFilter !== "all") {
      list = list.filter(a => a.categoryId === assetCategoryFilter);
    }
    if (assetDateRange !== "all") {
      const now = new Date();
      const cutoff = new Date(now);
      if (assetDateRange === "7d") cutoff.setDate(now.getDate() - 7);
      else if (assetDateRange === "30d") cutoff.setDate(now.getDate() - 30);
      else if (assetDateRange === "90d") cutoff.setDate(now.getDate() - 90);
      else if (assetDateRange === "1y") cutoff.setFullYear(now.getFullYear() - 1);
      list = list.filter(a => a.createdAt && new Date(a.createdAt) >= cutoff);
    }
    if (assetSearch.trim()) {
      const q = assetSearch.toLowerCase();
      list = list.filter(a =>
        a.title.toLowerCase().includes(q) ||
        (a.description || "").toLowerCase().includes(q)
      );
    }
    if (assetTopicFilter.length) {
      list = list.filter(a => matchesTopicFilter(a.tags?.topics, assetTopicFilter, assetTagMatch));
    }
    return list;
  }, [activeAssets, assetSearch, assetCategoryFilter, assetDateRange, assetTopicFilter, assetTagMatch]);

  const categoryName = (id?: string) => categories.find(c => c.id === id)?.name;

  const instantNameSet = useRef(false);
  useEffect(() => {
    if (isInstant && preselectedAssetId && allAssets.length > 0 && !instantNameSet.current) {
      const asset = allAssets.find(a => a.id === preselectedAssetId);
      if (asset) {
        instantNameSet.current = true;
        setForm(f => ({ ...f, name: `Campaign: ${asset.title}` }));
      }
    }
  }, [isInstant, preselectedAssetId, allAssets]);

  const { data: allSocialAccounts = [] } = useQuery<SocialAccount[]>({
    queryKey: ["/api/social-accounts", contextSnapshot, getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/social-accounts", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  const { data: marketProducts = [] } = useQuery<MarketProduct[]>({
    queryKey: ["/api/marketing/products", contextSnapshot, getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/marketing/products", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
    enabled: isAllowed,
  });

  const toggleProduct = (id: string) => {
    setForm(f => ({
      ...f,
      selectedProductIds: f.selectedProductIds.includes(id)
        ? f.selectedProductIds.filter(x => x !== id)
        : [...f.selectedProductIds, id],
    }));
  };

  const productName = (id: string) => marketProducts.find(p => p.id === id)?.name;

  const computedEndDate = useMemo(() => {
    if (!form.startDate || !form.numberOfDays) return null;
    return calculateEndDate(form.startDate, form.numberOfDays, form.includeSaturday, form.includeSunday);
  }, [form.startDate, form.numberOfDays, form.includeSaturday, form.includeSunday]);
  const rotationAssetsValid = form.selectedAssetIds.length > 0 && form.selectedAssetIds.every(assetId => {
    const asset = allAssets.find(item => item.id === assetId);
    return !!asset && asset.status !== "archived" && !!asset.url && !!asset.leadImageUrl;
  });
  const rotationAccountsValid = form.selectedSocialIds.length > 0 && form.selectedSocialIds.every(accountId => {
    const account = allSocialAccounts.find(item => item.id === accountId);
    return !!account && (!account.status || account.status === "active");
  });
  const currentDate = new Date();
  const localToday = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}-${String(currentDate.getDate()).padStart(2, "0")}`;
  const rotationStartDateValid = form.startDate >= localToday;

  // Fill the form from details the user confirmed in an uploaded brief.
  const applyBrief = (b: ConfirmedBrief) => {
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const list = (v: unknown) => (Array.isArray(v) ? v.join(", ") : "");
    const details = [
      b.message && `Key message: ${str(b.message)}`,
      b.audience && `Audience: ${str(b.audience)}`,
      b.targetRoles && `Target roles: ${list(b.targetRoles)}`,
      b.industries && `Industries: ${list(b.industries)}`,
      b.geographies && `Locations: ${list(b.geographies)}`,
      b.themes && `Themes: ${list(b.themes)}`,
      b.callToAction && `Call to action: ${str(b.callToAction)}`,
      b.eventName && `Event: ${str(b.eventName)}${b.eventDate ? ` (${str(b.eventDate)})` : ""}`,
      b.notes && `Other requirements: ${str(b.notes)}`,
    ].filter(Boolean).join("\n");
    const personaIds = matchPersonaIds(personasRaw, b);
    setForm(f => {
      const next = { ...f };
      if (b.name) next.name = str(b.name);
      if (b.objective || b.message) next.objective = str(b.objective || b.message);
      if (b.goal) next.goal = str(b.goal);
      if (details) next.description = details;
      if (b.eventName || b.eventDate) next.campaignType = "event";
      if (personaIds.length) next.selectedPersonaIds = Array.from(new Set([...f.selectedPersonaIds, ...personaIds]));
      const start = str(b.startDate);
      if (start && start >= localToday) next.startDate = start;
      const end = str(b.endDate);
      if (end && end >= next.startDate) {
        const days = Math.round((new Date(`${end}T00:00:00`).getTime() - new Date(`${next.startDate}T00:00:00`).getTime()) / 86_400_000) + 1;
        if (days >= 1) next.numberOfDays = Math.min(days, 365);
      }
      return next;
    });
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const startedInContext = getTabContextSnapshot();
      if (startedInContext !== contextRef.current || startedInContext !== formContextRef.current) throw new Error("Workspace changed. Reopen the campaign form in the selected workspace.");
      const endDate = computedEndDate ? computedEndDate.toISOString() : undefined;
      const r = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: form.name,
          description: form.description,
          campaignType: form.campaignType,
          objective: form.objective,
          goal: form.goal,
          audiencePersonaIds: form.selectedPersonaIds,
          startDate: form.startDate ? new Date(form.startDate).toISOString() : undefined,
          endDate,
          numberOfDays: form.numberOfDays,
          includeSaturday: form.includeSaturday,
          includeSunday: form.includeSunday,
          briefOnlyMode: form.briefOnlyMode,
          assetIds: form.selectedAssetIds,
          socialAccountIds: form.selectedSocialIds,
          productIds: form.selectedProductIds,
          foundingSignalsInput: (ideaNews.length || adoptedIdea)
            ? { news: ideaNews, signals: adoptedIdea?.signals ?? [], intelAsOf: ideaAsOf }
            : undefined,
        }),
      });
      if (!r.ok) {
        const text = await r.text();
        let msg = "Campaign creation failed";
        try { msg = JSON.parse(text).error || msg; } catch { msg = text || msg; }
        throw new Error(msg);
      }
      const campaign = await r.json() as { id: string };
      if (startedInContext !== getTabContextSnapshot()) throw new Error("Workspace changed before the campaign could finish. Reopen it in the selected workspace.");
      return { campaign, startedInContext };
    },
    onSuccess: async ({ campaign, startedInContext }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns"] });
      if (startedInContext !== getTabContextSnapshot()) return;
      const rotationSetup = form.dailyRotation;
      if (rotationSetup) {
        try {
          const response = await fetch(`/api/campaigns/${campaign.id}/rotation`, {
            method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              startDate: form.startDate, numberOfDays: Number(form.numberOfDays), postingTime: form.postingTime, timeZone: form.timeZone,
              includeSaturday: form.includeSaturday, includeSunday: form.includeSunday,
              assetIds: [...form.selectedAssetIds], accountIds: [...form.selectedSocialIds],
            }),
          });
          if (startedInContext !== getTabContextSnapshot()) return;
          if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Rotation plan could not be saved");
        } catch (error) {
          toast({ title: "Campaign created; rotation setup needs attention", description: error instanceof Error ? error.message : "Open the campaign to set up its rotation.", variant: "destructive" });
        }
      }
      setAddOpen(false);
      resetForm();
      setLocation(`/app/marketing/campaigns/${campaign.id}${rotationSetup ? "?rotationSetup=1" : ""}`);
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const ideateMutation = useMutation({
    mutationFn: async () => {
      const subjects = ideaSubjects.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
      const r = await fetch("/api/campaigns/ideate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ message: ideaMessage, subjects }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed to suggest ideas");
      return r.json();
    },
    onSuccess: (data: { ideas: CampaignIdea[]; intelAsOf: string | null; news?: SubjectNews[] }) => {
      setIdeas(data.ideas ?? []);
      setIdeaAsOf(data.intelAsOf ?? null);
      setIdeaNews(Array.isArray(data.news) ? data.news : []);
      if (!data.ideas?.length) {
        toast({ title: "No ideas returned", description: "Add a message or subjects to scan, then try again." });
      }
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // Adopt an idea into the form (the user can still edit everything below).
  const applyIdea = (idea: CampaignIdea) => {
    const matched = personas
      .filter(p => idea.suggestedAudience.some(a => {
        const al = a.toLowerCase(), nl = p.name.toLowerCase();
        return al.includes(nl) || nl.includes(al);
      }))
      .map(p => p.id);
    setForm(f => ({
      ...f,
      campaignType: ["theme", "event", "offering", "product_release"].includes(idea.campaignType) ? idea.campaignType : f.campaignType,
      name: idea.title || f.name,
      objective: idea.objective || f.objective,
      selectedPersonaIds: matched.length ? matched : f.selectedPersonaIds,
    }));
    setAdoptedIdea(idea);
    setIdeas(null);
    toast({ title: "Idea applied", description: "Review and adjust the details below." });
  };

  const duplicateMutation = useMutation({
    mutationFn: async (campaignId: string) => {
      const r = await fetch(`/api/campaigns/${campaignId}/duplicate`, {
        method: "POST",
        credentials: "include",
      });
      if (!r.ok) throw new Error((await r.json()).error);
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns"] });
      toast({ title: "Campaign duplicated" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const toggleAsset = (id: string) => {
    setForm(f => ({
      ...f,
      selectedAssetIds: f.selectedAssetIds.includes(id)
        ? f.selectedAssetIds.filter(a => a !== id)
        : [...f.selectedAssetIds, id],
    }));
  };

  const toggleSocial = (id: string) => {
    setForm(f => ({
      ...f,
      selectedSocialIds: f.selectedSocialIds.includes(id)
        ? f.selectedSocialIds.filter(a => a !== id)
        : [...f.selectedSocialIds, id],
    }));
  };

  const togglePersona = (id: string) => {
    setForm(f => ({
      ...f,
      selectedPersonaIds: f.selectedPersonaIds.includes(id)
        ? f.selectedPersonaIds.filter(a => a !== id)
        : [...f.selectedPersonaIds, id],
    }));
  };

  if (!isAllowed) {
    return (
      <AppLayout>
        <div className="p-6 max-w-7xl mx-auto flex items-center justify-center min-h-[60vh]">
          <Card className="max-w-md text-center">
            <CardHeader>
              <div className="mx-auto mb-4 p-4 bg-primary/10 rounded-full w-fit">
                <Lock className="w-10 h-10 text-primary" />
              </div>
              <CardTitle>Campaigns</CardTitle>
              <CardDescription>Available on the Enterprise plan. Organize assets and social accounts into campaigns and generate AI-powered posts and emails.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild className="w-full">
                <a href="mailto:contactus@synozur.com?subject=Enterprise Plan Inquiry - Campaigns">Contact Sales</a>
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
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-campaigns-title">
              <LayoutList className="w-6 h-6" /> Campaigns
            </h1>
            <p className="text-muted-foreground text-sm mt-1">Create and manage campaigns. Use AI ideation to scan news and intelligence for starting points, then generate briefs, emails, and social posts in one place.</p>
          </div>
          <div className="flex gap-2">
          <Button asChild variant="outline" data-testid="button-content-interview">
            <Link href="/app/marketing/campaign-interview"><Sparkles className="w-4 h-4 mr-2" />Content Interview</Link>
          </Button>
          <Dialog open={addOpen} onOpenChange={v => { setAddOpen(v); if (!v) resetForm(); }}>
            <DialogTrigger asChild>
              <Button data-testid="button-new-campaign"><Plus className="w-4 h-4 mr-2" />{isInstant ? "Instant Campaign" : "New Campaign"}</Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto overflow-x-hidden">
              <DialogHeader>
                <DialogTitle>{isInstant ? "Instant Campaign" : "New Campaign"}</DialogTitle>
              </DialogHeader>

              <div className="flex items-center gap-1 mb-4">
                {STEPS.map((s, i) => (
                  <div key={s} className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        if (i > step && !isStepValid) {
                          setStepAttempted((prev) => ({ ...prev, [step]: true }));
                          return;
                        }
                        setStep(i);
                      }}
                      className={`text-xs px-2.5 py-1 rounded-full transition-colors ${
                        i === step ? "bg-primary text-primary-foreground" :
                        i < step ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"
                      }`}
                      data-testid={`step-${s.toLowerCase()}`}
                    >
                      {i < step ? <Check className="w-3 h-3 inline mr-0.5" /> : null}{s}
                    </button>
                    {i < STEPS.length - 1 && <ChevronRight className="w-3 h-3 text-muted-foreground" />}
                  </div>
                ))}
              </div>

              {step === 0 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
                    <p className="text-sm text-muted-foreground">Already have a campaign brief? Upload it and Orbit fills in this form for you to check.</p>
                    <CampaignBriefImport
                      purpose="marketing"
                      onApply={applyBrief}
                      usedFields={["name", "objective", "message", "goal", "audience", "targetRoles", "industries", "geographies", "themes", "callToAction", "eventName", "eventDate", "startDate", "endDate", "notes"]}
                      className="shrink-0"
                    />
                  </div>
                  {/* Ideation assist: combine grounding + latest intelligence + a news scan into candidate campaigns */}
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-3">
                    <div>
                      <p className="text-sm font-medium flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-primary" /> Need a starting point?
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        We'll combine your ICP, messaging &amp; positioning, GTM plan, and the latest intelligence report with a quick news scan to suggest campaigns. Optional — skip it and fill in the details yourself.
                      </p>
                    </div>
                    <div>
                      <Label className="text-xs">What's your message? (optional)</Label>
                      <Textarea
                        value={ideaMessage}
                        onChange={e => setIdeaMessage(e.target.value)}
                        placeholder="e.g. Position us as the trusted choice for zero-trust security this quarter"
                        rows={2}
                        data-testid="input-idea-message"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Subjects or companies to scan for news (optional)</Label>
                      <Input
                        value={ideaSubjects}
                        onChange={e => setIdeaSubjects(e.target.value)}
                        placeholder="comma-separated, e.g. zero trust, Acme Corp, NIST CSF 2.0"
                        data-testid="input-idea-subjects"
                      />
                    </div>
                    <Button
                      size="sm"
                      onClick={() => ideateMutation.mutate()}
                      disabled={ideateMutation.isPending}
                      data-testid="button-suggest-ideas"
                    >
                      {ideateMutation.isPending ? "Thinking…" : "Suggest campaign ideas"}
                    </Button>

                    {ideas && ideas.length > 0 && (
                      <div className="space-y-2 pt-1" data-testid="idea-list">
                        {ideaAsOf && (
                          <p className="text-[11px] text-muted-foreground">Using intelligence as of {ideaAsOf.slice(0, 10)}.</p>
                        )}
                        {ideas.map((idea, i) => (
                          <div key={i} className="rounded-md border bg-background p-2.5" data-testid={`idea-${i}`}>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-medium">{idea.title}</span>
                                  <Badge variant="secondary" className="text-[10px] capitalize">{idea.campaignType}</Badge>
                                </div>
                                <p className="text-xs text-muted-foreground mt-0.5">{idea.objective}</p>
                                {idea.rationale && <p className="text-[11px] text-muted-foreground mt-1 italic">{idea.rationale}</p>}
                                {idea.suggestedAudience.length > 0 && (
                                  <p className="text-[11px] text-muted-foreground mt-1">Audience: {idea.suggestedAudience.join(", ")}</p>
                                )}
                              </div>
                              <div className="flex flex-col gap-1 shrink-0">
                                <Button size="sm" variant="outline" className="shrink-0" onClick={() => applyIdea(idea)} data-testid={`button-use-idea-${i}`}>
                                  Use this
                                </Button>
                                {idea.signals.length > 0 && (
                                  <Link
                                    href={`/app/marketing/campaign-interview?signals=${encodeURIComponent(JSON.stringify(idea.signals))}&name=${encodeURIComponent(idea.title)}`}
                                    data-testid={`button-interview-idea-${i}`}
                                  >
                                    <Button size="sm" variant="ghost" className="w-full text-xs gap-1">
                                      <Sparkles className="w-3 h-3" /> Interview
                                    </Button>
                                  </Link>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <Label>Campaign Name *</Label>
                    <Input
                      value={form.name}
                      onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                      placeholder="e.g. Q2 2026 Product Launch"
                      aria-invalid={showStepErrors && !!stepFieldErrors.name}
                      className={showStepErrors && stepFieldErrors.name ? "border-destructive focus-visible:ring-destructive" : ""}
                      data-testid="input-campaign-name"
                    />
                    {showStepErrors && stepFieldErrors.name && (
                      <p className="text-xs text-destructive mt-1" data-testid="error-campaign-name">
                        {stepFieldErrors.name}
                      </p>
                    )}
                  </div>
                  <div>
                    <Label>Campaign Type</Label>
                    <div className="grid grid-cols-3 gap-2 mt-1">
                      {CAMPAIGN_TYPE_OPTIONS.map(opt => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setForm(f => ({ ...f, campaignType: opt.value }))}
                          className={`text-left rounded-md border p-2.5 transition-colors ${
                            form.campaignType === opt.value
                              ? "border-primary bg-primary/5 ring-1 ring-primary"
                              : "border-input hover:bg-muted/50"
                          }`}
                          data-testid={`button-campaign-type-${opt.value}`}
                        >
                          <span className="block text-sm font-medium">{opt.label}</span>
                          <span className="block text-xs text-muted-foreground mt-0.5">{opt.hint}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <Label>Objective</Label>
                    <Textarea
                      value={form.objective}
                      onChange={e => setForm(f => ({ ...f, objective: e.target.value }))}
                      placeholder="What are we promoting, and why? e.g. Drive registrations for the June security webinar."
                      rows={3}
                      data-testid="input-campaign-objective"
                    />
                  </div>
                  <div>
                    <Label>Goal</Label>
                    <Input
                      value={form.goal}
                      onChange={e => setForm(f => ({ ...f, goal: e.target.value }))}
                      placeholder="Measurable target, e.g. 200 webinar registrations"
                      data-testid="input-campaign-goal"
                    />
                  </div>
                  <div className="flex items-start justify-between gap-4 rounded-md border p-3">
                    <div className="flex-1 min-w-0">
                      <Label htmlFor="brief-only-mode" className="font-medium cursor-pointer">Focus on campaign content only</Label>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        When on, posts are generated exclusively from this campaign's brief and attached content.
                        Market positioning, competitive intelligence, and news signals are excluded.
                        Use this when promoting a specific piece of content like a blog post.
                      </p>
                    </div>
                    <Switch
                      id="brief-only-mode"
                      checked={form.briefOnlyMode}
                      onCheckedChange={v => setForm(f => ({ ...f, briefOnlyMode: v }))}
                      data-testid="switch-campaign-brief-only"
                    />
                  </div>
                  <div>
                    <Label>Audience (ICP personas)</Label>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="outline" className="w-full justify-between text-left font-normal" data-testid="button-campaign-select-personas">
                          {form.selectedPersonaIds.length ? `${form.selectedPersonaIds.length} selected` : "Who are we trying to reach?"}
                          <ChevronDown className="w-4 h-4 ml-2 opacity-50" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent className="w-72 max-h-48 overflow-y-auto">
                        {personas.length === 0 ? (
                          <div className="px-2 py-1 text-sm text-muted-foreground">No personas yet. Create personas in Marketing → Personas.</div>
                        ) : personas.map(p => (
                          <DropdownMenuCheckboxItem
                            key={p.id}
                            checked={form.selectedPersonaIds.includes(p.id)}
                            onCheckedChange={() => togglePersona(p.id)}
                            data-testid={`checkbox-campaign-persona-${p.id}`}
                          >
                            {p.name}{p.role ? ` — ${p.role}` : ""}{p.isIcp ? " (ICP)" : ""}
                          </DropdownMenuCheckboxItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <div>
                    <Label>Description</Label>
                    <Textarea
                      value={form.description}
                      onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                      placeholder="Optional extra context..."
                      rows={2}
                      data-testid="input-campaign-description"
                    />
                  </div>
                  <div>
                    <Label>Products</Label>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="outline" className="w-full justify-between text-left font-normal" data-testid="button-campaign-select-products">
                          {form.selectedProductIds.length ? `${form.selectedProductIds.length} selected` : "Select products"}
                          <ChevronDown className="w-4 h-4 ml-2 opacity-50" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent className="w-64 max-h-48 overflow-y-auto">
                        {marketProducts.length === 0 ? (
                          <div className="px-2 py-1 text-sm text-muted-foreground">No products in this market</div>
                        ) : marketProducts.map(p => (
                          <DropdownMenuCheckboxItem
                            key={p.id}
                            checked={form.selectedProductIds.includes(p.id)}
                            onCheckedChange={() => toggleProduct(p.id)}
                            data-testid={`checkbox-campaign-product-${p.id}`}
                          >
                            {p.name}
                          </DropdownMenuCheckboxItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      className="flex-1"
                      disabled={!isStepValid || createMutation.isPending}
                      onClick={() => createMutation.mutate()}
                      data-testid="button-create-now"
                    >
                      Create now
                    </Button>
                    <Button
                      className="flex-1"
                      disabled={!isStepValid}
                      onClick={() => advanceStep(1)}
                      data-testid="button-next-to-assets"
                    >
                      Configure assets &amp; accounts <ChevronRight className="w-4 h-4 ml-1" />
                    </Button>
                  </div>
                </div>
              )}

              {step === 1 && (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">Attach existing content assets as source material. Skip if this campaign is creating new content from scratch.</p>
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      value={assetSearch}
                      onChange={e => setAssetSearch(e.target.value)}
                      placeholder="Search assets..."
                      className="pl-8 h-9"
                      data-testid="input-asset-search"
                    />
                  </div>
                  <div className="flex gap-2">
                    <select
                      value={assetCategoryFilter}
                      onChange={e => setAssetCategoryFilter(e.target.value)}
                      className="h-8 rounded-md border bg-background px-2 text-xs flex-1"
                      data-testid="select-asset-category-filter"
                    >
                      <option value="all">All Categories</option>
                      {categories.map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <select
                      value={assetDateRange}
                      onChange={e => setAssetDateRange(e.target.value)}
                      className="h-8 rounded-md border bg-background px-2 text-xs flex-1"
                      data-testid="select-asset-date-range"
                    >
                      <option value="all">Any Date</option>
                      <option value="7d">Last 7 Days</option>
                      <option value="30d">Last 30 Days</option>
                      <option value="90d">Last 90 Days</option>
                      <option value="1y">Last Year</option>
                    </select>
                  </div>
                  {topicTags.length > 0 && <div className="space-y-2 rounded-md border bg-muted/20 p-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-xs text-muted-foreground">Topics</span>
                      {topicTags.map(tag => <Button key={tag} type="button" size="sm" variant={assetTopicFilter.includes(tag) ? "default" : "outline"} className="h-6 px-2 text-[11px]" onClick={() => setAssetTopicFilter(prev => prev.includes(tag) ? prev.filter(x => x !== tag) : [...prev, tag])}>{tag}</Button>)}
                      <select aria-label="Topic matching rule" value={assetTagMatch} onChange={e => setAssetTagMatch(e.target.value as "any" | "all")} className="ml-auto h-7 rounded border bg-background px-2 text-xs"><option value="any">Match any</option><option value="all">Match all</option></select>
                    </div>
                  </div>}
                  {activeAssets.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-6">No content assets available. Add assets in Digital/Web Assets first.</p>
                  ) : filteredAssets.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-6">No assets match your filters.</p>
                  ) : (
                    <div className="max-h-80 overflow-y-auto border rounded-lg divide-y">
                      {filteredAssets.map(asset => (
                        <label
                          key={asset.id}
                          className={`flex items-center gap-2 px-2 py-2 hover:bg-muted/50 cursor-pointer transition-colors ${
                            form.selectedAssetIds.includes(asset.id) ? "bg-primary/5" : ""
                          }`}
                          data-testid={`checkbox-asset-${asset.id}`}
                        >
                          <Checkbox
                            checked={form.selectedAssetIds.includes(asset.id)}
                            onCheckedChange={() => toggleAsset(asset.id)}
                            className="shrink-0"
                          />
                          {asset.leadImageUrl && (
                            <img src={thumbnailUrl(asset.leadImageUrl, 160)} alt="" className="w-12 h-8 rounded object-cover shrink-0" loading="lazy" onError={e => (e.currentTarget.style.display = "none")} />
                          )}
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium leading-tight truncate">{asset.title}</p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              {categoryName(asset.categoryId) && (
                                <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">{categoryName(asset.categoryId)}</span>
                              )}
                              {asset.createdAt && (
                                <span className="text-[10px] text-muted-foreground">{format(new Date(asset.createdAt), "MMM d, yyyy")}</span>
                              )}
                              {asset.tags?.topics?.slice(0, 3).map(topic => <Badge key={topic} variant="secondary" className="px-1 py-0 text-[9px]">{topic}</Badge>)}
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-muted-foreground">
                      {form.selectedAssetIds.length} selected{filteredAssets.length !== activeAssets.length ? ` · ${filteredAssets.length} of ${activeAssets.length} shown` : ` of ${activeAssets.length}`}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setStep(0)} className="flex-1" data-testid="button-back-to-details">
                      <ChevronLeft className="w-4 h-4 mr-1" /> Back
                    </Button>
                    <Button onClick={() => advanceStep(2)} disabled={!isStepValid} className="flex-1" data-testid="button-next-to-accounts">
                      Next: Social Accounts <ChevronRight className="w-4 h-4 ml-1" />
                    </Button>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">Select social accounts for post generation.</p>
                  {allSocialAccounts.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-6">No social accounts available. Add accounts in Social Accounts first.</p>
                  ) : (
                    <div className="max-h-80 overflow-y-auto space-y-2 border rounded-lg p-3">
                      {allSocialAccounts.map(account => (
                        <label
                          key={account.id}
                          className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/50 cursor-pointer"
                          data-testid={`checkbox-social-${account.id}`}
                        >
                          <Checkbox
                            checked={form.selectedSocialIds.includes(account.id)}
                            onCheckedChange={() => toggleSocial(account.id)}
                          />
                          <Badge variant="outline">{account.platform}</Badge>
                          <span className="text-sm">{account.accountName}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">{form.selectedSocialIds.length} account(s) selected</p>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setStep(1)} className="flex-1" data-testid="button-back-to-assets">
                      <ChevronLeft className="w-4 h-4 mr-1" /> Back
                    </Button>
                    <Button onClick={() => advanceStep(3)} disabled={!isStepValid} className="flex-1" data-testid="button-next-to-schedule">
                      Next: Schedule <ChevronRight className="w-4 h-4 ml-1" />
                    </Button>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label>Start Date</Label>
                      <Input
                        type="date"
                        value={form.startDate}
                        onChange={e => setForm(f => ({ ...f, startDate: e.target.value }))}
                        aria-invalid={showStepErrors && !!stepFieldErrors.startDate}
                        className={showStepErrors && stepFieldErrors.startDate ? "border-destructive focus-visible:ring-destructive" : ""}
                        data-testid="input-start-date"
                      />
                      {showStepErrors && stepFieldErrors.startDate && (
                        <p className="text-xs text-destructive mt-1" data-testid="error-start-date">
                          {stepFieldErrors.startDate}
                        </p>
                      )}
                    </div>
                    <div>
                      <Label>Days to Run</Label>
                      <Input
                        type="number"
                        min={1}
                        max={365}
                        value={form.numberOfDays}
                        onChange={e => {
                          const raw = e.target.value;
                          setForm(f => ({ ...f, numberOfDays: raw === "" ? (NaN as any) : parseInt(raw, 10) }));
                        }}
                        aria-invalid={showStepErrors && !!stepFieldErrors.numberOfDays}
                        className={showStepErrors && stepFieldErrors.numberOfDays ? "border-destructive focus-visible:ring-destructive" : ""}
                        data-testid="input-number-of-days"
                      />
                      {showStepErrors && stepFieldErrors.numberOfDays && (
                        <p className="text-xs text-destructive mt-1" data-testid="error-number-of-days">
                          {stepFieldErrors.numberOfDays}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-6">
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={form.includeSaturday}
                        onCheckedChange={v => setForm(f => ({ ...f, includeSaturday: v }))}
                        data-testid="switch-include-saturday"
                      />
                      <Label className="text-sm">Include Saturday</Label>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={form.includeSunday}
                        onCheckedChange={v => setForm(f => ({ ...f, includeSunday: v }))}
                        data-testid="switch-include-sunday"
                      />
                      <Label className="text-sm">Include Sunday</Label>
                    </div>
                  </div>
                  {computedEndDate && (
                    <div className="bg-muted/50 rounded-lg p-3 flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-muted-foreground" />
                      <span className="text-sm">
                        End date: <strong>{format(computedEndDate, "MMM d, yyyy")}</strong>
                      </span>
                    </div>
                  )}

                  <div className={`rounded-lg border p-3 space-y-3 ${form.dailyRotation ? "border-primary/35 bg-primary/[0.035]" : "bg-muted/20"}`}>
                    <label className="flex items-start gap-3 cursor-pointer">
                      <Switch checked={form.dailyRotation} onCheckedChange={v => setForm(f => ({ ...f, dailyRotation: v }))} />
                      <span><span className="block text-sm font-medium">Daily rotation</span><span className="block text-xs text-muted-foreground">Feature one selected item per eligible day, then create one review draft per account. Dates stay as a preview until confirmed.</span></span>
                    </label>
                    {form.dailyRotation && <>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div><Label>Posting time</Label><Input type="time" value={form.postingTime} onChange={e => setForm(f => ({ ...f, postingTime: e.target.value }))} /></div>
                        <div><Label>Timezone (IANA)</Label><Input value={form.timeZone} onChange={e => setForm(f => ({ ...f, timeZone: e.target.value }))} placeholder="America/Los_Angeles" /></div>
                      </div>
                      <div className="rounded-md bg-background/70 p-2.5">
                        <p className="text-xs font-medium">Rotation preview</p>
                        <p className="mt-1 text-xs text-muted-foreground">{form.numberOfDays} eligible days × {form.selectedSocialIds.length} accounts = {form.numberOfDays * form.selectedSocialIds.length} planned drafts. Items repeat only after a full pass where possible.</p>
                        {form.selectedAssetIds.length > form.numberOfDays && <p className="mt-1 text-xs text-amber-700">Short run: {form.selectedAssetIds.length - form.numberOfDays} item(s) will not appear. The saved randomized preview names exactly which items are uncovered.</p>}
                        {!form.selectedAssetIds.length || !form.selectedSocialIds.length ? <p className="mt-1 text-xs text-destructive">Select at least one source asset and one publishing account.</p> : null}
                        {!rotationAssetsValid && form.selectedAssetIds.length > 0 && <p className="mt-1 text-xs text-destructive">Every rotation item needs an active asset, landing-page URL, and image. Update the assets first.</p>}
                        {!rotationAccountsValid && form.selectedSocialIds.length > 0 && <p className="mt-1 text-xs text-destructive">Choose active social accounts for this rotation.</p>}
                        {!rotationStartDateValid && <p className="mt-1 text-xs text-destructive">Choose a future start date so generated drafts can be confirmed.</p>}
                      </div>
                    </>}
                  </div>

                  <div className="border rounded-lg p-3 bg-muted/30 space-y-1">
                    <p className="text-xs font-medium">Summary</p>
                    <p className="text-xs text-muted-foreground">{form.selectedAssetIds.length} asset(s), {form.selectedSocialIds.length} social account(s)</p>
                    <p className="text-xs text-muted-foreground">{form.numberOfDays} days, {form.includeSaturday ? "incl." : "excl."} Saturday, {form.includeSunday ? "incl." : "excl."} Sunday</p>
                    {form.dailyRotation && <p className="text-xs font-medium text-primary">Daily rotation · {form.postingTime} {form.timeZone}</p>}
                  </div>

                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setStep(2)} className="flex-1" data-testid="button-back-to-accounts">
                      <ChevronLeft className="w-4 h-4 mr-1" /> Back
                    </Button>
                    <Button
                      className="flex-1"
                      disabled={!form.name.trim() || createMutation.isPending || (form.dailyRotation && (!rotationAssetsValid || !rotationAccountsValid || !rotationStartDateValid || !form.timeZone.trim()))}
                      onClick={() => {
                        if (!isStepValid) {
                          setStepAttempted((prev) => ({ ...prev, [step]: true }));
                          return;
                        }
                        createMutation.mutate();
                      }}
                      data-testid="button-create-campaign"
                    >
                      {createMutation.isPending ? "Creating..." : "Create Campaign"}
                    </Button>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>
          </div>
        </div>

        <PersonalViewControls model={personalViews} />
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative max-w-md flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={campaignSearch}
              onChange={(e) => setCampaignSearch(e.target.value)}
              placeholder="Search campaigns..."
              className="pl-9"
              data-testid="input-search-campaigns"
              maxLength={300}
            />
          </div>
          <div className="flex items-center gap-1.5 flex-wrap" data-testid="status-filter-chips">
            {(["all", "draft", "active", "completed", "archived"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`text-xs px-3 py-1.5 rounded-full border transition-colors capitalize ${
                  statusFilter === s
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-background text-muted-foreground border-input hover:bg-muted/50"
                }`}
                data-testid={`filter-status-${s}`}
              >
                {s === "all" ? "All" : s}
              </button>
            ))}
          </div>
        </div>

        {isLoading && !campaignsPage ? (
          <CampaignGridSkeleton count={6} />
        ) : campaignsTotal === 0 && !debouncedCampaignSearch && statusFilter === "all" ? (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground" data-testid="text-empty-campaigns">
              No campaigns yet. Create your first campaign to start generating content.
            </CardContent>
          </Card>
        ) : campaigns.length === 0 ? (
          <Card>
            <CardContent className="space-y-3 py-12 text-center text-muted-foreground" data-testid="text-no-campaign-search-results">
              <p>
                {statusFilter !== "all" && !debouncedCampaignSearch
                  ? `No ${statusFilter} campaigns. Campaigns move to Completed automatically after their end date.`
                  : statusFilter !== "all"
                    ? `No ${statusFilter} campaigns match your search.`
                    : "No campaigns match your search."}
              </p>
              <Button variant="outline" size="sm" onClick={() => { setStatusFilter("all"); setCampaignSearch(""); }} data-testid="button-show-all-campaigns">
                Show all campaigns
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {campaigns.map(c => (
              <Card key={c.id} className="hover:shadow-md transition-shadow" data-testid={`card-campaign-${c.id}`}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="text-base leading-tight">{c.name}</CardTitle>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {c.childCount != null && c.childCount > 0 && (
                        <Badge variant="outline" className="gap-1 text-xs" data-testid={`badge-mainline-${c.id}`}>
                          <Network className="w-3 h-3" />
                          {c.childCount}
                        </Badge>
                      )}
                      <Badge variant={STATUS_COLORS[c.status] as any ?? "secondary"} className="capitalize">
                        {c.status}
                      </Badge>
                    </div>
                  </div>
                  {c.description && <CardDescription className="line-clamp-2">{c.description}</CardDescription>}
                </CardHeader>
                <CardContent className="pt-0 space-y-2">
                  {/* Campaign type badge */}
                  {c.campaignType && (
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="secondary" className="text-[10px] capitalize" data-testid={`badge-type-${c.id}`}>
                        {CAMPAIGN_TYPE_OPTIONS.find(o => o.value === c.campaignType)?.label ?? c.campaignType}
                      </Badge>
                    </div>
                  )}
                  {/* Date range */}
                  {c.startDate && (
                    <div className="flex items-center gap-1 text-xs text-muted-foreground" data-testid={`text-date-${c.id}`}>
                      <Calendar className="w-3 h-3" />
                      {format(new Date(c.startDate), "MMM d")}
                      {c.endDate && <> — {format(new Date(c.endDate), "MMM d, yyyy")}</>}
                      {c.numberOfDays && <span className="ml-1">({c.numberOfDays}d)</span>}
                    </div>
                  )}
                  {/* Post + brief counts */}
                  {((c.postCount ?? 0) > 0 || (c.briefCount ?? 0) > 0) && (
                    <div className="flex items-center gap-3 text-xs text-muted-foreground" data-testid={`text-counts-${c.id}`}>
                      {(c.postCount ?? 0) > 0 && (
                        <span className="flex items-center gap-1">
                          <Share2 className="w-3 h-3" />
                          {c.postCount} post{c.postCount !== 1 ? "s" : ""}
                        </span>
                      )}
                      {(c.briefCount ?? 0) > 0 && (
                        <span className="flex items-center gap-1">
                          <FileText className="w-3 h-3" />
                          {c.briefCount} brief{c.briefCount !== 1 ? "s" : ""}
                        </span>
                      )}
                    </div>
                  )}
                  {c.productIds && c.productIds.length > 0 && (
                    <div className="flex flex-wrap gap-1" data-testid={`campaign-products-${c.id}`}>
                      {c.productIds.map(pid => {
                        const name = productName(pid);
                        return name ? (
                          <Badge key={pid} variant="outline" className="text-[10px] gap-1">
                            <Package className="w-2.5 h-2.5" />{name}
                          </Badge>
                        ) : null;
                      })}
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">
                      Created {format(new Date(c.createdAt), "MMM d, yyyy")}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="gap-1"
                        onClick={(e) => { e.preventDefault(); duplicateMutation.mutate(c.id); }}
                        data-testid={`button-duplicate-campaign-${c.id}`}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </Button>
                      <Link href={`/app/marketing/campaigns/${c.id}`}>
                        <Button variant="ghost" size="sm" className="gap-1" data-testid={`button-open-campaign-${c.id}`}>
                          Open <ArrowRight className="w-3.5 h-3.5" />
                        </Button>
                      </Link>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {campaignsTotal > 0 && (
          <PaginationFooter
            page={campaignPage}
            pageSize={CAMPAIGNS_PAGE_SIZE}
            onPageChange={(p) => setCampaignPage(p)}
            onPageSizeChange={(s) => { setCampaignsPageSize(s); setCampaignPage(1); }}
            total={campaignsTotal}
            hasMore={campaignsHasMore}
            onPrev={() => setCampaignPage((p) => Math.max(1, p - 1))}
            onNext={() => setCampaignPage((p) => p + 1)}
            testIdPrefix="campaigns-pagination"
          />
        )}
      </div>
    </AppLayout>
  );
}
