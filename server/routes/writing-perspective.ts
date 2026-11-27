import type { Express } from "express";
import { eq } from "drizzle-orm";
import { tenants } from "@shared/schema";
import { writingPerspectiveSettingsRequest } from "@shared/writing-perspective";
import { getRequestContext } from "../context";
import { db } from "../db";

export function registerWritingPerspectiveRoutes(app: Express) {
  app.get("/api/marketing/writing-perspective", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({error:"Not authenticated"});
    try {
      const ctx = await getRequestContext(req);
      const [tenant] = await db.select({
        writingPerspective:tenants.writingPerspective, brandName:tenants.name,
      }).from(tenants).where(eq(tenants.domain, ctx.tenantDomain));
      if (!tenant) return res.status(404).json({error:"Workspace not found"});
      res.json({...tenant, canEdit:["Domain Admin","Global Admin"].includes(ctx.userRole)});
    } catch (error: any) {
      res.status(error.statusCode ?? error.status ?? 500).json({error:"Could not load the workspace writing perspective"});
    }
  });
  app.put("/api/marketing/writing-perspective", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({error:"Not authenticated"});
    try {
      const ctx = await getRequestContext(req);
      if (!["Domain Admin","Global Admin"].includes(ctx.userRole)) {
        return res.status(403).json({error:"Only workspace administrators can change the brand writing perspective"});
      }
      const parsed = writingPerspectiveSettingsRequest.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({error:"Choose a valid writing perspective or clear the brand default"});
      const [tenant] = await db.update(tenants).set({...parsed.data,updatedAt:new Date()})
        .where(eq(tenants.domain, ctx.tenantDomain))
        .returning({writingPerspective:tenants.writingPerspective,brandName:tenants.name});
      if (!tenant) return res.status(404).json({error:"Workspace not found"});
      res.json({...tenant,canEdit:true});
    } catch (error: any) {
      res.status(error.statusCode ?? error.status ?? 500).json({error:"Could not save the workspace writing perspective"});
    }
  });
}
