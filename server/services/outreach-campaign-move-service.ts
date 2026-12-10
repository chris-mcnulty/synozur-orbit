import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "../db";
import {
  campaigns as marketingCampaigns,
  conferences,
  contentAssets,
  markets,
  outreachCampaignResources,
  outreachCampaigns,
  outreachDraftBatches,
  personas,
  products,
  prospects,
} from "@shared/schema";

export class CampaignMoveError extends Error {
  constructor(message: string, public status = 409, public blockers: string[] = []) { super(message); }
}

export interface CampaignMoveInput {
  tenantDomain: string;
  tenantId: string;
  campaignId: string;
  targetMarketId: string;
  userId: string;
  isAdmin: boolean;
}

/**
 * Items linked to a campaign that live in a market other than the target.
 * They would silently stop resolving after a move, so the move is refused
 * until the person removes or replaces them.
 */
export function describeMoveBlockers(target: string, linked: {
  product?: { name: string; marketId: string | null } | null;
  conference?: { name: string; marketId: string | null } | null;
  marketingCampaign?: { name: string; marketId: string | null } | null;
  personas: Array<{ name: string; marketId: string | null }>;
  assets: Array<{ title: string; marketId: string | null }>;
  runningBatch: boolean;
}): string[] {
  const other = (m: string | null | undefined) => !!m && m !== target;
  const out: string[] = [];
  if (linked.runningBatch) out.push("A batch of drafts is still being written. Wait for it to finish or cancel it.");
  if (linked.product && other(linked.product.marketId)) out.push(`Product: ${linked.product.name}`);
  if (linked.conference && other(linked.conference.marketId)) out.push(`Event: ${linked.conference.name}`);
  if (linked.marketingCampaign && other(linked.marketingCampaign.marketId)) out.push(`Linked marketing campaign: ${linked.marketingCampaign.name}`);
  for (const p of linked.personas) if (other(p.marketId)) out.push(`Target persona: ${p.name}`);
  for (const a of linked.assets) if (other(a.marketId)) out.push(`Collateral: ${a.title}`);
  return out;
}

export async function moveOutreachCampaignToMarket(input: CampaignMoveInput) {
  const { tenantDomain, tenantId, campaignId, targetMarketId } = input;
  const [market] = await db.select({ id: markets.id, name: markets.name, status: markets.status })
    .from(markets).where(and(eq(markets.id, targetMarketId), eq(markets.tenantId, tenantId)));
  if (!market) throw new CampaignMoveError("Market not found.", 404);
  if (market.status !== "active") throw new CampaignMoveError("You can't move a campaign into an archived market.", 400);

  return db.transaction(async (tx) => {
    // Lock the campaign so concurrent edits or contact additions see the final market.
    const [campaign] = await tx.select().from(outreachCampaigns)
      .where(and(eq(outreachCampaigns.id, campaignId), eq(outreachCampaigns.tenantDomain, tenantDomain)))
      .for("update");
    if (!campaign || campaign.status === "deleted") throw new CampaignMoveError("Campaign not found.", 404);
    if (!input.isAdmin && campaign.createdBy !== input.userId) {
      throw new CampaignMoveError("Only the campaign owner or an admin can move this campaign.", 403);
    }
    if (campaign.marketId === targetMarketId) return { campaignId, marketId: targetMarketId, marketName: market.name, movedContacts: 0 };

    const [product] = campaign.productId
      ? await tx.select({ name: products.name, marketId: products.marketId }).from(products)
        .where(and(eq(products.id, campaign.productId), eq(products.tenantDomain, tenantDomain)))
      : [];
    const [conference] = campaign.conferenceId
      ? await tx.select({ name: conferences.name, marketId: conferences.marketId }).from(conferences)
        .where(and(eq(conferences.id, campaign.conferenceId), eq(conferences.tenantDomain, tenantDomain)))
      : [];
    const [marketingCampaign] = campaign.marketingCampaignId
      ? await tx.select({ name: marketingCampaigns.name, marketId: marketingCampaigns.marketId }).from(marketingCampaigns)
        .where(and(eq(marketingCampaigns.id, campaign.marketingCampaignId), eq(marketingCampaigns.tenantDomain, tenantDomain)))
      : [];
    const personaIds = campaign.targetPersonaIds ?? [];
    const linkedPersonas = personaIds.length
      ? await tx.select({ name: personas.name, marketId: personas.marketId }).from(personas)
        .where(and(inArray(personas.id, personaIds), eq(personas.tenantDomain, tenantDomain)))
      : [];
    const assets = await tx.select({ title: contentAssets.title, marketId: contentAssets.marketId })
      .from(outreachCampaignResources)
      .innerJoin(contentAssets, eq(contentAssets.id, outreachCampaignResources.contentAssetId))
      .where(and(eq(outreachCampaignResources.campaignId, campaignId), isNotNull(outreachCampaignResources.contentAssetId)));
    const running = await tx.select({ id: outreachDraftBatches.id }).from(outreachDraftBatches)
      .where(and(eq(outreachDraftBatches.campaignId, campaignId), eq(outreachDraftBatches.tenantDomain, tenantDomain), eq(outreachDraftBatches.status, "running")));

    const blockers = describeMoveBlockers(targetMarketId, {
      product, conference, marketingCampaign, personas: linkedPersonas, assets, runningBatch: running.length > 0,
    });
    if (blockers.length) {
      throw new CampaignMoveError(`This campaign uses items that belong to another market. Remove or replace them before moving it to ${market.name}.`, 409, blockers);
    }

    const now = new Date();
    await tx.update(outreachCampaigns).set({ marketId: targetMarketId, updatedAt: now })
      .where(and(eq(outreachCampaigns.id, campaignId), eq(outreachCampaigns.tenantDomain, tenantDomain)));
    const moved = await tx.update(prospects).set({ marketId: targetMarketId, updatedAt: now })
      .where(and(eq(prospects.campaignId, campaignId), eq(prospects.tenantDomain, tenantDomain)))
      .returning({ id: prospects.id });
    await tx.update(outreachDraftBatches).set({ marketId: targetMarketId })
      .where(and(eq(outreachDraftBatches.campaignId, campaignId), eq(outreachDraftBatches.tenantDomain, tenantDomain)));
    return { campaignId, marketId: targetMarketId, marketName: market.name, movedContacts: moved.length };
  });
}
