import { and, eq, ne } from "drizzle-orm";
import { outreachTouches, type OutreachTouch } from "@shared/schema";
import { db } from "../db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * When one draft for a person is approved, any other unapproved draft for the
 * same campaign, channel and step is a leftover alternative. Close it so it
 * can't be approved later and send the person a second copy of that step.
 */
export async function closeLeftoverDrafts(tx: Tx, approved: Pick<OutreachTouch, "id" | "tenantDomain" | "prospectId" | "campaignId" | "channel" | "stepNumber">) {
  return tx.update(outreachTouches).set({ status: "skipped" }).where(and(
    eq(outreachTouches.tenantDomain, approved.tenantDomain),
    eq(outreachTouches.prospectId, approved.prospectId),
    eq(outreachTouches.campaignId, approved.campaignId),
    eq(outreachTouches.channel, approved.channel),
    eq(outreachTouches.stepNumber, approved.stepNumber),
    eq(outreachTouches.status, "draft_pending_approval"),
    ne(outreachTouches.id, approved.id),
  )).returning({ id: outreachTouches.id });
}
