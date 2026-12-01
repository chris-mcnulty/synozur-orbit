import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { toast } from "sonner";
import { Loader2, RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useUser } from "@/lib/userContext";
import { useFeatureFlagWithLoading } from "@/hooks/useFeatureFlag";

interface HubspotSubscriptionStatus {
  connected: boolean;
  outboundAllowed: boolean;
  connection: null | { defaultSubscriptionId: string | null; emailSyncReady: boolean };
}
type SubscriptionTypeOption = { id: string; name: string; description: string | null };

async function getJson<T>(url: string, fallback: T): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) return fallback;
  return res.json();
}

/**
 * Which HubSpot subscription types Orbit's unsubscribes and consent checks
 * use: a default for marketing email, plus one per Orbit subscription type.
 * Shown beside the subscription types in Audiences & Consent, for admins
 * whose HubSpot connection can write back. (It was part of Settings' HubSpot
 * card, away from the types it maps.)
 */
export function HubspotSubscriptionSync() {
  const { user } = useUser();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === "Domain Admin" || user?.role === "Global Admin";
  // The HubSpot endpoints are admin-only and plan-gated; asking without both
  // would pop the upgrade prompt.
  const flag = useFeatureFlagWithLoading("hubspotIntegration");
  const allowed = isAdmin && !flag.isLoading && flag.enabled;

  const { data: status } = useQuery<HubspotSubscriptionStatus | null>({
    queryKey: ["/api/integrations/hubspot/status"],
    queryFn: () => getJson("/api/integrations/hubspot/status", null),
    enabled: allowed,
  });
  const conn = status?.connection ?? null;
  const writeBack = allowed && !!status?.connected && !!status.outboundAllowed && !!conn;
  const emailSyncReady = writeBack && conn!.emailSyncReady === true;

  const { data: hsSubTypes } = useQuery<{ types: SubscriptionTypeOption[] }>({
    queryKey: ["/api/integrations/hubspot/subscription-types"],
    queryFn: () => getJson("/api/integrations/hubspot/subscription-types", { types: [] }),
    enabled: emailSyncReady,
  });
  const { data: orbitSubTypes = [] } = useQuery<SubscriptionTypeOption[]>({
    queryKey: ["/api/email-subscription-types"],
    queryFn: async () => {
      const data = await getJson<SubscriptionTypeOption[] | { types?: SubscriptionTypeOption[] }>("/api/email-subscription-types", []);
      return Array.isArray(data) ? data : (data.types ?? []);
    },
    enabled: emailSyncReady,
  });
  const { data: savedMappings } = useQuery<{ mappings: Array<{ emailCategory: string; hubspotSubscriptionId: string }> }>({
    queryKey: ["/api/integrations/hubspot/subscription-mappings"],
    queryFn: () => getJson("/api/integrations/hubspot/subscription-mappings", { mappings: [] }),
    enabled: emailSyncReady,
  });

  // Orbit subscription type name → HubSpot subscription ID ("__default__" = use the default).
  const [pendingMappings, setPendingMappings] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!savedMappings?.mappings) return;
    setPendingMappings(Object.fromEntries(savedMappings.mappings.map((m) => [m.emailCategory, m.hubspotSubscriptionId])));
  }, [savedMappings]);

  const saveMappings = useMutation({
    mutationFn: async () => {
      const mappings = Object.entries(pendingMappings)
        .filter(([, v]) => v && v.trim() && v !== "__default__")
        .map(([emailCategory, hubspotSubscriptionId]) => ({ emailCategory, hubspotSubscriptionId }));
      const res = await fetch("/api/integrations/hubspot/subscription-mappings", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mappings }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Save failed");
    },
    onSuccess: () => {
      toast.success("Subscription mappings saved");
      queryClient.invalidateQueries({ queryKey: ["/api/integrations/hubspot/subscription-mappings"] });
    },
    onError: (err: any) => toast.error(err?.message || "Could not save mappings"),
  });

  const saveDefault = (value: string) => {
    if (value === (conn?.defaultSubscriptionId ?? "")) return;
    fetch("/api/integrations/hubspot", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ defaultSubscriptionId: value || null }),
    })
      .then((res) => {
        if (!res.ok) throw new Error();
        toast.success("Marketing subscription ID saved");
        return queryClient.invalidateQueries({ queryKey: ["/api/integrations/hubspot/status"] });
      })
      .catch(() => toast.error("Could not save the marketing subscription ID"));
  };

  if (!writeBack) return null;

  return (
    <Card data-testid="card-hubspot-subscription-sync">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <RefreshCw className="h-4 w-4" />
          HubSpot subscription sync
        </CardTitle>
        <CardDescription>
          Unsubscribes write back to HubSpot, and consent checks read from it, using these HubSpot subscription types.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!emailSyncReady && (
          <p className="text-xs text-muted-foreground" data-testid="text-hubspot-email-sync-not-ready">
            HubSpot email sync isn't ready yet. Reconnect HubSpot with email permissions in{" "}
            <Link href="/app/settings?tab=connections#hubspot-integration" className="text-primary hover:underline">Settings → Connections</Link>.
          </p>
        )}
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label htmlFor="hubspot-subscription-id" className="text-sm">Marketing subscription ID</Label>
            <p className="text-xs text-muted-foreground">
              The HubSpot subscription type marketing email maps to by default. Find it in HubSpot under Settings → Marketing → Email →
              Subscription types. Leave blank to skip write-back.
            </p>
          </div>
          <Input
            id="hubspot-subscription-id"
            key={conn!.defaultSubscriptionId ?? ""}
            defaultValue={conn!.defaultSubscriptionId ?? ""}
            placeholder="e.g. 12345678"
            className="w-48"
            disabled={!emailSyncReady}
            onBlur={(e) => saveDefault(e.target.value.trim())}
            data-testid="input-hubspot-subscription-id"
          />
        </div>

        {emailSyncReady && orbitSubTypes.length > 0 && (
          <div className="space-y-2" data-testid="section-hubspot-subscription-mappings">
            <div>
              <Label className="text-sm">Per subscription type</Label>
              <p className="text-xs text-muted-foreground">
                Map each subscription type above to a HubSpot subscription. "Use default" falls back to the marketing subscription ID.
              </p>
            </div>
            <div className="rounded-md border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium text-muted-foreground">Orbit subscription type</th>
                    <th className="text-left px-3 py-2 font-medium text-muted-foreground">HubSpot subscription</th>
                  </tr>
                </thead>
                <tbody>
                  {orbitSubTypes.map((ot) => (
                    <tr key={ot.id} className="border-t">
                      <td className="px-3 py-2">
                        <span className="font-medium">{ot.name}</span>
                        {ot.description && <p className="text-xs text-muted-foreground">{ot.description}</p>}
                      </td>
                      <td className="px-3 py-2">
                        <Select
                          value={pendingMappings[ot.name] || "__default__"}
                          onValueChange={(v) => setPendingMappings((prev) => ({ ...prev, [ot.name]: v }))}
                        >
                          <SelectTrigger className="w-64" data-testid={`select-hs-sub-${ot.id}`}>
                            <SelectValue placeholder="Use default" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__default__">Use default</SelectItem>
                            {(hsSubTypes?.types ?? []).map((hs) => (
                              <SelectItem key={hs.id} value={hs.id}>
                                {hs.name}
                                {hs.description ? ` — ${hs.description.slice(0, 60)}` : ""}
                              </SelectItem>
                            ))}
                            {(hsSubTypes?.types ?? []).length === 0 && (
                              <SelectItem value="__loading__" disabled>
                                {hsSubTypes ? "No active types found" : "Loading…"}
                              </SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end">
              <Button size="sm" onClick={() => saveMappings.mutate()} disabled={saveMappings.isPending} data-testid="button-save-subscription-mappings">
                {saveMappings.isPending ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : null}
                Save mappings
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
