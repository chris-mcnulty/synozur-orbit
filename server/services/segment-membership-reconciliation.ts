import { and, eq, inArray } from "drizzle-orm";
import { marketingSegmentMembers } from "@shared/schema";
import { db } from "../db";

/** Caller holds the segment row lock. Preserve retained membership rows so
 * timestamps and change history describe logical changes, not refresh writes. */
export async function reconcileSegmentMembership(
  tx: Pick<typeof db, "select" | "insert" | "delete">,
  tenant: string, segmentId: string, contactIds: string[], addedAt = new Date(),
) {
  const current = await tx.select({ contactId: marketingSegmentMembers.contactId }).from(marketingSegmentMembers).where(and(
    eq(marketingSegmentMembers.tenantDomain, tenant), eq(marketingSegmentMembers.segmentId, segmentId),
  ));
  const retained = new Set(current.map(row => row.contactId));
  const desired = new Set(contactIds);
  const removed = current.filter(row => !desired.has(row.contactId)).map(row => row.contactId);
  const added = [...desired].filter(id => !retained.has(id));
  for (let i = 0; i < removed.length; i += 500) await tx.delete(marketingSegmentMembers).where(and(
    eq(marketingSegmentMembers.tenantDomain, tenant), eq(marketingSegmentMembers.segmentId, segmentId),
    inArray(marketingSegmentMembers.contactId, removed.slice(i, i + 500)),
  ));
  for (let i = 0; i < added.length; i += 500) await tx.insert(marketingSegmentMembers).values(
    added.slice(i, i + 500).map(contactId => ({ tenantDomain: tenant, segmentId, contactId, addedAt })),
  ).onConflictDoNothing();
}
