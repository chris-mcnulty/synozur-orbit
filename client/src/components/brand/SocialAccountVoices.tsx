import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { AtSign, Mic } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getTabMarketId } from "@/lib/tabContext";
import { VoiceProfileDialog, type SocialAccount } from "@/pages/app/marketing/social-accounts";

/**
 * Each social account's voice: person, tone, phrases and editorial guidance
 * that override the company voice for posts from that account. Edited with
 * the same dialog as on Social Accounts; listed here with the other voices.
 */
export function SocialAccountVoices() {
  const [voiceAccount, setVoiceAccount] = useState<SocialAccount | null>(null);
  const { data: accounts = [], isLoading } = useQuery<SocialAccount[]>({
    queryKey: ["/api/social-accounts", getTabMarketId(), "includeReconnectNeeded"],
    queryFn: async () => {
      const r = await fetch("/api/social-accounts?includeReconnectNeeded=true", { credentials: "include" });
      return r.ok ? r.json() : [];
    },
  });

  return (
    <Card data-testid="card-social-account-voices">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><AtSign className="h-5 w-5" /> Social account voices</CardTitle>
        <CardDescription>
          Posts from each account follow the company voice unless the account sets its own person, tone, phrases or guidance here.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-16 animate-pulse rounded bg-muted" aria-label="Loading social accounts" />
        ) : accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="text-no-social-accounts">
            No social accounts yet.{" "}
            <Link href="/app/marketing/social-accounts" className="text-primary hover:underline">Connect one in Social Accounts</Link>.
          </p>
        ) : (
          <ul className="divide-y">
            {accounts.map((account) => (
              <li key={account.id} className="flex items-center justify-between gap-3 py-2" data-testid={`row-account-voice-${account.id}`}>
                <div className="min-w-0">
                  <p className="font-medium truncate">{account.accountName}</p>
                  <Badge variant="outline" className="capitalize text-[10px]">{account.platform}</Badge>
                </div>
                <Button size="sm" variant="outline" onClick={() => setVoiceAccount(account)} data-testid={`button-edit-account-voice-${account.id}`}>
                  <Mic className="h-4 w-4 mr-1" /> Edit voice
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {voiceAccount && (
        <VoiceProfileDialog account={voiceAccount} open={!!voiceAccount} onOpenChange={(open) => { if (!open) setVoiceAccount(null); }} />
      )}
    </Card>
  );
}
