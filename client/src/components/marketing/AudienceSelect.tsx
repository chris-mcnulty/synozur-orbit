import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getTabMarketId, getTabTenantId } from "@/lib/tabContext";
import { audiencesHref } from "@/lib/audiences";
import { useFeatureFlagWithLoading } from "@/hooks/useFeatureFlag";

export interface AudienceOption {
  id: string;
  name: string;
  memberCount: number;
  source?: string;
}

const SOURCE_LABEL: Record<string, string> = { hubspot_list: "HubSpot mirror", static: "static" };

/**
 * Saved audiences (rule-based, static and HubSpot-mirrored) for the active
 * workspace. Audiences need the Marketing Contacts feature; without it the
 * request isn't made, since a refusal would open the upgrade prompt.
 */
export function useAudiences(enabled = true) {
  const flag = useFeatureFlagWithLoading("marketingContacts");
  const query = useQuery<AudienceOption[]>({
    queryKey: ["/api/marketing-segments", getTabTenantId(), getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/marketing-segments", { credentials: "include" });
      if (!r.ok) throw new Error("Could not load audiences.");
      return r.json();
    },
    enabled: enabled && !flag.isLoading && flag.enabled,
  });
  return { ...query, isLoading: flag.isLoading || query.isLoading, unavailable: !flag.isLoading && !flag.enabled };
}

/**
 * The one way to pick a saved audience, shared by newsletter sends and
 * workflow triggers. Audiences are created and edited in Audiences & Consent,
 * which the empty state links to.
 */
export function AudienceSelect({
  value,
  onChange,
  enabled = true,
  label = "Audience",
  id = "audience-select",
  testId = "select-audience",
}: {
  value: string;
  onChange: (id: string) => void;
  enabled?: boolean;
  label?: string;
  id?: string;
  testId?: string;
}) {
  const { data: audiences = [], isLoading: loading, isError, refetch, unavailable } = useAudiences(enabled);
  // A disabled query never loads; only show loading while it can.
  const isLoading = enabled && !unavailable && loading;
  const selected = audiences.find((a) => a.id === value);

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {unavailable ? (
        <p className="text-xs text-muted-foreground" data-testid="text-audiences-unavailable">Audiences aren't included in your plan.</p>
      ) : isLoading ? (
        <div className="h-10 animate-pulse rounded bg-muted" aria-label="Loading audiences" />
      ) : isError ? (
        <div className="flex items-center justify-between rounded border border-destructive/30 p-3 text-xs">
          <span className="text-destructive">Audiences could not be loaded.</span>
          <Button type="button" size="sm" variant="outline" onClick={() => refetch()}>Retry</Button>
        </div>
      ) : audiences.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="text-no-audiences">
          No audiences yet.{" "}
          <Link href={audiencesHref()} className="text-primary hover:underline">Create one in Audiences &amp; Consent</Link>.
        </p>
      ) : (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger id={id} data-testid={testId}>
            <SelectValue placeholder="Choose an audience…" />
          </SelectTrigger>
          <SelectContent>
            {audiences.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name} ({a.memberCount} contacts{a.source && SOURCE_LABEL[a.source] ? ` · ${SOURCE_LABEL[a.source]}` : ""})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {value && !isLoading && !isError && audiences.length > 0 && !selected && (
        <p className="text-xs text-amber-600" data-testid="text-audience-missing">This audience no longer exists. Choose another.</p>
      )}
      {selected?.memberCount === 0 && (
        <p className="text-xs text-amber-600" data-testid="text-audience-empty">This audience has no members, so nobody would receive this.</p>
      )}
    </div>
  );
}
