import { z } from "zod";

export const SUBSCRIPTION_FILTERS = [
  { value: "", label: "All subscription evidence" },
  { value: "subscribed", label: "Imported as subscribed" },
  { value: "never_subscribed", label: "Never subscribed" },
  { value: "unsubscribed", label: "Globally unsubscribed" },
  { value: "unknown", label: "Unknown imported status" },
  { value: "not_provided", label: "No subscription evidence" },
] as const;

export const PERMISSION_HOLDS = [
  "no_affirmative_permission", "subscription_review", "subscription_conflict", "duplicate_subscription_conflict",
] as const;

export const IMPORT_HOLD_FILTERS = [
  { value: "", label: "All import holds" },
  { value: "any", label: "Any active import hold" },
  { value: "none", label: "No active import holds" },
  { value: "permission_review", label: "Permission review needed" },
  { value: "delivery_risk", label: "Any delivery-risk hold" },
  { value: "no_affirmative_permission", label: "No affirmative permission" },
  { value: "subscription_review", label: "Unknown subscription review" },
  { value: "subscription_conflict", label: "Conflicting unsubscribe evidence" },
  { value: "duplicate_subscription_conflict", label: "Conflicting duplicate subscriptions" },
  { value: "catch-all", label: "Catch-all address" },
  { value: "invalid", label: "Invalid address" },
  { value: "unknown", label: "Unknown address validation" },
  { value: "abuse", label: "Abuse risk" },
  { value: "spamtrap", label: "Spamtrap risk" },
  { value: "global_suppression", label: "Global suppression risk" },
  { value: "role_based", label: "Role-based address" },
  { value: "historical_bounce", label: "Historical bounce" },
  { value: "historical_complaint", label: "Historical spam complaint" },
  { value: "validation_review", label: "Validation needs review" },
  { value: "validation_date_review", label: "Validation date needs review" },
  { value: "conflicting_protection_columns", label: "Conflicting source columns" },
] as const;

export const contactProtectionFilterSchema = z.object({
  subscription: z.enum(SUBSCRIPTION_FILTERS.map(option => option.value) as [
    typeof SUBSCRIPTION_FILTERS[number]["value"], ...typeof SUBSCRIPTION_FILTERS[number]["value"][],
  ]).default(""),
  importHold: z.enum(IMPORT_HOLD_FILTERS.map(option => option.value) as [
    typeof IMPORT_HOLD_FILTERS[number]["value"], ...typeof IMPORT_HOLD_FILTERS[number]["value"][],
  ]).default(""),
  contactView: z.enum(["", "wix_correction_needed"]).default(""),
});
export type ContactProtectionFilters = z.infer<typeof contactProtectionFilterSchema>;

/** Historical evidence and local protection only; never a send-eligibility result. */
export interface ContactProtectionSummary {
  globallyUnsubscribed: boolean;
  recoveryHold: boolean;
  sourceSubscriptions: string[];
  activeHolds: string[];
  releasedHolds: string[];
  retainedHolds: string[];
}
