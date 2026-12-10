import type { Express } from "express";
import { z } from "zod";
import { ContextError, getRequestContext } from "../context";
import { guardFeature } from "./helpers";
import { CampaignMoveError, moveOutreachCampaignToMarket } from "../services/outreach-campaign-move-service";

export function registerOutreachCampaignMoveRoutes(app: Express) {
  app.post("/api/sales-outreach/campaigns/:id/move-market", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const parsed = z.object({ marketId: z.string().min(1) }).strict().safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: "Choose a market to move the campaign to." });
      const result = await moveOutreachCampaignToMarket({
        tenantDomain: ctx.tenantDomain,
        tenantId: ctx.tenantId,
        campaignId: req.params.id,
        targetMarketId: parsed.data.marketId,
        userId: ctx.userId,
        isAdmin: ctx.userRole === "Domain Admin" || ctx.userRole === "Global Admin",
      });
      res.json(result);
    } catch (error) {
      if (error instanceof CampaignMoveError) return res.status(error.status).json({ error: error.message, blockers: error.blockers });
      if (error instanceof ContextError) return res.status(error.status).json({ error: error.message });
      console.error("[outreach-campaign-move]", error instanceof Error ? error.message : "Unknown error");
      res.status(500).json({ error: "Could not move the campaign. Nothing was changed. Please retry." });
    }
  });
}
