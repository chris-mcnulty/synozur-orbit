import type { Express, Request, Response } from "express";
import { z } from "zod";
import { ContextError, getRequestContext } from "../context";
import { guardFeature } from "./helpers";
import { MAX_PACK_ITEMS } from "../services/outreach-collateral-core";
import {
  addToPack, CollateralError, getPack, listPackCandidates, removeFromPack, reorderPack, updatePackItem, type PackScope,
} from "../services/outreach-collateral-service";

type Ctx = Awaited<ReturnType<typeof getRequestContext>>;

const keyPoints = z.array(z.string().max(2000)).max(20);
const step = z.number().int().min(1).max(20).nullable();

/**
 * A sales outreach campaign's collateral pack: the library assets its drafts
 * feature, as links, with the key points drafts may draw on. Anyone with
 * Sales Outreach can read it; Analysts and admins edit it.
 */
export function registerOutreachCollateralRoutes(app: Express) {
  const handle = (write: boolean, fn: (req: Request, res: Response, scope: PackScope) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      try {
        if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
        const ctx: Ctx = await getRequestContext(req);
        if (write && !["Analyst", "Domain Admin", "Global Admin"].includes(ctx.userRole)) {
          return res.status(403).json({ error: "Your role cannot edit this campaign's collateral." });
        }
        await fn(req, res, { tenantDomain: ctx.tenantDomain, marketId: ctx.marketId ?? null, campaignId: req.params.id });
      } catch (error) {
        if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues.map((i) => i.message).join("; ") });
        if (error instanceof CollateralError || error instanceof ContextError) return res.status(error.status).json({ error: error.message });
        console.error("[outreach-collateral]", error instanceof Error ? error.message : "Unknown error");
        res.status(500).json({ error: "Could not update the collateral pack. Please retry." });
      }
    };

  const base = "/api/sales-outreach/campaigns/:id/collateral";
  app.get(base, handle(false, async (_req, res, scope) => res.json(await getPack(scope))));
  app.get(`${base}/candidates`, handle(false, async (req, res, scope) =>
    res.json(await listPackCandidates(scope, z.string().trim().max(200).optional().parse(req.query.q) || undefined))));
  app.post(base, handle(true, async (req, res, scope) => {
    const body = z.object({
      contentAssetId: z.string().min(1), label: z.string().trim().max(200).nullable().optional(),
      keyPoints: keyPoints.optional(), injectAtStep: step.optional(),
    }).strict().parse(req.body);
    res.status(201).json(await addToPack(scope, body));
  }));
  // Reorder: every item id, in the new order.
  app.put(`${base}/order`, handle(true, async (req, res, scope) => {
    const body = z.object({ itemIds: z.array(z.string().min(1)).max(MAX_PACK_ITEMS) }).strict().parse(req.body);
    res.json(await reorderPack(scope, body.itemIds));
  }));
  app.patch(`${base}/:itemId`, handle(true, async (req, res, scope) => {
    const body = z.object({
      label: z.string().trim().max(200).nullable().optional(), keyPoints: keyPoints.optional(), keyPointsReviewed: z.literal(true).optional(), injectAtStep: step.optional(),
    }).strict().parse(req.body);
    res.json(await updatePackItem(scope, req.params.itemId, body));
  }));
  app.delete(`${base}/:itemId`, handle(true, async (req, res, scope) => res.json(await removeFromPack(scope, req.params.itemId))));
}
