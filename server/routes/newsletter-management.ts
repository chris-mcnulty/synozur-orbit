import type { Express, Request, Response } from "express";
import { ZodError } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { generatedEmails } from "@shared/schema";
import { getRequestContext } from "../context";
import { repairEmailVisuals } from "../services/email-visual-safety";
import { getNewsletterFilters, getSavedNewsletter, listSavedNewsletters } from "../services/newsletter-management";

export function registerNewsletterReadRoutes(
  app: Express,
  guardFeature: (req: Request, res: Response, feature: string) => Promise<boolean>,
) {
  const respond = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    try { await fn(req, res); }
    catch (error) {
      if (error instanceof ZodError) return res.status(400).json({ error: error.issues[0]?.message || "Invalid newsletter filters." });
      console.error("[newsletter-management]", error);
      res.status(500).json({ error: "Could not load newsletters. Please retry." });
    }
  };

  app.get("/api/email/saved", respond(async (req, res) => {
    const ctx = await getRequestContext(req);
    if (req.query.page !== undefined) return res.json(await listSavedNewsletters(ctx, req.query));
    // Compatibility for older calendar/planning consumers. Management always
    // opts in to pagination, which never selects full bodies.
    const rows = await db.select().from(generatedEmails).where(and(
      eq(generatedEmails.tenantDomain, ctx.tenantDomain),
      sql`${generatedEmails.marketId} IS NOT DISTINCT FROM ${ctx.marketId}`,
    )).orderBy(desc(generatedEmails.createdAt));
    res.json(rows.map(row => ({ ...row, htmlBody: repairEmailVisuals(row.htmlBody || "") })));
  }));
  // Literal metadata path before the item route.
  app.get("/api/email/saved/filters", respond(async (req, res) => {
    res.json(await getNewsletterFilters(await getRequestContext(req)));
  }));
  app.get("/api/email/saved/:id", respond(async (req, res) => {
    const row = await getSavedNewsletter(await getRequestContext(req), req.params.id);
    if (!row) return res.status(404).json({ error: "Newsletter not found in this workspace." });
    res.json(row ? { ...row, htmlBody: repairEmailVisuals(row.htmlBody || "") } : row);
  }));
}
