import React, { useState, useMemo, useCallback, useEffect } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
} from "@/components/ui/alert-dialog";
import {
  Lightbulb,
  Target,
  Package,
  Search,
  Star,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Clock,
  BarChart2,
  Download,
  Upload,
  Loader2,
  ThumbsUp,
  ThumbsDown,
  RotateCcw,
  Trash2,
  MoreHorizontal,
  Mail,
  Share2,
  Handshake,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getTabMarketId } from "@/lib/tabContext";
import { exportToCSV, type CSVExportItem } from "@/lib/csv-export";
import { useToast } from "@/hooks/use-toast";
import { AssigneePicker, CommentPopoverButton, OwnerAvatar, useCollabUsers } from "@/components/collaboration/CollabComponents";
import { useUser } from "@/lib/userContext";
import { useSearch, useLocation } from "wouter";

interface ActionItem {
  id: string;
  type: "recommendation" | "feature_recommendation" | "gap";
  title: string;
  description: string;
  area: string;
  impact: string;
  status: string;
  isPriority: boolean;
  thumbsUp: number;
  thumbsDown: number;
  source: string;
  sourceId: string | null;
  productName: string | null;
  opportunity?: string;
  suggestedQuarter?: string;
  assignedTo: string | null;
  createdAt: string | null;
}

const SOURCE_PARAM: Record<string, string> = {
  recommendations: "Competitive Intelligence",
  product: "Product Roadmap",
  gaps: "Gap Analysis",
};

type DismissTarget = { mode: "single"; item: ActionItem } | { mode: "bulk" };

const DISMISS_REASONS = [
  { value: "not_relevant", label: "Not relevant to our strategy" },
  { value: "already_done", label: "Already addressed" },
  { value: "duplicate", label: "Duplicate of another item" },
  { value: "low_priority", label: "Too low priority right now" },
  { value: "other", label: "Other" },
];

function ImpactBadge({ impact }: { impact: string }) {
  const colors: Record<string, string> = {
    High: "bg-destructive/10 text-destructive border-destructive/20",
    Medium: "bg-primary/10 text-primary border-primary/20",
    Low: "status-neutral",
  };
  return (
    <Badge variant="outline" className={colors[impact] || colors.Low} data-testid={`badge-impact-${impact}`}>
      {impact}
    </Badge>
  );
}

function SourceBadge({ source }: { source: string }) {
  const config: Record<string, { icon: typeof Lightbulb; color: string }> = {
    "Competitive Intelligence": { icon: Lightbulb, color: "bg-primary/10 text-primary border-primary/20" },
    "Product Roadmap": { icon: Package, color: "status-success" },
    "Gap Analysis": { icon: Target, color: "status-warning" },
  };
  const { icon: Icon, color } = config[source] || config["Competitive Intelligence"];
  return (
    <Badge variant="outline" className={color} data-testid={`badge-source-${source.replace(/\s/g, "-")}`}>
      <Icon className="w-3 h-3 mr-1" />
      {source}
    </Badge>
  );
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case "accepted":
      return <CheckCircle2 className="w-4 h-4 text-green-400" />;
    case "dismissed":
      return <XCircle className="w-4 h-4 text-red-400" />;
    default:
      return <Clock className="w-4 h-4 text-yellow-400" />;
  }
}

export default function ActionItems({ defaultSource }: { defaultSource?: "recommendations" | "product" | "gaps" } = {}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useUser();
  const search = useSearch();

  // HubSpot push — surfaces the existing /push-task endpoint so an action item
  // becomes a Task in the rep's HubSpot workflow.
  const { data: hubspotStatus } = useQuery<{ connected: boolean }>({
    queryKey: ["/api/integrations/hubspot/status"],
    queryFn: async () => {
      const r = await fetch("/api/integrations/hubspot/status", { credentials: "include" });
      return r.ok ? r.json() : { connected: false };
    },
  });
  const hubspotConnected = !!hubspotStatus?.connected;

  const pushTaskMutation = useMutation({
    mutationFn: async (item: ActionItem) => {
      const r = await fetch("/api/integrations/hubspot/push-task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          subject: item.title.slice(0, 500),
          body: (item.description || item.title).slice(0, 20000),
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Failed to create HubSpot task");
      return data;
    },
    onSuccess: () => toast({ title: "HubSpot task created", description: "Added as a Task in HubSpot." }),
    onError: (e: any) => toast({ title: "HubSpot task failed", description: e.message, variant: "destructive" }),
  });
  const [, navigate] = useLocation();
  const idFromUrl = new URLSearchParams(search).get("id");
  // ?source=recommendations (the retired AI Recommendations page redirects
  // here), ?source=product or ?source=gaps preselect the source filter.
  // The company workspace embeds this page with defaultSource="recommendations".
  const sourceFromUrl = SOURCE_PARAM[new URLSearchParams(search).get("source") ?? defaultSource ?? ""] ?? "all";
  const isReadOnlyRole = user?.role === "Consultant";
  const [searchQuery, setSearchQuery] = useState("");
  const [filterSource, setFilterSource] = useState(sourceFromUrl);
  // Follow later ?source= changes (e.g. a link clicked while already here).
  useEffect(() => { setFilterSource(sourceFromUrl); }, [sourceFromUrl]);
  const [clearAllOpen, setClearAllOpen] = useState(false);
  const isAdmin = user?.role === "Domain Admin" || user?.role === "Global Admin";
  const [filterImpact, setFilterImpact] = useState("all");
  const [filterStatus, setFilterStatus] = useState("active");
  const [filterAssignee, setFilterAssignee] = useState<string>("all"); // "all" | "__mine__" | "__none__" | userId
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [dismissDialogOpen, setDismissDialogOpen] = useState(false);
  const [dismissTarget, setDismissTarget] = useState<DismissTarget | null>(null);
  const [dismissReason, setDismissReason] = useState("not_relevant");

  const { data: actionItems = [], isLoading } = useQuery<ActionItem[]>({
    queryKey: ["/api/action-items", getTabMarketId()],
    queryFn: async () => {
      const response = await fetch("/api/action-items", { credentials: "include" });
      if (!response.ok) return [];
      return response.json();
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: async ({ item, newStatus, reason }: { item: ActionItem; newStatus: string; reason?: string }) => {
      if (item.type === "recommendation") {
        const endpoint = newStatus === "dismissed"
          ? `/api/recommendations/${item.id}/hide`
          : `/api/recommendations/${item.id}`;
        const method = newStatus === "dismissed" ? "POST" : "PATCH";
        const body = newStatus === "dismissed"
          ? { reason: reason || "not_relevant" }
          : { status: newStatus };
        const response = await fetch(endpoint, {
          method,
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error("Failed to update status");
        return response.json();
      } else if (item.type === "feature_recommendation") {
        if (!item.sourceId) throw new Error("Feature recommendation missing product reference");
        const response = await fetch(`/api/products/${item.sourceId}/recommendations/${item.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ status: newStatus }),
        });
        if (!response.ok) throw new Error("Failed to update status");
        return response.json();
      } else if (item.type === "gap") {
        const endpoint = newStatus === "dismissed"
          ? `/api/gap-items/${encodeURIComponent(item.id)}/dismiss`
          : `/api/gap-items/${encodeURIComponent(item.id)}/accept`;
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ title: item.title, reason: reason || "not_relevant" }),
        });
        if (!response.ok) throw new Error("Failed to update status");
        return response.json();
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/action-items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recommendations"] });
      toast({ title: "Status updated" });
    },
  });

  const bulkUpdateMutation = useMutation({
    mutationFn: async ({ action, reason }: { action: "accept" | "dismiss"; reason?: string }) => {
      const selectedActionItems = actionItems.filter(item => selectedItems.has(item.id));
      const items = selectedActionItems.map(item => ({
        id: item.id,
        type: item.type,
        title: item.title,
        sourceId: item.sourceId,
      }));
      const response = await fetch("/api/action-items/bulk-update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ items, action, reason: reason || "not_relevant" }),
      });
      if (!response.ok) throw new Error("Failed to bulk update");
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/action-items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recommendations"] });
      setSelectedItems(new Set());
      toast({ title: `${data.updated} items updated` });
    },
  });

  const priorityMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/recommendations/${id}/priority`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to toggle priority");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/action-items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/recommendations"] });
    },
  });

  const invalidateItems = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/action-items"] });
    queryClient.invalidateQueries({ queryKey: ["/api/recommendations"] });
  };

  const voteMutation = useMutation({
    mutationFn: async ({ id, vote }: { id: string; vote: "up" | "down" }) => {
      const response = await fetch(`/api/recommendations/${id}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ vote }),
      });
      if (!response.ok) throw new Error("Failed to vote");
      return response.json();
    },
    onSuccess: invalidateItems,
    onError: () => toast({ title: "Couldn't record your vote", variant: "destructive" }),
  });

  const restoreMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/recommendations/${id}/restore`, { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error("Failed to restore");
      return response.json();
    },
    onSuccess: () => {
      invalidateItems();
      toast({ title: "Recommendation restored" });
    },
    onError: () => toast({ title: "Couldn't restore that recommendation", variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/recommendations/${id}`, { method: "DELETE", credentials: "include" });
      if (!response.ok) throw new Error("Failed to delete");
      return response.json();
    },
    onSuccess: () => {
      invalidateItems();
      toast({ title: "Recommendation deleted" });
    },
    onError: () => toast({ title: "Couldn't delete that recommendation", variant: "destructive" }),
  });

  // Records which kind of content a recommendation was turned into, then
  // opens the matching creation flow pre-filled with the recommendation.
  const actionMutation = useMutation({
    mutationFn: async ({ id, actionType }: { id: string; actionType: string }) => {
      const response = await fetch(`/api/recommendations/${id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ actionType }),
      });
      if (!response.ok) throw new Error("Failed to mark as actioned");
      return response.json();
    },
    onSuccess: invalidateItems,
  });

  const createContentFrom = (item: ActionItem, actionType: "email" | "social_campaign" | "outreach") => {
    const brief = encodeURIComponent(`${item.title}: ${item.description}`.slice(0, 500));
    actionMutation.mutate({ id: item.id, actionType });
    if (actionType === "email") navigate(`/app/marketing/email-newsletters?recommendation=${brief}`);
    else if (actionType === "social_campaign") navigate(`/app/marketing/campaigns?recommendation=${brief}`);
    else navigate(`/app/sales/outreach/new?goal=${brief}`);
  };

  const clearAllMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/recommendations/clear", { method: "DELETE", credentials: "include" });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to clear recommendations");
      }
      return response.json();
    },
    onSuccess: (data) => {
      invalidateItems();
      setClearAllOpen(false);
      toast({ title: data?.message || "All AI recommendations cleared" });
    },
    onError: (error: Error) => toast({ title: error.message, variant: "destructive" }),
  });

  const toggleExpanded = (id: string) => {
    setExpandedItems(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelected = (id: string) => {
    setSelectedItems(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openDismissDialog = useCallback((target: DismissTarget) => {
    setDismissTarget(target);
    setDismissReason("not_relevant");
    setDismissDialogOpen(true);
  }, []);

  const handleDismissConfirm = useCallback(() => {
    if (!dismissTarget) return;
    if (dismissTarget.mode === "single") {
      updateStatusMutation.mutate({ item: dismissTarget.item, newStatus: "dismissed", reason: dismissReason });
    } else {
      bulkUpdateMutation.mutate({ action: "dismiss", reason: dismissReason });
    }
    setDismissDialogOpen(false);
    setDismissTarget(null);
  }, [dismissTarget, dismissReason, updateStatusMutation, bulkUpdateMutation]);

  const filteredItems = useMemo(() => {
    return actionItems.filter(item => {
      if (filterSource !== "all" && item.source !== filterSource) return false;
      if (filterImpact !== "all" && item.impact !== filterImpact) return false;
      if (filterStatus === "active" && (item.status === "dismissed" || item.status === "hidden")) return false;
      if (filterStatus === "accepted" && item.status !== "accepted") return false;
      if (filterStatus === "dismissed" && item.status !== "dismissed" && item.status !== "hidden") return false;
      if (filterAssignee === "__mine__") {
        if (!user?.id || item.assignedTo !== user.id) return false;
      } else if (filterAssignee === "__none__") {
        if (item.assignedTo) return false;
      } else if (filterAssignee !== "all") {
        if (item.assignedTo !== filterAssignee) return false;
      }
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          (item.productName || "").toLowerCase().includes(q) ||
          item.area.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [actionItems, filterSource, filterImpact, filterStatus, filterAssignee, user?.id, searchQuery]);

  const collabUsersQuery = useCollabUsers();
  const collabUsers = collabUsersQuery.data?.users || [];
  const myAssignedCount = useMemo(
    () => actionItems.filter((i) => user?.id && i.assignedTo === user.id && i.status !== "dismissed" && i.status !== "hidden").length,
    [actionItems, user?.id],
  );

  const allFilteredSelected = filteredItems.length > 0 && filteredItems.every(item => selectedItems.has(item.id));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(filteredItems.map(item => item.id)));
    }
  };

  // Deep-link handling: when arriving from an email with ?id=..., expand
  // and scroll to the matching action item. Also clear filters that would
  // otherwise hide it so the user lands directly on it.
  useEffect(() => {
    if (!idFromUrl || !actionItems.length) return;
    const target = actionItems.find((i) => i.id === idFromUrl);
    if (!target) return;
    setExpandedItems((prev) => {
      if (prev.has(idFromUrl)) return prev;
      const next = new Set(prev);
      next.add(idFromUrl);
      return next;
    });
    if (target.status === "dismissed" || target.status === "hidden") {
      setFilterStatus("dismissed");
    } else if (target.status === "accepted") {
      setFilterStatus("accepted");
    }
    setFilterSource("all");
    setFilterImpact("all");
    setFilterAssignee("all");
    const t = setTimeout(() => {
      const el = document.querySelector(`[data-testid="card-action-item-${idFromUrl}"]`);
      if (el && "scrollIntoView" in el) {
        (el as HTMLElement).scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 200);
    return () => clearTimeout(t);
  }, [idFromUrl, actionItems]);

  const stats = useMemo(() => {
    const active = actionItems.filter(i => i.status !== "dismissed" && i.status !== "hidden");
    return {
      total: active.length,
      highImpact: active.filter(i => i.impact === "High").length,
      priorities: active.filter(i => i.isPriority).length,
      bySource: {
        recommendations: active.filter(i => i.type === "recommendation").length,
        features: active.filter(i => i.type === "feature_recommendation").length,
        gaps: active.filter(i => i.type === "gap").length,
      },
    };
  }, [actionItems]);

  const recommendationCountDismissed = useMemo(
    () => actionItems.filter((i) => i.type === "recommendation" && (i.status === "dismissed" || i.status === "hidden")).length,
    [actionItems],
  );

  const handleExportCSV = () => {
    const items: CSVExportItem[] = filteredItems.map(item => ({
      title: item.title,
      description: item.description,
      category: `${item.source} - ${item.area}`,
    }));
    exportToCSV(items, "action-items");
    toast({ title: "Exported", description: `${items.length} action items exported to CSV` });
  };

  const isItemActionable = (item: ActionItem) => {
    return item.status !== "dismissed" && item.status !== "hidden";
  };

  if (isLoading) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center h-64">
          <p className="text-muted-foreground">Loading action items...</p>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="mb-6">
        <div className="flex items-center justify-between mb-2">
          <div>
            <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">Action Items</h1>
            <p className="text-muted-foreground">AI recommendations, gaps, and roadmap suggestions in one list. Filter by source to focus on one kind.</p>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && stats.bySource.recommendations + recommendationCountDismissed > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setClearAllOpen(true)}
                data-testid="clear-all-recommendations"
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Clear AI recommendations
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={handleExportCSV} data-testid="button-export-csv">
              <Download className="w-4 h-4 mr-2" />
              Export CSV
            </Button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        <Card className="border-border/50" data-testid="card-stat-total">
          <CardContent className="p-4">
            <div className="text-2xl font-bold">{stats.total}</div>
            <div className="text-xs text-muted-foreground">Active Items</div>
          </CardContent>
        </Card>
        <Card className="border-border/50" data-testid="card-stat-high-impact">
          <CardContent className="p-4">
            <div className="text-2xl font-bold text-purple-400">{stats.highImpact}</div>
            <div className="text-xs text-muted-foreground">High Impact</div>
          </CardContent>
        </Card>
        <Card className="border-border/50" data-testid="card-stat-priorities">
          <CardContent className="p-4">
            <div className="text-2xl font-bold text-amber-400">{stats.priorities}</div>
            <div className="text-xs text-muted-foreground">Starred Priorities</div>
          </CardContent>
        </Card>
        <Card className="border-border/50" data-testid="card-stat-sources">
          <CardContent className="p-4">
            <div className="flex gap-2 text-xs">
              <span className="text-indigo-400">{stats.bySource.recommendations} recs</span>
              <span className="text-emerald-400">{stats.bySource.features} product</span>
              <span className="text-amber-400">{stats.bySource.gaps} gaps</span>
            </div>
            <div className="text-xs text-muted-foreground mt-1">By Source</div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search action items..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
            data-testid="input-search"
          />
        </div>
        <Select value={filterSource} onValueChange={setFilterSource}>
          <SelectTrigger className="w-[180px]" data-testid="select-source">
            <SelectValue placeholder="Source" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Sources</SelectItem>
            <SelectItem value="Competitive Intelligence">Competitive Intel</SelectItem>
            <SelectItem value="Product Roadmap">Product Roadmap</SelectItem>
            <SelectItem value="Gap Analysis">Gap Analysis</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filterImpact} onValueChange={setFilterImpact}>
          <SelectTrigger className="w-[140px]" data-testid="select-impact">
            <SelectValue placeholder="Impact" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Impact</SelectItem>
            <SelectItem value="High">High</SelectItem>
            <SelectItem value="Medium">Medium</SelectItem>
            <SelectItem value="Low">Low</SelectItem>
          </SelectContent>
        </Select>
        <Button
          variant={filterAssignee === "__mine__" ? "default" : "outline"}
          size="sm"
          className="h-9"
          onClick={() => setFilterAssignee(filterAssignee === "__mine__" ? "all" : "__mine__")}
          data-testid="button-filter-mine"
        >
          My items{myAssignedCount > 0 ? ` (${myAssignedCount})` : ""}
        </Button>
        <Select value={filterAssignee} onValueChange={setFilterAssignee}>
          <SelectTrigger className="w-[180px]" data-testid="select-assignee-filter">
            <SelectValue placeholder="Assigned to" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Anyone</SelectItem>
            <SelectItem value="__mine__">Assigned to me</SelectItem>
            <SelectItem value="__none__">Unassigned</SelectItem>
            {collabUsers.map((u) => (
              <SelectItem key={u.id} value={u.id} data-testid={`option-filter-assignee-${u.id}`}>
                {u.name || u.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tabs value={filterStatus} onValueChange={setFilterStatus} className="w-auto">
          <TabsList className="h-9">
            <TabsTrigger value="active" className="text-xs" data-testid="tab-active">Active ({actionItems.filter(i => i.status !== "dismissed" && i.status !== "hidden").length})</TabsTrigger>
            <TabsTrigger value="accepted" className="text-xs" data-testid="tab-accepted">Accepted</TabsTrigger>
            <TabsTrigger value="dismissed" className="text-xs" data-testid="tab-dismissed">Dismissed</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {selectedItems.size > 0 && (
        <div className="flex items-center gap-3 mb-4 p-3 bg-muted/50 border border-border/50 rounded-lg" data-testid="bulk-toolbar">
          <span className="text-sm font-medium" data-testid="text-selected-count">{selectedItems.size} selected</span>
          <Button
            variant="outline"
            size="sm"
            className="text-xs h-7"
            onClick={() => bulkUpdateMutation.mutate({ action: "accept" })}
            disabled={bulkUpdateMutation.isPending}
            data-testid="button-bulk-accept"
          >
            <CheckCircle2 className="w-3 h-3 mr-1" />
            Accept All
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="text-xs h-7"
            onClick={() => openDismissDialog({ mode: "bulk" })}
            disabled={bulkUpdateMutation.isPending}
            data-testid="button-bulk-dismiss"
          >
            <XCircle className="w-3 h-3 mr-1" />
            Dismiss All
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-xs h-7"
            onClick={() => setSelectedItems(new Set())}
            data-testid="button-clear-selection"
          >
            Clear
          </Button>
        </div>
      )}

      {filteredItems.length === 0 ? (
        <Card className="p-8 text-center" data-testid="card-empty-state">
          <BarChart2 className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">No action items found</h3>
          <p className="text-muted-foreground text-sm">
            {actionItems.length === 0
              ? "Run a competitive analysis to generate recommendations and identify gaps."
              : "Try adjusting your filters or search query."}
          </p>
        </Card>
      ) : (
        <div className="space-y-3" data-testid="list-action-items">
          <div className="flex items-center gap-2 px-1">
            <Checkbox
              checked={allFilteredSelected}
              onCheckedChange={toggleSelectAll}
              data-testid="checkbox-select-all"
            />
            <span className="text-xs text-muted-foreground">Select all</span>
          </div>
          {filteredItems.map((item) => {
            const isExpanded = expandedItems.has(item.id);
            const isSelected = selectedItems.has(item.id);
            return (
              <Card
                key={item.id}
                className={`border-border/50 transition-all ${item.isPriority ? "border-l-2 border-l-amber-500" : ""} ${isSelected ? "ring-1 ring-primary/50" : ""}`}
                data-testid={`card-action-item-${item.id}`}
              >
                <CardContent className="p-4">
                  <div className="flex items-start gap-3">
                    <div className="mt-1 flex items-center gap-2">
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => toggleSelected(item.id)}
                        data-testid={`checkbox-item-${item.id}`}
                      />
                      <StatusIcon status={item.status} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <button
                          onClick={() => toggleExpanded(item.id)}
                          className="text-left flex-1"
                          data-testid={`button-toggle-${item.id}`}
                        >
                          <h3 className="font-semibold text-sm leading-tight hover:text-primary transition-colors">
                            {item.title}
                          </h3>
                        </button>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <ImpactBadge impact={item.impact} />
                          <SourceBadge source={item.source} />
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
                        <span>{item.area}</span>
                        {item.productName && (
                          <>
                            <span>·</span>
                            <span className="text-primary/70">{item.productName}</span>
                          </>
                        )}
                        {item.suggestedQuarter && (
                          <>
                            <span>·</span>
                            <span>Target: {item.suggestedQuarter}</span>
                          </>
                        )}
                        {item.type !== "gap" && (
                          <>
                            <span>·</span>
                            <OwnerAvatar userId={item.assignedTo} hideUnassigned />
                          </>
                        )}
                      </div>
                      {!isExpanded && item.description && (
                        <p className="text-xs text-muted-foreground line-clamp-1">{item.description}</p>
                      )}
                      {isExpanded && (
                        <div className="mt-3 space-y-3">
                          <p className="text-sm text-muted-foreground">{item.description}</p>
                          {item.opportunity && (
                            <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-lg">
                              <div className="text-xs font-medium text-emerald-400 mb-1">Opportunity</div>
                              <p className="text-sm text-muted-foreground">{item.opportunity}</p>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            {isItemActionable(item) && (
                              <>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="text-xs h-7"
                                  onClick={() => updateStatusMutation.mutate({ item, newStatus: "accepted" })}
                                  data-testid={`button-accept-${item.id}`}
                                >
                                  <CheckCircle2 className="w-3 h-3 mr-1" />
                                  Accept
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="text-xs h-7"
                                  onClick={() => openDismissDialog({ mode: "single", item })}
                                  data-testid={`button-dismiss-${item.id}`}
                                >
                                  <XCircle className="w-3 h-3 mr-1" />
                                  Dismiss
                                </Button>
                              </>
                            )}
                            {item.type === "recommendation" && !isItemActionable(item) && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="text-xs h-7"
                                onClick={() => restoreMutation.mutate(item.id)}
                                disabled={restoreMutation.isPending}
                                data-testid={`restore-${item.id}`}
                              >
                                <RotateCcw className="w-3 h-3 mr-1" />
                                Restore
                              </Button>
                            )}
                            {item.type === "recommendation" && isItemActionable(item) && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-xs h-7"
                                  onClick={() => priorityMutation.mutate(item.id)}
                                  data-testid={`button-priority-${item.id}`}
                                >
                                  <Star className={`w-3 h-3 mr-1 ${item.isPriority ? "fill-amber-400 text-amber-400" : ""}`} />
                                  {item.isPriority ? "Unstar" : "Star"}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-xs h-7 px-2"
                                  onClick={() => voteMutation.mutate({ id: item.id, vote: "up" })}
                                  disabled={voteMutation.isPending}
                                  aria-label="Helpful"
                                  data-testid={`vote-up-${item.id}`}
                                >
                                  <ThumbsUp className="w-3 h-3 mr-1" />
                                  {item.thumbsUp || 0}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-xs h-7 px-2"
                                  onClick={() => voteMutation.mutate({ id: item.id, vote: "down" })}
                                  disabled={voteMutation.isPending}
                                  aria-label="Not helpful"
                                  data-testid={`vote-down-${item.id}`}
                                >
                                  <ThumbsDown className="w-3 h-3 mr-1" />
                                  {item.thumbsDown || 0}
                                </Button>
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button variant="ghost" size="sm" className="text-xs h-7" data-testid={`create-content-${item.id}`}>
                                      <ArrowRight className="w-3 h-3 mr-1" />
                                      Create content
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="start">
                                    <DropdownMenuItem onClick={() => createContentFrom(item, "email")}>
                                      <Mail className="h-4 w-4 mr-2" /> Create email
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => createContentFrom(item, "social_campaign")}>
                                      <Share2 className="h-4 w-4 mr-2" /> Create social campaign
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => createContentFrom(item, "outreach")}>
                                      <Handshake className="h-4 w-4 mr-2" /> Start sales outreach
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </>
                            )}
                            {(item.type === "recommendation" || item.type === "feature_recommendation") && (
                              <>
                                <AssigneePicker
                                  kind={item.type}
                                  id={item.id}
                                  value={item.assignedTo}
                                  readOnly={isReadOnlyRole}
                                />
                                <CommentPopoverButton
                                  targetKind={item.type}
                                  targetId={item.id}
                                  readOnly={isReadOnlyRole}
                                />
                              </>
                            )}
                            {hubspotConnected && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-xs h-7"
                                onClick={() => pushTaskMutation.mutate(item)}
                                disabled={pushTaskMutation.isPending && pushTaskMutation.variables?.id === item.id}
                                data-testid={`button-hubspot-task-${item.id}`}
                              >
                                {pushTaskMutation.isPending && pushTaskMutation.variables?.id === item.id ? (
                                  <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                                ) : (
                                  <Upload className="w-3 h-3 mr-1" />
                                )}
                                HubSpot task
                              </Button>
                            )}
                            {item.type === "recommendation" && !isReadOnlyRole && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button variant="ghost" size="icon" className="h-7 w-7 ml-auto" aria-label="More actions" data-testid={`more-actions-${item.id}`}>
                                    <MoreHorizontal className="w-3.5 h-3.5" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem
                                    onClick={() => deleteMutation.mutate(item.id)}
                                    className="text-destructive focus:text-destructive"
                                    data-testid={`delete-${item.id}`}
                                  >
                                    <Trash2 className="h-4 w-4 mr-2" />
                                    Delete permanently
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                    <button
                      onClick={() => toggleExpanded(item.id)}
                      className="text-muted-foreground hover:text-foreground transition-colors p-1"
                      data-testid={`button-expand-${item.id}`}
                    >
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <div className="mt-4 text-xs text-muted-foreground text-center">
        Showing {filteredItems.length} of {actionItems.length} action items
      </div>

      <AlertDialog open={clearAllOpen} onOpenChange={setClearAllOpen}>
        <AlertDialogContent data-testid="dialog-clear-recommendations">
          <AlertDialogHeader>
            <AlertDialogTitle>Clear all AI recommendations?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes every AI recommendation for this market, including dismissed ones. Gaps and product roadmap suggestions are not affected. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setClearAllOpen(false)} data-testid="button-clear-recommendations-cancel">
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => clearAllMutation.mutate()}
              disabled={clearAllMutation.isPending}
              data-testid="button-clear-recommendations-confirm"
            >
              {clearAllMutation.isPending ? "Clearing..." : "Clear all"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={dismissDialogOpen} onOpenChange={setDismissDialogOpen}>
        <AlertDialogContent data-testid="dialog-dismiss-reason">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {dismissTarget?.mode === "bulk"
                ? `Dismiss ${selectedItems.size} items`
                : "Dismiss item"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {dismissTarget?.mode === "single" && (
                <span className="block mb-2 font-medium text-foreground">
                  {dismissTarget.item.title}
                </span>
              )}
              Select a reason for dismissing. This helps improve future recommendations.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-2">
            <Select value={dismissReason} onValueChange={setDismissReason}>
              <SelectTrigger className="w-full" data-testid="select-dismiss-reason">
                <SelectValue placeholder="Select a reason" />
              </SelectTrigger>
              <SelectContent>
                {DISMISS_REASONS.map(r => (
                  <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <AlertDialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDismissDialogOpen(false);
                setDismissTarget(null);
              }}
              data-testid="button-dismiss-cancel"
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDismissConfirm}
              data-testid="button-dismiss-confirm"
            >
              Dismiss
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
