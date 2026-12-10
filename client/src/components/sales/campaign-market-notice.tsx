import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { setTabMarketId, setTabTenantId } from "@/lib/tabContext";

interface MarketsData {
  markets: Array<{ id: string; name: string }>;
  activeMarketId: string | null;
}

/** True when a campaign belongs to a market other than the one this tab is working in. */
export function isOtherMarketCampaign(campaignMarketId: string | null | undefined, activeMarketId: string | null | undefined) {
  return !!campaignMarketId && !!activeMarketId && campaignMarketId !== activeMarketId;
}

/**
 * Campaigns are listed across markets, but their contacts can only be
 * researched, drafted or edited from the campaign's own market. Explain that
 * up front and offer the switch, instead of letting each contact action fail.
 */
export default function CampaignMarketNotice({ campaignMarketId }: { campaignMarketId: string | null | undefined }) {
  const queryClient = useQueryClient();
  const { data } = useQuery<MarketsData>({
    queryKey: ["/api/markets"],
    queryFn: async () => {
      const response = await fetch("/api/markets", { credentials: "include" });
      if (!response.ok) throw new Error("Failed to load markets");
      return response.json();
    },
  });
  const switchMarket = useMutation({
    mutationFn: async (marketId: string) => (await apiRequest("POST", "/api/context/market", { marketId })).json(),
    onSuccess: (result: { activeTenantId?: string | null; activeMarketId?: string | null }) => {
      if (result?.activeTenantId) setTabTenantId(result.activeTenantId);
      if (result?.activeMarketId) setTabMarketId(result.activeMarketId);
      queryClient.invalidateQueries();
    },
  });
  if (!data || !isOtherMarketCampaign(campaignMarketId, data.activeMarketId)) return null;
  const campaignMarket = data.markets.find((m) => m.id === campaignMarketId);
  const activeMarket = data.markets.find((m) => m.id === data.activeMarketId);
  const campaignName = campaignMarket?.name ?? "another market";
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-lg border border-amber-400/60 bg-amber-500/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between" data-testid="notice-campaign-other-market">
      <p>
        This campaign belongs to the <strong>{campaignName}</strong> market, but you're working in{" "}
        <strong>{activeMarket?.name ?? "a different market"}</strong>. Contact notes, research and drafts only work from the campaign's own market.
      </p>
      {campaignMarket && (
        <Button size="sm" className="shrink-0" disabled={switchMarket.isPending} onClick={() => switchMarket.mutate(campaignMarket.id)} data-testid="button-switch-to-campaign-market">
          <ArrowRightLeft className="mr-1 h-4 w-4" /> {switchMarket.isPending ? "Switching…" : `Switch to ${campaignMarket.name}`}
        </Button>
      )}
      {switchMarket.isError && <p className="text-destructive">Couldn't switch markets. Use the market picker at the top of the page.</p>}
    </div>
  );
}
