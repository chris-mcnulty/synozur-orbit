import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { db } from "../../db";
import { users, tenants, markets, outreachCampaigns, marketingContacts, prospects, personas } from "@shared/schema";
import { moveOutreachCampaignToMarket } from "../outreach-campaign-move-service";

const domain = `campaign-move-${randomUUID()}.invalid`;
let tenantId = "", userId = "", fromMarket = "", toMarket = "", campaignId = "", blockedCampaignId = "";

describe.skipIf(!process.env.DATABASE_URL)("moving an outreach campaign to another market", () => {
  beforeAll(async () => {
    const [user] = await db.select({ id: users.id }).from(users).limit(1);
    userId = user.id;
    const [tenant] = await db.insert(tenants).values({ domain, name: "Move fixture" }).returning();
    tenantId = tenant.id;
    const ms = await db.insert(markets).values([
      { tenantId, name: "From", createdBy: userId },
      { tenantId, name: "To", createdBy: userId },
    ]).returning();
    [fromMarket, toMarket] = ms.map(m => m.id);
    const [persona] = await db.insert(personas).values({ tenantDomain: domain, marketId: fromMarket, name: "Old persona", createdBy: userId }).returning();
    const cs = await db.insert(outreachCampaigns).values([
      { tenantDomain: domain, marketId: fromMarket, name: "Movable", createdBy: userId },
      { tenantDomain: domain, marketId: fromMarket, name: "Blocked", createdBy: userId, targetPersonaIds: [persona.id] },
    ]).returning();
    [campaignId, blockedCampaignId] = cs.map(c => c.id);
    const contacts = await db.insert(marketingContacts).values([
      { tenantDomain: domain, firstName: "A", email: "a@example.invalid" },
      { tenantDomain: domain, firstName: "B", email: "b@example.invalid" },
    ]).returning();
    await db.insert(prospects).values(contacts.map(c => ({ tenantDomain: domain, marketId: fromMarket, campaignId, contactId: c.id })));
  });
  afterAll(async () => {
    await db.delete(outreachCampaigns).where(eq(outreachCampaigns.tenantDomain, domain));
    await db.delete(marketingContacts).where(eq(marketingContacts.tenantDomain, domain));
    await db.delete(personas).where(eq(personas.tenantDomain, domain));
    await db.delete(tenants).where(eq(tenants.id, tenantId));
  });

  const base = () => ({ tenantDomain: domain, tenantId, userId, isAdmin: true });

  it("moves the campaign and every contact membership together", async () => {
    const result = await moveOutreachCampaignToMarket({ ...base(), campaignId, targetMarketId: toMarket });
    expect(result).toMatchObject({ marketId: toMarket, marketName: "To", movedContacts: 2 });
    const [c] = await db.select().from(outreachCampaigns).where(eq(outreachCampaigns.id, campaignId));
    expect(c.marketId).toBe(toMarket);
    const people = await db.select().from(prospects).where(eq(prospects.campaignId, campaignId));
    expect(people.every(p => p.marketId === toMarket)).toBe(true);
  });

  it("refuses when the campaign uses items from another market, and changes nothing", async () => {
    await expect(moveOutreachCampaignToMarket({ ...base(), campaignId: blockedCampaignId, targetMarketId: toMarket }))
      .rejects.toMatchObject({ status: 409, blockers: ["Target persona: Old persona"] });
    const [c] = await db.select().from(outreachCampaigns).where(eq(outreachCampaigns.id, blockedCampaignId));
    expect(c.marketId).toBe(fromMarket);
  });

  it("rejects markets from another tenant and non-owners", async () => {
    await expect(moveOutreachCampaignToMarket({ ...base(), campaignId, targetMarketId: randomUUID() })).rejects.toMatchObject({ status: 404 });
    await expect(moveOutreachCampaignToMarket({ ...base(), isAdmin: false, userId: randomUUID(), campaignId, targetMarketId: fromMarket }))
      .rejects.toMatchObject({ status: 403 });
  });
});
