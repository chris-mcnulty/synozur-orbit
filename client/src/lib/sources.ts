/**
 * Sources & Freshness: the one page for what feeds Orbit's intelligence and
 * how fresh it is. "Sources" lists the websites, social profiles and news
 * behind the analysis (with per-source refresh); "Refresh & jobs" runs bulk
 * refreshes and shows active, past and scheduled jobs. These were two pages
 * (Data Sources and Intelligence Health) with the same refresh actions;
 * their old URLs redirect here.
 */
export const SOURCES_PATH = "/app/sources";

export const SOURCES_TABS = ["sources", "refresh"] as const;
export type SourcesTab = (typeof SOURCES_TABS)[number];

export function isSourcesTab(value: string | null | undefined): value is SourcesTab {
  return !!value && (SOURCES_TABS as readonly string[]).includes(value);
}

/** Canonical URL for a Sources & Freshness tab ("sources" is the default). */
export function sourcesHref(tab: SourcesTab = "sources"): string {
  return tab === "sources" ? SOURCES_PATH : `${SOURCES_PATH}?tab=${tab}`;
}
