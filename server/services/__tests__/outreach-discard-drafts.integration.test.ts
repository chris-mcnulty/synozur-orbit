import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { users, outreachCampaigns, marketingContacts, prospects, outreachTouches } from "@shared/schema";
import { discardPendingDrafts } from "../outreach-draft-batch-service";

const tenant = `discard-drafts-${randomUUID()}.invalid`;
let campaignId = "", otherCampaignId = "", fresh = "", followUp = "", twoDrafts = "";

describe.skipIf(!process.env.DATABASE_URL)("discarding pending outreach drafts", () => {
  beforeAll(async () => {
    const [user] = await db.select({ id: users.id }).from(users).limit(1);
    const campaigns = await db.insert(outreachCampaigns).values([
      { tenantDomain: tenant, name: "Fixture", createdBy: user.id },
      { tenantDomain: tenant, name: "Other", createdBy: user.id },
    ]).returning();
    campaignId = campaigns[0].id; otherCampaignId = campaigns[1].id;
    const contacts = await db.insert(marketingContacts).values([
      { tenantDomain: tenant, firstName: "Fresh", email: "fresh@example.invalid" },
      { tenantDomain: tenant, firstName: "Follow", email: "follow@example.invalid" },
      { tenantDomain: tenant, firstName: "Two", email: "two@example.invalid" },
    ]).returning();
    const members = await db.insert(prospects).values(contacts.map(c => ({ tenantDomain: tenant, campaignId, contactId: c.id, status: "draft_pending_approval" }))).returning();
    [fresh, followUp, twoDrafts] = members.map(m => m.id);
  });
  afterAll(async () => {
    await db.delete(outreachCampaigns).where(eq(outreachCampaigns.tenantDomain, tenant));
    await db.delete(marketingContacts).where(eq(marketingContacts.tenantDomain, tenant));
  });

  it("closes only the chosen pending drafts in this campaign and restores each person's state", async () => {
    const base = { tenantDomain: tenant, campaignId, channel: "email", stepNumber: 1, status: "draft_pending_approval" };
    const rows = await db.insert(outreachTouches).values([
      { ...base, prospectId: fresh, subject: "fresh" },
      { ...base, prospectId: followUp, subject: "sent earlier", status: "sent" },
      { ...base, prospectId: followUp, subject: "follow-up", stepNumber: 2 },
      { ...base, prospectId: twoDrafts, subject: "discard me" },
      { ...base, prospectId: twoDrafts, subject: "keep me" },
    ]).returning();
    const bySubject = Object.fromEntries(rows.map(r => [r.subject, r.id]));

    // Wrong campaign: nothing changes.
    expect(await discardPendingDrafts(tenant, otherCampaignId, [bySubject.fresh])).toEqual({ discarded: 0 });

    const result = await discardPendingDrafts(tenant, campaignId, [bySubject.fresh, bySubject["follow-up"], bySubject["discard me"], bySubject["sent earlier"]]);
    expect(result).toEqual({ discarded: 3 });

    const after = await db.select().from(outreachTouches).where(inArray(outreachTouches.id, rows.map(r => r.id)));
    expect(Object.fromEntries(after.map(r => [r.subject, r.status]))).toEqual({
      fresh: "skipped", "sent earlier": "sent", "follow-up": "skipped", "discard me": "skipped", "keep me": "draft_pending_approval",
    });
    const people = await db.select().from(prospects).where(eq(prospects.campaignId, campaignId));
    const status = Object.fromEntries(people.map(p => [p.id, p.status]));
    expect(status[fresh]).toBe("researched");
    expect(status[followUp]).toBe("cadence_step_due");
    expect(status[twoDrafts]).toBe("draft_pending_approval");
  });
});
