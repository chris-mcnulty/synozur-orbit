import { describe, expect, it, vi } from "vitest";
vi.mock("../../db", () => ({ db: {} }));
import { draftBatchCounts, isDraftBatchStale, normalizeBatchSelection, requeueInterrupted, stopRemaining, DRAFT_BATCH_STALE_MS } from "@shared/outreach-draft-batch";
import { classifyDraftFailure } from "../outreach-draft-batch-service";
import { OutreachComposeError } from "../outreach-draft-outcome";
import { OutreachContextError } from "../outreach-context-service";
import type { OutreachDraftBatchItem } from "@shared/schema";

const items: OutreachDraftBatchItem[] = [
  { prospectId: "a", name: "A", status: "drafted", touchId: "t1" },
  { prospectId: "b", name: "B", status: "drafting" },
  { prospectId: "c", name: "C", status: "queued" },
  { prospectId: "d", name: "D", status: "needs_input", questions: ["Which week?"] },
];

describe("batch drafting rules", () => {
  it("counts each status", () => {
    const counts = draftBatchCounts(items);
    expect(counts).toMatchObject({ drafted: 1, drafting: 1, queued: 1, needs_input: 1, failed: 0 });
  });

  it("requeues only interrupted work and stops only unfinished work", () => {
    expect(requeueInterrupted(items).map(i => i.status)).toEqual(["drafted", "queued", "queued", "needs_input"]);
    const stopped = stopRemaining(items, "Limit reached");
    expect(stopped.map(i => i.status)).toEqual(["drafted", "skipped", "skipped", "needs_input"]);
    expect(stopped[0].touchId).toBe("t1");
  });

  it("treats a silent runner as stale", () => {
    const now = Date.now();
    expect(isDraftBatchStale(null, now)).toBe(true);
    expect(isDraftBatchStale(new Date(now - 1000), now)).toBe(false);
    expect(isDraftBatchStale(new Date(now - DRAFT_BATCH_STALE_MS - 1), now)).toBe(true);
  });

  it("dedupes the selection in order", () => {
    expect(normalizeBatchSelection(["b", " a ", "b", ""])).toEqual(["b", "a"]);
  });

  it("turns draft failures into statuses the seller can act on", () => {
    expect(classifyDraftFailure(new OutreachComposeError("OUTREACH_NEEDS_INPUT", "Need dates", ["Which week?"])))
      .toMatchObject({ status: "needs_input", questions: ["Which week?"] });
    expect(classifyDraftFailure(new OutreachComposeError("OUTREACH_INVALID_DRAFT", "bad"))).toMatchObject({ status: "failed" });
    expect(classifyDraftFailure(new OutreachContextError("Review"))).toMatchObject({ status: "needs_review" });
    expect(classifyDraftFailure(new OutreachContextError("Hold", 409, "OUTREACH_ON_HOLD"))).toMatchObject({ status: "skipped" });
    expect(classifyDraftFailure(new Error("Prospect has no email address — compose a LinkedIn touch"))).toMatchObject({ status: "skipped" });
    expect(classifyDraftFailure(new Error("boom"))).toMatchObject({ status: "failed", message: "boom" });
  });
});
