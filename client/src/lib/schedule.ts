import { useLocation, useSearch } from "wouter";

/**
 * The marketing schedule: one page with a view per way of looking at
 * scheduled work. These used to be five separate pages (Content Calendar,
 * Pipeline Board, Social Calendar, Posting Queue, Content Briefs) that only
 * looked related through a link switcher; their old URLs now redirect here
 * and keep their query string, so existing deep links still work.
 */
export const SCHEDULE_PATH = "/app/marketing/schedule";

export const SCHEDULE_VIEWS = ["calendar", "board", "social", "queue", "briefs"] as const;
export type ScheduleView = (typeof SCHEDULE_VIEWS)[number];

export function isScheduleView(value: string | null | undefined): value is ScheduleView {
  return !!value && (SCHEDULE_VIEWS as readonly string[]).includes(value);
}

/**
 * Canonical URL for a schedule view. `params` are added as query parameters
 * (null/undefined/"" values are skipped); "calendar" is the default view.
 */
export function scheduleHref(
  view: ScheduleView = "calendar",
  params: Record<string, string | number | null | undefined> = {},
): string {
  const query = new URLSearchParams();
  if (view !== "calendar") query.set("view", view);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") query.set(key, String(value));
  }
  const qs = query.toString();
  return qs ? `${SCHEDULE_PATH}?${qs}` : SCHEDULE_PATH;
}

/** Query parameters that describe a filter (kept when switching views), not one item or dialog. */
export const SCHEDULE_SHARED_PARAMS = ["campaignId"] as const;

/**
 * The campaign filter shared by every schedule view, kept in ?campaignId= so
 * it survives switching between Calendar, Board, Social, Queue and Briefs.
 * Returns "all" when no campaign is selected.
 */
export function useScheduleCampaignFilter(): [string, (next: string | null) => void] {
  const search = useSearch();
  const [location, navigate] = useLocation();
  const value = new URLSearchParams(search).get("campaignId") || "all";
  const setValue = (next: string | null) => {
    const current = typeof window !== "undefined" ? window.location.search : search;
    const params = new URLSearchParams(current);
    if ((params.get("campaignId") || "all") === (next || "all")) return;
    if (!next || next === "all") params.delete("campaignId");
    else params.set("campaignId", next);
    const qs = params.toString();
    navigate(qs ? `${location}?${qs}` : location, { replace: true });
  };
  return [value, setValue];
}
