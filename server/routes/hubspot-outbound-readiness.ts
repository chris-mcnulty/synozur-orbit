import type { Express, Request, Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { getRequestContext } from "../context";
import { storage } from "../storage";
import { hasAdminAccess } from "./helpers";
import { checkFeatureAccessAsync } from "../services/plan-policy";
import { getOutboundReadiness, ROLLOUT_CHECKS } from "../services/hubspot-outbound-readiness";
import { requireHubspotConsent } from "../services/hubspot-email-sync";
import { getTenantEngagementPolicy } from "../services/contact-engagement-service";

export function registerHubspotOutboundReadiness(app: Express) {
  async function context(req: Request, res: Response, admin = false) {
    if (!req.session?.userId) { res.status(401).json({error:"Not authenticated"}); return null; }
    const ctx = await getRequestContext(req);
    const user = await storage.getUser(req.session.userId);
    if (admin && (!user || !hasAdminAccess(user.role))) { res.status(403).json({error:"Admin only"}); return null; }
    const tenant = await storage.getTenantByDomain(ctx.tenantDomain);
    if (!(await checkFeatureAccessAsync(tenant?.plan ?? "free","marketingContacts")).allowed) {
      res.status(403).json({error:"Marketing contacts feature unavailable"}); return null;
    }
    return ctx;
  }
  const base = "/api/marketing-contacts/outbound-readiness";
  app.get(base, async (req,res) => {
    try {
      const ctx = await context(req,res); if (!ctx) return;
      const policy = await getTenantEngagementPolicy(ctx.tenantDomain);
      const days = Number(req.query.windowDays ?? policy.windowDays), min = Number(req.query.minDelivered ?? policy.minDelivered);
      if (!Number.isInteger(days) || days < 1 || days > 730 || !Number.isInteger(min) || min < 1 || min > 100) {
        return res.status(400).json({error:"Evidence window must be 1–730 days and threshold 1–100 delivered messages"});
      }
      res.json(await getOutboundReadiness(ctx.tenantDomain,typeof req.query.category === "string" ? req.query.category : null,days,min));
    } catch (err:any) { res.status(err.status ?? 500).json({error:err.message}); }
  });
  app.post(`${base}/check-consent`, async (req,res) => {
    try {
      const ctx = await context(req,res,true); if (!ctx) return;
      if (typeof req.body?.category !== "string") return res.status(400).json({error:"Select one category"});
      const inputIds = req.body?.contactIds;
      if (inputIds !== undefined && (!Array.isArray(inputIds) || !inputIds.length || inputIds.length > 5000
        || inputIds.some((id:unknown)=>typeof id !== "string" || !id.trim()))) {
        return res.status(400).json({error:"Select 1–5,000 valid contact IDs, or omit selection to check all contacts"});
      }
      const ids = inputIds === undefined ? null : [...new Set(inputIds as string[])];
      const rows = await db.execute(sql`SELECT email FROM marketing_contacts WHERE tenant_domain=${ctx.tenantDomain}
        ${ids ? sql`AND id IN (${sql.join(ids.map(id=>sql`${id}`),sql`, `)})` : sql``}
        AND email IS NOT NULL`);
      if (ids && rows.rows.length !== ids.length) {
        return res.status(404).json({error:"Some selected contacts are unavailable or have no email in the current tenant"});
      }
      await requireHubspotConsent(ctx.tenantDomain,rows.rows.map((r:any)=>r.email),req.body.category);
      res.json({ok:true,checked:rows.rows.length});
    } catch (err:any) { res.status(422).json({error:err.message}); }
  });
  app.post(`${base}/retry/:id`, async (req,res) => {
    try {
      const ctx = await context(req,res,true); if (!ctx) return;
      const updated = await db.execute(sql`UPDATE hubspot_consent_outbox
        SET status='pending',attempts=0,next_attempt_at=now(),updated_at=now()
        WHERE id=${req.params.id} AND tenant_domain=${ctx.tenantDomain} AND status IN ('failed','pending') RETURNING id`);
      if (!updated.rows.length) return res.status(404).json({error:"Retryable synchronization not found"});
      res.json({ok:true});
    } catch (err:any) { res.status(500).json({error:err.message}); }
  });
  app.patch(`${base}/checklist`, async (req,res) => {
    try {
      const ctx = await context(req,res,true); if (!ctx) return;
      const {key,verified,evidence} = req.body ?? {};
      if (!ROLLOUT_CHECKS.some(([k])=>k===key) || typeof verified !== "boolean"
        || (verified && (typeof evidence !== "string" || !evidence.trim()))
        || (evidence != null && (typeof evidence !== "string" || evidence.length > 4000))) {
        return res.status(400).json({error:"A valid check and written verification evidence are required"});
      }
      await db.execute(sql`INSERT INTO hubspot_rollout_checks(tenant_domain,key,verified,evidence,verified_at,verified_by)
        VALUES (${ctx.tenantDomain},${key},${verified},${evidence ?? null},${verified ? new Date() : null},${req.session.userId})
        ON CONFLICT(tenant_domain,key) DO UPDATE SET verified=excluded.verified,evidence=excluded.evidence,
        verified_at=excluded.verified_at,verified_by=excluded.verified_by`);
      res.json({ok:true});
    } catch (err:any) { res.status(500).json({error:err.message}); }
  });
}
