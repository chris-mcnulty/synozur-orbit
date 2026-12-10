import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

export type TrackedCompanyKind = "competitor" | "company_profile";
export interface TrackedCompanyRef { kind: TrackedCompanyKind; id: string; name?: string }

const errorText = (err: unknown) => (err instanceof Error ? err.message.replace(/^\d{3}: /, "") : "Please try again.");

/**
 * Shared actions for a tracked company whose data is stale or paused:
 * - refreshOnce queues one crawl through the existing manual-crawl endpoints
 *   (202, plan-metered) and never unpauses the company;
 * - reactivate clears the pause so scheduled crawls resume (competitors only).
 */
export function useTrackedCompanyRefresh(opts: { onQueued?: (company: TrackedCompanyRef) => void; onReactivated?: (company: TrackedCompanyRef) => void } = {}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const refreshOnce = useMutation({
    mutationFn: async (company: TrackedCompanyRef) => {
      const url = company.kind === "competitor"
        ? `/api/competitors/${company.id}/crawl`
        : `/api/company-profile/${company.id}/refresh`;
      const res = await apiRequest("POST", url, company.kind === "competitor" ? { analysisType: "full" } : {});
      return (await res.json()) as { message?: string };
    },
    onSuccess: (_data, company) => {
      toast({ title: "Refresh queued", description: `${company.name ?? "Company"} data will update when the crawl finishes. Tracking settings are unchanged.` });
      opts.onQueued?.(company);
    },
    onError: (err) => toast({ title: "Refresh failed", description: errorText(err), variant: "destructive" }),
  });

  const reactivate = useMutation({
    mutationFn: async (company: TrackedCompanyRef) => {
      const res = await apiRequest("POST", `/api/admin/flagged-crawls/competitor/${company.id}/resume`);
      return res.json();
    },
    onSuccess: (_data, company) => {
      queryClient.invalidateQueries({ queryKey: ["/api/competitors"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/flagged-crawls"] });
      toast({ title: "Tracking reactivated", description: `${company.name ?? "This company"} will be crawled again in the next scheduled sweep.` });
      opts.onReactivated?.(company);
    },
    onError: (err) => toast({ title: "Could not reactivate tracking", description: errorText(err), variant: "destructive" }),
  });

  return { refreshOnce, reactivate };
}
