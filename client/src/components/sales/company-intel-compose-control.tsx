import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Loader2, Play, RefreshCw } from "lucide-react";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useTrackedCompanyRefresh } from "@/hooks/use-tracked-company-refresh";

export interface ProspectCompanyIntel {
  kind: "competitor" | "company_profile";
  id: string;
  name: string;
  basis: "domain" | "name";
  freshAt: string | null;
  stale: boolean;
  paused: boolean;
  refreshQueued: boolean;
  hasSummary: boolean;
  fingerprint: string;
}
export interface CompanyIntelResponse { company: ProspectCompanyIntel | null }

export const companyIntelKey = (prospectId: string) => ["/api/sales-outreach/prospects", prospectId, "company-intel"] as const;

const DAY_MS = 86_400_000;

/** "Updated today", "Updated 3 days ago", "Never refreshed". */
export function freshnessLabel(freshAt: string | null, now: number = Date.now()): string {
  if (!freshAt) return "Never refreshed";
  const t = new Date(freshAt).getTime();
  if (Number.isNaN(t)) return "Never refreshed";
  const days = Math.max(0, Math.floor((now - t) / DAY_MS));
  if (days === 0) return "Updated today";
  if (days === 1) return "Updated yesterday";
  if (days < 60) return `Updated ${days} days ago`;
  return `Updated ${Math.round(days / 30)} months ago`;
}

/** Include is on by default only when the matched company's data is recent. */
export function effectiveIncludeCompanyIntel(company: ProspectCompanyIntel | null | undefined, choice: boolean | undefined): boolean {
  if (!company) return false;
  return choice ?? !company.stale;
}

/**
 * Compose-menu section: shown only when the prospect's company is tracked in
 * research. Lets the seller include Orbit's company intelligence, shows how
 * recent it is, and offers a one-off refresh (primary) or reactivation
 * (secondary, paused competitors) when the data is stale.
 */
export function CompanyIntelComposeControl({ prospectId, choice, onChoiceChange, canManage }: {
  prospectId: string;
  choice: boolean | undefined;
  onChoiceChange: (include: boolean) => void;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const { data } = useQuery<CompanyIntelResponse>({
    queryKey: companyIntelKey(prospectId),
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.company?.refreshQueued ? 5000 : false),
  });
  const refetch = () => queryClient.invalidateQueries({ queryKey: companyIntelKey(prospectId) });
  const { refreshOnce, reactivate } = useTrackedCompanyRefresh({ onQueued: refetch, onReactivated: refetch });
  const company = data?.company;
  if (!company) return null;

  const include = effectiveIncludeCompanyIntel(company, choice);
  const refreshing = company.refreshQueued || (refreshOnce.isPending && refreshOnce.variables?.id === company.id);
  const ref = { kind: company.kind, id: company.id, name: company.name };

  return (
    <>
      <DropdownMenuLabel className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Building2 className="w-3.5 h-3.5" /> {company.name}
      </DropdownMenuLabel>
      <DropdownMenuCheckboxItem
        checked={include}
        onCheckedChange={(v) => onChoiceChange(v === true)}
        onSelect={(e) => e.preventDefault()}
        data-testid={`compose-${prospectId}-include-company-intel`}
      >
        <span className="flex flex-col">
          <span>Include company intelligence</span>
          <span className={company.stale ? "text-xs text-amber-600 dark:text-amber-400" : "text-xs text-muted-foreground"} data-testid={`compose-${prospectId}-company-intel-freshness`}>
            {company.stale ? `Stale · ${freshnessLabel(company.freshAt)}` : freshnessLabel(company.freshAt)}
            {company.paused ? " · tracking paused" : ""}
          </span>
        </span>
      </DropdownMenuCheckboxItem>
      {company.stale && canManage && (
        refreshing ? (
          <DropdownMenuItem disabled data-testid={`compose-${prospectId}-company-intel-refreshing`}>
            <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" /> Refreshing company data…
          </DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); refreshOnce.mutate(ref); }} data-testid={`compose-${prospectId}-company-intel-refresh`}>
              <RefreshCw className="w-3.5 h-3.5 mr-2" /> Refresh now (one-off)
            </DropdownMenuItem>
            {company.paused && company.kind === "competitor" && (
              <DropdownMenuItem
                className="text-muted-foreground"
                disabled={reactivate.isPending}
                onSelect={(e) => { e.preventDefault(); reactivate.mutate(ref); }}
                data-testid={`compose-${prospectId}-company-intel-reactivate`}
              >
                <Play className="w-3.5 h-3.5 mr-2" /> Reactivate tracking
              </DropdownMenuItem>
            )}
          </>
        )
      )}
      <DropdownMenuSeparator />
    </>
  );
}
