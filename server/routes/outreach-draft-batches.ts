import type { Express, Response } from "express";
import { z } from "zod";
import { getRequestContext } from "../context";
import { guardFeature } from "./helpers";
import { requestPublicBaseUrl } from "./outreach-asset-links";
import {
  DISCARD_DRAFTS_MAX, DRAFT_BATCH_MAX, DraftBatchError, campaignPendingDrafts, discardPendingDrafts, cancelDraftBatch, latestDraftBatch, startDraftBatch,
} from "../services/outreach-draft-batch-service";
import { getCampaign } from "../services/outreach-interview-service";

const startSchema = z.object({
  prospectIds: z.array(z.string().min(1).max(100)).min(1).max(DRAFT_BATCH_MAX),
  channel: z.enum(["email", "linkedin"]).default("email"),
  // Optional answer saved to the campaign's "Notes for every draft" first.
  note: z.string().max(6000).optional(),
});

function sendError(res: Response, err: unknown, label: string) {
  if (err instanceof DraftBatchError) return res.status(err.status).json({ error: err.message });
  console.error(`[outreach-draft-batch:${label}]`, err);
  return res.status(500).json({ error: "Something went wrong with batch drafting. Please retry." });
}

export function registerOutreachDraftBatchRoutes(app: Express) {
  // Start drafting for selected contacts. Returns at once; drafting runs in the background.
  app.post("/api/sales-outreach/campaigns/:id/draft-batches", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "outreachComposer"))) return;
      const ctx = await getRequestContext(req);
      const parsed = startSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: `Select between 1 and ${DRAFT_BATCH_MAX} contacts.` });
      const batch = await startDraftBatch({
        tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, campaignId: req.params.id,
        prospectIds: parsed.data.prospectIds, channel: parsed.data.channel, note: parsed.data.note,
        userId: ctx.userId, isDefaultMarket: ctx.isDefaultMarket, publicBaseUrl: requestPublicBaseUrl(req),
      });
      res.status(202).json(batch);
    } catch (err) { sendError(res, err, "start"); }
  });

  app.get("/api/sales-outreach/campaigns/:id/draft-batches/latest", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "outreachComposer"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      res.json(await latestDraftBatch(ctx.tenantDomain, campaign.id, {
        userId: ctx.userId, isDefaultMarket: ctx.isDefaultMarket, publicBaseUrl: requestPublicBaseUrl(req),
      }));
    } catch (err) { sendError(res, err, "latest"); }
  });

  app.post("/api/sales-outreach/draft-batches/:batchId/cancel", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "outreachComposer"))) return;
      const ctx = await getRequestContext(req);
      res.json(await cancelDraftBatch(ctx.tenantDomain, req.params.batchId));
    } catch (err) { sendError(res, err, "cancel"); }
  });

  // All drafts waiting for review in this campaign, for one-after-another review.
  app.get("/api/sales-outreach/campaigns/:id/pending-drafts", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      res.json(await campaignPendingDrafts(ctx.tenantDomain, campaign.id));
    } catch (err) { sendError(res, err, "pending"); }
  });

  // Discard pending drafts (kept in history as skipped; never sent or approvable).
  app.post("/api/sales-outreach/campaigns/:id/pending-drafts/discard", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const parsed = z.object({ touchIds: z.array(z.string().min(1).max(100)).min(1).max(DISCARD_DRAFTS_MAX) }).safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: "Select at least one draft to discard." });
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      res.json(await discardPendingDrafts(ctx.tenantDomain, campaign.id, parsed.data.touchIds));
    } catch (err) { sendError(res, err, "discard"); }
  });
}
