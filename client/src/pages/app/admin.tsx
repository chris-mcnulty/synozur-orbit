import React, { useState, useRef } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ObjectUploader } from "@/components/ObjectUploader";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Building2, Users, Crown, Edit, AlertCircle, Palette, Ban, Plus, Trash2, FileText, Upload, ToggleLeft, ToggleRight, Brain, CreditCard, Check, Clock, Play, Square, CheckCircle2, XCircle, Loader2, RefreshCw, AlertTriangle, ExternalLink, TicketIcon, Send, MessageSquare, Zap } from "lucide-react";
import { AiUsageDashboard } from "@/components/admin/AiUsageDashboard";
import { Textarea } from "@/components/ui/textarea";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useUser } from "@/lib/userContext";
import { useToast } from "@/hooks/use-toast";
import type { Tenant } from "@shared/schema";
import { setTabTenantId, setTabMarketId } from "@/lib/tabContext";
import { getHubspotEnrichmentHistorySummary } from "@/lib/hubspot-enrichment";

type TenantWithCounts = Tenant & { actualUserCount: number };
type Ga4HealthEntry = { status: string; propertyId: string | null; propertyName: string | null; lastSyncAt: string | null; consecutiveErrors: number };
type Ga4HealthMap = Record<string, Ga4HealthEntry>;
type BlockedDomain = {
  id: string;
  domain: string;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
};
type GlobalDocument = {
  id: string;
  name: string;
  description: string | null;
  category: string;
  fileType: string;
  originalFileName: string;
  wordCount: number;
  isActive: boolean;
  uploadedBy: string;
  createdAt: string;
  updatedAt: string;
};

type ServicePlan = {
  id: string;
  name: string;
  displayName: string;
  description: string | null;
  competitorLimit: number;
  analysisLimit: number;
  adminUserLimit: number;
  readWriteUserLimit: number;
  readOnlyUserLimit: number;
  multiMarketEnabled: boolean;
  marketLimit: number | null;
  monitoringFrequency: string | null;
  socialMonitoringEnabled: boolean | null;
  websiteMonitorEnabled: boolean | null;
  productMonitorEnabled: boolean | null;
  features: Record<string, boolean>;
  trialDays: number | null;
  monthlyPrice: number | null;
  annualPrice: number | null;
  isActive: boolean;
  isDefault: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

type FeatureDefinition = {
  key: string;
  label: string;
  description: string;
  category: string;
};

type FeatureCategory = {
  key: string;
  label: string;
};

type JobStatusInfo = {
  lastRun: string | null;
  isRunning: boolean;
  nextRun: string | null;
  description: string;
  interval: string;
};

type ScheduledJobRun = {
  id: string;
  jobType: string;
  tenantDomain: string | null;
  targetId: string | null;
  targetName: string | null;
  status: string;
  result: Record<string, any> | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
};

const JOB_TYPE_LABELS: Record<string, string> = {
  websiteCrawl: "Website Crawl",
  socialMonitor: "Social Monitor",
  websiteMonitor: "Website Monitor",
  productMonitor: "Product Monitor",
  trialReminder: "Trial Reminders",
  weeklyDigest: "Weekly Digest",
};

const GLOBAL_DOC_CATEGORIES = [
  { value: "brand_voice", label: "Brand Voice" },
  { value: "marketing_guidelines", label: "Marketing Guidelines" },
  { value: "digital_assets", label: "Digital Assets" },
  { value: "methodology", label: "Methodology" },
] as const;

const statusColors: Record<string, string> = {
  open: "bg-blue-500/10 text-blue-400 border-blue-500/30",
  in_progress: "bg-yellow-500/10 text-yellow-400 border-yellow-500/30",
  waiting: "bg-orange-500/10 text-orange-400 border-orange-500/30",
  resolved: "bg-green-500/10 text-green-400 border-green-500/30",
  closed: "bg-muted text-muted-foreground border-muted",
};

const priorityColors: Record<string, string> = {
  low: "bg-slate-500/10 text-slate-400 border-slate-500/30",
  medium: "bg-blue-500/10 text-blue-400 border-blue-500/30",
  high: "bg-orange-500/10 text-orange-400 border-orange-500/30",
  urgent: "bg-red-500/10 text-red-400 border-red-500/30",
};

function AdminSupportCard() {
  const queryClient = useQueryClient();
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [replyMessage, setReplyMessage] = useState("");
  const [isInternal, setIsInternal] = useState(false);
  // Filter / search / bulk-select state
  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState("active"); // "active" excludes closed/resolved
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [assigneeFilter, setAssigneeFilter] = useState("all"); // user id, "_unassigned", or "all"
  const [tenantFilter, setTenantFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const { data: supportData, isLoading } = useQuery({
    queryKey: ["/api/admin/support/tickets"],
    queryFn: async () => {
      const res = await fetch("/api/admin/support/tickets", { credentials: "include" });
      if (!res.ok) return { tickets: [], users: {} };
      return res.json();
    },
  });

  const { data: ticketDetail } = useQuery({
    queryKey: ["/api/support/tickets", selectedTicketId],
    queryFn: async () => {
      if (!selectedTicketId) return null;
      const res = await fetch(`/api/support/tickets/${selectedTicketId}`, { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
    enabled: !!selectedTicketId,
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const res = await fetch(`/api/support/tickets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/support/tickets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/support/tickets", selectedTicketId] });
    },
  });

  const bulkUpdate = async (data: any) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    await Promise.all(ids.map(id => fetch(`/api/support/tickets/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(data),
    })));
    setSelectedIds(new Set());
    queryClient.invalidateQueries({ queryKey: ["/api/admin/support/tickets"] });
  };

  const replyMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/support/tickets/${selectedTicketId}/replies`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ message: replyMessage, isInternal }),
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/support/tickets", selectedTicketId] });
      setReplyMessage("");
      setIsInternal(false);
    },
  });

  const allTickets = supportData?.tickets || [];
  const users = supportData?.users || {};
  const adminUsers = supportData?.adminUsers || [];

  const tenantDomains = Array.from(new Set(allTickets.map((t: any) => t.tenantDomain))).sort() as string[];

  const filteredTickets = allTickets.filter((t: any) => {
    if (statusFilter === "active" && (t.status === "closed" || t.status === "resolved")) return false;
    if (statusFilter !== "all" && statusFilter !== "active" && t.status !== statusFilter) return false;
    if (priorityFilter !== "all" && t.priority !== priorityFilter) return false;
    if (categoryFilter !== "all" && t.category !== categoryFilter) return false;
    if (assigneeFilter === "_unassigned" && t.assignedTo) return false;
    if (assigneeFilter !== "all" && assigneeFilter !== "_unassigned" && t.assignedTo !== assigneeFilter) return false;
    if (tenantFilter !== "all" && t.tenantDomain !== tenantFilter) return false;
    if (searchText.trim()) {
      const q = searchText.toLowerCase();
      const submitterName = users[t.userId]?.name?.toLowerCase() || "";
      const matches = String(t.ticketNumber).includes(q)
        || (t.subject || "").toLowerCase().includes(q)
        || (t.description || "").toLowerCase().includes(q)
        || submitterName.includes(q)
        || (t.tenantDomain || "").toLowerCase().includes(q);
      if (!matches) return false;
    }
    return true;
  });

  const visibleIds = filteredTickets.map((t: any) => t.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id: string) => selectedIds.has(id));

  const toggleSelectAllVisible = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  };

  const toggleSelected = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const ageDays = (createdAt: string) => Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 86400000));
  const ageBadgeClass = (days: number) => days >= 14
    ? "bg-red-500/10 text-red-400 border-red-500/30"
    : days >= 7
    ? "bg-orange-500/10 text-orange-400 border-orange-500/30"
    : "bg-muted text-muted-foreground border-muted";

  const exportCsv = () => {
    const headers = ["Ticket #", "Subject", "Submitter", "Tenant", "Category", "Priority", "Status", "Assigned To", "Age (days)", "Created", "Updated"];
    const rows = filteredTickets.map((t: any) => [
      t.ticketNumber,
      `"${(t.subject || "").replace(/"/g, '""')}"`,
      `"${(users[t.userId]?.name || "Unknown").replace(/"/g, '""')}"`,
      t.tenantDomain,
      t.category,
      t.priority,
      t.status,
      t.assignedTo ? (users[t.assignedTo]?.name || "Unknown") : "",
      ageDays(t.createdAt),
      new Date(t.createdAt).toISOString(),
      new Date(t.updatedAt || t.createdAt).toISOString(),
    ].join(","));
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `support-tickets-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Backwards-compat alias used by detail view below
  const tickets = filteredTickets;

  return (
    <Card data-testid="card-admin-support">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TicketIcon className="h-5 w-5 text-primary" />
          Support Tickets
        </CardTitle>
        <CardDescription>
          Manage support tickets across all tenants
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="text-center py-4 text-muted-foreground">Loading tickets...</div>
        ) : allTickets.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">No support tickets yet</div>
        ) : selectedTicketId && ticketDetail ? (
          <div className="space-y-4">
            <Button variant="ghost" size="sm" onClick={() => setSelectedTicketId(null)} data-testid="button-admin-back-to-list">
              Back to list
            </Button>
            <div className="border border-border rounded-lg p-4">
              <div className="flex items-start justify-between gap-4 mb-3">
                <div>
                  <h3 className="font-semibold" data-testid="text-admin-ticket-subject">#{ticketDetail.ticketNumber} - {ticketDetail.subject}</h3>
                  <p className="text-sm text-muted-foreground">
                    by {ticketDetail.users?.[ticketDetail.userId]?.name} ({ticketDetail.tenantDomain}) - {new Date(ticketDetail.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Select value={ticketDetail.status} onValueChange={(v) => updateMutation.mutate({ id: ticketDetail.id, data: { status: v } })}>
                    <SelectTrigger className="w-32" data-testid="select-admin-ticket-status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="open">Open</SelectItem>
                      <SelectItem value="in_progress">In Progress</SelectItem>
                      <SelectItem value="waiting">Waiting</SelectItem>
                      <SelectItem value="resolved">Resolved</SelectItem>
                      <SelectItem value="closed">Closed</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={ticketDetail.priority} onValueChange={(v) => updateMutation.mutate({ id: ticketDetail.id, data: { priority: v } })}>
                    <SelectTrigger className="w-28" data-testid="select-admin-ticket-priority">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="urgent">Urgent</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={ticketDetail.assignedTo || "_unassigned"} onValueChange={(v) => updateMutation.mutate({ id: ticketDetail.id, data: { assignedTo: v === "_unassigned" ? null : v } })}>
                    <SelectTrigger className="w-40" data-testid="select-admin-ticket-assignee">
                      <SelectValue placeholder="Assign to..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="_unassigned">Unassigned</SelectItem>
                      {adminUsers.map((au: any) => (
                        <SelectItem key={au.id} value={au.id}>{au.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-sm whitespace-pre-wrap mb-4">{ticketDetail.description}</p>
              
              <div className="space-y-3 mt-4">
                <h4 className="text-sm font-medium flex items-center gap-1"><MessageSquare size={14} /> Replies</h4>
                {ticketDetail.replies?.map((reply: any) => (
                  <div key={reply.id} className={`border rounded-lg p-3 ${reply.isInternal ? "border-yellow-500/30 bg-yellow-500/5" : "border-border"}`} data-testid={`admin-reply-${reply.id}`}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium">
                        {ticketDetail.users?.[reply.userId]?.name}
                        {reply.isInternal && <Badge variant="outline" className="ml-2 text-xs bg-yellow-500/10 text-yellow-400 border-yellow-500/30">Internal</Badge>}
                      </span>
                      <span className="text-xs text-muted-foreground">{new Date(reply.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="text-sm">{reply.message}</p>
                  </div>
                ))}
              </div>

              <div className="mt-4 space-y-2">
                <Textarea
                  placeholder="Write a reply..."
                  value={replyMessage}
                  onChange={(e) => setReplyMessage(e.target.value)}
                  rows={3}
                  data-testid="input-admin-reply"
                />
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={isInternal} onChange={(e) => setIsInternal(e.target.checked)} />
                    Internal note (not visible to user)
                  </label>
                  <Button
                    size="sm"
                    onClick={() => replyMutation.mutate()}
                    disabled={!replyMessage.trim() || replyMutation.isPending}
                    data-testid="button-admin-send-reply"
                  >
                    <Send size={14} className="mr-1" /> Reply
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Filter bar */}
            <div className="flex flex-wrap gap-2 items-center">
              <Input
                placeholder="Search by #, subject, submitter, tenant..."
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                className="w-64"
                data-testid="input-admin-ticket-search"
              />
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-36" data-testid="select-admin-ticket-status-filter">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="open">Open</SelectItem>
                  <SelectItem value="in_progress">In Progress</SelectItem>
                  <SelectItem value="waiting">Waiting</SelectItem>
                  <SelectItem value="resolved">Resolved</SelectItem>
                  <SelectItem value="closed">Closed</SelectItem>
                </SelectContent>
              </Select>
              <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                <SelectTrigger className="w-32" data-testid="select-admin-ticket-priority-filter">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All priorities</SelectItem>
                  <SelectItem value="urgent">Urgent</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                </SelectContent>
              </Select>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-36" data-testid="select-admin-ticket-category-filter">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  <SelectItem value="bug">Bug</SelectItem>
                  <SelectItem value="feature_request">Feature Request</SelectItem>
                  <SelectItem value="question">Question</SelectItem>
                  <SelectItem value="feedback">Feedback</SelectItem>
                  <SelectItem value="account">Account</SelectItem>
                  <SelectItem value="billing">Billing</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
              <Select value={assigneeFilter} onValueChange={setAssigneeFilter}>
                <SelectTrigger className="w-40" data-testid="select-admin-ticket-assignee-filter">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All assignees</SelectItem>
                  <SelectItem value="_unassigned">Unassigned</SelectItem>
                  {adminUsers.map((au: any) => (
                    <SelectItem key={au.id} value={au.id}>{au.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {tenantDomains.length > 1 && (
                <Select value={tenantFilter} onValueChange={setTenantFilter}>
                  <SelectTrigger className="w-44" data-testid="select-admin-ticket-tenant-filter">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All tenants</SelectItem>
                    {tenantDomains.map((d) => (
                      <SelectItem key={d} value={d}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <div className="flex-1" />
              <span className="text-xs text-muted-foreground">
                {filteredTickets.length} of {allTickets.length}
              </span>
              <Button variant="outline" size="sm" onClick={exportCsv} data-testid="button-admin-ticket-export-csv">
                Export CSV
              </Button>
            </div>

            {/* Bulk action toolbar */}
            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 p-2 bg-muted/40 border border-border rounded-md" data-testid="admin-ticket-bulk-toolbar">
                <span className="text-sm font-medium">{selectedIds.size} selected</span>
                <Select onValueChange={(v) => bulkUpdate({ status: v })}>
                  <SelectTrigger className="w-36 h-8" data-testid="select-bulk-status">
                    <SelectValue placeholder="Set status..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="open">Open</SelectItem>
                    <SelectItem value="in_progress">In Progress</SelectItem>
                    <SelectItem value="waiting">Waiting</SelectItem>
                    <SelectItem value="resolved">Resolved</SelectItem>
                    <SelectItem value="closed">Closed</SelectItem>
                  </SelectContent>
                </Select>
                <Select onValueChange={(v) => bulkUpdate({ priority: v })}>
                  <SelectTrigger className="w-36 h-8" data-testid="select-bulk-priority">
                    <SelectValue placeholder="Set priority..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="urgent">Urgent</SelectItem>
                  </SelectContent>
                </Select>
                <Select onValueChange={(v) => bulkUpdate({ assignedTo: v === "_unassigned" ? null : v })}>
                  <SelectTrigger className="w-44 h-8" data-testid="select-bulk-assignee">
                    <SelectValue placeholder="Assign to..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="_unassigned">Unassigned</SelectItem>
                    {adminUsers.map((au: any) => (
                      <SelectItem key={au.id} value={au.id}>{au.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())} data-testid="button-bulk-clear">
                  Clear selection
                </Button>
              </div>
            )}

            {filteredTickets.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">No tickets match the current filters</div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        aria-label="Select all visible tickets"
                        data-testid="checkbox-select-all-visible"
                      />
                    </TableHead>
                    <TableHead>#</TableHead>
                    <TableHead>Subject</TableHead>
                    <TableHead>Submitter</TableHead>
                    <TableHead>Tenant</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Priority</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Assigned To</TableHead>
                    <TableHead>Age</TableHead>
                    <TableHead>Updated</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredTickets.map((ticket: any) => {
                    const days = ageDays(ticket.createdAt);
                    return (
                      <TableRow
                        key={ticket.id}
                        className="cursor-pointer hover:bg-muted/30"
                        data-testid={`admin-ticket-row-${ticket.id}`}
                      >
                        <TableCell onClick={(e) => { e.stopPropagation(); toggleSelected(ticket.id); }}>
                          <input
                            type="checkbox"
                            checked={selectedIds.has(ticket.id)}
                            onChange={() => toggleSelected(ticket.id)}
                            aria-label={`Select ticket ${ticket.ticketNumber}`}
                            data-testid={`checkbox-select-${ticket.id}`}
                          />
                        </TableCell>
                        <TableCell className="text-muted-foreground" onClick={() => setSelectedTicketId(ticket.id)}>{ticket.ticketNumber}</TableCell>
                        <TableCell className="font-medium" onClick={() => setSelectedTicketId(ticket.id)}>{ticket.subject}</TableCell>
                        <TableCell onClick={() => setSelectedTicketId(ticket.id)}>{users[ticket.userId]?.name || "Unknown"}</TableCell>
                        <TableCell onClick={() => setSelectedTicketId(ticket.id)}>{ticket.tenantDomain}</TableCell>
                        <TableCell onClick={() => setSelectedTicketId(ticket.id)}><Badge variant="outline" className="text-xs">{ticket.category.replace("_", " ")}</Badge></TableCell>
                        <TableCell onClick={() => setSelectedTicketId(ticket.id)}><Badge variant="outline" className={`text-xs ${priorityColors[ticket.priority] || ""}`}>{ticket.priority}</Badge></TableCell>
                        <TableCell onClick={() => setSelectedTicketId(ticket.id)}><Badge variant="outline" className={`text-xs ${statusColors[ticket.status] || ""}`}>{ticket.status.replace("_", " ")}</Badge></TableCell>
                        <TableCell className="text-muted-foreground text-xs" onClick={() => setSelectedTicketId(ticket.id)}>{ticket.assignedTo ? (users[ticket.assignedTo]?.name || "Unknown") : "—"}</TableCell>
                        <TableCell onClick={() => setSelectedTicketId(ticket.id)}>
                          <Badge variant="outline" className={`text-xs ${ageBadgeClass(days)}`}>{days}d</Badge>
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs" onClick={() => setSelectedTicketId(ticket.id)}>
                          {new Date(ticket.updatedAt || ticket.createdAt).toLocaleDateString()}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function AdminPage() {
  const { user: currentUser } = useUser();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [selectedTenant, setSelectedTenant] = useState<TenantWithCounts | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [newBlockedDomain, setNewBlockedDomain] = useState("");
  const [newBlockedReason, setNewBlockedReason] = useState("");
  const [globalDocDialogOpen, setGlobalDocDialogOpen] = useState(false);
  const [newGlobalDoc, setNewGlobalDoc] = useState({
    name: "",
    description: "",
    category: "brand_voice" as string,
    content: "",
  });
  const [uploadedGlobalDocFile, setUploadedGlobalDocFile] = useState<{ name: string; url: string; size: number } | null>(null);
  const [isExtractingText, setIsExtractingText] = useState(false);
  const pendingGlobalDocPathRef = useRef<string | null>(null);
  const [editForm, setEditForm] = useState({
    domain: "",
    name: "",
    plan: "",
    status: "",
    competitorLimit: 0,
    analysisLimit: 0,
    adminUserLimit: 1,
    readWriteUserLimit: 2,
    readOnlyUserLimit: 5,
    multiMarketEnabled: false,
    marketLimit: null as number | null,
    logoUrl: "",
    faviconUrl: "",
    primaryColor: "#810FFB",
    secondaryColor: "#E60CB3",
    billingManagedManually: false,
    publicRateLimitPerMinute: null as number | null,
  });
  const [addTenantOpen, setAddTenantOpen] = useState(false);
  const [newTenant, setNewTenant] = useState({
    domain: "",
    name: "",
    plan: "trial",
    status: "active",
  });
  const [servicePlanDialogOpen, setServicePlanDialogOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<ServicePlan | null>(null);
  const [jobTypeFilter, setJobTypeFilter] = useState<string>("all");
  const [jobStatusFilter, setJobStatusFilter] = useState<string>("all");
  const [jobTargetFilter, setJobTargetFilter] = useState<string>("");
  const [planForm, setPlanForm] = useState({
    name: "",
    displayName: "",
    description: "",
    competitorLimit: 3,
    analysisLimit: 5,
    adminUserLimit: 1,
    readWriteUserLimit: 2,
    readOnlyUserLimit: 5,
    multiMarketEnabled: false,
    marketLimit: null as number | null,
    socialMonitoringEnabled: false,
    websiteMonitorEnabled: false,
    productMonitorEnabled: false,
    features: {} as Record<string, boolean>,
    trialDays: null as number | null,
    monthlyPrice: null as number | null,
    annualPrice: null as number | null,
    isActive: true,
    isDefault: false,
    sortOrder: 0,
  });

  const { data: tenants = [], isLoading, error } = useQuery<TenantWithCounts[]>({
    queryKey: ["/api/tenants"],
    queryFn: async () => {
      const response = await fetch("/api/tenants", {
        credentials: "include",
      });
      if (!response.ok) {
        if (response.status === 403) {
          throw new Error("Access denied - Global Admin only");
        }
        throw new Error("Failed to fetch tenants");
      }
      return response.json();
    },
  });

  const { data: ga4Health = {} } = useQuery<Ga4HealthMap>({
    queryKey: ["/api/admin/ga-health"],
    queryFn: async () => {
      const response = await fetch("/api/admin/ga-health", { credentials: "include" });
      if (!response.ok) return {};
      return response.json();
    },
  });

  const updateTenantMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<Tenant> }) => {
      const response = await fetch(`/api/tenants/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      if (!response.ok) throw new Error("Failed to update tenant");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tenants"] });
      setEditDialogOpen(false);
    },
  });

  const createTenantMutation = useMutation({
    mutationFn: async (data: { domain: string; name: string; plan: string; status: string }) => {
      const response = await fetch("/api/tenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create tenant");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tenants"] });
      setAddTenantOpen(false);
      setNewTenant({ domain: "", name: "", plan: "trial", status: "active" });
    },
  });

  const deleteTenantMutation = useMutation({
    mutationFn: async (tenantId: string) => {
      const response = await fetch(`/api/tenants/${tenantId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to delete tenant");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tenants"] });
      setEditDialogOpen(false);
      setSelectedTenant(null);
    },
  });

  const { data: blockedDomains = [] } = useQuery<BlockedDomain[]>({
    queryKey: ["/api/admin/domain-blocklist"],
    queryFn: async () => {
      const response = await fetch("/api/admin/domain-blocklist", {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to fetch blocklist");
      return response.json();
    },
  });

  const addBlockedDomainMutation = useMutation({
    mutationFn: async ({ domain, reason }: { domain: string; reason: string }) => {
      const response = await fetch("/api/admin/domain-blocklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ domain, reason: reason || null }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to add domain");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/domain-blocklist"] });
      setNewBlockedDomain("");
      setNewBlockedReason("");
    },
  });

  const removeBlockedDomainMutation = useMutation({
    mutationFn: async (domain: string) => {
      const response = await fetch(`/api/admin/domain-blocklist/${encodeURIComponent(domain)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to remove domain");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/domain-blocklist"] });
    },
  });

  type CrawlSiteInfo = { id: string; name: string; url: string; consecutiveCrawlFailures: number; crawlFlaggedAt: string; tenantDomain: string; lastError: string | null };
  const { data: flaggedCrawls } = useQuery<{
    competitors: CrawlSiteInfo[];
    products: CrawlSiteInfo[];
    pausedCompetitors: CrawlSiteInfo[];
    pausedProducts: CrawlSiteInfo[];
  }>({
    queryKey: ["/api/admin/flagged-crawls"],
    queryFn: async () => {
      const response = await fetch("/api/admin/flagged-crawls", { credentials: "include" });
      if (!response.ok) return { competitors: [], products: [], pausedCompetitors: [], pausedProducts: [] };
      return response.json();
    },
  });

  const excludeFromCrawlMutation = useMutation({
    mutationFn: async ({ type, id }: { type: "competitor" | "product"; id: string }) => {
      const response = await fetch(`/api/admin/flagged-crawls/${type}/${id}/exclude`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to exclude");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/flagged-crawls"] });
    },
  });

  const dismissFlagMutation = useMutation({
    mutationFn: async ({ type, id }: { type: "competitor" | "product"; id: string }) => {
      const response = await fetch(`/api/admin/flagged-crawls/${type}/${id}/dismiss`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to dismiss");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/flagged-crawls"] });
    },
  });

  const resumeCrawlMutation = useMutation({
    mutationFn: async ({ type, id }: { type: "competitor" | "product"; id: string }) => {
      const response = await fetch(`/api/admin/flagged-crawls/${type}/${id}/resume`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Failed to resume");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/flagged-crawls"] });
      toast({ title: "Crawling resumed", description: "Scheduled crawls will include this site again." });
    },
    onError: (err: Error) => toast({ title: "Failed to resume", description: err.message, variant: "destructive" }),
  });

  // One-off refresh: queues a single crawl; the site stays paused.
  const refreshOnceMutation = useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const response = await fetch(`/api/admin/flagged-crawls/competitor/${id}/refresh`, {
        method: "POST",
        credentials: "include",
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "Failed to queue refresh");
      return body as { message?: string };
    },
    onSuccess: (data) => {
      toast({ title: "Refresh queued", description: data?.message ?? "Crawling stays paused; data will update when the refresh completes." });
    },
    onError: (err: Error) => toast({ title: "Refresh failed", description: err.message, variant: "destructive" }),
  });

  const resumeAllCrawlsMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/admin/flagged-crawls/resume-all`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to resume all");
      return response.json() as Promise<{ resumedCompetitors: number; resumedProducts: number }>;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/flagged-crawls"] });
      toast({
        title: "Crawling re-enabled",
        description: `${data.resumedCompetitors} competitors and ${data.resumedProducts} products resumed.`,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Failed to resume all", description: err.message, variant: "destructive" });
    },
  });

  const { data: globalDocuments = [] } = useQuery<GlobalDocument[]>({
    queryKey: ["/api/admin/global-documents"],
    queryFn: async () => {
      const response = await fetch("/api/admin/global-documents", {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to fetch global documents");
      return response.json();
    },
  });

  const uploadGlobalDocMutation = useMutation({
    mutationFn: async (data: { name: string; description: string; category: string; content: string; fileUrl?: string; originalFileName?: string; fileSize?: number }) => {
      const response = await fetch("/api/admin/global-documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: data.name,
          description: data.description || null,
          category: data.category,
          content: data.content,
          fileType: data.originalFileName ? (data.originalFileName.endsWith(".pdf") ? "pdf" : data.originalFileName.endsWith(".docx") ? "docx" : "txt") : "txt",
          originalFileName: data.originalFileName || `${data.name}.txt`,
          fileUrl: data.fileUrl || null,
        }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to upload document");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/global-documents"] });
      setGlobalDocDialogOpen(false);
      setNewGlobalDoc({ name: "", description: "", category: "brand_voice", content: "" });
      setUploadedGlobalDocFile(null);
      pendingGlobalDocPathRef.current = null;
    },
  });

  const toggleGlobalDocMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const response = await fetch(`/api/admin/global-documents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isActive }),
      });
      if (!response.ok) throw new Error("Failed to update document");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/global-documents"] });
    },
  });

  const deleteGlobalDocMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/admin/global-documents/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to delete document");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/global-documents"] });
    },
  });

  const { data: servicePlans = [] } = useQuery<ServicePlan[]>({
    queryKey: ["/api/admin/service-plans"],
    queryFn: async () => {
      const response = await fetch("/api/admin/service-plans", {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to fetch service plans");
      return response.json();
    },
  });

  const { data: featureRegistry } = useQuery<{ features: FeatureDefinition[]; categories: FeatureCategory[] }>({
    queryKey: ["/api/admin/feature-registry"],
    queryFn: async () => {
      const response = await fetch("/api/admin/feature-registry", {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to fetch feature registry");
      return response.json();
    },
  });

  // Scheduled Jobs queries
  const { data: jobStatus, refetch: refetchJobStatus } = useQuery<Record<string, JobStatusInfo>>({
    queryKey: ["/api/admin/jobs/status"],
    queryFn: async () => {
      const response = await fetch("/api/admin/jobs/status", {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to fetch job status");
      return response.json();
    },
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  const { data: queueStatus } = useQuery<{
    active: number;
    pending: number;
    completed: number;
    failed: number;
    activeByType: Record<string, number>;
    pendingByType: Record<string, number>;
    activeJobs: Array<{
      id: string;
      type: string;
      label: string;
      runningSec: number;
      progress?: {
        percent?: number;
        phase?: string;
        currentItem?: number;
        totalItems?: number;
        currentItemName?: string;
      };
    }>;
    pendingJobs: Array<{
      id: string;
      type: string;
      label: string;
      waitingSec: number;
      priority: number;
    }>;
    paused: boolean;
  }>({
    queryKey: ["/api/admin/queue-status"],
    queryFn: async () => {
      const response = await fetch("/api/admin/queue-status", {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to fetch queue status");
      return response.json();
    },
    refetchInterval: 3000,
  });

  const { data: jobHistory = [], refetch: refetchJobHistory } = useQuery<ScheduledJobRun[]>({
    queryKey: ["/api/admin/jobs/history"],
    queryFn: async () => {
      const response = await fetch("/api/admin/jobs/history?limit=50", {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to fetch job history");
      return response.json();
    },
  });

  const resetStuckJobsMutation = useMutation({
    mutationFn: async (jobType?: string) => {
      const response = await fetch("/api/admin/jobs/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ jobType }),
      });
      if (!response.ok) throw new Error("Failed to reset jobs");
      return response.json();
    },
    onSuccess: () => {
      refetchJobStatus();
    },
  });

  const triggerJobMutation = useMutation({
    mutationFn: async (jobType: string) => {
      const endpointMap: Record<string, string> = {
        websiteCrawl: "/api/admin/jobs/trigger-crawl",
        socialMonitor: "/api/admin/jobs/trigger-social",
        websiteMonitor: "/api/admin/jobs/trigger-website-monitor",
        productMonitor: "/api/admin/jobs/trigger-product",
      };
      const endpoint = endpointMap[jobType];
      if (!endpoint) throw new Error(`Unknown job type: ${jobType}`);
      
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      });
      if (!response.ok) throw new Error(`Failed to trigger ${jobType}`);
      return response.json();
    },
    onSuccess: () => {
      refetchJobStatus();
      refetchJobHistory();
    },
  });

  const cancelJobMutation = useMutation({
    mutationFn: async (jobType: string) => {
      const response = await fetch("/api/admin/jobs/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ jobType }),
      });
      if (!response.ok) throw new Error(`Failed to cancel ${jobType}`);
      return response.json();
    },
    onSuccess: () => {
      refetchJobStatus();
      refetchJobHistory();
    },
  });

  const createServicePlanMutation = useMutation({
    mutationFn: async (data: Partial<ServicePlan>) => {
      const response = await fetch("/api/admin/service-plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create plan");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/service-plans"] });
      setServicePlanDialogOpen(false);
      resetPlanForm();
    },
  });

  const updateServicePlanMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<ServicePlan> }) => {
      const response = await fetch(`/api/admin/service-plans/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to update plan");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/service-plans"] });
      setServicePlanDialogOpen(false);
      setEditingPlan(null);
      resetPlanForm();
    },
  });

  const deleteServicePlanMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/admin/service-plans/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to delete plan");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/service-plans"] });
    },
  });

  const resetPlanForm = () => {
    setPlanForm({
      name: "",
      displayName: "",
      description: "",
      competitorLimit: 3,
      analysisLimit: 5,
      adminUserLimit: 1,
      readWriteUserLimit: 2,
      readOnlyUserLimit: 5,
      multiMarketEnabled: false,
      marketLimit: null,
      socialMonitoringEnabled: false,
      websiteMonitorEnabled: false,
      productMonitorEnabled: false,
      features: {},
      trialDays: null,
      monthlyPrice: null,
      annualPrice: null,
      isActive: true,
      isDefault: false,
      sortOrder: 0,
    });
  };

  const openEditPlanDialog = (plan: ServicePlan) => {
    setEditingPlan(plan);
    setPlanForm({
      name: plan.name,
      displayName: plan.displayName,
      description: plan.description || "",
      competitorLimit: plan.competitorLimit,
      analysisLimit: plan.analysisLimit,
      adminUserLimit: plan.adminUserLimit,
      readWriteUserLimit: plan.readWriteUserLimit,
      readOnlyUserLimit: plan.readOnlyUserLimit,
      multiMarketEnabled: plan.multiMarketEnabled,
      marketLimit: plan.marketLimit,
      socialMonitoringEnabled: plan.socialMonitoringEnabled || false,
      websiteMonitorEnabled: plan.websiteMonitorEnabled || false,
      productMonitorEnabled: plan.productMonitorEnabled || false,
      features: plan.features || {},
      trialDays: plan.trialDays,
      monthlyPrice: plan.monthlyPrice,
      annualPrice: plan.annualPrice,
      isActive: plan.isActive,
      isDefault: plan.isDefault,
      sortOrder: plan.sortOrder,
    });
    setServicePlanDialogOpen(true);
  };

  const handleSavePlan = () => {
    if (editingPlan) {
      updateServicePlanMutation.mutate({ id: editingPlan.id, data: planForm });
    } else {
      createServicePlanMutation.mutate(planForm);
    }
  };

  const getPlanBadge = (plan: string) => {
    switch (plan) {
      case "unlimited":
        return <Badge className="bg-gradient-to-r from-yellow-500 to-orange-500">Unlimited</Badge>;
      case "enterprise":
        return <Badge className="bg-gradient-to-r from-purple-500 to-pink-500">Enterprise</Badge>;
      case "pro":
        return <Badge className="bg-primary">Pro</Badge>;
      case "trial":
        return <Badge className="bg-amber-500">Trial</Badge>;
      case "free":
        return <Badge variant="outline">Free</Badge>;
      default:
        return <Badge variant="outline">{plan}</Badge>;
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "active":
        return <Badge className="bg-green-500">Active</Badge>;
      case "suspended":
        return <Badge variant="destructive">Suspended</Badge>;
      default:
        return <Badge variant="secondary">{status}</Badge>;
    }
  };

  const getGa4Badge = (domain: string) => {
    const ga = ga4Health[domain];
    if (!ga) {
      return (
        <Badge variant="outline" className="text-muted-foreground text-xs" data-testid={`badge-ga4-none-${domain}`}>
          none
        </Badge>
      );
    }
    if (ga.status === "connected") {
      return (
        <Badge className="bg-green-500 text-white text-xs" data-testid={`badge-ga4-connected-${domain}`}>
          connected
        </Badge>
      );
    }
    if (ga.status === "suspended") {
      return (
        <Badge variant="destructive" className="text-xs animate-pulse" data-testid={`badge-ga4-suspended-${domain}`}>
          suspended
        </Badge>
      );
    }
    if (ga.status === "error") {
      return (
        <Badge variant="destructive" className="text-xs opacity-80" data-testid={`badge-ga4-error-${domain}`}>
          error
        </Badge>
      );
    }
    return (
      <Badge variant="secondary" className="text-xs" data-testid={`badge-ga4-${ga.status}-${domain}`}>
        {ga.status}
      </Badge>
    );
  };

  const handleEditClick = (tenant: TenantWithCounts) => {
    setSelectedTenant(tenant);
    setEditForm({
      domain: tenant.domain,
      name: tenant.name,
      plan: tenant.plan,
      status: tenant.status,
      competitorLimit: tenant.competitorLimit,
      analysisLimit: tenant.analysisLimit,
      adminUserLimit: (tenant as any).adminUserLimit ?? 1,
      readWriteUserLimit: (tenant as any).readWriteUserLimit ?? 2,
      readOnlyUserLimit: (tenant as any).readOnlyUserLimit ?? 5,
      multiMarketEnabled: (tenant as any).multiMarketEnabled ?? false,
      marketLimit: (tenant as any).marketLimit ?? null,
      logoUrl: tenant.logoUrl || "",
      faviconUrl: tenant.faviconUrl || "",
      primaryColor: tenant.primaryColor || "#810FFB",
      secondaryColor: tenant.secondaryColor || "#E60CB3",
      billingManagedManually: (tenant as any).billingManagedManually ?? false,
      publicRateLimitPerMinute: tenant.publicRateLimitPerMinute ?? null,
    });
    setEditDialogOpen(true);
  };

  const handleSaveEdit = () => {
    if (!selectedTenant) return;
    
    const changedFields: Partial<Tenant> = {};
    if (editForm.domain !== selectedTenant.domain && editForm.domain.trim()) {
      changedFields.domain = editForm.domain.trim().toLowerCase();
    }
    if (editForm.name !== selectedTenant.name && editForm.name.trim()) {
      changedFields.name = editForm.name.trim();
    }
    if (editForm.plan !== selectedTenant.plan && editForm.plan) {
      changedFields.plan = editForm.plan;
    }
    if (editForm.status !== selectedTenant.status && editForm.status) {
      changedFields.status = editForm.status;
    }
    if (editForm.logoUrl !== (selectedTenant.logoUrl || "")) {
      changedFields.logoUrl = editForm.logoUrl || null;
    }
    if (editForm.faviconUrl !== (selectedTenant.faviconUrl || "")) {
      changedFields.faviconUrl = editForm.faviconUrl || null;
    }
    if (editForm.primaryColor !== (selectedTenant.primaryColor || "#810FFB")) {
      changedFields.primaryColor = editForm.primaryColor;
    }
    if (editForm.secondaryColor !== (selectedTenant.secondaryColor || "#E60CB3")) {
      changedFields.secondaryColor = editForm.secondaryColor;
    }
    if (editForm.multiMarketEnabled !== ((selectedTenant as any).multiMarketEnabled ?? false)) {
      (changedFields as any).multiMarketEnabled = editForm.multiMarketEnabled;
    }
    if (editForm.marketLimit !== ((selectedTenant as any).marketLimit ?? null)) {
      (changedFields as any).marketLimit = editForm.marketLimit;
    }
    if (editForm.billingManagedManually !== ((selectedTenant as any).billingManagedManually ?? false)) {
      (changedFields as any).billingManagedManually = editForm.billingManagedManually;
    }
    if (editForm.publicRateLimitPerMinute !== (selectedTenant.publicRateLimitPerMinute ?? null)) {
      changedFields.publicRateLimitPerMinute = editForm.publicRateLimitPerMinute;
    }

    if (Object.keys(changedFields).length === 0) {
      setEditDialogOpen(false);
      return;
    }

    updateTenantMutation.mutate({
      id: selectedTenant.id,
      data: changedFields,
    });
  };

  if (currentUser?.role !== "Global Admin") {
    return (
      <AppLayout>
        <div className="flex flex-col items-center justify-center h-64">
          <AlertCircle className="h-12 w-12 text-destructive mb-4" />
          <p className="text-destructive text-lg font-medium">Access Denied</p>
          <p className="text-muted-foreground text-sm">This page is only accessible to Global Admins.</p>
        </div>
      </AppLayout>
    );
  }

  if (isLoading) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center h-64">
          <p className="text-muted-foreground">Loading tenants...</p>
        </div>
      </AppLayout>
    );
  }

  if (error) {
    return (
      <AppLayout>
        <div className="flex flex-col items-center justify-center h-64">
          <p className="text-destructive mb-2">{(error as Error).message}</p>
        </div>
      </AppLayout>
    );
  }

  const totalUsers = tenants.reduce((sum, t) => sum + t.actualUserCount, 0);
  const activeTenants = tenants.filter(t => t.status === "active").length;
  const proTenants = tenants.filter(t => t.plan === "pro" || t.plan === "enterprise").length;

  return (
    <AppLayout>
      <div className="space-y-6" data-testid="admin-page">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-2">
            <Crown className="h-8 w-8 text-yellow-500" />
            Global Admin Dashboard
          </h1>
          <p className="text-muted-foreground mt-1">
            Manage all tenants across the Orbit platform
          </p>
          <div className="mt-3">
            <a
              href="/app/admin/organizations"
              className="text-sm text-primary hover:underline inline-flex items-center gap-1"
              data-testid="link-admin-organizations"
            >
              <Building2 className="h-4 w-4" />
              Manage Organizations →
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Total Tenants</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold flex items-center gap-2">
                <Building2 className="h-5 w-5 text-primary" />
                {tenants.length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Active Tenants</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-green-500">{activeTenants}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Total Users</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold flex items-center gap-2">
                <Users className="h-5 w-5 text-primary" />
                {totalUsers}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Paid Plans</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-primary">{proTenants}</div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>All Tenants</CardTitle>
              <CardDescription>
                View and manage organizations using Orbit
              </CardDescription>
            </div>
            <Dialog open={addTenantOpen} onOpenChange={setAddTenantOpen}>
              <DialogTrigger asChild>
                <Button data-testid="button-add-tenant">
                  <Plus className="h-4 w-4 mr-2" />
                  Add Tenant
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Add New Tenant</DialogTitle>
                  <DialogDescription>
                    Create a new organization. Users will be able to register with the specified domain.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="space-y-2">
                    <Label htmlFor="tenant-domain">Domain *</Label>
                    <Input
                      id="tenant-domain"
                      placeholder="company.com"
                      value={newTenant.domain}
                      onChange={(e) => setNewTenant({ ...newTenant, domain: e.target.value })}
                      data-testid="input-tenant-domain"
                    />
                    <p className="text-xs text-muted-foreground">
                      Users with this email domain will belong to this tenant
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="tenant-name">Organization Name</Label>
                    <Input
                      id="tenant-name"
                      placeholder="Company Inc."
                      value={newTenant.name}
                      onChange={(e) => setNewTenant({ ...newTenant, name: e.target.value })}
                      data-testid="input-tenant-name"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="tenant-plan">Plan</Label>
                      <Select
                        value={newTenant.plan}
                        onValueChange={(value) => setNewTenant({ ...newTenant, plan: value })}
                      >
                        <SelectTrigger data-testid="select-tenant-plan">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="trial">Trial</SelectItem>
                          <SelectItem value="free">Free</SelectItem>
                          <SelectItem value="pro">Pro</SelectItem>
                          <SelectItem value="enterprise">Enterprise</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="tenant-status">Status</Label>
                      <Select
                        value={newTenant.status}
                        onValueChange={(value) => setNewTenant({ ...newTenant, status: value })}
                      >
                        <SelectTrigger data-testid="select-tenant-status">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="active">Active</SelectItem>
                          <SelectItem value="suspended">Suspended</SelectItem>
                          <SelectItem value="inactive">Inactive</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setAddTenantOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    onClick={() => createTenantMutation.mutate(newTenant)}
                    disabled={!newTenant.domain || createTenantMutation.isPending}
                    data-testid="button-create-tenant"
                  >
                    {createTenantMutation.isPending ? "Creating..." : "Create Tenant"}
                  </Button>
                </DialogFooter>
                {createTenantMutation.isError && (
                  <p className="text-sm text-destructive mt-2">
                    {createTenantMutation.error.message}
                  </p>
                )}
              </DialogContent>
            </Dialog>
          </CardHeader>
          <CardContent>
            {tenants.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                No tenants yet. Tenants are created automatically when users register.
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Organization</TableHead>
                    <TableHead>Domain</TableHead>
                    <TableHead>Plan</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-center">Users</TableHead>
                    <TableHead className="text-center">Limits</TableHead>
                    <TableHead className="text-center">GA4</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tenants.map((tenant) => {
                    const ga = ga4Health[tenant.domain];
                    const isSuspended = ga?.status === "suspended";
                    return (
                    <TableRow key={tenant.id} data-testid={`tenant-row-${tenant.id}`} className={isSuspended ? "bg-destructive/5" : undefined}>
                      <TableCell className="font-medium">{tenant.name}</TableCell>
                      <TableCell className="text-muted-foreground">{tenant.domain}</TableCell>
                      <TableCell>{getPlanBadge(tenant.plan)}</TableCell>
                      <TableCell>{getStatusBadge(tenant.status)}</TableCell>
                      <TableCell className="text-center">
                        <Badge variant="outline">{tenant.actualUserCount}</Badge>
                      </TableCell>
                      <TableCell className="text-center text-sm text-muted-foreground">
                        {tenant.competitorLimit} comp / {tenant.analysisLimit} analysis
                      </TableCell>
                      <TableCell className="text-center">
                        <a
                          href="/app/settings?tab=connections"
                          title={ga ? `${ga.status}${ga.propertyName ? ` — ${ga.propertyName}` : ""}` : "No GA4 connection"}
                          data-testid={`link-ga4-${tenant.domain}`}
                          className="inline-flex items-center"
                          onClick={(e) => {
                            e.preventDefault();
                            setTabTenantId(tenant.id);
                            setTabMarketId(null);
                            window.location.href = "/app/settings?tab=connections";
                          }}
                        >
                          {getGa4Badge(tenant.domain)}
                        </a>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleEditClick(tenant)}
                          data-testid={`edit-tenant-${tenant.id}`}
                        >
                          <Edit className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Ban className="h-5 w-5 text-destructive" />
              Domain Blocklist
            </CardTitle>
            <CardDescription>
              Prevent users from these domains from self-registering and creating new tenants
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2">
              <Input
                placeholder="domain.com"
                value={newBlockedDomain}
                onChange={(e) => setNewBlockedDomain(e.target.value)}
                className="max-w-xs"
                data-testid="input-blocked-domain"
              />
              <Input
                placeholder="Reason (optional)"
                value={newBlockedReason}
                onChange={(e) => setNewBlockedReason(e.target.value)}
                className="flex-1"
                data-testid="input-blocked-reason"
              />
              <Button
                onClick={() => {
                  if (newBlockedDomain.trim()) {
                    addBlockedDomainMutation.mutate({
                      domain: newBlockedDomain.trim(),
                      reason: newBlockedReason.trim(),
                    });
                  }
                }}
                disabled={!newBlockedDomain.trim() || addBlockedDomainMutation.isPending}
                data-testid="btn-add-blocked-domain"
              >
                <Plus className="h-4 w-4 mr-1" />
                Add
              </Button>
            </div>

            {addBlockedDomainMutation.isError && (
              <p className="text-sm text-destructive">
                {(addBlockedDomainMutation.error as Error).message}
              </p>
            )}

            {blockedDomains.length === 0 ? (
              <p className="text-muted-foreground text-sm py-4 text-center">
                No domains blocked. Add domains above to prevent self-registration.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Domain</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead>Added</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {blockedDomains.map((entry) => (
                    <TableRow key={entry.id} data-testid={`blocked-domain-${entry.domain}`}>
                      <TableCell className="font-medium">{entry.domain}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {entry.reason || "-"}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {new Date(entry.createdAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => removeBlockedDomainMutation.mutate(entry.domain)}
                          disabled={removeBlockedDomainMutation.isPending}
                          data-testid={`remove-blocked-${entry.domain}`}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card data-testid="card-flagged-crawls">
          <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-500" />
                Flagged Crawl Sites
              </CardTitle>
              <CardDescription>
                Sites that have repeatedly failed crawl attempts. After 6 consecutive failures they are auto-paused and skipped by all scheduled crawls — or pause them manually below.
              </CardDescription>
            </div>
            {(!!flaggedCrawls?.competitors?.length || !!flaggedCrawls?.products?.length || !!flaggedCrawls?.pausedCompetitors?.length || !!flaggedCrawls?.pausedProducts?.length) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => resumeAllCrawlsMutation.mutate()}
                disabled={resumeAllCrawlsMutation.isPending}
                data-testid="button-resume-all-crawls"
              >
                <Play className="h-3 w-3 mr-1" />
                {resumeAllCrawlsMutation.isPending ? "Resuming..." : "Resume All"}
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {(!flaggedCrawls?.competitors?.length && !flaggedCrawls?.products?.length) ? (
              <p className="text-muted-foreground text-sm py-4 text-center">
                No sites are currently flagged for crawl exclusion.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Type</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>URL</TableHead>
                    <TableHead>Failures</TableHead>
                    <TableHead>Flagged</TableHead>
                    <TableHead>Last Error</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {flaggedCrawls?.competitors?.map((c) => (
                    <TableRow key={`c-${c.id}`} data-testid={`flagged-competitor-${c.id}`}>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">Competitor</Badge>
                      </TableCell>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell className="text-muted-foreground text-sm max-w-[200px] truncate">
                        <a href={c.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-primary">
                          {c.url} <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </TableCell>
                      <TableCell>
                        <Badge variant="destructive" className="text-xs">{c.consecutiveCrawlFailures}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {new Date(c.crawlFlaggedAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs max-w-[180px] truncate" title={c.lastError || undefined}>
                        {c.lastError ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex gap-1 justify-end">
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => excludeFromCrawlMutation.mutate({ type: "competitor", id: c.id })}
                            disabled={excludeFromCrawlMutation.isPending}
                            data-testid={`exclude-competitor-${c.id}`}
                          >
                            <Ban className="h-3 w-3 mr-1" /> Exclude
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => dismissFlagMutation.mutate({ type: "competitor", id: c.id })}
                            disabled={dismissFlagMutation.isPending}
                            data-testid={`dismiss-competitor-${c.id}`}
                          >
                            Dismiss
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {flaggedCrawls?.products?.map((p) => (
                    <TableRow key={`p-${p.id}`} data-testid={`flagged-product-${p.id}`}>
                      <TableCell>
                        <Badge variant="secondary" className="text-xs">Product</Badge>
                      </TableCell>
                      <TableCell className="font-medium">{p.name}</TableCell>
                      <TableCell className="text-muted-foreground text-sm max-w-[200px] truncate">
                        {p.url ? (
                          <a href={p.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-primary">
                            {p.url} <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        ) : "-"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="destructive" className="text-xs">{p.consecutiveCrawlFailures}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {new Date(p.crawlFlaggedAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs max-w-[180px] truncate" title={p.lastError || undefined}>
                        {p.lastError ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex gap-1 justify-end">
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => excludeFromCrawlMutation.mutate({ type: "product", id: p.id })}
                            disabled={excludeFromCrawlMutation.isPending}
                            data-testid={`exclude-product-${p.id}`}
                          >
                            <Ban className="h-3 w-3 mr-1" /> Exclude
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => dismissFlagMutation.mutate({ type: "product", id: p.id })}
                            disabled={dismissFlagMutation.isPending}
                            data-testid={`dismiss-product-${p.id}`}
                          >
                            Dismiss
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {((flaggedCrawls?.pausedCompetitors?.length ?? 0) + (flaggedCrawls?.pausedProducts?.length ?? 0) > 0) && (
              <div className="border-t mt-4 pt-4 space-y-2">
                <h4 className="text-sm font-semibold flex items-center gap-2 text-muted-foreground">
                  <Ban className="h-4 w-4" /> Paused Crawls ({(flaggedCrawls?.pausedCompetitors?.length ?? 0) + (flaggedCrawls?.pausedProducts?.length ?? 0)})
                </h4>
                <p className="text-xs text-muted-foreground mb-2">These sites are excluded from all scheduled crawls. Refresh once to update their data while staying paused, or Resume to restore scheduled crawls.</p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Type</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>URL</TableHead>
                      <TableHead>Failures</TableHead>
                      <TableHead>Paused</TableHead>
                      <TableHead>Last Error</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {flaggedCrawls?.pausedCompetitors?.map((c) => (
                      <TableRow key={`pc-${c.id}`} data-testid={`paused-competitor-${c.id}`}>
                        <TableCell><Badge variant="outline" className="text-xs">Competitor</Badge></TableCell>
                        <TableCell className="font-medium">{c.name}</TableCell>
                        <TableCell className="text-muted-foreground text-sm max-w-[200px] truncate">
                          <a href={c.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-primary">
                            {c.url} <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        </TableCell>
                        <TableCell><Badge variant="secondary" className="text-xs">{c.consecutiveCrawlFailures}</Badge></TableCell>
                        <TableCell className="text-muted-foreground text-sm">{new Date(c.crawlFlaggedAt).toLocaleDateString()}</TableCell>
                        <TableCell className="text-muted-foreground text-xs max-w-[180px] truncate" title={c.lastError || undefined}>
                          {c.lastError ?? "—"}
                        </TableCell>
                        <TableCell className="text-right space-x-2 whitespace-nowrap">
                          <Button variant="outline" size="sm" onClick={() => refreshOnceMutation.mutate({ id: c.id })} disabled={refreshOnceMutation.isPending && refreshOnceMutation.variables?.id === c.id} data-testid={`refresh-once-competitor-${c.id}`}>
                            <RefreshCw className="h-3 w-3 mr-1" /> Refresh once
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => resumeCrawlMutation.mutate({ type: "competitor", id: c.id })} disabled={resumeCrawlMutation.isPending} data-testid={`resume-competitor-${c.id}`}>
                            <Play className="h-3 w-3 mr-1" /> Resume
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {flaggedCrawls?.pausedProducts?.map((p) => (
                      <TableRow key={`pp-${p.id}`} data-testid={`paused-product-${p.id}`}>
                        <TableCell><Badge variant="secondary" className="text-xs">Product</Badge></TableCell>
                        <TableCell className="font-medium">{p.name}</TableCell>
                        <TableCell className="text-muted-foreground text-sm max-w-[200px] truncate">
                          {p.url ? (
                            <a href={p.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-primary">
                              {p.url} <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ) : "-"}
                        </TableCell>
                        <TableCell><Badge variant="secondary" className="text-xs">{p.consecutiveCrawlFailures}</Badge></TableCell>
                        <TableCell className="text-muted-foreground text-sm">{new Date(p.crawlFlaggedAt).toLocaleDateString()}</TableCell>
                        <TableCell className="text-muted-foreground text-xs max-w-[180px] truncate" title={p.lastError || undefined}>
                          {p.lastError ?? "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button variant="outline" size="sm" onClick={() => resumeCrawlMutation.mutate({ type: "product", id: p.id })} disabled={resumeCrawlMutation.isPending} data-testid={`resume-product-${p.id}`}>
                            <Play className="h-3 w-3 mr-1" /> Resume
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="card-service-plans">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <CreditCard className="h-5 w-5 text-primary" />
                  Service Plans
                </CardTitle>
                <CardDescription>
                  Define subscription plans with their limits and features
                </CardDescription>
              </div>
              <Button 
                onClick={() => {
                  setEditingPlan(null);
                  resetPlanForm();
                  setServicePlanDialogOpen(true);
                }}
                data-testid="btn-add-service-plan"
              >
                <Plus className="h-4 w-4 mr-2" />
                Add Plan
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {servicePlans.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <CreditCard className="h-12 w-12 mx-auto mb-3 opacity-50" />
                <p>No service plans defined yet.</p>
                <p className="text-sm">Create plans to define subscription tiers and limits.</p>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Plan</TableHead>
                    <TableHead>Limits</TableHead>
                    <TableHead>Features</TableHead>
                    <TableHead className="text-center">Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {servicePlans.map((plan) => (
                    <TableRow key={plan.id} data-testid={`service-plan-${plan.name}`}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div>
                            <div className="font-medium flex items-center gap-2">
                              {plan.displayName}
                              {plan.isDefault && (
                                <Badge variant="outline" className="text-xs">Default</Badge>
                              )}
                            </div>
                            <div className="text-sm text-muted-foreground">{plan.name}</div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm space-y-1">
                          <div>{plan.competitorLimit === -1 ? "Unlimited" : plan.competitorLimit} competitors, {plan.analysisLimit === -1 ? "Unlimited" : plan.analysisLimit} analyses</div>
                          <div className="text-muted-foreground">
                            Users: {plan.adminUserLimit === -1 ? "∞" : plan.adminUserLimit}A / {plan.readWriteUserLimit === -1 ? "∞" : plan.readWriteUserLimit}RW / {plan.readOnlyUserLimit === -1 ? "∞" : plan.readOnlyUserLimit}RO
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        {(() => {
                          const features = plan.features || {};
                          const enabledCount = Object.values(features).filter(Boolean).length;
                          const totalCount = featureRegistry?.features.length || 0;
                          return (
                            <div className="text-sm">
                              <span className={enabledCount === totalCount ? "text-green-500" : enabledCount === 0 ? "text-muted-foreground" : "text-yellow-500"}>
                                {enabledCount}/{totalCount} features
                              </span>
                              {plan.multiMarketEnabled && (
                                <div className="text-xs text-muted-foreground mt-1">Multi-market</div>
                              )}
                            </div>
                          );
                        })()}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge variant={plan.isActive ? "default" : "secondary"}>
                          {plan.isActive ? "Active" : "Inactive"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditPlanDialog(plan)}
                            data-testid={`edit-plan-${plan.name}`}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => deleteServicePlanMutation.mutate(plan.id)}
                            disabled={deleteServicePlanMutation.isPending || plan.isDefault}
                            data-testid={`delete-plan-${plan.name}`}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5 text-primary" />
                  Global AI Documents
                </CardTitle>
                <CardDescription>
                  Platform-wide documents used to ground all AI analysis across tenants
                </CardDescription>
              </div>
              <Button onClick={() => setGlobalDocDialogOpen(true)} data-testid="btn-add-global-doc">
                <Upload className="h-4 w-4 mr-2" />
                Upload Document
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {globalDocuments.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <FileText className="h-12 w-12 mx-auto mb-3 opacity-50" />
                <p>No global documents yet.</p>
                <p className="text-sm">Upload documents to provide AI grounding context across all tenants.</p>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Document</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-center">Words</TableHead>
                    <TableHead className="text-center">Status</TableHead>
                    <TableHead>Uploaded</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {globalDocuments.map((doc) => (
                    <TableRow key={doc.id} data-testid={`global-doc-${doc.id}`}>
                      <TableCell>
                        <div>
                          <div className="font-medium">{doc.name}</div>
                          <div className="text-sm text-muted-foreground">{doc.originalFileName}</div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">
                          {GLOBAL_DOC_CATEGORIES.find(c => c.value === doc.category)?.label || doc.category}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center text-muted-foreground">
                        {doc.wordCount.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => toggleGlobalDocMutation.mutate({ id: doc.id, isActive: !doc.isActive })}
                          data-testid={`toggle-doc-${doc.id}`}
                        >
                          {doc.isActive ? (
                            <ToggleRight className="h-5 w-5 text-green-500" />
                          ) : (
                            <ToggleLeft className="h-5 w-5 text-muted-foreground" />
                          )}
                        </Button>
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {new Date(doc.createdAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => deleteGlobalDocMutation.mutate(doc.id)}
                          disabled={deleteGlobalDocMutation.isPending}
                          data-testid={`delete-global-doc-${doc.id}`}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <AdminSupportCard />

        <Card data-testid="card-ai-usage">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Brain className="h-5 w-5 text-primary" />
              AI Usage Tracking
            </CardTitle>
            <CardDescription>
              Monitor AI API usage across all tenants (costs, tokens, operations)
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AiUsageDashboard />
          </CardContent>
        </Card>

        {/* Job Queue Status */}
        <Card data-testid="card-queue-status">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-primary" />
              Job Queue
              {queueStatus?.paused && (
                <Badge variant="destructive" className="ml-2">Paused</Badge>
              )}
            </CardTitle>
            <CardDescription>
              Live progress of background jobs running across all tenants
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="border rounded-lg p-3 bg-muted/30" data-testid="stat-queue-active">
                <div className="text-xs text-muted-foreground">Active</div>
                <div className="text-2xl font-bold text-blue-500">
                  {queueStatus?.active ?? 0}
                </div>
              </div>
              <div className="border rounded-lg p-3 bg-muted/30" data-testid="stat-queue-pending">
                <div className="text-xs text-muted-foreground">Pending</div>
                <div className="text-2xl font-bold text-amber-500">
                  {queueStatus?.pending ?? 0}
                </div>
              </div>
              <div className="border rounded-lg p-3 bg-muted/30" data-testid="stat-queue-completed">
                <div className="text-xs text-muted-foreground">Completed</div>
                <div className="text-2xl font-bold text-green-500">
                  {queueStatus?.completed ?? 0}
                </div>
              </div>
              <div className="border rounded-lg p-3 bg-muted/30" data-testid="stat-queue-failed">
                <div className="text-xs text-muted-foreground">Failed</div>
                <div className="text-2xl font-bold text-destructive">
                  {queueStatus?.failed ?? 0}
                </div>
              </div>
            </div>

            <div>
              <h3 className="font-semibold text-sm mb-2">
                Active Jobs ({queueStatus?.activeJobs.length ?? 0})
              </h3>
              {!queueStatus?.activeJobs.length ? (
                <p className="text-sm text-muted-foreground py-3 text-center border rounded-lg">
                  No jobs currently running.
                </p>
              ) : (
                <div className="space-y-2">
                  {queueStatus.activeJobs.map(job => {
                    const progress = job.progress;
                    const percent = typeof progress?.percent === "number"
                      ? Math.max(0, Math.min(100, progress.percent))
                      : undefined;
                    return (
                      <div
                        key={job.id}
                        className="border rounded-lg p-3 bg-muted/20"
                        data-testid={`active-job-${job.id}`}
                      >
                        <div className="flex items-start justify-between gap-3 mb-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className="text-xs">{job.type}</Badge>
                              <span
                                className="font-medium text-sm truncate"
                                data-testid={`text-job-label-${job.id}`}
                              >
                                {job.label}
                              </span>
                            </div>
                            {(progress?.phase ||
                              (typeof progress?.currentItem === "number" &&
                                typeof progress?.totalItems === "number")) && (
                              <div
                                className="text-xs text-muted-foreground mt-1"
                                data-testid={`text-job-phase-${job.id}`}
                              >
                                {progress?.phase}
                                {typeof progress?.currentItem === "number" &&
                                  typeof progress?.totalItems === "number" && (
                                    <span className={progress?.phase ? "ml-1" : ""}>
                                      {progress?.phase ? "(" : ""}
                                      {progress.currentItem}/{progress.totalItems}
                                      {progress?.phase ? ")" : ""}
                                    </span>
                                  )}
                              </div>
                            )}
                            {progress?.currentItemName && (
                              <div
                                className="text-xs text-muted-foreground truncate"
                                data-testid={`text-job-item-${job.id}`}
                              >
                                {progress.currentItemName}
                              </div>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground whitespace-nowrap">
                            {job.runningSec}s
                          </div>
                        </div>
                        {(typeof percent === "number" ||
                          (typeof progress?.currentItem === "number" &&
                            typeof progress?.totalItems === "number" &&
                            progress.totalItems > 0)) && (
                          <div className="flex items-center gap-2">
                            <Progress
                              value={
                                typeof percent === "number"
                                  ? percent
                                  : Math.round(
                                      ((progress!.currentItem || 0) /
                                        (progress!.totalItems || 1)) *
                                        100,
                                    )
                              }
                              className="h-2 flex-1"
                              data-testid={`progress-job-${job.id}`}
                            />
                            <span className="text-xs text-muted-foreground tabular-nums w-10 text-right">
                              {typeof percent === "number"
                                ? `${Math.round(percent)}%`
                                : `${Math.round(
                                    ((progress!.currentItem || 0) /
                                      (progress!.totalItems || 1)) *
                                      100,
                                  )}%`}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {queueStatus?.pendingJobs && queueStatus.pendingJobs.length > 0 && (
              <div>
                <h3 className="font-semibold text-sm mb-2">
                  Pending Jobs ({queueStatus.pending})
                </h3>
                <div className="space-y-1">
                  {queueStatus.pendingJobs.map((job, idx) => (
                    <div
                      key={job.id}
                      className="flex items-center justify-between gap-3 border rounded-lg px-3 py-2 text-sm"
                      data-testid={`pending-job-${job.id}`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <Badge
                          variant="secondary"
                          className="text-xs tabular-nums"
                          data-testid={`text-queue-position-${job.id}`}
                        >
                          #{idx + 1}
                        </Badge>
                        <Badge variant="outline" className="text-xs">{job.type}</Badge>
                        <span className="truncate">{job.label}</span>
                      </div>
                      <span className="text-xs text-muted-foreground whitespace-nowrap">
                        waiting {job.waitingSec}s
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Scheduled Jobs */}
        <Card data-testid="card-scheduled-jobs">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-primary" />
              Scheduled Jobs
            </CardTitle>
            <CardDescription>
              Monitor background job schedules and execution history
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Job Schedule */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-sm">Job Schedule</h3>
                <div className="flex gap-2">
                  {jobStatus && Object.values(jobStatus).some(j => j.isRunning) && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => resetStuckJobsMutation.mutate(undefined)}
                      disabled={resetStuckJobsMutation.isPending}
                      data-testid="reset-stuck-jobs"
                      className="text-orange-600 border-orange-600 hover:bg-orange-50"
                    >
                      <XCircle className="h-4 w-4 mr-2" />
                      Reset Stuck
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      refetchJobStatus();
                      refetchJobHistory();
                    }}
                    data-testid="refresh-jobs"
                  >
                    <RefreshCw className="h-4 w-4 mr-2" />
                    Refresh
                  </Button>
                </div>
              </div>
              {jobStatus && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {Object.entries(jobStatus).map(([key, job]) => (
                    <div
                      key={key}
                      className="border rounded-lg p-3 bg-muted/30"
                      data-testid={`job-status-${key}`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium text-sm">
                          {JOB_TYPE_LABELS[key] || key}
                        </span>
                        {job.isRunning ? (
                          <Badge variant="default" className="bg-blue-500">
                            <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                            Running
                          </Badge>
                        ) : (
                          <Badge variant="secondary">Idle</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mb-2">{job.description}</p>
                      <div className="text-xs space-y-1">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Interval:</span>
                          <span>{job.interval}</span>
                        </div>
                        {job.lastRun && (
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Last run:</span>
                            <span>{new Date(job.lastRun).toLocaleString()}</span>
                          </div>
                        )}
                        {job.nextRun && (
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Next run:</span>
                            <span>{new Date(job.nextRun).toLocaleString()}</span>
                          </div>
                        )}
                      </div>
                      {["websiteCrawl", "socialMonitor", "websiteMonitor", "productMonitor"].includes(key) && (
                        <div className="mt-3 pt-2 border-t">
                          {job.isRunning ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="w-full h-7 text-xs text-red-600 border-red-300 hover:bg-red-50"
                              onClick={() => cancelJobMutation.mutate(key)}
                              disabled={cancelJobMutation.isPending}
                              data-testid={`cancel-${key}`}
                            >
                              {cancelJobMutation.isPending && cancelJobMutation.variables === key ? (
                                <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                              ) : (
                                <Square className="h-3 w-3 mr-1" />
                              )}
                              Cancel
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="w-full h-7 text-xs"
                              onClick={() => triggerJobMutation.mutate(key)}
                              disabled={triggerJobMutation.isPending}
                              data-testid={`run-now-${key}`}
                            >
                              {triggerJobMutation.isPending && triggerJobMutation.variables === key ? (
                                <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                              ) : (
                                <Play className="h-3 w-3 mr-1" />
                              )}
                              Run Now
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Job History */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-sm">Recent Job Runs</h3>
                <div className="flex items-center gap-2">
                  <Select value={jobTypeFilter} onValueChange={setJobTypeFilter}>
                    <SelectTrigger className="w-[140px] h-8 text-xs" data-testid="filter-job-type">
                      <SelectValue placeholder="Job Type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Types</SelectItem>
                      {Object.entries(JOB_TYPE_LABELS).map(([value, label]) => (
                        <SelectItem key={value} value={value}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={jobStatusFilter} onValueChange={setJobStatusFilter}>
                    <SelectTrigger className="w-[120px] h-8 text-xs" data-testid="filter-job-status">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Status</SelectItem>
                      <SelectItem value="completed">Completed</SelectItem>
                      <SelectItem value="failed">Failed</SelectItem>
                      <SelectItem value="running">Running</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input 
                    placeholder="Search target..." 
                    value={jobTargetFilter}
                    onChange={(e) => setJobTargetFilter(e.target.value)}
                    className="w-[150px] h-8 text-xs"
                    data-testid="filter-job-target"
                  />
                  {(jobTypeFilter !== "all" || jobStatusFilter !== "all" || jobTargetFilter) && (
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      className="h-8 px-2 text-xs"
                      onClick={() => {
                        setJobTypeFilter("all");
                        setJobStatusFilter("all");
                        setJobTargetFilter("");
                      }}
                      data-testid="clear-job-filters"
                    >
                      Clear
                    </Button>
                  )}
                </div>
              </div>
              {(() => {
                const filteredJobs = jobHistory.filter((run) => {
                  if (jobTypeFilter !== "all" && run.jobType !== jobTypeFilter) return false;
                  if (jobStatusFilter !== "all" && run.status !== jobStatusFilter) return false;
                  if (jobTargetFilter) {
                    const target = (run.targetName || run.tenantDomain || "").toLowerCase();
                    if (!target.includes(jobTargetFilter.toLowerCase())) return false;
                  }
                  return true;
                });
                const hasFilters = jobTypeFilter !== "all" || jobStatusFilter !== "all" || jobTargetFilter;
                
                if (jobHistory.length === 0) {
                  return <p className="text-sm text-muted-foreground">No job runs recorded yet.</p>;
                }
                
                if (filteredJobs.length === 0 && hasFilters) {
                  return (
                    <div className="border rounded-lg p-6 text-center">
                      <p className="text-sm text-muted-foreground">No job runs match the current filters.</p>
                    </div>
                  );
                }
                
                return (
                <div className="border rounded-lg overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Job Type</TableHead>
                        <TableHead>Target</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Details</TableHead>
                        <TableHead>Started</TableHead>
                        <TableHead>Duration</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredJobs.slice(0, 50).map((run) => {
                        const duration = run.startedAt && run.completedAt
                          ? Math.round((new Date(run.completedAt).getTime() - new Date(run.startedAt).getTime()) / 1000)
                          : null;
                        const enrichment = run.jobType === "hubspotSync"
                          ? getHubspotEnrichmentHistorySummary(run.result)
                          : null;
                        const resultDetails = run.result ? (
                          enrichment
                            ? null
                            : run.jobType === "websiteCrawl" && run.result.pagesCrawled
                            ? `${run.result.pagesCrawled} pages, ${run.result.totalWordCount?.toLocaleString() || 0} words`
                            : run.jobType === "socialMonitor"
                            ? `${run.result.entityType || "entity"}`
                            : run.jobType === "websiteMonitor"
                            ? `${run.result.entityType || "entity"}`
                            : run.result.status || "-"
                        ) : run.errorMessage
                          ? run.errorMessage.substring(0, 50)
                          : "-";
                        return (
                          <TableRow key={run.id} data-testid={`job-run-${run.id}`}>
                            <TableCell className="font-medium">
                              {JOB_TYPE_LABELS[run.jobType] || run.jobType}
                            </TableCell>
                            <TableCell className="text-sm">
                              <div>
                                {run.targetName || "-"}
                                {run.tenantDomain && (
                                  <div className="text-xs text-muted-foreground">
                                    {run.tenantDomain}
                                  </div>
                                )}
                              </div>
                            </TableCell>
                            <TableCell>
                              {run.status === "completed" ? (
                                <Badge variant="outline" className="text-green-600 border-green-600">
                                  <CheckCircle2 className="h-3 w-3 mr-1" />
                                  Completed
                                </Badge>
                              ) : run.status === "failed" ? (
                                <Badge variant="outline" className="text-red-600 border-red-600">
                                  <XCircle className="h-3 w-3 mr-1" />
                                  Failed
                                </Badge>
                              ) : run.status === "running" ? (
                                <Badge variant="outline" className="text-blue-600 border-blue-600">
                                  <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                                  Running
                                </Badge>
                              ) : (
                                <Badge variant="secondary">{run.status}</Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground max-w-[360px]">
                              {enrichment ? (
                                <div
                                  className={enrichment.status === "failed" ? "text-red-600 dark:text-red-400" : enrichment.status === "partial" ? "text-amber-700 dark:text-amber-400" : undefined}
                                  data-testid={`hubspot-enrichment-admin-history-${run.id}`}
                                >
                                  <p className="font-medium">{enrichment.headline}</p>
                                  <p className="text-xs">
                                    {enrichment.completedAt ? `${new Date(enrichment.completedAt).toLocaleString()} · ` : ""}
                                    {enrichment.details}
                                  </p>
                                </div>
                              ) : resultDetails}
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {run.startedAt ? new Date(run.startedAt).toLocaleString() : "-"}
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {duration !== null ? `${duration}s` : "-"}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
                );
              })()}
            </div>
          </CardContent>
        </Card>

        <Dialog open={servicePlanDialogOpen} onOpenChange={(open) => {
          setServicePlanDialogOpen(open);
          if (!open) {
            setEditingPlan(null);
            resetPlanForm();
          }
        }}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingPlan ? "Edit Service Plan" : "Create Service Plan"}</DialogTitle>
              <DialogDescription>
                Define the limits and features for this subscription tier.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Plan Name (ID)</Label>
                  <Input
                    placeholder="e.g., enterprise"
                    value={planForm.name}
                    onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                    disabled={!!editingPlan}
                    data-testid="input-plan-name"
                  />
                  <p className="text-xs text-muted-foreground">Lowercase, no spaces</p>
                </div>
                <div className="space-y-2">
                  <Label>Display Name</Label>
                  <Input
                    placeholder="e.g., Enterprise"
                    value={planForm.displayName}
                    onChange={(e) => setPlanForm({ ...planForm, displayName: e.target.value })}
                    data-testid="input-plan-display-name"
                  />
                </div>
              </div>
              
              <div className="space-y-2">
                <Label>Description</Label>
                <Textarea
                  placeholder="Brief description of this plan..."
                  value={planForm.description}
                  onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
                  data-testid="input-plan-description"
                />
              </div>

              <div className="border-t pt-4">
                <Label className="text-sm font-medium">Usage Limits</Label>
                <div className="grid grid-cols-2 gap-4 mt-2">
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Competitors</Label>
                    <Input
                      type="number"
                      min={0}
                      value={planForm.competitorLimit}
                      onChange={(e) => setPlanForm({ ...planForm, competitorLimit: parseInt(e.target.value) || 0 })}
                      data-testid="input-plan-competitors"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Analyses</Label>
                    <Input
                      type="number"
                      min={0}
                      value={planForm.analysisLimit}
                      onChange={(e) => setPlanForm({ ...planForm, analysisLimit: parseInt(e.target.value) || 0 })}
                      data-testid="input-plan-analyses"
                    />
                  </div>
                </div>
              </div>

              <div className="border-t pt-4">
                <Label className="text-sm font-medium">User Limits</Label>
                <div className="grid grid-cols-3 gap-4 mt-2">
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Admin Users</Label>
                    <Input
                      type="number"
                      min={1}
                      value={planForm.adminUserLimit}
                      onChange={(e) => setPlanForm({ ...planForm, adminUserLimit: parseInt(e.target.value) || 1 })}
                      data-testid="input-plan-admin-users"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Read/Write Users</Label>
                    <Input
                      type="number"
                      min={0}
                      value={planForm.readWriteUserLimit}
                      onChange={(e) => setPlanForm({ ...planForm, readWriteUserLimit: parseInt(e.target.value) || 0 })}
                      data-testid="input-plan-rw-users"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Read-Only Users</Label>
                    <Input
                      type="number"
                      min={0}
                      value={planForm.readOnlyUserLimit}
                      onChange={(e) => setPlanForm({ ...planForm, readOnlyUserLimit: parseInt(e.target.value) || 0 })}
                      data-testid="input-plan-ro-users"
                    />
                  </div>
                </div>
              </div>

              <div className="border-t pt-4">
                <Label className="text-sm font-medium">Multi-Market Settings</Label>
                <div className="grid grid-cols-2 gap-4 mt-2">
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Multi-Market</Label>
                    <Select
                      value={planForm.multiMarketEnabled ? "true" : "false"}
                      onValueChange={(value) => setPlanForm({ ...planForm, multiMarketEnabled: value === "true" })}
                    >
                      <SelectTrigger data-testid="select-plan-multi-market">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="false">Disabled</SelectItem>
                        <SelectItem value="true">Enabled</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Market Limit</Label>
                    <Select
                      value={planForm.marketLimit === null ? "unlimited" : String(planForm.marketLimit)}
                      onValueChange={(value) => setPlanForm({ 
                        ...planForm, 
                        marketLimit: value === "unlimited" ? null : parseInt(value) 
                      })}
                      disabled={!planForm.multiMarketEnabled}
                    >
                      <SelectTrigger data-testid="select-plan-market-limit">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unlimited">Unlimited</SelectItem>
                        <SelectItem value="1">1 market</SelectItem>
                        <SelectItem value="5">5 markets</SelectItem>
                        <SelectItem value="10">10 markets</SelectItem>
                        <SelectItem value="25">25 markets</SelectItem>
                        <SelectItem value="50">50 markets</SelectItem>
                        <SelectItem value="100">100 markets</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              <div className="border-t pt-4">
                <Label className="text-sm font-medium">Monitoring Features</Label>
                <p className="text-xs text-muted-foreground mb-2">Control which automated monitoring features are available for this plan</p>
                <div className="grid grid-cols-3 gap-4 mt-2">
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Social Monitoring</Label>
                    <Select
                      value={planForm.socialMonitoringEnabled ? "true" : "false"}
                      onValueChange={(value) => setPlanForm({ ...planForm, socialMonitoringEnabled: value === "true" })}
                    >
                      <SelectTrigger data-testid="select-plan-social-monitoring">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="false">Disabled</SelectItem>
                        <SelectItem value="true">Enabled</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Website Monitor</Label>
                    <Select
                      value={planForm.websiteMonitorEnabled ? "true" : "false"}
                      onValueChange={(value) => setPlanForm({ ...planForm, websiteMonitorEnabled: value === "true" })}
                    >
                      <SelectTrigger data-testid="select-plan-website-monitoring">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="false">Disabled</SelectItem>
                        <SelectItem value="true">Enabled</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Product Monitor</Label>
                    <Select
                      value={planForm.productMonitorEnabled ? "true" : "false"}
                      onValueChange={(value) => setPlanForm({ ...planForm, productMonitorEnabled: value === "true" })}
                    >
                      <SelectTrigger data-testid="select-plan-product-monitoring">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="false">Disabled</SelectItem>
                        <SelectItem value="true">Enabled</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {featureRegistry && featureRegistry.categories.length > 0 && (
                <div className="border-t pt-4">
                  <Label className="text-sm font-medium">Feature Access</Label>
                  <p className="text-xs text-muted-foreground mb-3">Toggle which features are available on this plan</p>
                  {featureRegistry.categories.map((category) => {
                    const categoryFeatures = featureRegistry.features.filter(f => f.category === category.key);
                    if (categoryFeatures.length === 0) return null;
                    return (
                      <div key={category.key} className="mb-3">
                        <Label className="text-xs text-muted-foreground uppercase tracking-wider">{category.label}</Label>
                        <div className="grid grid-cols-2 gap-2 mt-1">
                          {categoryFeatures.map((feature) => (
                            <label key={feature.key} className="flex items-center gap-2 p-2 rounded hover:bg-muted/50 cursor-pointer" title={feature.description}>
                              <input
                                type="checkbox"
                                checked={planForm.features[feature.key] === true}
                                onChange={(e) => setPlanForm({
                                  ...planForm,
                                  features: { ...planForm.features, [feature.key]: e.target.checked },
                                })}
                                data-testid={`feature-${feature.key}`}
                                className="rounded"
                              />
                              <span className="text-sm">{feature.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="border-t pt-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Sort Order</Label>
                    <Input
                      type="number"
                      min={0}
                      value={planForm.sortOrder}
                      onChange={(e) => setPlanForm({ ...planForm, sortOrder: parseInt(e.target.value) || 0 })}
                      data-testid="input-plan-sort-order"
                    />
                  </div>
                  <div className="space-y-2 flex items-end gap-4">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={planForm.isActive}
                        onChange={(e) => setPlanForm({ ...planForm, isActive: e.target.checked })}
                        data-testid="checkbox-plan-active"
                      />
                      <span className="text-sm">Active</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={planForm.isDefault}
                        onChange={(e) => setPlanForm({ ...planForm, isDefault: e.target.checked })}
                        data-testid="checkbox-plan-default"
                      />
                      <span className="text-sm">Default</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setServicePlanDialogOpen(false)}>
                Cancel
              </Button>
              <Button 
                onClick={handleSavePlan}
                disabled={!planForm.name || !planForm.displayName || createServicePlanMutation.isPending || updateServicePlanMutation.isPending}
                data-testid="btn-save-plan"
              >
                {createServicePlanMutation.isPending || updateServicePlanMutation.isPending ? "Saving..." : (editingPlan ? "Update Plan" : "Create Plan")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={globalDocDialogOpen} onOpenChange={setGlobalDocDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Upload Global Document</DialogTitle>
              <DialogDescription>
                This document will be used to ground AI analysis across all tenants.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>Document Name</Label>
                <Input
                  placeholder="e.g., Brand Voice Guidelines"
                  value={newGlobalDoc.name}
                  onChange={(e) => setNewGlobalDoc({ ...newGlobalDoc, name: e.target.value })}
                  data-testid="input-global-doc-name"
                />
              </div>
              <div className="space-y-2">
                <Label>Category</Label>
                <Select
                  value={newGlobalDoc.category}
                  onValueChange={(value) => setNewGlobalDoc({ ...newGlobalDoc, category: value })}
                >
                  <SelectTrigger data-testid="select-global-doc-category">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GLOBAL_DOC_CATEGORIES.map((cat) => (
                      <SelectItem key={cat.value} value={cat.value}>
                        {cat.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Description (Optional)</Label>
                <Textarea
                  placeholder="Brief description of this document's purpose..."
                  value={newGlobalDoc.description}
                  onChange={(e) => setNewGlobalDoc({ ...newGlobalDoc, description: e.target.value })}
                  data-testid="input-global-doc-description"
                />
              </div>
              <div className="space-y-2">
                <Label>Content</Label>
                <div className="flex items-center gap-2 mb-2">
                  <ObjectUploader
                    maxNumberOfFiles={1}
                    maxFileSize={20 * 1024 * 1024}
                    onGetUploadParameters={async (file) => {
                      const res = await fetch("/api/uploads/request-url", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          name: file.name,
                          size: file.size,
                          contentType: file.type,
                        }),
                        credentials: "include",
                      });
                      const { uploadURL, objectPath } = await res.json();
                      pendingGlobalDocPathRef.current = objectPath;
                      return {
                        method: "PUT" as const,
                        url: uploadURL,
                        headers: { "Content-Type": file.type || "application/octet-stream" },
                      };
                    }}
                    onComplete={async (result) => {
                      const file = result.successful?.[0];
                      if (file && pendingGlobalDocPathRef.current) {
                        setUploadedGlobalDocFile({
                          name: file.name ?? "unknown",
                          url: pendingGlobalDocPathRef.current,
                          size: file.size ?? 0,
                        });
                        setIsExtractingText(true);
                        try {
                          const res = await fetch("/api/documents/extract-text", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify({
                              fileUrl: pendingGlobalDocPathRef.current,
                              fileType: file.name?.endsWith(".pdf") ? "pdf" : file.name?.endsWith(".docx") ? "docx" : "txt",
                            }),
                          });
                          if (res.ok) {
                            const data = await res.json();
                            setNewGlobalDoc(prev => ({ ...prev, content: data.text || "" }));
                          }
                        } catch (err) {
                          console.error("Text extraction failed:", err);
                        } finally {
                          setIsExtractingText(false);
                        }
                      }
                    }}
                    buttonClassName=""
                  >
                    <Upload className="w-4 h-4 mr-2" /> Upload File (.txt, .md, .json, .pdf, .docx)
                  </ObjectUploader>
                  {uploadedGlobalDocFile && (
                    <span className="text-xs text-muted-foreground">{uploadedGlobalDocFile.name}</span>
                  )}
                </div>
                <Textarea
                  placeholder="Enter the grounding document content here. This will be provided to the AI as context for generating responses..."
                  value={newGlobalDoc.content}
                  onChange={(e) => setNewGlobalDoc({ ...newGlobalDoc, content: e.target.value })}
                  rows={8}
                  disabled={isExtractingText}
                  data-testid="input-global-doc-content"
                />
                {isExtractingText && (
                  <p className="text-xs text-muted-foreground">Extracting text from file...</p>
                )}
              </div>
              {uploadGlobalDocMutation.isError && (
                <p className="text-sm text-destructive">
                  {(uploadGlobalDocMutation.error as Error).message}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => {
                setGlobalDocDialogOpen(false);
                setNewGlobalDoc({ name: "", description: "", category: "brand_voice", content: "" });
                setUploadedGlobalDocFile(null);
                pendingGlobalDocPathRef.current = null;
              }}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  if (newGlobalDoc.name && newGlobalDoc.content) {
                    uploadGlobalDocMutation.mutate({
                      name: newGlobalDoc.name,
                      description: newGlobalDoc.description,
                      category: newGlobalDoc.category,
                      content: newGlobalDoc.content,
                      fileUrl: uploadedGlobalDocFile?.url,
                      originalFileName: uploadedGlobalDocFile?.name,
                      fileSize: uploadedGlobalDocFile?.size,
                    });
                  }
                }}
                disabled={!newGlobalDoc.name || !newGlobalDoc.content || uploadGlobalDocMutation.isPending}
                data-testid="btn-submit-global-doc"
              >
                {uploadGlobalDocMutation.isPending ? "Saving..." : "Upload Document"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Edit Tenant</DialogTitle>
              <DialogDescription>
                Update settings and branding for {selectedTenant?.domain}
              </DialogDescription>
            </DialogHeader>
            <Tabs defaultValue="settings" className="w-full">
              <TabsList className="grid w-full grid-cols-4">
                <TabsTrigger value="settings" data-testid="tab-settings">Settings</TabsTrigger>
                <TabsTrigger value="branding" data-testid="tab-branding">
                  <Palette className="h-4 w-4 mr-2" />
                  Branding
                </TabsTrigger>
                <TabsTrigger value="billing" data-testid="tab-billing">
                  <CreditCard className="h-4 w-4 mr-2" />
                  Billing
                </TabsTrigger>
                <TabsTrigger value="quotas" data-testid="tab-quotas">
                  <Zap className="h-4 w-4 mr-2" />
                  Action Quotas
                </TabsTrigger>
              </TabsList>
              <TabsContent value="settings" className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label>Domain</Label>
                  <Input
                    value={editForm.domain}
                    onChange={(e) => setEditForm({ ...editForm, domain: e.target.value })}
                    placeholder="company.com"
                    data-testid="edit-tenant-domain"
                  />
                  <p className="text-xs text-muted-foreground">
                    Users with this email domain will belong to this tenant
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>Organization Name</Label>
                  <Input
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    data-testid="edit-tenant-name"
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Plan</Label>
                    <Select
                      value={editForm.plan}
                      onValueChange={(value) => {
                        const selectedPlan = servicePlans.find(p => p.name === value);
                        if (selectedPlan) {
                          setEditForm({ 
                            ...editForm, 
                            plan: value,
                            competitorLimit: selectedPlan.competitorLimit,
                            analysisLimit: selectedPlan.analysisLimit,
                            adminUserLimit: selectedPlan.adminUserLimit,
                            readWriteUserLimit: selectedPlan.readWriteUserLimit,
                            readOnlyUserLimit: selectedPlan.readOnlyUserLimit,
                            multiMarketEnabled: selectedPlan.multiMarketEnabled,
                            marketLimit: selectedPlan.marketLimit,
                          });
                        }
                      }}
                    >
                      <SelectTrigger data-testid="edit-tenant-plan">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {servicePlans.filter(p => p.isActive).map((plan) => (
                          <SelectItem key={plan.id} value={plan.name}>
                            {plan.displayName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Status</Label>
                    <Select
                      value={editForm.status}
                      onValueChange={(value) => setEditForm({ ...editForm, status: value })}
                    >
                      <SelectTrigger data-testid="edit-tenant-status">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active">Active</SelectItem>
                        <SelectItem value="suspended">Suspended</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2 pt-2">
                  <Label className="text-sm font-medium">Plan Limits</Label>
                  <p className="text-xs text-muted-foreground mb-2">These limits are determined by the selected plan and cannot be edited directly</p>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Competitor Limit</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-sm" data-testid="display-tenant-competitor-limit">
                        {editForm.competitorLimit} competitors
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Analysis Limit</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-sm" data-testid="display-tenant-analysis-limit">
                        {editForm.analysisLimit} AI analyses/month
                      </div>
                      <p className="text-[10px] text-muted-foreground">Max number of AI-powered analyses per month</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-4 mt-3">
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Admin Users</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-sm" data-testid="display-tenant-admin-limit">
                        {editForm.adminUserLimit}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Read-Write Users</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-sm" data-testid="display-tenant-rw-limit">
                        {editForm.readWriteUserLimit}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Read-Only Users</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-sm" data-testid="display-tenant-ro-limit">
                        {editForm.readOnlyUserLimit}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="space-y-2 pt-4 border-t">
                  <Label className="text-sm font-medium">Multi-Market Settings</Label>
                  <p className="text-xs text-muted-foreground mb-2">Enterprise feature - controlled by service plan</p>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Multi-Market</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-sm" data-testid="display-tenant-multi-market">
                        {editForm.multiMarketEnabled ? "Enabled" : "Disabled"}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Market Limit</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-sm" data-testid="display-tenant-market-limit">
                        {editForm.marketLimit === null ? "Unlimited" : `${editForm.marketLimit} markets`}
                      </div>
                    </div>
                  </div>
                </div>
              </TabsContent>
              <TabsContent value="branding" className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label>Logo URL</Label>
                  <Input
                    placeholder="https://example.com/logo.png"
                    value={editForm.logoUrl}
                    onChange={(e) => setEditForm({ ...editForm, logoUrl: e.target.value })}
                    data-testid="edit-tenant-logo"
                  />
                  <p className="text-xs text-muted-foreground">Used in reports and app header</p>
                </div>
                <div className="space-y-2">
                  <Label>Favicon URL</Label>
                  <Input
                    placeholder="https://example.com/favicon.ico"
                    value={editForm.faviconUrl}
                    onChange={(e) => setEditForm({ ...editForm, faviconUrl: e.target.value })}
                    data-testid="edit-tenant-favicon"
                  />
                  <p className="text-xs text-muted-foreground">Browser tab icon</p>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Primary Color</Label>
                    <div className="flex gap-2">
                      <Input
                        type="color"
                        value={editForm.primaryColor}
                        onChange={(e) => setEditForm({ ...editForm, primaryColor: e.target.value })}
                        className="w-12 h-10 p-1 cursor-pointer"
                        data-testid="edit-tenant-primary-color"
                      />
                      <Input
                        value={editForm.primaryColor}
                        onChange={(e) => setEditForm({ ...editForm, primaryColor: e.target.value })}
                        placeholder="#810FFB"
                        className="flex-1"
                        data-testid="edit-tenant-primary-color-text"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Secondary Color</Label>
                    <div className="flex gap-2">
                      <Input
                        type="color"
                        value={editForm.secondaryColor}
                        onChange={(e) => setEditForm({ ...editForm, secondaryColor: e.target.value })}
                        className="w-12 h-10 p-1 cursor-pointer"
                        data-testid="edit-tenant-secondary-color"
                      />
                      <Input
                        value={editForm.secondaryColor}
                        onChange={(e) => setEditForm({ ...editForm, secondaryColor: e.target.value })}
                        placeholder="#E60CB3"
                        className="flex-1"
                        data-testid="edit-tenant-secondary-color-text"
                      />
                    </div>
                  </div>
                </div>
                {editForm.logoUrl && (
                  <div className="space-y-2">
                    <Label>Logo Preview</Label>
                    <div className="border rounded-md p-4 bg-muted/50">
                      <img 
                        src={editForm.logoUrl} 
                        alt="Logo preview" 
                        className="max-h-16 object-contain"
                        onError={(e) => (e.currentTarget.style.display = 'none')}
                      />
                    </div>
                  </div>
                )}
                <div className="space-y-2">
                  <Label>Color Preview</Label>
                  <div className="flex gap-4 p-4 border rounded-md bg-muted/50">
                    <div className="flex flex-col items-center gap-1">
                      <div 
                        className="w-12 h-12 rounded-md shadow-sm" 
                        style={{ backgroundColor: editForm.primaryColor }}
                      />
                      <span className="text-xs text-muted-foreground">Primary</span>
                    </div>
                    <div className="flex flex-col items-center gap-1">
                      <div 
                        className="w-12 h-12 rounded-md shadow-sm" 
                        style={{ backgroundColor: editForm.secondaryColor }}
                      />
                      <span className="text-xs text-muted-foreground">Secondary</span>
                    </div>
                    <div className="flex flex-col items-center gap-1">
                      <div 
                        className="w-12 h-12 rounded-md shadow-sm" 
                        style={{ background: `linear-gradient(135deg, ${editForm.primaryColor}, ${editForm.secondaryColor})` }}
                      />
                      <span className="text-xs text-muted-foreground">Gradient</span>
                    </div>
                  </div>
                </div>
              </TabsContent>
              <TabsContent value="billing" className="space-y-4 py-4">
                <div className="space-y-2 pb-4 border-b">
                  <Label className="text-sm font-medium">Public Endpoint Rate Limit (per minute)</Label>
                  <p className="text-xs text-muted-foreground mb-2">
                    Per-IP cap applied to this tenant's public/anonymous feedback endpoints.
                    Leave blank to use the platform default (10/min). Maximum 600/min.
                  </p>
                  <input
                    type="number"
                    min={1}
                    max={600}
                    step={1}
                    placeholder="Default (10)"
                    className="w-40 px-3 py-2 border rounded-md text-sm bg-background"
                    value={editForm.publicRateLimitPerMinute ?? ""}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === "") {
                        setEditForm({ ...editForm, publicRateLimitPerMinute: null });
                        return;
                      }
                      const n = Number.parseInt(raw, 10);
                      if (Number.isFinite(n)) {
                        setEditForm({ ...editForm, publicRateLimitPerMinute: Math.min(600, Math.max(1, n)) });
                      }
                    }}
                    data-testid="input-public-rate-limit"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-sm font-medium">Manual Billing Override</Label>
                  <p className="text-xs text-muted-foreground mb-2">
                    When enabled, the Stripe webhook will still record subscription events but will
                    not change this tenant's plan automatically. Use this for tenants billed outside
                    Stripe (e.g. wire transfer / invoiced enterprise deals).
                  </p>
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={editForm.billingManagedManually}
                      onChange={(e) => setEditForm({ ...editForm, billingManagedManually: e.target.checked })}
                      data-testid="checkbox-billing-managed-manually"
                    />
                    <span className="text-sm">Billing managed manually (Stripe webhook will not auto-update plan)</span>
                  </label>
                </div>
                <div className="space-y-2 pt-4 border-t">
                  <Label className="text-sm font-medium">Pinned Plan</Label>
                  <p className="text-xs text-muted-foreground mb-2">
                    {editForm.billingManagedManually
                      ? "Pin the plan this tenant should run on while billing is managed manually."
                      : "Enable manual billing override above to pin a plan."}
                  </p>
                  <Select
                    value={editForm.plan}
                    onValueChange={(value) => {
                      const selectedPlan = servicePlans.find((p) => p.name === value);
                      if (selectedPlan) {
                        setEditForm({
                          ...editForm,
                          plan: value,
                          competitorLimit: selectedPlan.competitorLimit,
                          analysisLimit: selectedPlan.analysisLimit,
                          adminUserLimit: selectedPlan.adminUserLimit,
                          readWriteUserLimit: selectedPlan.readWriteUserLimit,
                          readOnlyUserLimit: selectedPlan.readOnlyUserLimit,
                          multiMarketEnabled: selectedPlan.multiMarketEnabled,
                          marketLimit: selectedPlan.marketLimit,
                        });
                      }
                    }}
                    disabled={!editForm.billingManagedManually}
                  >
                    <SelectTrigger data-testid="select-pinned-plan">
                      <SelectValue placeholder="Select a plan to pin" />
                    </SelectTrigger>
                    <SelectContent>
                      {servicePlans.filter((p) => p.isActive).map((plan) => (
                        <SelectItem key={plan.id} value={plan.name}>
                          {plan.displayName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 pt-4 border-t">
                  <Label className="text-sm font-medium">Stripe Subscription</Label>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Customer ID</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-xs font-mono break-all" data-testid="text-stripe-customer-id">
                        {selectedTenant?.stripeCustomerId || "—"}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Subscription ID</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-xs font-mono break-all" data-testid="text-stripe-subscription-id">
                        {selectedTenant?.stripeSubscriptionId || "—"}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Status</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-xs" data-testid="text-stripe-status">
                        {selectedTenant?.subscriptionStatus || "—"}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Grace Until</Label>
                      <div className="px-3 py-2 bg-muted/50 rounded-md text-xs" data-testid="text-stripe-grace">
                        {selectedTenant?.paymentGraceUntil
                          ? new Date(selectedTenant.paymentGraceUntil).toLocaleString()
                          : "—"}
                      </div>
                    </div>
                  </div>
                </div>
              </TabsContent>
              <TabsContent value="quotas" className="space-y-4 py-4">
                {selectedTenant && <ManualActionQuotaPanel tenantId={selectedTenant.id} />}
              </TabsContent>
            </Tabs>
            <DialogFooter className="flex justify-between sm:justify-between">
              <Button
                variant="destructive"
                onClick={() => {
                  if (selectedTenant && confirm(`Are you sure you want to delete the tenant "${selectedTenant.name}"? This will permanently delete all users, competitors, analyses, and other data associated with this tenant. This action cannot be undone.`)) {
                    deleteTenantMutation.mutate(selectedTenant.id);
                  }
                }}
                disabled={deleteTenantMutation.isPending || updateTenantMutation.isPending}
                data-testid="delete-tenant"
              >
                <Trash2 className="h-4 w-4 mr-2" />
                {deleteTenantMutation.isPending ? "Deleting..." : "Delete Tenant"}
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setEditDialogOpen(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={handleSaveEdit}
                  disabled={updateTenantMutation.isPending || deleteTenantMutation.isPending}
                  data-testid="save-tenant-edit"
                >
                  {updateTenantMutation.isPending ? "Saving..." : "Save Changes"}
                </Button>
              </div>
            </DialogFooter>
            {deleteTenantMutation.isError && (
              <p className="text-sm text-destructive mt-2">
                {deleteTenantMutation.error.message}
              </p>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </AppLayout>
  );
}

interface ManualActionUsageSummaryRow {
  action: string;
  used: number;
  bonus: number;
  limit: number;
  remaining: number;
  resetsAt: string;
  label: string;
  costTier: "low" | "medium" | "high";
}

interface ManualActionUsageResponse {
  tenantId: string;
  tenantDomain: string;
  plan: string;
  actions: Record<string, ManualActionUsageSummaryRow>;
  catalog: { key: string; label: string }[];
}

function ManualActionQuotaPanel({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const [selectedAction, setSelectedAction] = useState<string>("");
  const [delta, setDelta] = useState<string>("10");
  const [reason, setReason] = useState<string>("");

  const queryKey = [`/api/admin/tenants/${tenantId}/manual-action-usage`];
  const { data, isLoading } = useQuery<ManualActionUsageResponse>({
    queryKey,
    queryFn: async () => {
      const res = await fetch(`/api/admin/tenants/${tenantId}/manual-action-usage`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load usage");
      return res.json();
    },
  });

  const grantMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/admin/tenants/${tenantId}/manual-action-bonuses`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: selectedAction, delta: Number(delta), reason: reason || undefined }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to grant bonus");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/tenants/${tenantId}/manual-action-bonuses`] });
      setReason("");
      setDelta("10");
    },
  });

  const rows: ManualActionUsageSummaryRow[] = data?.actions ? Object.values(data.actions) : [];
  const catalog = data?.catalog || [];

  const historyKey = [`/api/admin/tenants/${tenantId}/manual-action-bonuses`];
  const { data: historyData } = useQuery<{ history: Array<{ id: string; action: string; delta: number; reason: string | null; grantedByEmail: string | null; createdAt: string; periodStart: string }> }>({
    queryKey: historyKey,
    queryFn: async () => {
      const res = await fetch(`/api/admin/tenants/${tenantId}/manual-action-bonuses`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load bonus history");
      return res.json();
    },
  });
  const history = historyData?.history || [];

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-medium mb-1">Current Period Usage</h3>
        <p className="text-xs text-muted-foreground mb-3">
          Plan: <span className="font-medium">{data?.plan || "—"}</span>. Resets on first of next month (UTC).
        </p>
        {isLoading ? (
          <div className="flex items-center text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Loading...
          </div>
        ) : (
          <Table data-testid="table-admin-manual-action-usage">
            <TableHeader>
              <TableRow>
                <TableHead>Action</TableHead>
                <TableHead className="text-right">Used</TableHead>
                <TableHead className="text-right">Limit</TableHead>
                <TableHead className="text-right">Bonus</TableHead>
                <TableHead className="text-right">Remaining</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.action} data-testid={`row-admin-usage-${row.action}`}>
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-2">
                      <span>{row.label}</span>
                      <Badge variant="outline" className="text-xs capitalize">{row.costTier}</Badge>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">{row.used}</TableCell>
                  <TableCell className="text-right">{row.limit === -1 ? "∞" : row.limit}</TableCell>
                  <TableCell className="text-right">{row.bonus > 0 ? `+${row.bonus}` : "—"}</TableCell>
                  <TableCell className="text-right">
                    {row.limit === -1 ? "Unlimited" : row.remaining}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <div className="border-t pt-4">
        <h3 className="font-medium mb-3">Grant Bonus Quota</h3>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label>Action</Label>
            <Select value={selectedAction} onValueChange={setSelectedAction}>
              <SelectTrigger data-testid="select-bonus-action">
                <SelectValue placeholder="Select an action" />
              </SelectTrigger>
              <SelectContent>
                {catalog.map((c) => (
                  <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Delta (units)</Label>
            <Input
              type="number"
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
              data-testid="input-bonus-delta"
            />
          </div>
        </div>
        <div className="space-y-2 mt-3">
          <Label>Reason (optional)</Label>
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Customer support adjustment"
            data-testid="input-bonus-reason"
          />
        </div>
        <Button
          className="mt-3"
          disabled={!selectedAction || !delta || grantMutation.isPending}
          onClick={() => grantMutation.mutate()}
          data-testid="button-grant-bonus"
        >
          {grantMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Grant Bonus
        </Button>
        {grantMutation.error && (
          <p className="text-sm text-destructive mt-2">{(grantMutation.error as Error).message}</p>
        )}
      </div>

      <div className="border-t pt-4">
        <h3 className="font-medium mb-3">Bonus Grant History</h3>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No bonuses have been granted for this tenant.</p>
        ) : (
          <Table data-testid="table-bonus-history">
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Action</TableHead>
                <TableHead className="text-right">Delta</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Granted By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.map((h) => (
                <TableRow key={h.id} data-testid={`row-bonus-history-${h.id}`}>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(h.createdAt).toLocaleString()}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{h.action}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {h.delta > 0 ? `+${h.delta}` : h.delta}
                  </TableCell>
                  <TableCell className="text-sm">{h.reason || "—"}</TableCell>
                  <TableCell className="text-xs">{h.grantedByEmail || "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
