import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Info, Loader2, Mic } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";

const SOUND_LIKE_ME_STARTER = `Banned words & phrases: leverage, unlock, delve, certainly, it's worth noting,
game-changer, deep dive, at the end of the day, empower, seamlessly, groundbreaking,
I'd be happy to, Absolutely!, robust, cutting-edge, in today's fast-paced world.

Style rules:
- Short sentences. One idea per sentence.
- No passive voice.
- Don't open with a rhetorical question.
- No em dashes — use commas or periods.
- No hashtags.
- End on a concrete statement or CTA, never a soft landing.`;

export interface PersonalVoiceProfile {
  id: string;
  styleGuidance: string | null;
  preferredPhrases: string[] | null;
  soundLikeMeInstructions: string | null;
}

/** The signed-in person's voice profile (null until extracted or written). */
export function usePersonalVoice() {
  return useQuery<PersonalVoiceProfile | null>({
    queryKey: ["/api/sales-outreach/voice"],
    queryFn: async () => {
      const r = await fetch("/api/sales-outreach/voice", { credentials: "include" });
      if (!r.ok) return null;
      return r.json();
    },
  });
}

/**
 * Your voice: how drafts sound when Orbit writes as you (outreach emails and
 * LinkedIn messages). Extracted from your Outlook Sent Items, plus your own
 * "sound like me" rules. Part of Brand & Voice (moved from Outreach Settings).
 */
export function PersonalVoiceCard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [soundLikeMeText, setSoundLikeMeText] = useState<string>("");

  const { data: mailbox } = useQuery<{ connected: boolean; canDraft: boolean }>({
    queryKey: ["/api/sales-outreach/mailbox/status"],
    queryFn: async () => {
      const r = await fetch("/api/sales-outreach/mailbox/status", { credentials: "include" });
      if (!r.ok) return { connected: false, canDraft: false, scopes: [] };
      return r.json();
    },
  });
  const { data: voice, isLoading: voiceLoading } = usePersonalVoice();

  useEffect(() => {
    if (voice !== undefined) setSoundLikeMeText(voice?.soundLikeMeInstructions ?? "");
  }, [voice]);

  const extractVoice = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/sales-outreach/voice/extract", {});
      return res.json();
    },
    onSuccess: (data: { sampleCount: number }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/voice"] });
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/readiness"] });
      toast({ title: "Voice extracted", description: `Analyzed ${data.sampleCount} sent emails.` });
    },
    onError: (err: any) => toast({ title: "Couldn't extract voice", description: err?.message, variant: "destructive" }),
  });

  const saveSoundLikeMe = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", "/api/sales-outreach/voice", { soundLikeMeInstructions: soundLikeMeText || null });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/voice"] });
      toast({ title: "Writing instructions saved" });
    },
    onError: (err: any) => toast({ title: "Save failed", description: err?.message, variant: "destructive" }),
  });

  return (
    <Card data-testid="card-personal-voice">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2"><Mic className="w-4 h-4" /> Your voice</CardTitle>
        <CardDescription>Extracted from your Sent Items so drafts sound like you. Refresh anytime.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="text-sm">
            {voice ? (
              <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4" /> Voice profile set
              </span>
            ) : (
              <span className="text-muted-foreground">No personal voice yet</span>
            )}
          </div>
          <Button
            variant="outline"
            onClick={() => extractVoice.mutate()}
            disabled={extractVoice.isPending || !mailbox?.canDraft}
            title={!mailbox?.canDraft ? "Connect your mailbox first" : undefined}
            data-testid="button-extract-voice"
          >
            {extractVoice.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Mic className="w-4 h-4 mr-1" />}
            {voice ? "Re-extract" : "Extract from Sent Items"}
          </Button>
        </div>
        {!mailbox?.canDraft && (
          <p className="text-xs text-muted-foreground" data-testid="text-connect-mailbox-for-voice">
            To extract from Sent Items,{" "}
            <Link href="/app/sales/outreach/settings" className="text-primary hover:underline">connect your Outlook mailbox</Link> first.
          </p>
        )}
        {!voiceLoading && !voice && (
          <div className="flex gap-2.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-3 py-2.5 text-sm text-blue-800 dark:text-blue-300" data-testid="banner-no-voice-profile">
            <Info className="w-4 h-4 mt-0.5 shrink-0" />
            <p>No voice profile yet — you can add custom writing instructions below, or connect your mailbox and click <strong>Extract from Sent Items</strong> to analyse your sent emails automatically and enrich the profile with your real tone and style.</p>
          </div>
        )}

        {voice?.styleGuidance && (
          <p className="text-xs text-muted-foreground border-l-2 pl-2 leading-relaxed">{voice.styleGuidance}</p>
        )}

        {/* "Sound like me" freeform writing instructions */}
        <div className="space-y-1 pt-2 border-t">
          <Label className="text-xs">"Sound like me" instructions</Label>
          <p className="text-[11px] text-muted-foreground">Paste your personal writing rules, style notes, or AI cliché list here. Markdown is fine.</p>
          <Textarea
            rows={6}
            value={soundLikeMeText}
            onChange={e => setSoundLikeMeText(e.target.value)}
            placeholder="e.g., Short sentences. Never use 'leverage', 'unlock', or 'delve'. No passive voice. End on a concrete statement."
            data-testid="voice-textarea-sound-like-me-outreach"
          />
          <details className="mt-1">
            <summary className="text-[11px] text-muted-foreground cursor-pointer select-none hover:text-foreground transition-colors">Need a starting point?</summary>
            <pre className="mt-2 text-[11px] bg-muted rounded p-3 whitespace-pre-wrap leading-relaxed select-all">{SOUND_LIKE_ME_STARTER}</pre>
          </details>
          <div className="flex justify-end pt-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => saveSoundLikeMe.mutate()}
              disabled={saveSoundLikeMe.isPending}
              data-testid="button-save-sound-like-me"
            >
              {saveSoundLikeMe.isPending ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
              Save instructions
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
