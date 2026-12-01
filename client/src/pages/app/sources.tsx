import type { ReactNode } from "react";
import { useLocation, useSearch } from "wouter";
import { Database, RefreshCw, Activity } from "lucide-react";
import AppLayout, { NestedLayoutProvider } from "@/components/layout/AppLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SOURCES_TABS, isSourcesTab, sourcesHref, type SourcesTab } from "@/lib/sources";
import DataSourcesPage from "@/pages/app/data-sources";
import RefreshCenter from "@/pages/app/refresh-center";

const TAB_META: Record<SourcesTab, { label: string; icon: typeof Database; description: string }> = {
  sources: {
    label: "Sources",
    icon: Database,
    description: "The websites, social profiles and news behind your competitive analysis, and how fresh each one is.",
  },
  refresh: {
    label: "Refresh & jobs",
    icon: RefreshCw,
    description: "Refresh everything at once, check which generated artifacts are out of date, and follow active, past and scheduled jobs.",
  },
};

const TAB_PANELS: Record<SourcesTab, () => ReactNode> = {
  sources: () => <DataSourcesPage />,
  refresh: () => <RefreshCenter />,
};

/**
 * Sources & Freshness: Data Sources and Intelligence Health on one page.
 * Each tab renders the existing page in its tabpanel; NestedLayoutProvider
 * turns its AppLayout into a pass-through, and Radix mounts only the active
 * panel. Old URLs (/app/data-sources, /app/refresh-center) redirect here.
 */
export default function SourcesPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const requested = new URLSearchParams(search).get("tab");
  const tab: SourcesTab = isSourcesTab(requested) ? requested : "sources";

  const setTab = (next: string) => {
    if (!isSourcesTab(next)) return;
    navigate(sourcesHref(next), { replace: true });
  };

  return (
    <AppLayout breadcrumbs={[{ label: "Research", href: "/app/dashboard" }, { label: "Sources & Freshness", href: sourcesHref() }, { label: TAB_META[tab].label }]}>
      <div className="space-y-6" data-testid="sources-page">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2" data-testid="text-sources-title">
            <Activity className="h-7 w-7 text-primary" /> Sources &amp; Freshness
          </h1>
          <p className="text-muted-foreground mt-1">
            What feeds your intelligence, how fresh it is, and the jobs that keep it current.
          </p>
        </div>

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="flex flex-wrap h-auto gap-1" data-testid="sources-tabs">
            {SOURCES_TABS.map((id) => {
              const { label, icon: Icon } = TAB_META[id];
              return (
                <TabsTrigger key={id} value={id} title={TAB_META[id].description} className="flex items-center gap-1" data-testid={`sources-tab-${id}`}>
                  <Icon className="h-4 w-4" />
                  {label}
                </TabsTrigger>
              );
            })}
          </TabsList>

          {/* Embedded pages keep their own titles as section headings, scaled
              below the page title. */}
          <NestedLayoutProvider>
            {SOURCES_TABS.map((id) => (
              <TabsContent
                key={id}
                value={id}
                className="mt-6 [&_h1]:text-xl [&_h1]:font-semibold"
                data-testid={`sources-panel-${id}`}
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
