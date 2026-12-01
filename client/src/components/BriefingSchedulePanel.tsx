import { useState, useEffect, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Mail, Send, Sparkles, Brain, Loader2, Lock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useFeatureFlagWithLoading } from "@/hooks/useFeatureFlag";
import { useUser } from "@/lib/userContext";
import { getTabTenantId } from "@/lib/tabContext";

async function putJson(url: string, body: unknown, method: "PUT" | "PATCH" = "PUT") {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Update failed");
  return data;
}

function Row({
  id, label, description, children,
}: { id?: string; label: string; description: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5 min-w-0">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="shrink-0 pt-0.5">{children}</div>
    </div>
  );
}

function Unavailable({ text }: { text: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Lock className="h-3 w-3" /> {text}
    </span>
  );
}

/**
 * One place for every recurring briefing and digest: the cross-area
 * Executive Briefing's weekly auto-run, the Market Intelligence briefing's
 * weekly auto-generation and email subscription, and the weekly competitor
 * digest email. These used to be four switches on three pages (Executive
 * Briefing header, Intelligence Briefing header, Settings).
 */
export default function BriefingSchedulePanel() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user, refetch: refetchUser } = useUser();
  const isAdmin = user?.role === "Global Admin" || user?.role === "Domain Admin";
  const tenantId = getTabTenantId();

  // ── Executive Briefing (cross-area) weekly auto-run ────────────────────
  // Wait for the plan's features before querying: a gated request returns 403
  // upgradeRequired, which would pop the upgrade modal on someone who only
  // came to manage their digest. The settings route needs executiveSummary;
  // the weekly auto-run needs executiveSummaryAuto.
  const execFlag = useFeatureFlagWithLoading("executiveSummary");
  const execAutoFlag = useFeatureFlagWithLoading("executiveSummaryAuto");
  const execFlagsLoading = execFlag.isLoading || execAutoFlag.isLoading;
  const canAutoRunExecutive = !execFlagsLoading && execFlag.enabled && execAutoFlag.enabled;
  const execSettingsKey = ["/api/executive-summary/settings", tenantId];
  const { data: execSettings, isLoading: execLoading } = useQuery<{ autoEnabled: boolean }>({
    queryKey: execSettingsKey,
    queryFn: async () => {
      const res = await fetch("/api/executive-summary/settings", { credentials: "include" });
      if (!res.ok) return { autoEnabled: false };
      return res.json();
    },
    enabled: canAutoRunExecutive,
  });
  const toggleExecAuto = useMutation({
    mutationFn: (autoEnabled: boolean) => putJson("/api/executive-summary/settings", { autoEnabled }),
    onSuccess: (row: { autoEnabled: boolean }) => {
      queryClient.setQueryData(execSettingsKey, row);
      toast({
        title: row.autoEnabled ? "Weekly executive briefing on" : "Weekly executive briefing off",
        description: row.autoEnabled ? "A separate briefing will be generated weekly for each active market in this account." : undefined,
      });
    },
    onError: (error: Error) => toast({ title: "Couldn't update the schedule", description: error.message, variant: "destructive" }),
  });

  // ── Market intelligence briefing: auto-generation + email subscription ─
  const { enabled: scheduledAllowed, isLoading: scheduledFlagLoading } = useFeatureFlagWithLoading("scheduledBriefingUpdates");
  const { data: marketConfig } = useQuery<{ enabled: boolean; frequency: string }>({
    queryKey: ["/api/scheduled-briefing-config"],
    queryFn: async () => {
      const res = await fetch("/api/scheduled-briefing-config", { credentials: "include" });
      if (!res.ok) return { enabled: false, frequency: "weekly" };
      return res.json();
    },
    enabled: !scheduledFlagLoading && scheduledAllowed && isAdmin,
  });
  const toggleMarketAuto = useMutation({
    mutationFn: (enabled: boolean) => putJson("/api/scheduled-briefing-config", { enabled, frequency: "weekly" }),
    onSuccess: (data: { enabled: boolean }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/scheduled-briefing-config"] });
      toast({
        title: data.enabled ? "Weekly market briefing on" : "Weekly market briefing off",
        description: data.enabled ? "A market intelligence briefing will be generated weekly for this market." : undefined,
      });
    },
    onError: (error: Error) => toast({ title: "Couldn't update the schedule", description: error.message, variant: "destructive" }),
  });
  const { data: subscription } = useQuery<{ enabled: boolean; frequency: string }>({
    queryKey: ["/api/briefing-subscriptions"],
    queryFn: async () => {
      const res = await fetch("/api/briefing-subscriptions", { credentials: "include" });
      if (!res.ok) return { enabled: false, frequency: "weekly" };
      return res.json();
    },
    enabled: !scheduledFlagLoading && scheduledAllowed,
  });
  const toggleSubscription = useMutation({
    mutationFn: (enabled: boolean) => putJson("/api/briefing-subscriptions", { enabled, frequency: "weekly" }),
    onSuccess: (data: { enabled: boolean }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/briefing-subscriptions"] });
      toast({ title: data.enabled ? "You'll get the weekly market briefing by email" : "Weekly market briefing emails stopped" });
    },
    onError: (error: Error) => toast({ title: "Couldn't update your subscription", description: error.message, variant: "destructive" }),
  });

  // ── Weekly competitor digest email (per user) ──────────────────────────
  const [digestEnabled, setDigestEnabled] = useState(user?.weeklyDigestEnabled ?? true);
  useEffect(() => { setDigestEnabled(user?.weeklyDigestEnabled ?? true); }, [user?.weeklyDigestEnabled]);
  const toggleDigest = useMutation({
    mutationFn: (weeklyDigestEnabled: boolean) => putJson("/api/me/notifications", { weeklyDigestEnabled }, "PATCH"),
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ["/api/me"] });
      await refetchUser();
      toast({ title: "Digest preference saved" });
    },
    onError: (error: Error) => {
      setDigestEnabled(user?.weeklyDigestEnabled ?? true);
      toast({ title: "Couldn't save your digest preference", description: error.message, variant: "destructive" });
    },
  });
  const sendDigestNow = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/me/digest/send-now", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to send digest");
      return data;
    },
    onSuccess: () => toast({ title: "Test digest sent", description: "Check your inbox." }),
    onError: (error: Error) => toast({ title: "Couldn't send the digest", description: error.message, variant: "destructive" }),
  });

  return (
    <div className="space-y-6" data-testid="briefing-schedule-panel">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4 text-primary" /> Executive briefing
          </CardTitle>
          <CardDescription>The cross-area summary of market position, strategy, marketing and sales.</CardDescription>
        </CardHeader>
        <CardContent>
          <Row
            id="schedule-exec-auto"
            label="Generate weekly"
            description="Builds a fresh briefing each week for every active market in this account."
          >
            {execFlagsLoading ? (
              <Skeleton className="h-5 w-9 rounded-full" />
            ) : !canAutoRunExecutive ? (
              <Unavailable text="Not on your plan" />
            ) : execLoading ? (
              <Skeleton className="h-5 w-9 rounded-full" />
            ) : (
              <Switch
                id="schedule-exec-auto"
                checked={execSettings?.autoEnabled ?? false}
                disabled={toggleExecAuto.isPending}
                onCheckedChange={(v) => toggleExecAuto.mutate(v)}
                data-testid="switch-auto-run"
              />
            )}
          </Row>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Brain className="h-4 w-4 text-primary" /> Market intelligence briefing
          </CardTitle>
          <CardDescription>AI-synthesized market intelligence from your competitive signals, for the current market.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {scheduledFlagLoading ? (
            <Skeleton className="h-10 w-full" />
          ) : !scheduledAllowed ? (
            <Unavailable text="Scheduled briefings aren't on your plan" />
          ) : (
            <>
              <Row
                id="schedule-market-auto"
                label="Generate weekly"
                description={isAdmin ? "Builds a new market briefing every week for this market." : "Only admins can change this schedule."}
              >
                {isAdmin ? (
                  <Switch
                    id="schedule-market-auto"
                    checked={marketConfig?.enabled ?? false}
                    disabled={toggleMarketAuto.isPending}
                    onCheckedChange={(v) => toggleMarketAuto.mutate(v)}
                    data-testid="button-toggle-scheduled-config"
                  />
                ) : (
                  <Unavailable text="Admins only" />
                )}
              </Row>
              <Separator />
              <Row
                id="schedule-market-email"
                label="Email it to me"
                description="Sends you each weekly market briefing by email."
              >
                <Switch
                  id="schedule-market-email"
                  checked={subscription?.enabled ?? false}
                  disabled={toggleSubscription.isPending}
                  onCheckedChange={(v) => toggleSubscription.mutate(v)}
                  data-testid="button-toggle-subscription"
                />
              </Row>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Mail className="h-4 w-4 text-primary" /> Weekly competitor digest
          </CardTitle>
          <CardDescription>A short weekly email summarizing competitor activity and changes.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Row id="weekly-digest" label="Email me the digest" description="Arrives once a week.">
            <Switch
              id="weekly-digest"
              checked={digestEnabled}
              disabled={toggleDigest.isPending}
              onCheckedChange={(v) => { setDigestEnabled(v); toggleDigest.mutate(v); }}
              data-testid="switch-weekly-digest"
            />
          </Row>
          <Separator />
          <Row label="Send a test" description="Sends the digest to you now so you can preview it.">
            <Button
              variant="outline"
              size="sm"
              onClick={() => sendDigestNow.mutate()}
              disabled={sendDigestNow.isPending}
              data-testid="button-send-digest-now"
            >
              {sendDigestNow.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
              Send now
            </Button>
          </Row>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground flex items-center gap-1.5">
        <CalendarClock className="h-3.5 w-3.5" />
        Real-time competitor alerts and @mention emails are in{" "}
        <Link href="/app/settings?tab=notifications" className="text-primary hover:underline">Settings → Notifications</Link>.
      </p>
    </div>
  );
}
