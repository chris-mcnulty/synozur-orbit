import { INSTAGRAM_EDITORIAL_GUIDE, socialCaptionForDelivery } from "../services/social-editorial-policy";
import { unusedSocialPostsWhere } from "../services/unused-social-posts";
import { deleteSocialPost, POST_DELETE_PUBLISH_CONFLICT } from "../services/delete-social-post";
import { writingPerspectiveSelectionSchema, writingPerspectiveInstruction, type WritingPerspectiveSelection } from "@shared/writing-perspective";
import { resolveTenantWritingPerspective } from "../services/writing-perspective";
import { buildSystemPrompt, fetchVoiceProfile } from "../services/voice-service";
import { mergeSocialEditorialSettings } from "@shared/social-editorial-guidance";
/**
 * Saturn Marketing Integration Routes
 *
 * Provides API endpoints for:
 *  - Content Library (content assets, categories, product tags)
 *  - Brand Library (brand assets, brand asset categories)
 *  - Social Accounts
 *  - Campaigns (+ campaign assets, campaign social accounts)
 *  - AI Post Generation (async, via job queue)
 *  - AI Email Generation
 *  - Extension API (Saturn Capture → content library)
 *
 * All routes are Enterprise-gated via checkFeatureAccessAsync().
 * All data is scoped to tenantDomain + marketId from the request context.
 */

import type { Express, Request, Response } from "express";
import { db } from "../db";
import { eq, and, desc, inArray, notInArray, sql, ne, ilike, or, isNull, isNotNull, count, countDistinct } from "drizzle-orm";
import { parsePaginationParams, buildPaginatedEnvelope, toContainsPattern } from "../utils/pagination";
import { randomUUID } from "crypto";
import { syncEventVisualAsset, archiveEventAssetSelections, eventAssetFilter, eventNamesForAssets } from "../services/event-visual-assets";
import { withEventAssetTag } from "@shared/event-asset-tags";
import {
  contentAssets,
  conferences,
  tenants,
  contentAssetCategories,
  contentAssetProductTags,
  contentAssetSolutionAreas,
  contentBriefs,
  brandAssets,
  brandAssetCategories,
  brandAssetProductTags,
  brandAssetSolutionAreas,
  marketingProductTags,
  tenantFonts,
  solutionAreas,
  socialAccounts,
  campaigns,
  campaignAssets,
  campaignBrandAssets,
  campaignSocialAccounts,
  campaignSolutionAreas,
  CAMPAIGN_TYPES,
  type CampaignType,
  generatedPosts,
  generatedEmails,
  emailBlockTemplates,
  scheduledJobRuns,
  products,
  companyProfiles,
  DEFAULT_CONTENT_CATEGORIES,
  DEFAULT_BRAND_ASSET_CATEGORIES,
  CONTENT_ASSET_TYPES,
  type ContentAssetType,
  type InsertContentAsset,
  type InsertContentAssetCategory,
  type InsertBrandAsset,
  type InsertBrandAssetCategory,
  type InsertMarketingProductTag,
  type InsertSolutionArea,
  type InsertSocialAccount,
  type InsertCampaign,
  type InsertCampaignAsset,
  type InsertCampaignSocialAccount,
  type InsertGeneratedPost,
  type InsertGeneratedEmail,
  personas,
  markets,
  suggestedContentAssets,
  socialAccountVoiceProfiles,
  longFormRecommendations,
  groundingDocuments,
  globalGroundingDocuments,
  marketingLinks,
  MESSAGING_FRAMEWORK_GLOBAL_CATEGORIES,
  VOICE_PERSON_OPTIONS,
  VOICE_AUTHOR_PERSPECTIVES,
  VOICE_EMOJI_POLICIES,
  VOICE_HASHTAG_POLICIES,
  type InsertPersona,
  type InsertSocialAccountVoiceProfile,
  type VoiceFrameworkRef,
  type VoiceSampleSnippet,
  type VoiceToneAttributes,
} from "@shared/schema";
import { getRequestContext } from "../context";
import { checkFeatureAccessAsync } from "../services/plan-policy";
import { storage, type ContextFilter } from "../storage";
import { completeForFeature } from "../services/ai-provider";
import { extractContentFromUrl, generateContentSummary, loadGroundingContext } from "../services/content-extraction";
import { refreshCampaignSourceAssets } from "../services/campaign-source-refresh";
import { socialGenerationErrorMessage } from "@shared/social-generation-error";
import { loadStrategicContext, formatStrategicContextForPrompt, formatPersonaContextForPrompt, formatFoundingSignalsForPrompt } from "../services/strategic-context";
import { loadCampaignGenerationSupplementalContext } from "../services/campaign-generation-context";
import { captureFoundingSignals } from "../services/founding-signals";
import { wrapOutboundLinksInText, slugifyForUtm } from "../services/marketing-links-helpers";
import { buildAssetLinkRules, repairAssetLinks } from "../services/email-asset-links";
import { generateBrandedPostGraphic } from "../services/conference-promotion-service";
import { resolveBrandAssetUrl } from "../services/brand-asset-url";
import { resolveSocialPostImages } from "../services/social-post-images";
import { guardManualAction, denyReadOnly } from "./helpers";
import { enqueue } from "../services/job-queue";
import { buildPostsCsv, isOrbitDirectPost } from "../services/posts-csv-export";
import { storeArtifact } from "../services/artifact-storage-helper";
import { buildSocialAccountSettingsPatch } from "../services/social-account-settings";
import { enforceMinimumFontSize, normalizeFontFamily, wrapResponsiveDocument, prepareEmailImages, hardenCtaButtons, CURATED_EMAIL_FONTS, buildFontStack, buildFontHeadCss, getFontWarning } from "../services/email-campaign-sender";
import { emailBlocksSchema, emailBlockTemplateInputSchema, emailBlockTemplateRenameSchema, emailBlockTemplateBlocksSchema } from "@shared/email-blocks";
import { renderEmailSections, renderSectionsPreviewHtml, appendSectionsToBody, reRenderSectionsHtml, resolveEmailBlocks, stripDuplicateAboutSection, type SectionEvent, type SectionPost } from "../services/email-sections-renderer";
import * as websiteMcp from "../services/website-mcp-client";
import {
  SOCIAL_POST_NO_SLOP_RULES,
} from "../services/social-post-writing-quality";
import { ensureSocialCopyQuality, SocialCopyQualityError } from "../services/social-copy-quality";
import { anglesForAccount, applyPlatformRules, buildFallbackVariants, buildSocialPostPrompt, extractJsonVariants, finalizeSocialCopy, getPlatformGuide, mergeCampaignHashtags, trackSocialPostLinks } from "../services/social-post-engine";
import { registerCatalogRoutes } from "./marketing-catalog";
import { registerNewsletterReadRoutes } from "./newsletter-management";
import { validateDraftDeliveryTargets } from "../services/newsletter-management";
import { canonicalCatalogUrl, mergeAssetTags, normalizeTopics } from "@shared/catalog";
import { nonRotationPost } from "../services/catalog-rotation";

// ─── helpers ────────────────────────────────────────────────────────────────

async function getTenantPlan(tenantDomain: string): Promise<string> {
  const tenant = await storage.getTenantByDomain(tenantDomain);
  return tenant?.plan ?? "free";
}

async function guardFeature(
  req: Request,
  res: Response,
  feature: string
): Promise<boolean> {
  if (!req.session.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return false;
  }
  try {
    const ctx = await getRequestContext(req);
    const plan = await getTenantPlan(ctx.tenantDomain);
    const gate = await checkFeatureAccessAsync(plan, feature);
    if (!gate.allowed) {
      res.status(403).json({ error: gate.reason, upgradeRequired: gate.upgradeRequired, requiredPlan: gate.requiredPlan });
      return false;
    }
    return true;
  } catch (err: any) {
    if (
      err &&
      typeof err === "object" &&
      "status" in err &&
      typeof (err as any).status === "number"
    ) {
      const status = (err as any).status as number;
      let safeMessage = "Request failed";
      if (status === 401) {
        safeMessage = "Not authenticated";
      } else if (status === 403) {
        safeMessage = "Forbidden";
      }
      res.status(status).json({ error: safeMessage });
    } else {
      res.status(500).json({ error: "Internal server error" });
    }
    return false;
  }
}

/**
 * Pick a short, clean headline for a branded content-draft graphic. Prefers a
 * caller-supplied headline, then the draft title; falls back to the first
 * sentence of the body/description with markdown + URLs + hashtags stripped.
 */
function deriveContentHeadline(
  provided: unknown,
  asset: { title?: string | null; content?: string | null; description?: string | null },
): string | null {
  if (typeof provided === "string" && provided.trim()) {
    return provided.trim().slice(0, 100);
  }
  if (asset.title && asset.title.trim()) {
    return asset.title.trim().slice(0, 100);
  }
  const raw = (asset.content || asset.description || "").trim();
  if (!raw) return null;
  const cleaned = raw
    .replace(/https?:\/\/\S+/g, "")
    .replace(/#[^\s#]+/g, "")
    .replace(/[#*_>`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  const firstSentence = cleaned.split(/(?<=[.!?])\s/)[0] || cleaned;
  return firstSentence.slice(0, 100).trim();
}

/**
 * Parse a client-supplied asset date into a Date, or null. Rejects non-string
 * and unparseable values so an "Invalid Date" never reaches the DB.
 */
function parseAssetDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ─── register ────────────────────────────────────────────────────────────────

export function registerSaturnMarketingRoutes(app: Express) {
  registerCatalogRoutes(app, guardFeature);

  // ══════════════════════════════════════════════════════════
  // CONTENT ASSET CATEGORIES
  // ══════════════════════════════════════════════════════════

  app.get("/api/content-categories", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(contentAssetCategories)
      .where(and(
        eq(contentAssetCategories.tenantDomain, ctx.tenantDomain),
        eq(contentAssetCategories.marketId, ctx.marketId),
      ))
      .orderBy(contentAssetCategories.name);
    res.json(rows);
  });

  app.post("/api/content-categories", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: "name is required" });
    const [row] = await db.insert(contentAssetCategories).values({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      name: name.trim(),
      createdBy: ctx.userId,
    } as InsertContentAssetCategory).returning();
    res.status(201).json(row);
  });

  app.patch("/api/content-categories/:id", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const [row] = await db.update(contentAssetCategories)
      .set({ name: req.body.name, updatedAt: new Date() })
      .where(and(
        eq(contentAssetCategories.id, req.params.id),
        eq(contentAssetCategories.tenantDomain, ctx.tenantDomain),
        eq(contentAssetCategories.marketId, ctx.marketId),
      ))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  app.delete("/api/content-categories/:id", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    await db.delete(contentAssetCategories)
      .where(and(
        eq(contentAssetCategories.id, req.params.id),
        eq(contentAssetCategories.tenantDomain, ctx.tenantDomain),
        eq(contentAssetCategories.marketId, ctx.marketId),
      ));
    res.status(204).send();
  });

  // ══════════════════════════════════════════════════════════
  // MARKETING PRODUCT TAGS
  // ══════════════════════════════════════════════════════════

  app.get("/api/marketing-product-tags", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(marketingProductTags)
      .where(and(
        eq(marketingProductTags.tenantDomain, ctx.tenantDomain),
        eq(marketingProductTags.marketId, ctx.marketId),
      ))
      .orderBy(marketingProductTags.name);
    res.json(rows);
  });

  app.post("/api/marketing-product-tags", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: "name is required" });
    const [row] = await db.insert(marketingProductTags).values({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      name: name.trim(),
      createdBy: ctx.userId,
    } as InsertMarketingProductTag).returning();
    res.status(201).json(row);
  });

  app.patch("/api/marketing-product-tags/:id", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const [row] = await db.update(marketingProductTags)
      .set({ name: req.body.name, updatedAt: new Date() })
      .where(and(
        eq(marketingProductTags.id, req.params.id),
        eq(marketingProductTags.tenantDomain, ctx.tenantDomain),
      ))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  app.delete("/api/marketing-product-tags/:id", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    await db.delete(marketingProductTags)
      .where(and(
        eq(marketingProductTags.id, req.params.id),
        eq(marketingProductTags.tenantDomain, ctx.tenantDomain),
      ));
    res.status(204).send();
  });

  // ══════════════════════════════════════════════════════════
  // SOLUTION AREAS
  // ══════════════════════════════════════════════════════════

  const slugifySolutionArea = (name: string): string =>
    name.toLowerCase().trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)+/g, "")
      .slice(0, 64) || "area";

  app.get("/api/solution-areas", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(solutionAreas)
      .where(and(
        eq(solutionAreas.tenantDomain, ctx.tenantDomain),
        eq(solutionAreas.marketId, ctx.marketId),
      ))
      .orderBy(solutionAreas.sortOrder, solutionAreas.name);
    res.json(rows);
  });

  app.post("/api/solution-areas", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const { name, description, color, icon, parentId, sortOrder } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: "name is required" });
    const baseSlug = slugifySolutionArea(name);
    // Append a short suffix on slug collision rather than failing — tenants
    // can rename later via PATCH.
    let slug = baseSlug;
    const existing = await db.select({ slug: solutionAreas.slug }).from(solutionAreas)
      .where(and(
        eq(solutionAreas.tenantDomain, ctx.tenantDomain),
        eq(solutionAreas.marketId, ctx.marketId),
      ));
    const taken = new Set(existing.map(e => e.slug));
    if (taken.has(slug)) {
      let i = 2;
      while (taken.has(`${baseSlug}-${i}`)) i++;
      slug = `${baseSlug}-${i}`;
    }
    try {
      const [row] = await db.insert(solutionAreas).values({
        id: randomUUID(),
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId,
        name: name.trim(),
        slug,
        description: description?.trim() || null,
        color: color || null,
        icon: icon || null,
        parentId: parentId || null,
        sortOrder: typeof sortOrder === "number" ? sortOrder : 0,
        createdBy: ctx.userId,
      } as InsertSolutionArea).returning();
      res.status(201).json(row);
    } catch (err: any) {
      console.error("[solution-areas POST]", err.message);
      res.status(500).json({ error: "Failed to create solution area" });
    }
  });

  app.patch("/api/solution-areas/:id", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const { name, description, color, icon, parentId, sortOrder } = req.body;
    const updates: Record<string, any> = { updatedAt: new Date() };
    if (name !== undefined) updates.name = name;
    if (description !== undefined) updates.description = description;
    if (color !== undefined) updates.color = color;
    if (icon !== undefined) updates.icon = icon;
    if (parentId !== undefined) updates.parentId = parentId || null;
    if (sortOrder !== undefined) updates.sortOrder = sortOrder;
    const [row] = await db.update(solutionAreas)
      .set(updates)
      .where(and(
        eq(solutionAreas.id, req.params.id),
        eq(solutionAreas.tenantDomain, ctx.tenantDomain),
        eq(solutionAreas.marketId, ctx.marketId),
      ))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  app.delete("/api/solution-areas/:id", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    await db.delete(solutionAreas)
      .where(and(
        eq(solutionAreas.id, req.params.id),
        eq(solutionAreas.tenantDomain, ctx.tenantDomain),
        eq(solutionAreas.marketId, ctx.marketId),
      ));
    res.status(204).send();
  });

  // Resolve the subset of incoming solutionAreaIds that actually belong to
  // the caller's tenant+market. Used by all join-table writers so the link
  // table can't accumulate cross-tenant or cross-market references.
  async function validSolutionAreaIds(
    ctx: { tenantDomain: string; marketId: string },
    ids: unknown,
  ): Promise<string[]> {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const candidates = ids.filter((s): s is string => typeof s === "string" && s.length > 0);
    if (candidates.length === 0) return [];
    const found = await db.select({ id: solutionAreas.id }).from(solutionAreas)
      .where(and(
        inArray(solutionAreas.id, candidates),
        eq(solutionAreas.tenantDomain, ctx.tenantDomain),
        eq(solutionAreas.marketId, ctx.marketId),
      ));
    return found.map(f => f.id);
  }

  // Validate that the supplied persona ids belong to this tenant/market, so a
  // campaign's audience only references the tenant's own ICP personas.
  async function validAudiencePersonaIds(
    ctx: { tenantDomain: string; marketId: string },
    ids: unknown,
  ): Promise<string[]> {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const candidates = ids.filter((s): s is string => typeof s === "string" && s.length > 0);
    if (candidates.length === 0) return [];
    const found = await db.select({ id: personas.id }).from(personas)
      .where(and(
        inArray(personas.id, candidates),
        eq(personas.tenantDomain, ctx.tenantDomain),
        eq(personas.marketId, ctx.marketId),
      ));
    return found.map(f => f.id);
  }

  // ══════════════════════════════════════════════════════════
  // CONTENT ASSETS
  // ══════════════════════════════════════════════════════════

  app.get("/api/content-assets", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const conditions = [
      eq(contentAssets.tenantDomain, ctx.tenantDomain),
      eq(contentAssets.marketId, ctx.marketId),
    ];
    const status = req.query.status as string | undefined;
    if (status === "archived") {
      conditions.push(eq(contentAssets.status, "archived"));
    } else {
      conditions.push(ne(contentAssets.status, "archived"));
    }
    // The Digital/Web Assets library holds URL-fronted (or uploaded-file)
    // finished-good source assets used to generate outbound content. Generated
    // drafts (e.g. the editorial calendar's "draft from brief" output) are
    // stored as content assets so they can be edited and exported to Word, but
    // they have no public URL — exclude anything without a url/fileUrl so the
    // library stays a clean set of usable source assets and drafts don't get
    // pulled into outbound campaigns.
    //
    // The "repurposed" source view is the exception: it surfaces the longform /
    // email drafts produced by the multi-format repurposer (which have no URL)
    // so users can hand them off as branded Word documents.
    const source = req.query.source as string | undefined;
    if (source === "repurposed") {
      conditions.push(isNotNull(contentAssets.repurposedFromAssetId));
    } else {
      conditions.push(or(
        and(isNotNull(contentAssets.url), ne(contentAssets.url, "")),
        isNotNull(contentAssets.fileUrl),
      )!);
    }
    const pagination = parsePaginationParams(req);
    if (pagination.q) {
      const pattern = toContainsPattern(pagination.q);
      conditions.push(or(
        ilike(contentAssets.title, pattern),
        ilike(contentAssets.description, pattern),
      )!);
    }
    const categoryId = req.query.categoryId as string | undefined;
    if (categoryId) {
      if (categoryId === "__uncategorized") {
        conditions.push(isNull(contentAssets.categoryId));
      } else {
        conditions.push(eq(contentAssets.categoryId, categoryId));
      }
    }
    if (source === "captured") {
      conditions.push(eq(contentAssets.capturedViaExtension, true));
    } else if (source === "manual") {
      conditions.push(eq(contentAssets.capturedViaExtension, false));
    }
    const assetType = req.query.assetType as string | undefined;
    if (assetType) {
      const types = assetType.split(",").filter(t => (CONTENT_ASSET_TYPES as readonly string[]).includes(t));
      if (types.length) conditions.push(inArray(contentAssets.assetType, types));
    }
    const solutionAreaId = req.query.solutionAreaId as string | undefined;
    if (solutionAreaId) {
      const ids = solutionAreaId.split(",").filter(Boolean);
      if (ids.length) {
        const links = await db.select({ assetId: contentAssetSolutionAreas.assetId })
          .from(contentAssetSolutionAreas)
          .where(inArray(contentAssetSolutionAreas.solutionAreaId, ids));
        const matchedIds = Array.from(new Set(links.map(l => l.assetId)));
        if (matchedIds.length === 0) {
          // No assets in any of the requested areas — short-circuit with an
          // impossible condition so the same paginated envelope is returned.
          conditions.push(sql`false`);
        } else {
          conditions.push(inArray(contentAssets.id, matchedIds));
        }
      }
    }
    if (req.query.topics !== undefined) {
      let topics: string[];
      try { topics = normalizeTopics(JSON.parse(String(req.query.topics))); }
      catch { return res.status(400).json({ error: "topics must be a JSON array of tag names" }); }
      const checks = topics.map(topic => sql`EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(COALESCE(${contentAssets.tags}->'topics', '[]'::jsonb)) t
        WHERE lower(trim(t)) = ${topic.toLowerCase()}
      )`);
      if (checks.length) conditions.push((req.query.tagMatch === "all" ? and(...checks) : or(...checks))!);
    }
    const where = and(...conditions);

    // sort=date orders by the content's own date (publish date for blog posts,
    // event start date, etc.), falling back to createdAt for assets without one.
    // Default remains createdAt (recently added first).
    // id DESC tie-breaker keeps LIMIT/OFFSET pagination deterministic when
    // multiple rows share the same effective date.
    const orderExprs = req.query.sort === "date"
      ? [desc(sql`COALESCE(${contentAssets.assetDate}, ${contentAssets.createdAt})`), desc(contentAssets.id)]
      : [desc(contentAssets.createdAt), desc(contentAssets.id)];

    if (!pagination.isPaginated) {
      const rows = await db.select().from(contentAssets)
        .where(where)
        .orderBy(...orderExprs);
      return res.json(rows);
    }

    const [{ value: total }] = await db.select({ value: count() }).from(contentAssets).where(where);
    const items = await db.select().from(contentAssets)
      .where(where)
      .orderBy(...orderExprs)
      .limit(pagination.limit)
      .offset(pagination.offset);

    // Batch-fetch post counts for this page's assets (one extra query, no N+1).
    const assetIds = items.map(i => i.id);
    const postCountRows = assetIds.length > 0
      ? await db.select({ assetId: generatedPosts.sourceAssetId, n: count() })
          .from(generatedPosts)
          .where(inArray(generatedPosts.sourceAssetId, assetIds))
          .groupBy(generatedPosts.sourceAssetId)
      : [];
    const postCountMap = new Map(postCountRows.map(r => [r.assetId, Number(r.n)]));
    const itemsWithCounts = items.map(item => ({ ...item, postCount: postCountMap.get(item.id) ?? 0 }));

    res.json(buildPaginatedEnvelope(itemsWithCounts, Number(total), pagination));
  });

  app.get("/api/content-assets/:id", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const [row] = await db.select().from(contentAssets)
      .where(and(
        eq(contentAssets.id, req.params.id),
        eq(contentAssets.tenantDomain, ctx.tenantDomain),
        eq(contentAssets.marketId, ctx.marketId),
      ));
    if (!row) return res.status(404).json({ error: "Not found" });
    const [tagLinks, areaLinks] = await Promise.all([
      db.select().from(contentAssetProductTags)
        .where(eq(contentAssetProductTags.assetId, row.id)),
      db.select().from(contentAssetSolutionAreas)
        .where(eq(contentAssetSolutionAreas.assetId, row.id)),
    ]);
    res.json({
      ...row,
      productTagIds: tagLinks.map(t => t.tagId),
      solutionAreaIds: areaLinks.map(a => a.solutionAreaId),
    });
  });

  // Branded Word (.docx) export of a content draft — Synozur logo, brand color, and fonts
  app.get("/api/content-assets/:id/download/docx", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const [row] = await db.select().from(contentAssets)
      .where(and(
        eq(contentAssets.id, req.params.id),
        eq(contentAssets.tenantDomain, ctx.tenantDomain),
        eq(contentAssets.marketId, ctx.marketId),
      ));
    if (!row) return res.status(404).json({ error: "Not found" });
    if (!row.content?.trim()) {
      return res.status(422).json({ error: "This draft has no written content to export yet." });
    }
    try {
      const { buildBrandedDocx } = await import("../services/docx-generator.js");
      const title = row.title || "Content Draft";
      // Build the full document body: prepend subtitle and overview when present
      // so that linkedin_digest (and blog_post) content exports completely.
      const parts: string[] = [];
      if (row.subtitle?.trim()) parts.push(`## ${row.subtitle.trim()}`);
      if (row.overview?.trim()) parts.push(`*${row.overview.trim()}*`);
      parts.push(row.content || "");
      const docBuffer = await buildBrandedDocx(title, parts.join("\n\n"));
      const safeName = title.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "content_draft";
      const filename = `${safeName}_${new Date().toISOString().split("T")[0]}.docx`;
      // Retain in SPE (silent fallback to object storage).
      try {
        await storeArtifact({
          tenantDomain: ctx.tenantDomain,
          buffer: docBuffer,
          filename,
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          kind: "docx",
          marketId: ctx.marketId,
          createdByUserId: ctx.userId,
        });
      } catch (e: any) {
        console.error("[content-assets download-docx] store failed:", e?.message);
      }
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(docBuffer);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Failed to generate document" });
    }
  });

  app.get("/api/content-assets/:id/emails", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const assetId = req.params.id;
    const [asset] = await db.select({ id: contentAssets.id })
      .from(contentAssets)
      .where(and(
        eq(contentAssets.id, assetId),
        eq(contentAssets.tenantDomain, ctx.tenantDomain),
        eq(contentAssets.marketId, ctx.marketId),
      ))
      .limit(1);
    if (!asset) return res.status(404).json({ error: "Not found" });
    const rows = await db.select({
      id: generatedEmails.id,
      subject: generatedEmails.subject,
      platform: generatedEmails.platform,
      label: generatedEmails.label,
      createdAt: generatedEmails.createdAt,
    }).from(generatedEmails)
      .where(and(
        eq(generatedEmails.tenantDomain, ctx.tenantDomain),
        eq(generatedEmails.marketId, ctx.marketId),
        sql`${assetId} = ANY(${generatedEmails.sourceAssetIds})`,
      ))
      .orderBy(desc(generatedEmails.createdAt));
    res.json(rows);
  });

  app.get("/api/content-assets/:id/posts", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const assetId = req.params.id;
    const [asset] = await db.select({ id: contentAssets.id })
      .from(contentAssets)
      .where(and(
        eq(contentAssets.id, assetId),
        eq(contentAssets.tenantDomain, ctx.tenantDomain),
        eq(contentAssets.marketId, ctx.marketId),
      ))
      .limit(1);
    if (!asset) return res.status(404).json({ error: "Not found" });
    const rows = await db.select({
      id: generatedPosts.id,
      content: generatedPosts.content,
      platform: generatedPosts.platform,
      status: generatedPosts.status,
      publishedAt: generatedPosts.publishedAt,
      publishError: generatedPosts.publishError,
      scheduledDate: generatedPosts.scheduledDate,
      deliveryMode: generatedPosts.deliveryMode,
      campaignId: generatedPosts.campaignId,
      createdAt: generatedPosts.createdAt,
    }).from(generatedPosts)
      .where(and(
        eq(generatedPosts.tenantDomain, ctx.tenantDomain),
        eq(generatedPosts.sourceAssetId, assetId),
      ))
      .orderBy(desc(generatedPosts.createdAt));
    res.json(rows);
  });

  app.post("/api/content-assets", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const { title, description, url, content, categoryId, productTagIds, productIds, aiSummary, leadImageUrl, extractionStatus, tags, status, assetType, solutionAreaIds, assetDate, isExternal } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: "title is required" });
    // Normalize url: blank/whitespace-only becomes null so the library filter
    // (which keeps only url/file-backed source assets) treats it consistently.
    const normalizedUrl = typeof url === "string" && url.trim() ? url.trim() : null;
    const safeAssetType = typeof assetType === "string" && (CONTENT_ASSET_TYPES as readonly string[]).includes(assetType)
      ? (assetType as ContentAssetType)
      : "other";
    let safeTags;
    try { safeTags = mergeAssetTags(null, tags); } catch { return res.status(400).json({ error: "Invalid asset tags" }); }
    const row = await db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`catalog:${ctx.tenantDomain}:${ctx.marketId}`}))`);
      if (normalizedUrl) {
        let canonical: string;
        try { canonical = canonicalCatalogUrl(normalizedUrl); } catch { return null; }
        const scoped = await tx.select({ url: contentAssets.url }).from(contentAssets).where(and(eq(contentAssets.tenantDomain, ctx.tenantDomain), eq(contentAssets.marketId, ctx.marketId)));
        if (scoped.some(a => { try { return !!a.url && canonicalCatalogUrl(a.url) === canonical; } catch { return false; } })) return null;
      }
      const [created] = await tx.insert(contentAssets).values({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      title: title.trim(),
      description,
      url: normalizedUrl,
      content,
      aiSummary: aiSummary || null,
      leadImageUrl: leadImageUrl || null,
      extractionStatus: extractionStatus || "none",
      categoryId: categoryId || null,
      assetType: safeAssetType,
      productIds: productIds?.length ? productIds : null,
      tags: safeTags,
      assetDate: parseAssetDate(assetDate),
      isExternal: isExternal === true,
      status: status === "archived" ? "archived" : "active",
      createdBy: ctx.userId,
      } as InsertContentAsset).returning();
      return created;
    });
    if (!row) return res.status(409).json({ error: "The page URL is invalid or already exists in this library. The existing asset was not changed." });
    if (productTagIds?.length) {
      await db.insert(contentAssetProductTags).values(
        productTagIds.map((tagId: string) => ({ assetId: row.id, tagId }))
      );
    }
    const validAreas = await validSolutionAreaIds(ctx, solutionAreaIds);
    if (validAreas.length) {
      await db.insert(contentAssetSolutionAreas).values(
        validAreas.map(solutionAreaId => ({ assetId: row.id, solutionAreaId }))
      );
    }
    res.status(201).json(row);
  });

  app.patch("/api/content-assets/:id", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const { title, description, url, content, categoryId, status, productTagIds, productIds, aiSummary, leadImageUrl, tags, assetType, solutionAreaIds, subtitle, overview, postTags, assetDate, isExternal, seoTitle, metaDescription, seoSlug, websiteExcerpt, websiteAuthorId, websiteCategoryIds, websiteTagIds } = req.body;
    const updates: Record<string, any> = { updatedAt: new Date() };
    if (assetDate !== undefined) updates.assetDate = parseAssetDate(assetDate);
    if (isExternal !== undefined) updates.isExternal = isExternal === true;
    if (title !== undefined) updates.title = title;
    if (description !== undefined) updates.description = description;
    if (url !== undefined) updates.url = typeof url === "string" && url.trim() ? url.trim() : null;
    if (content !== undefined) updates.content = content;
    if (categoryId !== undefined) updates.categoryId = categoryId;
    if (status !== undefined) updates.status = status;
    if (aiSummary !== undefined) updates.aiSummary = aiSummary;
    if (leadImageUrl !== undefined) updates.leadImageUrl = leadImageUrl;
    if (productIds !== undefined) updates.productIds = productIds?.length ? productIds : null;
    if (tags !== undefined) {
      try { mergeAssetTags(null, tags); } catch { return res.status(400).json({ error: "Invalid asset tags" }); }
    }
    if (subtitle !== undefined) updates.subtitle = subtitle;
    if (overview !== undefined) updates.overview = overview;
    if (postTags !== undefined) updates.postTags = postTags;
    if (assetType !== undefined && (CONTENT_ASSET_TYPES as readonly string[]).includes(assetType)) {
      updates.assetType = assetType;
    }
    if (seoTitle !== undefined) updates.seoTitle = seoTitle || null;
    if (metaDescription !== undefined) updates.metaDescription = metaDescription || null;
    if (seoSlug !== undefined) updates.seoSlug = seoSlug || null;
    if (websiteExcerpt !== undefined) updates.websiteExcerpt = websiteExcerpt || null;
    if (websiteAuthorId !== undefined) updates.websiteAuthorId = websiteAuthorId || null;
    if (websiteCategoryIds !== undefined) updates.websiteCategoryIds = Array.isArray(websiteCategoryIds) && websiteCategoryIds.length ? websiteCategoryIds : null;
    if (websiteTagIds !== undefined) updates.websiteTagIds = Array.isArray(websiteTagIds) && websiteTagIds.length ? websiteTagIds : null;

    const row = await db.transaction(async (tx) => {
      const [existingAsset] = await tx.select({ leadImageUrl: contentAssets.leadImageUrl, tags: contentAssets.tags })
        .from(contentAssets)
        .where(and(
          eq(contentAssets.id, req.params.id),
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          eq(contentAssets.marketId, ctx.marketId),
        ))
        .for("update");
      if (!existingAsset) return null;
      if (tags !== undefined) updates.tags = mergeAssetTags(existingAsset.tags, tags);

      const [updatedAsset] = await tx.update(contentAssets)
        .set(updates)
        .where(and(
          eq(contentAssets.id, req.params.id),
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          eq(contentAssets.marketId, ctx.marketId),
        ))
        .returning();

      if (leadImageUrl !== undefined && leadImageUrl !== existingAsset.leadImageUrl) {
        const previousImageUrl = existingAsset.leadImageUrl ?? null;
        await tx.update(generatedPosts)
          .set({ overrideImageUrl: leadImageUrl || null })
          .where(and(
            eq(generatedPosts.tenantDomain, ctx.tenantDomain),
            eq(generatedPosts.sourceAssetId, updatedAsset.id),
            inArray(generatedPosts.status, ["draft", "approved", "missed", "publish_failed"]),
            isNull(generatedPosts.overrideBrandAssetId),
            previousImageUrl
              ? or(
                  eq(generatedPosts.overrideImageUrl, previousImageUrl),
                  isNull(generatedPosts.overrideImageUrl),
                )
              : isNull(generatedPosts.overrideImageUrl),
          ));
      }
      return updatedAsset;
    });
    if (!row) return res.status(404).json({ error: "Not found" });
    if (productTagIds !== undefined) {
      await db.delete(contentAssetProductTags).where(eq(contentAssetProductTags.assetId, row.id));
      if (productTagIds.length) {
        await db.insert(contentAssetProductTags).values(
          productTagIds.map((tagId: string) => ({ assetId: row.id, tagId }))
        );
      }
    }
    if (solutionAreaIds !== undefined) {
      await db.delete(contentAssetSolutionAreas).where(eq(contentAssetSolutionAreas.assetId, row.id));
      const validAreas = await validSolutionAreaIds(ctx, solutionAreaIds);
      if (validAreas.length) {
        await db.insert(contentAssetSolutionAreas).values(
          validAreas.map(solutionAreaId => ({ assetId: row.id, solutionAreaId }))
        );
      }
    }
    res.json(row);
  });

  app.delete("/api/content-assets/:id", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const conditions = and(
      eq(contentAssets.id, req.params.id),
      eq(contentAssets.tenantDomain, ctx.tenantDomain),
      eq(contentAssets.marketId, ctx.marketId),
    );
    if (req.query.permanent === "true") {
      const [existing] = await db.select({ status: contentAssets.status }).from(contentAssets).where(conditions);
      if (!existing) return res.status(404).json({ error: "Not found" });
      if (existing.status !== "archived") return res.status(400).json({ error: "Only archived assets can be permanently deleted" });
      await db.delete(contentAssets).where(conditions);
    } else {
      await db.update(contentAssets)
        .set({ status: "archived", updatedAt: new Date() })
        .where(conditions);
    }
    res.status(204).send();
  });

  // ══════════════════════════════════════════════════════════
  // URL EXTRACTION — fetch, parse, summarize via AI
  // ══════════════════════════════════════════════════════════

  app.post("/api/content-assets/extract", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    if (!await guardManualAction(req, res, "manualCrawl")) return;
    const ctx = await getRequestContext(req);
    const { url } = req.body;
    if (!url?.trim()) return res.status(400).json({ error: "url is required" });

    try {
      new URL(url);
    } catch {
      return res.status(400).json({ error: "Invalid URL" });
    }

    try {
      const groundingContext = await loadGroundingContext(ctx.tenantDomain, ctx.marketId);
      const writingPerspective = await resolveTenantWritingPerspective(ctx.tenantDomain);
      const result = await extractContentFromUrl(url.trim(), groundingContext, { writingPerspective });
      res.json(result);
    } catch (err: any) {
      console.error("[Saturn] Content extraction error:", err.message);
      res.status(422).json({ error: `Could not extract content: ${err.message}` });
    }
  });

  // ── Import published posts from the website MCP ──────────────────────────
  // Pulls all published posts via the website MCP connection, then upserts them
  // as blog_post content assets. Matches by websitePostId first, then by
  // normalised URL, so re-running is safe and idempotent.
  // ── Website import enrichment helpers ──────────────────────────────────────
  // Imported blog posts must land fully formed: lead image, Blog Post
  // category, and an AI summary. The summary is generated asynchronously
  // AFTER the response is sent so a slow AI call (or proxy timeout) can
  // never truncate the import itself.
  const resolveBlogCategoryId = async (ctx: { tenantDomain: string; marketId: string; userId: string }): Promise<string | null> => {
    try {
      const [existing] = await db.select({ id: contentAssetCategories.id })
        .from(contentAssetCategories)
        .where(and(
          eq(contentAssetCategories.tenantDomain, ctx.tenantDomain),
          eq(contentAssetCategories.marketId, ctx.marketId),
          ilike(contentAssetCategories.name, "blog post"),
        ))
        .limit(1);
      if (existing) return existing.id;
      const [row] = await db.insert(contentAssetCategories).values({
        id: randomUUID(),
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId,
        name: "Blog Post",
        createdBy: ctx.userId,
      } as InsertContentAssetCategory).returning({ id: contentAssetCategories.id });
      return row?.id ?? null;
    } catch (err: any) {
      console.error("[Saturn] Blog category resolution failed:", err.message);
      return null;
    }
  };

  const queueImportSummaries = (ctx: { tenantDomain: string; marketId: string }, assetIds: string[]) => {
    if (!assetIds.length) return;
    (async () => {
      try {
        const assets = await db.select().from(contentAssets)
          .where(and(
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
            eq(contentAssets.marketId, ctx.marketId),
            inArray(contentAssets.id, assetIds),
            sql`(${contentAssets.aiSummary} IS NULL OR ${contentAssets.aiSummary} = '')`,
          ));
        if (!assets.length) return;
        const groundingContext = await loadGroundingContext(ctx.tenantDomain, ctx.marketId);
        const writingPerspective = await resolveTenantWritingPerspective(ctx.tenantDomain);
        let processed = 0, failed = 0;
        for (const asset of assets) {
          try {
            const summary = await generateContentSummary(
              asset.title,
              asset.description || "",
              asset.content || asset.description || "",
              asset.url || "",
              groundingContext,
              writingPerspective,
            );
            await db.update(contentAssets)
              .set({ aiSummary: summary, updatedAt: new Date() })
              .where(and(
                eq(contentAssets.id, asset.id),
                eq(contentAssets.tenantDomain, ctx.tenantDomain),
                eq(contentAssets.marketId, ctx.marketId),
                // An optional import summary must not replace a human edit
                // made while the model was running.
                sql`(${contentAssets.aiSummary} IS NULL OR ${contentAssets.aiSummary} = '')`,
              ));
            processed++;
          } catch (err: any) {
            console.error(`[Saturn] Import summary failed for ${asset.id}:`, err.message);
            failed++;
          }
        }
        console.log(`[Saturn] Import summaries complete: ${processed} processed, ${failed} failed of ${assets.length}`);
      } catch (err: any) {
        console.error("[Saturn] Import summary batch failed:", err.message);
      }
    })();
  };

  app.post("/api/content-assets/import-from-website", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const conn = await websiteMcp.getWebsiteConnection(ctx.tenantDomain);
    if (!conn || !conn.enabled) {
      return res.status(400).json({ error: "Website integration is not connected. Configure it in Settings → Integrations." });
    }
    const siteUrl = conn.endpoint.replace(/\/api\/mcp\/?$/, "");
    const normalizeUrl = (u: string) => {
      try {
        const parsed = new URL(u.toLowerCase());
        return parsed.origin + parsed.pathname.replace(/\/+$/, "");
      } catch { return u.toLowerCase().replace(/\/+$/, ""); }
    };

    let posts: websiteMcp.WebsitePostSummary[];
    try {
      posts = await websiteMcp.searchPublishedPosts(ctx.tenantDomain);
    } catch (err: any) {
      return res.status(502).json({ error: `Could not reach website: ${err.message}` });
    }

    // Fetch existing assets once so we can match without per-row queries.
    const existing = await db.select({
      id: contentAssets.id,
      url: contentAssets.url,
      websitePostId: contentAssets.websitePostId,
      websitePostSlug: contentAssets.websitePostSlug,
    }).from(contentAssets).where(and(
      eq(contentAssets.tenantDomain, ctx.tenantDomain),
      eq(contentAssets.marketId, ctx.marketId),
    ));
    const byPostId = new Map(existing.filter(a => a.websitePostId).map(a => [a.websitePostId!, a.id]));
    const byUrl    = new Map(existing.filter(a => a.url).map(a => [normalizeUrl(a.url!), a.id]));

    const blogCategoryId = await resolveBlogCategoryId(ctx);
    const importedAssetIds: string[] = [];
    let added = 0, updated = 0, skipped = 0;
    for (const post of posts) {
      // Construct the canonical blog post URL from the site + slug.
      // The Synozur website publishes blog posts under /insights/<slug>.
      const postUrl = `${siteUrl}/insights/${post.slug}`;
      const normUrl = normalizeUrl(postUrl);
      const assetDate = post.publishedAt ? new Date(post.publishedAt) : null;

      const existingId = byPostId.get(post.id) ?? byUrl.get(normUrl);
      if (existingId) {
        // Update title / excerpt / leadImage if they've changed.
        // Website MCP returns heroImageUrl (NOT leadImageUrl) — see
        // WebsitePostSummary. Reading the wrong field silently dropped images.
        const imageUrl = post.heroImageUrl ?? post.ogImageUrl ?? null;
        await db.update(contentAssets).set({
          title: post.title,
          ...(post.excerpt ? { description: post.excerpt } : {}),
          ...(imageUrl ? { leadImageUrl: imageUrl } : {}),
          ...(assetDate ? { assetDate } : {}),
          // Backfill the Blog Post category if the asset has none.
          ...(blogCategoryId ? { categoryId: sql`COALESCE(${contentAssets.categoryId}, ${blogCategoryId})` } : {}),
          websitePostId: post.id,
          websitePostSlug: post.slug,
          websitePostStatus: post.status,
          url: postUrl,
        }).where(eq(contentAssets.id, existingId));
        importedAssetIds.push(existingId);
        updated++;
      } else {
        const newId = randomUUID();
        await db.insert(contentAssets).values({
          id: newId,
          tenantDomain: ctx.tenantDomain,
          marketId: ctx.marketId,
          title: post.title,
          description: post.excerpt ?? null,
          url: postUrl,
          assetType: "blog_post",
          leadImageUrl: post.heroImageUrl ?? post.ogImageUrl ?? null,
          extractionStatus: "none",
          categoryId: blogCategoryId,
          websitePostId: post.id,
          websitePostSlug: post.slug,
          websitePostStatus: post.status,
          assetDate,
          status: "active",
          createdBy: ctx.userId,
        } as any);
        importedAssetIds.push(newId);
        added++;
      }
    }
    if (posts.length === 0) skipped = 0; // nothing to skip — all posts processed
    res.json({ added, updated, skipped, total: posts.length });
    // AI summaries run after the response so they can never block the import.
    queueImportSummaries(ctx, importedAssetIds);
  });

  // ── Selective MCP import — candidates + import ────────────────────────────
  // These endpoints power the "Import from website" dialog in the Content
  // Library. Unlike the bulk import above, they let users cherry-pick which
  // posts/events to bring in and choose the asset type (blog_post vs
  // case_study) per item.

  app.get("/api/mcp-website/candidates", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const conn = await websiteMcp.getWebsiteConnection(ctx.tenantDomain);
    if (!conn || !conn.enabled) {
      return res.status(400).json({ error: "Website integration is not connected. Configure it in Settings → Integrations." });
    }
    const siteUrl = conn.endpoint.replace(/\/api\/mcp\/?$/, "");

    // Ping the unauthenticated probe first so we can distinguish three failure
    // modes that all previously looked the same due to .catch(() => []):
    //   ping fails     → wrong URL or server down
    //   ping ok + 401  → server up, API key invalid
    //   ping ok + []   → auth works, genuinely no content
    const ping = await websiteMcp.pingMcpServer(ctx.tenantDomain);
    if (!ping.ok) {
      return res.status(400).json({ error: ping.message });
    }

    const normalizeUrl = (u: string) => {
      try {
        const p = new URL(u.toLowerCase());
        return p.origin + p.pathname.replace(/\/+$/, "");
      } catch { return u.toLowerCase().replace(/\/+$/, ""); }
    };

    // Map website `kind` → Orbit ContentAssetType.
    const kindToAssetType = (kind?: string): string => {
      switch (kind) {
        case "case_study":  return "case_study";
        case "whitepaper":  return "whitepaper";
        case "video":       return "video";
        case "workshop":    return "workshop";
        case "webinar":
        case "podcast":     return "other";
        default:            return "blog_post";
      }
    };

    // kind param lets the dialog fetch only what it needs, cutting MCP round-trips.
    // Post sub-types (blog_posts, case_studies, whitepapers, videos, workshops)
    // all call search_posts but filter results by the `kind` field returned by the website.
    // Values: blog_posts | case_studies | whitepapers | videos | workshops |
    //         events | episodes | landing_pages | all (legacy: both | posts)
    const kindParam = (req.query.kind as string | undefined) ?? "all";

    // Which website `kind` value corresponds to each picker card.
    // blog_posts is intentionally broad: match "post", "blog", "blog_post", or no kind at all
    // (websites that predate the kind field would return undefined for every post).
    const POST_KIND_MATCH: Record<string, (k: string | undefined) => boolean> = {
      blog_posts:   k => !k || k === "post" || k === "blog" || k === "blog_post",
      case_studies: k => k === "case_study",
      whitepapers:  k => k === "whitepaper",
      videos:       k => k === "video",
      workshops:    k => k === "workshop",
    };
    const isPostSubtype = Object.prototype.hasOwnProperty.call(POST_KIND_MATCH, kindParam);
    const postKindMatch = isPostSubtype ? POST_KIND_MATCH[kindParam] : null; // null = no filter (fetch all)

    const wantEvents   = kindParam === "events"        || kindParam === "all";
    const wantEpisodes = kindParam === "episodes"      || kindParam === "all";
    const wantLanding  = kindParam === "landing_pages" || kindParam === "all";
    // Legacy values + "all" still fetch posts
    const wantBoth = kindParam === "both";
    const effectivePosts  = isPostSubtype || kindParam === "posts" || kindParam === "all" || wantBoth;
    const effectiveEvents = wantEvents || wantBoth;

    // Fetch website content and existing Orbit records in parallel.
    // For specific post subtypes (blog_posts, case_studies …) we fetch published posts only and
    // let errors propagate — the caller already passed a ping check so a failure here is
    // actionable (wrong tool, auth issue, etc.) and must surface to the user.
    // For legacy "all" / "both" modes we still swallow the error so events/episodes can load.
    let posts: websiteMcp.WebsitePostSummary[], events: websiteMcp.WebsiteEventSummary[],
        episodes: websiteMcp.WebsiteEpisodeSummary[], landingPages: websiteMcp.WebsiteLandingPageSummary[],
        existingAssets: { id: string; url: string | null; websitePostId: string | null; assetType: string }[],
        existingConferences: { id: string; name: string; startDate: unknown }[];
    try {
      [posts, events, episodes, landingPages, existingAssets, existingConferences] = await Promise.all([
      effectivePosts
        ? (isPostSubtype
            ? websiteMcp.searchPublishedPosts(ctx.tenantDomain)
            : websiteMcp.searchPosts(ctx.tenantDomain, undefined, 50).catch(() => [] as websiteMcp.WebsitePostSummary[]))
        : Promise.resolve([] as websiteMcp.WebsitePostSummary[]),
      effectiveEvents
        ? (wantEvents && !wantBoth
            // Specific "events" kind — let errors propagate so the dialog shows the real reason.
            ? websiteMcp.listEvents(ctx.tenantDomain, 50)
            // "all" / legacy "both" — still swallow so posts/episodes can still load.
            : websiteMcp.listEvents(ctx.tenantDomain, 50).catch(() => [] as websiteMcp.WebsiteEventSummary[]))
        : Promise.resolve([] as websiteMcp.WebsiteEventSummary[]),
      wantEpisodes
        ? websiteMcp.listEpisodes(ctx.tenantDomain, 50).catch(() => [] as websiteMcp.WebsiteEpisodeSummary[])
        : Promise.resolve([] as websiteMcp.WebsiteEpisodeSummary[]),
      wantLanding
        ? websiteMcp.listLandingPages(ctx.tenantDomain, 50).catch(() => [] as websiteMcp.WebsiteLandingPageSummary[])
        : Promise.resolve([] as websiteMcp.WebsiteLandingPageSummary[]),
      (effectivePosts || wantEpisodes || wantLanding)
        ? db.select({
            id: contentAssets.id,
            url: contentAssets.url,
            websitePostId: contentAssets.websitePostId,
            assetType: contentAssets.assetType,
          }).from(contentAssets).where(and(
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
            eq(contentAssets.marketId, ctx.marketId),
          ))
        : Promise.resolve([] as { id: string; url: string | null; websitePostId: string | null; assetType: string }[]),
      effectiveEvents
        ? db.select({
            id: conferences.id,
            name: conferences.name,
            startDate: conferences.startDate,
          }).from(conferences).where(and(
            eq(conferences.tenantDomain, ctx.tenantDomain),
            or(eq(conferences.marketId, ctx.marketId), isNull(conferences.marketId)),
          ))
        : Promise.resolve([] as { id: string; name: string; startDate: string | null }[]),
      ]);
    } catch (err: any) {
      // Surface MCP failures as a structured 502 instead of an unhandled
      // rejection / generic HTML 500 the client can't parse.
      console.error("[mcp-website/candidates]", err);
      return res.status(502).json({ error: `Could not fetch content from the website: ${err?.message ?? "unknown error"}` });
    }

    const byPostId = new Map(existingAssets.filter(a => a.websitePostId).map(a => [a.websitePostId!, a]));
    const byUrl    = new Map(existingAssets.filter(a => a.url).map(a => [normalizeUrl(a.url!), a]));
    const confByKey = new Map(existingConferences.map(c => [c.name.trim().toLowerCase(), c]));

    // Filter posts to the requested sub-type when a specific kind was chosen.
    // postKindMatch === null means "all posts" (legacy / all mode).
    const filteredPosts = postKindMatch
      ? posts.filter(p => postKindMatch(p.kind))
      : posts;

    const annotatedPosts = filteredPosts.map(post => {
      // Prefer the explicit `url` the website returns; fall back to the conventional path.
      const postUrl = (post as any).url || `${siteUrl}/insights/${post.slug}`;
      const existing = byPostId.get(post.id) ?? byUrl.get(normalizeUrl(postUrl));
      return {
        mcpId: post.id,
        title: post.title,
        slug: post.slug,
        publishedAt: post.publishedAt ?? null,
        excerpt: post.excerpt ?? null,
        heroImageUrl: post.heroImageUrl ?? post.ogImageUrl ?? null,
        url: postUrl,
        suggestedAssetType: kindToAssetType(post.kind),
        existing: !!existing,
        existingId: existing?.id ?? null,
        existingAssetType: existing?.assetType ?? null,
      };
    });

    const annotatedEvents = events.map(ev => {
      // Spec says the field may be `name` or `title` — listEvents normalises to `name` already.
      const evName = ev.name ?? ev.title ?? "Unnamed event";
      const existing = confByKey.get(evName.trim().toLowerCase());
      return {
        mcpId: ev.id,
        name: evName,
        startDate: ev.startDate ?? null,
        endDate: ev.endDate ?? null,
        location: ev.location ?? null,
        eventType: ev.eventType ?? null,
        url: ev.url ?? null,
        registrationUrl: ev.registrationUrl ?? null,
        description: ev.teaser ?? ev.description ?? null,
        imageUrl: ev.imageUrl ?? null,
        existing: !!existing,
        existingConferenceId: existing?.id ?? null,
      };
    });

    const annotatedEpisodes = episodes.map(ep => {
      const existing = byPostId.get(ep.id) ?? null;
      return {
        mcpId: ep.id,
        title: ep.title,
        slug: ep.slug,
        episodeNumber: ep.episodeNumber ?? null,
        guestName: ep.guestName ?? null,
        summary: ep.summary ?? null,
        publishedAt: ep.publishedAt ?? null,
        artworkUrl: ep.artworkUrl ?? null,
        audioUrl: ep.audioUrl ?? null,
        existing: !!existing,
        existingId: existing?.id ?? null,
        existingAssetType: existing?.assetType ?? null,
      };
    });

    const annotatedLandingPages = landingPages.map(lp => {
      const lpUrl = `${siteUrl}/${lp.slug}`;
      const existing = byUrl.get(normalizeUrl(lpUrl));
      return {
        mcpId: lp.id,
        title: lp.title,
        slug: lp.slug,
        subtitle: lp.subtitle ?? null,
        description: lp.description ?? null,
        pillar: lp.pillar ?? null,
        publishedAt: lp.publishedAt ?? null,
        url: lpUrl,
        existing: !!existing,
        existingId: existing?.id ?? null,
        existingAssetType: existing?.assetType ?? null,
      };
    });

    res.json({ posts: annotatedPosts, events: annotatedEvents, episodes: annotatedEpisodes, landingPages: annotatedLandingPages, siteUrl });
  });

  app.post("/api/mcp-website/import", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    const conn = await websiteMcp.getWebsiteConnection(ctx.tenantDomain);
    if (!conn || !conn.enabled) {
      return res.status(400).json({ error: "Website integration is not connected." });
    }
    const siteUrl = conn.endpoint.replace(/\/api\/mcp\/?$/, "");

    const {
      posts: postsToImport = [],
      events: eventsToImport = [],
      episodes: episodesToImport = [],
      landingPages: landingPagesToImport = [],
    } = req.body as {
      posts: Array<{
        mcpId: string;
        assetType: string;
        title: string;
        slug: string;
        excerpt?: string;
        publishedAt?: string;
        heroImageUrl?: string;
        existingId?: string | null;
      }>;
      events: Array<{
        mcpId: string;
        name: string;
        startDate?: string;
        endDate?: string;
        location?: string;
        url?: string;
        description?: string;
        existingConferenceId?: string | null;
      }>;
      episodes: Array<{
        mcpId: string;
        title: string;
        slug: string;
        summary?: string;
        publishedAt?: string;
        artworkUrl?: string;
        existingId?: string | null;
      }>;
      landingPages: Array<{
        mcpId: string;
        title: string;
        slug: string;
        description?: string;
        publishedAt?: string;
        url?: string;
        existingId?: string | null;
      }>;
    };

    let postsAdded = 0, postsUpdated = 0, eventsAdded = 0, eventsUpdated = 0;
    // Declared here (not inside the try block) — res.json below is outside
    // that scope; declaring them inside caused a ReferenceError AFTER all DB
    // writes committed, so imports "failed" while leaving partial data.
    let episodesAdded = 0, episodesUpdated = 0;
    let landingAdded = 0, landingUpdated = 0;

    // Validate asset type against the known list; fall back to blog_post.
    const VALID_ASSET_TYPES = new Set(["blog_post","case_study","whitepaper","video","workshop","webinar","podcast_outline","other","landing_page","press_release","ebook","linkedin_digest","video_script"]);
    const safeAssetType = (raw: string): ContentAssetType =>
      (VALID_ASSET_TYPES.has(raw) ? raw : "blog_post") as ContentAssetType;

    const importedAssetIds: string[] = [];
    const blogCategoryId = postsToImport.some(p => safeAssetType(p.assetType) === "blog_post")
      ? await resolveBlogCategoryId(ctx)
      : null;

    try {
    for (const post of postsToImport) {
      const postUrl = `${siteUrl}/insights/${post.slug}`;
      const assetDate = post.publishedAt ? new Date(post.publishedAt) : null;
      const assetType = safeAssetType(post.assetType);
      const categoryIdForPost = assetType === "blog_post" ? blogCategoryId : null;

      // existingId comes from the client — never trust it blindly. Scope the
      // update to tenant + market and verify a row actually matched; a stale
      // or forged ID falls through to insert instead of silently "succeeding".
      let updatedRow: { id: string } | undefined;
      if (post.existingId) {
        [updatedRow] = await db.update(contentAssets).set({
          title: post.title,
          ...(post.excerpt ? { description: post.excerpt } : {}),
          ...(post.heroImageUrl ? { leadImageUrl: post.heroImageUrl } : {}),
          ...(assetDate ? { assetDate } : {}),
          ...(categoryIdForPost ? { categoryId: sql`COALESCE(${contentAssets.categoryId}, ${categoryIdForPost})` } : {}),
          assetType,
          websitePostId: post.mcpId,
          websitePostSlug: post.slug,
          websitePostStatus: "published",
          url: postUrl,
        }).where(and(
          eq(contentAssets.id, post.existingId),
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          eq(contentAssets.marketId, ctx.marketId),
        )).returning({ id: contentAssets.id });
      }
      if (updatedRow) {
        importedAssetIds.push(updatedRow.id);
        postsUpdated++;
      } else {
        const newId = randomUUID();
        await db.insert(contentAssets).values({
          id: newId,
          tenantDomain: ctx.tenantDomain,
          marketId: ctx.marketId,
          title: post.title,
          description: post.excerpt ?? null,
          url: postUrl,
          assetType,
          leadImageUrl: post.heroImageUrl ?? null,
          extractionStatus: "none",
          categoryId: categoryIdForPost,
          websitePostId: post.mcpId,
          websitePostSlug: post.slug,
          websitePostStatus: "published",
          assetDate,
          status: "active",
          createdBy: ctx.userId,
        } as any);
        importedAssetIds.push(newId);
        postsAdded++;
      }
    }

    for (const ev of eventsToImport) {
      const startDate = ev.startDate ? new Date(ev.startDate) : null;
      const endDate   = ev.endDate   ? new Date(ev.endDate)   : null;

      if (ev.existingConferenceId) {
        await db.update(conferences).set({
          name: ev.name,
          ...(ev.location    ? { location: ev.location }       : {}),
          ...(ev.url         ? { website: ev.url }             : {}),
          ...(startDate      ? { startDate }                   : {}),
          ...(endDate        ? { endDate }                     : {}),
          ...(ev.description ? { description: ev.description } : {}),
          updatedAt: new Date(),
        }).where(and(
          eq(conferences.id, ev.existingConferenceId),
          eq(conferences.tenantDomain, ctx.tenantDomain),
        ));
        eventsUpdated++;
      } else {
        await db.insert(conferences).values({
          id: randomUUID(),
          tenantDomain: ctx.tenantDomain,
          marketId: ctx.marketId,
          name: ev.name,
          description: ev.description ?? null,
          location: ev.location ?? null,
          website: ev.url ?? null,
          startDate,
          endDate,
          postsPerDay: 2,
          anchorPostCount: 2,
          variantsPerPost: 3,
          includeSaturday: false,
          includeSunday: false,
          status: "active",
          createdBy: ctx.userId,
        } as any);
        eventsAdded++;
      }
    }

    // ── Episodes → content library (assetType "other" — podcast episode)
    for (const ep of episodesToImport) {
      const epUrl = `${siteUrl}/podcast/${ep.slug}`;
      const assetDate = ep.publishedAt ? new Date(ep.publishedAt) : null;
      let epUpdated: { id: string } | undefined;
      if (ep.existingId) {
        [epUpdated] = await db.update(contentAssets).set({
          title: ep.title,
          ...(ep.summary ? { description: ep.summary } : {}),
          ...(ep.artworkUrl ? { leadImageUrl: ep.artworkUrl } : {}),
          ...(assetDate ? { assetDate } : {}),
          websitePostId: ep.mcpId,
          websitePostSlug: ep.slug,
          url: epUrl,
        }).where(and(
          eq(contentAssets.id, ep.existingId),
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          eq(contentAssets.marketId, ctx.marketId),
        )).returning({ id: contentAssets.id });
      }
      if (epUpdated) {
        episodesUpdated++;
      } else {
        await db.insert(contentAssets).values({
          id: randomUUID(),
          tenantDomain: ctx.tenantDomain,
          marketId: ctx.marketId,
          title: ep.title,
          description: ep.summary ?? null,
          url: epUrl,
          assetType: "other" as ContentAssetType,
          leadImageUrl: ep.artworkUrl ?? null,
          extractionStatus: "none",
          websitePostId: ep.mcpId,
          websitePostSlug: ep.slug,
          websitePostStatus: "published",
          assetDate,
          status: "active",
          createdBy: ctx.userId,
        } as any);
        episodesAdded++;
      }
    }

    // ── Landing pages → content library (assetType "landing_page")
    for (const lp of landingPagesToImport) {
      const lpUrl = lp.url ?? `${siteUrl}/${lp.slug}`;
      const assetDate = lp.publishedAt ? new Date(lp.publishedAt) : null;
      let lpUpdated: { id: string } | undefined;
      if (lp.existingId) {
        [lpUpdated] = await db.update(contentAssets).set({
          title: lp.title,
          ...(lp.description ? { description: lp.description } : {}),
          ...(assetDate ? { assetDate } : {}),
          websitePostId: lp.mcpId,
          websitePostSlug: lp.slug,
          url: lpUrl,
        }).where(and(
          eq(contentAssets.id, lp.existingId),
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          eq(contentAssets.marketId, ctx.marketId),
        )).returning({ id: contentAssets.id });
      }
      if (lpUpdated) {
        landingUpdated++;
      } else {
        await db.insert(contentAssets).values({
          id: randomUUID(),
          tenantDomain: ctx.tenantDomain,
          marketId: ctx.marketId,
          title: lp.title,
          description: lp.description ?? null,
          url: lpUrl,
          assetType: "landing_page" as ContentAssetType,
          extractionStatus: "none",
          websitePostId: lp.mcpId,
          websitePostSlug: lp.slug,
          websitePostStatus: "published",
          assetDate,
          status: "active",
          createdBy: ctx.userId,
        } as any);
        landingAdded++;
      }
    }

    } catch (err: any) {
      console.error("[mcp-website/import]", err);
      return res.status(500).json({ error: err?.message ?? "Import failed due to an internal error" });
    }

    res.json({ postsAdded, postsUpdated, eventsAdded, eventsUpdated, episodesAdded, episodesUpdated, landingAdded, landingUpdated });
    // AI summaries run after the response so they can never block the import.
    queueImportSummaries(ctx, importedAssetIds);
  });

  app.post("/api/content-assets/generate-summaries", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const perspective = writingPerspectiveSelectionSchema.optional().safeParse(req.body?.writingPerspective);
    if (!perspective.success) return res.status(400).json({error:"Choose a valid writing perspective"});
    if (!await guardManualAction(req, res, "aiResearch")) return;
    const ctx = await getRequestContext(req);

    const requestedIds = req.body?.assetIds;
    if (requestedIds !== undefined && (
      !Array.isArray(requestedIds) || requestedIds.length === 0 || requestedIds.length > 1000 ||
      requestedIds.some((id: unknown) => typeof id !== "string" || !id.trim() || id.length > 200)
    )) {
      return res.status(400).json({ error: "Select between 1 and 1,000 valid assets to regenerate." });
    }
    const assetIds: string[] | undefined = requestedIds === undefined ? undefined : [...new Set<string>(requestedIds)];

    let assetsToProcess;
    if (assetIds?.length) {
      assetsToProcess = await db.select().from(contentAssets)
        .where(and(
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          eq(contentAssets.marketId, ctx.marketId),
          inArray(contentAssets.id, assetIds),
        ));
    } else {
      assetsToProcess = await db.select().from(contentAssets)
        .where(and(
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          eq(contentAssets.marketId, ctx.marketId),
          eq(contentAssets.status, "active"),
          sql`(${contentAssets.aiSummary} IS NULL OR ${contentAssets.aiSummary} = '')`,
        ));
    }

    if (assetsToProcess.length === 0) {
      return res.json({ processed: 0, failed: 0, total: 0 });
    }

    res.json({ queued: assetsToProcess.length, message: "Summary generation started" });

    (async () => {
      let processed = 0;
      let failed = 0;
      // Each asset may carry its own saved perspective; build each context once.
      const groundingContexts = new Map<string, Promise<string>>();
      const groundingFor = (saved: typeof assetsToProcess[number]["writingPerspective"]) => {
        const key = saved ?? "";
        if (!groundingContexts.has(key)) {
          groundingContexts.set(key, loadGroundingContext(ctx.tenantDomain, ctx.marketId, {
            writingPerspective:perspective.data, draftWritingPerspective:saved,
          }));
        }
        return groundingContexts.get(key)!;
      };
      // The narrator check uses the same per-asset resolution as the prompt.
      const perspectives = new Map<string, Promise<Awaited<ReturnType<typeof resolveTenantWritingPerspective>>>>();
      const perspectiveFor = (saved: typeof assetsToProcess[number]["writingPerspective"]) => {
        const key = saved ?? "";
        if (!perspectives.has(key)) {
          perspectives.set(key, resolveTenantWritingPerspective(ctx.tenantDomain, perspective.data, undefined, saved));
        }
        return perspectives.get(key)!;
      };
      for (const asset of assetsToProcess) {
        try {
          const groundingContext = await groundingFor(asset.writingPerspective);
          const summary = await generateContentSummary(
            asset.title,
            asset.description || "",
            asset.content || asset.description || "",
            asset.url || "",
            groundingContext,
            await perspectiveFor(asset.writingPerspective),
          );
          await db.update(contentAssets)
            .set({ aiSummary: summary, updatedAt: new Date() })
            .where(and(
              eq(contentAssets.id, asset.id),
              eq(contentAssets.tenantDomain, ctx.tenantDomain),
              eq(contentAssets.marketId, ctx.marketId),
              // Only explicitly selected regeneration may replace saved copy.
              ...(!assetIds?.length
                ? [sql`(${contentAssets.aiSummary} IS NULL OR ${contentAssets.aiSummary} = '')`]
                : []),
            ));
          processed++;
        } catch (err: any) {
          console.error(`[Saturn] Bulk summary failed for ${asset.id}:`, err.message);
          failed++;
        }
      }
      console.log(`[Saturn] Bulk summary generation complete: ${processed} processed, ${failed} failed out of ${assetsToProcess.length}`);
    })();
  });

  app.post("/api/content-assets/:id/generate-summary", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const perspective = writingPerspectiveSelectionSchema.optional().safeParse(req.body?.writingPerspective);
    if (!perspective.success) return res.status(400).json({error:"Choose a valid writing perspective"});
    const ctx = await getRequestContext(req);

    const [asset] = await db.select().from(contentAssets)
      .where(and(
        eq(contentAssets.id, req.params.id),
        eq(contentAssets.tenantDomain, ctx.tenantDomain),
        eq(contentAssets.marketId, ctx.marketId),
      ));
    if (!asset) return res.status(404).json({ error: "Content asset not found" });

    try {
      const groundingContext = await loadGroundingContext(ctx.tenantDomain, ctx.marketId, {
        writingPerspective:perspective.data, draftWritingPerspective:asset.writingPerspective,
      });
      const summary = await generateContentSummary(
        asset.title,
        asset.description || "",
        asset.content || asset.description || "",
        asset.url || "",
        groundingContext,
        await resolveTenantWritingPerspective(ctx.tenantDomain, perspective.data, undefined, asset.writingPerspective),
      );

      const [updated] = await db.update(contentAssets)
        .set({ aiSummary: summary, updatedAt: new Date() })
        .where(and(
          eq(contentAssets.id, asset.id),
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          eq(contentAssets.marketId, ctx.marketId),
        ))
        .returning();
      if (!updated) return res.status(404).json({ error: "Content asset not found" });

      res.json({ aiSummary: updated.aiSummary });
    } catch (err: any) {
      console.error("[Saturn] AI summary generation error:", err.message);
      res.status(500).json({ error: `Summary generation failed: ${err.message}` });
    }
  });

  // Save lead image as brand asset
  app.post("/api/content-assets/:id/save-lead-image", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);

    const [asset] = await db.select().from(contentAssets)
      .where(and(
        eq(contentAssets.id, req.params.id),
        eq(contentAssets.tenantDomain, ctx.tenantDomain),
        eq(contentAssets.marketId, ctx.marketId),
      ));
    if (!asset) return res.status(404).json({ error: "Content asset not found" });
    if (!asset.leadImageUrl) return res.status(400).json({ error: "No lead image available" });

    const { name, categoryId } = req.body;
    const [brandAsset] = await db.insert(brandAssets).values({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      name: name?.trim() || `Image from ${asset.title}`,
      description: `Lead image extracted from ${asset.url || asset.title}`,
      url: asset.leadImageUrl,
      fileType: "image",
      categoryId: categoryId || null,
      sourceContentAssetId: asset.id,
      createdBy: ctx.userId,
    } as InsertBrandAsset).returning();

    res.status(201).json(brandAsset);
  });

  // ───── Generate an optional branded graphic for a content draft ─────
  // Composites a brand-color gradient + tenant logo + a headline derived from
  // the draft (the same look as the conference/social hero graphics), saves it
  // to the public bucket, and stores the URL on the draft's leadImageUrl. This
  // only runs when the user explicitly asks — nothing generates automatically.
  app.post("/api/content-assets/:id/generate-branded-image", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);

    const [asset] = await db.select().from(contentAssets)
      .where(and(
        eq(contentAssets.id, req.params.id),
        eq(contentAssets.tenantDomain, ctx.tenantDomain),
        eq(contentAssets.marketId, ctx.marketId),
      ));
    if (!asset) return res.status(404).json({ error: "Content asset not found" });

    const headline = deriveContentHeadline(req.body?.headline, asset);
    if (!headline) {
      return res.status(422).json({ error: "No text available to build a graphic from." });
    }

    try {
      const saved = await generateBrandedPostGraphic({
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId || null,
        headline,
      });
      const [row] = await db.update(contentAssets)
        .set({ leadImageUrl: saved.fileUrl, updatedAt: new Date() })
        .where(eq(contentAssets.id, asset.id))
        .returning();
      res.json(row);
    } catch (err: any) {
      console.error("[Content Branded Image Error]", err.message);
      res.status(500).json({ error: err.message || "Failed to generate image" });
    }
  });

  // Seed default categories for a tenant/market if none exist
  app.post("/api/content-categories/seed-defaults", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);

    const existing = await db.select().from(contentAssetCategories)
      .where(and(
        eq(contentAssetCategories.tenantDomain, ctx.tenantDomain),
        eq(contentAssetCategories.marketId, ctx.marketId),
      ));
    if (existing.length > 0) return res.json({ seeded: false, count: existing.length });

    const rows = DEFAULT_CONTENT_CATEGORIES.map(name => ({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      name,
      createdBy: ctx.userId,
    }));
    await db.insert(contentAssetCategories).values(rows as InsertContentAssetCategory[]);
    res.json({ seeded: true, count: rows.length });
  });

  app.post("/api/brand-asset-categories/seed-defaults", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);

    const existing = await db.select().from(brandAssetCategories)
      .where(and(
        eq(brandAssetCategories.tenantDomain, ctx.tenantDomain),
        eq(brandAssetCategories.marketId, ctx.marketId),
      ));
    if (existing.length > 0) return res.json({ seeded: false, count: existing.length });

    const rows = DEFAULT_BRAND_ASSET_CATEGORIES.map(name => ({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      name,
      createdBy: ctx.userId,
    }));
    await db.insert(brandAssetCategories).values(rows as InsertBrandAssetCategory[]);
    res.json({ seeded: true, count: rows.length });
  });

  // Get products for the current market (for product tagging)
  app.get("/api/marketing/products", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    if (!ctx.marketId) {
      return res.json([]);
    }
    const conditions = [
      eq(products.tenantDomain, ctx.tenantDomain),
      eq(products.marketId, ctx.marketId),
    ];
    const rows = await db.select({
      id: products.id,
      name: products.name,
      isBaseline: products.isBaseline,
      productType: products.productType,
    }).from(products)
      .where(and(...conditions))
      .orderBy(products.name);
    res.json(rows);
  });

  // ══════════════════════════════════════════════════════════
  // SUGGESTED CONTENT ASSETS (from baseline crawl)
  // ══════════════════════════════════════════════════════════

  app.get("/api/suggested-content-assets", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);

    const existingAssetUrls = await db.select({ url: contentAssets.url })
      .from(contentAssets)
      .where(and(
        eq(contentAssets.tenantDomain, ctx.tenantDomain),
        eq(contentAssets.marketId, ctx.marketId),
        eq(contentAssets.status, "active"),
      ));

    const existingUrlSet = new Set(
      existingAssetUrls
        .map(a => a.url?.trim().toLowerCase().replace(/\/+$/, ""))
        .filter(Boolean)
    );

    const rows = await db.select().from(suggestedContentAssets)
      .where(and(
        eq(suggestedContentAssets.tenantDomain, ctx.tenantDomain),
        eq(suggestedContentAssets.marketId, ctx.marketId),
        eq(suggestedContentAssets.status, "pending"),
      ))
      .orderBy(suggestedContentAssets.createdAt);

    const filtered = rows.filter(r => {
      const norm = r.url.trim().toLowerCase().replace(/\/+$/, "");
      return !existingUrlSet.has(norm);
    });

    res.json(filtered);
  });

  app.post("/api/suggested-content-assets/:id/dismiss", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const { id } = req.params;
    await db.update(suggestedContentAssets)
      .set({ status: "dismissed" })
      .where(eq(suggestedContentAssets.id, id));
    res.json({ success: true });
  });

  app.post("/api/suggested-content-assets/dismiss-all", async (req, res) => {
    if (!await guardFeature(req, res, "contentLibrary")) return;
    const ctx = await getRequestContext(req);
    await db.update(suggestedContentAssets)
      .set({ status: "dismissed" })
      .where(and(
        eq(suggestedContentAssets.tenantDomain, ctx.tenantDomain),
        eq(suggestedContentAssets.marketId, ctx.marketId),
        eq(suggestedContentAssets.status, "pending"),
      ));
    res.json({ success: true });
  });

  // ══════════════════════════════════════════════════════════
  // BRAND ASSET CATEGORIES
  // ══════════════════════════════════════════════════════════

  app.get("/api/brand-asset-categories", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(brandAssetCategories)
      .where(and(
        eq(brandAssetCategories.tenantDomain, ctx.tenantDomain),
        eq(brandAssetCategories.marketId, ctx.marketId),
      ))
      .orderBy(brandAssetCategories.name);
    res.json(rows);
  });

  app.post("/api/brand-asset-categories", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: "name is required" });
    const [row] = await db.insert(brandAssetCategories).values({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      name: name.trim(),
      createdBy: ctx.userId,
    } as InsertBrandAssetCategory).returning();
    res.status(201).json(row);
  });

  app.patch("/api/brand-asset-categories/:id", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);
    const [row] = await db.update(brandAssetCategories)
      .set({ name: req.body.name, updatedAt: new Date() })
      .where(and(
        eq(brandAssetCategories.id, req.params.id),
        eq(brandAssetCategories.tenantDomain, ctx.tenantDomain),
      ))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  app.delete("/api/brand-asset-categories/:id", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);
    await db.delete(brandAssetCategories)
      .where(and(
        eq(brandAssetCategories.id, req.params.id),
        eq(brandAssetCategories.tenantDomain, ctx.tenantDomain),
      ));
    res.status(204).send();
  });

  // ══════════════════════════════════════════════════════════
  // BRAND ASSETS
  // ══════════════════════════════════════════════════════════

  app.get("/api/brand-assets", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);
    const conditions = [
      eq(brandAssets.tenantDomain, ctx.tenantDomain),
      eq(brandAssets.marketId, ctx.marketId),
    ];
    const status = req.query.status as string | undefined;
    const conferenceId = typeof req.query.conferenceId === "string" ? req.query.conferenceId : undefined;
    if (req.query.eventImages === "true" || conferenceId) {
      conditions.push(eventAssetFilter(ctx.tenantDomain, ctx.marketId, conferenceId));
    }
    if (status === "archived") {
      conditions.push(eq(brandAssets.status, "archived"));
    } else {
      conditions.push(ne(brandAssets.status, "archived"));
    }
    const pagination = parsePaginationParams(req);
    if (pagination.q) {
      const pattern = toContainsPattern(pagination.q);
      conditions.push(or(
        ilike(brandAssets.name, pattern),
        ilike(brandAssets.description, pattern),
      )!);
    }
    const categoryId = req.query.categoryId as string | undefined;
    if (categoryId) {
      if (categoryId === "__uncategorized") {
        conditions.push(isNull(brandAssets.categoryId));
      } else {
        conditions.push(eq(brandAssets.categoryId, categoryId));
      }
    }
    const fileType = req.query.fileType as string | undefined;
    if (fileType) {
      conditions.push(eq(brandAssets.fileType, fileType));
    }
    const assetType = req.query.assetType as string | undefined;
    if (assetType) {
      const types = assetType.split(",").filter(t => (CONTENT_ASSET_TYPES as readonly string[]).includes(t));
      if (types.length) conditions.push(inArray(brandAssets.assetType, types));
    }
    const solutionAreaId = req.query.solutionAreaId as string | undefined;
    if (solutionAreaId) {
      const ids = solutionAreaId.split(",").filter(Boolean);
      if (ids.length) {
        const links = await db.select({ assetId: brandAssetSolutionAreas.assetId })
          .from(brandAssetSolutionAreas)
          .where(inArray(brandAssetSolutionAreas.solutionAreaId, ids));
        const matchedIds = Array.from(new Set(links.map(l => l.assetId)));
        if (matchedIds.length === 0) {
          conditions.push(sql`false`);
        } else {
          conditions.push(inArray(brandAssets.id, matchedIds));
        }
      }
    }
    const where = and(...conditions);
    const baseQuery = db.select({
        asset: brandAssets,
        categoryName: brandAssetCategories.name,
      }).from(brandAssets)
      .leftJoin(brandAssetCategories, eq(brandAssets.categoryId, brandAssetCategories.id))
      .where(where)
      .orderBy(desc(brandAssets.createdAt));

    if (!pagination.isPaginated) {
      const rows = await baseQuery;
      const eventNames = await eventNamesForAssets(rows.map(r => r.asset.id), ctx.tenantDomain);
      return res.json(rows.map(r => ({ ...r.asset, categoryName: r.categoryName, eventNames: eventNames.get(r.asset.id) || [] })));
    }

    const [{ value: total }] = await db.select({ value: count() }).from(brandAssets).where(where);
    const rows = await baseQuery.limit(pagination.limit).offset(pagination.offset);
    const eventNames = await eventNamesForAssets(rows.map(r => r.asset.id), ctx.tenantDomain);
    const items = rows.map(r => ({ ...r.asset, categoryName: r.categoryName, eventNames: eventNames.get(r.asset.id) || [] }));
    res.json(buildPaginatedEnvelope(items, Number(total), pagination));
  });

  app.get("/api/brand-assets/:id", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);
    const [row] = await db.select().from(brandAssets)
      .where(and(
        eq(brandAssets.id, req.params.id),
        eq(brandAssets.tenantDomain, ctx.tenantDomain),
        eq(brandAssets.marketId, ctx.marketId),
      ));
    if (!row) return res.status(404).json({ error: "Not found" });
    const [tagLinks, areaLinks] = await Promise.all([
      db.select().from(brandAssetProductTags)
        .where(eq(brandAssetProductTags.assetId, row.id)),
      db.select().from(brandAssetSolutionAreas)
        .where(eq(brandAssetSolutionAreas.assetId, row.id)),
    ]);
    res.json({
      ...row,
      productTagIds: tagLinks.map(t => t.tagId),
      solutionAreaIds: areaLinks.map(a => a.solutionAreaId),
    });
  });

  app.post("/api/brand-assets", async (req, res) => {
    try {
      if (!await guardFeature(req, res, "brandLibrary")) return;
      const ctx = await getRequestContext(req);
      const { name, description, url, categoryId, productTagIds, productIds, tags, fileType, fileUrl, fileSize, assetType, solutionAreaIds, logoVariant, fontFamily, fontWeight, fontStyle, fontUsage } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "name is required" });
      const safeAssetType = typeof assetType === "string" && (CONTENT_ASSET_TYPES as readonly string[]).includes(assetType)
        ? (assetType as ContentAssetType)
        : "other";
      const [row] = await db.insert(brandAssets).values({
        id: randomUUID(),
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId,
        name: name.trim(),
        description: description || null,
        url: url || null,
        fileUrl: fileUrl || null,
        fileSize: fileSize ? Number(fileSize) : null,
        categoryId: categoryId || null,
        assetType: safeAssetType,
        fileType: fileType || null,
        productIds: productIds?.length ? productIds : null,
        tags: tags || null,
        logoVariant: logoVariant || null,
        fontFamily: fontFamily || null,
        fontWeight: fontWeight || null,
        fontStyle: fontStyle || null,
        fontUsage: fontUsage || null,
        createdBy: ctx.userId,
      } as InsertBrandAsset).returning();
      if (productTagIds?.length) {
        await db.insert(brandAssetProductTags).values(
          productTagIds.map((tagId: string) => ({ assetId: row.id, tagId }))
        );
      }
      const validAreas = await validSolutionAreaIds(ctx, solutionAreaIds);
      if (validAreas.length) {
        await db.insert(brandAssetSolutionAreas).values(
          validAreas.map(solutionAreaId => ({ assetId: row.id, solutionAreaId }))
        );
      }
      res.status(201).json(row);
    } catch (err: any) {
      console.error("[brand-assets POST]", err);
      res.status(500).json({ error: err.message || "Failed to create brand asset" });
    }
  });

  app.patch("/api/brand-assets/:id", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);
    const { name, description, url, fileUrl, fileType, fileSize, categoryId, status, productTagIds, productIds, tags, assetType, solutionAreaIds, logoVariant, fontFamily, fontWeight, fontStyle, fontUsage } = req.body;
    if (fileUrl !== undefined || fileType !== undefined) {
      const [current] = await db.select().from(brandAssets).where(and(
        eq(brandAssets.id, req.params.id), eq(brandAssets.tenantDomain, ctx.tenantDomain),
        eq(brandAssets.marketId, ctx.marketId),
      ));
      if (!current) return res.status(404).json({ error: "Not found" });
      if (!(fileUrl === undefined ? current.fileUrl : fileUrl) ||
          !(fileType === undefined ? current.fileType : fileType)?.startsWith("image/")) {
        const linked = await eventNamesForAssets([current.id], ctx.tenantDomain);
        if (linked.has(current.id)) return res.status(400).json({ error: "An event image must retain an image file." });
      }
    }
    const updates: Record<string, any> = { updatedAt: new Date() };
    if (name !== undefined) updates.name = name;
    if (description !== undefined) updates.description = description;
    if (url !== undefined) updates.url = url;
    if (fileUrl !== undefined) updates.fileUrl = fileUrl;
    if (fileType !== undefined) updates.fileType = fileType;
    if (fileSize !== undefined) updates.fileSize = fileSize ? Number(fileSize) : null;
    if (categoryId !== undefined) updates.categoryId = categoryId;
    if (status !== undefined) updates.status = status;
    if (productIds !== undefined) updates.productIds = productIds?.length ? productIds : null;
    if (tags !== undefined) {
      const events = await eventNamesForAssets([req.params.id], ctx.tenantDomain);
      updates.tags = events.has(req.params.id) ? withEventAssetTag(tags) : tags;
    }
    if (assetType !== undefined && (CONTENT_ASSET_TYPES as readonly string[]).includes(assetType)) {
      updates.assetType = assetType;
    }
    if (logoVariant !== undefined) updates.logoVariant = logoVariant || null;
    if (fontFamily !== undefined) updates.fontFamily = fontFamily || null;
    if (fontWeight !== undefined) updates.fontWeight = fontWeight || null;
    if (fontStyle !== undefined) updates.fontStyle = fontStyle || null;
    if (fontUsage !== undefined) updates.fontUsage = fontUsage || null;

    const row = await db.transaction(async tx => {
    const [updated] = await tx.update(brandAssets)
      .set(updates)
      .where(and(
        eq(brandAssets.id, req.params.id),
        eq(brandAssets.tenantDomain, ctx.tenantDomain),
        eq(brandAssets.marketId, ctx.marketId),
      ))
      .returning();
    if (updated) {
      if (fileUrl !== undefined || fileType !== undefined || fileSize !== undefined) {
        await syncEventVisualAsset(tx, updated);
      }
      if (status === "archived") await archiveEventAssetSelections(tx, updated.id, ctx.tenantDomain);
    }
    return updated;
    });
    if (!row) return res.status(404).json({ error: "Not found" });
    if (productTagIds !== undefined) {
      await db.delete(brandAssetProductTags).where(eq(brandAssetProductTags.assetId, row.id));
      if (productTagIds.length) {
        await db.insert(brandAssetProductTags).values(
          productTagIds.map((tagId: string) => ({ assetId: row.id, tagId }))
        );
      }
    }
    if (solutionAreaIds !== undefined) {
      await db.delete(brandAssetSolutionAreas).where(eq(brandAssetSolutionAreas.assetId, row.id));
      const validAreas = await validSolutionAreaIds(ctx, solutionAreaIds);
      if (validAreas.length) {
        await db.insert(brandAssetSolutionAreas).values(
          validAreas.map(solutionAreaId => ({ assetId: row.id, solutionAreaId }))
        );
      }
    }
    res.json(row);
  });

  app.delete("/api/brand-assets/:id", async (req, res) => {
    if (!await guardFeature(req, res, "brandLibrary")) return;
    const ctx = await getRequestContext(req);
    const conditions = and(
      eq(brandAssets.id, req.params.id),
      eq(brandAssets.tenantDomain, ctx.tenantDomain),
      eq(brandAssets.marketId, ctx.marketId),
    );
    if (req.query.permanent === "true") {
      const [existing] = await db.select({ status: brandAssets.status }).from(brandAssets).where(conditions);
      if (!existing) return res.status(404).json({ error: "Not found" });
      if (existing.status !== "archived") return res.status(400).json({ error: "Only archived assets can be permanently deleted" });
      const eventNames = await eventNamesForAssets([req.params.id], ctx.tenantDomain);
      if (eventNames.has(req.params.id)) return res.status(409).json({
        error: "This image is linked to an event. Keep it archived to preserve event and post references.",
      });
      await db.delete(brandAssets).where(conditions);
    } else {
      await db.transaction(async tx => {
      await tx.update(brandAssets)
        .set({ status: "archived", updatedAt: new Date() })
        .where(conditions);
      // A library archive removes event selections, never deletes stored files
      // or modifies already-generated/published post image URLs.
      const [owned] = await tx.select({ id: brandAssets.id }).from(brandAssets).where(conditions);
      if (owned) await archiveEventAssetSelections(tx, owned.id, ctx.tenantDomain);
      });
    }
    res.status(204).send();
  });

  // ══════════════════════════════════════════════════════════
  // SOCIAL ACCOUNTS
  // ══════════════════════════════════════════════════════════

  app.get("/api/social-accounts", async (req, res) => {
    if (!await guardFeature(req, res, "socialAccounts")) return;
    const ctx = await getRequestContext(req);
    // Project only the fields the UI needs — never return encrypted token
    // material. Connection state is exposed as a derived `isConnected`
    // boolean. Token expiry / scope strings are also stripped.
    const rows = await db.select({
      id: socialAccounts.id,
      platform: socialAccounts.platform,
      accountName: socialAccounts.accountName,
      accountId: socialAccounts.accountId,
      socialPilotAccountId: socialAccounts.socialPilotAccountId,
      profileUrl: socialAccounts.profileUrl,
      notes: socialAccounts.notes,
      status: socialAccounts.status,
      authorMode: socialAccounts.authorMode,
      authorUrn: socialAccounts.authorUrn,
      availableAuthors: socialAccounts.availableAuthors,
      connectedAt: socialAccounts.connectedAt,
      tokenExpiresAt: socialAccounts.tokenExpiresAt,
      lastPublishError: socialAccounts.lastPublishError,
      publishingPaused: socialAccounts.publishingPaused,
      hasAccessToken: sql<boolean>`(${socialAccounts.encryptedAccessToken} IS NOT NULL)`,
    }).from(socialAccounts)
      .where(and(
        eq(socialAccounts.tenantDomain, ctx.tenantDomain),
        eq(socialAccounts.marketId, ctx.marketId),
        // Default: active accounts only. Settings adds
        // ?includeReconnectNeeded=true so users can actually see and reconnect
        // an account that is blocking their posts, without surfacing retired
        // duplicate rows. ?includeInactive=true remains for editors that need
        // to resolve every historical posting-account reference.
        req.query.includeInactive === "true"
          ? undefined
          : req.query.includeReconnectNeeded === "true"
            ? inArray(socialAccounts.status, ["active", "needs_reconnect"])
            : eq(socialAccounts.status, "active"),
      ))
      .orderBy(socialAccounts.platform, socialAccounts.accountName);
    // Map hasAccessToken → encryptedAccessToken-shaped boolean field for
    // backward-compatibility with the existing UI which just checks truthiness.
    res.json(rows.map(r => ({
      ...r,
      isConnected: r.hasAccessToken === true,
      // Legacy field name kept as boolean indicator (NEVER ciphertext).
      encryptedAccessToken: r.hasAccessToken ? true : null,
    })));
  });

  app.post("/api/social-accounts", async (req, res) => {
    if (!await guardFeature(req, res, "socialAccounts")) return;
    const ctx = await getRequestContext(req);
    const { platform, accountName, socialPilotAccountId, profileUrl, notes } = req.body;
    if (!platform?.trim() || !accountName?.trim()) {
      return res.status(400).json({ error: "platform and accountName are required" });
    }
    const [row] = await db.insert(socialAccounts).values({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      platform: platform.trim(),
      accountName: accountName.trim(),
      socialPilotAccountId: typeof socialPilotAccountId === "string" ? socialPilotAccountId.trim() || null : null,
      profileUrl,
      notes,
      createdBy: ctx.userId,
    } as InsertSocialAccount).returning();
    res.status(201).json(row);
  });

  app.patch("/api/social-accounts/:id", async (req, res) => {
    if (!await guardFeature(req, res, "socialAccounts")) return;
    const ctx = await getRequestContext(req);
    // accountId / authorUrn are OAuth-derived provider identity. Never accept
    // them through account settings: changing an external scheduler ID must not
    // interfere with reconnect, deduplication, or direct publishing.
    const providerIdentityFields = ["accountId", "authorUrn", "authorMode", "availableAuthors"];
    const attemptedProviderIdentityEdit = providerIdentityFields.find(field =>
      Object.prototype.hasOwnProperty.call(req.body ?? {}, field),
    );
    if (attemptedProviderIdentityEdit) {
      return res.status(400).json({ error: "Provider identity is managed by the connected social platform." });
    }
    const patch: Record<string, unknown> = {
      ...buildSocialAccountSettingsPatch(req.body ?? {}),
      updatedAt: new Date(),
    };
    const [row] = await db.update(socialAccounts)
      .set(patch)
      .where(and(
        eq(socialAccounts.id, req.params.id),
        eq(socialAccounts.tenantDomain, ctx.tenantDomain),
        eq(socialAccounts.marketId, ctx.marketId),
      ))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  app.delete("/api/social-accounts/:id", async (req, res) => {
    if (!await guardFeature(req, res, "socialAccounts")) return;
    const ctx = await getRequestContext(req);
    await db.update(socialAccounts)
      .set({ status: "inactive", updatedAt: new Date() })
      .where(and(
        eq(socialAccounts.id, req.params.id),
        eq(socialAccounts.tenantDomain, ctx.tenantDomain),
      ));
    res.status(204).send();
  });

  // ══════════════════════════════════════════════════════════
  // ACCOUNT VOICE PROFILES
  // Per-account voice settings used by AI rewrites and the composer.
  // ══════════════════════════════════════════════════════════

  // Helper: validate framework refs against the three allowed source tables
  // and the current tenant. Returns the cleansed list (drops invalid refs
  // silently — the UI will show what it has, but we never persist garbage).
  async function validateFrameworkRefs(
    refs: VoiceFrameworkRef[] | null | undefined,
    ctx: { tenantDomain: string; marketId: string },
  ): Promise<VoiceFrameworkRef[]> {
    if (!Array.isArray(refs) || refs.length === 0) return [];
    const longFormIds = refs.filter(r => r.kind === "long_form").map(r => r.id);
    const groundingIds = refs.filter(r => r.kind === "grounding").map(r => r.id);
    const globalIds = refs.filter(r => r.kind === "global").map(r => r.id);
    const valid = new Set<string>();
    if (longFormIds.length) {
      const rows = await db.select({ id: longFormRecommendations.id })
        .from(longFormRecommendations)
        .where(and(
          inArray(longFormRecommendations.id, longFormIds),
          eq(longFormRecommendations.tenantDomain, ctx.tenantDomain),
          eq(longFormRecommendations.type, "messaging_framework"),
        ));
      rows.forEach(r => valid.add(`long_form:${r.id}`));
    }
    if (groundingIds.length) {
      const rows = await db.select({ id: groundingDocuments.id, contexts: groundingDocuments.contexts })
        .from(groundingDocuments)
        .where(and(
          inArray(groundingDocuments.id, groundingIds),
          eq(groundingDocuments.tenantDomain, ctx.tenantDomain),
        ));
      rows.forEach(r => {
        if (Array.isArray(r.contexts) && r.contexts.includes("marketing_content")) {
          valid.add(`grounding:${r.id}`);
        }
      });
    }
    if (globalIds.length) {
      const rows = await db.select({ id: globalGroundingDocuments.id, category: globalGroundingDocuments.category })
        .from(globalGroundingDocuments)
        .where(and(
          inArray(globalGroundingDocuments.id, globalIds),
          eq(globalGroundingDocuments.isActive, true),
        ));
      rows.forEach(r => {
        if ((MESSAGING_FRAMEWORK_GLOBAL_CATEGORIES as readonly string[]).includes(r.category)) {
          valid.add(`global:${r.id}`);
        }
      });
    }
    // Preserve original ordering, drop invalids.
    return refs.filter(r => valid.has(`${r.kind}:${r.id}`));
  }

  // Helper: load the social account row (tenant-scoped) and its voice profile,
  // if any. Caller handles the missing-account case.
  async function loadAccount(socialAccountId: string, tenantDomain: string) {
    const [account] = await db.select().from(socialAccounts).where(and(
      eq(socialAccounts.id, socialAccountId),
      eq(socialAccounts.tenantDomain, tenantDomain),
    ));
    return account ?? null;
  }
  async function loadVoiceProfile(socialAccountId: string) {
    const [profile] = await db.select().from(socialAccountVoiceProfiles).where(
      eq(socialAccountVoiceProfiles.socialAccountId, socialAccountId),
    );
    return profile ?? null;
  }

  // GET — return the profile, or a synthetic default if none exists yet
  // (avoids forcing the UI to handle 404 vs empty-state separately).
  app.get("/api/social-accounts/:id/voice-profile", async (req, res) => {
    if (!await guardFeature(req, res, "socialAccounts")) return;
    const ctx = await getRequestContext(req);
    const account = await loadAccount(req.params.id, ctx.tenantDomain);
    if (!account) return res.status(404).json({ error: "Social account not found" });
    const profile = await loadVoiceProfile(account.id);
    if (profile) return res.json(profile);
    // Synthetic default — does NOT create a row. UI saves to materialize.
    res.json({
      socialAccountId: account.id,
      tenantDomain: account.tenantDomain,
      person: account.authorMode === "organization" ? "third" : "first",
      authorPerspective: account.authorMode === "organization" ? "brand" : "individual",
      useBrandWritingPerspective: true,
      toneAttributes: null,
      styleGuidance: null,
      editorialApproach: "auto",
      editorialGuidance: null,
      forbiddenPhrases: null,
      preferredPhrases: null,
      emojiPolicy: "sparing",
      hashtagPolicy: "standard",
      maxLength: null,
      sampleSnippets: [],
      defaultPersonaId: null,
      defaultFrameworkRefs: [],
      isUnsaved: true,
    });
  });

  // PUT — upsert. We accept the full profile shape; partial fields default
  // to current row values (or sensible defaults on first save).
  app.put("/api/social-accounts/:id/voice-profile", async (req, res) => {
    if (!await guardFeature(req, res, "socialAccounts")) return;
    const ctx = await getRequestContext(req);
    const account = await loadAccount(req.params.id, ctx.tenantDomain);
    if (!account) return res.status(404).json({ error: "Social account not found" });
    const profile = await loadVoiceProfile(account.id);

    const body = req.body ?? {};
    let editorialSettings: ReturnType<typeof mergeSocialEditorialSettings>;
    try {
      editorialSettings = mergeSocialEditorialSettings(profile, body);
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
    if (body.useBrandWritingPerspective !== undefined && typeof body.useBrandWritingPerspective !== "boolean") {
      return res.status(400).json({error:"Use brand writing perspective must be true or false"});
    }
    const useBrandWritingPerspective = body.useBrandWritingPerspective
      ?? profile?.useBrandWritingPerspective ?? false;
    const person = (VOICE_PERSON_OPTIONS as readonly string[]).includes(body.person)
      ? body.person : (profile?.person ?? (account.authorMode === "organization" ? "third" : "first"));
    const authorPerspective = (VOICE_AUTHOR_PERSPECTIVES as readonly string[]).includes(body.authorPerspective)
      ? body.authorPerspective : (profile?.authorPerspective ?? (account.authorMode === "organization" ? "brand" : "individual"));
    const emojiPolicy = (VOICE_EMOJI_POLICIES as readonly string[]).includes(body.emojiPolicy)
      ? body.emojiPolicy : (profile?.emojiPolicy ?? "sparing");
    const hashtagPolicy = (VOICE_HASHTAG_POLICIES as readonly string[]).includes(body.hashtagPolicy)
      ? body.hashtagPolicy : (profile?.hashtagPolicy ?? "standard");

    // Sanitize string arrays: trim, drop empties, dedupe, cap length. The
    // caller passes the prior value so each field falls back to its OWN
    // previous value when the incoming payload is malformed (i.e., not an
    // array) — without this, a malformed preferredPhrases would
    // incorrectly inherit forbiddenPhrases.
    const cleanStrArray = (
      v: unknown,
      prior: string[] | null | undefined,
      max = 50,
    ): string[] | null => {
      if (v === null) return null;
      if (!Array.isArray(v)) return prior ?? null;
      const out: string[] = [];
      const seen = new Set<string>();
      for (const item of v) {
        if (typeof item !== "string") continue;
        const t = item.trim();
        if (!t || seen.has(t)) continue;
        seen.add(t);
        out.push(t);
        if (out.length >= max) break;
      }
      return out;
    };

    const sampleSnippets: VoiceSampleSnippet[] = Array.isArray(body.sampleSnippets)
      ? body.sampleSnippets
          .filter((s: any) => s && typeof s.content === "string" && s.content.trim().length > 0)
          .slice(0, 10)
          .map((s: any) => ({ label: typeof s.label === "string" ? s.label.slice(0, 80) : undefined, content: s.content.slice(0, 1000) }))
      : (profile?.sampleSnippets ?? []);

    // Validate persona belongs to this tenant (if supplied).
    let defaultPersonaId: string | null = null;
    if (typeof body.defaultPersonaId === "string" && body.defaultPersonaId) {
      const [persona] = await db.select({ id: personas.id }).from(personas).where(and(
        eq(personas.id, body.defaultPersonaId),
        eq(personas.tenantDomain, ctx.tenantDomain),
      ));
      if (persona) defaultPersonaId = persona.id;
    } else if (body.defaultPersonaId === null) {
      defaultPersonaId = null;
    } else {
      defaultPersonaId = profile?.defaultPersonaId ?? null;
    }

    const defaultFrameworkRefs = body.defaultFrameworkRefs !== undefined
      ? await validateFrameworkRefs(body.defaultFrameworkRefs, ctx)
      : (profile?.defaultFrameworkRefs ?? []);

    const toneAttributes: VoiceToneAttributes | null =
      body.toneAttributes && typeof body.toneAttributes === "object"
        ? Object.fromEntries(
            Object.entries(body.toneAttributes)
              .filter(([, v]) => typeof v === "number" && !Number.isNaN(v))
              .map(([k, v]) => [k, Math.max(0, Math.min(1, v as number))])
          )
        : (body.toneAttributes === null ? null : (profile?.toneAttributes ?? null));

    const maxLength: number | null = typeof body.maxLength === "number" && body.maxLength > 0
      ? Math.floor(body.maxLength)
      : (body.maxLength === null ? null : (profile?.maxLength ?? null));

    const values = {
      socialAccountId: account.id,
      tenantDomain: ctx.tenantDomain,
      ...editorialSettings,
      person,
      authorPerspective,
      useBrandWritingPerspective,
      toneAttributes,
      styleGuidance: typeof body.styleGuidance === "string"
        ? body.styleGuidance.slice(0, 4000)
        : (body.styleGuidance === null ? null : (profile?.styleGuidance ?? null)),
      soundLikeMeInstructions: typeof body.soundLikeMeInstructions === "string"
        ? body.soundLikeMeInstructions.slice(0, 8000)
        : (body.soundLikeMeInstructions === null ? null : (profile?.soundLikeMeInstructions ?? null)),
      forbiddenPhrases: body.forbiddenPhrases !== undefined ? cleanStrArray(body.forbiddenPhrases, profile?.forbiddenPhrases) : (profile?.forbiddenPhrases ?? null),
      preferredPhrases: body.preferredPhrases !== undefined ? cleanStrArray(body.preferredPhrases, profile?.preferredPhrases) : (profile?.preferredPhrases ?? null),
      emojiPolicy,
      hashtagPolicy,
      maxLength,
      sampleSnippets,
      defaultPersonaId,
      defaultFrameworkRefs,
      createdBy: profile?.createdBy ?? ctx.userId,
      updatedAt: new Date(),
    };

    if (profile) {
      const [row] = await db.update(socialAccountVoiceProfiles)
        .set(values)
        .where(eq(socialAccountVoiceProfiles.id, profile.id))
        .returning();
      return res.json(row);
    }
    const [row] = await db.insert(socialAccountVoiceProfiles)
      .values({ id: randomUUID(), ...values } as InsertSocialAccountVoiceProfile)
      .returning();
    res.status(201).json(row);
  });

  // DELETE — reset to defaults by removing the row. Next GET returns the
  // synthetic default again. Safe because no FK from generatedPosts (we
  // snapshot voice into the post row at schedule time).
  app.delete("/api/social-accounts/:id/voice-profile", async (req, res) => {
    if (!await guardFeature(req, res, "socialAccounts")) return;
    const ctx = await getRequestContext(req);
    const account = await loadAccount(req.params.id, ctx.tenantDomain);
    if (!account) return res.status(404).json({ error: "Social account not found" });
    await db.delete(socialAccountVoiceProfiles)
      .where(eq(socialAccountVoiceProfiles.socialAccountId, account.id));
    res.status(204).send();
  });

  // ══════════════════════════════════════════════════════════
  // MESSAGING FRAMEWORK PICKER (unified across three sources)
  // Returns long-form messaging frameworks, marketing-tagged grounding
  // documents, and global brand-voice/marketing-guideline docs in one list,
  // tenant-scoped where applicable. Used by the voice profile defaults and
  // (later) the composer's per-rewrite framework picker.
  // ══════════════════════════════════════════════════════════
  app.get("/api/messaging-frameworks/available", async (req, res) => {
    if (!await guardFeature(req, res, "socialAccounts")) return;
    const ctx = await getRequestContext(req);

    const [longForm, grounding, global] = await Promise.all([
      db.select({
        id: longFormRecommendations.id,
        label: sql<string>`COALESCE(NULLIF(${longFormRecommendations.type}, ''), 'Messaging Framework')`,
        marketId: longFormRecommendations.marketId,
        updatedAt: longFormRecommendations.updatedAt,
      }).from(longFormRecommendations)
        .where(and(
          eq(longFormRecommendations.tenantDomain, ctx.tenantDomain),
          eq(longFormRecommendations.type, "messaging_framework"),
          eq(longFormRecommendations.status, "generated"),
        )),
      db.select({
        id: groundingDocuments.id,
        name: groundingDocuments.name,
        scope: groundingDocuments.scope,
        marketId: groundingDocuments.marketId,
        contexts: groundingDocuments.contexts,
        updatedAt: groundingDocuments.updatedAt,
      }).from(groundingDocuments)
        .where(eq(groundingDocuments.tenantDomain, ctx.tenantDomain)),
      db.select({
        id: globalGroundingDocuments.id,
        name: globalGroundingDocuments.name,
        category: globalGroundingDocuments.category,
        updatedAt: globalGroundingDocuments.updatedAt,
      }).from(globalGroundingDocuments)
        .where(and(
          eq(globalGroundingDocuments.isActive, true),
          inArray(globalGroundingDocuments.category, MESSAGING_FRAMEWORK_GLOBAL_CATEGORIES as unknown as string[]),
        )),
    ]);

    const items = [
      ...longForm.map(r => ({
        kind: "long_form" as const,
        id: r.id,
        label: "Messaging Framework",
        scope: r.marketId === ctx.marketId ? "market" : "tenant",
        marketScoped: r.marketId === ctx.marketId,
        updatedAt: r.updatedAt,
      })),
      ...grounding
        .filter(r => Array.isArray(r.contexts) && r.contexts.includes("marketing_content"))
        .map(r => ({
          kind: "grounding" as const,
          id: r.id,
          label: r.name,
          scope: r.marketId ? (r.marketId === ctx.marketId ? "market" : "tenant") : "tenant",
          marketScoped: r.marketId === ctx.marketId,
          updatedAt: r.updatedAt,
        })),
      ...global.map(r => ({
        kind: "global" as const,
        id: r.id,
        label: r.name,
        category: r.category,
        scope: "global",
        marketScoped: false,
        updatedAt: r.updatedAt,
      })),
    ];

    // Market-scoped first, then tenant, then global. Secondary sort by recency.
    const scopeRank = { market: 0, tenant: 1, global: 2 } as const;
    items.sort((a, b) => {
      const sa = scopeRank[(a.scope as keyof typeof scopeRank)] ?? 3;
      const sb = scopeRank[(b.scope as keyof typeof scopeRank)] ?? 3;
      if (sa !== sb) return sa - sb;
      const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      return tb - ta;
    });

    res.json({ items });
  });

  // ══════════════════════════════════════════════════════════
  // CAMPAIGNS
  // ══════════════════════════════════════════════════════════

  app.get("/api/campaigns", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);

      // Auto-close any campaigns whose end date has passed and are still active.
      // Done here (on list load) so the UI always reflects reality without a
      // dedicated cron job.
      await db.update(campaigns)
        .set({ status: "completed", updatedAt: new Date() })
        .where(and(
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          eq(campaigns.marketId, ctx.marketId),
          eq(campaigns.status, "active"),
          isNotNull(campaigns.endDate),
          sql`${campaigns.endDate} < NOW()`,
        ));

      const conditions = [
        eq(campaigns.tenantDomain, ctx.tenantDomain),
        eq(campaigns.marketId, ctx.marketId),
        ne(campaigns.status, "deleted"),
      ];
      const pagination = parsePaginationParams(req);
      if (pagination.q) {
        const pattern = toContainsPattern(pagination.q);
        conditions.push(or(
          ilike(campaigns.name, pattern),
          ilike(campaigns.description, pattern),
        )!);
      }
      const statusFilter = req.query.status as string | undefined;
      if (statusFilter && statusFilter !== "all") {
        conditions.push(eq(campaigns.status, statusFilter));
      }
      const solutionAreaId = req.query.solutionAreaId as string | undefined;
      if (solutionAreaId) {
        const ids = solutionAreaId.split(",").filter(Boolean);
        if (ids.length) {
          const links = await db.select({ campaignId: campaignSolutionAreas.campaignId })
            .from(campaignSolutionAreas)
            .where(inArray(campaignSolutionAreas.solutionAreaId, ids));
          const matchedIds = Array.from(new Set(links.map(l => l.campaignId)));
          if (matchedIds.length === 0) {
            conditions.push(sql`false`);
          } else {
            conditions.push(inArray(campaigns.id, matchedIds));
          }
        }
      }
      const where = and(...conditions);

      // Helper: fetch postCount + briefCount for a list of campaign ids
      async function fetchCampaignCounts(ids: string[]): Promise<{
        childCountMap: Map<string, number>;
        postCountMap: Map<string, number>;
        briefCountMap: Map<string, number>;
      }> {
        if (ids.length === 0) {
          return {
            childCountMap: new Map(),
            postCountMap: new Map(),
            briefCountMap: new Map(),
          };
        }
        const [childCountRows, postCountRows, briefCountRows] = await Promise.all([
          db.select({ parentCampaignId: campaigns.parentCampaignId, value: count() })
            .from(campaigns)
            .where(and(
              inArray(campaigns.parentCampaignId, ids),
              ne(campaigns.status, "deleted"),
            ))
            .groupBy(campaigns.parentCampaignId),
          db.select({ campaignId: generatedPosts.campaignId, value: count() })
            .from(generatedPosts)
            .where(inArray(generatedPosts.campaignId, ids))
            .groupBy(generatedPosts.campaignId),
          db.select({ campaignId: contentBriefs.campaignId, value: count() })
            .from(contentBriefs)
            .where(and(
              inArray(contentBriefs.campaignId, ids),
              ne(contentBriefs.status, "removed"),
            ))
            .groupBy(contentBriefs.campaignId),
        ]);
        return {
          childCountMap: new Map(childCountRows.map(r => [r.parentCampaignId!, Number(r.value)])),
          postCountMap: new Map(postCountRows.map(r => [r.campaignId!, Number(r.value)])),
          briefCountMap: new Map(briefCountRows.map(r => [r.campaignId!, Number(r.value)])),
        };
      }

      if (!pagination.isPaginated) {
        const rows = await db.select().from(campaigns)
          .where(where)
          .orderBy(desc(campaigns.createdAt));
        const ids = rows.map(r => r.id);
        const { childCountMap, postCountMap, briefCountMap } = await fetchCampaignCounts(ids);
        return res.json(rows.map(r => ({
          ...r,
          childCount: childCountMap.get(r.id) ?? 0,
          postCount: postCountMap.get(r.id) ?? 0,
          briefCount: briefCountMap.get(r.id) ?? 0,
        })));
      }

      const [{ value: total }] = await db.select({ value: count() }).from(campaigns).where(where);
      const items = await db.select().from(campaigns)
        .where(where)
        .orderBy(desc(campaigns.createdAt))
        .limit(pagination.limit)
        .offset(pagination.offset);
      const ids = items.map(r => r.id);
      const { childCountMap, postCountMap, briefCountMap } = await fetchCampaignCounts(ids);
      const itemsWithCount = items.map(r => ({
        ...r,
        childCount: childCountMap.get(r.id) ?? 0,
        postCount: postCountMap.get(r.id) ?? 0,
        briefCount: briefCountMap.get(r.id) ?? 0,
      }));
      res.json(buildPaginatedEnvelope(itemsWithCount, Number(total), pagination));
    } catch (err: any) {
      console.error("[Campaigns List Error]", err.message);
      res.status(500).json({ error: "Failed to load campaigns" });
    }
  });

  app.get("/api/campaigns/:id", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(
          eq(campaigns.id, req.params.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          ne(campaigns.status, "deleted"),
        ));
      if (!campaign) return res.status(404).json({ error: "Not found" });

      const [assets, pinnedBrandAssets, socialAccts, areaLinks, childCampaigns, parentCampaign] = await Promise.all([
        db.select().from(campaignAssets)
          .where(eq(campaignAssets.campaignId, campaign.id))
          .orderBy(campaignAssets.sortOrder),
        db.select().from(campaignBrandAssets)
          .where(eq(campaignBrandAssets.campaignId, campaign.id))
          .orderBy(campaignBrandAssets.sortOrder),
        db.select().from(campaignSocialAccounts)
          .where(eq(campaignSocialAccounts.campaignId, campaign.id)),
        db.select().from(campaignSolutionAreas)
          .where(eq(campaignSolutionAreas.campaignId, campaign.id)),
        // Children
        db.select().from(campaigns)
          .where(and(
            eq(campaigns.parentCampaignId, campaign.id),
            eq(campaigns.tenantDomain, ctx.tenantDomain),
            ne(campaigns.status, "deleted"),
          ))
          .orderBy(desc(campaigns.createdAt)),
        // Parent (if this campaign is a child)
        campaign.parentCampaignId
          ? db.select({ id: campaigns.id, name: campaigns.name, status: campaigns.status })
              .from(campaigns)
              .where(and(
                eq(campaigns.id, campaign.parentCampaignId),
                eq(campaigns.tenantDomain, ctx.tenantDomain),
              ))
          : Promise.resolve([] as Array<{ id: string; name: string; status: string }>),
      ]);

      // Rollup scope: this campaign + all direct children
      const scopeIds = [campaign.id, ...childCampaigns.map(c => c.id)];

      const [emailRows, postRows, assetRows] = await Promise.all([
        // Rollup: email count across scope
        db.select({ value: count() }).from(generatedEmails)
          .where(inArray(generatedEmails.campaignId, scopeIds)),
        // Rollup: posts (for count + batch keys) across scope
        db.select({
          generationJobId: generatedPosts.generationJobId,
          variantGroup: generatedPosts.variantGroup,
          conferenceId: generatedPosts.conferenceId,
        }).from(generatedPosts)
          .where(and(
            inArray(generatedPosts.campaignId, scopeIds),
            notInArray(generatedPosts.status, ["deleted", "rejected"]),
          )),
        // Rollup: assets by type (from campaign_assets → content_assets) across scope
        db.select({ assetType: contentAssets.assetType })
          .from(campaignAssets)
          .innerJoin(contentAssets, eq(campaignAssets.assetId, contentAssets.id))
          .where(inArray(campaignAssets.campaignId, scopeIds)),
      ]);

      // Compute rollup summary
      const emailCount = Number(emailRows[0]?.value ?? 0);
      const postCount = postRows.length;

      const batchKeys = new Set<string>();
      for (const p of postRows) {
        if (p.generationJobId) batchKeys.add(`job_${p.generationJobId}`);
        else if (p.variantGroup) batchKeys.add(`variant_${p.variantGroup}`);
        else if (p.conferenceId) batchKeys.add(`conf_${p.conferenceId}`);
      }
      const batchCount = batchKeys.size;

      const assetsByType: Record<string, number> = {};
      for (const a of assetRows) {
        assetsByType[a.assetType] = (assetsByType[a.assetType] || 0) + 1;
      }

      res.json({
        ...campaign,
        assets,
        pinnedBrandAssets,
        socialAccounts: socialAccts,
        solutionAreaIds: areaLinks.map(a => a.solutionAreaId),
        // Rollup
        rollup: { emailCount, postCount, batchCount, assetsByType },
        // Parent/child hierarchy
        children: childCampaigns,
        parentCampaign: parentCampaign.length > 0 ? parentCampaign[0] : null,
      });
    } catch (err: any) {
      console.error("[Campaign Detail Error]", err.message);
      res.status(500).json({ error: "Failed to load campaign" });
    }
  });

  app.post("/api/campaigns", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const { name, description, startDate, endDate, numberOfDays, includeSaturday, includeSunday, briefOnlyMode, assetIds, socialAccountIds, productIds, solutionAreaIds, campaignType, objective, goal, audiencePersonaIds, foundingSignalsInput } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "name is required" });

      const resolvedCampaignType: CampaignType = CAMPAIGN_TYPES.includes(campaignType)
        ? campaignType
        : "theme";
      const validPersonaIds = await validAudiencePersonaIds(ctx, audiencePersonaIds);

      // Freeze the news + intelligence action items that founded this campaign
      // (from ideation when adopted, else the latest published briefing).
      const foundingSignals = await captureFoundingSignals({
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId || undefined,
        ideation: foundingSignalsInput && typeof foundingSignalsInput === "object" ? foundingSignalsInput : null,
      });

      const validAssetIds: string[] = [];
      if (Array.isArray(assetIds) && assetIds.length > 0) {
        const found = await db.select({ id: contentAssets.id }).from(contentAssets)
          .where(and(
            inArray(contentAssets.id, assetIds),
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
            eq(contentAssets.marketId, ctx.marketId),
          ));
        validAssetIds.push(...found.map(f => f.id));
      }

      const validSocialIds: string[] = [];
      if (Array.isArray(socialAccountIds) && socialAccountIds.length > 0) {
        const socialConditions: any[] = [
          inArray(socialAccounts.id, socialAccountIds),
          eq(socialAccounts.tenantDomain, ctx.tenantDomain),
        ];
        if (ctx.marketId) socialConditions.push(eq(socialAccounts.marketId, ctx.marketId));
        const found = await db.select({ id: socialAccounts.id }).from(socialAccounts)
          .where(and(...socialConditions));
        validSocialIds.push(...found.map(f => f.id));
      }

      if (Array.isArray(assetIds) && validAssetIds.length !== new Set(assetIds).size) {
        return res.status(400).json({ error: "Some selected assets are no longer available in this tenant and market. Refresh the selection before creating a campaign." });
      }
      if (Array.isArray(socialAccountIds) && validSocialIds.length !== new Set(socialAccountIds).size) {
        return res.status(400).json({ error: "Some selected publishing accounts are no longer available in this market." });
      }
      const campaignId = randomUUID();

      await db.transaction(async (tx) => {
        await tx.insert(campaigns).values({
          id: campaignId,
          tenantDomain: ctx.tenantDomain,
          marketId: ctx.marketId,
          name: name.trim(),
          description: description || null,
          campaignType: resolvedCampaignType,
          objective: typeof objective === "string" && objective.trim() ? objective.trim() : null,
          goal: typeof goal === "string" && goal.trim() ? goal.trim() : null,
          audiencePersonaIds: validPersonaIds.length ? validPersonaIds : null,
          startDate: startDate ? new Date(startDate) : null,
          endDate: endDate ? new Date(endDate) : null,
          numberOfDays: numberOfDays ?? null,
          includeSaturday: includeSaturday ?? false,
          includeSunday: includeSunday ?? false,
          briefOnlyMode: briefOnlyMode === true,
          productIds: Array.isArray(productIds) ? productIds : null,
          foundingSignals,
          createdBy: ctx.userId,
        } as InsertCampaign);

        if (validAssetIds.length > 0) {
          await tx.insert(campaignAssets).values(
            validAssetIds.map((assetId, idx) => ({
              id: randomUUID(),
              campaignId,
              assetId,
              sortOrder: idx,
            } as InsertCampaignAsset))
          );
        }

        if (validSocialIds.length > 0) {
          await tx.insert(campaignSocialAccounts).values(
            validSocialIds.map((socialAccountId) => ({
              id: randomUUID(),
              campaignId,
              socialAccountId,
            } as InsertCampaignSocialAccount))
          );
        }

        if (Array.isArray(solutionAreaIds) && solutionAreaIds.length > 0) {
          const validAreas = await tx.select({ id: solutionAreas.id }).from(solutionAreas)
            .where(and(
              inArray(solutionAreas.id, solutionAreaIds),
              eq(solutionAreas.tenantDomain, ctx.tenantDomain),
              eq(solutionAreas.marketId, ctx.marketId),
            ));
          if (validAreas.length > 0) {
            await tx.insert(campaignSolutionAreas).values(
              validAreas.map(a => ({ campaignId, solutionAreaId: a.id }))
            );
          }
        }
      });

      const [row] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
      res.status(201).json(row);
    } catch (err: any) {
      console.error("[Campaign Create Error]", err.message, err.stack);
      res.status(500).json({ error: "Failed to create campaign" });
    }
  });

  app.patch("/api/campaigns/:id", async (req, res) => {
    try {
      if (!await guardFeature(req, res, "campaigns")) return;
      const ctx = await getRequestContext(req);
      const { name, description, status, startDate, endDate, numberOfDays, includeSaturday, includeSunday, briefOnlyMode, productIds, alwaysHashtags, solutionAreaIds, campaignType, objective, goal, audiencePersonaIds, parentCampaignId, thematicUrl, thematicBrief } = req.body;
      const updateData: any = { updatedAt: new Date() };
      if (name !== undefined) updateData.name = name;
      if (description !== undefined) updateData.description = description;
      if (thematicUrl !== undefined) updateData.thematicUrl = typeof thematicUrl === "string" && thematicUrl.trim() ? thematicUrl.trim() : null;
      if (thematicBrief !== undefined) updateData.thematicBrief = typeof thematicBrief === "string" && thematicBrief.trim() ? thematicBrief.trim() : null;
      if (status !== undefined) updateData.status = status;
      if (campaignType !== undefined && CAMPAIGN_TYPES.includes(campaignType)) updateData.campaignType = campaignType;
      if (objective !== undefined) updateData.objective = typeof objective === "string" && objective.trim() ? objective.trim() : null;
      if (goal !== undefined) updateData.goal = typeof goal === "string" && goal.trim() ? goal.trim() : null;
      if (audiencePersonaIds !== undefined) {
        const validPersonaIds = await validAudiencePersonaIds(ctx, audiencePersonaIds);
        updateData.audiencePersonaIds = validPersonaIds.length ? validPersonaIds : null;
      }
      if (startDate !== undefined) updateData.startDate = startDate ? new Date(startDate) : null;
      if (endDate !== undefined) updateData.endDate = endDate ? new Date(endDate) : null;
      if (numberOfDays !== undefined) updateData.numberOfDays = numberOfDays;
      if (includeSaturday !== undefined) updateData.includeSaturday = includeSaturday;
      if (includeSunday !== undefined) updateData.includeSunday = includeSunday;
      if (briefOnlyMode !== undefined) updateData.briefOnlyMode = briefOnlyMode === true;
      if (productIds !== undefined) updateData.productIds = Array.isArray(productIds) ? productIds : null;
      if (alwaysHashtags !== undefined) updateData.alwaysHashtags = Array.isArray(alwaysHashtags) ? alwaysHashtags : [];
      // Parent/child: allow setting or clearing parentCampaignId
      if (parentCampaignId !== undefined) {
        if (parentCampaignId === null || parentCampaignId === "") {
          updateData.parentCampaignId = null;
        } else {
          // Validate the parent belongs to same tenant and is not the same campaign
          if (parentCampaignId === req.params.id) {
            return res.status(400).json({ error: "A campaign cannot be its own parent" });
          }
          const [parent] = await db.select({ id: campaigns.id }).from(campaigns)
            .where(and(
              eq(campaigns.id, parentCampaignId),
              eq(campaigns.tenantDomain, ctx.tenantDomain),
              ne(campaigns.status, "deleted"),
            ));
          if (!parent) return res.status(400).json({ error: "Parent campaign not found in this tenant" });
          updateData.parentCampaignId = parentCampaignId;
        }
      }
      const [row] = await db.update(campaigns)
        .set(updateData)
        .where(and(
          eq(campaigns.id, req.params.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          eq(campaigns.marketId, ctx.marketId),
        ))
        .returning();
      if (!row) return res.status(404).json({ error: "Not found" });

      // When a campaign is marked completed, auto-publish its in-flight briefs
      // so they leave the Approved column and move to Published/Sent (live).
      if (status === "completed") {
        await db.update(contentBriefs)
          .set({ status: "published", updatedAt: new Date() })
          .where(and(
            eq(contentBriefs.campaignId, row.id),
            ne(contentBriefs.status, "removed"),
            ne(contentBriefs.status, "published"),
          ));
      }

      if (solutionAreaIds !== undefined) {
        await db.delete(campaignSolutionAreas).where(eq(campaignSolutionAreas.campaignId, row.id));
        const validAreas = await validSolutionAreaIds(ctx, solutionAreaIds);
        if (validAreas.length > 0) {
          await db.insert(campaignSolutionAreas).values(
            validAreas.map(solutionAreaId => ({ campaignId: row.id, solutionAreaId }))
          );
        }
      }
      res.json(row);
    } catch (err: any) {
      console.error("[PATCH /api/campaigns/:id]", err);
      res.status(500).json({ error: "Failed to update campaign", detail: err?.message });
    }
  });

  // Refresh founding signals from the current intelligence briefing (no AI cost)
  app.post("/api/campaigns/:id/refresh-founding-signals", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [existing] = await db.select({ id: campaigns.id }).from(campaigns)
        .where(and(
          eq(campaigns.id, req.params.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          eq(campaigns.marketId, ctx.marketId),
          ne(campaigns.status, "deleted"),
        ));
      if (!existing) return res.status(404).json({ error: "Campaign not found" });

      const foundingSignals = await captureFoundingSignals({
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId,
      });

      const [updated] = await db.update(campaigns)
        .set({ foundingSignals, updatedAt: new Date() })
        .where(eq(campaigns.id, req.params.id))
        .returning();

      res.json(updated);
    } catch (err: any) {
      console.error("[POST /api/campaigns/:id/refresh-founding-signals]", err);
      res.status(500).json({ error: "Failed to refresh founding signals", detail: err?.message });
    }
  });

  // Save edited founding signals (after user removes individual items)
  app.patch("/api/campaigns/:id/founding-signals", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [existing] = await db.select({ id: campaigns.id, foundingSignals: campaigns.foundingSignals }).from(campaigns)
        .where(and(
          eq(campaigns.id, req.params.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          eq(campaigns.marketId, ctx.marketId),
          ne(campaigns.status, "deleted"),
        ));
      if (!existing) return res.status(404).json({ error: "Campaign not found" });

      const current = existing.foundingSignals as any;
      if (!current) return res.status(400).json({ error: "No founding signals to update" });

      const { removeNewsIndex, removeActionIndex, removeIdeaIndex } = req.body;
      const updated = { ...current };

      if (typeof removeNewsIndex === "number" && Array.isArray(updated.newsArticles)) {
        updated.newsArticles = updated.newsArticles.filter((_: any, i: number) => i !== removeNewsIndex);
      }
      if (typeof removeActionIndex === "number" && Array.isArray(updated.actionItems)) {
        updated.actionItems = updated.actionItems.filter((_: any, i: number) => i !== removeActionIndex);
      }
      if (typeof removeIdeaIndex === "number" && Array.isArray(updated.ideaSignals)) {
        updated.ideaSignals = updated.ideaSignals.filter((_: any, i: number) => i !== removeIdeaIndex);
      }

      const [saved] = await db.update(campaigns)
        .set({ foundingSignals: updated, updatedAt: new Date() })
        .where(eq(campaigns.id, req.params.id))
        .returning();

      res.json(saved);
    } catch (err: any) {
      console.error("[PATCH /api/campaigns/:id/founding-signals]", err);
      res.status(500).json({ error: "Failed to update founding signals", detail: err?.message });
    }
  });

  // Link a child campaign to this campaign (sets child's parentCampaignId)
  app.post("/api/campaigns/:id/children", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const parentId = req.params.id;
      const { childId } = req.body;
      if (!childId) return res.status(400).json({ error: "childId is required" });
      if (childId === parentId) return res.status(400).json({ error: "A campaign cannot be its own child" });

      // Verify parent exists and belongs to tenant
      const [parent] = await db.select({ id: campaigns.id }).from(campaigns)
        .where(and(
          eq(campaigns.id, parentId),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          ne(campaigns.status, "deleted"),
        ));
      if (!parent) return res.status(404).json({ error: "Parent campaign not found" });

      // Verify child exists, belongs to tenant
      const [child] = await db.select().from(campaigns)
        .where(and(
          eq(campaigns.id, childId),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          ne(campaigns.status, "deleted"),
        ));
      if (!child) return res.status(404).json({ error: "Child campaign not found" });
      if (child.parentCampaignId && child.parentCampaignId !== parentId) {
        return res.status(400).json({ error: "Campaign is already linked to a different parent" });
      }

      // Cycle prevention: walk the ancestor chain of parentId.
      // If we encounter childId anywhere in the chain, linking would create a loop.
      {
        const allForTenant = await db
          .select({ id: campaigns.id, parentCampaignId: campaigns.parentCampaignId })
          .from(campaigns)
          .where(and(
            eq(campaigns.tenantDomain, ctx.tenantDomain),
            ne(campaigns.status, "deleted"),
          ));
        const parentMap = new Map(allForTenant.map(c => [c.id, c.parentCampaignId]));
        let cursor: string | null = parentId;
        while (cursor !== null) {
          if (cursor === childId) {
            return res.status(400).json({ error: "Cannot link: this would create a circular hierarchy" });
          }
          cursor = parentMap.get(cursor) ?? null;
        }
      }

      const [updated] = await db.update(campaigns)
        .set({ parentCampaignId: parentId, updatedAt: new Date() })
        .where(eq(campaigns.id, childId))
        .returning();
      res.json(updated);
    } catch (err: any) {
      console.error("[POST /api/campaigns/:id/children]", err);
      res.status(500).json({ error: "Failed to link child campaign" });
    }
  });

  // Unlink a child campaign from this campaign (clears child's parentCampaignId)
  app.delete("/api/campaigns/:id/children/:childId", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [updated] = await db.update(campaigns)
        .set({ parentCampaignId: null, updatedAt: new Date() })
        .where(and(
          eq(campaigns.id, req.params.childId),
          eq(campaigns.parentCampaignId, req.params.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
        ))
        .returning();
      if (!updated) return res.status(404).json({ error: "Child campaign not found or not linked to this parent" });
      res.json(updated);
    } catch (err: any) {
      console.error("[DELETE /api/campaigns/:id/children/:childId]", err);
      res.status(500).json({ error: "Failed to unlink child campaign" });
    }
  });

  app.delete("/api/campaigns/:id", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      await db.update(campaigns)
        .set({ status: "deleted", updatedAt: new Date() })
        .where(and(
          eq(campaigns.id, req.params.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
        ));
      res.status(204).send();
    } catch (err: any) {
      console.error("[Campaign Delete Error]", err.message);
      res.status(500).json({ error: "Failed to delete campaign" });
    }
  });

  // Campaign Duplication
  app.post("/api/campaigns/:id/duplicate", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [source] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!source) return res.status(404).json({ error: "Campaign not found" });

      const newId = randomUUID();
      await db.transaction(async (tx) => {
        await tx.insert(campaigns).values({
          id: newId,
          tenantDomain: ctx.tenantDomain,
          marketId: ctx.marketId,
          name: `${source.name} (Copy)`,
          description: source.description,
          campaignType: source.campaignType,
          objective: source.objective,
          goal: source.goal,
          audiencePersonaIds: source.audiencePersonaIds,
          startDate: source.startDate,
          endDate: source.endDate,
          numberOfDays: source.numberOfDays,
          includeSaturday: source.includeSaturday,
          includeSunday: source.includeSunday,
          productIds: source.productIds,
          status: "draft",
          createdBy: ctx.userId,
        } as InsertCampaign);

        const sourceAssets = await tx.select().from(campaignAssets)
          .where(eq(campaignAssets.campaignId, source.id));
        if (sourceAssets.length > 0) {
          await tx.insert(campaignAssets).values(
            sourceAssets.map(a => ({
              id: randomUUID(),
              campaignId: newId,
              assetId: a.assetId,
              overrideTitle: a.overrideTitle,
              overrideContent: a.overrideContent,
              sortOrder: a.sortOrder,
            } as InsertCampaignAsset))
          );
        }

        const sourceSocial = await tx.select().from(campaignSocialAccounts)
          .where(eq(campaignSocialAccounts.campaignId, source.id));
        if (sourceSocial.length > 0) {
          await tx.insert(campaignSocialAccounts).values(
            sourceSocial.map(s => ({
              id: randomUUID(),
              campaignId: newId,
              socialAccountId: s.socialAccountId,
            } as InsertCampaignSocialAccount))
          );
        }

        const sourceAreas = await tx.select().from(campaignSolutionAreas)
          .where(eq(campaignSolutionAreas.campaignId, source.id));
        if (sourceAreas.length > 0) {
          await tx.insert(campaignSolutionAreas).values(
            sourceAreas.map(a => ({ campaignId: newId, solutionAreaId: a.solutionAreaId }))
          );
        }
      });

      const [row] = await db.select().from(campaigns).where(eq(campaigns.id, newId));
      res.status(201).json(row);
    } catch (err: any) {
      console.error("[Campaign Duplicate Error]", err.message);
      res.status(500).json({ error: "Failed to duplicate campaign" });
    }
  });

  // Campaign Assets

  app.post("/api/campaigns/:id/assets", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(
          eq(campaigns.id, req.params.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          eq(campaigns.marketId, ctx.marketId),
        ));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { assetId, assetIds, overrideTitle, overrideContent, sortOrder } = req.body;

      const idsToAdd: string[] = Array.isArray(assetIds) ? assetIds : assetId ? [assetId] : [];
      if (idsToAdd.length === 0) return res.status(400).json({ error: "assetId or assetIds is required" });

      const rows: any[] = [];
      for (let i = 0; i < idsToAdd.length; i++) {
        const aid = idsToAdd[i];
        const [asset] = await db.select().from(contentAssets)
          .where(and(
            eq(contentAssets.id, aid),
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
            eq(contentAssets.marketId, ctx.marketId),
          ));
        if (!asset) continue;
        const existing = await db.select().from(campaignAssets)
          .where(and(eq(campaignAssets.campaignId, campaign.id), eq(campaignAssets.assetId, aid)));
        if (existing.length > 0) continue;
        const [row] = await db.insert(campaignAssets).values({
          id: randomUUID(),
          campaignId: campaign.id,
          assetId: aid,
          overrideTitle: idsToAdd.length === 1 ? overrideTitle : undefined,
          overrideContent: idsToAdd.length === 1 ? overrideContent : undefined,
          sortOrder: sortOrder ?? i,
        } as InsertCampaignAsset).returning();
        rows.push(row);
      }
      res.status(201).json(rows.length === 1 ? rows[0] : rows);
    } catch (err: any) {
      console.error("[Campaign Assets Add Error]", err.message);
      res.status(500).json({ error: "Failed to add campaign assets" });
    }
  });

  app.patch("/api/campaigns/:campaignId/assets/:assetId", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { overrideTitle, overrideContent, sortOrder } = req.body;
      const [row] = await db.update(campaignAssets)
        .set({ overrideTitle, overrideContent, sortOrder })
        .where(and(
          eq(campaignAssets.campaignId, campaign.id),
          eq(campaignAssets.assetId, req.params.assetId),
        ))
        .returning();
      if (!row) return res.status(404).json({ error: "Not found" });
      res.json(row);
    } catch (err: any) {
      console.error("[Campaign Asset Update Error]", err.message);
      res.status(500).json({ error: "Failed to update campaign asset" });
    }
  });

  app.delete("/api/campaigns/:campaignId/assets/:assetId", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      await db.delete(campaignAssets)
        .where(and(
          eq(campaignAssets.campaignId, campaign.id),
          eq(campaignAssets.assetId, req.params.assetId),
        ));
      res.status(204).send();
    } catch (err: any) {
      console.error("[Campaign Asset Delete Error]", err.message);
      res.status(500).json({ error: "Failed to remove campaign asset" });
    }
  });

  // Campaign ↔ Brand Asset (Visual/Brand Assets library) routes

  app.post("/api/campaigns/:id/brand-assets", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(
          eq(campaigns.id, req.params.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          eq(campaigns.marketId, ctx.marketId),
        ));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { brandAssetId } = req.body;
      if (!brandAssetId) return res.status(400).json({ error: "brandAssetId is required" });
      // Verify the brand asset belongs to this tenant
      const [ba] = await db.select({ id: brandAssets.id }).from(brandAssets)
        .where(and(eq(brandAssets.id, brandAssetId), eq(brandAssets.tenantDomain, ctx.tenantDomain)));
      if (!ba) return res.status(404).json({ error: "Brand asset not found" });
      // Idempotent: skip if already pinned
      const [existing] = await db.select().from(campaignBrandAssets)
        .where(and(eq(campaignBrandAssets.campaignId, campaign.id), eq(campaignBrandAssets.brandAssetId, brandAssetId)));
      if (existing) return res.json(existing);
      const [row] = await db.insert(campaignBrandAssets).values({
        campaignId: campaign.id,
        brandAssetId,
        sortOrder: 0,
      }).returning();
      res.status(201).json(row);
    } catch (err: any) {
      console.error("[Campaign Brand Asset Add Error]", err.message);
      res.status(500).json({ error: "Failed to add brand asset to campaign" });
    }
  });

  app.delete("/api/campaigns/:id/brand-assets/:brandAssetId", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      await db.delete(campaignBrandAssets)
        .where(and(
          eq(campaignBrandAssets.campaignId, campaign.id),
          eq(campaignBrandAssets.brandAssetId, req.params.brandAssetId),
        ));
      res.status(204).send();
    } catch (err: any) {
      console.error("[Campaign Brand Asset Delete Error]", err.message);
      res.status(500).json({ error: "Failed to remove brand asset from campaign" });
    }
  });

  // Campaign Social Accounts

  app.post("/api/campaigns/:id/social-accounts", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { socialAccountId } = req.body;
      if (!socialAccountId) return res.status(400).json({ error: "socialAccountId is required" });
      const socialAccountConditions = [
        eq(socialAccounts.id, socialAccountId),
        eq(socialAccounts.tenantDomain, ctx.tenantDomain),
      ];
      if (ctx.marketId) {
        socialAccountConditions.push(eq(socialAccounts.marketId, ctx.marketId));
      }
      const [socialAccount] = await db.select().from(socialAccounts).where(and(...socialAccountConditions));
      if (!socialAccount) return res.status(404).json({ error: "Social account not found" });
      if (socialAccount.status !== "active") {
        return res.status(409).json({ error: "Reconnect this social account before adding it to a campaign." });
      }
      const [row] = await db.insert(campaignSocialAccounts).values({
        id: randomUUID(),
        campaignId: campaign.id,
        socialAccountId,
        autoPublish: true,
      } as InsertCampaignSocialAccount).returning();
      res.status(201).json(row);
    } catch (err: any) {
      console.error("[Campaign Social Account Add Error]", err.message);
      res.status(500).json({ error: "Failed to add social account to campaign" });
    }
  });

  app.patch("/api/campaigns/:campaignId/social-accounts/:accountId", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const updates: any = {};
      if (typeof req.body?.autoPublish === "boolean") updates.autoPublish = req.body.autoPublish;
      if (Object.keys(updates).length === 0) return res.status(400).json({ error: "No supported fields to update" });
      await db.update(campaignSocialAccounts).set(updates)
        .where(and(
          eq(campaignSocialAccounts.campaignId, campaign.id),
          eq(campaignSocialAccounts.socialAccountId, req.params.accountId),
        ));
      res.json({ success: true });
    } catch (err: any) {
      console.error("[Campaign Social Account Patch Error]", err.message);
      res.status(500).json({ error: "Failed to update campaign social account" });
    }
  });

  app.delete("/api/campaigns/:campaignId/social-accounts/:accountId", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      await db.delete(campaignSocialAccounts)
        .where(and(
          eq(campaignSocialAccounts.campaignId, campaign.id),
          eq(campaignSocialAccounts.socialAccountId, req.params.accountId),
        ));
      res.status(204).send();
    } catch (err: any) {
      console.error("[Campaign Social Account Delete Error]", err.message);
      res.status(500).json({ error: "Failed to remove social account from campaign" });
    }
  });

  // ══════════════════════════════════════════════════════════
  // GENERATED POSTS — list, update, delete
  // ══════════════════════════════════════════════════════════

  app.get("/api/campaigns/:id/generated-posts", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const posts = await db.select().from(generatedPosts)
        .where(and(eq(generatedPosts.campaignId, campaign.id), eq(generatedPosts.tenantDomain, ctx.tenantDomain)))
        .orderBy(generatedPosts.platform, desc(generatedPosts.createdAt));
      res.json(await resolveSocialPostImages(posts));
    } catch (err: any) {
      console.error("[Generated Posts List Error]", err.message);
      res.status(500).json({ error: "Failed to load generated posts" });
    }
  });

  // Archive stale suggested content briefs — marks 'suggested' briefs older
  // than N days as 'removed' so they stop inflating active planning views and
  // exec summary stats. The AI generates many options; teams only use a few.
  app.post("/api/content-briefs/archive-stale", async (req, res) => {
    if (!await guardFeature(req, res, "editorialCalendar")) return;
    try {
      const ctx = await getRequestContext(req);
      if (denyReadOnly(ctx, res)) return;
      const olderThanDays = Number(req.body?.olderThanDays ?? 30);
      if (!Number.isFinite(olderThanDays) || olderThanDays < 1 || olderThanDays > 365) {
        return res.status(400).json({ error: "olderThanDays must be between 1 and 365" });
      }
      const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
      const rows = await db
        .update(contentBriefs)
        .set({ status: "removed", updatedAt: new Date() })
        .where(
          and(
            eq(contentBriefs.tenantDomain, ctx.tenantDomain),
            eq(contentBriefs.marketId, ctx.marketId),
            eq(contentBriefs.status, "suggested"),
            sql`${contentBriefs.createdAt} < ${cutoff}`,
          ),
        )
        .returning({ id: contentBriefs.id });
      console.log(`[Content Briefs] Archived ${rows.length} stale suggested briefs (>${olderThanDays}d) for ${ctx.tenantDomain}`);
      res.json({ archived: rows.length });
    } catch (err: any) {
      console.error("[Content Briefs Archive Stale Error]", err.message);
      res.status(500).json({ error: "Failed to archive stale briefs" });
    }
  });

  // WS5: archive the campaign's unscheduled draft posts — the excess that the
  // scale generator produced but that never got a slot. Archived posts drop out
  // of planning/calendar/export but are retained until purged.
  app.post("/api/campaigns/:id/archive-unscheduled", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select({ id: campaigns.id }).from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { postIds } = req.body ?? {};
      const scopedIds: string[] = Array.isArray(postIds) && postIds.length > 0 ? postIds : [];
      const baseWhere = and(
        eq(generatedPosts.campaignId, campaign.id),
        eq(generatedPosts.status, "draft"),
        isNull(generatedPosts.scheduledDate),
      );
      const condition = scopedIds.length
        ? and(baseWhere, inArray(generatedPosts.id, scopedIds))
        : baseWhere;
      const rows = await db.update(generatedPosts)
        .set({ status: "archived", updatedAt: new Date() })
        .where(condition)
        .returning({ id: generatedPosts.id });
      res.json({ archived: rows.length });
    } catch (err: any) {
      console.error("[Campaign Archive Unscheduled Error]", err.message);
      res.status(500).json({ error: "Failed to archive unscheduled posts" });
    }
  });

  // WS5: permanently delete this campaign's archived/rejected/deleted posts.
  app.post("/api/campaigns/:id/purge-archived", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select({ id: campaigns.id }).from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const rows = await db.delete(generatedPosts)
        .where(and(
          eq(generatedPosts.campaignId, campaign.id),
          inArray(generatedPosts.status, ["archived", "rejected", "deleted"]),
        ))
        .returning({ id: generatedPosts.id });
      res.json({ purged: rows.length });
    } catch (err: any) {
      console.error("[Campaign Purge Error]", err.message);
      res.status(500).json({ error: "Failed to purge posts" });
    }
  });

  app.put("/api/campaigns/:campaignId/generated-posts/bulk-status", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { status, postIds } = req.body;
      if (!status || !["approved", "rejected"].includes(status)) {
        return res.status(400).json({ error: "Status must be 'approved' or 'rejected'" });
      }
      const scopedIds: string[] = Array.isArray(postIds) && postIds.length > 0 ? postIds : [];
      if (status === "rejected") {
        const baseCondition = and(
          eq(generatedPosts.campaignId, campaign.id),
          ne(generatedPosts.status, "approved"),
        );
        const condition = scopedIds.length
          ? and(baseCondition, inArray(generatedPosts.id, scopedIds))
          : baseCondition;
        // Capture content before deletion so we can find orphaned link slugs
        const postsToDelete = await db.select({ content: generatedPosts.content }).from(generatedPosts).where(condition);
        const rows = await db.delete(generatedPosts).where(condition).returning();
        // Archive any post-wrap marketing links whose slugs appear only in deleted posts
        const slugSet = new Set<string>();
        for (const p of postsToDelete) {
          if (!p.content) continue;
          for (const m of p.content.matchAll(/\/r\/([a-z0-9]+)/gi)) slugSet.add(m[1]);
        }
        if (slugSet.size > 0) {
          await db.update(marketingLinks).set({ status: "archived", updatedAt: new Date() }).where(
            and(eq(marketingLinks.campaignId, campaign.id), eq(marketingLinks.source, "post-wrap"), inArray(marketingLinks.slug, [...slugSet]))
          );
        }
        res.json({ updated: rows.length });
      } else {
        const baseCondition = and(
          eq(generatedPosts.campaignId, campaign.id),
          ne(generatedPosts.status, "deleted"),
          ne(generatedPosts.status, status),
        );
        const condition = scopedIds.length
          ? and(baseCondition, inArray(generatedPosts.id, scopedIds))
          : baseCondition;
        const rows = await db.update(generatedPosts)
          .set({ status, updatedAt: new Date() })
          .where(condition)
          .returning();
        res.json({ updated: rows.length });
      }
    } catch (err: any) {
      console.error("[Generated Posts Bulk Status Error]", err.message);
      res.status(500).json({ error: "Failed to update posts status" });
    }
  });

  // Bulk-assign (or clear) a social account on campaign posts.
  // Body: { socialAccountId: string | null, postIds: string[] (empty = all) }
  app.put("/api/campaigns/:campaignId/generated-posts/bulk-assign-account", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { socialAccountId, postIds } = req.body;
      if (socialAccountId !== null && typeof socialAccountId !== "string") {
        return res.status(400).json({ error: "socialAccountId must be a string or null" });
      }
      // If setting an account, validate the tenant-owned active connection.
      if (socialAccountId) {
        const [ownedAccount] = await db.select({
          id: socialAccounts.id,
          status: socialAccounts.status,
        }).from(socialAccounts)
          .where(and(
            eq(socialAccounts.id, socialAccountId),
            eq(socialAccounts.tenantDomain, ctx.tenantDomain),
          ));
        if (!ownedAccount) return res.status(404).json({ error: "Social account not found" });
        if (ownedAccount.status !== "active") {
          return res.status(409).json({ error: "Reconnect this social account before assigning posts to it." });
        }
      }
      const scopedIds: string[] = Array.isArray(postIds) && postIds.length > 0 ? postIds : [];
      const baseCondition = and(
        eq(generatedPosts.campaignId, campaign.id),
        ne(generatedPosts.status, "deleted"),
      );
      const condition = scopedIds.length
        ? and(baseCondition, inArray(generatedPosts.id, scopedIds))
        : baseCondition;
      const rows = await db.transaction(async (tx) => {
        if (socialAccountId) {
          await tx.insert(campaignSocialAccounts).values({
            campaignId: campaign.id,
            socialAccountId,
            autoPublish: false,
          }).onConflictDoNothing();
        }
        return tx.update(generatedPosts)
          .set({ socialAccountId: socialAccountId ?? null, updatedAt: new Date() })
          .where(condition)
          .returning();
      });
      res.json({ updated: rows.length });
    } catch (err: any) {
      console.error("[Generated Posts Bulk Assign Account Error]", err.message);
      res.status(500).json({ error: "Failed to assign account" });
    }
  });

  // Per-post delivery mode — marks posts as Orbit-scheduled (null) or CSV-only.
  // Skipping auto-publish for individual posts without touching the campaign-wide
  // autoPublish toggle. Accepted: deliveryMode = null | "csv"; postIds = [] for all.
  app.put("/api/campaigns/:campaignId/generated-posts/bulk-delivery-mode", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select({ id: campaigns.id }).from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { deliveryMode, postIds } = req.body;
      if (deliveryMode !== null && deliveryMode !== "csv") {
        return res.status(400).json({ error: "deliveryMode must be null or 'csv'" });
      }
      const scopedIds: string[] = Array.isArray(postIds) && postIds.length > 0 ? postIds : [];
      const baseCondition = eq(generatedPosts.campaignId, campaign.id);
      const condition = scopedIds.length
        ? and(baseCondition, inArray(generatedPosts.id, scopedIds))
        : baseCondition;
      const rows = await db.update(generatedPosts)
        .set({ deliveryMode: deliveryMode ?? null, updatedAt: new Date() })
        .where(condition)
        .returning({ id: generatedPosts.id });
      res.json({ updated: rows.length });
    } catch (err: any) {
      console.error("[Generated Posts Bulk Delivery Mode Error]", err.message);
      res.status(500).json({ error: "Failed to update delivery mode" });
    }
  });

  // Mark a specific set of posts as delivered (= exported). Called after the
  // user confirms the scheduling tool accepted the downloaded CSV, so a
  // rejected export never silently buries posts.
  app.post("/api/campaigns/:campaignId/generated-posts/mark-delivered", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { postIds } = req.body;
      if (!Array.isArray(postIds) || postIds.length === 0) {
        return res.status(400).json({ error: "postIds must be a non-empty array" });
      }
      const rows = await db.update(generatedPosts)
        .set({ status: "scheduled_external", updatedAt: new Date() })
        .where(and(
          eq(generatedPosts.campaignId, campaign.id),
          inArray(generatedPosts.id, postIds as string[]),
          notInArray(generatedPosts.status, ["deleted", "rejected", "published"]),
        ))
        .returning();
      res.json({ updated: rows.length });
    } catch (err: any) {
      console.error("[Mark Delivered Error]", err.message);
      res.status(500).json({ error: "Failed to mark posts as delivered" });
    }
  });

  // Re-open delivered CSV posts for a corrected export without regenerating
  // their copy. Source-linked posts pick up the source asset's current lead
  // image; explicit Visual/Brand Asset overrides remain untouched. Future
  // dates are preserved and stale dates are cleared for the bulk scheduler.
  app.post("/api/campaigns/:campaignId/generated-posts/prepare-reexport", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select({ id: campaigns.id }).from(campaigns)
        .where(and(
          eq(campaigns.id, req.params.campaignId),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
        ));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });

      const requestedIds = Array.isArray(req.body?.postIds)
        ? req.body.postIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0)
        : [];
      const now = new Date();
      const result = await db.transaction(async (tx) => {
        const rows = await tx.select({
          post: generatedPosts,
          sourceLeadImageUrl: contentAssets.leadImageUrl,
        })
          .from(generatedPosts)
          .leftJoin(contentAssets, and(
            eq(contentAssets.id, generatedPosts.sourceAssetId),
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
          ))
          .where(and(
            eq(generatedPosts.campaignId, campaign.id),
            inArray(generatedPosts.status, ["exported", "scheduled_external"]),
            requestedIds.length ? inArray(generatedPosts.id, requestedIds) : undefined,
          ));

        let refreshedImages = 0;
        let needsScheduling = 0;
        let preservedBrandImages = 0;
        for (const { post, sourceLeadImageUrl } of rows) {
          const hasFutureDate = !!post.scheduledDate && post.scheduledDate >= now;
          if (!hasFutureDate) needsScheduling++;
          if (post.overrideBrandAssetId) preservedBrandImages++;

          const imagePatch = !post.overrideBrandAssetId && post.sourceAssetId
            ? { overrideImageUrl: sourceLeadImageUrl ?? null }
            : {};
          if ("overrideImageUrl" in imagePatch && imagePatch.overrideImageUrl !== post.overrideImageUrl) {
            refreshedImages++;
          }
          await tx.update(generatedPosts)
            .set({
              status: "approved",
              deliveryMode: "csv",
              scheduledDate: hasFutureDate ? post.scheduledDate : null,
              ...imagePatch,
              updatedAt: new Date(),
            })
            .where(eq(generatedPosts.id, post.id));
        }
        return {
          prepared: rows.length,
          refreshedImages,
          needsScheduling,
          preservedBrandImages,
          postIds: rows.map(({ post }) => post.id),
        };
      });
      res.json(result);
    } catch (err: any) {
      console.error("[Prepare Re-export Error]", err.message);
      res.status(500).json({ error: "Failed to prepare posts for re-export" });
    }
  });

  // Atomically schedule only posts prepared by the re-export recovery flow.
  // This prevents a 100+ post browser fan-out from leaving a partial schedule.
  app.post("/api/campaigns/:campaignId/generated-posts/schedule-reexport", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select({ id: campaigns.id }).from(campaigns)
        .where(and(
          eq(campaigns.id, req.params.campaignId),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
        ));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });

      const assignments = Array.isArray(req.body?.assignments) ? req.body.assignments : [];
      if (assignments.length === 0 || assignments.length > 1000) {
        return res.status(400).json({ error: "assignments must contain between 1 and 1000 posts" });
      }
      const normalized = assignments.map((item: any) => ({
        postId: typeof item?.postId === "string" ? item.postId : "",
        scheduledDate: item?.slot ? new Date(item.slot) : null,
      }));
      if (normalized.some((item: any) =>
        !item.postId || (item.scheduledDate && Number.isNaN(item.scheduledDate.getTime()))
      )) {
        return res.status(400).json({ error: "Every assignment needs a valid postId and date" });
      }
      const scheduleNow = new Date();
      if (normalized.some((item: any) => item.scheduledDate && item.scheduledDate <= scheduleNow)) {
        return res.status(400).json({ error: "Re-export schedule dates must be in the future" });
      }
      if (new Set(normalized.map((item: any) => item.postId)).size !== normalized.length) {
        return res.status(400).json({ error: "Duplicate post assignments are not allowed" });
      }

      await db.transaction(async (tx) => {
        for (const item of normalized) {
          const updated = await tx.update(generatedPosts)
            .set({ scheduledDate: item.scheduledDate, updatedAt: new Date() })
            .where(and(
              eq(generatedPosts.id, item.postId),
              eq(generatedPosts.campaignId, campaign.id),
              eq(generatedPosts.status, "approved"),
              eq(generatedPosts.deliveryMode, "csv"),
            ))
            .returning({ id: generatedPosts.id });
          if (updated.length !== 1) {
            throw new Error("REEXPORT_SCOPE_MISMATCH");
          }
        }
      });
      res.json({ updated: normalized.length });
    } catch (err: any) {
      if (err?.message === "REEXPORT_SCOPE_MISMATCH") {
        return res.status(409).json({ error: "Some posts changed before scheduling. Prepare them for re-export again." });
      }
      console.error("[Schedule Re-export Error]", err.message);
      res.status(500).json({ error: "Failed to schedule posts for re-export" });
    }
  });

  app.patch("/api/campaigns/:campaignId/generated-posts/bulk-link", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { postIds, linkUrl, linkLabel } = req.body;
      if (!Array.isArray(postIds) || postIds.length === 0) {
        return res.status(400).json({ error: "postIds must be a non-empty array" });
      }
      const updateFields: any = {
        updatedAt: new Date(),
        linkUrl: linkUrl || null,
        linkLabel: linkLabel || null,
      };
      const rows = await db.update(generatedPosts)
        .set(updateFields)
        .where(and(
          eq(generatedPosts.campaignId, campaign.id),
          inArray(generatedPosts.id, postIds as string[]),
        ))
        .returning({ id: generatedPosts.id });
      res.json({ updated: rows.length });
    } catch (err: any) {
      console.error("[Bulk Link Update Error]", err.message);
      res.status(500).json({ error: "Failed to bulk update post links" });
    }
  });

  app.put("/api/campaigns/:campaignId/generated-posts/:postId", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const { editedContent, status, overrideImageUrl, overrideBrandAssetId, scheduledDate, hashtags, linkUrl, linkLabel, publishedUrl, socialAccountId, deliveryMode, publishedAt: bodyPublishedAt } = req.body;
      if (status === "rejected" || status === "deleted") {
        await db.delete(generatedPosts)
          .where(and(eq(generatedPosts.id, req.params.postId), eq(generatedPosts.campaignId, campaign.id)));
        return res.json({ id: req.params.postId, status });
      }
      const updateFields: any = { updatedAt: new Date() };
      if (socialAccountId !== undefined) {
        if (socialAccountId === null || socialAccountId === "") {
          updateFields.socialAccountId = null;
        } else {
          // Tenant boundary: only allow social accounts belonging to this tenant.
          const [ownedAccount] = await db.select({
            id: socialAccounts.id,
            status: socialAccounts.status,
          }).from(socialAccounts).where(and(
            eq(socialAccounts.id, socialAccountId),
            eq(socialAccounts.tenantDomain, ctx.tenantDomain),
          ));
          if (!ownedAccount) return res.status(404).json({ error: "Social account not found" });
          if (ownedAccount.status !== "active") {
            return res.status(409).json({ error: "Reconnect this social account before assigning posts to it." });
          }
          updateFields.socialAccountId = socialAccountId;
        }
      }
      if (editedContent !== undefined) updateFields.editedContent = editedContent;
      if (status !== undefined) {
        updateFields.status = status;
        // Manually marking a post as already posted (e.g. it was published
        // externally, or before direct posting existed). Stamp the publish time
        // so it shows as Published and drops out of the pending/export pool.
        if (status === "published") {
          const [existing] = await db.select({ publishedAt: generatedPosts.publishedAt }).from(generatedPosts)
            .where(and(eq(generatedPosts.id, req.params.postId), eq(generatedPosts.campaignId, campaign.id)));
          if (existing && !existing.publishedAt) {
            updateFields.publishedAt = bodyPublishedAt ? new Date(bodyPublishedAt) : new Date();
          }
        }
      }
      if (publishedUrl !== undefined) updateFields.publishedUrl = publishedUrl || null;
      if (overrideImageUrl !== undefined) {
        updateFields.overrideImageUrl = overrideImageUrl || null;
        // Changing the image clears any flagged image problem (Task #777).
        updateFields.imageIssue = null;
        updateFields.imageCheckedAt = null;
      }
      if (overrideBrandAssetId !== undefined) {
        if (overrideBrandAssetId) {
          // Tenant boundary: only allow referencing brand assets this tenant owns.
          const [owned] = await db.select({ id: brandAssets.id }).from(brandAssets).where(and(
            eq(brandAssets.id, overrideBrandAssetId),
            eq(brandAssets.tenantDomain, ctx.tenantDomain),
          ));
          if (!owned) return res.status(404).json({ error: "Brand asset not found" });
        }
        updateFields.overrideBrandAssetId = overrideBrandAssetId || null;
      }
      if (scheduledDate !== undefined) updateFields.scheduledDate = scheduledDate ? new Date(scheduledDate) : null;
      if (hashtags !== undefined) updateFields.hashtags = Array.isArray(hashtags) ? hashtags : [];
      if (linkUrl !== undefined) updateFields.linkUrl = linkUrl || null;
      if (linkLabel !== undefined) updateFields.linkLabel = linkLabel || null;
      if (deliveryMode !== undefined) updateFields.deliveryMode = deliveryMode === "csv" ? "csv" : null;
      const [row] = await db.transaction(async (tx) => {
        if (typeof socialAccountId === "string" && socialAccountId) {
          await tx.insert(campaignSocialAccounts).values({
            campaignId: campaign.id,
            socialAccountId,
            autoPublish: false,
          }).onConflictDoNothing();
        }
        return tx.update(generatedPosts)
          .set(updateFields)
          .where(and(eq(generatedPosts.id, req.params.postId), eq(generatedPosts.campaignId, campaign.id), ...(scheduledDate !== undefined || socialAccountId !== undefined ? [nonRotationPost] : [])))
          .returning();
      });
      if (!row) return res.status(404).json({ error: "Not found" });
      res.json(row);
    } catch (err: any) {
      console.error("[Generated Post Update Error]", err.message);
      res.status(500).json({ error: "Failed to update generated post" });
    }
  });

  // Cleanup requires explicit reviewed IDs; never wipe an entire campaign.
  app.delete("/api/campaigns/:id/generated-posts", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ids = req.body?.ids;
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 5000
        || ids.some((id: unknown) => typeof id !== "string" || !id.trim())) {
        return res.status(400).json({ error: "Provide 1–5000 reviewed unused post IDs. Campaign-wide deletion is not supported." });
      }
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const deleted = await db.delete(generatedPosts)
        .where(unusedSocialPostsWhere(ctx.tenantDomain, campaign.id, ids))
        .returning({ id: generatedPosts.id });
      res.json({ deleted: deleted.length, skipped: new Set(ids).size - deleted.length });
    } catch (err: any) {
      console.error("[Wipe Posts Error]", err.message);
      res.status(500).json({ error: "Failed to wipe posts" });
    }
  });

  app.delete("/api/campaigns/:campaignId/generated-posts/:postId", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const result = await deleteSocialPost(ctx.tenantDomain, req.params.postId, { campaignId: campaign.id });
      if (result === "not_found") return res.status(404).json({ error: "Post not found" });
      if (result === "publishing") return res.status(409).json({ error: POST_DELETE_PUBLISH_CONFLICT });
      res.status(204).send();
    } catch (err: any) {
      console.error("[Generated Post Delete Error]", err.message);
      res.status(500).json({ error: "Failed to delete generated post" });
    }
  });

  // ══════════════════════════════════════════════════════════
  // MANUAL POST CREATION
  // ══════════════════════════════════════════════════════════

  app.post("/api/campaigns/:id/create-posts", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });

      const { content, socialAccountIds, scheduledDate, overrideBrandAssetId, aiPolish } = req.body;
      if (!content || typeof content !== "string" || content.trim().length === 0) {
        return res.status(400).json({ error: "Post content is required" });
      }
      if (!Array.isArray(socialAccountIds) || socialAccountIds.length === 0) {
        return res.status(400).json({ error: "At least one social account must be selected" });
      }

      let parsedScheduledDate: Date | undefined;
      if (scheduledDate) {
        parsedScheduledDate = new Date(scheduledDate);
        if (isNaN(parsedScheduledDate.getTime())) {
          return res.status(400).json({ error: "Invalid scheduled date" });
        }
      }

      let validBrandAssetId: string | undefined;
      if (overrideBrandAssetId) {
        const [asset] = await db.select({ id: brandAssets.id }).from(brandAssets)
          .where(and(
            eq(brandAssets.id, overrideBrandAssetId),
            eq(brandAssets.tenantDomain, ctx.tenantDomain),
          ));
        if (!asset) {
          return res.status(400).json({ error: "Invalid brand asset" });
        }
        validBrandAssetId = asset.id;
      }

      const linkedSocialIds = (await db.select().from(campaignSocialAccounts)
        .where(eq(campaignSocialAccounts.campaignId, campaign.id)))
        .map(cs => cs.socialAccountId);

      const validAccountIds = socialAccountIds.filter((sid: string) => linkedSocialIds.includes(sid));
      if (validAccountIds.length === 0) {
        return res.status(400).json({ error: "No valid linked social accounts found" });
      }

      const selectedAccounts = await db.select().from(socialAccounts)
        .where(and(
          eq(socialAccounts.tenantDomain, ctx.tenantDomain),
          eq(socialAccounts.marketId, ctx.marketId),
          inArray(socialAccounts.id, validAccountIds),
        ));

      if (selectedAccounts.length === 0) {
        return res.status(400).json({ error: "No valid linked social accounts found" });
      }

      const baseText = content.trim();
      const variantGroupId = randomUUID();
      const rows: InsertGeneratedPost[] = [];

      const campaignAlwaysHashtags = (campaign.alwaysHashtags as string[] || [])
        .map((h: string) => h.replace(/^#/, "").replace(/\s+/g, "").trim())
        .filter((h: string) => h.length > 0);

      let groundingContext: string | null = null;
      if (aiPolish) {
        groundingContext = await loadGroundingContext(ctx.tenantDomain, ctx.marketId);
      }

      for (const account of selectedAccounts) {
        let postContent = baseText;

        if (aiPolish) {
          try {
            const profile = await fetchVoiceProfile(account.id);
            const accountPerspective = await resolveTenantWritingPerspective(ctx.tenantDomain, undefined, profile);
            const accountVoice = buildSystemPrompt({ account, profile, frameworks: [], platform: account.platform, writingPerspective: accountPerspective });
            const platformGuide = getPlatformGuide(account.platform);
            const polishPrompt = `You are an expert social media copywriter. Adapt the following post text for ${account.platform} (account: "${account.accountName}").

RULES:
1. Keep the core message and intent intact — do NOT rewrite from scratch.
2. Adjust tone, length, and style to fit the platform.
3. Suggest relevant hashtags.
4. ${account.platform === "twitter" ? "Twitter/X has a HARD 280 CHARACTER LIMIT for content + hashtags combined. Keep post body under 180 characters to leave room for hashtags and URL. One punchy sentence + URL is ideal." : "Follow platform guidelines."}
5. Do NOT add placeholder text or instructions.
6. ${account.platform === "instagram" ? "No URLs in the caption; keep source links out of Instagram copy." : "Include any URL ONCE only — never duplicate it in the post."}

${accountVoice}

${groundingContext ? `## Brand Guidelines\n${groundingContext}\n\n` : ""}## Platform Guidelines
${platformGuide}
${writingPerspectiveInstruction(accountPerspective)}

## Original Post Text
${baseText}

Return ONLY a valid JSON object (no markdown fences) with:
- "content": string (the adapted post body, no inline hashtags)
- "hashtags": string[] (3-5 relevant hashtags, each a single camelCase word, no # prefix)`;

            const result = await completeForFeature("marketing_tasks", polishPrompt, {
              tenantDomain: ctx.tenantDomain,
              systemPrompt: `Social editorial rules:\n- ${SOCIAL_POST_NO_SLOP_RULES}`,
            });
            try {
              const parsed = JSON.parse(result.text.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim());
              if (parsed.content) postContent = parsed.content;
              let hashtags = (parsed.hashtags ?? [])
                .map((h: string) => h.replace(/^#/, "").replace(/\s+/g, "").trim())
                .filter((h: string) => h.length > 0 && h.length < 50);
              if (campaignAlwaysHashtags.length > 0) {
                const existing = new Set(hashtags.map((h: string) => h.toLowerCase()));
                for (const ah of campaignAlwaysHashtags) {
                  if (!existing.has(ah.toLowerCase())) hashtags.push(ah);
                }
              }
              const adapted = applyPlatformRules(postContent, account.platform, hashtags, { deferLengthCheck: true });
              adapted.content = await ensureSocialCopyQuality({
                content: adapted.content, platform: account.platform, tenantDomain: ctx.tenantDomain,
                hashtags: adapted.hashtags, writingPerspective: accountPerspective,
              });

              rows.push({
                id: randomUUID(),
                campaignId: campaign.id,
                socialAccountId: account.id,
                tenantDomain: ctx.tenantDomain,
                platform: account.platform,
                content: adapted.content,
                hashtags: adapted.hashtags,
                variantGroup: variantGroupId,
                scheduledDate: parsedScheduledDate,
                overrideBrandAssetId: validBrandAssetId,
                status: "draft",
              } as InsertGeneratedPost);
              continue;
            } catch (parseErr: any) {
              if (parseErr instanceof SocialCopyQualityError) throw parseErr;
              console.warn(`[Manual Post] AI polish JSON parse failed for ${account.platform}, falling back to plain text:`, parseErr.message);
            }
          } catch (aiErr: any) {
            if (aiErr instanceof SocialCopyQualityError) throw aiErr;
            console.warn(`[Manual Post] AI polish call failed for ${account.platform}, falling back to plain text:`, aiErr.message);
          }
        }

        // Non-AI path: apply basic platform rules
        const adapted = applyPlatformRules(baseText, account.platform, [...campaignAlwaysHashtags]);

        rows.push({
          id: randomUUID(),
          campaignId: campaign.id,
          socialAccountId: account.id,
          tenantDomain: ctx.tenantDomain,
          platform: account.platform,
          content: adapted.content,
          hashtags: adapted.hashtags,
          variantGroup: variantGroupId,
          scheduledDate: parsedScheduledDate,
          overrideBrandAssetId: validBrandAssetId,
          status: "draft",
        } as InsertGeneratedPost);
      }

      if (rows.length > 0) {
        await db.insert(generatedPosts).values(rows);
      }

      res.status(201).json({ created: rows.length, posts: rows });
    } catch (err: any) {
      console.error("[Manual Post Creation Error]", err.message);
      res.status(err instanceof SocialCopyQualityError ? 422 : 500).json({
        error: err instanceof SocialCopyQualityError ? err.message : "Failed to create posts",
      });
    }
  });

  // ══════════════════════════════════════════════════════════
  // CAMPAIGN ASSET SUGGESTIONS — discover content + brand assets
  // tagged to the given solution areas (and optionally products),
  // grouped by assetType so the campaign wizard can offer one-click
  // "Assemble from solution area" assembly across types.
  // ══════════════════════════════════════════════════════════

  app.get("/api/campaigns/asset-suggestions", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      // Param names mirror the other list endpoints: singular query string,
      // comma-separated values.
      const solutionAreaIds = ((req.query.solutionAreaId as string | undefined) || "")
        .split(",").map(s => s.trim()).filter(Boolean);
      const productIds = ((req.query.productId as string | undefined) || "")
        .split(",").map(s => s.trim()).filter(Boolean);
      const assetTypesParam = ((req.query.assetType as string | undefined) || "")
        .split(",").map(s => s.trim())
        .filter(t => (CONTENT_ASSET_TYPES as readonly string[]).includes(t));
      const limitPerType = Math.max(1, Math.min(100, parseInt((req.query.limit as string) || "50", 10) || 50));

      // Solution-area filter: assets must be linked to AT LEAST ONE of the areas.
      // No areas given → don't constrain on solution-area membership.
      let contentAreaMatch: Set<string> | null = null;
      let brandAreaMatch: Set<string> | null = null;
      if (solutionAreaIds.length > 0) {
        const [cLinks, bLinks] = await Promise.all([
          db.select({ assetId: contentAssetSolutionAreas.assetId })
            .from(contentAssetSolutionAreas)
            .where(inArray(contentAssetSolutionAreas.solutionAreaId, solutionAreaIds)),
          db.select({ assetId: brandAssetSolutionAreas.assetId })
            .from(brandAssetSolutionAreas)
            .where(inArray(brandAssetSolutionAreas.solutionAreaId, solutionAreaIds)),
        ]);
        contentAreaMatch = new Set(cLinks.map(l => l.assetId));
        brandAreaMatch = new Set(bLinks.map(l => l.assetId));
      }

      const contentConditions: any[] = [
        eq(contentAssets.tenantDomain, ctx.tenantDomain),
        eq(contentAssets.marketId, ctx.marketId),
        eq(contentAssets.status, "active"),
      ];
      if (contentAreaMatch) {
        if (contentAreaMatch.size === 0) contentConditions.push(sql`false`);
        else contentConditions.push(inArray(contentAssets.id, Array.from(contentAreaMatch)));
      }
      if (assetTypesParam.length > 0) {
        contentConditions.push(inArray(contentAssets.assetType, assetTypesParam));
      }
      if (productIds.length > 0) {
        const productLiterals = sql.join(productIds.map(p => sql`${p}`), sql`, `);
        contentConditions.push(sql`${contentAssets.productIds} && ARRAY[${productLiterals}]::text[]`);
      }

      const brandConditions: any[] = [
        eq(brandAssets.tenantDomain, ctx.tenantDomain),
        eq(brandAssets.marketId, ctx.marketId),
        ne(brandAssets.status, "archived"),
      ];
      if (brandAreaMatch) {
        if (brandAreaMatch.size === 0) brandConditions.push(sql`false`);
        else brandConditions.push(inArray(brandAssets.id, Array.from(brandAreaMatch)));
      }
      if (assetTypesParam.length > 0) {
        brandConditions.push(inArray(brandAssets.assetType, assetTypesParam));
      }
      if (productIds.length > 0) {
        const productLiterals = sql.join(productIds.map(p => sql`${p}`), sql`, `);
        brandConditions.push(sql`${brandAssets.productIds} && ARRAY[${productLiterals}]::text[]`);
      }

      // Pull a generous slice from each table; we'll bucket and cap per-type below.
      const maxPerTable = limitPerType * (CONTENT_ASSET_TYPES.length);
      const [contentRows, brandRows] = await Promise.all([
        db.select().from(contentAssets)
          .where(and(...contentConditions))
          .orderBy(desc(contentAssets.createdAt))
          .limit(maxPerTable),
        db.select().from(brandAssets)
          .where(and(...brandConditions))
          .orderBy(desc(brandAssets.createdAt))
          .limit(maxPerTable),
      ]);

      const byType: Record<string, { content: any[]; brand: any[] }> = {};
      for (const t of CONTENT_ASSET_TYPES) byType[t] = { content: [], brand: [] };
      for (const row of contentRows) {
        const t = (row.assetType || "other") as ContentAssetType;
        const bucket = byType[t] || byType.other;
        if (bucket.content.length < limitPerType) bucket.content.push(row);
      }
      for (const row of brandRows) {
        const t = (row.assetType || "other") as ContentAssetType;
        const bucket = byType[t] || byType.other;
        if (bucket.brand.length < limitPerType) bucket.brand.push(row);
      }

      res.json({
        byType,
        totals: {
          content: contentRows.length,
          brand: brandRows.length,
        },
        appliedFilters: {
          solutionAreaIds,
          productIds,
          assetTypes: assetTypesParam,
          limitPerType,
        },
      });
    } catch (err: any) {
      console.error("[asset-suggestions]", err.message);
      res.status(500).json({ error: "Failed to load asset suggestions" });
    }
  });

  // ══════════════════════════════════════════════════════════
  // POST GENERATION — async via job queue
  // ══════════════════════════════════════════════════════════

  app.post("/api/campaigns/:id/generate-posts", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    const perspective = writingPerspectiveSelectionSchema.optional().safeParse(req.body?.writingPerspective);
    if (!perspective.success) return res.status(400).json({error:"Choose a valid writing perspective"});
    const rotationCtx = await getRequestContext(req);
    const [rotationCampaign] = await db.select({ plan: campaigns.rotationPlan }).from(campaigns).where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, rotationCtx.tenantDomain), eq(campaigns.marketId, rotationCtx.marketId)));
    if (rotationCampaign?.plan) return res.status(409).json({ error: "Use the saved daily rotation to generate missing slots without changing the plan." });
    if (!await guardManualAction(req, res, "aiPostGen")) return;
    try {
      const ctx = await getRequestContext(req);

      const [campaign] = await db.select().from(campaigns)
        .where(and(
          eq(campaigns.id, req.params.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          eq(campaigns.marketId, ctx.marketId),
        ));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });

      const brandImageIds: string[] = Array.isArray(req.body?.brandImageIds) ? req.body.brandImageIds : [];
      const personaIds: string[] = Array.isArray(req.body?.personaIds) ? req.body.personaIds : [];
      const accountIds: string[] = Array.isArray(req.body?.accountIds) ? req.body.accountIds : [];
      let thematicBriefText: string = typeof req.body?.thematicBrief === "string" ? req.body.thematicBrief.trim() : "";
      let thematicUrl: string = typeof req.body?.thematicUrl === "string" ? req.body.thematicUrl.trim() : "";

      // When the caller supplies a sourceBriefId (brief-row "Generate posts"
      // button), load the brief from DB and prepend its structured fields to
      // whatever thematic text was sent. This ensures the AI grounding is as
      // specific as the brief's full metadata — channels, format guidance, idea
      // signals — even when the client only sent a subset.
      const sourceBriefId: string | null = typeof req.body?.sourceBriefId === "string" && req.body.sourceBriefId ? req.body.sourceBriefId : null;
      // The content asset (draft) that was produced from the brief, if any.
      // Loaded below when the brief has a contentAssetId so it can be injected
      // into the generation context pool and provide sourceAssetId on every post.
      let sourceBriefContentAsset: typeof contentAssets.$inferSelect | null = null;
      if (sourceBriefId) {
        const [sourceBrief] = await db.select().from(contentBriefs)
          .where(and(
            eq(contentBriefs.id, sourceBriefId),
            eq(contentBriefs.campaignId, campaign.id),
            eq(contentBriefs.tenantDomain, ctx.tenantDomain),
            eq(contentBriefs.marketId, ctx.marketId),
          ));
        if (sourceBrief) {
          const briefParts: string[] = [`FOCUS BRIEF — generate posts specifically for this brief, not general campaign posts:`];
          briefParts.push(`Title: ${sourceBrief.title}`);
          if (sourceBrief.format) briefParts.push(`Format: ${sourceBrief.format.replace(/_/g, " ")}`);
          if (sourceBrief.differentiationAngle) briefParts.push(`Differentiation angle: ${sourceBrief.differentiationAngle}`);
          if (sourceBrief.targetReader) briefParts.push(`Target reader: ${sourceBrief.targetReader}`);
          if (sourceBrief.demandSignal) briefParts.push(`Why it matters now: ${sourceBrief.demandSignal}`);
          if (sourceBrief.cta) briefParts.push(`Call to action: ${sourceBrief.cta}`);
          const channels = Array.isArray(sourceBrief.channels) ? sourceBrief.channels : [];
          if (channels.length) briefParts.push(`Intended channels: ${channels.join(", ")}`);
          // Merge server-loaded brief context with any client-supplied text.
          const serverBriefContext = briefParts.join("\n");
          thematicBriefText = thematicBriefText
            ? `${serverBriefContext}\n\nAdditional context:\n${thematicBriefText}`
            : serverBriefContext;
          // Load the brief's drafted content asset (if one exists) so generation
          // can attach sourceAssetId and serve as a richer context anchor.
          if (sourceBrief.contentAssetId) {
            const [asset] = await db.select().from(contentAssets)
              .where(and(
                eq(contentAssets.id, sourceBrief.contentAssetId),
                eq(contentAssets.tenantDomain, ctx.tenantDomain),
                eq(contentAssets.marketId, ctx.marketId),
              ));
            if (asset) sourceBriefContentAsset = asset;
          }
        }
      }

      // Blog post promotion mode — load a content library asset and build a rich
      // thematic brief from it. Forces exactly 5 variants per platform (one per
      // distinct promotional angle) and auto-links every post back to the asset URL.
      const rawBlogAssetId: string = typeof req.body?.blogAssetId === "string" ? req.body.blogAssetId.trim() : "";
      if (rawBlogAssetId) {
        if (campaign.briefOnlyMode) {
          const [membership] = await db.select({ assetId: campaignAssets.assetId })
            .from(campaignAssets)
            .where(and(
              eq(campaignAssets.campaignId, campaign.id),
              eq(campaignAssets.assetId, rawBlogAssetId),
            ));
          if (!membership) {
            return res.status(400).json({
              error: "Campaign-only generation can use only content attached to this campaign",
            });
          }
        }
        const [blogAsset] = await db.select().from(contentAssets)
          .where(and(
            eq(contentAssets.id, rawBlogAssetId),
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
            eq(contentAssets.marketId, ctx.marketId),
          ));
        if (blogAsset) {
          const articleContent = (blogAsset.content || blogAsset.aiSummary || "").slice(0, 4000);
          const blogParts: string[] = [];
          blogParts.push(`BLOG POST PROMOTION — generate posts that drive traffic back to this article.`);
          blogParts.push(`Title: ${blogAsset.title}`);
          if (blogAsset.url) blogParts.push(`URL: ${blogAsset.url}`);
          if (articleContent) blogParts.push(`\n## Article content (use key insights, quotes, and data points from this):\n${articleContent}`);
          if (blogAsset.url) {
            blogParts.push(`\nIMPORTANT: Every post MUST include the article URL (${blogAsset.url}) with a clear CTA ("Read more:", "Full post:", "Link in bio:", etc.). Posts are promotional — they tease the best insight from the article, not summarise it completely.`);
            if (!thematicUrl) thematicUrl = blogAsset.url;
          }
          thematicBriefText = blogParts.join("\n");
        }
      }

      const thematicBrief: string = thematicBriefText;
      const useThematicMode: boolean = !!(thematicBrief);
      // Default on: each source content asset's lead image becomes one of
      // the image variants for posts drafted from that asset. Callers can
      // opt out by sending { includeAssetLeadImages: false }.
      const includeAssetLeadImages: boolean = req.body?.includeAssetLeadImages !== false;

      // Optional user-chosen volume: how many unique text variants to draft per
      // platform. Clamp to the supported range; null = auto-size to posting days.
      // Blog mode always produces exactly 5 variants (one per promotional angle).
      const rawVariants = rawBlogAssetId ? 5 : req.body?.variantsPerPlatform;
      const variantsPerPlatform: number | null =
        (typeof rawVariants === "number" && Number.isFinite(rawVariants))
          ? Math.min(Math.max(Math.round(rawVariants), MIN_VARIANTS_PER_PLATFORM), MAX_VARIANTS_PER_PLATFORM)
          : null;

      await db.delete(generatedPosts)
        .where(and(
          eq(generatedPosts.campaignId, campaign.id),
          inArray(generatedPosts.status, ["deleted", "rejected"]),
        ));

      // Create a job run record
      const [job] = await db.insert(scheduledJobRuns).values({
        id: randomUUID(),
        jobType: "generateCampaignPosts",
        tenantDomain: ctx.tenantDomain,
        targetId: campaign.id,
        targetName: campaign.name,
        status: "pending",
      }).returning();

      // Link job to campaign
      await db.update(campaigns)
        .set({ postGenerationJobId: job.id, updatedAt: new Date() })
        .where(and(
          eq(campaigns.id, campaign.id),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          eq(campaigns.marketId, ctx.marketId),
        ));

      const wrapLinks: boolean = !!req.body?.wrapLinks;
      const onePostPerAsset: boolean = !!req.body?.onePostPerAsset;
      const reqHost = req.get("host") || undefined;
      const reqProtocol = req.protocol;
      const ownerUserId = ctx.userId;

      // Kick off async generation via job queue (fire-and-forget at the HTTP
      // layer; the queue runs the work and exposes live progress).
      enqueue(
        "analysis",
        `campaign-posts:${campaign.id}`,
        (signal, reportProgress) => generatePostsAsync(
          campaign.id,
          ctx.tenantDomain,
          ctx.marketId,
          job.id,
          brandImageIds,
          personaIds,
          useThematicMode ? thematicBrief : "",
          useThematicMode ? thematicUrl : "",
          { wrapLinks, ownerUserId, redirectProtocol: reqProtocol, redirectHost: reqHost, includeAssetLeadImages, variantsPerPlatform, sourceBriefId: sourceBriefId ?? undefined, sourceBriefContentAsset: sourceBriefContentAsset ?? undefined, accountIds: accountIds.length > 0 ? accountIds : undefined, onePostPerAsset, writingPerspective:perspective.data },
          reportProgress,
          signal,
        ),
        {
          ctx: { tenantDomain: ctx.tenantDomain, targetId: campaign.id, targetName: campaign.name },
          timeoutMs: CAMPAIGN_POST_GENERATION_TIMEOUT_MS,
          maxRetries: 0,
        },
      ).catch(err => {
        console.error("[Saturn] Post generation error:", err.message);
      });

      res.status(202).json({ jobId: job.id, status: "pending" });
    } catch (err: any) {
      console.error("[Generate Posts Error]", err.message);
      res.status(500).json({ error: "Failed to start post generation" });
    }
  });

  app.get("/api/campaigns/:id/generate-posts-status", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      if (!campaign.postGenerationJobId) return res.json({ status: "idle" });
      const [job] = await db.select().from(scheduledJobRuns)
        .where(eq(scheduledJobRuns.id, campaign.postGenerationJobId));
      res.json({
        status: job?.status ?? "unknown", jobId: campaign.postGenerationJobId,
        error: job?.status === "failed" ? socialGenerationErrorMessage(job.errorMessage) : null,
      });
    } catch (err: any) {
      console.error("[Generate Posts Status Error]", err.message);
      res.status(500).json({ error: "Failed to get post generation status" });
    }
  });

  // Exposes the supported bounds for the "how many variants per platform"
  // control so the UI selector stays in sync with the server-side clamp.
  app.get("/api/social/generation-config", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    res.json({
      minVariantsPerPlatform: MIN_VARIANTS_PER_PLATFORM,
      maxVariantsPerPlatform: MAX_VARIANTS_PER_PLATFORM,
      maxDraftsPerGeneration: MAX_DRAFTS_PER_GENERATION,
    });
  });

  app.get("/api/campaigns/:id/export-preview", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const [campaign] = await db.select().from(campaigns)
        .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });

      // Already-delivered posts (exported/published) are excluded from the
      // preview so the counts match what a default export will actually contain.
      const allPosts = await db.select().from(generatedPosts)
        .where(and(
          eq(generatedPosts.campaignId, campaign.id),
          notInArray(generatedPosts.status, ["deleted", "rejected", "exported", "scheduled_external", "published"]),
        ));

      // Load campaign-account auto-publish state so we can correctly classify
      // deliveryMode=null posts as Orbit-direct vs. needing an external scheduler.
      const campaignAccountLinks = await db.select().from(campaignSocialAccounts)
        .where(eq(campaignSocialAccounts.campaignId, campaign.id));
      const campaignAccountIds = campaignAccountLinks.map(l => l.socialAccountId);
      const allAccountIds = Array.from(new Set([
        ...allPosts.map(p => p.socialAccountId).filter(Boolean),
        ...campaignAccountIds,
      ])) as string[];
      const accountMap = new Map<string, any>();
      if (allAccountIds.length) {
        const accts = await db.select().from(socialAccounts).where(inArray(socialAccounts.id, allAccountIds));
        for (const a of accts) accountMap.set(a.id, a);
      }

      // Build socialAccountId → autoPublish from campaign links.
      // publishingPaused is intentionally excluded — see isOrbitDirectPost docs.
      const autoPublishMap = new Map<string, boolean>();
      for (const link of campaignAccountLinks) {
        autoPublishMap.set(link.socialAccountId, link.autoPublish);
      }

      const exportablePosts = allPosts.filter(p => !isOrbitDirectPost(p, autoPublishMap));
      const orbitCount = allPosts.filter(p => isOrbitDirectPost(p, autoPublishMap)).length;

      const now = new Date();
      const dated = exportablePosts.filter(p => p.scheduledDate && new Date(p.scheduledDate) >= now);
      const undated = exportablePosts.filter(p => !p.scheduledDate || new Date(p.scheduledDate) < now);
      const platformAccountFallback = new Map<string, string>();
      for (const link of campaignAccountLinks) {
        const acct = accountMap.get(link.socialAccountId);
        if (acct?.accountId && acct.platform && !platformAccountFallback.has(acct.platform)) {
          platformAccountFallback.set(acct.platform, acct.accountId);
        }
      }

      const getAcctId = (post: any) => {
        if (post.socialAccountId) {
          const acct = accountMap.get(post.socialAccountId);
          if (acct?.accountId) return acct.accountId;
        }
        return platformAccountFallback.get(post.platform) || post.platform;
      };

      let collisions = 0;
      const slotMap = new Map<string, number>();
      for (const p of dated) {
        const key = `${new Date(p.scheduledDate!).toISOString()}|${getAcctId(p)}`;
        const count = (slotMap.get(key) || 0) + 1;
        slotMap.set(key, count);
        if (count > 1) collisions++;
      }

      const postsWithLink = exportablePosts.filter(p => p.linkUrl).length;

      res.json({
        totalPosts: exportablePosts.length,
        orbitCount,
        datedPosts: dated.length,
        undatedPosts: undated.length,
        collisions,
        postsWithLink,
      });
    } catch (err: any) {
      console.error("[Export Preview Error]", err.message);
      res.status(500).json({ error: "Failed to load export preview" });
    }
  });

  app.post("/api/campaigns/:id/export-csv", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
    const ctx = await getRequestContext(req);
    const [campaign] = await db.select().from(campaigns)
      .where(and(eq(campaigns.id, req.params.id), eq(campaigns.tenantDomain, ctx.tenantDomain)));
    if (!campaign) return res.status(404).json({ error: "Campaign not found" });

    const excludeUndated = req.query.excludeUndated !== "false";
    // By default, skip posts already marked delivered (exported/published) so the
    // same posts aren't re-exported every time. Caller can opt back in.
    const includeExported = req.query.includeExported === "true";
    // publish_failed posts are on the Orbit direct-posting path (being retried)
    // and should not appear in SocialPilot CSV exports.
    const excludedStatuses = includeExported
      ? ["deleted", "rejected"]
      : ["deleted", "rejected", "exported", "scheduled_external", "published", "publish_failed"];

    const allPosts = await db.select().from(generatedPosts)
      .where(and(
        eq(generatedPosts.campaignId, campaign.id),
        notInArray(generatedPosts.status, excludedStatuses),
      ));

    // Load campaign-account auto-publish state to classify deliveryMode=null posts.
    const campaignAccountLinks = await db.select().from(campaignSocialAccounts)
      .where(eq(campaignSocialAccounts.campaignId, campaign.id));

    // Build socialAccountId → autoPublish from campaign links.
    // publishingPaused is intentionally excluded — see isOrbitDirectPost docs.
    const autoPublishMap = new Map<string, boolean>();
    for (const link of campaignAccountLinks) {
      autoPublishMap.set(link.socialAccountId, link.autoPublish);
    }

    const csvEligible = allPosts.filter(p => !isOrbitDirectPost(p, autoPublishMap));

    const now_filter = new Date();
    const posts = excludeUndated
      ? csvEligible.filter(p => p.scheduledDate && new Date(p.scheduledDate) >= now_filter)
      : csvEligible;

    const csvFormat = (req.query.format as string || "socialpilot").toLowerCase();
    const clientTzOffset = parseInt(req.query.tzOffset as string || "0", 10);

    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const publicAppUrl = process.env.PUBLIC_APP_URL?.replace(/\/+$/, "");
    const csv = await buildPostsCsv({
      posts,
      tenantDomain: ctx.tenantDomain,
      format: csvFormat,
      tzOffset: clientTzOffset,
      fallbackAccountIds: campaignAccountLinks.map(l => l.socialAccountId),
      imageBaseUrl: publicAppUrl || (host ? `${proto}://${host}` : undefined),
    });

    // WS6: retain the export in SharePoint (silent fallback to object storage).
    try {
      await storeArtifact({
        tenantDomain: ctx.tenantDomain,
        buffer: Buffer.from(csv, "utf8"),
        filename: `campaign-${campaign.name.replace(/[^a-zA-Z0-9]+/g, "_")}-${csvFormat}-${new Date().toISOString().split("T")[0]}.csv`,
        mimeType: "text/csv",
        kind: "csv",
        marketId: ctx.marketId,
        createdByUserId: ctx.userId,
      });
    } catch (e: any) {
      console.error("[campaign export-csv] store failed:", e?.message);
    }

    // Downloading does NOT mark posts as delivered — the client confirms the
    // CSV was accepted by the scheduling tool first, then calls mark-delivered.
    // We hand back the ids that went into this CSV so the client knows which.
    res.setHeader("Access-Control-Expose-Headers", "X-Exported-Post-Ids");
    res.setHeader("X-Exported-Post-Ids", posts.map(p => p.id).join(","));
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="campaign-${campaign.id}-${csvFormat}.csv"`);
    res.send(csv);
    } catch (err: any) {
      console.error("[Export CSV Error]", err.message);
      res.status(500).json({ error: "Failed to export campaign CSV" });
    }
  });

  // ══════════════════════════════════════════════════════════
  // EMAIL GENERATION
  // ══════════════════════════════════════════════════════════

  // ── Font options for the email composer ─────────────────────────────────
  // Returns the curated font list plus the tenant's brand body font (if any)
  // so the client can pre-select the right default.
  app.get("/api/email/font-options", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    // Look up the tenant's brand body font from the brand kit (tenantFonts table).
    const [bodyFont] = await db.select({ fontFamily: tenantFonts.fontFamily, name: tenantFonts.name })
      .from(tenantFonts)
      .where(and(
        eq(tenantFonts.tenantDomain, ctx.tenantDomain),
        eq(tenantFonts.fontUsage, "body"),
      ))
      .orderBy(tenantFonts.sortOrder)
      .limit(1);
    // Try to match the brand body font against a curated entry by label (CSS name).
    // e.g. "Avenir Next LT Pro" → "AvenirNextLTPro".  If no match the raw CSS
    // font-family string becomes the value key (treated as a pass-through in
    // buildFontStack at send/export time).
    const rawCssName = bodyFont?.fontFamily ?? null;
    const curatedMatch = rawCssName
      ? CURATED_EMAIL_FONTS.find(f => f.label.toLowerCase() === rawCssName.toLowerCase())
      : null;
    const brandBodyFont = curatedMatch ? curatedMatch.value : rawCssName;
    const brandBodyFontLabel = bodyFont?.name ?? rawCssName;
    const brandBodyFontIsCustom = rawCssName !== null && curatedMatch === null;
    res.json({
      fonts: CURATED_EMAIL_FONTS,
      brandBodyFont,
      brandBodyFontLabel,
      brandBodyFontIsCustom,
      brandBodyFontStack: brandBodyFont ? buildFontStack(brandBodyFont) : null,
    });
  });

  app.post("/api/email/generate", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const perspective = writingPerspectiveSelectionSchema.optional().safeParse(req.body?.writingPerspective);
    if (!perspective.success) return res.status(400).json({error:"Choose a valid writing perspective"});
    if (!await guardManualAction(req, res, "aiEmailGen")) return;
    const ctx = await getRequestContext(req);
    const { campaignId, assetIds, instructions, platform, tone, callToAction, recipientContext, personaIds, wrapLinks, emailId } = req.body;

    // Regenerating a saved email reuses that email's saved perspective. The
    // saved email itself is never modified here; the caller decides what to save.
    let draftWritingPerspective: typeof generatedEmails.$inferSelect["writingPerspective"] = null;
    if (emailId !== undefined) {
      if (typeof emailId !== "string" || !emailId.trim() || emailId.length > 200) {
        return res.status(400).json({ error: "Invalid email" });
      }
      const [savedEmail] = await db.select({ writingPerspective: generatedEmails.writingPerspective })
        .from(generatedEmails)
        .where(and(
          eq(generatedEmails.id, emailId),
          eq(generatedEmails.tenantDomain, ctx.tenantDomain),
          eq(generatedEmails.marketId, ctx.marketId),
        ));
      if (!savedEmail) return res.status(404).json({ error: "Email not found" });
      draftWritingPerspective = savedEmail.writingPerspective;
    }

    const platformKey = platform || "outlook";
    const toneKey = tone || "professional";

    const platformInstructions: Record<string, string> = {
      "outlook": `Generate a plain-text email suitable for Microsoft Outlook.
- Do NOT use any HTML tags.
- Use line breaks and simple formatting (dashes, asterisks) for structure.
- Keep the layout clean, scannable, and professional.
- The email should look natural when pasted into Outlook's compose window.`,
      "hubspot-marketing": `Generate a RICH, visually compelling HTML email suitable for HubSpot Marketing Email.
Structure the email as a complete, production-ready HTML email using nested <table> layout (NOT divs) for maximum email client compatibility.

CRITICAL WIDTH CONSTRAINT — STRICT 560px MAXIMUM:
- The outer wrapper table is fluid: width="100%" with style="width:100%;max-width:560px". Every child element must fit INSIDE 560px. Never use a fixed pixel width on tables — mobile clients shrink fixed-width emails and make the body text look smaller than the rest of the email.
- Content text <td> cells have 32px left + 32px right padding, so text content max width = 496px.
- IMPORTANT: Full-width elements like hero images and header banners must be in their OWN <tr><td> with ZERO padding (style="padding:0"). The image inside uses width="100%" style="display:block;width:100%;max-width:560px;height:auto;border:0". NEVER put a wide image inside a <td> that has padding — that makes the row wider than 560px.
- Do NOT use width values greater than 560 on ANY element (table, td, img, div, or inline style).
- Stat card tables inside a padded td must use percentage widths (width="33%"), NEVER pixel widths.

REQUIRED HTML STRUCTURE:
- Wrap everything in: <table width="100%" cellpadding="0" cellspacing="0" border="0" align="center" style="width:100%;max-width:560px;background-color:#ffffff;margin:0 auto">
- CRITICAL: Use ONLY inline CSS styles (style="..." attributes) on every element. NEVER use <style> tags or blocks anywhere in the output — they are NOT supported by HubSpot or Gmail and will trigger warnings.
- Do NOT include <!DOCTYPE>, <html>, <head>, or <body> tags — output ONLY the table HTML fragment
- Do NOT include ANY <style>...</style> blocks, not even for resets or responsive media queries
- Use table-based layout ONLY (email clients don't support flexbox, grid, or div layouts)
- Text content <td> cells should have style="padding:24px 32px"
- Image/banner <td> cells should have style="padding:0" with the image at width="100%"

REQUIRED SECTIONS (adapt based on content):
1. **Header**: HEADER_RULE
2. **Hero Image**: If the content asset has an image URL, include it as <img src="URL" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0" alt="...">. The image td must have NO padding (padding:0).
3. **Opening Paragraph**: Jump straight into 2-3 context-setting paragraphs. Do NOT include a greeting like "Hi there" or "Dear Reader" — the email platform handles greetings separately in its pre-HTML section.
4. **Key Stats / Data Cards**: If stats exist, use a SINGLE-ROW table with 2-3 <td> cells, each with percentage widths (e.g. width="33%"). Each cell: use Brand Secondary Color as background, border-radius:8px, centered large bold number and label in white. Do NOT use fixed pixel widths on stat cells.
5. **Key Points**: Present 3-5 highlights as styled paragraphs with bold titles (use Brand Primary Color for bold text) and descriptions.
6. **Primary CTA Button**: Render as a centered <table> with a single <td bgcolor="BRAND_PRIMARY_COLOR" style="border-radius:6px;text-align:center"><a href="URL" style="display:inline-block;padding:14px 32px;background-color:BRAND_PRIMARY_COLOR;color:#ffffff;font-weight:bold;text-decoration:none;font-family:Arial,sans-serif;font-size:16px">Button Text</a></td>. Use white text on dark backgrounds and black text on light backgrounds, with at least 4.5:1 contrast. Never use dark text on a dark button or light text on a light button. Do NOT use [CTA_BUTTON] placeholders.
7. **Secondary Content**: If multiple assets, add another section. IMPORTANT: Do NOT place images and text side by side in a 2-column layout. Each image must occupy its own full-width <tr><td style="padding:0"> row; its accompanying text goes in a separate <tr><td style="padding:24px 32px"> below it. Never use width="50%" or width="33%" on image cells.
8. **Ending**: End the email after the final content section or CTA. Do NOT include an "About [company]" section, company boilerplate paragraph, sign-off block, or footer of any kind — the platform automatically appends a configured "About" section and a compliance footer at send time, and adding your own creates duplicates.

VISUAL DESIGN RULES:
- Use <hr> with style="border:none;border-top:1px solid #e8ecf0;margin:24px 0" between sections
- All buttons must be real HTML <table><tr><td bgcolor><a> buttons, NOT placeholders
- Typography: font-family:Arial,sans-serif throughout, headings 22-26px, body text MUST use explicit font-size:16px on every <td> and <p> element (NEVER below 16px — 15px and 14px are NOT permitted), line-height:1.6. Every text-bearing <td> must carry an explicit style="font-size:16px;..." — do not rely on inherited sizes.
- IMPORTANT: Use the Brand Primary Color for heading text, header backgrounds, and CTA button backgrounds. Use Brand Secondary Color for accent elements (stat cards, highlights, secondary buttons). Do NOT fall back to navy (#0a2540) or generic blue when brand colors are provided.
- Body text: #333 for primary body, #555 for secondary/lighter text
- Follow the Header rule above exclusively for logo placement; never add a second logo below a prebuilt header.`,
      "hubspot-1to1": `Generate a personal, conversational email suitable for HubSpot 1:1 Sales Email.
- Do NOT use any HTML tags.
- Write as if one person is emailing another directly.
- Keep it short (under 150 words ideally), warm, and personal.
- Reference the recipient naturally if context is provided.
- Include a soft, non-pushy call to action.`,
      "dynamics-365": `Generate a professional CRM-style email suitable for Dynamics 365 Customer Email.
- Do NOT use any HTML tags.
- Use a structured, formal format with clear sections.
- Include a professional greeting and sign-off.
- Keep the tone business-appropriate and relationship-focused.
- Suitable for customer communications, follow-ups, and account management.`,
    };

    const toneInstructions: Record<string, string> = {
      "professional": "Use a professional, polished tone. Be authoritative yet approachable.",
      "friendly": "Use a warm, friendly, conversational tone. Be personable and engaging.",
      "urgent": "Use an urgent, action-oriented tone. Create a sense of timeliness and importance.",
    };

    let platformInstruction = platformInstructions[platformKey] || platformInstructions["outlook"];
    const toneInstruction = toneInstructions[toneKey] || toneInstructions["professional"];

    const platformLabel: Record<string, string> = {
      "outlook": "Outlook",
      "hubspot-marketing": "HubSpot Marketing Email",
      "hubspot-1to1": "HubSpot 1:1 Email",
      "dynamics-365": "Dynamics 365 Customer Email",
    };

    const selectedAssets = assetIds?.length
      ? await db.select().from(contentAssets).where(
          and(
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
            eq(contentAssets.marketId, ctx.marketId),
            inArray(contentAssets.id, assetIds),
          )
        )
      : [];

    const [groundingContext, strategicCtx] = await Promise.all([
      loadGroundingContext(ctx.tenantDomain, ctx.marketId, {writingPerspective:perspective.data, draftWritingPerspective}),
      loadStrategicContext(ctx.tenantDomain, ctx.marketId),
    ]);
    const strategicContext = formatStrategicContextForPrompt(strategicCtx);

    let personaContext = "";
    if (personaIds?.length) {
      const selectedPersonas = await Promise.all(
        personaIds.map((pid: string) => storage.getPersona(pid))
      );
      const validPersonas = selectedPersonas.filter(Boolean);
      if (validPersonas.length) {
        personaContext = formatPersonaContextForPrompt(validPersonas as any);
      }
    }

    const [companyProfile] = await db.select().from(companyProfiles)
      .where(and(
        eq(companyProfiles.tenantDomain, ctx.tenantDomain),
        eq(companyProfiles.marketId, ctx.marketId),
      ))
      .limit(1);

    const logoAssets = await db.select().from(brandAssets)
      .where(and(
        eq(brandAssets.tenantDomain, ctx.tenantDomain),
        eq(brandAssets.status, "active"),
      ))
      .limit(5);
    // Only treat an asset as the logo when it is explicitly a logo — the old
    // "any image file" fallback once picked an unrelated photo as the header
    // logo. A prebuilt email header banner (name contains "header") is used
    // as the full-width header image instead of the AI-composed banner.
    // Both are matched by name across ALL active brand assets (not a
    // limit(5) sample, which could miss the right asset).
    const logoAsset = logoAssets.find((a: any) =>
      a.name?.toLowerCase().includes("logo") || a.assetType === "logo"
    );
    const [headerAsset] = await db.select().from(brandAssets)
      .where(and(
        eq(brandAssets.tenantDomain, ctx.tenantDomain),
        eq(brandAssets.marketId, ctx.marketId),
        eq(brandAssets.status, "active"),
        ilike(brandAssets.name, "%header%"),
      ))
      .orderBy(brandAssets.name)
      .limit(1);

    let brandContext = "";
    if (companyProfile) {
      const parts = [`Company Name: ${companyProfile.companyName}`];
      if (companyProfile.websiteUrl) parts.push(`Website: ${companyProfile.websiteUrl}`);
      if (companyProfile.logoUrl) parts.push(`Company Logo URL: ${companyProfile.logoUrl}`);
      else if (logoAsset?.fileUrl) parts.push(`Company Logo URL: ${logoAsset.fileUrl}`);
      else if (logoAsset?.url) parts.push(`Company Logo URL: ${logoAsset.url}`);
      if (companyProfile.industry) parts.push(`Industry: ${companyProfile.industry}`);
      if (companyProfile.description) parts.push(`Company Description: ${companyProfile.description}`);
      brandContext = parts.join("\n");
    }

    const tenantRow = await storage.getTenantByDomain(ctx.tenantDomain);
    const brandPrimary = tenantRow?.primaryColor || "#810FFB";
    const brandSecondary = tenantRow?.secondaryColor || "#E60CB3";
    brandContext += `\nBrand Primary Color: ${brandPrimary}`;
    brandContext += `\nBrand Secondary Color: ${brandSecondary}`;
    brandContext += `\nIMPORTANT: Wherever the instructions say "BRAND_PRIMARY_COLOR", use ${brandPrimary}. Wherever they say "BRAND_SECONDARY_COLOR" or "Brand Secondary Color", use ${brandSecondary}. Use these exact hex values in bgcolor attributes, background-color styles, and color styles.`;

    // The logo belongs only in the fallback header, never in an independent
    // instruction that could contradict the prebuilt-header rule.
    const logoUrl = companyProfile?.logoUrl || logoAsset?.fileUrl || logoAsset?.url || (tenantRow as any)?.logoUrl || "";
    const resolvedLogoRule = logoUrl
      ? `Include the company logo image in the header as <img src="${logoUrl}" style="height:40px;width:auto;display:block;margin-bottom:8px;border:0" alt="Logo">.`
      : `Do NOT include any <img> element for a logo or icon in the header — no logo URL has been provided. Use only text (company name, headline, subheading) in the header.`;

    // HEADER_RULE: prefer the tenant's prebuilt email header image (a brand
    // asset whose name contains "header") over an AI-composed colored banner.
    const headerImageUrl = (headerAsset as any)?.fileUrl || (headerAsset as any)?.url || "";
    const resolvedHeaderRule = headerImageUrl
      ? `Use the company's prebuilt email header image as the FIRST row of the email: <tr><td style="padding:0"><img src="${headerImageUrl}" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0" alt="Header"></td></tr>. Do NOT compose a colored banner block, do NOT add a separate logo image, and do NOT repeat the company name in the header. Directly below the header image, add a <td style="padding:24px 32px 0 32px"> row containing the bold headline (max font-size 26px, Brand Primary Color) and a subheading in #555555.`
      : `Compose a branded header banner: use the Brand Primary Color as the header background-color. ${resolvedLogoRule} Company name in small uppercase white text (letter-spacing:2px), a bold headline (h1 style, max font-size 26px, color:#ffffff), and a subheading in white/light text.`;
    platformInstruction = platformInstruction.replace(/HEADER_RULE/g, resolvedHeaderRule);

    const assetContext = selectedAssets
      .map((a: any) => {
        const parts = [`## ${a.title}`];
        if (a.url) parts.push(`URL: ${a.url}`);
        if (a.leadImageUrl) parts.push(`Lead Image URL: ${a.leadImageUrl}`);
        if (a.aiSummary) parts.push(`### AI Summary\n${a.aiSummary}`);
        if (a.content) parts.push(`### Content\n${a.content}`);
        else if (a.description) parts.push(`### Description\n${a.description}`);
        return parts.join("\n");
      })
      .join("\n\n");
    const assetLinkRules = buildAssetLinkRules(selectedAssets, callToAction);

    const prompt = `You are an expert B2B email marketing copywriter. Generate an email for the "${platformLabel[platformKey] || "Outlook"}" platform.

## Platform Instructions
${platformInstruction}

## Tone
${toneInstruction}

${callToAction ? `## Call to Action\nThe email should drive the reader toward this action: ${callToAction}\n\n` : ""}${recipientContext ? `## Recipient Context\n${recipientContext}\n\n` : ""}${brandContext ? `## Company & Brand Identity\n${brandContext}\nUse the company name and brand colors throughout the email. If a logo URL is provided, include it in the header.\n\n` : ""}${groundingContext ? `## Brand & Marketing Guidelines\n${groundingContext}\n\n` : ""}${strategicContext ? `${strategicContext}\n\n` : ""}${personaContext ? `${personaContext}\n\n` : ""}## Content Assets
${assetContext || "(no assets provided)"}

${assetLinkRules ? `${assetLinkRules}\n\n` : ""}${instructions ? `## Additional Instructions\n${instructions}\n\n` : ""}## Response Format
Structure your response using these exact delimiters:

===EMAIL_BODY_START===
(your email body here)
===EMAIL_BODY_END===

===SUBJECT_LINES_START===
1. (first subject line suggestion)
2. (second subject line suggestion)
3. (third subject line suggestion)
===SUBJECT_LINES_END===`;

    const result = await completeForFeature("marketing_tasks", prompt);

    let emailBody = "";
    let subjectLineSuggestions: string[] = [];

    const bodyMatch = result.text.match(/===EMAIL_BODY_START===([\s\S]*?)===EMAIL_BODY_END===/);
    if (bodyMatch) {
      emailBody = bodyMatch[1].trim();
    } else {
      emailBody = result.text;
    }

    const subjectMatch = result.text.match(/===SUBJECT_LINES_START===([\s\S]*?)===SUBJECT_LINES_END===/);
    if (subjectMatch) {
      subjectLineSuggestions = subjectMatch[1].trim().split("\n")
        .map(line => line.replace(/^\d+\.\s*/, "").trim())
        .filter(Boolean);
    }

    if (platformKey === "hubspot-marketing") {
      emailBody = emailBody
        .replace(/```html\s*/gi, "")
        .replace(/```\s*$/gm, "")
        .trim();

      emailBody = emailBody.replace(
        /\[CTA_BUTTON:\s*"([^"]+)"\s*(?:→|->|—>)\s*([^\]\s]+)\s*\]/gi,
        (_, text, url) => `<table cellpadding="0" cellspacing="0" border="0" style="margin:24px auto;"><tr><td align="center" bgcolor="${brandPrimary}" style="border-radius:6px;"><a href="${url}" target="_blank" style="display:inline-block;padding:14px 32px;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:6px;">${text}</a></td></tr></table>`
      );

      emailBody = emailBody.replace(
        /width\s*=\s*"(56[1-9]|5[7-9]\d|[6-9]\d{2}|\d{4,})"/gi,
        'width="560"'
      );
      emailBody = emailBody.replace(
        /max-width:\s*(56[1-9]|5[7-9]\d|[6-9]\d{2}|\d{4,})px/gi,
        'max-width:560px'
      );
      emailBody = emailBody.replace(
        /width:\s*(56[1-9]|5[7-9]\d|[6-9]\d{2}|\d{4,})px/gi,
        'width:560px'
      );

      emailBody = emailBody.replace(
        /<img([^>]*)>/gi,
        (match, attrs) => {
          let result = match;
          result = result.replace(/width\s*=\s*"(\d+)"/i, (m: string, w: string) => {
            return parseInt(w, 10) > 496 ? 'width="560"' : m;
          });
          if (!/style\s*=/i.test(result)) {
            result = result.replace(/<img/i, '<img style="max-width:560px;height:auto;display:block"');
          } else {
            result = result.replace(/style\s*=\s*"/i, 'style="max-width:560px;');
          }
          return result;
        }
      );

      emailBody = emailBody.replace(
        /<table([^>]*?)>/gi,
        (match, attrs) => {
          if (/width\s*=\s*"560"/i.test(attrs)) {
            if (!/style/i.test(attrs)) {
              return `<table${attrs} style="max-width:560px;table-layout:fixed">`;
            }
            return match.replace(/style\s*=\s*"/i, 'style="max-width:560px;table-layout:fixed;');
          }
          return match;
        }
      );

      emailBody = emailBody.replace(
        /<img(?![^>]*width\s*=)([^>]*?)>/gi,
        (match, attrs) => {
          return `<img${attrs} width="560" style="display:block;max-width:100%;height:auto">`;
        }
      );

      emailBody = emailBody.replace(
        /min-width:\s*(56[1-9]|5[7-9]\d|[6-9]\d{2}|\d{4,})px/gi,
        'min-width:560px'
      );

      emailBody = emailBody.replace(
        /(<table[^>]*?)width\s*:\s*auto([^>]*?>)/gi,
        '$1width:560px$2'
      );

      emailBody = emailBody.replace(/<!DOCTYPE[^>]*>/gi, "");
      emailBody = emailBody.replace(/<\/?html[^>]*>/gi, "");
      emailBody = emailBody.replace(/<head[^>]*>[\s\S]*?<\/head>/gi, "");
      emailBody = emailBody.replace(/<\/?body[^>]*>/gi, "");
      emailBody = emailBody.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");

      emailBody = emailBody.replace(/^\s*<p[^>]*>\s*(Hi\s+there|Hello\s+there|Dear\s+(Reader|Friend|Colleague))[^<]*<\/p>\s*/i, "");
      emailBody = emailBody.replace(/^\s*(Hi\s+there|Hello\s+there|Dear\s+(Reader|Friend|Colleague))\s*[,!.]?\s*(<br\s*\/?\s*>){1,2}\s*/i, "");

      const hasOuterWrapper = /^\s*<table[^>]*(?:width\s*=\s*"(560|600)"|max-width\s*:\s*(560|600)px)/i.test(emailBody);
      if (!hasOuterWrapper) {
        emailBody = `<table width="100%" cellpadding="0" cellspacing="0" border="0" align="center" style="width:100%;max-width:560px;margin:0 auto;overflow:hidden"><tr><td>${emailBody}</td></tr></table>`;
      }

      // Mobile readability: bump any inline font-size under 15px up to 16px.
      // Inline styles defeat media queries, and the HubSpot paste path has no
      // media queries at all, so the floor must live in the fragment itself.
      emailBody = enforceMinimumFontSize(emailBody);
      // One consistent typeface throughout — AI output otherwise mixes
      // Georgia/'Helvetica Neue'/system stacks between rows.
      emailBody = normalizeFontFamily(emailBody);
      emailBody = hardenCtaButtons(emailBody);
    }

    // Buttons that promote a selected asset must go to that asset, not to a
    // reused call-to-action URL. Runs before link wrapping so each distinct
    // destination gets its own tracked link.
    let unlinkedAssets: string[] = [];
    if (platformKey === "hubspot-marketing" && selectedAssets.length > 0) {
      const linkRepair = repairAssetLinks(emailBody, selectedAssets);
      emailBody = linkRepair.html;
      unlinkedAssets = linkRepair.unlinkedAssets;
    }

    const coachingTipsMap: Record<string, string[]> = {
      "outlook": [
        "Keep subject lines under 60 characters for Outlook's preview pane",
        "Avoid heavy formatting — Outlook strips most CSS",
        "Use short paragraphs and bullet points for scannability",
        "Include a clear text-based CTA since styled buttons may not render",
      ],
      "hubspot-marketing": [
        "Use a single-column layout for best mobile rendering",
        "Keep the primary CTA above the fold",
        "Personalize with HubSpot tokens like {{contact.firstname}}",
        "Test with HubSpot's email preview tool before sending",
        "HubSpot adds its own greeting section — no need to add 'Hi there' in the HTML body",
        "The generated HTML is 560px wide to fit within HubSpot's 600px editor frame",
      ],
      "hubspot-1to1": [
        "Keep it under 150 words for higher response rates",
        "Reference something specific about the recipient",
        "Ask a question to encourage a reply",
        "Avoid marketing language — write like a real person",
      ],
      "dynamics-365": [
        "Use Dynamics merge fields for personalization",
        "Include a follow-up task reminder in your CRM workflow",
        "Keep the email concise and action-oriented",
        "Reference previous interactions when possible",
      ],
    };

    const coachingTips = coachingTipsMap[platformKey] || coachingTipsMap["outlook"];
    const subject = subjectLineSuggestions[0] || "Generated Email";
    const isHtml = platformKey === "hubspot-marketing";

    // Optionally wrap outbound URLs in tracked redirects with UTM tags. We do
    // this after platform-specific HTML rewriting so the link-replacer doesn't
    // have to know about HubSpot's table structure.
    let wrapInfo: { createdSlugs: string[] } | null = null;
    if (wrapLinks) {
      let campaignContext: { id: string; name: string } | null = null;
      if (campaignId) {
        const [c] = await db.select({ id: campaigns.id, name: campaigns.name })
          .from(campaigns)
          .where(and(eq(campaigns.id, campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)))
          .limit(1);
        if (c) campaignContext = c;
      }
      const utmCampaignVal = slugifyForUtm(campaignContext?.name, "newsletter");
      const wrapped = await wrapOutboundLinksInText(emailBody, {
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId,
        campaignId: campaignContext?.id ?? null,
        userId: ctx.userId,
        utm: {
          source: platformKey,
          medium: "email",
          campaign: utmCampaignVal,
          content: "newsletter",
        },
        source: "email-wrap",
        redirectBase: { protocol: req.protocol, host: req.get("host") || undefined },
        label: campaignContext ? `Email · ${campaignContext.name}` : "Email · newsletter",
      });
      emailBody = wrapped.text;
      wrapInfo = { createdSlugs: wrapped.createdSlugs };
    }

    res.json({
      subject,
      previewText: "",
      htmlBody: isHtml ? emailBody : "",
      textBody: isHtml ? "" : emailBody,
      subjectLineSuggestions,
      coachingTips,
      platform: platformKey,
      usage: result.usage,
      wrappedLinks: wrapInfo?.createdSlugs.length ?? 0,
      unlinkedAssets,
    });
  });

  registerNewsletterReadRoutes(app, guardFeature);

  app.post("/api/email/saved", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    const {
      campaignId, subject, previewText, htmlBody, textBody, platform, tone,
      callToAction, recipientContext, subjectLineSuggestions, coachingTips,
      sourceAssetIds, scheduledAt, fontFamily, label,
      senderIdentityId, marketingSegmentId, recipientListId,
    } = req.body;
    if (!subject?.trim() || (!htmlBody?.trim() && !textBody?.trim())) {
      return res.status(400).json({ error: "subject and either htmlBody or textBody are required" });
    }
    // Validate that the supplied campaignId belongs to this tenant to prevent
    // cross-tenant references from guessed IDs.
    if (campaignId) {
      const [campaign] = await db.select({ id: campaigns.id })
        .from(campaigns)
        .where(and(eq(campaigns.id, campaignId), eq(campaigns.tenantDomain, ctx.tenantDomain)))
        .limit(1);
      if (!campaign) {
        return res.status(400).json({ error: "Campaign not found" });
      }
    }
    const deliveryCheck = await validateDraftDeliveryTargets(
      ctx,
      { senderIdentityId, marketingSegmentId, recipientListId },
      "create",
    );
    if (!deliveryCheck.ok) {
      return res.status(deliveryCheck.status).json({ error: deliveryCheck.error });
    }
    // Validate fontFamily against the curated list
    const resolvedFont = CURATED_EMAIL_FONTS.find(f => f.value === fontFamily)?.value ?? null;
    const [row] = await db.insert(generatedEmails).values({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      campaignId,
      platform: platform || "outlook",
      tone: tone || "professional",
      callToAction: callToAction || null,
      recipientContext: recipientContext || null,
      subject,
      previewText,
      htmlBody: hardenCtaButtons(htmlBody || ""),
      textBody,
      subjectLineSuggestions: subjectLineSuggestions || null,
      coachingTips: coachingTips || null,
      ...(label !== undefined ? { label: label || null } : {}),
      sourceAssetIds: Array.isArray(sourceAssetIds) && sourceAssetIds.length > 0 ? sourceAssetIds : null,
      scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
      fontFamily: resolvedFont,
      senderIdentityId: deliveryCheck.values.senderIdentityId ?? null,
      marketingSegmentId: deliveryCheck.values.marketingSegmentId ?? null,
      recipientListId: deliveryCheck.values.recipientListId ?? null,
      // Carry reusable section settings (About copy, blog/events descriptions
      // and links) forward from the most recently configured email so they
      // don't have to be retyped — item selections stay per-email.
      sections: await (async () => {
        try {
          const [prev] = await db.select({ sections: generatedEmails.sections })
            .from(generatedEmails)
            .where(and(
              eq(generatedEmails.tenantDomain, ctx.tenantDomain),
              eq(generatedEmails.marketId, ctx.marketId),
              isNotNull(generatedEmails.sections),
            ))
            .orderBy(desc(generatedEmails.updatedAt))
            .limit(1);
          const s: any = prev?.sections;
          if (!s) return null;
          const carried: any = {
            ...(s.eventsCalendarUrl ? { eventsCalendarUrl: s.eventsCalendarUrl } : {}),
            ...(s.blogIndexUrl ? { blogIndexUrl: s.blogIndexUrl } : {}),
            ...(s.blogSectionTitle ? { blogSectionTitle: s.blogSectionTitle } : {}),
            ...(s.blogIntro ? { blogIntro: s.blogIntro } : {}),
            ...(s.generalInfo ? { generalInfo: s.generalInfo } : {}),
          };
          return Object.keys(carried).length ? carried : null;
        } catch {
          return null;
        }
      })(),
      createdBy: ctx.userId,
    } as InsertGeneratedEmail).returning();
    res.status(201).json(row);
  });

  app.patch("/api/email/saved/:id", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    const { subject, htmlBody, textBody, status, label, sourceAssetIds, scheduledAt, fontFamily } = req.body;
    const updates: Record<string, any> = { updatedAt: new Date() };
    if (subject !== undefined) updates.subject = subject;
    if (htmlBody !== undefined) updates.htmlBody = hardenCtaButtons(htmlBody);
    if (textBody !== undefined) updates.textBody = textBody;
    if (status !== undefined) updates.status = status;
    if (label !== undefined) updates.label = label || null;
    if ("campaignId" in req.body) {
      const campaignId = typeof req.body.campaignId === "string" && req.body.campaignId ? req.body.campaignId : null;
      if (campaignId) {
        const [owned] = await db.select({ id: campaigns.id }).from(campaigns).where(and(
          eq(campaigns.id, campaignId),
          eq(campaigns.tenantDomain, ctx.tenantDomain),
          ne(campaigns.status, "deleted"),
        ));
        if (!owned) return res.status(400).json({ error: "That campaign was not found." });
      }
      updates.campaignId = campaignId;
    }
    if (sourceAssetIds !== undefined) updates.sourceAssetIds = Array.isArray(sourceAssetIds) && sourceAssetIds.length > 0 ? sourceAssetIds : null;
    if ("scheduledAt" in req.body) updates.scheduledAt = scheduledAt ? new Date(scheduledAt) : null;
    if (fontFamily !== undefined) updates.fontFamily = CURATED_EMAIL_FONTS.find(f => f.value === fontFamily)?.value ?? null;
    if ("senderIdentityId" in req.body || "marketingSegmentId" in req.body || "recipientListId" in req.body) {
      const deliveryCheck = await validateDraftDeliveryTargets(
        ctx,
        {
          senderIdentityId: "senderIdentityId" in req.body ? req.body.senderIdentityId : undefined,
          marketingSegmentId: "marketingSegmentId" in req.body ? req.body.marketingSegmentId : undefined,
          recipientListId: "recipientListId" in req.body ? req.body.recipientListId : undefined,
        },
        "patch",
      );
      if (!deliveryCheck.ok) {
        return res.status(deliveryCheck.status).json({ error: deliveryCheck.error });
      }
      Object.assign(updates, deliveryCheck.values);
    }
    const [row] = await db.update(generatedEmails)
      .set(updates)
      .where(and(
        eq(generatedEmails.id, req.params.id),
        eq(generatedEmails.tenantDomain, ctx.tenantDomain),
        eq(generatedEmails.marketId, ctx.marketId),
      ))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  // ── Email sections (case study / upcoming events / recent updates) ──────

  // Options for the section pickers.
  // - events: upcoming conferences (Orbit Events module) + content-asset events
  //   (workshop/webinar typed assets with a future assetDate) + website MCP events.
  //   All three sources are merged and deduplicated by name+date.
  // - caseStudies: all active case_study digital assets (url optional — shown as
  //   "(no URL)" in the picker; the renderer omits the link gracefully)
  // - blogPosts: url-fronted blog_post digital assets ordered by publish date;
  //   assets without a usable URL (content drafts/briefs) are excluded
  app.get("/api/email/section-options", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    const now = new Date();
    const horizon = new Date(now.getTime() + 365 * 24 * 3600 * 1000); // 12 months — website may list further out

    // Match the content library's own filter: exclude archived only.
    // Using eq(status, "active") was hiding draft/other-status assets that
    // are perfectly visible in the library — the picker must show the same set.
    const assetBaseWhere = and(
      eq(contentAssets.tenantDomain, ctx.tenantDomain),
      eq(contentAssets.marketId, ctx.marketId),
      ne(contentAssets.status, "archived"),
    );

    const [orbitEvents, contentAssetEvents, caseStudies, blogPosts, mcpEvents] = await Promise.all([
      db.select({
        id: conferences.id,
        name: conferences.name,
        location: conferences.location,
        website: conferences.website,
        startDate: conferences.startDate,
        endDate: conferences.endDate,
      }).from(conferences)
        .where(and(
          eq(conferences.tenantDomain, ctx.tenantDomain),
          or(eq(conferences.marketId, ctx.marketId), isNull(conferences.marketId)),
          isNotNull(conferences.startDate),
          sql`${conferences.startDate} >= ${now}`,
          sql`${conferences.startDate} <= ${horizon}`,
        ))
        .orderBy(conferences.startDate),

      // Events stored as content assets: assets with assetType in
      // ['workshop','webinar','event'] OR a category named "Event".
      // Most real event assets are stored as assetType='other' with an "Event"
      // category, so the category join is required — assetType alone misses them.
      // Prefixed "ca_<id>" so the PUT endpoint can distinguish from conferences.
      db.select({
        id: contentAssets.id,
        title: contentAssets.title,
        url: contentAssets.url,
        assetDate: contentAssets.assetDate,
        location: contentAssets.description,
      }).from(contentAssets)
        .leftJoin(contentAssetCategories, eq(contentAssets.categoryId, contentAssetCategories.id))
        .where(and(
          assetBaseWhere,
          or(
            inArray(contentAssets.assetType, ["workshop", "webinar", "event"] as any[]),
            ilike(contentAssetCategories.name, "event"),
          ),
          isNotNull(contentAssets.assetDate),
          sql`${contentAssets.assetDate} >= ${now}`,
          sql`${contentAssets.assetDate} <= ${horizon}`,
        ))
        .orderBy(contentAssets.assetDate)
        .limit(50),

      // Case studies: assets with assetType='case_study' OR a category named
      // "Case Study". Most real case studies are assetType='other' with a
      // "Case Study" category, so the category join is required.
      db.select({
        id: contentAssets.id,
        title: contentAssets.title,
        url: contentAssets.url,
        assetType: contentAssets.assetType,
        assetDate: contentAssets.assetDate,
        leadImageUrl: contentAssets.leadImageUrl,
        aiSummary: contentAssets.aiSummary,
      }).from(contentAssets)
        .leftJoin(contentAssetCategories, eq(contentAssets.categoryId, contentAssetCategories.id))
        .where(and(
          assetBaseWhere,
          or(
            eq(contentAssets.assetType, "case_study"),
            ilike(contentAssetCategories.name, "case study"),
          ),
        ))
        .orderBy(desc(sql`COALESCE(${contentAssets.assetDate}, ${contentAssets.createdAt})`))
        .limit(50),

      // Blog posts: assetType='blog_post' OR category named "Blog Post".
      db.select({
        id: contentAssets.id,
        title: contentAssets.title,
        url: contentAssets.url,
        assetType: contentAssets.assetType,
        assetDate: contentAssets.assetDate,
        leadImageUrl: contentAssets.leadImageUrl,
      }).from(contentAssets)
        .leftJoin(contentAssetCategories, eq(contentAssets.categoryId, contentAssetCategories.id))
        .where(and(
          assetBaseWhere,
          or(
            eq(contentAssets.assetType, "blog_post"),
            ilike(contentAssetCategories.name, "blog post"),
          ),
          // Only url-fronted digital assets are selectable — content briefs /
          // drafts have no usable public URL and must not appear in the picker.
          isNotNull(contentAssets.url),
          sql`${contentAssets.url} <> ''`,
        ))
        .orderBy(desc(sql`COALESCE(${contentAssets.assetDate}, ${contentAssets.createdAt})`))
        .limit(50),

      // Website MCP events — gracefully returns [] when not connected or the
      // list_events tool isn't available on the connected site build yet.
      websiteMcp.listEvents(ctx.tenantDomain, 100, { upcoming: true }).catch(() => [] as websiteMcp.WebsiteEventSummary[]),
    ]);

    // Merge orbit events + MCP events, deduplicated by normalised name+date key.
    // Orbit entries take precedence (they already have a local conference record
    // the social team can link campaigns to).
    const normKey = (name: string, date?: string | Date | null) => {
      const d = date ? new Date(date).toISOString().slice(0, 10) : "";
      return `${name.trim().toLowerCase()}|${d}`;
    };
    const seenKeys = new Set(orbitEvents.map(e => normKey(e.name, e.startDate)));

    // Content-asset events (workshop/webinar) — prefixed "ca_<id>" so the
    // PUT endpoint can tell them apart from conference UUIDs.
    const caEvents = contentAssetEvents
      .filter(e => !seenKeys.has(normKey(e.title, e.assetDate)))
      .map(e => {
        seenKeys.add(normKey(e.title, e.assetDate));
        return {
          id: `ca_${e.id}`,
          name: e.title,
          location: null as string | null,
          website: e.url ?? null,
          startDate: e.assetDate as string | null,
          endDate: null as string | null,
          source: "library" as const,
        };
      });

    const mcpOnlyEvents = mcpEvents
      .filter(e => {
        if (!e.name || !e.startDate) return false;
        const start = new Date(e.startDate);
        if (start < now || start > horizon) return false;
        return !seenKeys.has(normKey(e.name, e.startDate));
      })
      .map(e => ({
        id: `mcp_${e.id}`,
        name: e.name,
        location: e.location ?? null,
        website: e.url ?? null,
        startDate: e.startDate ?? null,
        endDate: e.endDate ?? null,
        source: "website" as const,
      }));

    const events = [
      ...orbitEvents.map(e => ({ ...e, source: "orbit" as const })),
      ...caEvents,
      ...mcpOnlyEvents,
    ].sort((a, b) => {
      const da = a.startDate ? new Date(a.startDate).getTime() : Infinity;
      const db2 = b.startDate ? new Date(b.startDate).getTime() : Infinity;
      return da - db2;
    });

    res.json({ events, caseStudies, blogPosts });
  });

  // Pickers for email content blocks. Served under the email feature so the
  // block editor works for plans without the full asset-library pages.
  // - images: non-archived Visual/Brand Assets that are images
  // - assets: non-archived, URL-fronted Digital/Web Assets (featured items)
  app.get("/api/email/block-options", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    const [imageRows, assetRows] = await Promise.all([
      db.select({
        id: brandAssets.id, name: brandAssets.name, url: brandAssets.url, fileUrl: brandAssets.fileUrl,
        fileType: brandAssets.fileType, categoryName: brandAssetCategories.name, createdAt: brandAssets.createdAt,
      }).from(brandAssets)
        .leftJoin(brandAssetCategories, eq(brandAssets.categoryId, brandAssetCategories.id))
        .where(and(
          eq(brandAssets.tenantDomain, ctx.tenantDomain),
          eq(brandAssets.marketId, ctx.marketId),
          ne(brandAssets.status, "archived"),
        ))
        .orderBy(desc(brandAssets.createdAt))
        .limit(1000),
      db.select({
        id: contentAssets.id, title: contentAssets.title, url: contentAssets.url, assetType: contentAssets.assetType,
        leadImageUrl: contentAssets.leadImageUrl, aiSummary: contentAssets.aiSummary, description: contentAssets.description,
      }).from(contentAssets)
        .where(and(
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          eq(contentAssets.marketId, ctx.marketId),
          ne(contentAssets.status, "archived"),
          isNotNull(contentAssets.url),
          ne(contentAssets.url, ""),
        ))
        .orderBy(desc(contentAssets.createdAt))
        .limit(1000),
    ]);
    const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg)(?:$|[?#])/i;
    const images = imageRows.flatMap(r => {
      const url = r.fileUrl || r.url || "";
      const ft = (r.fileType || "").toLowerCase();
      const isImage = ft.startsWith("image") || ["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ft) || IMAGE_EXT.test(url);
      return url && isImage ? [{ id: r.id, name: r.name, url, categoryName: r.categoryName, createdAt: r.createdAt }] : [];
    });
    res.json({
      images,
      assets: assetRows.map(r => ({
        id: r.id, title: r.title, url: r.url, assetType: r.assetType, leadImageUrl: r.leadImageUrl,
        summary: r.aiSummary || r.description || null,
      })),
    });
  });

  // ── Email block templates (named, reusable block arrangements) ─────────
  // Templates store structure + asset selections only; rendering always
  // re-resolves the referenced assets at send/export time.
  app.get("/api/email/block-templates", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(emailBlockTemplates)
      .where(and(eq(emailBlockTemplates.tenantDomain, ctx.tenantDomain), eq(emailBlockTemplates.marketId, ctx.marketId)))
      .orderBy(emailBlockTemplates.name);
    res.json(rows);
  });

  app.post("/api/email/block-templates", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    if (denyReadOnly(ctx, res)) return;
    const parsed = emailBlockTemplateInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues.map(i => i.message).join("; ") });
    try {
      const [row] = await db.insert(emailBlockTemplates).values({
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId,
        name: parsed.data.name,
        blocks: parsed.data.blocks,
        createdBy: ctx.userId,
      }).returning();
      res.status(201).json(row);
    } catch (err: any) {
      if (err?.code === "23505") return res.status(409).json({ error: "A template with that name already exists" });
      throw err;
    }
  });

  app.patch("/api/email/block-templates/:id", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    if (denyReadOnly(ctx, res)) return;
    const parsed = emailBlockTemplateRenameSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues.map(i => i.message).join("; ") });
    try {
      const [row] = await db.update(emailBlockTemplates)
        .set({ name: parsed.data.name, updatedAt: new Date() })
        .where(and(
          eq(emailBlockTemplates.id, req.params.id),
          eq(emailBlockTemplates.tenantDomain, ctx.tenantDomain),
          eq(emailBlockTemplates.marketId, ctx.marketId),
        ))
        .returning();
      if (!row) return res.status(404).json({ error: "Not found" });
      res.json(row);
    } catch (err: any) {
      if (err?.code === "23505") return res.status(409).json({ error: "A template with that name already exists" });
      throw err;
    }
  });

  // Replace a template's blocks with the editor's current blocks (name kept).
  app.put("/api/email/block-templates/:id/blocks", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    if (denyReadOnly(ctx, res)) return;
    const parsed = emailBlockTemplateBlocksSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues.map(i => i.message).join("; ") });
    const [row] = await db.update(emailBlockTemplates)
      .set({ blocks: parsed.data.blocks, updatedAt: new Date() })
      .where(and(
        eq(emailBlockTemplates.id, req.params.id),
        eq(emailBlockTemplates.tenantDomain, ctx.tenantDomain),
        eq(emailBlockTemplates.marketId, ctx.marketId),
      ))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  app.delete("/api/email/block-templates/:id", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    if (denyReadOnly(ctx, res)) return;
    const [row] = await db.delete(emailBlockTemplates)
      .where(and(
        eq(emailBlockTemplates.id, req.params.id),
        eq(emailBlockTemplates.tenantDomain, ctx.tenantDomain),
        eq(emailBlockTemplates.marketId, ctx.marketId),
      ))
      .returning({ id: emailBlockTemplates.id });
    if (!row) return res.status(404).json({ error: "Not found" });
    res.status(204).end();
  });

  // Save section selections and render the deterministic sections HTML.
  app.put("/api/email/saved/:id/sections", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    const parsedBlocks = emailBlocksSchema.safeParse(req.body?.blocks ?? []);
    if (!parsedBlocks.success) {
      return res.status(400).json({ error: parsedBlocks.error.issues.map(i => i.message).join("; ") });
    }
    const blocks = parsedBlocks.data;
    const { caseStudyAssetId, eventIds, blogAssetIds, eventsCalendarUrl, blogIndexUrl, blogSectionTitle, blogIntro, generalInfo } = req.body as {
      caseStudyAssetId?: string | null;
      eventIds?: string[];
      blogAssetIds?: string[];
      eventsCalendarUrl?: string | null;
      blogIndexUrl?: string | null;
      blogSectionTitle?: string | null;
      blogIntro?: string | null;
      generalInfo?: { senderSignoff?: string | null; senderName?: string | null; senderTitle?: string | null; aboutTitle?: string | null; aboutText?: string | null; aboutImageUrl?: string | null } | null;
    };

    // Outbound email links must be plain http(s) — reject javascript: and
    // other schemes at the boundary rather than trusting the client.
    const isHttpUrl = (u: string) => { try { const p = new URL(u); return p.protocol === "http:" || p.protocol === "https:"; } catch { return false; } };
    for (const [label, val] of [["eventsCalendarUrl", eventsCalendarUrl], ["blogIndexUrl", blogIndexUrl]] as const) {
      if (val && !isHttpUrl(val)) {
        return res.status(400).json({ error: `${label} must be an absolute http(s) URL` });
      }
    }

    const [email] = await db.select().from(generatedEmails)
      .where(and(
        eq(generatedEmails.id, req.params.id),
        eq(generatedEmails.tenantDomain, ctx.tenantDomain),
        eq(generatedEmails.marketId, ctx.marketId),
      ));
    if (!email) return res.status(404).json({ error: "Not found" });

    const wantedEventIds = Array.isArray(eventIds) ? eventIds.filter(Boolean) : [];
    const wantedBlogIds = Array.isArray(blogAssetIds) ? blogAssetIds.filter(Boolean) : [];

    // Split event IDs by source:
    // "ca_<uuid>"  → content-asset events (workshop/webinar)
    // everything else → conferences table
    const caEventIds = wantedEventIds.filter(id => id.startsWith("ca_")).map(id => id.slice(3));
    const confEventIds = wantedEventIds.filter(id => !id.startsWith("ca_") && !id.startsWith("mcp_"));

    // Load selected rows (tenant-scoped). Use ne(status,"archived") to match
    // the content library's own visibility rules (not eq "active" only).
    const [caseStudyRows, confEventRows, caEventRows, blogRows] = await Promise.all([
      caseStudyAssetId
        ? db.select().from(contentAssets).where(and(
            eq(contentAssets.id, caseStudyAssetId),
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
            eq(contentAssets.marketId, ctx.marketId),
            ne(contentAssets.status, "archived"),
          )).limit(1)
        : Promise.resolve([] as any[]),
      confEventIds.length
        ? db.select().from(conferences).where(and(
            inArray(conferences.id, confEventIds),
            eq(conferences.tenantDomain, ctx.tenantDomain),
            or(eq(conferences.marketId, ctx.marketId), isNull(conferences.marketId)),
          )).orderBy(conferences.startDate)
        : Promise.resolve([] as any[]),
      caEventIds.length
        ? db.select({
            id: contentAssets.id,
            title: contentAssets.title,
            url: contentAssets.url,
            assetDate: contentAssets.assetDate,
          }).from(contentAssets).where(and(
            inArray(contentAssets.id, caEventIds),
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
            eq(contentAssets.marketId, ctx.marketId),
            ne(contentAssets.status, "archived"),
          )).orderBy(contentAssets.assetDate)
        : Promise.resolve([] as any[]),
      wantedBlogIds.length
        ? db.select().from(contentAssets).where(and(
            inArray(contentAssets.id, wantedBlogIds),
            eq(contentAssets.tenantDomain, ctx.tenantDomain),
            eq(contentAssets.marketId, ctx.marketId),
            ne(contentAssets.status, "archived"),
          ))
        : Promise.resolve([] as any[]),
    ]);

    const fmtDate = (d: Date | null) => d
      ? new Date(d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
      : "";
    const fmtRange = (s: Date | null, e: Date | null) => {
      if (!s) return "";
      if (!e || new Date(e).toDateString() === new Date(s).toDateString()) return fmtDate(s);
      const sd = new Date(s), ed = new Date(e);
      if (sd.getMonth() === ed.getMonth() && sd.getFullYear() === ed.getFullYear()) {
        return `${sd.toLocaleDateString("en-US", { month: "long", day: "numeric" })}-${ed.getDate()}, ${ed.getFullYear()}`;
      }
      return `${fmtDate(s)} – ${fmtDate(e)}`;
    };

    // Blog posts render newest-first by publish date (fallback createdAt),
    // regardless of the order they were added to the database or selected.
    const blogById = new Map(blogRows.map((r: any) => [r.id, r]));
    const posts: SectionPost[] = wantedBlogIds
      .map(id => blogById.get(id))
      .filter(Boolean)
      .sort((a: any, b: any) => {
        const da = new Date(a.assetDate ?? a.createdAt ?? 0).getTime();
        const db2 = new Date(b.assetDate ?? b.createdAt ?? 0).getTime();
        return db2 - da;
      })
      .map((r: any) => ({ title: r.title, url: r.url || null }));

    // Merge conference + content-asset events, preserving the user's selected order.
    const confById = new Map(confEventRows.map((r: any) => [r.id, r]));
    const caById = new Map(caEventRows.map((r: any) => [r.id, r]));
    const eventsData: SectionEvent[] = wantedEventIds
      .map(id => {
        if (id.startsWith("ca_")) {
          const r = caById.get(id.slice(3));
          return r ? {
            name: r.title as string,
            dateLabel: fmtDate(r.assetDate),
            location: null,
            website: r.url || null,
          } as SectionEvent : null;
        }
        const r = confById.get(id);
        return r ? {
          name: r.name as string,
          dateLabel: fmtRange(r.startDate, r.endDate),
          location: r.location || null,
          website: r.website || null,
        } as SectionEvent : null;
      })
      .filter((e): e is SectionEvent => e !== null);

    const cs = caseStudyRows[0] as any | undefined;
    const [tenantRow] = await db.select({ primaryColor: tenants.primaryColor })
      .from(tenants).where(eq(tenants.domain, ctx.tenantDomain)).limit(1);
    const resolvedBlocks = blocks.length
      ? (await resolveEmailBlocks(blocks, { tenantDomain: ctx.tenantDomain, marketId: ctx.marketId })).blocks
      : [];

    const sectionsHtml = renderEmailSections({
      caseStudy: cs ? {
        title: cs.title,
        blurb: cs.aiSummary || cs.description || cs.overview || "",
        url: cs.url || null,
        imageUrl: cs.leadImageUrl || null,
      } : null,
      events: eventsData,
      posts,
      eventsCalendarUrl: eventsCalendarUrl || null,
      blogIndexUrl: blogIndexUrl || null,
      blogSectionTitle: typeof blogSectionTitle === "string" ? blogSectionTitle.trim().slice(0, 120) || null : null,
      blogIntro: typeof blogIntro === "string" ? blogIntro.trim().slice(0, 500) || null : null,
      generalInfo: generalInfo || null,
      blocks: resolvedBlocks,
      brandPrimary: tenantRow?.primaryColor || undefined,
    });

    const sections = {
      caseStudyAssetId: caseStudyAssetId || null,
      eventIds: wantedEventIds,
      blogAssetIds: wantedBlogIds,
      // Persist explicit nulls (not absent keys) so a cleared field stays
      // cleared and a saved value always round-trips back to the editor.
      eventsCalendarUrl: eventsCalendarUrl?.trim() || null,
      blogIndexUrl: blogIndexUrl?.trim() || null,
      blogSectionTitle: typeof blogSectionTitle === "string" ? blogSectionTitle.trim().slice(0, 120) || null : null,
      blogIntro: typeof blogIntro === "string" ? blogIntro.trim().slice(0, 500) || null : null,
      ...(generalInfo ? { generalInfo } : {}),
      ...(blocks.length ? { blocks } : {}),
    };

    const [row] = await db.update(generatedEmails)
      .set({ sections: sections as any, sectionsHtml: sectionsHtml || null, updatedAt: new Date() })
      .where(eq(generatedEmails.id, email.id))
      .returning();
    res.json(row);
  });

  // Full responsive export (for HubSpot paste): main body + sections wrapped
  // in the same responsive document Orbit uses for its own sends.
  // Unsaved previews need the same image preparation as saved HTML exports.
  app.post("/api/email/prepare-html-images", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    if (typeof req.body.htmlBody !== "string" || req.body.htmlBody.length > 2_000_000) {
      return res.status(400).json({ error: "Provide an HTML body under 2 MB." });
    }
    try {
      const fragment = await prepareEmailImages(hardenCtaButtons(req.body.htmlBody), `${req.protocol}://${req.get("host")}`, ctx.tenantDomain, true);
      return res.json({ fragment });
    } catch {
      return res.status(422).json({ error: "An embedded image could not be prepared. Check that it belongs to this tenant, is an image under 10 MB, and is still available." });
    }
  });

  class EmailImagePreparationError extends Error {}

  /**
   * Full responsive document for a saved email: main body + the given sections
   * HTML, with the same About dedup, font, CTA and image treatment as Orbit's
   * own sends. Shared by the export and the unsaved-sections preview so the
   * preview never drifts from what is actually exported.
   */
  async function buildEmailDocument(
    req: any,
    ctx: { tenantDomain: string; marketId: string },
    email: typeof generatedEmails.$inferSelect,
    sectionsHtml: string | null,
    generalInfo: { aboutTitle?: string | null; aboutText?: string | null } | null | undefined,
    logLabel: string,
  ) {
    // If the configured sections include an About block, drop any AI-written
    // "About …" section from the main body so the export never shows two.
    let mainBody = email.htmlBody || "";
    if (generalInfo?.aboutTitle || generalInfo?.aboutText) {
      const [exportTenant] = await db.select({ name: tenants.name })
        .from(tenants).where(eq(tenants.domain, ctx.tenantDomain)).limit(1);
      mainBody = stripDuplicateAboutSection(mainBody, generalInfo.aboutTitle, exportTenant?.name);
    }
    let body = appendSectionsToBody(mainBody, sectionsHtml);
    const exportBaseUrl = `${req.protocol}://${req.get("host")}`;
    const emailFontFamily = (email as any).fontFamily as string | null | undefined;
    const fontStack = buildFontStack(emailFontFamily);
    const fontWarning = getFontWarning(emailFontFamily);
    body = enforceMinimumFontSize(body);
    body = normalizeFontFamily(body, fontStack);
    body = hardenCtaButtons(body);
    // Exports are pasted into external editors (HubSpot/Wix) whose readers
    // fetch images from the public internet: publish private images and
    // absolutize relative srcs, then harden CTA button backgrounds — same
    // treatment the SendGrid send path applies.
    try {
      body = await prepareEmailImages(body, exportBaseUrl, ctx.tenantDomain, true);
    } catch (err) {
      console.warn(`[${logLabel}] image preparation failed:`, err);
      throw new EmailImagePreparationError("image preparation failed");
    }
    // Build @font-face / @import CSS for the chosen body font so the full
    // document export renders in Apple Mail, iOS Mail, etc. The font URLs must
    // be absolute so email clients can fetch them from outside the app.
    const fontHeadCss = buildFontHeadCss(emailFontFamily, exportBaseUrl);
    // HubSpot's HTML module rejects <html>/<head>/<body>, <style> blocks, and
    // even the tags inside MSO conditional comments (it flags a "missing </td>").
    // hubspotFragment is the paste-safe variant: bare fragment, inline styles
    // only, conditionals stripped.
    const hubspotFragment = body
      .replace(/<!--\[if [^\]]*\]>[\s\S]*?<!\[endif\]-->/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .trim();
    return { html: wrapResponsiveDocument(body, fontHeadCss), fragment: body, hubspotFragment, fontWarning };
  }

  // Live preview of UNSAVED section edits (including content blocks) inside
  // the saved email. Nothing is persisted; archived/deleted block assets are
  // shown as visible placeholders so editors know they will be dropped.
  app.post("/api/email/saved/:id/sections/preview", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    const parsedBlocks = emailBlocksSchema.safeParse(req.body?.blocks ?? []);
    if (!parsedBlocks.success) {
      return res.status(400).json({ error: parsedBlocks.error.issues.map(i => i.message).join("; ") });
    }
    const body = (req.body ?? {}) as Record<string, any>;
    const str = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) || null : null;
    const isHttpUrl = (u: string) => { try { const p = new URL(u); return p.protocol === "http:" || p.protocol === "https:"; } catch { return false; } };
    const eventsCalendarUrl = str(body.eventsCalendarUrl, 2000);
    const blogIndexUrl = str(body.blogIndexUrl, 2000);
    for (const [label, val] of [["eventsCalendarUrl", eventsCalendarUrl], ["blogIndexUrl", blogIndexUrl]] as const) {
      if (val && !isHttpUrl(val)) return res.status(400).json({ error: `${label} must be an absolute http(s) URL` });
    }
    const ids = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x).slice(0, 200) : [];
    const gi = body.generalInfo && typeof body.generalInfo === "object" ? body.generalInfo : null;
    const generalInfo = gi ? {
      senderSignoff: str(gi.senderSignoff, 200), senderName: str(gi.senderName, 200), senderTitle: str(gi.senderTitle, 200),
      aboutTitle: str(gi.aboutTitle, 200), aboutText: str(gi.aboutText, 4000), aboutImageUrl: str(gi.aboutImageUrl, 2000),
    } : null;

    const [email] = await db.select().from(generatedEmails)
      .where(and(
        eq(generatedEmails.id, req.params.id),
        eq(generatedEmails.tenantDomain, ctx.tenantDomain),
        eq(generatedEmails.marketId, ctx.marketId),
      ));
    if (!email) return res.status(404).json({ error: "Not found" });

    // Optional unsaved main-message HTML from the edit dialog, so the preview
    // reflects body edits and section edits together. Never persisted.
    let previewEmail = email;
    if (body.htmlBody !== undefined) {
      if (typeof body.htmlBody !== "string" || body.htmlBody.length > 2_000_000) {
        return res.status(400).json({ error: "htmlBody must be an HTML string under 2 MB" });
      }
      previewEmail = { ...email, htmlBody: body.htmlBody };
    }
    if (body.fontFamily !== undefined) {
      const fontFamily = body.fontFamily;
      let allowed = fontFamily === null || (
        typeof fontFamily === "string" && (
          CURATED_EMAIL_FONTS.some(f => f.value === fontFamily) ||
          (!!fontFamily && fontFamily === email.fontFamily)
        )
      );
      // Match the custom brand option exposed by /api/email/font-options.
      // Trust only server-owned values, never arbitrary client-supplied CSS.
      if (!allowed && typeof fontFamily === "string" && fontFamily) {
        const [bodyFont] = await db.select({ fontFamily: tenantFonts.fontFamily })
          .from(tenantFonts)
          .where(and(
            eq(tenantFonts.tenantDomain, ctx.tenantDomain),
            eq(tenantFonts.fontUsage, "body"),
          ))
          .orderBy(tenantFonts.sortOrder)
          .limit(1);
        allowed = fontFamily === bodyFont?.fontFamily;
      }
      if (!allowed) {
        return res.status(400).json({ error: "fontFamily must be a curated email font, tenant body font, saved font, or null" });
      }
      previewEmail = { ...previewEmail, fontFamily };
    }

    const config = {
      caseStudyAssetId: typeof body.caseStudyAssetId === "string" && body.caseStudyAssetId ? body.caseStudyAssetId : null,
      eventIds: ids(body.eventIds),
      blogAssetIds: ids(body.blogAssetIds),
      eventsCalendarUrl,
      blogIndexUrl,
      blogSectionTitle: str(body.blogSectionTitle, 120),
      blogIntro: str(body.blogIntro, 500),
      generalInfo,
      blocks: parsedBlocks.data,
    };
    // Same renderer as send/export; the preview-only flag only adds markers.
    const sectionsHtml = await renderSectionsPreviewHtml(config, ctx);
    try {
      const doc = await buildEmailDocument(req, ctx, previewEmail, sectionsHtml, generalInfo, "sections-preview");
      res.json({ html: doc.html, fontWarning: doc.fontWarning });
    } catch (err) {
      if (!(err instanceof EmailImagePreparationError)) throw err;
      return res.status(422).json({ error: "An embedded image could not be prepared for the preview. Check that it belongs to this tenant, is an image under 10 MB, and is still available." });
    }
  });

  app.get("/api/email/saved/:id/export-html", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    const [email] = await db.select().from(generatedEmails)
      .where(and(
        eq(generatedEmails.id, req.params.id),
        eq(generatedEmails.tenantDomain, ctx.tenantDomain),
        eq(generatedEmails.marketId, ctx.marketId),
      ));
    if (!email) return res.status(404).json({ error: "Not found" });
    // Re-render sections from the stored selection config so stale snapshots
    // (outdated event dates, retitled/archived blog posts) never reach the export.
    // Falls back to the stored sectionsHtml when no config is present.
    let freshSectionsHtml: string | null = email.sectionsHtml ?? null;
    if (email.sections) {
      try {
        const rendered = await reRenderSectionsHtml(email.sections as any, {
          tenantDomain: ctx.tenantDomain,
          marketId: ctx.marketId,
        });
        if (rendered !== null) freshSectionsHtml = rendered;
      } catch (err) {
        console.warn("[export-html] sections re-render failed; using stored HTML:", err);
      }
    }
    try {
      res.json(await buildEmailDocument(req, ctx, email, freshSectionsHtml, (email.sections as any)?.generalInfo, "export-html"));
    } catch (err) {
      if (!(err instanceof EmailImagePreparationError)) throw err;
      return res.status(422).json({ error: "An embedded image could not be prepared. Check that it belongs to this tenant, is an image under 10 MB, and is still available." });
    }
  });

  app.delete("/api/email/saved/:id", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    const ctx = await getRequestContext(req);
    await db.delete(generatedEmails)
      .where(and(
        eq(generatedEmails.id, req.params.id),
        eq(generatedEmails.tenantDomain, ctx.tenantDomain),
        eq(generatedEmails.marketId, ctx.marketId),
      ));
    res.status(204).send();
  });

  // ══════════════════════════════════════════════════════════
  // SATURN CAPTURE EXTENSION API
  // ══════════════════════════════════════════════════════════

  // Receive a captured asset from the browser extension.
  // The extension must be loaded in a browser where the user is already
  // signed into Orbit (session cookie is forwarded automatically).
  app.post("/api/extension/capture", async (req, res) => {
    if (!await guardFeature(req, res, "saturnCapture")) return;
    const ctx = await getRequestContext(req);
    const { title, url, content, description } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: "title is required" });
    const [row] = await db.insert(contentAssets).values({
      id: randomUUID(),
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      title: title.trim(),
      description,
      url,
      content,
      capturedViaExtension: true,
      createdBy: ctx.userId,
    } as InsertContentAsset).returning();
    res.status(201).json(row);
  });

  // Extension handshake — confirms session is valid and returns context
  app.get("/api/extension/whoami", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    const plan = await getTenantPlan(ctx.tenantDomain);
    const gate = await checkFeatureAccessAsync(plan, "saturnCapture");
    res.json({
      userId: ctx.userId,
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      captureEnabled: gate.allowed,
    });
  });

  app.get("/api/extension/download", async (req, res) => {
    if (!await guardFeature(req, res, "saturnCapture")) return;
    const archiver = (await import("archiver")).default;
    const path = await import("path");
    const fs = await import("fs");

    const extensionDir = path.resolve(process.cwd(), "extensions", "saturn-capture");
    if (!fs.existsSync(extensionDir)) {
      return res.status(404).json({ error: "Extension files not found" });
    }

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="saturn-capture.zip"');

    const archive = archiver("zip", { zlib: { level: 9 } });
    archive.on("error", () => {
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to create zip archive" });
      } else {
        res.destroy();
      }
    });
    archive.pipe(res);
    archive.directory(extensionDir, "saturn-capture");
    await archive.finalize();
  });

  // ══════════════════════════════════════════════════════════
  // DASHBOARD MARKETING SUMMARY
  // ══════════════════════════════════════════════════════════

  app.get("/api/marketing/dashboard-summary", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    try {
      const ctx = await getRequestContext(req);

      const campaignFilter = ctx.marketId
        ? and(eq(campaigns.tenantDomain, ctx.tenantDomain), eq(campaigns.marketId, ctx.marketId))
        : eq(campaigns.tenantDomain, ctx.tenantDomain);

      const allCampaigns = await db.select().from(campaigns).where(campaignFilter);

      const allSummaries = await Promise.all(
        allCampaigns.map(async (c) => {
          const posts = await db.select({ id: generatedPosts.id, platform: generatedPosts.platform, scheduledDate: generatedPosts.scheduledDate })
            .from(generatedPosts)
            .where(eq(generatedPosts.campaignId, c.id));
          const platformCounts: Record<string, number> = {};
          let scheduledCount = 0;
          for (const p of posts) {
            platformCounts[p.platform] = (platformCounts[p.platform] || 0) + 1;
            if (p.scheduledDate) scheduledCount++;
          }
          return {
            id: c.id,
            name: c.name,
            status: c.status,
            startDate: c.startDate,
            numberOfDays: c.numberOfDays,
            totalPosts: posts.length,
            scheduledPosts: scheduledCount,
            platforms: platformCounts,
          };
        })
      );

      const emailFilter = ctx.marketId
        ? and(eq(generatedEmails.tenantDomain, ctx.tenantDomain), eq(generatedEmails.marketId, ctx.marketId))
        : eq(generatedEmails.tenantDomain, ctx.tenantDomain);

      const savedEmails = await db.select({ id: generatedEmails.id, subject: generatedEmails.subject, platform: generatedEmails.platform, label: generatedEmails.label, createdAt: generatedEmails.createdAt })
        .from(generatedEmails)
        .where(emailFilter)
        .orderBy(desc(generatedEmails.createdAt))
        .limit(10);

      res.json({
        campaigns: allSummaries.slice(0, 6),
        savedEmails: savedEmails,
        totals: {
          campaigns: allCampaigns.length,
          totalPosts: allSummaries.reduce((s, c) => s + c.totalPosts, 0),
          scheduledPosts: allSummaries.reduce((s, c) => s + c.scheduledPosts, 0),
          savedEmails: savedEmails.length,
        },
      });
    } catch (err: any) {
      console.error("[Dashboard Marketing Summary] Error:", err);
      res.json({ campaigns: [], savedEmails: [], totals: { campaigns: 0, totalPosts: 0, scheduledPosts: 0, savedEmails: 0 } });
    }
  });

  // ══════════════════════════════════════════════════════════
  // STRATEGIC CONTEXT — surface intelligence summary for UI
  // ══════════════════════════════════════════════════════════

  app.get("/api/strategic-context/summary", async (req, res) => {
    if (!await guardFeature(req, res, "campaigns")) return;
    try {
      const ctx = await getRequestContext(req);
      const sc = await loadStrategicContext(ctx.tenantDomain, ctx.marketId);
      const hasSections = !!(sc.messagingFramework || sc.competitiveIntelligence || sc.gtmPlanSummary || sc.briefingActionItems || sc.recommendations);
      res.json({
        available: hasSections,
        sections: {
          messagingFramework: !!sc.messagingFramework,
          competitiveIntelligence: !!sc.competitiveIntelligence,
          gtmPlan: !!sc.gtmPlanSummary,
          briefingActionItems: !!sc.briefingActionItems,
          recommendations: !!sc.recommendations,
        },
      });
    } catch {
      res.json({ available: false, sections: {} });
    }
  });

  // ══════════════════════════════════════════════════════════
  // PERSONAS & ICP BUILDER
  // ══════════════════════════════════════════════════════════

  app.get("/api/personas", async (req, res) => {
    if (!await guardFeature(req, res, "personaBuilder")) return;
    const ctx = await getRequestContext(req);
    const ctxFilter: ContextFilter = { tenantId: ctx.tenantId, marketId: ctx.marketId, tenantDomain: ctx.tenantDomain, isDefaultMarket: ctx.isDefaultMarket };
    const pagination = parsePaginationParams(req);

    if (!pagination.isPaginated && !pagination.q) {
      const rows = await storage.getPersonasByContext(ctxFilter);
      return res.json(rows);
    }

    const conditions = [eq(personas.tenantDomain, ctx.tenantDomain)];
    if (ctx.marketId) {
      conditions.push(eq(personas.marketId, ctx.marketId));
    } else if (ctx.isDefaultMarket) {
      conditions.push(isNull(personas.marketId));
    }
    if (pagination.q) {
      const pattern = toContainsPattern(pagination.q);
      conditions.push(or(
        ilike(personas.name, pattern),
        ilike(personas.role, pattern),
        ilike(personas.industry, pattern),
        ilike(personas.notes, pattern),
      )!);
    }
    const where = and(...conditions);

    if (!pagination.isPaginated) {
      const rows = await db.select().from(personas)
        .where(where)
        .orderBy(desc(personas.isIcp), personas.name);
      return res.json(rows);
    }

    const [{ value: total }] = await db.select({ value: count() }).from(personas).where(where);
    const items = await db.select().from(personas)
      .where(where)
      .orderBy(desc(personas.isIcp), personas.name)
      .limit(pagination.limit)
      .offset(pagination.offset);
    res.json(buildPaginatedEnvelope(items, Number(total), pagination));
  });

  app.get("/api/personas/:id", async (req, res) => {
    if (!await guardFeature(req, res, "personaBuilder")) return;
    const ctx = await getRequestContext(req);
    const persona = await storage.getPersona(req.params.id);
    if (!persona || persona.tenantDomain !== ctx.tenantDomain) return res.status(404).json({ error: "Not found" });
    res.json(persona);
  });

  app.post("/api/personas", async (req, res) => {
    if (!await guardFeature(req, res, "personaBuilder")) return;
    const ctx = await getRequestContext(req);
    const { name, role, industry, companySize, painPoints, goals, objections, preferredChannels, notes, isIcp } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: "name is required" });
    const persona = await storage.createPersona({
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      name: name.trim(),
      role: role || null,
      industry: industry || null,
      companySize: companySize || null,
      painPoints: painPoints || null,
      goals: goals || null,
      objections: objections || null,
      preferredChannels: preferredChannels || null,
      notes: notes || null,
      isIcp: isIcp || false,
      createdBy: ctx.userId,
    });
    res.status(201).json(persona);
  });

  app.put("/api/personas/:id", async (req, res) => {
    if (!await guardFeature(req, res, "personaBuilder")) return;
    const ctx = await getRequestContext(req);
    const existing = await storage.getPersona(req.params.id);
    if (!existing || existing.tenantDomain !== ctx.tenantDomain) return res.status(404).json({ error: "Not found" });
    const { name, role, industry, companySize, painPoints, goals, objections, preferredChannels, notes, isIcp } = req.body;
    const updates: Record<string, any> = {};
    if (name !== undefined) updates.name = name;
    if (role !== undefined) updates.role = role;
    if (industry !== undefined) updates.industry = industry;
    if (companySize !== undefined) updates.companySize = companySize;
    if (painPoints !== undefined) updates.painPoints = painPoints;
    if (goals !== undefined) updates.goals = goals;
    if (objections !== undefined) updates.objections = objections;
    if (preferredChannels !== undefined) updates.preferredChannels = preferredChannels;
    if (notes !== undefined) updates.notes = notes;
    if (isIcp !== undefined) updates.isIcp = isIcp;
    const updated = await storage.updatePersona(req.params.id, updates);
    res.json(updated);
  });

  app.delete("/api/personas/:id", async (req, res) => {
    if (!await guardFeature(req, res, "personaBuilder")) return;
    const ctx = await getRequestContext(req);
    const existing = await storage.getPersona(req.params.id);
    if (!existing || existing.tenantDomain !== ctx.tenantDomain) return res.status(404).json({ error: "Not found" });
    await storage.deletePersona(req.params.id);
    res.status(204).send();
  });

  app.post("/api/personas/ingest", async (req, res) => {
    if (!await guardFeature(req, res, "personaBuilder")) return;
    const ctx = await getRequestContext(req);
    const { text } = req.body;
    if (!text || typeof text !== "string" || text.trim().length < 10) {
      return res.status(400).json({ error: "Please paste at least a short paragraph of text to extract a persona from." });
    }

    const prompt = `You are an expert B2B marketing strategist. Extract a structured buyer persona from the following text. The text may be from a CRM record, research report, strategy document, meeting notes, or any other source describing a customer or audience segment.

## Source Text
${text.trim().slice(0, 8000)}

## Instructions
Analyze the text and extract as much persona information as possible. Fill in reasonable inferences where the text implies but doesn't explicitly state something. If a field truly cannot be determined, use null.

Return ONLY a valid JSON object (no markdown fences, no explanation) with:
- "name": string (a descriptive persona name like "Enterprise IT Director" — synthesize from the text)
- "role": string | null (job title or role)
- "industry": string | null (target industry)
- "companySize": string | null (e.g. "50-200 employees", "Enterprise 1000+")
- "painPoints": string[] (pain points mentioned or implied, up to 5)
- "goals": string[] (business goals mentioned or implied, up to 5)
- "objections": string[] (buying objections mentioned or implied, up to 4)
- "preferredChannels": string[] (preferred channels mentioned or implied, up to 4)
- "notes": string (brief summary of this persona based on the source text)`;

    try {
      const result = await completeForFeature("marketing_tasks", prompt);
      let parsed: any;
      try {
        const cleaned = result.text.replace(/```(?:json)?\s*/gi, "").replace(/```\s*/g, "").trim();
        parsed = JSON.parse(cleaned);
      } catch {
        const objMatch = result.text.match(/\{[\s\S]*\}/);
        if (objMatch) parsed = JSON.parse(objMatch[0]);
        else throw new Error("Could not parse AI response");
      }
      if (Array.isArray(parsed)) parsed = parsed[0];
      res.json(parsed);
    } catch (err: any) {
      console.error("[Personas] AI ingest error:", err.message);
      res.status(500).json({ error: `Persona extraction failed: ${err.message}` });
    }
  });

  app.post("/api/personas/generate", async (req, res) => {
    if (!await guardFeature(req, res, "personaBuilder")) return;
    if (!await guardManualAction(req, res, "aiPersonaGen")) return;
    const ctx = await getRequestContext(req);

    const [strategicCtx, companyProfile, marketRow] = await Promise.all([
      loadStrategicContext(ctx.tenantDomain, ctx.marketId),
      (async () => {
        const [row] = await db.select().from(companyProfiles)
          .where(and(
            eq(companyProfiles.tenantDomain, ctx.tenantDomain),
            eq(companyProfiles.marketId, ctx.marketId),
          ))
          .limit(1);
        return row;
      })(),
      (async () => {
        const [row] = await db.select().from(markets)
          .where(eq(markets.id, ctx.marketId))
          .limit(1);
        return row;
      })(),
    ]);
    const strategicContext = formatStrategicContextForPrompt(strategicCtx);
    const businessType = (marketRow as any)?.businessType || "b2b";
    const isB2C = businessType === "b2c";

    let companyContext = "";
    if (companyProfile) {
      const parts = [`Company: ${companyProfile.companyName}`];
      if (companyProfile.industry) parts.push(`Industry: ${companyProfile.industry}`);
      if (companyProfile.description) parts.push(`Description: ${companyProfile.description}`);
      companyContext = parts.join("\n");
    }

    const b2bPrompt = `You are an expert B2B marketing strategist. Generate 3 detailed buyer persona suggestions based on the company context and strategic intelligence provided.

${companyContext ? `## Company Context\n${companyContext}\n\n` : ""}${strategicContext ? `${strategicContext}\n\n` : ""}## Instructions
Analyze the company's positioning, target audience, competitive landscape, and messaging to create 3 distinct buyer personas that would be most relevant for this business. Each persona should represent a different segment of the ideal customer base.

Return ONLY a valid JSON array (no markdown fences, no explanation) of 3 objects, each with:
- "name": string (a descriptive name like "Enterprise IT Director" or "Growth-Stage CMO")
- "role": string (job title or role)
- "industry": string (target industry)
- "companySize": string (e.g. "50-200 employees", "Enterprise 1000+")
- "painPoints": string[] (3-5 specific pain points)
- "goals": string[] (3-5 business goals)
- "objections": string[] (2-4 common objections to buying)
- "preferredChannels": string[] (2-4 preferred channels like "LinkedIn", "Email", "Webinars")
- "notes": string (brief description of this persona and why they matter)`;

    const b2cPrompt = `You are an expert B2C marketing strategist specializing in consumer brands. Generate 3 detailed consumer persona suggestions based on the company context and strategic intelligence provided.

${companyContext ? `## Company Context\n${companyContext}\n\n` : ""}${strategicContext ? `${strategicContext}\n\n` : ""}## Instructions
This is a B2C (business-to-consumer) company. Analyze the company's brand positioning, consumer appeal, competitive landscape, and messaging to create 3 distinct consumer personas that would be the most relevant target customers for this business. Each persona should represent a different consumer segment (e.g., demographics, lifestyle, buying motivation).

Focus on consumer-facing characteristics: lifestyle, values, shopping behavior, social media habits, spending patterns, and emotional drivers rather than enterprise/corporate attributes.

Return ONLY a valid JSON array (no markdown fences, no explanation) of 3 objects, each with:
- "name": string (a descriptive consumer archetype like "Weekend Wine Enthusiast" or "Health-Conscious Millennial Mom")
- "role": string (life role or consumer identity, e.g. "Young Professional", "Retired Hobbyist", "Family Decision-Maker")
- "industry": string (relevant consumer segment or lifestyle category)
- "companySize": string (household or spending tier, e.g. "Dual-income household", "Budget-conscious", "Premium spender")
- "painPoints": string[] (3-5 consumer frustrations or unmet needs)
- "goals": string[] (3-5 personal or lifestyle goals related to the product/service)
- "objections": string[] (2-4 reasons they might hesitate to buy)
- "preferredChannels": string[] (2-4 channels like "Instagram", "TikTok", "In-store", "Google Search", "Email newsletters")
- "notes": string (brief description of this consumer persona and why they matter for this brand)`;

    const prompt = isB2C ? b2cPrompt : b2bPrompt;

    try {
      const result = await completeForFeature("marketing_tasks", prompt);
      let parsed: any[] = [];
      try {
        const cleaned = result.text.replace(/```(?:json)?\s*/gi, "").replace(/```\s*/g, "").trim();
        parsed = JSON.parse(cleaned);
        if (!Array.isArray(parsed)) parsed = [parsed];
      } catch {
        const arrayMatch = result.text.match(/\[[\s\S]*\]/);
        if (arrayMatch) parsed = JSON.parse(arrayMatch[0]);
      }
      res.json(parsed.slice(0, 5));
    } catch (err: any) {
      console.error("[Personas] AI generation error:", err.message);
      res.status(500).json({ error: `Persona generation failed: ${err.message}` });
    }
  });
}

// ─── async post generation ───────────────────────────────────────────────────

/**
 * Determine how many unique text variants to generate per platform so that each
 * scheduled day gets a meaningfully different post.
 *
 * Floor: 3 variants (gives even short campaigns a little variety).
 * Ceiling: 10 variants (covers ~two weeks of weekday posts; longer campaigns
 *   cycle the variant pool, which avoids day-after-day repetition while keeping
 *   the backlog manageable and AI generation cost bounded).
 */
const MIN_VARIANTS_PER_PLATFORM = 3;
// Raised from 10 → 30 to support product campaigns where each asset needs its
// own post (e.g. 25 products × 3 platforms = 75 posts minimum per run).
const MAX_VARIANTS_PER_PLATFORM = 30;
// Maximum-volume, multi-platform campaigns make dozens of sequential AI calls.
// The queue's five-minute default can expire shortly before valid completion.
const CAMPAIGN_POST_GENERATION_TIMEOUT_MS = 30 * 60 * 1000;
// Hard cap on how many draft rows a single generation run may persist, across
// all platforms and image variations combined. Raised from 60 → 150 to match
// the higher per-platform cap (30 variants × 3 platforms + image grid buffer).
const MAX_DRAFTS_PER_GENERATION = 150;

function calculateTargetVariantsPerPlatform(
  campaignRow: { numberOfDays: number | null; includeSaturday: boolean | null; includeSunday: boolean | null },
  requested?: number | null,
): { target: number; eligibleDays: number; capped: boolean } {
  const baseDays = campaignRow.numberOfDays ?? 7;
  const daysPerWeek = 5 + (campaignRow.includeSaturday ? 1 : 0) + (campaignRow.includeSunday ? 1 : 0);
  const eligibleDays = Math.max(1, Math.ceil(baseDays * daysPerWeek / 7));
  // When the user explicitly picks a volume, honour it (clamped to the
  // supported range). Otherwise auto-size to the number of eligible days.
  const desired = (typeof requested === "number" && Number.isFinite(requested))
    ? Math.round(requested)
    : eligibleDays;
  const target = Math.min(Math.max(desired, MIN_VARIANTS_PER_PLATFORM), MAX_VARIANTS_PER_PLATFORM);
  return { target, eligibleDays, capped: eligibleDays > MAX_VARIANTS_PER_PLATFORM };
}

async function generatePostsAsync(
  campaignId: string,
  tenantDomain: string,
  marketId: string,
  jobId: string,
  brandImageIds: string[] = [],
  personaIds: string[] = [],
  thematicBrief: string = "",
  thematicUrl: string = "",
  wrapOpts: { wrapLinks?: boolean; ownerUserId?: string; redirectProtocol?: string; redirectHost?: string; includeAssetLeadImages?: boolean; variantsPerPlatform?: number | null; sourceBriefId?: string; sourceBriefContentAsset?: typeof contentAssets.$inferSelect; accountIds?: string[]; onePostPerAsset?: boolean; writingPerspective?:WritingPerspectiveSelection } = {},
  reportProgress?: (patch: { phase?: string; percent?: number; currentItem?: number; totalItems?: number; currentItemName?: string }) => void,
  signal?: AbortSignal,
): Promise<void> {
  const ensureNotAborted = () => {
    if (signal?.aborted) {
      throw new Error("Campaign post generation was cancelled or timed out");
    }
  };
  ensureNotAborted();
  const createdLinkSlugs: string[] = [];
  const markAborted = () => {
    void db.update(scheduledJobRuns)
      .set({
        status: "failed",
        completedAt: new Date(),
        errorMessage: "Campaign post generation was cancelled or timed out",
      })
      .where(eq(scheduledJobRuns.id, jobId))
      .catch(err => {
        console.error("[Saturn] Failed to mark aborted post generation:", err.message);
      });
  };
  signal?.addEventListener("abort", markAborted, { once: true });

  // Default ON: lead images from source content assets are folded into the
  // image-variation grid alongside selected brand-library images.
  const includeAssetLeadImages = wrapOpts.includeAssetLeadImages !== false;

  try {
    await db.update(scheduledJobRuns)
      .set({ status: "running", startedAt: new Date() })
      .where(eq(scheduledJobRuns.id, jobId));
    ensureNotAborted();
    reportProgress?.({ phase: "Loading context", percent: 5 });
    const [campaignRow] = await db.select().from(campaigns)
      .where(and(
        eq(campaigns.id, campaignId),
        eq(campaigns.tenantDomain, tenantDomain),
        eq(campaigns.marketId, marketId),
      ));
    if (!campaignRow) {
      throw new Error("Campaign not found in the active tenant and market");
    }

    // Load campaign assets
    const camAssets = await db.select().from(campaignAssets)
      .where(eq(campaignAssets.campaignId, campaignId))
      .orderBy(campaignAssets.sortOrder);

    const assetIds = camAssets.map(ca => ca.assetId);
    let selectedAssets = assetIds.length
      ? await db.select().from(contentAssets).where(
          and(
            eq(contentAssets.tenantDomain, tenantDomain),
            eq(contentAssets.marketId, marketId),
            inArray(contentAssets.id, assetIds),
          ),
        )
      : [];

    reportProgress?.({ phase: "Refreshing source pages", percent: 8 });
    const sourcesToRefresh = wrapOpts.sourceBriefContentAsset
      ? [...selectedAssets, wrapOpts.sourceBriefContentAsset]
      : selectedAssets;
    const refreshedSources = await refreshCampaignSourceAssets(
      sourcesToRefresh, { tenantDomain, marketId }, signal,
    );
    selectedAssets = refreshedSources.slice(0, selectedAssets.length);
    if (wrapOpts.sourceBriefContentAsset) {
      wrapOpts.sourceBriefContentAsset = refreshedSources[refreshedSources.length - 1];
    }
    ensureNotAborted();

    // Load linked social accounts
    const camSocial = await db.select().from(campaignSocialAccounts)
      .where(eq(campaignSocialAccounts.campaignId, campaignId));
    const socialIds = camSocial.map(cs => cs.socialAccountId);
    const allLinkedAccounts = socialIds.length
      ? await db.select().from(socialAccounts).where(
          and(
            eq(socialAccounts.tenantDomain, tenantDomain),
            eq(socialAccounts.marketId, marketId),
            inArray(socialAccounts.id, socialIds),
          ),
        )
      : [];
    // If the caller specified a subset of account IDs to target, filter to only those.
    const requestedAccountIds = wrapOpts.accountIds;
    const linkedAccounts = requestedAccountIds && requestedAccountIds.length > 0
      ? allLinkedAccounts.filter(a => requestedAccountIds.includes(a.id))
      : allLinkedAccounts;

    // In brief-only mode, skip market positioning + intelligence so posts draw
    // exclusively from the campaign content (briefs, thematic brief, pool assets).
    const briefOnlyMode = !!campaignRow.briefOnlyMode;
    const { groundingContext, strategicContext } =
      await loadCampaignGenerationSupplementalContext(
        tenantDomain,
        marketId,
        briefOnlyMode,
      );

    let personaContext = "";
    if (!briefOnlyMode && personaIds.length > 0) {
      const validPersonas = await db.select().from(personas).where(and(
        inArray(personas.id, personaIds),
        eq(personas.tenantDomain, tenantDomain),
        eq(personas.marketId, marketId),
      ));
      if (validPersonas.length) {
        personaContext = formatPersonaContextForPrompt(validPersonas);
      }
    }

    // Approved/suggested content briefs anchor posts to the campaign's specific topics.
    // Without this the AI drifts into generic content from the founding-signals action
    // items (e.g. "develop thought leadership" → generic marketing posts).
    const campaignBriefs = await db.select({
      title: contentBriefs.title,
      format: contentBriefs.format,
      differentiationAngle: contentBriefs.differentiationAngle,
      targetReader: contentBriefs.targetReader,
      demandSignal: contentBriefs.demandSignal,
    }).from(contentBriefs)
      .where(and(
        eq(contentBriefs.campaignId, campaignId),
        eq(contentBriefs.tenantDomain, tenantDomain),
        eq(contentBriefs.marketId, marketId),
        inArray(contentBriefs.status, ["suggested", "approved"]),
      ))
      .limit(15);

    const briefsContext = campaignBriefs.length > 0
      ? `## Campaign content briefs — every post MUST be grounded in one of these specific topics\n` +
        `The campaign has ${campaignBriefs.length} approved brief${campaignBriefs.length !== 1 ? "s" : ""}. ` +
        `Pick ONE brief per variant and write a post anchored to that exact topic and angle. ` +
        `Do NOT write generic marketing commentary — each post must be traceable to a brief below.\n\n` +
        campaignBriefs.map((b, i) => {
          const lines = [`${i + 1}. ${b.title} (${(b.format ?? "").replace(/_/g, " ")})`];
          if (b.differentiationAngle) lines.push(`   Angle: ${b.differentiationAngle}`);
          if (b.targetReader) lines.push(`   For: ${b.targetReader}`);
          if (b.demandSignal) lines.push(`   Signal: ${b.demandSignal}`);
          return lines.join("\n");
        }).join("\n\n")
      : "";

    // Campaign mission: the specific topic/news/themes this campaign was founded
    // on. Without this, posts drift into generic industry commentary because the
    // prompt only sees brand voice. Built from the campaign's objective +
    // interview answers (themes, news items, product, release) and injected into
    // every post prompt regardless of thematic vs asset mode.
    const campaignMissionContext = (() => {
      const parts: string[] = [];
      const objective = typeof campaignRow.objective === "string" ? campaignRow.objective.trim() : "";
      if (objective) parts.push(`Strategic objective (in the team's own words): ${objective}`);

      const interview = campaignRow.interview;
      if (interview) {
        if (Array.isArray(interview.themes) && interview.themes.length) {
          parts.push(`Themes to push:\n${interview.themes.map((t) => `- ${t}`).join("\n")}`);
        }
        if (Array.isArray(interview.newsItems) && interview.newsItems.length) {
          parts.push(`Top news items to announce (the specific things worth talking about this push):\n${interview.newsItems.map((n) => `- ${n}`).join("\n")}`);
        }
        if (interview.product?.productName?.trim()) {
          const feats = Array.isArray(interview.product.matchedFeatures) && interview.product.matchedFeatures.length
            ? `\n${interview.product.matchedFeatures.slice(0, 12).map((f) => `  - ${f}`).join("\n")}`
            : "";
          parts.push(`Product in focus: ${interview.product.productName.trim()}${feats}`);
        }
        if (interview.releaseDate) parts.push(`Release date: ${interview.releaseDate}`);
        if (interview.notes?.trim()) parts.push(`Additional notes from the team: ${interview.notes.trim()}`);
      }

      if (parts.length === 0) return "";
      return `## Campaign mission — what every post MUST be about\nThese posts belong to a specific campaign with a specific message. Ground every variant in this mission and the news items below. Do NOT drift into generic industry commentary or unrelated statistics.\n\n${parts.join("\n\n")}`;
    })();

    // Suppress founding-signal news in brief-only mode — those are GTM intel items.
    const foundingSignalsContext = briefOnlyMode
      ? ""
      : formatFoundingSignalsForPrompt(campaignRow.foundingSignals ?? null);

    let brandImageAssets: { id: string; fileUrl: string | null; url: string | null; name: string }[] = [];
    if (brandImageIds.length > 0) {
      brandImageAssets = await db.select({
        id: brandAssets.id,
        fileUrl: brandAssets.fileUrl,
        url: brandAssets.url,
        name: brandAssets.name,
      }).from(brandAssets).where(
        and(
          eq(brandAssets.tenantDomain, tenantDomain),
          eq(brandAssets.marketId, marketId),
          inArray(brandAssets.id, brandImageIds),
        ),
      );
    }

    const buildAssetContext = (asset: any): string => {
      const parts = [`## ${asset.title}`];
      if (asset.url) parts.push(`URL: ${asset.url}`);
      if (asset.aiSummary) parts.push(`### AI Summary\n${asset.aiSummary}`);
      if (asset.content) parts.push(`### Content\n${asset.content}`);
      else if (asset.description) parts.push(`### Description\n${asset.description}`);
      return parts.join("\n");
    };

    const platformTargets = linkedAccounts.length
      ? linkedAccounts
      : [{ id: "placeholder", platform: "linkedin", accountName: "Your Company" }];

    const generatedRows: InsertGeneratedPost[] = [];

    reportProgress?.({ phase: "Drafting posts", percent: 15, totalItems: platformTargets.length });

    const isThematic = !!(thematicBrief);

    // In thematic mode, fold any selected campaign assets in as supporting context
    // so the AI can ground the theme in the team's existing materials.
    const supportingAssetContext = (isThematic && selectedAssets.length > 0)
      ? `\n\n## Supporting Campaign Assets\n${selectedAssets.map(buildAssetContext).join("\n\n---\n\n")}`
      : "";

    // Per-asset base visual: prefer the extracted lead image, fall back to
    // the uploaded fileUrl when it's an image MIME type (covers assets that
    // are themselves an uploaded JPG/PNG rather than a URL).
    const assetBaseVisual = (a: any): string | null => {
      if (a.leadImageUrl) return a.leadImageUrl;
      if (a.fileUrl && typeof a.fileType === "string" && a.fileType.startsWith("image/")) {
        return a.fileUrl;
      }
      return null;
    };

    // Pools of (context, sourceUrl) the generator should pull from. In thematic mode
    // there is one pool (the brief, optionally enriched with assets). In asset mode
    // each selected asset becomes a pool entry the generator rotates across.
    // assetId + leadImageUrl flow through so each variant can be persisted with
    // a FK back to its source asset and (optionally) that asset's hero image.
    type ContextPool = {
      context: string;
      sourceUrl: string | null;
      thematic: boolean;
      label: string;
      assetId: string | null;
      leadImageUrl: string | null;
    };
    // If generation was triggered from a brief that has a drafted content asset,
    // surface that asset's lead image and FK in the thematic pool so posts are
    // traceable back to the source asset — mirrors what asset-mode posts get.
    const briefAsset = wrapOpts.sourceBriefContentAsset ?? null;
    const contextPools: ContextPool[] = isThematic
      ? [{
          context: `## Campaign Theme\n${thematicBrief}${thematicUrl ? `\n\nReference URL: ${thematicUrl}` : ""}${briefAsset ? `\n\n## Drafted content asset (source)\n${buildAssetContext(briefAsset)}` : ""}${supportingAssetContext}`,
          sourceUrl: thematicUrl || briefAsset?.url || null,
          thematic: true,
          label: "campaign theme",
          assetId: briefAsset?.id ?? null,
          leadImageUrl: briefAsset ? assetBaseVisual(briefAsset) : null,
        }]
      : selectedAssets.length > 0
        ? selectedAssets.map(a => ({
            context: `## Content Asset\n${buildAssetContext(a)}`,
            sourceUrl: a.url || null,
            thematic: false,
            label: a.title,
            assetId: a.id,
            leadImageUrl: assetBaseVisual(a),
          }))
        : [{
            context: briefOnlyMode
              ? "## Campaign-only source boundary\nNo content asset is attached. Use only the Campaign mission and Campaign content briefs supplied above."
              : "(no specific assets provided — draw from your knowledge of best practices)",
            sourceUrl: null,
            thematic: false,
            label: "general",
            assetId: null,
            leadImageUrl: null,
          }];

    if (
      briefOnlyMode &&
      !isThematic &&
      selectedAssets.length === 0 &&
      campaignBriefs.length === 0 &&
      !campaignMissionContext
    ) {
      throw new Error(
        "Campaign-only generation needs a campaign brief, campaign objective, or attached content asset",
      );
    }

    const { target: targetVariantsPerPlatform, eligibleDays, capped } = calculateTargetVariantsPerPlatform(campaignRow, wrapOpts.variantsPerPlatform);
    const VARIANTS_PER_BATCH = 4; // angles per AI call — keeps prompts focused and JSON parseable
    if (capped) {
      console.log(`[Saturn] Campaign ${campaignId} has ${eligibleDays} eligible posting days but variant target capped at ${targetVariantsPerPlatform}; the variant pool will cycle approximately every ${targetVariantsPerPlatform} scheduled days.`);
    }

    // One-post-per-asset mode: active when the flag is set, we're in asset mode
    // (contextPools has one entry per asset), and there are multiple assets.
    // In this mode every asset is guaranteed one post per platform before extras
    // are generated. The per-platform target is raised to at least the asset count
    // so no asset is silently skipped.
    const onePostPerAsset = wrapOpts.onePostPerAsset === true && !isThematic && contextPools.length > 1;
    // Effective per-platform target: at least assetCount in one-per-asset mode
    // (clamped to MAX so we don't blow out the cap).
    const effectiveTargetVariantsPerPlatform = onePostPerAsset
      ? Math.min(Math.max(targetVariantsPerPlatform, contextPools.length), MAX_VARIANTS_PER_PLATFORM)
      : targetVariantsPerPlatform;

    if (onePostPerAsset) {
      if (contextPools.length > targetVariantsPerPlatform) {
        console.log(
          `[Saturn] One-post-per-asset: raising variant target from ${targetVariantsPerPlatform} → ${effectiveTargetVariantsPerPlatform} ` +
          `to cover all ${contextPools.length} assets (MAX_VARIANTS_PER_PLATFORM=${MAX_VARIANTS_PER_PLATFORM})`,
        );
      }
      if (contextPools.length > MAX_VARIANTS_PER_PLATFORM) {
        console.warn(
          `[Saturn] One-post-per-asset: campaign has ${contextPools.length} assets but MAX_VARIANTS_PER_PLATFORM=${MAX_VARIANTS_PER_PLATFORM}; ` +
          `only ${MAX_VARIANTS_PER_PLATFORM} will be generated per platform — some assets will not get a post.`,
        );
      }
    }

    const campaignAlwaysHashtags = (campaignRow.alwaysHashtags as string[] || [])
      .map((h: string) => h.replace(/^#/, "").replace(/\s+/g, "").trim())
      .filter((h: string) => h.length > 0);

    // (Coverage is computed post-truncation from persisted rows below.)

    let accountVoiceInstructions = "";
    let accountProfile: Awaited<ReturnType<typeof fetchVoiceProfile>> = null;
    let accountPerspective: Awaited<ReturnType<typeof resolveTenantWritingPerspective>> = null;
    // Helper: build the AI prompt for a given pool + batch of angles.
    const buildGenerationPrompt = (
      pool: ContextPool,
      batchAngles: { name: string; directive: string }[],
      usedOpenings: string[],
    ): string => buildSocialPostPrompt({
      account, pool, angles: batchAngles, usedOpenings,
      factContract: briefOnlyMode
        ? "CAMPAIGN-ONLY FACT CONTRACT: The Campaign mission, Campaign content briefs, and campaign theme/content asset below are the ONLY factual sources. Do not introduce outside facts, statistics, examples, products, industries, research, or claims from prior knowledge. Persona and platform guidance may shape audience and style only; they are not factual sources."
        : "Use supplied context carefully and never invent unsupported facts or statistics.",
      contextSections: [
        campaignMissionContext, briefsContext, foundingSignalsContext,
        groundingContext ? `## Brand & Marketing Guidelines\n${groundingContext}` : "",
        strategicContext, personaContext,
      ],
      voiceInstructions: accountVoiceInstructions,
      editorialProfile: accountProfile,
      hashtagPolicy: accountProfile?.hashtagPolicy,
    });

    // Helper: accept parsed AI variants into the account's variant list.
    // Returns how many were accepted.
    const acceptVariants = async (
      parsed: any[],
      pool: ContextPool,
      cleanedVariantsForAccount: { content: string; hashtags: string[]; imagePrompt: string; sourceUrl: string | null; sourceAssetId: string | null; leadImageUrl: string | null }[],
      usedOpenings: string[],
      cap: number,
      result: { text: string },
    ): Promise<number> => {
      let accepted = 0;
      for (const p of parsed) {
        if (cleanedVariantsForAccount.length >= cap) break;
        let postContent = (p.content ?? result.text).trim();
        postContent = postContent.replace(/\[insert\s+link\]/gi, "").trim();
        if (!postContent || postContent.length < 10) {
          console.warn(`[Saturn] Skipping empty/trivial AI variant for campaign ${campaignId}`);
          continue;
        }
        const normalizedOpening = postContent.replace(/\s+/g, " ").trim().slice(0, 60).toLowerCase();
        if (cleanedVariantsForAccount.some(v => v.content.replace(/\s+/g, " ").trim().slice(0, 60).toLowerCase() === normalizedOpening)) {
          console.warn(`[Saturn] Rejecting near-duplicate variant for ${account.platform}`);
          continue;
        }
        const adapted = await finalizeSocialCopy({
          content: postContent, platform: account.platform, tenantDomain,
          hashtags: mergeCampaignHashtags(accountProfile?.hashtagPolicy === "none" ? [] : p.hashtags, campaignAlwaysHashtags),
          assertActive: ensureNotAborted,
          writingPerspective: accountPerspective,
        });
        cleanedVariantsForAccount.push({
          content: adapted.content,
          hashtags: adapted.hashtags,
          imagePrompt: p.imagePrompt ?? "",
          sourceUrl: pool.sourceUrl,
          sourceAssetId: pool.assetId,
          leadImageUrl: pool.leadImageUrl,
        });
        usedOpenings.push(adapted.content.replace(/\s+/g, " ").trim().slice(0, 80));
        accepted++;
      }
      return accepted;
    };

    let platformIdx = 0;
    // `account` must be accessible inside buildGenerationPrompt so declare it
    // in outer scope; it's set at the top of the loop body.
    let account: typeof platformTargets[number] = platformTargets[0];
    for (const acct of platformTargets) {
      ensureNotAborted();
      account = acct;
      accountProfile = await fetchVoiceProfile(account.id);
      accountPerspective = await resolveTenantWritingPerspective(
        tenantDomain, wrapOpts.writingPerspective, accountProfile,
      );
      accountVoiceInstructions = buildSystemPrompt({
        account, profile: accountProfile, frameworks: [], platform: account.platform, writingPerspective: accountPerspective,
      });
      const contentAngles = anglesForAccount(account.accountName, accountProfile);
      platformIdx++;
      const platformPct = 15 + Math.round((platformIdx - 1) / platformTargets.length * 75);
      reportProgress?.({
        phase: `Drafting ${account.platform} variants`,
        percent: platformPct,
        currentItem: platformIdx,
        totalItems: platformTargets.length,
        currentItemName: account.platform,
      });
      const variantGroupId = randomUUID();
      const cleanedVariantsForAccount: {
        content: string;
        hashtags: string[];
        imagePrompt: string;
        sourceUrl: string | null;
        sourceAssetId: string | null;
        leadImageUrl: string | null;
      }[] = [];
      const usedOpenings: string[] = []; // first ~80 chars of each accepted variant — passed back to the AI to forbid reuse

      let angleIndex = 0;

      // ── Guaranteed pass (one-post-per-asset mode) ──────────────────────────
      // Before the normal rotation loop, iterate through every pool exactly
      // once and call the AI for 1 variant per pool. This guarantees every
      // selected content asset gets at least one post on this platform.
      // Assets that fail the AI call (or produce only duplicates) are noted
      // in the coverage map but generation continues rather than blocking.
      if (onePostPerAsset) {
        for (const pool of contextPools) {
          if (cleanedVariantsForAccount.length >= effectiveTargetVariantsPerPlatform) break;
          const angle = contentAngles[angleIndex % contentAngles.length];
          angleIndex++;
          const prompt = buildGenerationPrompt(pool, [angle], usedOpenings);
          let result;
          try {
            ensureNotAborted();
            result = await completeForFeature("marketing_tasks", prompt);
            ensureNotAborted();
          } catch (err: any) {
            if (signal?.aborted) throw err;
            console.error(`[Saturn][one-per-asset] AI call failed for ${account.platform} pool "${pool.label}":`, err.message);
            continue;
          }
          let variants: any[] = [];
          try {
            variants = extractJsonVariants(result.text);
          } catch {
            variants = buildFallbackVariants(result.text);
          }
          const countBefore = cleanedVariantsForAccount.length;
          await acceptVariants(variants, pool, cleanedVariantsForAccount, usedOpenings, effectiveTargetVariantsPerPlatform, result);
          const added = cleanedVariantsForAccount.length - countBefore;
          if (added === 0) {
            console.warn(`[Saturn][one-per-asset] No variant accepted for pool "${pool.label}" on ${account.platform} — asset may lack coverage`);
          }
        }
      }

      // ── Normal rotation loop (fills remaining capacity) ────────────────────
      let poolIndex = onePostPerAsset ? contextPools.length : 0; // skip pools already done in the guaranteed pass
      let safetyLoops = 0;
      const MAX_SAFETY_LOOPS = Math.ceil(effectiveTargetVariantsPerPlatform / VARIANTS_PER_BATCH) * 3 + 2;

      while (cleanedVariantsForAccount.length < effectiveTargetVariantsPerPlatform && safetyLoops < MAX_SAFETY_LOOPS) {
        safetyLoops++;
        const remaining = effectiveTargetVariantsPerPlatform - cleanedVariantsForAccount.length;
        const batchSize = Math.min(VARIANTS_PER_BATCH, remaining);

        // Pick the next N angles (with wrap-around) and the pool to ground this batch in
        const batchAngles: { name: string; directive: string }[] = [];
        for (let i = 0; i < batchSize; i++) {
          batchAngles.push(contentAngles[(angleIndex + i) % contentAngles.length]);
        }
        angleIndex = (angleIndex + batchSize) % contentAngles.length;
        const pool = contextPools[poolIndex % contextPools.length];
        poolIndex++;

        const prompt = buildGenerationPrompt(pool, batchAngles, usedOpenings);

        let result;
        try {
          ensureNotAborted();
          result = await completeForFeature("marketing_tasks", prompt);
          ensureNotAborted();
        } catch (err: any) {
          if (signal?.aborted) throw err;
          console.error(`[Saturn] AI call failed for ${account.platform} batch (angles: ${batchAngles.map(a => a.name).join(", ")}):`, err.message);
          continue; // try next batch
        }

        let variants: any[] = [];
        try {
          variants = extractJsonVariants(result.text);
        } catch {
          console.error(`[Saturn] All JSON extraction strategies failed for campaign ${campaignId}`);
          console.error("[Saturn] Raw AI response:", result.text);
          variants = buildFallbackVariants(result.text);
        }

        await acceptVariants(variants, pool, cleanedVariantsForAccount, usedOpenings, effectiveTargetVariantsPerPlatform, result);
      }

      console.log(`[Saturn] ${account.platform}/${account.accountName}: produced ${cleanedVariantsForAccount.length}/${effectiveTargetVariantsPerPlatform} unique variants across ${safetyLoops} extra batches` + (onePostPerAsset ? ` (one-per-asset guaranteed pass ran for ${Math.min(contextPools.length, effectiveTargetVariantsPerPlatform)} pools)` : ""));

      // Persist variants. Image-variation strategy:
      //   1. (if enabled) one row per variant carrying its source asset's
      //      lead image — these come first so day-1 scheduling shows the
      //      authentic asset visual.
      //   2. The existing brand-image × variant grid (image outer, variant
      //      inner — preserves the "same image, different copy on
      //      consecutive days" scheduling intent). Brand images that match
      //      a variant's own lead image URL are deduped.
      //   3. Text-only fallback rows for any variant left with no image
      //      attached (e.g. no brand images selected AND lead images
      //      disabled, or the source asset had no usable visual). Keeps
      //      drafts from being silently dropped.
      const haveBrand = brandImageAssets.length > 0;
      let leadCount = 0;
      let comboIndex = 0;
      let textOnlyCount = 0;

      const accountSocialAccountId = account.id === "placeholder" ? null : account.id;
      const buildBaseRow = (v: typeof cleanedVariantsForAccount[number]): InsertGeneratedPost => ({
        id: randomUUID(),
        campaignId,
        socialAccountId: accountSocialAccountId,
        tenantDomain,
        platform: account.platform,
        content: v.content,
        hashtags: v.hashtags,
        imagePrompt: v.imagePrompt,
        sourceUrl: v.sourceUrl,
        sourceAssetId: v.sourceAssetId,
        variantGroup: variantGroupId,
        generationJobId: jobId,
        sourceBriefId: wrapOpts.sourceBriefId ?? null,
      } as InsertGeneratedPost);

      if (includeAssetLeadImages) {
        for (const v of cleanedVariantsForAccount) {
          if (!v.leadImageUrl) continue;
          generatedRows.push({
            ...buildBaseRow(v),
            overrideImageUrl: v.leadImageUrl,
          });
          leadCount++;
        }
      }

      if (haveBrand) {
        for (let ii = 0; ii < brandImageAssets.length; ii++) {
          const img = brandImageAssets[ii];
          const brandUrl = resolveBrandAssetUrl(img);
          for (let vi = 0; vi < cleanedVariantsForAccount.length; vi++) {
            const v = cleanedVariantsForAccount[vi];
            // Skip a brand image that duplicates this variant's own lead
            // image — we already pushed that combo in pass 1.
            if (includeAssetLeadImages && v.leadImageUrl && brandUrl && brandUrl === v.leadImageUrl) {
              continue;
            }
            // Only attach the brand asset FK when we have a resolved URL.
            // Setting overrideBrandAssetId without overrideImageUrl would
            // recreate the broken state that migration 0070 was written to
            // repair. When brandUrl is null the post is emitted as text-only.
            generatedRows.push({
              ...buildBaseRow(v),
              ...(brandUrl
                ? { overrideBrandAssetId: img.id, overrideImageUrl: brandUrl }
                : {}),
            });
            comboIndex++;
          }
        }
      }

      if (!haveBrand) {
        // No brand grid → make sure every variant has at least one row.
        // Variants that had a lead image are already covered above.
        for (const v of cleanedVariantsForAccount) {
          if (includeAssetLeadImages && v.leadImageUrl) continue;
          generatedRows.push(buildBaseRow(v));
          textOnlyCount++;
        }
      }

      console.log(
        `[Saturn] ${account.platform}: produced ${leadCount} lead-image + ${comboIndex} brand-image + ${textOnlyCount} text-only rows ` +
        `(${cleanedVariantsForAccount.length} unique texts, ${brandImageAssets.length} brand images, ` +
        `includeAssetLeadImages=${includeAssetLeadImages})`
      );
    }

    reportProgress?.({ phase: "Saving posts", percent: 95 });
    ensureNotAborted();

    // ── Cap / truncation ─────────────────────────────────────────────────────
    // In one-post-per-asset mode we must not let a simple slice() discard
    // later-platform coverage. Two-phase allocation:
    //   Phase 1 – reserve one base row per (assetId, platform) pair. These are
    //             the guaranteed posts; they survive the cap unconditionally
    //             (as long as guaranteed count ≤ MAX_DRAFTS_PER_GENERATION).
    //   Phase 2 – fill remaining budget with extra rows (brand-image variants,
    //             additional text variants).
    // Without this, 30 assets × 3 platforms × 2 brand images = 180 rows; a
    // naive slice(0,150) would drop the last platform entirely.
    let rowsToInsert: InsertGeneratedPost[];
    if (onePostPerAsset && generatedRows.length > MAX_DRAFTS_PER_GENERATION) {
      const guaranteedRows: InsertGeneratedPost[] = [];
      const seenAssetPlatform = new Set<string>();
      for (const row of generatedRows) {
        if (row.sourceAssetId) {
          const key = `${row.sourceAssetId}:${row.platform}`;
          if (!seenAssetPlatform.has(key)) {
            seenAssetPlatform.add(key);
            guaranteedRows.push(row);
          }
        }
      }
      const extraBudget = Math.max(0, MAX_DRAFTS_PER_GENERATION - guaranteedRows.length);
      const guaranteedSet = new Set(guaranteedRows);
      const extraRows = generatedRows.filter(r => !guaranteedSet.has(r)).slice(0, extraBudget);
      rowsToInsert = [...guaranteedRows, ...extraRows];
      console.warn(
        `[Saturn][one-per-asset] Capping: ${generatedRows.length} rows → ${guaranteedRows.length} guaranteed + ${extraRows.length} extras = ${rowsToInsert.length} total (limit ${MAX_DRAFTS_PER_GENERATION})`,
      );
    } else {
      rowsToInsert = generatedRows;
      if (rowsToInsert.length > MAX_DRAFTS_PER_GENERATION) {
        console.warn(
          `[Saturn] Capping generated drafts from ${rowsToInsert.length} to ${MAX_DRAFTS_PER_GENERATION} (per-run limit)`,
        );
        rowsToInsert = rowsToInsert.slice(0, MAX_DRAFTS_PER_GENERATION);
      }
    }

    // Build per-asset coverage summary from the PERSISTED rows (post-truncation)
    // so the report accurately reflects what actually landed in the database.
    // Coverage is scoped per platform so callers can see which platform/asset
    // pairs failed even if other platforms succeeded.
    let assetCoverage: { coveredAssetIds: string[]; uncoveredAssetIds: string[]; platformGaps: { platform: string; assetId: string }[] } | undefined;
    if (onePostPerAsset) {
      const persistedAssetPlatformPairs = new Set<string>();
      const persistedAssetIds = new Set<string>();
      for (const row of rowsToInsert) {
        if (row.sourceAssetId) {
          persistedAssetIds.add(row.sourceAssetId);
          persistedAssetPlatformPairs.add(`${row.sourceAssetId}:${row.platform}`);
        }
      }
      const allPlatforms = [...new Set(platformTargets.map(a => a.platform))];
      const allAssetIds = contextPools.map(p => p.assetId).filter((id): id is string => !!id);
      const platformGaps: { platform: string; assetId: string }[] = [];
      for (const assetId of allAssetIds) {
        for (const platform of allPlatforms) {
          if (!persistedAssetPlatformPairs.has(`${assetId}:${platform}`)) {
            platformGaps.push({ platform, assetId });
          }
        }
      }
      assetCoverage = {
        coveredAssetIds: allAssetIds.filter(id => persistedAssetIds.has(id)),
        uncoveredAssetIds: allAssetIds.filter(id => !persistedAssetIds.has(id)),
        platformGaps,
      };
    }

    if (assetCoverage && assetCoverage.uncoveredAssetIds.length > 0) {
      console.warn(
        `[Saturn] One-post-per-asset: ${assetCoverage.uncoveredAssetIds.length} asset(s) received no persisted post — ` +
        `IDs: ${assetCoverage.uncoveredAssetIds.join(", ")}`,
      );
    }
    if (assetCoverage && assetCoverage.platformGaps.length > 0) {
      console.warn(
        `[Saturn] One-post-per-asset: ${assetCoverage.platformGaps.length} asset/platform gap(s) — ` +
        assetCoverage.platformGaps.map(g => `${g.assetId}@${g.platform}`).join(", "),
      );
    }

    await db.transaction(async (tx) => {
      // Wrap and save in one transaction. If the timeout signal arrives during
      // either write, the post-await abort check throws and rolls back every
      // link and post created by this generation.
      const [lockedCampaign] = await tx.select({ rotationPlan: campaigns.rotationPlan }).from(campaigns).where(eq(campaigns.id, campaignId)).for("update");
      if (lockedCampaign?.rotationPlan) throw new Error("This campaign now uses a saved daily rotation; use its generation controls.");
      if (wrapOpts.wrapLinks && wrapOpts.ownerUserId && rowsToInsert.length > 0) {
        let wrappedCount = 0;
        for (const row of rowsToInsert) {
          ensureNotAborted();
          if (!row.content) continue;
          const wrapped = await trackSocialPostLinks(row.content, {
            tenantDomain, marketId, campaignId, campaignName: campaignRow?.name, platform: row.platform,
            userId: wrapOpts.ownerUserId,
            redirectBase: { protocol: wrapOpts.redirectProtocol, host: wrapOpts.redirectHost },
          }, { signal, database: tx, failOnInsertError: true });
          ensureNotAborted();
          if (wrapped.createdSlugs.length > 0) {
            row.content = wrapped.text;
            wrappedCount += wrapped.createdSlugs.length;
            createdLinkSlugs.push(...wrapped.createdSlugs);
          }
        }
        if (wrappedCount > 0) {
          console.log(`[Saturn] Wrapped ${wrappedCount} outbound links across ${rowsToInsert.length} posts`);
        }
      }

      ensureNotAborted();
      if (rowsToInsert.length) {
        await tx.insert(generatedPosts).values(rowsToInsert);
        ensureNotAborted();
      }

      await tx.update(scheduledJobRuns)
        .set({ status: "completed", completedAt: new Date(), result: { postsGenerated: rowsToInsert.length, ...(assetCoverage ? { assetCoverage } : {}) } })
        .where(eq(scheduledJobRuns.id, jobId));
      ensureNotAborted();
    });
    // The transaction callback completes before the driver finishes COMMIT.
    // If the deadline arrived during COMMIT, remove exactly this run's rows.
    ensureNotAborted();
  } catch (err: any) {
    console.error("[Saturn] Post generation failed:", err.message, err.stack);
    if (signal?.aborted) {
      await db.delete(generatedPosts)
        .where(eq(generatedPosts.generationJobId, jobId));
      if (createdLinkSlugs.length > 0) {
        await db.delete(marketingLinks)
          .where(and(
            eq(marketingLinks.tenantDomain, tenantDomain),
            eq(marketingLinks.campaignId, campaignId),
            eq(marketingLinks.source, "post-wrap"),
            inArray(marketingLinks.slug, createdLinkSlugs),
          ));
      }
    }
    await db.update(scheduledJobRuns)
      .set({ status: "failed", completedAt: new Date(), errorMessage: err.message })
      .where(eq(scheduledJobRuns.id, jobId));
    throw err;
  } finally {
    signal?.removeEventListener("abort", markAborted);
  }
}

