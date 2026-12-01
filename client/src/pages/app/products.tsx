import React, { useState, useEffect, useMemo } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Plus, MoreHorizontal, Building2, Edit2, Loader2, Trash2, FolderOpen, Users, ExternalLink, Archive, CheckCircle, Bell, BellOff, Package, Building, Filter, Linkedin, Instagram, Twitter } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { getTabMarketId } from "@/lib/tabContext";
import { useUser } from "@/lib/userContext";
import EmptyPageState, { CardGridSkeleton } from "@/components/EmptyPageState";

interface ClientProject {
  id: string;
  name: string;
  clientName: string;
  clientDomain: string | null;
  description: string | null;
  analysisType: "company" | "product";
  productType?: string;
  status: string;
  notifyOnUpdates: boolean;
  tenantDomain: string;
  ownerUserId: string;
  createdAt: string;
  updatedAt: string;
  competitors?: any[];
  baselineProductId?: string | null;
}

const PRODUCT_TYPES = [
  { value: "product", label: "Product" },
  { value: "software", label: "Software" },
  { value: "service", label: "Service" },
  { value: "platform", label: "Platform" },
  { value: "solution", label: "Solution" },
  { value: "tool", label: "Tool" },
  { value: "framework", label: "Framework" },
  { value: "api", label: "API" },
];

interface ContextData {
  activeMarket: { id: string; name: string } | null;
}

// Per-product generated artifacts (long-form recommendations) surfaced as a
// freshness strip on each portfolio card. `tab` matches product-detail's tabs.
const PORTFOLIO_ARTIFACTS = [
  { type: "gap_analysis", label: "Gaps", tab: "gaps" },
  { type: "strategic_recommendations", label: "Recs", tab: "recommendations" },
  { type: "competitive_summary", label: "Summary", tab: "summary" },
  { type: "gtm_plan", label: "GTM", tab: "gtm_plan" },
  { type: "messaging_framework", label: "Messaging", tab: "messaging" },
  { type: "product_one_sheet", label: "One-sheet", tab: "one_sheet" },
] as const;

const ARTIFACT_STALE_AFTER_MS = 60 * 24 * 60 * 60 * 1000; // 60 days

interface ArtifactSummaryRow {
  projectId: string | null;
  type: string;
  status: string;
  lastGeneratedAt: string | null;
}

interface CreateFormData {
  name: string;
  clientName: string;
  clientDomain: string;
  description: string;
  productUrl: string;
  analysisType: "company" | "product";
  productType: string;
  notifyOnUpdates: boolean;
  linkedInUrl: string;
  instagramUrl: string;
  twitterUrl: string;
  fromAssetId: string;
}

const emptyFormData: CreateFormData = {
  name: "",
  clientName: "",
  clientDomain: "",
  description: "",
  productUrl: "",
  analysisType: "product",
  productType: "product",
  notifyOnUpdates: false,
  linkedInUrl: "",
  instagramUrl: "",
  twitterUrl: "",
  fromAssetId: "",
};

export default function Products() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useUser();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ClientProject | null>(null);
  const [formData, setFormData] = useState<CreateFormData>({ ...emptyFormData });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromAsset = params.get("fromAsset");
    if (fromAsset) {
      const tenantName = user?.company ? user.company.replace(/\.com$|\.org$|\.net$|\.io$/, "").split(".").pop() || user.company : "";
      const displayName = tenantName ? tenantName.charAt(0).toUpperCase() + tenantName.slice(1) : "";
      setFormData({
        ...emptyFormData,
        name: params.get("name") || "",
        clientName: displayName,
        description: params.get("description") || "",
        productUrl: params.get("url") || "",
        fromAssetId: fromAsset,
      });
      setIsDialogOpen(true);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [user?.company]);

  const { data: contextData } = useQuery<ContextData>({
    queryKey: ["/api/context"],
    queryFn: async () => {
      const response = await fetch("/api/context", { credentials: "include" });
      if (!response.ok) throw new Error("Failed to fetch context");
      return response.json();
    },
  });

  const { data: projects = [], isLoading, error } = useQuery<ClientProject[]>({
    queryKey: ["/api/projects"],
    queryFn: async () => {
      const response = await fetch("/api/projects", {
        credentials: "include",
      });
      if (!response.ok) {
        const data = await response.json();
        if (data.upgradeRequired) {
          throw new Error("UPGRADE_REQUIRED");
        }
        throw new Error(data.error || "Failed to fetch projects");
      }
      return response.json();
    },
    retry: false,
  });

  const { data: artifactRows = [] } = useQuery<ArtifactSummaryRow[]>({
    queryKey: ["/api/projects/artifact-summary"],
    queryFn: async () => {
      const response = await fetch("/api/projects/artifact-summary", { credentials: "include" });
      if (!response.ok) return [];
      return response.json();
    },
  });

  const artifactsByProject = useMemo(() => {
    const map = new Map<string, Map<string, ArtifactSummaryRow>>();
    for (const row of artifactRows) {
      if (!row.projectId) continue;
      let inner = map.get(row.projectId);
      if (!inner) {
        inner = new Map();
        map.set(row.projectId, inner);
      }
      const existing = inner.get(row.type);
      const existingTs = existing?.lastGeneratedAt ? new Date(existing.lastGeneratedAt).getTime() : 0;
      const nextTs = row.lastGeneratedAt ? new Date(row.lastGeneratedAt).getTime() : 0;
      if (!existing || nextTs >= existingTs) inner.set(row.type, row);
    }
    return map;
  }, [artifactRows]);

  const createProject = useMutation({
    mutationFn: async (data: CreateFormData) => {
      const payload: Record<string, unknown> = {
        name: data.name,
        clientName: data.clientName,
        clientDomain: data.clientDomain,
        description: data.description,
        analysisType: data.analysisType,
        productType: data.productType || "product",
        notifyOnUpdates: data.notifyOnUpdates,
        productUrl: data.productUrl || undefined,
      };
      if (data.fromAssetId) {
        payload.sourceContentAssetId = data.fromAssetId;
      }
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "include",
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || "Failed to create project");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      setIsDialogOpen(false);
      setFormData({ ...emptyFormData });
      toast({
        title: "Product Created",
        description: "Your product analysis has been created.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  interface ProjectUpdatePayload {
    name?: string;
    clientName?: string;
    clientDomain?: string | null;
    description?: string | null;
    status?: string;
    notifyOnUpdates?: boolean;
    analysisType?: "company" | "product";
    productType?: string;
    baselineProduct?: {
      url: string | null;
      linkedInUrl: string | null;
      instagramUrl: string | null;
      twitterUrl: string | null;
    };
  }

  const updateProject = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: ProjectUpdatePayload }) => {
      const response = await fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        credentials: "include",
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || "Failed to update project");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      setIsEditDialogOpen(false);
      setEditingProject(null);
      toast({ title: "Product Updated", description: "Your product has been updated." });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const deleteProject = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/projects/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || "Failed to delete project");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      toast({
        title: "Product Deleted",
        description: "The product has been removed.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createProject.mutate(formData);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProject) return;
    const payload: ProjectUpdatePayload = {
      name: formData.name,
      clientName: formData.clientName,
      clientDomain: formData.clientDomain || null,
      description: formData.description || null,
      notifyOnUpdates: formData.notifyOnUpdates,
      analysisType: formData.analysisType,
      productType: formData.productType || "product",
    };
    if (editingProject.baselineProductId) {
      payload.baselineProduct = {
        url: formData.productUrl || null,
        linkedInUrl: formData.linkedInUrl || null,
        instagramUrl: formData.instagramUrl || null,
        twitterUrl: formData.twitterUrl || null,
      };
    }
    updateProject.mutate({ id: editingProject.id, data: payload });
  };

  interface BaselineProductData {
    url?: string | null;
    linkedInUrl?: string | null;
    instagramUrl?: string | null;
    twitterUrl?: string | null;
  }

  const { data: baselineProductData } = useQuery<BaselineProductData | null>({
    queryKey: ["/api/products", getTabMarketId(), editingProject?.baselineProductId],
    queryFn: async () => {
      const response = await fetch(`/api/products/${editingProject?.baselineProductId}`, { credentials: "include" });
      if (!response.ok) return null;
      return response.json();
    },
    enabled: !!editingProject?.baselineProductId && isEditDialogOpen,
  });

  React.useEffect(() => {
    if (baselineProductData && isEditDialogOpen) {
      setFormData(prev => ({
        ...prev,
        productUrl: baselineProductData.url || "",
        linkedInUrl: baselineProductData.linkedInUrl || "",
        instagramUrl: baselineProductData.instagramUrl || "",
        twitterUrl: baselineProductData.twitterUrl || "",
      }));
    }
  }, [baselineProductData, isEditDialogOpen]);

  const openEditDialog = (project: ClientProject) => {
    setEditingProject(project);
    setFormData({
      ...emptyFormData,
      name: project.name,
      clientName: project.clientName,
      clientDomain: project.clientDomain || "",
      description: project.description || "",
      analysisType: project.analysisType || "product",
      productType: project.productType || "product",
      notifyOnUpdates: project.notifyOnUpdates || false,
    });
    setIsEditDialogOpen(true);
  };

  const handleStatusChange = (project: ClientProject, newStatus: string) => {
    updateProject.mutate({ id: project.id, data: { status: newStatus } });
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "active":
        return <Badge data-testid={`badge-status-active`} className="bg-green-500/20 text-green-400 border-green-500/50">Active</Badge>;
      case "completed":
        return <Badge data-testid={`badge-status-completed`} className="bg-blue-500/20 text-blue-400 border-blue-500/50">Completed</Badge>;
      case "archived":
        return <Badge data-testid={`badge-status-archived`} className="bg-gray-500/20 text-gray-400 border-gray-500/50">Archived</Badge>;
      default:
        return <Badge>{status}</Badge>;
    }
  };

  const isUpgradeRequired = error instanceof Error && error.message === "UPGRADE_REQUIRED";

  if (isUpgradeRequired) {
    return (
      <AppLayout>
        <div className="flex-1 p-4 md:p-8 overflow-y-auto">
          <div className="max-w-6xl mx-auto">
            <Card className="border-dashed border-2 bg-card/50">
              <CardContent className="flex flex-col items-center justify-center py-16">
                <Package className="h-16 w-16 text-muted-foreground mb-4" />
                <h3 className="text-xl font-semibold mb-2">Products</h3>
                <p className="text-muted-foreground text-center max-w-md mb-6">
                  Products allow you to manage your product catalog, features, and roadmap 
                  with AI-powered competitive recommendations. This feature is available on Professional 
                  and Enterprise plans.
                </p>
                <Link href="/app/settings?tab=billing">
                  <Button data-testid="button-upgrade">
                    Upgrade Your Plan
                  </Button>
                </Link>
              </CardContent>
            </Card>
          </div>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="flex-1 p-4 md:p-8 overflow-y-auto">
        <div className="max-w-6xl mx-auto">
          <div className="flex justify-between items-center mb-6">
            <div>
              <h1 className="text-2xl font-bold" data-testid="text-page-title">Products</h1>
              <p className="text-muted-foreground">
                Manage your products, features, and roadmap with competitive intelligence
              </p>
              {contextData?.activeMarket && (
                <div className="flex items-center gap-2 mt-2" data-testid="market-filter-indicator">
                  <Badge variant="secondary" className="text-xs flex items-center gap-1">
                    <Filter className="h-3 w-3" />
                    Showing products in: {contextData.activeMarket.name}
                  </Badge>
                </div>
              )}
            </div>

            <Dialog open={isDialogOpen} onOpenChange={(open) => {
              setIsDialogOpen(open);
              if (open && !formData.clientName && !formData.fromAssetId) {
                const tenantName = user?.company ? user.company.replace(/\.com$|\.org$|\.net$|\.io$/, "").split(".").pop() || user.company : "";
                const displayName = tenantName.charAt(0).toUpperCase() + tenantName.slice(1);
                setFormData(prev => ({ ...prev, clientName: displayName }));
              }
            }}>
              <DialogTrigger asChild>
                <Button data-testid="button-new-product">
                  <Plus className="mr-2 h-4 w-4" />
                  New Product
                </Button>
              </DialogTrigger>
              <DialogContent>
                <form onSubmit={handleSubmit}>
                  <DialogHeader>
                    <DialogTitle>{formData.fromAssetId ? "Create Product from Content Asset" : "Create Product"}</DialogTitle>
                    <DialogDescription>
                      {formData.fromAssetId
                        ? "Review and customize the pre-filled details from your content asset."
                        : "Create a new product to manage features and roadmap with competitive insights."}
                    </DialogDescription>
                  </DialogHeader>
                  <div className="grid gap-4 py-4">
                    <div className="grid gap-2">
                      <Label htmlFor="name">Product Name</Label>
                      <Input
                        id="name"
                        data-testid="input-product-name"
                        placeholder="e.g., Orbit Platform"
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        required
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="clientName">Client Name</Label>
                      <Input
                        id="clientName"
                        data-testid="input-client-name"
                        placeholder="e.g., Rightpoint"
                        value={formData.clientName}
                        onChange={(e) => setFormData({ ...formData, clientName: e.target.value })}
                        required
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="clientDomain">Client Domain (optional)</Label>
                      <Input
                        id="clientDomain"
                        data-testid="input-client-domain"
                        placeholder="e.g., rightpoint.com"
                        value={formData.clientDomain}
                        onChange={(e) => setFormData({ ...formData, clientDomain: e.target.value })}
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="description">Description (optional)</Label>
                      <Textarea
                        id="description"
                        data-testid="input-description"
                        placeholder="Brief description of the product..."
                        value={formData.description}
                        onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                        rows={3}
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="productUrl">Product URL (optional)</Label>
                      <Input
                        id="productUrl"
                        data-testid="input-product-url"
                        placeholder="e.g., https://myproduct.com"
                        value={formData.productUrl}
                        onChange={(e) => setFormData({ ...formData, productUrl: e.target.value })}
                      />
                      <p className="text-xs text-muted-foreground">
                        If provided, automatically creates this as your baseline product
                      </p>
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="productType">Product Type</Label>
                      <Select
                        value={formData.productType}
                        onValueChange={(v) => setFormData({ ...formData, productType: v })}
                      >
                        <SelectTrigger data-testid="select-product-type">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PRODUCT_TYPES.map(pt => (
                            <SelectItem key={pt.value} value={pt.value}>{pt.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border p-3 shadow-sm">
                      <div className="space-y-0.5">
                        <Label className="text-sm font-medium flex items-center gap-2">
                          {formData.notifyOnUpdates ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4 text-muted-foreground" />}
                          Update Notifications
                        </Label>
                        <p className="text-xs text-muted-foreground">
                          Get notified when competitor sites or social media are updated
                        </p>
                      </div>
                      <Switch
                        data-testid="switch-notifications"
                        checked={formData.notifyOnUpdates}
                        onCheckedChange={(checked) => setFormData({ ...formData, notifyOnUpdates: checked })}
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button type="submit" data-testid="button-create-product" disabled={createProject.isPending}>
                      {createProject.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Create Product
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>

          {isLoading ? (
            <CardGridSkeleton cards={6} />
          ) : projects.length === 0 ? (
            <EmptyPageState
              icon={<Package className="h-5 w-5" />}
              title="No Products Yet"
              description="Create your first product to manage features and roadmap with competitive insights."
              primaryAction={{
                label: "Create Your First Product",
                icon: <Plus className="h-4 w-4" />,
                onClick: () => setIsDialogOpen(true),
                testId: "button-create-first-product",
              }}
              learnMoreHref="/app/guide"
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {projects.map((project) => (
                <Card key={project.id} className="hover:border-primary/50 transition-colors" data-testid={`card-project-${project.id}`}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <Building2 className="h-5 w-5" />
                        </div>
                        <div>
                          <CardTitle className="text-base" data-testid={`text-project-name-${project.id}`}>
                            {project.name}
                          </CardTitle>
                          <CardDescription className="text-sm" data-testid={`text-client-name-${project.id}`}>
                            {project.clientName}
                          </CardDescription>
                        </div>
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8" data-testid={`button-menu-${project.id}`}>
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openEditDialog(project)} data-testid={`menu-edit-${project.id}`}>
                            <Edit2 className="mr-2 h-4 w-4" />
                            Edit Product
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {project.status !== "active" && (
                            <DropdownMenuItem onClick={() => handleStatusChange(project, "active")}>
                              <FolderOpen className="mr-2 h-4 w-4" />
                              Mark Active
                            </DropdownMenuItem>
                          )}
                          {project.status !== "completed" && (
                            <DropdownMenuItem onClick={() => handleStatusChange(project, "completed")}>
                              <CheckCircle className="mr-2 h-4 w-4" />
                              Mark Completed
                            </DropdownMenuItem>
                          )}
                          {project.status !== "archived" && (
                            <DropdownMenuItem onClick={() => handleStatusChange(project, "archived")}>
                              <Archive className="mr-2 h-4 w-4" />
                              Archive
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <DropdownMenuItem onSelect={(e) => e.preventDefault()} className="text-destructive" data-testid={`menu-delete-${project.id}`}>
                                <Trash2 className="mr-2 h-4 w-4" />
                                Delete Product
                              </DropdownMenuItem>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Delete Product?</AlertDialogTitle>
                                <AlertDialogDescription>
                                  This will delete the product "{project.name}" and all associated features and roadmap items. This action cannot be undone.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction
                                  onClick={() => deleteProject.mutate(project.id)}
                                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                  data-testid={`button-confirm-delete-${project.id}`}
                                >
                                  Delete
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      {getStatusBadge(project.status)}
                      <Badge variant="outline" className="text-xs" data-testid={`badge-analysis-type-${project.id}`}>
                        {project.analysisType === "product" ? (
                          <><Package className="h-3 w-3 mr-1" /> {PRODUCT_TYPES.find(pt => pt.value === project.productType)?.label || "Product"}</>
                        ) : (
                          <><Building className="h-3 w-3 mr-1" /> Company</>
                        )}
                      </Badge>
                      {project.notifyOnUpdates && (
                        <Badge className="bg-primary/20 text-primary border-primary/50 text-xs">
                          <Bell className="h-3 w-3 mr-1" />
                          Alerts On
                        </Badge>
                      )}
                      {project.clientDomain && (
                        <a 
                          href={`https://${project.clientDomain}`} 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="text-xs text-muted-foreground hover:text-primary flex items-center gap-1"
                        >
                          {project.clientDomain}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    {project.description && (
                      <p className="text-sm text-muted-foreground line-clamp-2">
                        {project.description}
                      </p>
                    )}
                    <div className="flex items-center gap-1 flex-wrap" data-testid={`artifacts-${project.id}`}>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mr-1">
                        Collateral
                      </span>
                      {PORTFOLIO_ARTIFACTS.map((artifact) => {
                        const row = artifactsByProject.get(project.id)?.get(artifact.type);
                        const generated = row?.status === "generated";
                        const generating = row?.status === "generating";
                        const stale =
                          generated &&
                          row?.lastGeneratedAt &&
                          Date.now() - new Date(row.lastGeneratedAt).getTime() > ARTIFACT_STALE_AFTER_MS;
                        const title = generating
                          ? `${artifact.label}: generating…`
                          : generated
                            ? `${artifact.label}: generated ${row?.lastGeneratedAt ? new Date(row.lastGeneratedAt).toLocaleDateString() : ""}${stale ? " — over 60 days old" : ""}`
                            : `${artifact.label}: not generated yet — click to create`;
                        return (
                          <Link key={artifact.type} href={`/app/products/${project.id}?tab=${artifact.tab}`} title={title}>
                            <Badge
                              variant="outline"
                              className={
                                generating
                                  ? "text-[10px] px-1.5 border-primary/40 text-primary"
                                  : generated
                                    ? stale
                                      ? "text-[10px] px-1.5 border-amber-400/60 text-amber-600 dark:text-amber-400"
                                      : "text-[10px] px-1.5 border-emerald-400/60 text-emerald-600 dark:text-emerald-400"
                                    : "text-[10px] px-1.5 text-muted-foreground/60 border-dashed"
                              }
                            >
                              {generating ? "… " : generated ? "✓ " : ""}
                              {artifact.label}
                            </Badge>
                          </Link>
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t">
                      <span className="text-xs text-muted-foreground">
                        Created {new Date(project.createdAt).toLocaleDateString()}
                      </span>
                      <div className="flex items-center gap-2">
                        <Link href={`/app/products/${project.id}`}>
                          <Button variant="outline" size="sm" data-testid={`button-view-${project.id}`}>
                            View Product
                          </Button>
                        </Link>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>

      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
        <DialogContent className="max-w-2xl">
          <form onSubmit={handleEditSubmit}>
            <DialogHeader>
              <DialogTitle>Edit Product</DialogTitle>
              <DialogDescription>
                Update the product details.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="edit-name">Product Name</Label>
                  <Input
                    id="edit-name"
                    data-testid="input-edit-project-name"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    required
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edit-clientName">Client Name</Label>
                  <Input
                    id="edit-clientName"
                    data-testid="input-edit-client-name"
                    value={formData.clientName}
                    onChange={(e) => setFormData({ ...formData, clientName: e.target.value })}
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="edit-clientDomain">Client Domain (optional)</Label>
                  <Input
                    id="edit-clientDomain"
                    data-testid="input-edit-client-domain"
                    placeholder="e.g., rightpoint.com"
                    value={formData.clientDomain}
                    onChange={(e) => setFormData({ ...formData, clientDomain: e.target.value })}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edit-analysisType">Analysis Type</Label>
                  <Select
                    value={formData.analysisType}
                    onValueChange={(v) => setFormData({ ...formData, analysisType: v as "company" | "product" })}
                  >
                    <SelectTrigger data-testid="select-edit-analysis-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="product">
                        <span className="flex items-center gap-1"><Package className="h-3 w-3" /> Product</span>
                      </SelectItem>
                      <SelectItem value="company">
                        <span className="flex items-center gap-1"><Building className="h-3 w-3" /> Company</span>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {formData.analysisType === "product" && (
                  <div className="grid gap-2">
                    <Label htmlFor="edit-productType">Product Type</Label>
                    <Select
                      value={formData.productType}
                      onValueChange={(v) => setFormData({ ...formData, productType: v })}
                    >
                      <SelectTrigger data-testid="select-edit-product-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PRODUCT_TYPES.map(pt => (
                          <SelectItem key={pt.value} value={pt.value}>{pt.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-description">Description (optional)</Label>
                <Textarea
                  id="edit-description"
                  data-testid="input-edit-description"
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  rows={3}
                />
              </div>
              {editingProject?.baselineProductId && (
                <>
                  <div className="grid gap-2">
                    <Label htmlFor="edit-productUrl">Product URL</Label>
                    <Input
                      id="edit-productUrl"
                      data-testid="input-edit-product-url"
                      placeholder="https://myproduct.com"
                      value={formData.productUrl}
                      onChange={(e) => setFormData({ ...formData, productUrl: e.target.value })}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="grid gap-2">
                      <Label htmlFor="edit-linkedInUrl" className="flex items-center gap-1">
                        <Linkedin className="h-3 w-3" /> LinkedIn
                      </Label>
                      <Input
                        id="edit-linkedInUrl"
                        data-testid="input-edit-linkedin-url"
                        placeholder="https://linkedin.com/company/..."
                        value={formData.linkedInUrl}
                        onChange={(e) => setFormData({ ...formData, linkedInUrl: e.target.value })}
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="edit-instagramUrl" className="flex items-center gap-1">
                        <Instagram className="h-3 w-3" /> Instagram
                      </Label>
                      <Input
                        id="edit-instagramUrl"
                        data-testid="input-edit-instagram-url"
                        placeholder="https://instagram.com/..."
                        value={formData.instagramUrl}
                        onChange={(e) => setFormData({ ...formData, instagramUrl: e.target.value })}
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="edit-twitterUrl" className="flex items-center gap-1">
                        <Twitter className="h-3 w-3" /> Twitter/X
                      </Label>
                      <Input
                        id="edit-twitterUrl"
                        data-testid="input-edit-twitter-url"
                        placeholder="https://x.com/..."
                        value={formData.twitterUrl}
                        onChange={(e) => setFormData({ ...formData, twitterUrl: e.target.value })}
                      />
                    </div>
                  </div>
                </>
              )}
              <div className="flex items-center justify-between rounded-lg border p-3 shadow-sm">
                <div className="space-y-0.5">
                  <Label className="text-sm font-medium flex items-center gap-2">
                    {formData.notifyOnUpdates ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4 text-muted-foreground" />}
                    Update Notifications
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Get notified when competitor sites or social media are updated
                  </p>
                </div>
                <Switch
                  data-testid="switch-edit-notifications"
                  checked={formData.notifyOnUpdates}
                  onCheckedChange={(checked) => setFormData({ ...formData, notifyOnUpdates: checked })}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="submit" data-testid="button-save-project" disabled={updateProject.isPending}>
                {updateProject.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save Changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
