import { and, asc, desc, eq, ilike, isNotNull, ne, or } from "drizzle-orm";
import { contentAssets, outreachCampaignResources, outreachCampaigns, type ContentAsset, type OutreachCampaignResource } from "@shared/schema";
import { db } from "../db";
import { isCompleteReorder, isHostedFile, isSendable, normalizeKeyPoints, packAddProblem, shareableLink, suggestKeyPoints } from "./outreach-collateral-core";
import { packOpenCounts } from "./outreach-asset-links-service";

/** A request this pack can't honour; carries the HTTP status. */
export class CollateralError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

export interface PackScope { tenantDomain: string; marketId: string | null; campaignId: string }

function itemDto(resource: OutreachCampaignResource, asset: ContentAsset | null, opens?: { sent: number; opened: number }) {
  const link = shareableLink(asset?.url);
  return {
    id: resource.id,
    label: resource.label,
    injectAtStep: resource.injectAtStep,
    sortOrder: resource.sortOrder,
    keyPoints: resource.keyPoints ?? [],
    keyPointsReviewed: resource.keyPointsReviewed,
    asset: asset ? { id: asset.id, title: asset.title, url: asset.url, isExternal: asset.isExternal, assetType: asset.assetType } : null,
    link,
    /** An uploaded file, sent through each person's own Orbit link. */
    hosted: !link && isHostedFile(asset?.fileUrl),
    /** People with a link to it (one per drafted person), and how many opened it. */
    opens: opens ?? { sent: 0, opened: 0 },
  };
}
export type CollateralItemDto = ReturnType<typeof itemDto>;

/**
 * The campaign, if it's in this workspace. Like the campaign page, the pack
 * follows the campaign's own market rather than the active one; library
 * assets come from that market (or the active market when it has none).
 */
async function campaignFor(scope: PackScope) {
  const [campaign] = await db.select().from(outreachCampaigns)
    .where(and(eq(outreachCampaigns.id, scope.campaignId), eq(outreachCampaigns.tenantDomain, scope.tenantDomain)));
  if (!campaign) throw new CollateralError("Campaign not found.", 404);
  return { ...campaign, assetMarketId: campaign.marketId ?? scope.marketId };
}

async function loadPack(campaignId: string): Promise<CollateralItemDto[]> {
  const rows = await db.select({ resource: outreachCampaignResources, asset: contentAssets })
    .from(outreachCampaignResources)
    .leftJoin(contentAssets, eq(contentAssets.id, outreachCampaignResources.contentAssetId))
    .where(eq(outreachCampaignResources.campaignId, campaignId))
    .orderBy(asc(outreachCampaignResources.sortOrder), asc(outreachCampaignResources.createdAt));
  if (!rows.length) return [];
  const opens = await packOpenCounts(campaignId);
  return rows.map((r) => itemDto(r.resource, r.asset, opens.get(r.resource.id)));
}

async function itemFor(scope: PackScope, itemId: string) {
  const [item] = await db.select().from(outreachCampaignResources).where(and(
    eq(outreachCampaignResources.id, itemId), eq(outreachCampaignResources.campaignId, scope.campaignId),
    eq(outreachCampaignResources.tenantDomain, scope.tenantDomain)));
  if (!item) throw new CollateralError("That item is no longer in this pack.", 404);
  return item;
}

export async function getPack(scope: PackScope) {
  const campaign = await campaignFor(scope);
  return loadPack(campaign.id);
}

/** Library assets that could join the pack (same workspace and market, with a link or file). */
export async function listPackCandidates(scope: PackScope, q?: string) {
  const campaign = await campaignFor(scope);
  const rows = await db.select().from(contentAssets).where(and(
    eq(contentAssets.tenantDomain, scope.tenantDomain),
    ...(campaign.assetMarketId ? [eq(contentAssets.marketId, campaign.assetMarketId)] : []),
    ne(contentAssets.status, "archived"),
    or(isNotNull(contentAssets.url), isNotNull(contentAssets.fileUrl)),
    ...(q ? [or(ilike(contentAssets.title, `%${q}%`), ilike(contentAssets.description, `%${q}%`))] : []),
  )).orderBy(desc(contentAssets.updatedAt)).limit(50);
  const inPack = new Set((await db.select({ assetId: outreachCampaignResources.contentAssetId }).from(outreachCampaignResources)
    .where(eq(outreachCampaignResources.campaignId, campaign.id))).map((r) => r.assetId));
  return rows.map((asset) => ({
    id: asset.id,
    title: asset.title,
    url: asset.url,
    isExternal: asset.isExternal,
    assetType: asset.assetType,
    summary: asset.aiSummary ? asset.aiSummary.slice(0, 400) : null,
    topics: asset.tags?.topics ?? [],
    shareable: isSendable(asset),
    hosted: !shareableLink(asset.url) && isHostedFile(asset.fileUrl),
    inPack: inPack.has(asset.id),
  }));
}

/** A unique-constraint violation (Postgres 23505). */
const isUniqueViolation = (err: unknown) => (err as { code?: string })?.code === "23505";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** One pin per cadence step: pinning an item to a step moves any earlier pin there off it. */
async function clearStepPin(tx: Tx, campaignId: string, step: number | null | undefined, keepItemId?: string) {
  if (step == null) return;
  await tx.update(outreachCampaignResources).set({ injectAtStep: null }).where(and(
    eq(outreachCampaignResources.campaignId, campaignId), eq(outreachCampaignResources.injectAtStep, step),
    ...(keepItemId ? [ne(outreachCampaignResources.id, keepItemId)] : [])));
}

/**
 * Add an asset. Additions to one campaign are serialized (its row is locked),
 * so concurrent editors can't both pass the duplicate or size checks; the
 * database's unique campaign/asset index backs the duplicate rule.
 */
export async function addToPack(scope: PackScope, input: { contentAssetId: string; label?: string | null; keyPoints?: string[]; injectAtStep?: number | null }) {
  const campaign = await campaignFor(scope);
  const [asset] = await db.select().from(contentAssets).where(and(
    eq(contentAssets.id, input.contentAssetId), eq(contentAssets.tenantDomain, scope.tenantDomain),
    ...(campaign.assetMarketId ? [eq(contentAssets.marketId, campaign.assetMarketId)] : [])));
  try {
    await db.transaction(async (tx) => {
      await tx.select({ id: outreachCampaigns.id }).from(outreachCampaigns).where(eq(outreachCampaigns.id, campaign.id)).for("update");
      const existing = await tx.select({ assetId: outreachCampaignResources.contentAssetId, sortOrder: outreachCampaignResources.sortOrder })
        .from(outreachCampaignResources).where(eq(outreachCampaignResources.campaignId, campaign.id));
      const problem = packAddProblem(asset, existing.map((r) => r.assetId));
      if (problem) throw new CollateralError(problem.message, problem.status);
      await clearStepPin(tx, campaign.id, input.injectAtStep);
      await tx.insert(outreachCampaignResources).values({
        campaignId: campaign.id,
        tenantDomain: scope.tenantDomain,
        resourceType: asset.assetType === "case_study" ? "case_study" : "other",
        label: input.label?.trim() || null,
        contentAssetId: asset.id,
        injectAtStep: input.injectAtStep ?? null,
        keyPoints: input.keyPoints ? normalizeKeyPoints(input.keyPoints) : suggestKeyPoints(asset.aiSummary),
        keyPointsReviewed: !!input.keyPoints,
        sortOrder: existing.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new CollateralError("That asset is already in this pack.");
    throw err;
  }
  return loadPack(campaign.id);
}

export async function updatePackItem(scope: PackScope, itemId: string, patch: { label?: string | null; keyPoints?: string[]; keyPointsReviewed?: true; injectAtStep?: number | null }) {
  const campaign = await campaignFor(scope);
  const item = await itemFor(scope, itemId);
  const update: Partial<typeof outreachCampaignResources.$inferInsert> = {};
  if (patch.label !== undefined) update.label = patch.label?.trim() || null;
  if (patch.keyPoints !== undefined) update.keyPoints = normalizeKeyPoints(patch.keyPoints);
  // Saving the points, or confirming them as they are, means a person checked the framing.
  if (patch.keyPoints !== undefined || patch.keyPointsReviewed) update.keyPointsReviewed = true;
  if (patch.injectAtStep !== undefined) update.injectAtStep = patch.injectAtStep;
  if (Object.keys(update).length) {
    await db.transaction(async (tx) => {
      if (patch.injectAtStep !== undefined) await clearStepPin(tx, campaign.id, patch.injectAtStep, item.id);
      await tx.update(outreachCampaignResources).set(update).where(eq(outreachCampaignResources.id, item.id));
    });
  }
  return loadPack(campaign.id);
}

export async function reorderPack(scope: PackScope, itemIds: string[]) {
  const campaign = await campaignFor(scope);
  await db.transaction(async (tx) => {
    const current = await tx.select({ id: outreachCampaignResources.id }).from(outreachCampaignResources)
      .where(eq(outreachCampaignResources.campaignId, campaign.id));
    if (!isCompleteReorder(current.map((r) => r.id), itemIds)) throw new CollateralError("The pack changed. Refresh and reorder again.");
    for (const [index, id] of itemIds.entries()) {
      await tx.update(outreachCampaignResources).set({ sortOrder: index }).where(and(
        eq(outreachCampaignResources.id, id), eq(outreachCampaignResources.campaignId, campaign.id)));
    }
  });
  return loadPack(campaign.id);
}

/** Drafts that featured the item keep their text; their link to it clears. */
export async function removeFromPack(scope: PackScope, itemId: string) {
  const campaign = await campaignFor(scope);
  const item = await itemFor(scope, itemId);
  await db.delete(outreachCampaignResources).where(and(
    eq(outreachCampaignResources.id, item.id), eq(outreachCampaignResources.campaignId, campaign.id)));
  return loadPack(campaign.id);
}
