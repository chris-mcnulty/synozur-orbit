import { and, count, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { marketingContacts, marketingSegmentMembers, marketingSegments } from "@shared/schema";

function audienceError(message: string, status: number): never {
  throw Object.assign(new Error(message), { status });
}

/** Lock the segment before changing its mode/members, also used by rule refresh. */
export async function freezeSegment(tenantDomain: string, segmentId: string) {
  return db.transaction(async tx => {
    const [segment] = await tx.select().from(marketingSegments).where(and(
      eq(marketingSegments.id, segmentId), eq(marketingSegments.tenantDomain, tenantDomain),
    )).for("update");
    if (!segment) audienceError("Segment not found", 404);
    if (segment.source !== "rules") audienceError("Only dynamic rule-based segments can be converted to static.", 409);
    const [updated] = await tx.update(marketingSegments).set({
      source: "static", refreshIntervalMinutes: 0, hubspotListId: null, updatedAt: new Date(),
    }).where(and(eq(marketingSegments.id, segmentId), eq(marketingSegments.tenantDomain, tenantDomain))).returning();
    const [total] = await tx.select({ memberCount: count() }).from(marketingSegmentMembers).where(and(
      eq(marketingSegmentMembers.segmentId, segmentId), eq(marketingSegmentMembers.tenantDomain, tenantDomain),
    ));
    return { ...updated, memberCount: Number(total.memberCount) };
  });
}

/** Membership edits never mutate contacts, consent, suppressions, or other audiences. */
export async function editStaticSegmentMembers(
  tenantDomain: string, segmentId: string, contactIds: string[], action: "add" | "remove",
) {
  return db.transaction(async tx => {
    const [segment] = await tx.select().from(marketingSegments).where(and(
      eq(marketingSegments.id, segmentId), eq(marketingSegments.tenantDomain, tenantDomain),
    )).for("update");
    if (!segment) audienceError("Segment not found", 404);
    if (segment.source !== "static") audienceError("Convert this segment to static before editing members.", 409);
    const contacts = await tx.select({ id: marketingContacts.id }).from(marketingContacts).where(and(
      eq(marketingContacts.tenantDomain, tenantDomain), inArray(marketingContacts.id, contactIds),
    ));
    if (contacts.length !== new Set(contactIds).size) audienceError("One or more contacts are not available in this workspace.", 400);
    if (action === "add") {
      await tx.insert(marketingSegmentMembers).values(contacts.map(c => ({
        segmentId, tenantDomain, contactId: c.id,
      }))).onConflictDoNothing();
    } else {
      await tx.delete(marketingSegmentMembers).where(and(
        eq(marketingSegmentMembers.segmentId, segmentId),
        eq(marketingSegmentMembers.tenantDomain, tenantDomain),
        inArray(marketingSegmentMembers.contactId, contactIds),
      ));
    }
    await tx.update(marketingSegments).set({ updatedAt: new Date() }).where(and(
      eq(marketingSegments.id, segmentId), eq(marketingSegments.tenantDomain, tenantDomain),
    ));
    const [total] = await tx.select({ memberCount: count() }).from(marketingSegmentMembers).where(and(
      eq(marketingSegmentMembers.segmentId, segmentId), eq(marketingSegmentMembers.tenantDomain, tenantDomain),
    ));
    return { memberCount: Number(total.memberCount) };
  });
}
