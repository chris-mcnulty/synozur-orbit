import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Mail, ShieldAlert, Loader2, CheckCircle2, Circle, Plug, Mic, Info } from "lucide-react";
import AppLayout from "@/components/layout/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { usePersonalVoice } from "@/components/brand/PersonalVoiceCard";
import { brandVoiceHref } from "@/lib/brand-voice";


interface MailboxStatus {
  connected: boolean;
  canDraft: boolean;
  scopes: string[];
}
interface OutreachSettings {
  globalPause: boolean;
  masterDailyCap: number;
  emailDailyCap: number;
  emailWeeklyCap: number;
  linkedinDailyCap: number;
  linkedinWeeklyCap: number;
  weeklyPerDomainCap: number;
  minReplyRateFloor: number;
  updatedAt?: string | null;
}

const CAP_FIELDS: { key: keyof OutreachSettings; label: string; hint: string }[] = [
  { key: "masterDailyCap", label: "Master daily cap", hint: "Hard ceiling on total approvals/day — trips the breaker." },
  { key: "emailDailyCap", label: "Email / day", hint: "Per-seller email approvals per day." },
  { key: "emailWeeklyCap", label: "Email / week", hint: "Email approvals per week." },
  { key: "linkedinDailyCap", label: "LinkedIn / day", hint: "Kept low — LinkedIn restricts volume." },
  { key: "linkedinWeeklyCap", label: "LinkedIn / week", hint: "LinkedIn approvals per week." },
  { key: "weeklyPerDomainCap", label: "Per-domain / week", hint: "Max touches into one company's domain per week." },
];

export default function OutreachSettingsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [draftSettings, setDraftSettings] = useState<OutreachSettings | null>(null);

  const { data: mailbox } = useQuery<MailboxStatus>({
    queryKey: ["/api/sales-outreach/mailbox/status"],
    queryFn: async () => {
      const r = await fetch("/api/sales-outreach/mailbox/status", { credentials: "include" });
      if (!r.ok) return { connected: false, canDraft: false, scopes: [] };
      return r.json();
    },
  });

  const { data: voice } = usePersonalVoice();

  const { data: settings } = useQuery<OutreachSettings>({
    queryKey: ["/api/sales-outreach/settings"],
    queryFn: async () => {
      const r = await fetch("/api/sales-outreach/settings", { credentials: "include" });
      return r.json();
    },
  });

  useEffect(() => {
    if (settings && !draftSettings) setDraftSettings(settings);
  }, [settings, draftSettings]);

  const connectMailbox = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/sales-outreach/mailbox/consent-url?returnTo=/app/sales/outreach/settings", {
        credentials: "include",
      });
      if (!r.ok) throw new Error((await r.json()).error || "Couldn't start consent");
      return r.json() as Promise<{ url: string }>;
    },
    onSuccess: (data) => {
      window.location.href = data.url;
    },
    onError: (err: any) => toast({ title: "Couldn't connect mailbox", description: err?.message, variant: "destructive" }),
  });

  const saveSettings = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/sales-outreach/settings", draftSettings);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/settings"] });
      toast({ title: "Settings saved" });
    },
    onError: (err: any) => toast({ title: "Save failed", description: err?.message, variant: "destructive" }),
  });

  const mailboxDone = !!mailbox?.canDraft;
  const voiceDone = !!voice;
  const capsDone = !!settings?.updatedAt;
  const allDone = mailboxDone && voiceDone && capsDone;

  const checklistSteps = [
    { label: "Connect your Outlook mailbox", done: mailboxDone },
    { label: "Set up your personal voice (Brand & Voice)", done: voiceDone },
    { label: "Save your send caps (circuit breakers)", done: capsDone },
  ];

  return (
    <AppLayout>
      <div className="max-w-2xl space-y-6" data-testid="page-outreach-settings">
        <Button variant="ghost" size="sm" asChild className="-ml-2">
          <Link href="/app/sales/outreach"><ArrowLeft className="w-4 h-4 mr-1" /> Campaigns</Link>
        </Button>

        <div>
          <h1 className="text-2xl font-bold tracking-tight">Outreach settings</h1>
          <p className="text-muted-foreground mt-1">Connect your mailbox and set the circuit breakers.</p>
        </div>

        {/* Setup checklist — hidden once all steps are complete */}
        {!allDone && (
          <Card data-testid="card-setup-checklist" className="border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Get started</CardTitle>
              <CardDescription>Complete these three steps before running your first campaign.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {checklistSteps.map((step, i) => (
                <div
                  key={i}
                  className="flex items-center gap-3 text-sm"
                  data-testid={`checklist-step-${i}`}
                >
                  {step.done ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" data-testid={`checklist-step-${i}-done`} />
                  ) : (
                    <Circle className="w-4 h-4 shrink-0 text-muted-foreground/50" data-testid={`checklist-step-${i}-pending`} />
                  )}
                  <span className={step.done ? "line-through text-muted-foreground" : ""}>{step.label}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Mailbox connection (per-seller) */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><Mail className="w-4 h-4" /> Your Outlook mailbox</CardTitle>
            <CardDescription>Approved drafts are created in your mailbox — you click Send.</CardDescription>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-4">
            <div className="text-sm">
              {mailbox?.canDraft ? (
                <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" /> Connected with draft permission
                </span>
              ) : mailbox?.connected ? (
                <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <ShieldAlert className="w-4 h-4" /> Connected, but draft permission not granted
                </span>
              ) : (
                <span className="text-muted-foreground">Not connected</span>
              )}
            </div>
            <Button onClick={() => connectMailbox.mutate()} disabled={connectMailbox.isPending} data-testid="button-connect-mailbox">
              {connectMailbox.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Plug className="w-4 h-4 mr-1" />}
              {mailbox?.canDraft ? "Reconnect" : "Connect mailbox"}
            </Button>
          </CardContent>
        </Card>

        {/* Personal voice: edited in Brand & Voice with the company and account voices. */}
        <Card data-testid="card-personal-voice-link">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="text-sm">
              <p className="font-medium flex items-center gap-2"><Mic className="w-4 h-4" /> Your voice</p>
              {voice ? (
                <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 mt-1">
                  <CheckCircle2 className="w-4 h-4" /> Voice profile set
                </span>
              ) : (
                <span className="text-muted-foreground">No personal voice yet. Extract it from your Sent Items or write your own rules.</span>
              )}
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href={brandVoiceHref("personal")} data-testid="link-edit-personal-voice">{voice ? "Edit in Brand & Voice" : "Set up in Brand & Voice"}</Link>
            </Button>
          </CardContent>
        </Card>

        {/* Circuit breakers */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><ShieldAlert className="w-4 h-4" /> Circuit breakers</CardTitle>
            <CardDescription>Hard limits that fail closed. LinkedIn defaults stay conservative.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-md border p-3">
              <div>
                <div className="font-medium text-sm flex items-center gap-2">
                  Global pause {draftSettings?.globalPause && <Badge variant="destructive" className="text-[10px]">PAUSED</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">Halts all outreach approvals immediately.</p>
              </div>
              <Switch
                checked={!!draftSettings?.globalPause}
                onCheckedChange={(v) => draftSettings && setDraftSettings({ ...draftSettings, globalPause: v })}
                data-testid="switch-global-pause"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              {CAP_FIELDS.map((f) => (
                <div key={f.key} className="space-y-1">
                  <Label htmlFor={f.key}>{f.label}</Label>
                  <Input
                    id={f.key}
                    type="number"
                    min={0}
                    value={draftSettings ? (draftSettings[f.key] as number) : 0}
                    onChange={(e) =>
                      draftSettings && setDraftSettings({ ...draftSettings, [f.key]: Number(e.target.value) })
                    }
                    data-testid={`cap-${f.key}`}
                  />
                  <p className="text-[11px] text-muted-foreground">{f.hint}</p>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <Button onClick={() => saveSettings.mutate()} disabled={!draftSettings || saveSettings.isPending} data-testid="button-save-settings">
                {saveSettings.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
                Save settings
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
