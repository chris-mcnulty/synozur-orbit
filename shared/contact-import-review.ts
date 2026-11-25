import { z } from "zod";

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
  permissionBasis?: "new_permission" | "wix_entry_correction";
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
}
