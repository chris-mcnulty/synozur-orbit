import type { Express } from "express";
import { and, eq, isNull, or } from "drizzle-orm";
import { contentAssets, generatedEmails, generatedPosts } from "@shared/schema";
import {
  draftWritingPerspectiveKindSchema, draftWritingPerspectiveRequest,
  type DraftWritingPerspectiveKind, type WritingPerspective,
} from "@shared/writing-perspective";
import { getRequestContext } from "../context";
import { db } from "../db";
import { guardFeature } from "./helpers";

const FEATURE: Record<DraftWritingPerspectiveKind, string> = {
  asset: "contentLibrary",
  post: "socialPosts",
  email: "emailNewsletters",
};

type Ctx = { tenantDomain: string; marketId: string; isDefaultMarket?: boolean };

/** Tenant (and, where the draft is market-owned, market) scope for one draft. */
function draftScope(kind: DraftWritingPerspectiveKind, id: string, ctx: Ctx) {
  switch (kind) {
    case "asset":
      return {
        table: contentAssets,
        where: and(
          eq(contentAssets.id, id),
          eq(contentAssets.tenantDomain, ctx.tenantDomain),
          ctx.isDefaultMarket
            ? or(eq(contentAssets.marketId, ctx.marketId), isNull(contentAssets.marketId))
            : eq(contentAssets.marketId, ctx.marketId),
        ),
      };
    case "post":
      // Social posts are tenant-scoped (they carry no market).
      return {
        table: generatedPosts,
        where: and(eq(generatedPosts.id, id), eq(generatedPosts.tenantDomain, ctx.tenantDomain)),
      };
    case "email":
      return {
        table: generatedEmails,
        where: and(
          eq(generatedEmails.id, id),
          eq(generatedEmails.tenantDomain, ctx.tenantDomain),
          eq(generatedEmails.marketId, ctx.marketId),
        ),
      };
  }
}

function sendError(res: any, error: any, fallback: string) {
  const status = error?.statusCode ?? error?.status ?? 500;
  res.status(status).json({ error: status === 500 ? fallback : (error?.message || fallback) });
}

/**
 * A draft's saved writing perspective. Saving or clearing it only changes the
 * preference used by future generations — the draft's content is untouched.
 */
export function registerDraftWritingPerspectiveRoutes(app: Express) {
  app.get("/api/marketing/drafts/:kind/:id/writing-perspective", async (req, res) => {
    const kind = draftWritingPerspectiveKindSchema.safeParse(req.params.kind);
    if (!kind.success) return res.status(404).json({ error: "Unknown draft type" });
    if (!await guardFeature(req, res, FEATURE[kind.data])) return;
    try {
      const ctx = await getRequestContext(req);
      const { table, where } = draftScope(kind.data, req.params.id, ctx);
      const [row] = await db.select({ writingPerspective: (table as any).writingPerspective })
        .from(table as any).where(where);
      if (!row) return res.status(404).json({ error: "Draft not found" });
      res.json({ writingPerspective: (row.writingPerspective ?? null) as WritingPerspective | null });
    } catch (error: any) {
      sendError(res, error, "Could not load this draft's writing perspective");
    }
  });

  app.put("/api/marketing/drafts/:kind/:id/writing-perspective", async (req, res) => {
    const kind = draftWritingPerspectiveKindSchema.safeParse(req.params.kind);
    if (!kind.success) return res.status(404).json({ error: "Unknown draft type" });
    if (!await guardFeature(req, res, FEATURE[kind.data])) return;
    const parsed = draftWritingPerspectiveRequest.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Choose a valid writing perspective or clear the saved choice" });
    }
    try {
      const ctx = await getRequestContext(req);
      const { table, where } = draftScope(kind.data, req.params.id, ctx);
      // Preference only: never touch copy and never bump updatedAt ordering.
      const [row] = await db.update(table as any)
        .set({ writingPerspective: parsed.data.writingPerspective } as any)
        .where(where)
        .returning({ writingPerspective: (table as any).writingPerspective });
      if (!row) return res.status(404).json({ error: "Draft not found" });
      res.json({ writingPerspective: (row.writingPerspective ?? null) as WritingPerspective | null });
    } catch (error: any) {
      sendError(res, error, "Could not save this draft's writing perspective");
    }
  });
}
