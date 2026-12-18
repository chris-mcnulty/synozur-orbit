export const DEFAULT_ENGAGEMENT_WINDOW_DAYS = 180;
export const DEFAULT_ENGAGEMENT_MIN_DELIVERED = 5;

export type EngagementStatus = "engaged" | "unengaged" | "unknown";
export type EngagementSource = "orbit" | "hubspot" | "none";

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
