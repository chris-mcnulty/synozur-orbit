import { and, eq, sql } from "drizzle-orm";
import { contentAssets } from "@shared/schema";
import { db } from "../db";
import { extractContentFromUrl } from "./content-extraction";

type Asset = typeof contentAssets.$inferSelect;

/** Refresh captured web sources, never locally authored drafts or artwork. */
export async function refreshCampaignSourceAssets(
  assets: Asset[],
  scope: { tenantDomain: string; marketId: string },
  signal?: AbortSignal,
): Promise<Asset[]> {
  const checkCancelled = () => {
    if (signal?.aborted) throw new Error("Source refresh was cancelled");
  };
  const refreshed = new Map<string, Partial<Asset>>();
  const unique = [...new Map(assets.map(asset => [asset.id, asset])).values()];
  for (const asset of unique) {
    checkCancelled();
    if (asset.tenantDomain !== scope.tenantDomain || asset.marketId !== scope.marketId) {
      throw new Error("Source asset is outside the active workspace");
    }
    // Only previously extracted pages are known to be web-owned text. A URL on
    // a manually authored draft is not permission to replace that draft.
    if (!asset.url || asset.extractionStatus !== "extracted" || asset.status !== "active") continue;
    let result;
    try {
      result = await extractContentFromUrl(asset.url, undefined, {
        skipSummary: true,
        requirePageContent: true,
      });
    } catch {
      throw new Error(`Could not refresh source "${asset.title}". Generation stopped instead of using its saved old text. Check the source URL and try again.`);
    }
    checkCancelled();
    refreshed.set(asset.id, {
      title: result.title,
      description: result.description,
      content: result.content,
      // The old summary can repeat removed facts. Use the fresh full page for
      // generation instead of paying for another intermediate AI summary.
      aiSummary: null,
      updatedAt: new Date(),
    });
  }
  if (!refreshed.size) return assets;

  // Fetch all pages before saving any. A failed source or concurrent edit must
  // not leave a partly refreshed set or overwrite an operator's newer changes.
  await db.transaction(async tx => {
    for (const asset of unique) {
      checkCancelled();
      const updates = refreshed.get(asset.id);
      if (!updates) continue;
      const [saved] = await tx.update(contentAssets).set(updates).where(and(
        eq(contentAssets.id, asset.id),
        eq(contentAssets.tenantDomain, scope.tenantDomain),
        eq(contentAssets.marketId, scope.marketId),
        // PostgreSQL may retain sub-millisecond precision that JS Dates cannot.
        sql`date_trunc('milliseconds', ${contentAssets.updatedAt}) = ${asset.updatedAt.toISOString()}::timestamp`,
      )).returning({ id: contentAssets.id });
      if (!saved) throw new Error("A source changed during refresh. Please generate again to use its latest version.");
    }
    checkCancelled();
  });
  return assets.map(asset => ({ ...asset, ...refreshed.get(asset.id) }));
}
