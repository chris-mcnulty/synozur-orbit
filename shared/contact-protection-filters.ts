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

// URL input is untrusted. Recover each field independently so one stale value
// does not discard the rest of a bookmarked review queue.
export const contactReviewFilterSchema = contactProtectionFilterSchema.extend({
  search: z.string().max(500).catch("").default(""),
  stage: z.enum(["", "subscriber", "lead", "mql", "sql", "opportunity", "customer", "evangelist"]).catch("").default(""),
  origin: z.enum(["", "manual", "hubspot", "webbase", "import", "apollo", "linkedin",
    "outreach", "sales_manual", "sales_import", "sales_discovery", "sales_hubspot", "salesnav"]).catch("").default(""),
  subscription: contactProtectionFilterSchema.shape.subscription.catch(""),
  importHold: contactProtectionFilterSchema.shape.importHold.catch(""),
  contactView: contactProtectionFilterSchema.shape.contactView.catch(""),
});
export type ContactReviewFilters = z.infer<typeof contactReviewFilterSchema>;
export const CONTACT_REVIEW_FILTER_KEYS = [
  "search", "stage", "origin", "subscription", "importHold", "contactView",
] as const;

export function readContactReviewLocation(search: string) {
  const params = new URLSearchParams(search);
  const filters = contactReviewFilterSchema.parse(Object.fromEntries(
    CONTACT_REVIEW_FILTER_KEYS.map(key => [key, params.getAll(key).length === 1 ? params.get(key) : undefined]),
  ));
  const rawPage = params.get("page") ?? "";
  const page = params.getAll("page").length === 1 && /^[1-9]\d*$/.test(rawPage) &&
    Number.isSafeInteger(Number(rawPage)) ? Number(rawPage) : 1;
  return { ...filters, page };
}

export function writeContactReviewLocation(
  search: string, patch: Partial<ContactReviewFilters> & { page?: number },
) {
  const current = readContactReviewLocation(search);
  const filters = contactReviewFilterSchema.parse({ ...current, ...patch });
  const filtersChanged = CONTACT_REVIEW_FILTER_KEYS.some(key => filters[key] !== current[key]);
  const page = filtersChanged ? 1 : patch.page ?? current.page;
  const params = new URLSearchParams(search);
  for (const key of CONTACT_REVIEW_FILTER_KEYS) {
    params.delete(key);
    if (filters[key]) params.set(key, filters[key]);
  }
  params.delete("page");
  if (Number.isSafeInteger(page) && page > 1) params.set("page", String(page));
  return params.toString();
}
