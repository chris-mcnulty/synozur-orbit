/**
 * Batch drafting — pure core.
 *
 * One seller-written base message, adapted for up to MAX_BATCH_SIZE people in a
 * campaign. Each person's version is an ordinary pending draft that goes
 * through the same compose checks (context review, holds, suppression, writing
 * check) and the same human approval. Nothing here sends anything.
 */

import { z } from "zod";
import type { OutreachBatchItem, OutreachBatchItemStatus } from "@shared/schema";
import { isLinkedInFormat, isOutreachIntent } from "@shared/linkedin-outreach";

export const MAX_BATCH_SIZE = 50;
export const BATCH_CONCURRENCY = 3;
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);

export const startBatchSchema = z.object({
  prospectIds: z.array(z.string().min(1).max(100)).min(1).max(MAX_BATCH_SIZE)
    .refine((ids) => new Set(ids).size === ids.length, "Each person can appear only once."),
  channel: z.enum(["email", "linkedin"]),
  linkedinFormat: z.string().optional().nullable().refine((v) => v == null || isLinkedInFormat(v), "Unknown LinkedIn format."),
  intent: z.string().optional().nullable().refine((v) => v == null || isOutreachIntent(v), "Unknown intent."),
  baseSubject: z.string().trim().max(200).optional().nullable(),
  baseBody: z.string().trim().min(1, "Write the base message first.").max(6000),
  guidance: z.string().trim().max(1000).optional().nullable(),
  /** The context snapshot the seller confirmed for each person (see preview). */
  fingerprints: z.record(z.string(), fingerprint).default({}),
}).superRefine((input, ctx) => {
  if (input.channel === "email" && !input.baseSubject?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["baseSubject"], message: "Add a subject for the base email." });
  }
});
export type StartBatchInput = z.infer<typeof startBatchSchema>;

export const previewBatchSchema = z.object({
  prospectIds: z.array(z.string().min(1).max(100)).min(1).max(MAX_BATCH_SIZE),
  channel: z.enum(["email", "linkedin"]),
});

/** What the seller must do before a person can be included. */
export type BatchReadiness = "ready" | "review" | "blocked";

export function batchReadiness(person: {
  removed: boolean; hold: boolean; hasEmail: boolean; activityCount: number; excludedFromEvent?: boolean;
}, channel: "email" | "linkedin"): { readiness: BatchReadiness; reason: string | null } {
  if (person.removed) return { readiness: "blocked", reason: "Removed from this campaign." };
  if (person.hold) return { readiness: "blocked", reason: "Outreach is on hold for this contact." };
  if (person.excludedFromEvent) return { readiness: "blocked", reason: "Excluded from event outreach." };
  if (channel === "email" && !person.hasEmail) return { readiness: "blocked", reason: "No email address." };
  if (person.activityCount > 0) return { readiness: "review", reason: "Has recorded correspondence. Review it before including." };
  return { readiness: "ready", reason: null };
}

/** Initial items: everyone queued, in the order the seller selected them. */
export function initialBatchItems(people: { id: string; name: string }[], fingerprints: Record<string, string>): OutreachBatchItem[] {
  return people.map((p) => ({ prospectId: p.id, name: p.name, status: "queued", contextFingerprint: fingerprints[p.id] ?? null }));
}

/** A seller-facing reason a person wasn't drafted. Never recipient copy. */
export function batchFailure(error: unknown): { code: string; error: string } {
  const e = error as { code?: unknown; message?: unknown; questions?: unknown; status?: unknown };
  const code = typeof e?.code === "string" ? e.code : "COMPOSE_FAILED";
  const message = typeof e?.message === "string" && e.message.trim() ? e.message.trim() : "Drafting failed.";
  if (code === "OUTREACH_NEEDS_INPUT") {
    const questions = Array.isArray(e.questions) ? e.questions.filter((q): q is string => typeof q === "string") : [];
    return { code, error: `Needs your input${questions.length ? `: ${questions.join(" ")}` : "."} Draft this person on their own to answer.` };
  }
  if (code === "OUTREACH_REFUSED") return { code, error: "The AI declined to write this one. Draft this person on their own." };
  return { code, error: message.slice(0, 600) };
}

const UNFINISHED: OutreachBatchItemStatus[] = ["queued", "drafting"];

/** Unfinished items whose draft was already saved (e.g. just before a restart) are drafted. */
export function reconcileDrafted(items: OutreachBatchItem[], saved: { id: string; prospectId: string }[]): OutreachBatchItem[] {
  const touchFor = new Map(saved.map((touch) => [touch.prospectId, touch.id]));
  return items.map((item) => UNFINISHED.includes(item.status) && touchFor.has(item.prospectId)
    ? { ...item, status: "drafted", touchId: touchFor.get(item.prospectId), code: null, error: null }
    : item);
}

/** Items left unfinished by a runner that is no longer alive (e.g. a restart). */
export function interruptItems(items: OutreachBatchItem[]): OutreachBatchItem[] {
  return items.map((item) => UNFINISHED.includes(item.status)
    ? { ...item, status: "failed", code: "BATCH_INTERRUPTED", error: "Drafting stopped before this person was reached. Draft them again." }
    : item);
}

export function skipRemaining(items: OutreachBatchItem[], reason: string, code: string): OutreachBatchItem[] {
  return items.map((item) => item.status === "queued" ? { ...item, status: "skipped", code, error: reason } : item);
}

export function batchCounts(items: OutreachBatchItem[]) {
  const counts = { total: items.length, queued: 0, drafting: 0, drafted: 0, failed: 0, skipped: 0 };
  for (const item of items) counts[item.status]++;
  return counts;
}

export function batchFinished(items: OutreachBatchItem[]): boolean {
  return items.every((item) => !UNFINISHED.includes(item.status));
}
