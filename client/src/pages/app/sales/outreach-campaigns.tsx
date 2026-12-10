import { useState } from "react";
import { PersonalViewControls } from "@/components/personal-view-controls";
import { usePersonalViews } from "@/hooks/use-personal-views";
import { outreachCampaignViewSchema } from "@/lib/personal-view-schemas";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getTabMarketId } from "@/lib/tabContext";
import { formatDistanceToNow } from "date-fns";
import { Send, Plus, ArrowRight, AlertTriangle, CheckCircle2, Settings, MoreHorizontal, Archive, Trash2, FileText } from "lucide-react";
import AppLayout from "@/components/layout/AppLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useUser } from "@/lib/userContext";

interface OutreachCampaign {
  id: string;
  name: string;
  goalType: string;
  salesGoal: string | null;
  status: string;
  channels: string[] | null;
  eventDate: string | null;
  updatedAt: string;
  createdBy: string;
}

interface ReadinessItem {
  key: string;
  label: string;
  status: "ready" | "thin" | "missing";
  detail: string;
  fixHint: string;
  fixPath: string;
}
interface ReadinessReport {
  items: ReadinessItem[];
  score: number;
  overall: "ready" | "partial" | "incomplete";
}

const GOAL_LABELS: Record<string, string> = {
  meeting: "Meeting",
  event_invite: "Event invite",
  intro: "Intro",
  nurture: "Nurture",
};

const STATUS_VARIANT: Record<string, "default" | "secondary" | "outline"> = {
  active: "default",
  draft: "secondary",
  paused: "outline",
  completed: "outline",
  archived: "outline",
};

/** Sales outreach campaign list + readiness banner + entry to the wizard. */
export default function OutreachCampaignsPage() {
  const { user } = useUser();
  const personalViews = usePersonalViews({ surface: "outreach-campaigns", schema: outreachCampaignViewSchema, defaults: {} });
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === "Domain Admin" || user?.role === "Global Admin";

  const [deleteTarget, setDeleteTarget] = useState<OutreachCampaign | null>(null);

  const { data: campaigns = [], isLoading } = useQuery<OutreachCampaign[]>({
    queryKey: ["/api/sales-outreach/campaigns", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/sales-outreach/campaigns", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  const { data: readiness } = useQuery<ReadinessReport>({
    queryKey: ["/api/sales-outreach/readiness", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/sales-outreach/readiness", { credentials: "include" });
      if (!r.ok) return null as any;
      return r.json();
    },
  });

  const archiveMutation = useMutation({
    mutationFn: async (campaignId: string) => {
      const res = await fetch(`/api/sales-outreach/campaigns/${campaignId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "archived" }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to archive campaign");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/campaigns"] });
      toast({ title: "Campaign archived" });
    },
    onError: (err: any) => toast({ title: "Couldn't archive campaign", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (campaignId: string) => {
      const res = await fetch(`/api/sales-outreach/campaigns/${campaignId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to delete campaign");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/campaigns"] });
      setDeleteTarget(null);
      toast({ title: "Campaign deleted" });
    },
    onError: (err: any) => {
      setDeleteTarget(null);
      toast({ title: "Couldn't delete campaign", description: err.message, variant: "destructive" });
    },
  });

  const blockers = readiness?.items.filter((i) => i.status === "missing") ?? [];

  return (
    <AppLayout>
      <div className="space-y-6" data-testid="page-outreach-campaigns">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight flex items-center gap-2.5">
              <Send className="w-7 h-7 text-primary" /> Outreach Campaigns
            </h1>
            <p className="text-muted-foreground mt-1">
              Prospect, draft in your voice, and sequence follow-ups — you approve every send.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" asChild data-testid="button-outreach-settings" title="Outreach settings">
              <Link href="/app/sales/outreach/settings"><Settings className="w-4 h-4" /></Link>
            </Button>
            <Button variant="outline" asChild data-testid="button-new-campaign-from-brief">
              <Link href="/app/sales/outreach/new?brief=1">
                <FileText className="w-4 h-4 mr-1.5" /> New from a brief
              </Link>
            </Button>
            <Button asChild data-testid="button-new-campaign">
              <Link href="/app/sales/outreach/new">
                <Plus className="w-4 h-4 mr-1.5" /> New campaign
              </Link>
            </Button>
          </div>
        </div>

        {readiness && readiness.overall !== "ready" && (
          <Card className={blockers.length > 0 ? "border-amber-500/50" : ""}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                {blockers.length > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                )}
                Outreach readiness — {readiness.score}%
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              {blockers.length === 0 ? (
                <p className="text-sm text-muted-foreground">A few fields are thin but you're ready to start.</p>
              ) : (
                <ul className="space-y-1.5">
                  {blockers.map((b) => (
                    <li key={b.key} className="text-sm flex items-center justify-between gap-3">
                      <span><span className="font-medium">{b.label}:</span> <span className="text-muted-foreground">{b.fixHint}</span></span>
                      {b.key === "hubspot" && !isAdmin ? (
                        <span className="text-xs text-muted-foreground italic shrink-0" data-testid="hubspot-admin-guidance">
                          Ask your Domain Admin to connect HubSpot
                        </span>
                      ) : (
                        <Button variant="ghost" size="sm" asChild data-testid={`fix-${b.key}`}>
                          <Link href={b.fixPath}>Fix <ArrowRight className="w-3.5 h-3.5 ml-1" /></Link>
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}

        <PersonalViewControls model={personalViews} />
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading campaigns…</p>
        ) : campaigns.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center space-y-3">
              <Send className="w-10 h-10 text-muted-foreground/40 mx-auto" />
              <p className="text-muted-foreground">No outreach campaigns yet.</p>
              <Button asChild>
                <Link href="/app/sales/outreach/new"><Plus className="w-4 h-4 mr-1.5" /> Start your first campaign</Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {campaigns.map((c) => {
              const canEdit = isAdmin || c.createdBy === user?.id;
              return (
                <Card key={c.id} className="flex flex-col" data-testid={`campaign-${c.id}`}>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-[11px]">{GOAL_LABELS[c.goalType] ?? c.goalType}</Badge>
                        <Badge variant={STATUS_VARIANT[c.status] ?? "secondary"} className="text-[11px] capitalize">{c.status}</Badge>
                      </div>
                      {canEdit && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 shrink-0"
                              data-testid={`campaign-menu-${c.id}`}
                            >
                              <MoreHorizontal className="w-4 h-4" />
                              <span className="sr-only">Campaign actions</span>
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={() => archiveMutation.mutate(c.id)}
                              data-testid={`campaign-archive-${c.id}`}
                            >
                              <Archive className="w-4 h-4 mr-2" />
                              Archive
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              onClick={() => setDeleteTarget(c)}
                              data-testid={`campaign-delete-${c.id}`}
                            >
                              <Trash2 className="w-4 h-4 mr-2" />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                    <CardTitle className="text-base mt-2">{c.name}</CardTitle>
                  </CardHeader>
                  <CardContent className="mt-auto space-y-3">
                    {c.salesGoal && <p className="text-sm text-muted-foreground line-clamp-2">{c.salesGoal}</p>}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(c.channels ?? []).map((ch) => (
                        <Badge key={ch} variant="secondary" className="text-[10px] capitalize">{ch}</Badge>
                      ))}
                      {c.eventDate && (
                        <span className="text-[11px] text-muted-foreground">event {new Date(c.eventDate).toLocaleDateString()}</span>
                      )}
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-muted-foreground">
                        Updated {formatDistanceToNow(new Date(c.updatedAt), { addSuffix: true })}
                      </span>
                      <Button variant="ghost" size="sm" asChild data-testid={`open-campaign-${c.id}`}>
                        <Link href={`/app/sales/outreach/${c.id}`}>Open <ArrowRight className="w-3.5 h-3.5 ml-1" /></Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Delete confirmation dialog */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete campaign?</AlertDialogTitle>
            <AlertDialogDescription>
              <strong>{deleteTarget?.name}</strong> will be permanently removed from the list. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
              data-testid="confirm-delete-campaign"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
