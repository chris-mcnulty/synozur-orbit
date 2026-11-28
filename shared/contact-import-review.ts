import { z } from "zod";

const knownMailboxContact = z.object({
  contactId: z.string().trim().min(1).max(200),
  expectedEmail: z.string().trim().email().max(320).transform(value => value.toLowerCase()),
}).strict();
export const bulkKnownMailboxPreviewRequest = z.object({
  contacts: z.array(knownMailboxContact).min(1).max(500),
}).strict().refine(input => new Set(input.contacts.map(contact => contact.contactId)).size === input.contacts.length, {
  message: "Select each contact only once",
});
export const bulkKnownMailboxConfirmRequest = z.object({
  contacts: z.array(knownMailboxContact).min(1).max(500),
  previewToken: z.string().min(1).max(2000),
  confirmed: z.literal(true),
  note: z.string().trim().max(4000).optional(),
}).strict().refine(input => new Set(input.contacts.map(contact => contact.contactId)).size === input.contacts.length, {
  message: "Select each contact only once",
});
export type KnownMailboxContact = z.infer<typeof knownMailboxContact>;
export interface BulkKnownMailboxPreview {
  selectedCount: number;
  eligibleCount: number;
  skippedCount: number;
  contacts: Array<{
    contactId: string;
    email: string;
    name: string | null;
    holdsToRelease: string[];
    status: "eligible" | "skipped";
    reason?: string;
  }>;
  previewToken: string;
}
export interface BulkKnownMailboxResult {
  confirmedCount: number;
  releasedHoldCount: number;
  skippedCount: number;
}

// A manual review records evidence; it never performs validation or provider opt-in.
export const importHoldReviewRequest = z.object({
  hold: z.string().trim().min(1).max(100),
  decision: z.enum(["release", "retain"]),
  reason: z.string().trim().min(10).max(4000),
  evidenceType: z.enum(["affirmative_permission", "delivery_risk_resolution"]),
  permissionBasis: z.enum(["new_permission", "wix_entry_correction"]).optional(),
  existingPermissionConfirmed: z.boolean().optional(),
  evidenceReference: z.string().trim().min(10).max(2000),
  evidenceSummary: z.string().trim().min(20).max(8000),
  evidenceObservedAt: z.string().datetime({ offset: true }),
  expectedEmail: z.string().trim().email().max(320).transform(s => s.toLowerCase()),
}).strict();
export type ImportHoldReviewInput = z.infer<typeof importHoldReviewRequest>;

/** An admin attests to existing permission; this is not a new recipient opt-in. */
export const importPermissionConfirmationRequest = z.object({
  mode: z.literal("confirm_existing_permission"),
  expectedEmail: z.string().trim().email().max(320).transform(s => s.toLowerCase()),
  confirmed: z.literal(true),
  note: z.string().trim().max(4000).optional(),
}).strict();
export type ImportPermissionConfirmationInput = z.infer<typeof importPermissionConfirmationRequest>;

/** Current mailbox knowledge, not subscription consent or an external verification. */
export const importMailboxConfirmationRequest = z.object({
  mode: z.literal("confirm_known_mailbox"),
  expectedEmail: z.string().trim().email().max(320).transform(s => s.toLowerCase()),
  confirmed: z.literal(true),
  note: z.string().trim().max(4000).optional(),
}).strict();
export type ImportMailboxConfirmationInput = z.infer<typeof importMailboxConfirmationRequest>;

const importHoldLabels: Record<string, string> = {
  no_affirmative_permission: "Existing email permission needs confirmation",
  subscription_review: "Email permission needs review",
  subscription_conflict: "Conflicting subscription records need review",
  duplicate_subscription_conflict: "Conflicting subscription records need review",
  "catch-all": "Address verification needed: catch-all domain",
  invalid: "Email address was reported as invalid",
  spamtrap: "Address was flagged as a spam trap",
  abuse: "Address was flagged for abuse risk",
  do_not_mail: "Address was flagged as do not mail",
  unknown: "Address verification could not confirm this address",
  historical_bounce: "A previous email bounced",
  historical_complaint: "A previous email received a spam complaint",
  historical_unsubscribe: "Previous unsubscribe recorded",
  conflicting_protection_columns: "Conflicting imported permission or delivery records need review",
  global_suppression: "Address was flagged as globally suppressed",
  role_based: "Role-based email address needs review",
  validation_review: "Address verification results need review",
  validation_date_review: "Address verification date is missing or invalid",
};
export const importHoldLabel = (hold: string): string =>
  importHoldLabels[hold] ?? `Delivery review needed: ${hold.replaceAll("_", " ")}`;
export const canReviewImportHolds = (role: string) => role === "Domain Admin" || role === "Global Admin";
export const importHoldEvidenceType = (hold: string) =>
  ["no_affirmative_permission", "subscription_review", "subscription_conflict", "duplicate_subscription_conflict"].includes(hold)
    ? "affirmative_permission" as const : "delivery_risk_resolution" as const;

export interface ImportHoldReview {
  id: string;
  hold: string;
  decision: "release" | "retain";
  reviewerId: string;
  reason: string;
  evidenceType: string;
  evidenceReference: string;
  evidenceSummary: string;
  evidenceObservedAt: string;
  permissionBasis?: "new_permission" | "wix_entry_correction" | "wix_admin_confirmation" | "admin_mailbox_confirmation" | "admin_bulk_mailbox_confirmation";
  reviewedEmail: string;
  createdAt: string;
}
export interface ContactImportEvidenceRow {
  id: string;
  subscription: string;
  evidence: Record<string, string>;
  holds: string[];
  activeHolds: string[];
  unsubscribed: boolean;
  createdAt: string;
  currentEmail: string;
  canReview: boolean;
  reviews: ImportHoldReview[];
  /** Local restrictions only; sending still rechecks category/provider eligibility. */
  remainingBlockers?: string[];
}
