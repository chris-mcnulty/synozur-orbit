import { describe, expect, it } from "vitest";
import {
  MAX_BATCH_SIZE, batchCounts, batchFailure, batchFinished, batchReadiness, initialBatchItems, interruptItems, reconcileDrafted, skipRemaining, startBatchSchema,
} from "../outreach-batch-core";
import { OutreachComposeError } from "../outreach-draft-outcome";

const fp = "a".repeat(64);
const valid = { prospectIds: ["p1", "p2"], channel: "email", baseSubject: "Quick idea", baseBody: "Hi [First name], …", fingerprints: { p1: fp } };

describe("batch drafting input", () => {
  it("accepts a base message for up to the batch limit", () => {
    expect(startBatchSchema.parse(valid).prospectIds).toEqual(["p1", "p2"]);
    expect(() => startBatchSchema.parse({ ...valid, prospectIds: Array.from({ length: MAX_BATCH_SIZE + 1 }, (_, i) => `p${i}`) })).toThrow();
  });
  it("requires a body, a subject for email, unique people and well-formed context fingerprints", () => {
    expect(() => startBatchSchema.parse({ ...valid, baseBody: "  " })).toThrow(/base message/);
    expect(() => startBatchSchema.parse({ ...valid, baseSubject: "" })).toThrow(/subject/);
    expect(() => startBatchSchema.parse({ ...valid, prospectIds: ["p1", "p1"] })).toThrow(/once/);
    expect(() => startBatchSchema.parse({ ...valid, fingerprints: { p1: "not-a-hash" } })).toThrow();
    expect(startBatchSchema.parse({ ...valid, channel: "linkedin", baseSubject: null, linkedinFormat: "connect_request" }).channel).toBe("linkedin");
    expect(() => startBatchSchema.parse({ ...valid, channel: "linkedin", linkedinFormat: "inmail" })).toThrow();
  });
});

describe("who can be drafted", () => {
  const person = { removed: false, hold: false, hasEmail: true, activityCount: 0 };
  it("is ready with no history, and needs review with recorded correspondence", () => {
    expect(batchReadiness(person, "email").readiness).toBe("ready");
    expect(batchReadiness({ ...person, activityCount: 2 }, "email").readiness).toBe("review");
  });
  it("blocks removed, held, event-excluded and (for email) address-less contacts, with a reason", () => {
    expect(batchReadiness({ ...person, removed: true }, "email")).toMatchObject({ readiness: "blocked", reason: expect.stringMatching(/Removed/) });
    expect(batchReadiness({ ...person, hold: true, activityCount: 3 }, "email")).toMatchObject({ readiness: "blocked", reason: expect.stringMatching(/hold/) });
    expect(batchReadiness({ ...person, excludedFromEvent: true }, "linkedin").readiness).toBe("blocked");
    expect(batchReadiness({ ...person, hasEmail: false }, "email").readiness).toBe("blocked");
    expect(batchReadiness({ ...person, hasEmail: false }, "linkedin").readiness).toBe("ready");
  });
});

describe("batch progress", () => {
  const items = initialBatchItems([{ id: "p1", name: "Ana" }, { id: "p2", name: "Ben" }, { id: "p3", name: "Cy" }], { p2: fp });
  it("queues everyone in selection order with their confirmed context", () => {
    expect(items.map((i) => [i.prospectId, i.status, i.contextFingerprint])).toEqual([["p1", "queued", null], ["p2", "queued", fp], ["p3", "queued", null]]);
    expect(batchFinished(items)).toBe(false);
  });
  it("marks unfinished people as interrupted, and skips the rest when stopped", () => {
    const mid = [{ ...items[0], status: "drafted" as const }, { ...items[1], status: "drafting" as const }, items[2]];
    const interrupted = interruptItems(mid);
    expect(interrupted.map((i) => i.status)).toEqual(["drafted", "failed", "failed"]);
    expect(interrupted[1].error).toMatch(/Draft them again/);
    expect(batchFinished(interrupted)).toBe(true);
    expect(skipRemaining(mid, "Allowance reached.", "QUOTA_REACHED").map((i) => i.status)).toEqual(["drafted", "drafting", "skipped"]);
    expect(batchCounts(interrupted)).toEqual({ total: 3, queued: 0, drafting: 0, drafted: 1, failed: 2, skipped: 0 });
  });
  it("counts a draft saved just before a restart as drafted, so it isn't offered again", () => {
    const mid = [{ ...items[0], status: "drafted" as const, touchId: "t1" }, { ...items[1], status: "drafting" as const }, items[2]];
    const recovered = interruptItems(reconcileDrafted(mid, [{ id: "t1", prospectId: "p1" }, { id: "t2", prospectId: "p2" }]));
    expect(recovered.map((i) => [i.status, i.touchId ?? null])).toEqual([["drafted", "t1"], ["drafted", "t2"], ["failed", null]]);
    expect(recovered[1].error).toBeNull();
  });
  it("explains failures to the seller without exposing a refusal as copy", () => {
    expect(batchFailure(new OutreachComposeError("OUTREACH_NEEDS_INPUT", "Need facts", ["Which date?"]))).toEqual({
      code: "OUTREACH_NEEDS_INPUT", error: "Needs your input: Which date? Draft this person on their own to answer.",
    });
    expect(batchFailure(new OutreachComposeError("OUTREACH_REFUSED", "I cannot write this."))).toEqual({
      code: "OUTREACH_REFUSED", error: "The AI declined to write this one. Draft this person on their own.",
    });
    expect(batchFailure(Object.assign(new Error("Outreach is on hold."), { code: "OUTREACH_ON_HOLD" }))).toEqual({ code: "OUTREACH_ON_HOLD", error: "Outreach is on hold." });
    expect(batchFailure(new Error(""))).toEqual({ code: "COMPOSE_FAILED", error: "Drafting failed." });
  });
});
