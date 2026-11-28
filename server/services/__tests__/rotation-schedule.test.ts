import { describe, expect, it } from "vitest";
import { buildRotation } from "@shared/catalog";
import { previewRotationSchedule, rotationPostCanSchedule, rotationScheduleInput } from "../rotation-schedule";

const plan = buildRotation({
  startDate: "2026-11-27", numberOfDays: 3, postingTime: "14:02", timeZone: "America/Los_Angeles",
  includeSaturday: true, includeSunday: true, assetIds: ["a", "b"], accountIds: ["ig", "fb"],
}, "same-order", "plan");
const posts = ["approved", "approved", "draft"].map((status, i) => ({
  id: `post-${i}`, status, scheduledDate: null, publishedAt: null, publishClaimToken: null,
  publishAttemptCount: 0, updatedAt: new Date("2026-11-28T00:00:00Z"),
}));
const slots = plan.days.flatMap((day, i) => plan.accountIds.map((_, j) => ({
  id: `slot-${i}-${j}`, planId: plan.id, date: day.date, status: i === 0 || (i === 1 && j === 0) ? "generated" : "failed",
  postId: i === 0 ? posts[j].id : i === 1 && j === 0 ? posts[2].id : null,
  scheduledAt: new Date(day.scheduledAt),
})));
const now = new Date("2026-11-28T23:00:00Z");

describe("rotation schedule recovery", () => {
  it("replaces expired dates without reshuffling items or requiring failed slots", () => {
    const result = previewRotationSchedule(plan, slots, posts, { startDate: "2026-12-01" }, now);
    expect(result.rows).toHaveLength(3);
    expect(result.missing).toBe(3);
    expect(result.protectedCount).toBe(0);
    expect(result.days.map(d => d.assetId)).toEqual(plan.days.map(d => d.assetId));
    expect(result.days.map(d => d.date)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(result.rows[0].scheduledAt).toBe("2026-12-01T22:02:00.000Z");
    expect(posts.map(p => p.status)).toEqual(["approved", "approved", "draft"]);
  });
  it("requires review of replacement dates rather than silently moving expired dates", () => {
    expect(() => previewRotationSchedule(plan, slots, posts, {}, now)).toThrow(/have passed/);
    expect(() => previewRotationSchedule(plan, slots, posts, { startDate: "2026-11-28" }, now)).toThrow(/have passed/);
  });
  it("keeps original future dates and accepts approved as well as draft posts", () => {
    const result = previewRotationSchedule(plan, slots, posts, {}, new Date("2026-11-01"));
    expect(result.rows[0].scheduledAt).toBe(slots[0].scheduledAt.toISOString());
    expect(result.rows.map(r => r.postId)).toEqual(posts.map(p => p.id));
  });
  it.each([
    { scheduledDate: new Date("2026-12-01") }, { publishedAt: new Date() },
    { publishClaimToken: "claimed" }, { publishAttemptCount: 1 }, { status: "exported" },
    { status: "published" }, { status: "publish_failed" }, { status: "deleted" }, { status: "rejected" },
  ])("protects posts with lifecycle state %j", patch => {
    expect(rotationPostCanSchedule({ ...posts[0], ...patch })).toBe(false);
    const updated = [{ ...posts[0], ...patch }, ...posts.slice(1)];
    const result = previewRotationSchedule(plan, slots, updated, {}, new Date("2026-11-01"));
    expect(result.rows.some(r => r.postId === posts[0].id)).toBe(false);
    expect(result.protectedCount).toBe(1);
    expect(() => previewRotationSchedule(plan, slots, updated, { startDate: "2026-12-01" }, now)).toThrow(/protected/);
  });
  it("invalidates a preview when a slot or post changes", () => {
    const input = { startDate: "2026-12-01" };
    const original = previewRotationSchedule(plan, slots, posts, input, now);
    const changed = previewRotationSchedule(plan, slots, [{ ...posts[0], updatedAt: new Date("2026-11-29") }, ...posts.slice(1)], input, now);
    expect(changed.fingerprint).not.toBe(original.fingerprint);
    expect(previewRotationSchedule(plan, [...slots].reverse(), [...posts].reverse(), input, now).fingerprint).toBe(original.fingerprint);
  });
  it("applies weekday rules, the requested timezone, and DST without changing copy order", () => {
    const result = previewRotationSchedule({ ...plan, includeSaturday: false, includeSunday: false }, slots, posts, {
      startDate: "2027-03-12", postingTime: "09:30",
    }, now);
    expect(result.days.map(d => d.date)).toEqual(["2027-03-12", "2027-03-15", "2027-03-16"]);
    expect(result.days[0].scheduledAt).toBe("2027-03-12T17:30:00.000Z");
    expect(result.days[1].scheduledAt).toBe("2027-03-15T16:30:00.000Z");
  });
  it("rejects malformed dates and non-existent DST times", () => {
    expect(rotationScheduleInput.safeParse({ startDate: "bad", timeZone: "made-up" }).success).toBe(false);
    expect(() => previewRotationSchedule(plan, slots, posts, { startDate: "2027-02-30" }, now)).toThrow(/Invalid start date/);
    expect(() => previewRotationSchedule(plan, slots, posts, { startDate: "2027-03-14", postingTime: "02:30" }, now)).toThrow(/daylight saving/);
  });
});
