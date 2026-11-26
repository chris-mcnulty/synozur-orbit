import { and, desc, eq } from "drizzle-orm";
import { emailSenderIdentities } from "@shared/schema";
import { db } from "../db";

/**
 * A supplied identity must belong to this workspace. Otherwise resolve its
 * configured default, never an identity belonging to another tenant.
 */
export async function resolveEmailSenderIdentity(tenantDomain: string, identityId?: string | null) {
  const [identity] = await db.select().from(emailSenderIdentities)
    .where(and(
      eq(emailSenderIdentities.tenantDomain, tenantDomain),
      identityId
        ? eq(emailSenderIdentities.id, identityId)
        : eq(emailSenderIdentities.isDefault, true),
    ))
    .orderBy(desc(emailSenderIdentities.isDefault), emailSenderIdentities.id)
    .limit(1);
  if (identityId && !identity) {
    throw Object.assign(new Error("The selected email sender is no longer available in this workspace. Choose a sender again."), { status: 422 });
  }
  return identity;
}
