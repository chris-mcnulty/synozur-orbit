import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import {
  Building2, BarChart2, Star, FileText, Rocket, MessageCircle, Check, Loader2,
} from "lucide-react";
import AppLayout, { NestedLayoutProvider } from "@/components/layout/AppLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useFeatureFlagWithLoading } from "@/hooks/useFeatureFlag";
import { Badge } from "@/components/ui/badge";
import { getTabMarketId } from "@/lib/tabContext";
import {
  companyWorkspaceHref,
  isCompanyWorkspaceTab,
  type CompanyWorkspaceTab,
} from "@/lib/company-workspace";
import CompanyBaseline from "@/pages/app/company-baseline";
import Analysis from "@/pages/app/analysis";
import ActionItems from "@/pages/app/action-items";
import BaselineSummaryPage from "@/pages/app/baseline-summary";
import GtmPlanPage from "@/pages/app/marketing/gtm-plan";
import MessagingFrameworkPage from "@/pages/app/marketing/messaging-framework";

const TAB_META: Record<CompanyWorkspaceTab, { label: string; icon: typeof Building2 }> = {
  overview: { label: "Overview", icon: Building2 },
  analysis: { label: "Analysis", icon: BarChart2 },
  recommendations: { label: "Recommendations", icon: Star },
  summary: { label: "Summary", icon: FileText },
  "gtm-plan": { label: "GTM Plan", icon: Rocket },
  messaging: { label: "Messaging", icon: MessageCircle },
};

const TAB_PANELS: Record<CompanyWorkspaceTab, () => ReactNode> = {
  overview: () => <CompanyBaseline />,
  analysis: () => <Analysis />,
  recommendations: () => <ActionItems defaultSource="recommendations" />,
  summary: () => <BaselineSummaryPage />,
  "gtm-plan": () => <GtmPlanPage />,
  messaging: () => <MessagingFrameworkPage />,
};

async function getJson<T>(url: string, fallback: T): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) return fallback;
  return res.json();
}

function GeneratedCheck() {
  return (
    <Badge variant="secondary" className="ml-1 h-5 w-5 p-0 flex items-center justify-center" aria-label="Generated">
      <Check className="h-3 w-3" />
    </Badge>
  );
}

/**
 * The company workspace: the company's baseline and every artifact generated
 * from it, as tabs on one page — the same shape as Product Detail. Analysis,
 * AI recommendations, the executive summary, the GTM plan and the messaging
 * framework used to be six separate pages across Research and Marketing;
 * their old URLs redirect here (see App.tsx).
 *
 * Each tab renders the existing page component. NestedLayoutProvider turns
 * their own <AppLayout> wrappers into pass-throughs, so they keep their
 * loading, empty and feature-gate states without a second header.
 */
export default function CompanyWorkspacePage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const requested = new URLSearchParams(search).get("tab");
  const tab: CompanyWorkspaceTab = isCompanyWorkspaceTab(requested) ? requested : "overview";
  const marketId = getTabMarketId();

  // The "generated" checks only query artifacts this plan can use, once the
  // plan's features are known. A gated request returns 403 upgradeRequired,
  // which the global fetch interceptor turns into an upgrade modal just for
  // visiting the workspace. (Each tab's own page handles its own gating.)
  const summaryFlag = useFeatureFlagWithLoading("recommendations");
  const gtmFlag = useFeatureFlagWithLoading("gtmPlan");
  const messagingFlag = useFeatureFlagWithLoading("messagingFramework");
  const canSummary = !summaryFlag.isLoading && summaryFlag.enabled;
  const canGtm = !gtmFlag.isLoading && gtmFlag.enabled;
  const canMessaging = !messagingFlag.isLoading && messagingFlag.enabled;

  // Same keys the embedded pages use, so these are shared cache entries.
  const { data: profile, isLoading: profileLoading } = useQuery<any>({
    queryKey: ["/api/company-profile", marketId],
    queryFn: () => getJson("/api/company-profile", null),
  });
  const { data: analysis } = useQuery<any>({
    queryKey: ["/api/analysis", marketId],
    queryFn: () => getJson("/api/analysis", null),
  });
  const { data: summary } = useQuery<any>({
    queryKey: ["/api/baseline/executive-summary", marketId],
    queryFn: () => getJson("/api/baseline/executive-summary", null),
    enabled: canSummary,
  });
  const { data: gtmPlan } = useQuery<any>({
    queryKey: ["/api/baseline/recommendations/gtm_plan", marketId],
    queryFn: () => getJson("/api/baseline/recommendations/gtm_plan", null),
    enabled: !!profile && canGtm,
  });
  const { data: messaging } = useQuery<any>({
    queryKey: ["/api/baseline/recommendations/messaging_framework", marketId],
    queryFn: () => getJson("/api/baseline/recommendations/messaging_framework", null),
    enabled: !!profile && canMessaging,
  });

  const generated: Partial<Record<CompanyWorkspaceTab, boolean>> = {
    analysis: !!(analysis && (analysis.themes?.length || analysis.messaging?.length || analysis.gaps?.length)),
    summary: !!summary?.exists,
    "gtm-plan": !!gtmPlan?.lastGeneratedAt,
    messaging: !!messaging?.lastGeneratedAt,
  };

  const setTab = (next: string) => {
    if (!isCompanyWorkspaceTab(next)) return;
    navigate(companyWorkspaceHref(next), { replace: true });
  };

  const companyName: string | undefined = profile?.companyName || undefined;

  return (
    <AppLayout breadcrumbs={[{ label: companyName || "Company", href: companyWorkspaceHref() }, ...(tab === "overview" ? [] : [{ label: TAB_META[tab].label }])]}>
      <div className="space-y-6" data-testid="company-workspace">
        <div className="flex items-center gap-3">
          {profile?.logoUrl ? (
            <img src={profile.logoUrl} alt="" className="w-12 h-12 rounded-xl object-contain bg-muted" />
          ) : (
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-primary to-secondary flex items-center justify-center">
              <Building2 className="w-6 h-6 text-primary-foreground" />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="text-3xl font-bold tracking-tight truncate" data-testid="text-company-workspace-title">
              {profileLoading ? <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /> : companyName || "Your company"}
            </h1>
            <p className="text-muted-foreground text-sm">
              Your company baseline and everything Orbit generates from it, in one place.
            </p>
          </div>
        </div>

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="flex flex-wrap h-auto gap-1" data-testid="company-workspace-tabs">
            {(Object.keys(TAB_META) as CompanyWorkspaceTab[]).map((id) => {
              const { label, icon: Icon } = TAB_META[id];
              return (
                <TabsTrigger key={id} value={id} className="flex items-center gap-1" data-testid={`company-tab-${id}`}>
                  <Icon className="h-4 w-4" />
                  {label}
                  {generated[id] && <GeneratedCheck />}
                </TabsTrigger>
              );
            })}
          </TabsList>

          {/* Each page sits in its tab's labelled tabpanel. Radix mounts only
              the active TabsContent, so inactive tabs don't fetch. Embedded
              pages keep their own titles as section headings, scaled below
              the workspace title so the hierarchy reads correctly. */}
          <NestedLayoutProvider>
            {(Object.keys(TAB_PANELS) as CompanyWorkspaceTab[]).map((id) => (
              <TabsContent
                key={id}
                value={id}
                className="mt-6 [&_h1]:text-xl [&_h1]:font-semibold"
                data-testid={`company-tab-panel-${id}`}
              >
                {TAB_PANELS[id]()}
              </TabsContent>
            ))}
          </NestedLayoutProvider>
        </Tabs>
      </div>
    </AppLayout>
  );
}
