import { Link, useLocation, useSearch } from "wouter";
import { Newspaper, Sparkles, Brain, CalendarClock, FileText, ArrowRight } from "lucide-react";
import AppLayout, { NestedLayoutProvider } from "@/components/layout/AppLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageFeatureGate } from "@/components/UpgradePrompt";
import BriefingSchedulePanel from "@/components/BriefingSchedulePanel";
import CompanyBriefingPage from "@/pages/app/company-briefing";
import IntelligenceBriefingPage from "@/pages/app/intelligence-briefing";
import { companyWorkspaceHref } from "@/lib/company-workspace";

export const BRIEFING_VIEWS = ["executive", "market", "schedule"] as const;
export type BriefingView = (typeof BRIEFING_VIEWS)[number];

const VIEW_META: Record<BriefingView, { label: string; icon: typeof Sparkles; description: string }> = {
  executive: {
    label: "Executive",
    icon: Sparkles,
    description: "One summary across market position, strategy, marketing and sales.",
  },
  market: {
    label: "Market intelligence",
    icon: Brain,
    description: "What changed in your market, synthesized from competitive signals.",
  },
  schedule: {
    label: "Schedule & delivery",
    icon: CalendarClock,
    description: "Every recurring briefing and digest email, in one place.",
  },
};

function isBriefingView(value: string | null): value is BriefingView {
  return !!value && (BRIEFING_VIEWS as readonly string[]).includes(value);
}

/**
 * Briefings: the reports you read to catch up. The cross-area Executive
 * Briefing and the Market Intelligence briefing used to be separate pages
 * (Home → Executive Briefing, Research → Intelligence Feed), each with its
 * own schedule switches, plus a weekly digest switch in Settings. They now
 * share one page and one Schedule & delivery panel.
 *
 * The company baseline summary is not a recurring briefing; it lives with
 * the other baseline artifacts in the company workspace (linked below).
 */
export default function BriefingsPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(search);
  const requested = params.get("view");
  const view: BriefingView = isBriefingView(requested) ? requested : "executive";

  const setView = (next: string) => {
    if (!isBriefingView(next)) return;
    navigate(next === "executive" ? "/app/briefings" : `/app/briefings?view=${next}`, { replace: true });
  };

  return (
    <AppLayout breadcrumbs={[{ label: "Briefings", href: "/app/briefings" }, { label: VIEW_META[view].label }]}>
      <div className="space-y-6" data-testid="briefings-page">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
              <Newspaper className="h-7 w-7 text-primary" /> Briefings
            </h1>
            <p className="text-muted-foreground mt-1">{VIEW_META[view].description}</p>
          </div>
          <Link
            href={companyWorkspaceHref("summary")}
            className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/40"
            data-testid="link-company-summary"
          >
            <FileText className="h-3.5 w-3.5" />
            Looking for the company summary? It's in your company workspace
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <Tabs value={view} onValueChange={setView}>
          <TabsList className="flex flex-wrap h-auto gap-1" data-testid="briefings-tabs">
            {BRIEFING_VIEWS.map((id) => {
              const { label, icon: Icon } = VIEW_META[id];
              return (
                <TabsTrigger key={id} value={id} className="flex items-center gap-1" data-testid={`briefings-tab-${id}`}>
                  <Icon className="h-4 w-4" />
                  {label}
                </TabsTrigger>
              );
            })}
          </TabsList>

          {/* Each view sits in its tab's labelled tabpanel; Radix mounts only
              the active one. Embedded pages keep their own titles as section
              headings, scaled below the page title. Gates apply per view. */}
          <NestedLayoutProvider>
            <TabsContent value="executive" className="mt-6 [&_h1]:text-xl [&_h1]:font-semibold" data-testid="briefings-panel-executive">
              <PageFeatureGate
                featureKey="executiveSummary"
                label="Executive Briefing"
                description="One unified AI summary across market position, strategy, marketing, and sales. Upgrade to unlock this feature."
              >
                <CompanyBriefingPage />
              </PageFeatureGate>
            </TabsContent>
            <TabsContent value="market" className="mt-6 [&_h1]:text-xl [&_h1]:font-semibold" data-testid="briefings-panel-market">
              <PageFeatureGate
                featureKey="intelligenceBriefings"
                label="Intelligence Briefings"
                description="AI-synthesized periodic market intelligence reports. Upgrade to unlock this feature."
              >
                <IntelligenceBriefingPage />
              </PageFeatureGate>
            </TabsContent>
            <TabsContent value="schedule" className="mt-6" data-testid="briefings-panel-schedule">
              <div className="max-w-3xl">
                <BriefingSchedulePanel />
              </div>
            </TabsContent>
          </NestedLayoutProvider>
        </Tabs>
      </div>
    </AppLayout>
  );
}
