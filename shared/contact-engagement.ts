export const DEFAULT_ENGAGEMENT_WINDOW_DAYS = 180;
export const DEFAULT_ENGAGEMENT_MIN_DELIVERED = 5;
export const MIN_ENGAGEMENT_WINDOW_DAYS = 1;
export const MAX_ENGAGEMENT_WINDOW_DAYS = 730;
export const MIN_ENGAGEMENT_MIN_DELIVERED = 1;
export const MAX_ENGAGEMENT_MIN_DELIVERED = 100;

export type EngagementStatus = "engaged" | "unengaged" | "unknown";
export type EngagementSource = "orbit" | "hubspot" | "none";

export interface TenantEngagementSettings {
  windowDays: number;
  minDelivered: number;
  defaultExcludeUnengaged: boolean;
  defaultMarketingContactsOnly: boolean;
}

export interface RawTenantEngagementSettings {
  engagementWindowDays?: number | null;
  engagementMinDelivered?: number | null;
  defaultExcludeUnengaged?: boolean | null;
  defaultMarketingContactsOnly?: boolean | null;
}

export function resolveTenantEngagementSettings(
  raw?: RawTenantEngagementSettings | null,
): TenantEngagementSettings {
  const rawWindow = raw?.engagementWindowDays;
  const rawMin = raw?.engagementMinDelivered;
  const windowDays =
    typeof rawWindow === "number" &&
    Number.isFinite(rawWindow) &&
    rawWindow >= MIN_ENGAGEMENT_WINDOW_DAYS &&
    rawWindow <= MAX_ENGAGEMENT_WINDOW_DAYS
      ? Math.floor(rawWindow)
      : DEFAULT_ENGAGEMENT_WINDOW_DAYS;
  const minDelivered =
    typeof rawMin === "number" &&
    Number.isFinite(rawMin) &&
    rawMin >= MIN_ENGAGEMENT_MIN_DELIVERED &&
    rawMin <= MAX_ENGAGEMENT_MIN_DELIVERED
      ? Math.floor(rawMin)
      : DEFAULT_ENGAGEMENT_MIN_DELIVERED;
  return {
    windowDays,
    minDelivered,
    defaultExcludeUnengaged: raw?.defaultExcludeUnengaged === true,
    defaultMarketingContactsOnly: raw?.defaultMarketingContactsOnly === true,
  };
}

export interface ContactEngagementSummary {
  status: EngagementStatus;
  nativeStatus: EngagementStatus;
  source: EngagementSource;
  hubspotUnengaged: boolean;
  deliveredInWindow: number;
  firstDeliveredAt: string | null;
  lastStrongAt: string | null;
  windowDays: number;
  minDelivered: number;
}

export const ENGAGEMENT_STATUS_OPTIONS = [
  { value: "", label: "All engagement" },
  { value: "engaged", label: "Engaged" },
  { value: "unengaged", label: "Unengaged" },
  { value: "unknown", label: "Unknown" },
] as const;

export const MARKETING_CONTACT_FILTER_OPTIONS = [
  { value: "", label: "All contacts" },
  { value: "marketing", label: "Marketing contacts" },
  { value: "non_marketing", label: "Non-marketing contacts" },
] as const;
