import type { Express } from "express";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import { campaigns, generatedPosts, socialAccounts, type GeneratedPost } from "@shared/schema";
import { writingPerspectiveSchema, type WritingPerspective } from "@shared/writing-perspective";
import { getRequestContext } from "../context";
import { guardFeature } from "./helpers";
import {
  assertPerspectiveCopyPreserved, canCorrectDraftPerspective, draftPerspectiveFingerprint,
  signPerspectivePreview, verifyPerspectivePreview,
} from "../services/bulk-post-perspective";

type Scope = { tenantDomain: string; marketId: string | null };
type Generator = (opts: {
  body: { draft: string; writingPerspective: WritingPerspective; instructions: string; variantCount: number };
  account: typeof socialAccounts.$inferSelect;
  tenantDomain: string;
  draftWritingPerspective?: WritingPerspective | null;
}) => Promise<{ variants: string[]; model: string }>;

async function assertPostScope(post: GeneratedPost, scope: Scope, executor: Pick<typeof db, "select"> = db) {
  const table = post.campaignId ? campaigns : socialAccounts;
  const id = post.campaignId || post.socialAccountId;
  if (!id) throw Object.assign(new Error("Assign a posting account before correcting this draft."), { status: 409 });
  const [owner] = await executor.select({ id: table.id }).from(table).where(and(
    eq(table.id, id), eq(table.tenantDomain, scope.tenantDomain),
    scope.marketId ? eq(table.marketId, scope.marketId) : isNull(table.marketId),
  ));
  if (!owner) throw Object.assign(new Error("Draft is not available in this workspace."), { status: 404 });
}

export function registerBulkPostPerspectiveRoutes(app: Express, generate: Generator) {
  app.post("/api/generated-posts/:id/perspective-preview", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const userId = req.session.userId;
      if (!userId) return res.status(401).json({ error: "Sign in before correcting drafts." });
      const perspective = writingPerspectiveSchema.safeParse(req.body?.writingPerspective);
      if (!perspective.success) return res.status(400).json({ error: "Choose a writing perspective." });
      const [post] = await db.select().from(generatedPosts).where(and(
        eq(generatedPosts.id, req.params.id), eq(generatedPosts.tenantDomain, ctx.tenantDomain),
      ));
      if (!post) return res.status(404).json({ error: "Draft not found." });
      await assertPostScope(post, ctx);
      if (!canCorrectDraftPerspective(post)) return res.status(409).json({ error: "Only unattempted draft posts can be corrected. Published, approved or exported posts are not changed." });
      if (!post.socialAccountId) return res.status(409).json({ error: "Assign a posting account before correcting this draft." });
      const [account] = await db.select().from(socialAccounts).where(and(
        eq(socialAccounts.id, post.socialAccountId), eq(socialAccounts.tenantDomain, ctx.tenantDomain),
      ));
      if (!account) return res.status(409).json({ error: "Linked posting account is unavailable." });
      const before = post.editedContent ?? post.content;
      const result = await generate({
        account, tenantDomain: ctx.tenantDomain, draftWritingPerspective: post.writingPerspective,
        body: {
          draft: before, writingPerspective: perspective.data, variantCount: 1,
          instructions: "Correct ONLY the narrator/writing perspective of this existing draft. Preserve its full brand voice, meaning, facts, named people and organizations, event dates and times, URLs, hashtags, offers and invitation. Do not invent participation, ownership or experiences. Prefer a neutral invitation such as 'Join the discussion' over turning an individual's participation into a team claim. Do not add or remove facts, links, numbers or hashtags. Do not rewrite from scratch. Return one corrected version.",
        },
      });
      const after = result.variants[0];
      if (!after) throw new Error("No usable correction was returned. The draft was not changed.");
      assertPerspectiveCopyPreserved(before, after);
      const token = signPerspectivePreview({
        postId: post.id, tenantDomain: ctx.tenantDomain, marketId: ctx.marketId,
        userId, perspective: perspective.data, after, model: result.model,
        fingerprint: draftPerspectiveFingerprint(post), expiresAt: Date.now() + 2 * 60 * 60 * 1000,
      });
      res.json({ id: post.id, before, after, token, platform: post.platform });
    } catch (error: any) {
      res.status(error.status ?? error.statusCode ?? 500).json({ error: error.message || "Could not preview correction." });
    }
  });

  app.post("/api/generated-posts/:id/perspective-apply", async (req, res) => {
    if (!await guardFeature(req, res, "socialPosts")) return;
    try {
      const ctx = await getRequestContext(req);
      const preview = verifyPerspectivePreview(req.body?.token);
      if (!preview || preview.postId !== req.params.id || preview.tenantDomain !== ctx.tenantDomain
        || preview.marketId !== ctx.marketId || preview.userId !== req.session.userId) {
        return res.status(409).json({ error: "Preview expired or belongs to another workspace. Preview this draft again." });
      }
      await db.transaction(async (tx) => {
        const [post] = await tx.select().from(generatedPosts).where(and(
          eq(generatedPosts.id, preview.postId), eq(generatedPosts.tenantDomain, ctx.tenantDomain),
        )).for("update");
        if (!post) throw Object.assign(new Error("Draft no longer exists."), { status: 404 });
        await assertPostScope(post, ctx, tx);
        if (!canCorrectDraftPerspective(post) || draftPerspectiveFingerprint(post) !== preview.fingerprint) {
          throw Object.assign(new Error("Draft changed after preview. Preview it again; nothing was overwritten."), { status: 409 });
        }
        assertPerspectiveCopyPreserved(post.editedContent ?? post.content, preview.after);
        await tx.update(generatedPosts).set({
          editedContent: preview.after, updatedAt: new Date(),
          rewriteLineage: [...(post.rewriteLineage ?? []), {
            at: new Date().toISOString(), by: req.session.userId ?? null,
            prompt: `Bulk narrator correction: ${preview.perspective}`, model: preview.model,
            personaId: null, frameworkRefs: [],
          }].slice(-20),
        }).where(and(eq(generatedPosts.id, post.id), eq(generatedPosts.tenantDomain, ctx.tenantDomain)));
      });
      res.json({ id: preview.postId, status: "applied" });
    } catch (error: any) {
      res.status(error.status ?? error.statusCode ?? 500).json({ error: error.message || "Could not apply correction." });
    }
  });
}
