import type { ReactNode } from "react";
import { useLocation, useSearch } from "wouter";
import { CalendarRange, ListChecks, Share2, Zap, FileText, CalendarDays } from "lucide-react";
import AppLayout, { NestedLayoutProvider } from "@/components/layout/AppLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageFeatureGate } from "@/components/UpgradePrompt";
import {
  SCHEDULE_SHARED_PARAMS,
  SCHEDULE_VIEWS,
  isScheduleView,
  scheduleHref,
  type ScheduleView,
} from "@/lib/schedule";
import MarketingCalendarPage from "@/pages/app/marketing/marketing-calendar";
import ContentPipelinePage from "@/pages/app/marketing/pipeline";
import CalendarPage from "@/pages/app/marketing/calendar";
import QueuePage from "@/pages/app/marketing/queue";
import EditorialCalendarPage from "@/pages/app/marketing/editorial-calendar";

const VIEW_META: Record<ScheduleView, { label: string; icon: typeof CalendarRange; description: string }> = {
  calendar: {
    label: "Calendar",
    icon: CalendarRange,
    description: "Every scheduled social post, email and content piece across channels.",
  },
  board: {
    label: "Board",
    icon: ListChecks,
    description: "Every in-flight post, email and brief on one board, draggable between stages.",
  },
  social: {
    label: "Social",
    icon: Share2,
    description: "Social posts only: schedule, reschedule, retry and add graphics.",
  },
  queue: {
    label: "Queue",
    icon: Zap,
    description: "Everything Orbit is publishing, sorted by send time, failures first.",
  },
  briefs: {
    label: "Briefs",
    icon: FileText,
    description: "Content briefs across calendars and campaigns, including LinkedIn Digest briefs.",
  },
};

const VIEW_PANELS: Record<ScheduleView, () => ReactNode> = {
  calendar: () => (
    <PageFeatureGate
      featureKey="editorialCalendar"
      label="Content Calendar"
      description="One calendar for all your social posts, emails, and content. Upgrade to unlock this feature."
    >
      <MarketingCalendarPage />
    </PageFeatureGate>
  ),
  board: () => <ContentPipelinePage />,
  social: () => <CalendarPage />,
  queue: () => <QueuePage />,
  briefs: () => <EditorialCalendarPage />,
};

/**
 * Schedule: one page for every view of scheduled marketing work. The campaign
 * filter lives in ?campaignId= and is shared by all views, so it carries over
 * when switching between them. Each view is the existing page rendered in its
 * tab's panel; NestedLayoutProvider turns its own AppLayout into a
 * pass-through, and Radix mounts only the active panel.
 */
export default function SchedulePage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(search);
  const requested = params.get("view");
  const view: ScheduleView = isScheduleView(requested) ? requested : "calendar";

  const setView = (next: string) => {
    if (!isScheduleView(next)) return;
    // Keep filters (campaign); drop item links (post, date, brief…) that
    // belong to the view being left.
    const kept: Record<string, string> = {};
    for (const key of SCHEDULE_SHARED_PARAMS) {
      const value = new URLSearchParams(window.location.search).get(key);
      if (value) kept[key] = value;
    }
    navigate(scheduleHref(next, kept), { replace: true });
  };

  return (
    <AppLayout breadcrumbs={[{ label: "Marketing", href: "/app/marketing" }, { label: "Schedule", href: scheduleHref() }, { label: VIEW_META[view].label }]}>
      <div className="space-y-6" data-testid="schedule-page">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2" data-testid="text-schedule-title">
            <CalendarDays className="h-7 w-7 text-primary" /> Schedule
          </h1>
          <p className="text-muted-foreground mt-1">
            Every scheduled post, email and brief in five views that share one campaign filter.
          </p>
        </div>

        <Tabs value={view} onValueChange={setView}>
          <TabsList className="flex flex-wrap h-auto gap-1" data-testid="schedule-tabs">
            {SCHEDULE_VIEWS.map((id) => {
              const { label, icon: Icon } = VIEW_META[id];
              return (
                <TabsTrigger key={id} value={id} title={VIEW_META[id].description} className="flex items-center gap-1" data-testid={`schedule-tab-${id}`}>
                  <Icon className="h-4 w-4" />
                  {label}
                </TabsTrigger>
              );
            })}
          </TabsList>

          {/* Embedded pages keep their own titles as section headings, scaled
              below the page title. Gates apply per view. */}
          <NestedLayoutProvider>
            {SCHEDULE_VIEWS.map((id) => (
              <TabsContent
                key={id}
                value={id}
                className="mt-6 [&_h1]:text-xl [&_h1]:font-semibold"
                data-testid={`schedule-panel-${id}`}
              >
                {VIEW_PANELS[id]()}
              </TabsContent>
            ))}
          </NestedLayoutProvider>
        </Tabs>
      </div>
    </AppLayout>
  );
}
