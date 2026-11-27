import { eq } from "drizzle-orm";
import { tenants } from "@shared/schema";
import {
  resolveWritingPerspective, writingPerspectiveSchema,
  type WritingPerspective, type WritingPerspectiveSelection, type AccountWritingPerspective,
} from "@shared/writing-perspective";
import { db } from "../db";

/** Always scope by trusted request/job tenant, never by names in source text. */
export async function loadBrandWritingPerspective(tenantDomain: string): Promise<WritingPerspective | null> {
  const [tenant] = await db.select({writingPerspective:tenants.writingPerspective})
    .from(tenants).where(eq(tenants.domain, tenantDomain));
  if (!tenant?.writingPerspective) return null;
  return writingPerspectiveSchema.parse(tenant.writingPerspective);
}

export async function resolveTenantWritingPerspective(
  tenantDomain: string,
  selection?: WritingPerspectiveSelection,
  accountProfile?: AccountWritingPerspective | null,
  draftOverride?: WritingPerspective | null,
): Promise<WritingPerspective | null> {
  // Explicit, saved-draft and saved account choices need no tenant lookup.
  if (selection && selection !== "brand_default") return selection;
  if (draftOverride) return writingPerspectiveSchema.parse(draftOverride);
  if (accountProfile && !accountProfile.useBrandWritingPerspective) {
    return resolveWritingPerspective({accountProfile});
  }
  return resolveWritingPerspective({
    selection, accountProfile, brandDefault:await loadBrandWritingPerspective(tenantDomain),
  });
}
