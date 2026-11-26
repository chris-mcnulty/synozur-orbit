import { and, eq } from "drizzle-orm";
import { marketingContactSegments, marketingSegments } from "@shared/schema";
import { db } from "../db";

export type SendSegmentSource = "marketing" | "legacy";
export interface SendAudienceReference {
  segmentId: string | null;
  marketingSegmentId: string | null;
}

/**
 * The HTTP API accepts one audience ID, but the delivery ledger must record
 * which audience namespace it belongs to. Never reinterpret old references.
 * This also validates direct service callers, not just the HTTP route.
 */
export async function resolveSendAudienceReference(
  id: string | null | undefined,
  tenantDomain: string,
  source?: SendSegmentSource,
): Promise<SendAudienceReference> {
  if (!id) return { segmentId: null, marketingSegmentId: null };
  if (source !== "legacy") {
    const [modern] = await db.select({ id: marketingSegments.id }).from(marketingSegments)
      .where(and(eq(marketingSegments.id, id), eq(marketingSegments.tenantDomain, tenantDomain),
        eq(marketingSegments.isActive, true))).limit(1);
    if (modern) return { segmentId: null, marketingSegmentId: modern.id };
  }
  if (source !== "marketing") {
    const [legacy] = await db.select({ id: marketingContactSegments.id }).from(marketingContactSegments)
      .where(and(eq(marketingContactSegments.id, id), eq(marketingContactSegments.tenantDomain, tenantDomain))).limit(1);
    if (legacy) return { segmentId: legacy.id, marketingSegmentId: null };
  }
  throw Object.assign(new Error("Audience not found or inactive in this workspace."), { status: 404 });
}
