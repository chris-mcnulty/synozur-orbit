import { createHash } from "crypto";
import { z } from "zod";
import { buildRotation, rotationInputSchema, type RotationPlan } from "@shared/catalog";

export const rotationScheduleInput = z.object({
  startDate: rotationInputSchema.shape.startDate.optional(),
  postingTime: rotationInputSchema.shape.postingTime.optional(),
  timeZone: rotationInputSchema.shape.timeZone.optional(),
}).refine(input => input.startDate || (!input.postingTime && !input.timeZone), {
  message: "Choose a first posting date when changing the posting time or timezone.",
});

type Slot = { id: string; planId: string; date: string; postId: string | null; status: string; scheduledAt: Date };
type Post = {
  id: string; status: string; scheduledDate: Date | null; publishedAt: Date | null;
  publishClaimToken: string | null; publishAttemptCount: number; updatedAt: Date;
};

export function rotationPostCanSchedule(post: Post) {
  return ["draft", "approved"].includes(post.status) && !post.scheduledDate &&
    !post.publishedAt && !post.publishClaimToken && !post.publishAttemptCount;
}

/** Pure preview shared by review and the locked commit. Never regenerates copy. */
export function previewRotationSchedule(
  plan: RotationPlan, slots: Slot[], posts: Post[],
  input: z.infer<typeof rotationScheduleInput>, now = new Date(),
) {
  const postById = new Map(posts.map(p => [p.id, p]));
  const currentSlots = slots.filter(s => s.planId === plan.id);
  const protectedPosts = posts.filter(p => !rotationPostCanSchedule(p));
  if (input.startDate && protectedPosts.length) {
    throw new Error("Existing scheduled, delivered or attempted posts are protected. Keep planned dates to schedule only the remaining undated posts.");
  }
  // Use the same timezone/DST and eligible-day rules, but retain the exact
  // saved item order. Changing dates must never reshuffle the collection.
  const dates = input.startDate ? buildRotation({
    ...plan, ...input, startDate: input.startDate,
  }, plan.seed, plan.id).days : plan.days;
  const days = plan.days.map((day, i) => ({
    ...day, date: dates[i].date, scheduledAt: dates[i].scheduledAt,
  }));
  const dayByDate = new Map(plan.days.map((day, i) => [day.date, days[i]]));
  const rows = currentSlots.flatMap(slot => {
    const post = slot.postId ? postById.get(slot.postId) : undefined;
    if (slot.status !== "generated" || !post || !rotationPostCanSchedule(post)) return [];
    const day = dayByDate.get(slot.date);
    if (!day) throw new Error("The saved rotation has changed. Reload the campaign.");
    const scheduledAt = input.startDate ? day.scheduledAt : slot.scheduledAt.toISOString();
    if (new Date(scheduledAt) <= now) {
      throw new Error("Some planned dates have passed. Choose a new first posting date and preview the replacement schedule.");
    }
    return [{ slotId: slot.id, postId: post.id, previousDate: slot.date, date: day.date, scheduledAt }];
  });
  if (!rows.length) throw new Error("No undated, unattempted draft or approved posts are available to schedule.");
  const missing = currentSlots.filter(s => s.status !== "generated" || !s.postId || !postById.has(s.postId)).length;
  const fingerprint = createHash("sha256").update(JSON.stringify({
    plan, input,
    slots: [...currentSlots].sort((a, b) => a.id.localeCompare(b.id)),
    posts: [...posts].sort((a, b) => a.id.localeCompare(b.id)),
  })).digest("hex");
  return {
    rows, missing, protectedCount: protectedPosts.length, fingerprint, days,
    timeZone: input.timeZone ?? plan.timeZone, postingTime: input.postingTime ?? plan.postingTime,
  };
}
