import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { users, outreachCampaigns, marketingContacts, prospects, outreachTouches } from "@shared/schema";
import { closeLeftoverDrafts } from "../outreach-superseded-drafts";

const tenant = `superseded-drafts-${randomUUID()}.invalid`;
let campaignId = "", prospectId = "", otherProspectId = "";

describe.skipIf(!process.env.DATABASE_URL)("closing leftover drafts on approval", () => {
  beforeAll(async () => {
    const [user] = await db.select({ id: users.id }).from(users).limit(1);
    const [campaign] = await db.insert(outreachCampaigns).values({ tenantDomain: tenant, name: "Fixture", createdBy: user.id }).returning();
    campaignId = campaign.id;
    const contacts = await db.insert(marketingContacts).values([
      { tenantDomain: tenant, firstName: "One", email: "one@example.invalid" },
      { tenantDomain: tenant, firstName: "Two", email: "two@example.invalid" },
    ]).returning();
    const members = await db.insert(prospects).values(contacts.map(c => ({ tenantDomain: tenant, campaignId, contactId: c.id }))).returning();
    prospectId = members[0].id; otherProspectId = members[1].id;
  });
  afterAll(async () => {
    await db.delete(outreachCampaigns).where(eq(outreachCampaigns.tenantDomain, tenant));
    await db.delete(marketingContacts).where(eq(marketingContacts.tenantDomain, tenant));
  });

  it("closes only this person's other unapproved drafts of the same step and channel", async () => {
    const base = { tenantDomain: tenant, campaignId, prospectId, channel: "email", stepNumber: 1, status: "draft_pending_approval" };
    const rows = await db.insert(outreachTouches).values([
      { ...base, subject: "approved" },
      { ...base, subject: "older alternative" },
      { ...base, subject: "next step", stepNumber: 2 },
      { ...base, subject: "linkedin", channel: "linkedin" },
      { ...base, subject: "other person", prospectId: otherProspectId },
    ]).returning();
    const approved = rows[0];
    const closed = await db.transaction(tx => closeLeftoverDrafts(tx, approved));
    expect(closed.map(r => r.id)).toEqual([rows[1].id]);
    const after = await db.select().from(outreachTouches).where(inArray(outreachTouches.id, rows.map(r => r.id)));
    const status = Object.fromEntries(after.map(r => [r.subject, r.status]));
    expect(status).toEqual({
      approved: "draft_pending_approval", "older alternative": "skipped", "next step": "draft_pending_approval",
      linkedin: "draft_pending_approval", "other person": "draft_pending_approval",
    });
  });
});
