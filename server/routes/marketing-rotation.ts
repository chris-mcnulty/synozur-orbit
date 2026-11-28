import type { Express } from "express";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { randomUUID } from "crypto";
import { db } from "../db";
import { getRequestContext } from "../context";
import { campaignAssets, campaignRotationSlots, campaignSocialAccounts, campaigns, contentAssets, generatedPosts, socialAccounts } from "@shared/schema";
import { buildRotation, rotationInputSchema, type RotationPlan } from "@shared/catalog";
import { catalogAssert, catalogError, catalogScope, requireCatalogWrite, type CatalogContext, type CatalogGuard } from "./marketing-catalog";
import { enqueueRotationChunk, reconcileMissingRotationSlots, releaseRotationRun, rotationRunProgress, rotationTiming } from "../services/catalog-rotation";
import { guardManualAction } from "./helpers";
import { previewRotationSchedule, rotationScheduleInput } from "../services/rotation-schedule";

async function loadCampaign(id: string, ctx: CatalogContext) {
  const [campaign] = await db.select().from(campaigns).where(and(eq(campaigns.id, id), catalogScope(campaigns, ctx)));
  catalogAssert(campaign && !["deleted", "archived", "completed"].includes(campaign.status), "Active campaign not found", 404);
  return campaign;
}
async function snapshot(id: string, ctx: CatalogContext) {
  let campaign = await loadCampaign(id, ctx);
  if (campaign.rotationRunToken && (!campaign.rotationRunExpiresAt || campaign.rotationRunExpiresAt <= new Date())) {
    await releaseRotationRun(id, campaign.rotationRunToken);
    campaign = await loadCampaign(id, ctx);
  }
  await reconcileMissingRotationSlots(id);
  const slots = await db.select().from(campaignRotationSlots).where(eq(campaignRotationSlots.campaignId, id)).orderBy(campaignRotationSlots.date, campaignRotationSlots.socialAccountId);
  const postIds = slots.flatMap(s => s.postId ? [s.postId] : []);
  const posts = postIds.length ? await db.select({
    id: generatedPosts.id, scheduledDate: generatedPosts.scheduledDate, status: generatedPosts.status,
  }).from(generatedPosts).where(and(
    inArray(generatedPosts.id, postIds), eq(generatedPosts.campaignId, id), eq(generatedPosts.tenantDomain, ctx.tenantDomain),
  )) : [];
  const byId = new Map(posts.map(p => [p.id, p]));
  return {
    plan: campaign.rotationPlan,
    slots: slots.map(slot => ({ ...slot, postScheduledDate: slot.postId ? byId.get(slot.postId)?.scheduledDate ?? null : null })),
    running: !!campaign.rotationRunToken, progress: rotationRunProgress(campaign.rotationRunToken),
  };
}
async function savePlan(id: string, ctx: CatalogContext, plan: RotationPlan) {
  await db.transaction(async tx => {
    const [campaign] = await tx.select().from(campaigns).where(and(eq(campaigns.id, id), catalogScope(campaigns, ctx))).for("update");
    catalogAssert(campaign && !["completed", "deleted", "archived"].includes(campaign.status), "Campaign not available", 404);
    catalogAssert(!campaign.rotationRunToken, "Cancel generation before changing the plan", 409);
    const [post] = await tx.select({ id: generatedPosts.id }).from(generatedPosts).where(eq(generatedPosts.campaignId, id)).limit(1);
    catalogAssert(!post, "A rotation can only be defined or reshuffled before this campaign has posts. Create a new campaign to change a generated plan.", 409);
    const assets = await tx.select().from(contentAssets).where(and(catalogScope(contentAssets, ctx), inArray(contentAssets.id, plan.assetIds))).for("share");
    catalogAssert(assets.length === plan.assetIds.length && assets.every(a => a.status !== "archived" && a.url && a.leadImageUrl), "Every selected item must be active, in this market, and have a landing-page URL and image");
    const accounts = await tx.select().from(socialAccounts).where(and(catalogScope(socialAccounts, ctx), inArray(socialAccounts.id, plan.accountIds))).for("share");
    catalogAssert(accounts.length === plan.accountIds.length && accounts.every(a => a.status === "active" && ["linkedin", "twitter", "instagram", "facebook"].includes(a.platform)), "Select active publishing accounts in this market");
    await tx.delete(campaignRotationSlots).where(eq(campaignRotationSlots.campaignId, id));
    await tx.delete(campaignAssets).where(eq(campaignAssets.campaignId, id));
    await tx.insert(campaignAssets).values(plan.assetIds.map((assetId, sortOrder) => ({ campaignId: id, assetId, sortOrder })));
    await tx.delete(campaignSocialAccounts).where(eq(campaignSocialAccounts.campaignId, id));
    await tx.insert(campaignSocialAccounts).values(plan.accountIds.map(socialAccountId => ({ campaignId: id, socialAccountId, autoPublish: false })));
    // Chunk inserts to stay comfortably below PostgreSQL's parameter budget.
    const slots = plan.days.flatMap(day => plan.accountIds.map(socialAccountId => ({
      id: randomUUID(), campaignId: id, planId: plan.id, date: day.date, assetId: day.assetId, socialAccountId, scheduledAt: new Date(day.scheduledAt),
    })));
    for (let i = 0; i < slots.length; i += 200) await tx.insert(campaignRotationSlots).values(slots.slice(i, i + 200));
    await tx.update(campaigns).set({
      rotationPlan: plan, briefOnlyMode: true, startDate: new Date(plan.days[0].scheduledAt),
      endDate: new Date(plan.days[plan.days.length - 1].scheduledAt), numberOfDays: plan.numberOfDays,
      includeSaturday: plan.includeSaturday, includeSunday: plan.includeSunday, updatedAt: new Date(),
    }).where(eq(campaigns.id, id));
  });
}
export function registerRotationRoutes(app: Express, guard: CatalogGuard) {
  // Review and commit use the same calculation. The commit locks and compares
  // the reviewed state so approvals, publishing claims and retries cannot race it.
  for (const preview of [true, false]) {
    app.post(`/api/campaigns/:id/rotation/${preview ? "schedule-preview" : "schedule"}`, async (req, res) => {
      if (!await guard(req, res, "campaigns")) return;
      try {
        const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
        const input = rotationScheduleInput.parse(req.body);
        const result = await db.transaction(async tx => {
          const [campaign] = await tx.select().from(campaigns).where(and(eq(campaigns.id, req.params.id), catalogScope(campaigns, ctx))).for("update");
          catalogAssert(campaign && !["completed", "deleted", "archived"].includes(campaign.status), "Active campaign not found", 404);
          catalogAssert(campaign.rotationPlan && !campaign.rotationRunToken, "Finish or cancel generation before scheduling dates", 409);
          const plan = campaign.rotationPlan!;
          const slots = await tx.select().from(campaignRotationSlots).where(and(eq(campaignRotationSlots.campaignId, campaign.id), eq(campaignRotationSlots.planId, plan.id))).for("update");
          const ids = slots.flatMap(s => s.postId ? [s.postId] : []);
          const posts = ids.length ? await tx.select().from(generatedPosts).where(and(
            inArray(generatedPosts.id, ids), eq(generatedPosts.campaignId, campaign.id), eq(generatedPosts.tenantDomain, ctx.tenantDomain),
          )).for("update") : [];
          const reviewed = previewRotationSchedule(plan, slots, posts, input);
          if (preview) return reviewed;
          catalogAssert(typeof req.body.fingerprint === "string" && req.body.fingerprint === reviewed.fingerprint, "The rotation changed after preview. Review the dates again before applying.", 409);
          // A new plan identity avoids transient uniqueness collisions when a
          // date moves onto another slot's old date. Post IDs/copy stay intact.
          const nextPlanId = input.startDate ? randomUUID() : plan.id;
          if (input.startDate) {
            const dayMap = new Map(plan.days.map((d, i) => [d.date, reviewed.days[i]]));
            for (const slot of slots) {
              const day = dayMap.get(slot.date);
              catalogAssert(day, "Saved rotation date not found", 409);
              await tx.update(campaignRotationSlots).set({
                planId: nextPlanId, date: day!.date, scheduledAt: new Date(day!.scheduledAt),
              }).where(eq(campaignRotationSlots.id, slot.id));
            }
          }
          for (const row of reviewed.rows) {
            await tx.update(generatedPosts).set({
              scheduledDate: new Date(row.scheduledAt), exactSchedule: true,
              // Setting dates never authorizes Orbit's automatic publisher.
              deliveryMode: "csv", updatedAt: new Date(),
            }).where(eq(generatedPosts.id, row.postId));
          }
          await tx.update(campaigns).set({
            rotationPlan: {
              ...plan, id: nextPlanId, days: reviewed.days, confirmed: true,
              startDate: input.startDate ?? plan.startDate, postingTime: reviewed.postingTime, timeZone: reviewed.timeZone,
            },
            ...(input.startDate ? { startDate: new Date(reviewed.days[0].scheduledAt), endDate: new Date(reviewed.days.at(-1)!.scheduledAt) } : {}),
            updatedAt: new Date(),
          }).where(eq(campaigns.id, campaign.id));
          return { scheduledCount: reviewed.rows.length, missing: reviewed.missing };
        });
        res.json(result);
      } catch (error) { catalogError(res, error); }
    });
  }
  app.get("/api/campaigns/:id/rotation", async (req, res) => {
    if (!await guard(req, res, "campaigns")) return;
    try { res.json(await snapshot(req.params.id, await getRequestContext(req))); } catch (error) { catalogError(res, error); }
  });
  app.post("/api/campaigns/:id/rotation", async (req, res) => {
    if (!await guard(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      await loadCampaign(req.params.id, ctx);
      await savePlan(req.params.id, ctx, buildRotation(rotationInputSchema.parse(req.body), randomUUID(), randomUUID()));
      res.json(await snapshot(req.params.id, ctx));
    } catch (error) { catalogError(res, error); }
  });
  app.post("/api/campaigns/:id/rotation/reshuffle", async (req, res) => {
    if (!await guard(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      const campaign = await loadCampaign(req.params.id, ctx);
      catalogAssert(campaign.rotationPlan, "No rotation plan exists");
      await savePlan(req.params.id, ctx, buildRotation(campaign.rotationPlan, randomUUID(), randomUUID()));
      res.json(await snapshot(req.params.id, ctx));
    } catch (error) { catalogError(res, error); }
  });
  app.post("/api/campaigns/:id/rotation/generate", async (req, res) => {
    if (!await guard(req, res, "campaigns")) return;
    if (!await guard(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      if (!await guardManualAction(req, res, "aiPostGen")) return;
      await snapshot(req.params.id, ctx);
      const token = randomUUID();
      const claimed = await db.update(campaigns).set({ rotationRunToken: token, rotationRunExpiresAt: new Date(Date.now() + rotationTiming.leaseMs) })
        .where(and(eq(campaigns.id, req.params.id), catalogScope(campaigns, ctx), isNull(campaigns.rotationRunToken), isNotNull(campaigns.rotationPlan))).returning();
      catalogAssert(claimed.length, "A rotation batch is already running or no plan exists", 409);
      // One click fills the whole plan: chunks chain under this claim until every open slot is attempted.
      void enqueueRotationChunk(req.params.id, ctx.tenantDomain, ctx.marketId, token, {
        // Same opt-in Orbit tracked links (UTM-tagged redirects) as campaign post generation.
        trackLinks: req.body?.trackLinks === true, userId: ctx.userId,
        redirectBase: { protocol: req.protocol, host: req.get("host") || undefined },
      });
      res.status(202).json(await snapshot(req.params.id, ctx));
    } catch (error) { catalogError(res, error); }
  });
  app.post("/api/campaigns/:id/rotation/cancel", async (req, res) => {
    if (!await guard(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      const campaign = await loadCampaign(req.params.id, ctx);
      if (campaign.rotationRunToken) await releaseRotationRun(campaign.id, campaign.rotationRunToken);
      res.json(await snapshot(campaign.id, ctx));
    } catch (error) { catalogError(res, error); }
  });
  app.post("/api/campaigns/:id/rotation/confirm", async (req, res) => {
    if (!await guard(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      await loadCampaign(req.params.id, ctx);
      await db.transaction(async tx => {
        const [campaign] = await tx.select().from(campaigns).where(and(eq(campaigns.id, req.params.id), catalogScope(campaigns, ctx))).for("update");
        const plan = campaign?.rotationPlan;
        catalogAssert(plan && !campaign.rotationRunToken, "Finish generation before confirming planned dates", 409);
        if (plan.confirmed) return;
        const slots = await tx.select().from(campaignRotationSlots).where(and(eq(campaignRotationSlots.campaignId, campaign.id), eq(campaignRotationSlots.planId, plan.id))).for("update");
        catalogAssert(slots.length === plan.days.length * plan.accountIds.length && slots.every(s => s.status === "generated" && s.postId), "Generate every planned draft before confirming dates", 409);
        const posts = await tx.select().from(generatedPosts).where(inArray(generatedPosts.id, slots.map(s => s.postId!))).for("update");
        catalogAssert(posts.length === slots.length && posts.every(p => p.status === "draft" && !p.scheduledDate && !p.publishedAt && !p.publishClaimToken && !p.publishAttemptCount), "Already scheduled, delivered, approved, attempted or claimed posts are protected. Review those posts before confirming.", 409);
        for (const slot of slots) {
          catalogAssert(slot.scheduledAt > new Date(), "Planned dates must still be in the future. Create a new campaign if this plan has expired.");
          await tx.update(generatedPosts).set({ scheduledDate: slot.scheduledAt, exactSchedule: true, updatedAt: new Date() }).where(eq(generatedPosts.id, slot.postId!));
        }
        await tx.update(campaigns).set({ rotationPlan: { ...plan, confirmed: true }, updatedAt: new Date() }).where(eq(campaigns.id, campaign.id));
      });
      res.json(await snapshot(req.params.id, ctx));
    } catch (error) { catalogError(res, error); }
  });
}
