import type { Express, Request, Response } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { marketingSegments } from "@shared/schema";
import { getRequestContext } from "../context";
import { storage } from "../storage";
import { checkFeatureAccessAsync } from "../services/plan-policy";
import { browseHubspotSegments, canonicalHubspotListId } from "../services/hubspot-list-reader";
import { createHubspotAudienceImport, getHubspotAudienceImport, listHubspotAudienceImports, retryHubspotAudienceImport } from "../services/hubspot-audience-import-service";
import { randomUUID } from "node:crypto";

const inputSchema = z.object({
  listId: z.string().regex(/^v3:\d+$/), mode: z.enum(["mirror", "copy"]),
  requestKey: z.string().uuid(), name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
}).strict().refine(value => value.mode !== "copy" || !!value.name, { message: "Name your editable Orbit audience." });

async function guard(req: Request, res: Response, write = false) {
  if (!req.session?.userId) { res.status(401).json({ error: "Not authenticated" }); return null; }
  const ctx = await getRequestContext(req);
  const user = await storage.getUser(req.session.userId);
  if (write && !["Domain Admin", "Global Admin"].includes(user?.role || "")) {
    res.status(403).json({ error: "Domain Admin access required to import or re-sync audiences." }); return null;
  }
  const tenant = await storage.getTenantByDomain(ctx.tenantDomain);
  for (const feature of ["marketingContacts", "hubspotIntegration"]) {
    const gate = await checkFeatureAccessAsync(tenant?.plan || "free", feature);
    if (!gate.allowed) { res.status(403).json({ error: gate.reason, upgradeRequired: gate.upgradeRequired }); return null; }
  }
  return ctx;
}
function fail(res: Response, err: any) {
  res.status(err.status || 502).json({ error: err.message || "Could not import this HubSpot segment. Check Settings → Connections and retry." });
}
function publicJob(job: Awaited<ReturnType<typeof getHubspotAudienceImport>>) {
  const { claimToken, leaseUntil, requestKey, createdBy, ...safe } = job;
  return safe;
}

export function registerHubspotAudienceImportRoutes(app: Express) {
  app.get("/api/marketing-segments/hubspot/sources", async (req, res) => {
    try {
      const ctx = await guard(req, res); if (!ctx) return;
      if (!await storage.getHubspotConnection(ctx.tenantDomain)) return res.json({ connected: false, lists: [] });
      res.json({ connected: true, lists: await browseHubspotSegments(ctx.tenantDomain) });
    } catch (err) { fail(res, err); }
  });
  app.get("/api/marketing-segments/hubspot/imports", async (req, res) => {
    try {
      const ctx = await guard(req, res); if (!ctx) return;
      res.json((await listHubspotAudienceImports(ctx.tenantDomain)).map(publicJob));
    } catch (err) { fail(res, err); }
  });
  app.post("/api/marketing-segments/hubspot/imports", async (req, res) => {
    try {
      const ctx = await guard(req, res, true); if (!ctx) return;
      const parsed = inputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Choose a source, import mode and request key." });
      const job = await createHubspotAudienceImport({ ...parsed.data, tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId || null, createdBy: req.session.userId! });
      res.status(202).json(publicJob(job));
    } catch (err) { fail(res, err); }
  });
  app.get("/api/marketing-segments/hubspot/imports/:id", async (req, res) => {
    try {
      const ctx = await guard(req, res); if (!ctx) return;
      res.json(publicJob(await getHubspotAudienceImport(ctx.tenantDomain, req.params.id)));
    } catch (err) { fail(res, err); }
  });
  app.post("/api/marketing-segments/hubspot/imports/:id/retry", async (req, res) => {
    try {
      const ctx = await guard(req, res, true); if (!ctx) return;
      res.status(202).json(publicJob(await retryHubspotAudienceImport(ctx.tenantDomain, req.params.id)));
    } catch (err) { fail(res, err); }
  });
  app.post("/api/marketing-segments/:id/hubspot-import", async (req, res) => {
    try {
      const ctx = await guard(req, res, true); if (!ctx) return;
      const [segment] = await db.select().from(marketingSegments).where(and(
        eq(marketingSegments.id, req.params.id), eq(marketingSegments.tenantDomain, ctx.tenantDomain)));
      if (!segment) return res.status(404).json({ error: "Audience not found." });
      if (segment.source !== "hubspot_list" || !segment.hubspotListId) return res.status(409).json({ error: "Only HubSpot mirrors can be re-synced." });
      res.status(202).json(publicJob(await createHubspotAudienceImport({
        tenantDomain: ctx.tenantDomain, marketId: ctx.marketId || null, createdBy: req.session.userId!,
        listId: await canonicalHubspotListId(ctx.tenantDomain, segment.hubspotListId),
        mode: "mirror", requestKey: randomUUID(), segmentId: segment.id,
      })));
    } catch (err) { fail(res, err); }
  });
}
