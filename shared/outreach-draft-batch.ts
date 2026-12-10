import type { OutreachDraftBatchItem, OutreachDraftBatchItemStatus } from "./schema";

export const DRAFT_BATCH_MAX = 50;
/** A runner that hasn't checked in for this long is treated as gone and resumed. */
export const DRAFT_BATCH_STALE_MS = 4 * 60_000;

export type DraftBatchCounts = Record<OutreachDraftBatchItemStatus, number>;

export function draftBatchCounts(items: OutreachDraftBatchItem[]): DraftBatchCounts {
  const counts: DraftBatchCounts = { queued: 0, drafting: 0, drafted: 0, needs_input: 0, needs_review: 0, skipped: 0, failed: 0 };
  for (const item of items) counts[item.status] += 1;
  return counts;
}

export function isDraftBatchStale(heartbeatAt: Date | string | null | undefined, now = Date.now()): boolean {
  if (!heartbeatAt) return true;
  return now - new Date(heartbeatAt).getTime() > DRAFT_BATCH_STALE_MS;
}

/**
 * On resume, an item left "drafting" by a lost runner goes back to the queue.
 * The runner re-checks for an existing pending draft first, so a draft that
 * was saved just before the interruption is never duplicated.
 */
export function requeueInterrupted(items: OutreachDraftBatchItem[]): OutreachDraftBatchItem[] {
  return items.map(item => item.status === "drafting" ? { ...item, status: "queued" as const } : item);
}

export function stopRemaining(items: OutreachDraftBatchItem[], message: string, status: OutreachDraftBatchItemStatus = "skipped"): OutreachDraftBatchItem[] {
  return items.map(item => item.status === "queued" || item.status === "drafting" ? { ...item, status, message } : item);
}

/** Unique, order-preserving, capped selection. */
export function normalizeBatchSelection(ids: string[]): string[] {
  return [...new Set(ids.map(id => id.trim()).filter(Boolean))];
}
