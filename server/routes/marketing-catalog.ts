import type { Express, Request, Response } from "express";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { randomUUID } from "crypto";
import { z } from "zod";
import { db } from "../db";
import { getRequestContext } from "../context";
import { catalogImports, catalogImportRows, contentAssets, contentTopicTags, campaigns, campaignRotationSlots, companyProfiles } from "@shared/schema";
import { detectSeoTitleSuffix } from "@shared/seo-title-suffix";
import { canonicalCatalogUrl, changeTopics, normalizeTopics, topicListSchema } from "@shared/catalog";
import { extractContentFromUrl } from "../services/content-extraction";
import { enqueue } from "../services/job-queue";
import { guardManualAction } from "./helpers";
import { registerRotationRoutes } from "./marketing-rotation";

export type CatalogGuard = (req: Request, res: Response, feature: string) => Promise<boolean>;
export type CatalogContext = Awaited<ReturnType<typeof getRequestContext>>;
export function catalogScope(table: { tenantDomain: any; marketId: any }, ctx: CatalogContext) {
  return and(eq(table.tenantDomain, ctx.tenantDomain), eq(table.marketId, ctx.marketId));
}
export function requireCatalogWrite(ctx: CatalogContext) {
  if (!["Analyst", "Domain Admin", "Global Admin"].includes(ctx.userRole)) throw Object.assign(new Error("Content-authoring permission is required"), { status: 403 });
}
export function catalogError(res: Response, error: any) {
  const status = error instanceof z.ZodError ? 400 : error.status || 400;
  if (status >= 500) console.error("[Catalog]", error);
  res.status(status).json({ error: error instanceof z.ZodError ? error.issues.map(i => i.message).join("; ") : error.message || "Catalog request failed" });
}
export function catalogAssert(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw Object.assign(new Error(message), { status });
}
function equivalent(a: string | null, b: string) {
  try { return !!a && canonicalCatalogUrl(a) === b; } catch { return false; }
}
async function importSnapshot(id: string, ctx: CatalogContext) {
  const [job] = await db.select().from(catalogImports).where(and(eq(catalogImports.id, id), catalogScope(catalogImports, ctx)));
  catalogAssert(job, "Import not found", 404);
  // Recover work interrupted by a server restart. A late extractor cannot overwrite a retried row.
  await db.update(catalogImportRows).set({ status: "failed", error: "Extraction was interrupted. Retry this page.", updatedAt: new Date() })
    .where(and(eq(catalogImportRows.importId, id), inArray(catalogImportRows.status, ["pending", "extracting"]), sql`${catalogImportRows.updatedAt} < now() - interval '15 minutes'`));
  const rows = await db.select().from(catalogImportRows).where(eq(catalogImportRows.importId, id)).orderBy(catalogImportRows.id);
  return { ...job, rows: rows.map(({ data, ...row }) => ({ ...row, ...data, existingAssetId: row.status === "duplicate" ? row.assetId : undefined })) };
}
async function extractRow(id: string, importId: string, ctx: CatalogContext, signal?: AbortSignal) {
  const [row] = await db.update(catalogImportRows).set({ status: "extracting", updatedAt: new Date() })
    .where(and(eq(catalogImportRows.id, id), eq(catalogImportRows.importId, importId), eq(catalogImportRows.status, "pending"))).returning();
  if (!row || signal?.aborted) return;
  const ownership = and(eq(catalogImportRows.id, id), eq(catalogImportRows.status, "extracting"), eq(catalogImportRows.updatedAt, row.updatedAt));
  try {
    const assets = await db.select({ id: contentAssets.id, url: contentAssets.url }).from(contentAssets).where(catalogScope(contentAssets, ctx));
    const existing = assets.find(a => equivalent(a.url, row.canonicalUrl));
    if (existing) {
      await db.update(catalogImportRows).set({ status: "duplicate", assetId: existing.id, error: "Already in this library; the saved asset was not changed." }).where(ownership);
      return;
    }
    const result = await extractContentFromUrl(row.url, undefined, { artwork: true, skipSummary: true });
    if (signal?.aborted) throw new Error("Extraction timed out. Retry this page.");
    catalogAssert(!result.extractionWarning, "Page-specific content could not be extracted. Retry or use the existing manual asset form.");
    await db.update(catalogImportRows).set({
      status: "ready", error: null, data: {
        title: result.title, description: result.description, content: result.content, leadImageUrl: result.leadImageUrl,
        imageWarning: "Verify this is the right image for this page, not a site logo or generic social image.",
      }, updatedAt: new Date(),
    }).where(ownership);
  } catch (err: any) {
    await db.update(catalogImportRows).set({ status: "failed", error: err.message, updatedAt: new Date() }).where(ownership);
  }
}
function queueRows(importId: string, rowIds: string[], ctx: CatalogContext) {
  // Each URL has its own bounded queue job, no whole-import automatic retries.
  for (const rowId of rowIds) void enqueue("crawl", "Extract catalog page", (signal?: AbortSignal) => extractRow(rowId, importId, ctx, signal),
    { timeoutMs: 120000, maxRetries: 0, ctx: { tenantDomain: ctx.tenantDomain, targetId: importId } }).catch(async () => {
      await db.update(catalogImportRows).set({ status: "failed", error: "Extraction interrupted. Retry this page.", updatedAt: new Date() })
        .where(and(eq(catalogImportRows.id, rowId), inArray(catalogImportRows.status, ["pending", "extracting"])));
    });
}

export function registerCatalogRoutes(app: Express, guard: CatalogGuard) {
  // Registered ahead of existing routes so all generic calendar/composer date
  // writers honor the saved rotation, not just the new UI.
  app.use(async (req, res, next) => {
    if (!["POST", "PATCH", "DELETE"].includes(req.method)) return next();
    const campaignMatch = req.path.match(/^\/api\/campaigns\/([^/]+)(?:\/(.*))?$/);
    const postMatch = req.path.match(/^\/api\/(?:generated-posts\/([^/]+)|campaigns\/[^/]+\/generated-posts\/([^/]+)|marketing-calendar\/items\/social\/([^/]+))$/);
    const body = req.body ?? {};
    const isBulkDates = req.path === "/api/marketing-calendar/bulk" && body.action === "schedule";
    const isBulkReassign = req.path === "/api/generated-posts/bulk-reassign-account";
    if (!campaignMatch && !postMatch && !isBulkDates && !isBulkReassign) return next();
    if (campaignMatch?.[2]?.startsWith("rotation")) return next();
    try {
      if (!req.session.userId) return next();
      const ctx = await getRequestContext(req);
      if (campaignMatch) {
        const [campaign] = await db.select({ plan: campaigns.rotationPlan }).from(campaigns).where(and(eq(campaigns.id, campaignMatch[1]), catalogScope(campaigns, ctx)));
        if (campaign?.plan) {
          const suffix = campaignMatch[2] || "";
          const changeSetup = /^(assets(?:\/|$)|social-accounts$)/.test(suffix) || (/^social-accounts\//.test(suffix) && req.method === "DELETE") || (!suffix && ["startDate", "endDate", "numberOfDays", "includeSaturday", "includeSunday"].some(key => key in body));
          if (changeSetup || ["generate-posts", "create-posts", "generated-posts/schedule-reexport"].includes(suffix)) {
            return res.status(409).json({ error: "This campaign uses a saved daily rotation. Review or regenerate its rotation plan instead of changing it with the generic scheduler." });
          }
        }
      }
      const changesSlot = ["scheduledDate", "scheduledAt", "date", "socialAccountId", "campaignId", "exactSchedule"].some(key => key in body);
      const ids = postMatch ? [postMatch[1] || postMatch[2] || postMatch[3]]
        : isBulkDates ? (Array.isArray(body.items) ? body.items.filter((i: any) => i.type === "social").map((i: any) => i.id) : [])
        : isBulkReassign ? (body.postIds || []) : [];
      if ((changesSlot || isBulkDates || isBulkReassign) && Array.isArray(ids) && ids.length) {
        const [slot] = await db.select({ id: campaignRotationSlots.id }).from(campaignRotationSlots)
          .innerJoin(campaigns, eq(campaigns.id, campaignRotationSlots.campaignId))
          .where(and(catalogScope(campaigns, ctx), inArray(campaignRotationSlots.postId, ids))).limit(1);
        if (slot) return res.status(409).json({ error: "These drafts belong to a saved rotation. Confirm planned dates from the rotation preview; generic scheduling or reassignment cannot change them." });
      }
      next();
    } catch (error) { catalogError(res, error); }
  });
  registerRotationRoutes(app, guard);
  app.get("/api/content-topic-tags", async (req, res) => {
    if (!await guard(req, res, "contentLibrary")) return;
    try {
      const ctx = await getRequestContext(req);
      const [saved, assets] = await Promise.all([
        db.select().from(contentTopicTags).where(catalogScope(contentTopicTags, ctx)),
        db.select({ tags: contentAssets.tags }).from(contentAssets).where(catalogScope(contentAssets, ctx)),
      ]);
      const tags = new Map<string, string>();
      for (const value of [...saved.map(t => t.name), ...assets.flatMap(a => a.tags?.topics ?? [])]) {
        try { const [name] = normalizeTopics([value]); if (name && !tags.has(name.toLowerCase())) tags.set(name.toLowerCase(), name); } catch { /* old malformed tag */ }
      }
      res.json([...tags.values()].sort((a, b) => a.localeCompare(b)));
    } catch (error) { catalogError(res, error); }
  });
  app.post("/api/content-topic-tags", async (req, res) => {
    if (!await guard(req, res, "contentLibrary")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      const [name] = normalizeTopics([req.body.name]);
      catalogAssert(name, "Tag name is required");
      const [row] = await db.insert(contentTopicTags).values({ tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, name, normalizedName: name.toLowerCase() })
        .onConflictDoUpdate({ target: [contentTopicTags.tenantDomain, contentTopicTags.marketId, contentTopicTags.normalizedName], set: { normalizedName: name.toLowerCase() } }).returning();
      res.json({ name: row.name });
    } catch (error) { catalogError(res, error); }
  });
  app.post("/api/content-assets/bulk-topics", async (req, res) => {
    if (!await guard(req, res, "contentLibrary")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      const body = z.object({ assetIds: z.array(z.string()).min(1).max(1000), add: topicListSchema, remove: topicListSchema }).parse(req.body);
      const ids = [...new Set(body.assetIds)];
      const updated = await db.transaction(async tx => {
        const rows = await tx.select().from(contentAssets).where(and(catalogScope(contentAssets, ctx), inArray(contentAssets.id, ids))).for("update");
        catalogAssert(rows.length === ids.length, "One or more assets are outside the active library", 404);
        for (const row of rows) await tx.update(contentAssets).set({ tags: changeTopics(row.tags, body.add, body.remove), updatedAt: new Date() }).where(eq(contentAssets.id, row.id));
        return rows.length;
      });
      res.json({ updated });
    } catch (error) { catalogError(res, error); }
  });
  // Titles imported with website SEO endings ("… | The Synozur Alliance").
  // Listing is read-only; clipping only accepts the exact clip Orbit would
  // suggest for the asset's current title, so a stale list can't overwrite
  // a title someone has since edited.
  async function titleSuffixCandidates(ctx: CatalogContext) {
    const [profile] = await db.select({ companyName: companyProfiles.companyName }).from(companyProfiles)
      .where(catalogScope(companyProfiles, ctx)).limit(1);
    const rows = await db.select({ id: contentAssets.id, title: contentAssets.title, url: contentAssets.url, status: contentAssets.status })
      .from(contentAssets).where(and(catalogScope(contentAssets, ctx), ne(contentAssets.status, "deleted")));
    return rows.flatMap(row => {
      const found = detectSeoTitleSuffix(row.title, { url: row.url, brandNames: [profile?.companyName] });
      return found ? [{ id: row.id, title: row.title, status: row.status, clipped: found.clipped, suffix: found.suffix.trim() }] : [];
    });
  }
  app.get("/api/content-assets/title-suffixes", async (req, res) => {
    if (!await guard(req, res, "contentLibrary")) return;
    try {
      const items = await titleSuffixCandidates(await getRequestContext(req));
      items.sort((a, b) => (a.status === b.status ? a.title.localeCompare(b.title) : a.status === "active" ? -1 : 1));
      res.json({ items });
    } catch (error) { catalogError(res, error); }
  });
  app.post("/api/content-assets/clip-titles", async (req, res) => {
    if (!await guard(req, res, "contentLibrary")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      const body = z.object({ items: z.array(z.object({ id: z.string(), title: z.string() })).min(1).max(1000) }).parse(req.body);
      const expected = new Map((await titleSuffixCandidates(ctx)).map(c => [c.id, c]));
      let updated = 0;
      let skipped = 0;
      await db.transaction(async tx => {
        for (const item of body.items) {
          const candidate = expected.get(item.id);
          if (!candidate || candidate.clipped !== item.title) { skipped++; continue; }
          const rows = await tx.update(contentAssets).set({ title: candidate.clipped, updatedAt: new Date() })
            .where(and(catalogScope(contentAssets, ctx), eq(contentAssets.id, item.id), eq(contentAssets.title, candidate.title)))
            .returning({ id: contentAssets.id });
          if (rows.length) updated++; else skipped++;
        }
      });
      res.json({ updated, skipped });
    } catch (error) { catalogError(res, error); }
  });
  app.post("/api/catalog-imports", async (req, res) => {
    if (!await guard(req, res, "contentLibrary")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      if (!await guardManualAction(req, res, "manualCrawl")) return;
      const { urls } = z.object({ urls: z.array(z.string().trim().min(1).max(4096)).min(1).max(100) }).parse(req.body);
      const unique = new Map<string, string>();
      urls.forEach(url => unique.set(canonicalCatalogUrl(url), url));
      const id = randomUUID();
      const rowIds = await db.transaction(async tx => {
        await tx.insert(catalogImports).values({ id, tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, createdBy: ctx.userId });
        const rows = await tx.insert(catalogImportRows).values([...unique].map(([canonicalUrl, url]) => ({ id: randomUUID(), importId: id, url, canonicalUrl }))).returning();
        return rows.map(r => r.id);
      });
      queueRows(id, rowIds, ctx);
      res.status(202).json(await importSnapshot(id, ctx));
    } catch (error) { catalogError(res, error); }
  });
  app.get("/api/catalog-imports/:id", async (req, res) => {
    if (!await guard(req, res, "contentLibrary")) return;
    try { res.json(await importSnapshot(req.params.id, await getRequestContext(req))); } catch (error) { catalogError(res, error); }
  });
  app.post("/api/catalog-imports/:id/retry", async (req, res) => {
    if (!await guard(req, res, "contentLibrary")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      if (!await guardManualAction(req, res, "manualCrawl")) return;
      await importSnapshot(req.params.id, ctx);
      const ids = z.array(z.string()).min(1).max(100).parse(req.body.rowIds);
      const rows = await db.update(catalogImportRows).set({ status: "pending", error: null, updatedAt: new Date() })
        .where(and(eq(catalogImportRows.importId, req.params.id), inArray(catalogImportRows.id, ids), eq(catalogImportRows.status, "failed"))).returning();
      queueRows(req.params.id, rows.map(r => r.id), ctx);
      res.status(202).json(await importSnapshot(req.params.id, ctx));
    } catch (error) { catalogError(res, error); }
  });
  app.post("/api/catalog-imports/:id/import", async (req, res) => {
    if (!await guard(req, res, "contentLibrary")) return;
    try {
      const ctx = await getRequestContext(req); requireCatalogWrite(ctx);
      await importSnapshot(req.params.id, ctx);
      const body = z.object({
        sharedTopics: topicListSchema.default([]),
        rows: z.array(z.object({
          id: z.string(), title: z.string().trim().min(1).max(1000), description: z.string().max(20000).default(""),
          content: z.string().max(100000).optional(), leadImageUrl: z.string().url().max(4096), topics: topicListSchema.default([]), imageConfirmed: z.literal(true),
        })).min(1).max(100),
      }).parse(req.body);
      for (const row of body.rows) catalogAssert(["http:", "https:"].includes(new URL(row.leadImageUrl).protocol), "Image must be a public image URL");
      await db.transaction(async tx => {
        // Serialize all catalog imports and ordinary URL writes in this scope.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`catalog:${ctx.tenantDomain}:${ctx.marketId}`}))`);
        const existing = await tx.select({ id: contentAssets.id, url: contentAssets.url }).from(contentAssets).where(catalogScope(contentAssets, ctx));
        for (const edit of body.rows) {
          const [row] = await tx.select().from(catalogImportRows).where(and(eq(catalogImportRows.id, edit.id), eq(catalogImportRows.importId, req.params.id))).for("update");
          catalogAssert(row, "Import row not found", 404);
          if (["imported", "duplicate"].includes(row.status)) continue;
          catalogAssert(row.status === "ready", "Only successfully extracted and reviewed rows can be imported");
          const duplicate = existing.find(a => equivalent(a.url, row.canonicalUrl));
          if (duplicate) {
            await tx.update(catalogImportRows).set({ status: "duplicate", assetId: duplicate.id }).where(eq(catalogImportRows.id, row.id));
            continue;
          }
          const [asset] = await tx.insert(contentAssets).values({
            id: randomUUID(), tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, createdBy: ctx.userId,
            title: edit.title, description: edit.description, content: edit.content ?? row.data?.content,
            leadImageUrl: edit.leadImageUrl, url: row.url, assetType: "landing_page", extractionStatus: "extracted",
            tags: { topics: normalizeTopics([...body.sharedTopics, ...edit.topics]) },
          }).returning();
          existing.push({ id: asset.id, url: asset.url });
          await tx.update(catalogImportRows).set({ status: "imported", assetId: asset.id, updatedAt: new Date() }).where(eq(catalogImportRows.id, row.id));
        }
      });
      res.json(await importSnapshot(req.params.id, ctx));
    } catch (error) { catalogError(res, error); }
  });
}
