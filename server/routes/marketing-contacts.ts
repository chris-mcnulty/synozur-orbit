/**
 * Marketing Contacts Routes
 *
 * Endpoints:
 *   POST   /api/marketing-contacts/ingest-event   (HMAC-signed webhook for synozur-webbase)
 *   GET    /api/marketing-contacts                 list contacts (paginated, search, lifecycle filter)
 *   GET    /api/marketing-contacts/:id             single contact
 *   POST   /api/marketing-contacts/:id/sync-hubspot resolve one contact against HubSpot
 *   GET    /api/marketing-contacts/:id/events      timeline events
 *   GET    /api/marketing-contacts/:id/journey     attribution journey
 *   POST   /api/admin/marketing-contacts/backfill  admin-only one-shot backfill
 */

import type { Express, Request, Response } from "express";
import { db } from "../db";
import { eq, and, desc, asc, ilike, or, count, inArray, sql } from "drizzle-orm";
import {
  marketingContacts,
  marketingContactEvents,
  marketingContactSegments,
  tenants,
  marketingLinks,
  emailSends,
  generatedEmails,
  campaigns,
  prospects,
  outreachCampaigns as outreachCampaignsTable,
  scheduledJobRuns,
} from "@shared/schema";
import { getRequestContext } from "../context";
import { checkFeatureAccessAsync } from "../services/plan-policy";
import { storage } from "../storage";
import { verifyWebhookSignature } from "../services/marketing-contact-webhook-auth";
import {
  ingestEvent,
  backfillContactTimeline,
  backfillContactOptOuts,
  evaluateSegmentRules,
  resolveSegmentContacts,
  LIFECYCLE_STAGES,
  normaliseEmail,
  upsertContact,
  type ContactEventType,
  type SegmentRule,
} from "../services/marketing-contact-service";
import { fireContactEvent } from "../services/marketing-workflow-service";
import { registerHubspotOutboundReadiness } from "./hubspot-outbound-readiness";
import { contactImportRequest } from "@shared/contact-import";
import { previewContactImport, persistContactImport, verifyImportPreview, contactImportEvidence, reviewImportedHold } from "../services/contact-import-protection-service";
import { canReviewImportHolds } from "@shared/contact-import-review";
import { contactProtectionFilterSchema } from "@shared/contact-protection-filters";
import { contactProtectionConditions, contactProtectionProjection } from "../services/contact-protection-filters";
import { previewKnownMailboxes, confirmKnownMailboxes } from "../services/bulk-known-mailboxes";
import { activeContact, findManagedContact, savePerson, validatePerson } from "../services/contact-management";
import { registerContactManagement } from "./contact-management";
import { contactChangeActor } from "../services/contact-change-history";
import {
  contactEngagementCondition,
  contactEngagementProjection,
  getTenantEngagementPolicy,
  type EngagementStatus,
} from "../services/contact-engagement-service";

// ---------------------------------------------------------------------------
// Sales context (single contact table: memberships live on prospects.contactId)
// ---------------------------------------------------------------------------

const EMPTY_SALES_CONTEXT = {
  sourceProspectId: null as string | null,
  prospectStatus: null as string | null,
  prospectIcpScore: null as number | null,
  outreachCampaignId: null as string | null,
  outreachCampaignName: null as string | null,
};

export interface CampaignMembership {
  prospectId: string;
  status: string | null;
  icpScore: number | null;
  campaignId: string | null;
  campaignName: string | null;
  updatedAt: Date | null;
}

/**
 * Latest campaign membership per contact. A leftJoin would duplicate contact
 * rows when a contact is on multiple campaigns, so we merge in JS instead.
 * `sourceProspectId` carries the membership (prospect) id — the client uses it
 * to deep-link into the sales dossier.
 */
async function latestMembershipByContact(
  tenantDomain: string,
  contactIds: string[],
): Promise<Map<string, typeof EMPTY_SALES_CONTEXT>> {
  const map = new Map<string, typeof EMPTY_SALES_CONTEXT>();
  if (contactIds.length === 0) return map;
  const rows = await db
    .select({
      contactId: prospects.contactId,
      prospectId: prospects.id,
      status: prospects.status,
      icpScore: prospects.icpScore,
      campaignId: prospects.campaignId,
      campaignName: outreachCampaignsTable.name,
      updatedAt: prospects.updatedAt,
    })
    .from(prospects)
    .leftJoin(outreachCampaignsTable, eq(prospects.campaignId, outreachCampaignsTable.id))
    .where(and(eq(prospects.tenantDomain, tenantDomain), inArray(prospects.contactId, contactIds)))
    .orderBy(desc(prospects.updatedAt), desc(prospects.id));
  for (const r of rows) {
    if (map.has(r.contactId)) continue; // rows ordered newest-first
    map.set(r.contactId, {
      sourceProspectId: r.prospectId,
      prospectStatus: r.status,
      prospectIcpScore: r.icpScore,
      outreachCampaignId: r.campaignId,
      outreachCampaignName: r.campaignName,
    });
  }
  return map;
}

/**
 * All campaign memberships for a single contact, ordered newest-first.
 * Used by the contact detail endpoint so the drawer can show the full
 * sales history rather than only the most recent membership.
 */
async function allMembershipsForContact(
  tenantDomain: string,
  contactId: string,
): Promise<CampaignMembership[]> {
  const rows = await db
    .select({
      prospectId: prospects.id,
      status: prospects.status,
      icpScore: prospects.icpScore,
      campaignId: prospects.campaignId,
      campaignName: outreachCampaignsTable.name,
      updatedAt: prospects.updatedAt,
    })
    .from(prospects)
    .leftJoin(outreachCampaignsTable, eq(prospects.campaignId, outreachCampaignsTable.id))
    .where(and(eq(prospects.tenantDomain, tenantDomain), eq(prospects.contactId, contactId)))
    .orderBy(desc(prospects.updatedAt), desc(prospects.id));
  return rows.map((r) => ({
    prospectId: r.prospectId,
    status: r.status,
    icpScore: r.icpScore,
    campaignId: r.campaignId,
    campaignName: r.campaignName,
    updatedAt: r.updatedAt,
  }));
}

// ---------------------------------------------------------------------------
// Rule validation
// ---------------------------------------------------------------------------

const VALID_FIELDS = new Set([
  "lifecycleStage", "source", "company", "domain", "eventType", "lastEventAt",
  "isMarketingContact", "engagementStatus",
]);
const VALID_OPS_BY_FIELD: Record<string, Set<string>> = {
  lifecycleStage:     new Set(["eq", "in"]),
  source:             new Set(["eq", "in"]),
  company:            new Set(["contains", "eq"]),
  domain:             new Set(["eq", "in"]),
  eventType:          new Set(["seen", "not_seen"]),
  lastEventAt:        new Set(["within_days", "older_than_days"]),
  isMarketingContact: new Set(["eq"]),
  engagementStatus:   new Set(["eq", "in"]),
};
const VALID_ENGAGEMENT_STATUSES = new Set(["engaged", "unengaged", "unknown"]);
const VALID_MARKETING_CONTACT_VALUES = new Set(["true", "false", "marketing", "non_marketing"]);
const VALID_EVENT_TYPES = new Set([
  "form_submit", "page_view", "email_sent", "email_open",
  "email_click", "link_click", "social_engage",
]);
const LIFECYCLE_SET = new Set(LIFECYCLE_STAGES as readonly string[]);

/**
 * Validates an array of segment rules. Returns an error string if invalid,
 * or null if all rules are well-formed. Requires at least one rule.
 */
function validateRules(rules: unknown): string | null {
  if (!Array.isArray(rules) || rules.length === 0) {
    return "At least one filter rule is required";
  }
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (!r || typeof r !== "object") return `Rule ${i + 1}: must be an object`;
    const { field, op, value } = r as any;
    if (!VALID_FIELDS.has(field)) return `Rule ${i + 1}: unknown field "${field}"`;
    const validOps = VALID_OPS_BY_FIELD[field];
    if (!validOps?.has(op)) return `Rule ${i + 1}: invalid operator "${op}" for field "${field}"`;

    // Value validation per field
    if (field === "lifecycleStage") {
      if (op === "eq") {
        if (!LIFECYCLE_SET.has(value)) return `Rule ${i + 1}: unknown lifecycle stage "${value}"`;
      } else {
        if (!Array.isArray(value) || value.length === 0) return `Rule ${i + 1}: "in" requires a non-empty array`;
        for (const v of value) {
          if (!LIFECYCLE_SET.has(v)) return `Rule ${i + 1}: unknown lifecycle stage "${v}"`;
        }
      }
    } else if (field === "isMarketingContact") {
      const normalized = typeof value === "boolean"
        ? String(value)
        : typeof value === "string"
          ? value.trim().toLowerCase()
          : "";
      if (!VALID_MARKETING_CONTACT_VALUES.has(normalized)) {
        return `Rule ${i + 1}: isMarketingContact value must be "true" or "false"`;
      }
    } else if (field === "engagementStatus") {
      if (op === "eq") {
        if (typeof value !== "string" || !VALID_ENGAGEMENT_STATUSES.has(value)) {
          return `Rule ${i + 1}: unknown engagement status "${value}"`;
        }
      } else {
        if (!Array.isArray(value) || value.length === 0) return `Rule ${i + 1}: "in" requires a non-empty array`;
        for (const v of value) {
          if (typeof v !== "string" || !VALID_ENGAGEMENT_STATUSES.has(v)) {
            return `Rule ${i + 1}: unknown engagement status "${v}"`;
          }
        }
      }
    } else if (field === "eventType") {
      if (!VALID_EVENT_TYPES.has(value)) return `Rule ${i + 1}: unknown event type "${value}"`;
    } else if (field === "lastEventAt") {
      if (typeof value !== "number" || value < 1 || !Number.isInteger(value)) {
        return `Rule ${i + 1}: lastEventAt value must be a positive integer (number of days)`;
      }
    } else if (op === "in") {
      if (!Array.isArray(value) || value.length === 0) return `Rule ${i + 1}: "in" requires a non-empty array`;
      if (value.some((v: unknown) => typeof v !== "string" || !v.trim())) {
        return `Rule ${i + 1}: all values must be non-empty strings`;
      }
    } else {
      if (typeof value !== "string" || !value.trim()) {
        return `Rule ${i + 1}: value must be a non-empty string`;
      }
    }
  }
  return null;
}
import { parsePaginationParams } from "../utils/pagination";
import { randomUUID } from "crypto";
import {
  type AttributionModel,
  ATTRIBUTION_MODELS,
  allocateCredit,
  deriveChannel,
  isConversionEvent,
  type Touchpoint,
} from "../services/attribution-service";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getTenantPlan(tenantDomain: string): Promise<string> {
  const tenant = await storage.getTenantByDomain(tenantDomain);
  return tenant?.plan ?? "free";
}

const FULL_HUBSPOT_REFRESH_PENDING_TIMEOUT_MS = 15 * 60 * 1000;

async function guardContacts(req: Request, res: Response): Promise<boolean> {
  if (!req.session?.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return false;
  }
  try {
    const ctx = await getRequestContext(req);
    if (!["GET", "HEAD"].includes(req.method)) {
      if (ctx.userRole === "Analyst") {
        res.status(403).json({ error: "Read-only users cannot change contacts." });
        return false;
      }
    }
    const plan = await getTenantPlan(ctx.tenantDomain);
    const gate = await checkFeatureAccessAsync(plan, "marketingContacts");
    if (!gate.allowed) {
      res.status(403).json({
        error: gate.reason,
        upgradeRequired: gate.upgradeRequired,
        requiredPlan: gate.requiredPlan,
      });
      return false;
    }
    return true;
  } catch (err: any) {
    const status = err?.status === 401 ? 401 : err?.status === 403 ? 403 : 500;
    res.status(status).json({
      error:
        status === 401 ? "Not authenticated" : status === 403 ? "Forbidden" : "Request failed",
    });
    return false;
  }
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normaliseLinkedInUrl(value: unknown): string | null {
  const url = optionalText(value);
  return url ? url.replace(/\/+$/, "") : null;
}

function contactInputFromBody(body: Record<string, unknown>) {
  if (body.email !== undefined && body.email !== null && typeof body.email !== "string") {
    throw Object.assign(new Error("Enter a valid email address or leave it blank."), { statusCode: 400 });
  }
  const lifecycleStage = optionalText(body.lifecycleStage) ?? "subscriber";
  if (!(LIFECYCLE_STAGES as readonly string[]).includes(lifecycleStage)) {
    const error = new Error("Invalid lifecycle stage");
    (error as Error & { statusCode?: number }).statusCode = 400;
    throw error;
  }
  return {
    email: optionalText(body.email),
    firstName: optionalText(body.firstName),
    lastName: optionalText(body.lastName),
    company: optionalText(body.company),
    jobTitle: optionalText(body.jobTitle),
    linkedinUrl: normaliseLinkedInUrl(body.linkedinUrl),
    lifecycleStage,
    isMarketingContact: typeof body.isMarketingContact === "boolean" ? body.isMarketingContact : undefined,
  };
}

async function importContactIntoMarketing(
  tenantDomain: string,
  input: Omit<ReturnType<typeof contactInputFromBody>, "isMarketingContact"> & { isMarketingContact?: boolean },
  source: string,
) {
  if (!input.email && !input.linkedinUrl) {
    return { skipped: true, reason: "missing_contact_key" as const };
  }
  if (!input.email) {
    const [existing] = await db
      .select({ id: marketingContacts.id })
      .from(marketingContacts)
      .where(and(
        eq(marketingContacts.tenantDomain, tenantDomain),
        eq(marketingContacts.linkedinUrl, input.linkedinUrl!),
      ))
      .limit(1);
    if (existing) {
      await db
        .update(marketingContacts)
        .set({
          firstName: input.firstName ?? undefined,
          lastName: input.lastName ?? undefined,
          company: input.company ?? undefined,
          jobTitle: input.jobTitle ?? undefined,
          lifecycleStage: input.lifecycleStage,
          updatedAt: new Date(),
        })
        .where(eq(marketingContacts.id, existing.id));
      return { contactId: existing.id, created: false, skipped: false as const };
    }
    const id = randomUUID();
      await db.insert(marketingContacts).values({
        id,
        tenantDomain,
        email: null,
        firstName: input.firstName,
        lastName: input.lastName,
        company: input.company,
        jobTitle: input.jobTitle,
        linkedinUrl: input.linkedinUrl,
        lifecycleStage: input.lifecycleStage,
        ...(typeof input.isMarketingContact === "boolean" ? { isMarketingContact: input.isMarketingContact } : {}),
        source,
        lastEventAt: new Date(),
      });
    return { contactId: id, created: true, skipped: false as const };
  }
  const { contact, created } = await upsertContact({
    tenantDomain,
    email: normaliseEmail(input.email!),
    firstName: input.firstName,
    lastName: input.lastName,
    company: input.company,
    jobTitle: input.jobTitle,
    lifecycleStage: input.lifecycleStage,
    source,
  });
  if (input.linkedinUrl || typeof input.isMarketingContact === "boolean") {
    await db
      .update(marketingContacts)
      .set({
        ...(input.linkedinUrl ? { linkedinUrl: input.linkedinUrl } : {}),
        ...(typeof input.isMarketingContact === "boolean" ? { isMarketingContact: input.isMarketingContact } : {}),
        updatedAt: new Date(),
      })
      .where(eq(marketingContacts.id, contact.id));
  }
  return { contactId: contact.id, created, skipped: false as const };
}

// ---------------------------------------------------------------------------
// Register routes
// ---------------------------------------------------------------------------

export function registerMarketingContactsRoutes(app: Express) {
  registerHubspotOutboundReadiness(app);
  registerContactManagement(app, guardContacts);
  // ──────────────────────────────────────────────────────────
  // PUBLIC INGEST WEBHOOK (called by synozur-webbase)
  //
  // Security model:
  //   1. Extract tenantDomain from body first (needed to compute the HMAC).
  //   2. Verify HMAC — the signing payload is "tenantDomain:rawBody" so a
  //      signature for tenant A cannot be replayed against tenant B.
  //   3. Confirm the tenant exists in the DB and has the marketingContacts
  //      feature, so a valid secret alone cannot write to arbitrary tenants.
  // ──────────────────────────────────────────────────────────
  app.post("/api/marketing-contacts/ingest-event", async (req: Request, res: Response) => {
    const rawBody: Buffer =
      (req as any).rawBody ||
      Buffer.from(JSON.stringify(req.body || {}));

    // Step 1 — parse tenantDomain before anything else (needed for HMAC).
    const { tenantDomain, email, firstName, lastName, company, jobTitle,
            eventType, source, occurredAt, metadata } = req.body ?? {};

    if (!tenantDomain || typeof tenantDomain !== "string") {
      return res.status(400).json({ error: "tenantDomain is required" });
    }

    // Step 2 — verify tenant-bound HMAC.
    const sig = req.headers["x-orbit-signature"] as string | undefined;
    if (!verifyWebhookSignature(tenantDomain, rawBody, sig)) {
      return res.status(401).json({ error: "Invalid webhook signature" });
    }

    // Step 3 — validate tenant exists and has the marketingContacts feature.
    // This prevents the global secret from being used to write to arbitrary
    // tenants that have never enrolled.
    const [tenant] = await db
      .select({ plan: tenants.plan, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.domain, tenantDomain))
      .limit(1);
    if (!tenant || tenant.status !== "active") {
      return res.status(403).json({ error: "Tenant not found or inactive" });
    }
    const featureGate = await checkFeatureAccessAsync(tenant.plan, "marketingContacts");
    if (!featureGate.allowed) {
      return res.status(403).json({ error: "marketingContacts feature not enabled for this tenant" });
    }

    if (!email || typeof email !== "string" || !email.includes("@")) {
      return res.status(400).json({ error: "A valid email is required" });
    }

    const allowedEventTypes: ContactEventType[] = [
      "form_submit", "page_view", "email_sent", "email_open",
      "email_click", "link_click", "social_engage", "unsubscribe",
    ];
    if (!eventType || !allowedEventTypes.includes(eventType as ContactEventType)) {
      return res.status(400).json({
        error: `eventType must be one of: ${allowedEventTypes.join(", ")}`,
      });
    }

    try {
      const { contact, eventId } = await ingestEvent({
        tenantDomain,
        email,
        firstName: firstName || null,
        lastName: lastName || null,
        company: company || null,
        jobTitle: jobTitle || null,
        eventType: eventType as ContactEventType,
        source: source || "webbase",
        occurredAt: occurredAt ? new Date(occurredAt) : null,
        metadata: metadata || null,
      });

      // Fire contact-event workflow triggers asynchronously — must not block
      // the webhook response or cause it to error if enrollment fails.
      fireContactEvent(tenantDomain, contact.id, eventType as string).catch((err) =>
        console.error("[marketing-contacts] fireContactEvent failed:", err?.message),
      );

      res.status(200).json({ ok: true, contactId: contact.id, eventId });
    } catch (err: any) {
      console.error("[marketing-contacts] ingest-event failed:", err.message);
      res.status(500).json({ error: "Ingest failed" });
    }
  });

  // ──────────────────────────────────────────────────────────
  // LIST CONTACTS
  // ──────────────────────────────────────────────────────────
  app.get("/api/marketing-contacts", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const ctx = await getRequestContext(req);

    const pagination = parsePaginationParams(req);
    const page = Math.max(1, pagination.page ?? 1);
    const pageSize = Math.min(Math.max(pagination.pageSize ?? 25, 1), 100);
    const offset = (page - 1) * pageSize;

    const lifecycle = typeof req.query.lifecycle === "string" ? req.query.lifecycle : undefined;
    const origin = typeof req.query.source === "string" ? req.query.source : undefined;
    const marketingContact = typeof req.query.marketingContact === "string" ? req.query.marketingContact : "";
    const engagement = typeof req.query.engagement === "string" ? req.query.engagement : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim() : undefined;
    if (marketingContact && !["marketing", "non_marketing"].includes(marketingContact)) {
      return res.status(400).json({ error: "Choose a valid marketing contact filter." });
    }
    if (engagement && !["engaged", "unengaged", "unknown"].includes(engagement)) {
      return res.status(400).json({ error: "Choose a valid engagement status filter." });
    }
    const protectionFilters = contactProtectionFilterSchema.safeParse({
      subscription: req.query.subscription, importHold: req.query.importHold, contactView: req.query.contactView,
    });
    if (!protectionFilters.success) {
      return res.status(400).json({ error: "Choose a valid subscription, import hold or contact view filter." });
    }

    const engagementPolicy = await getTenantEngagementPolicy(ctx.tenantDomain);

    const conditions: any[] = [
      eq(marketingContacts.tenantDomain, ctx.tenantDomain),
      activeContact,
      ...contactProtectionConditions(protectionFilters.data),
    ];
    if (lifecycle) conditions.push(eq(marketingContacts.lifecycleStage, lifecycle));
    if (origin) conditions.push(eq(marketingContacts.source, origin));
    if (marketingContact === "marketing") conditions.push(eq(marketingContacts.isMarketingContact, true));
    if (marketingContact === "non_marketing") conditions.push(eq(marketingContacts.isMarketingContact, false));
    if (engagement) conditions.push(contactEngagementCondition(engagement as EngagementStatus, engagementPolicy));
    if (q) {
      const pattern = `%${q.replace(/%/g, "\\%")}%`;
      conditions.push(
        or(
          ilike(marketingContacts.email, pattern),
          ilike(marketingContacts.firstName, pattern),
          ilike(marketingContacts.lastName, pattern),
          ilike(marketingContacts.company, pattern),
        ),
      );
    }

    const [totalRow] = await db
      .select({ total: count() })
      .from(marketingContacts)
      .where(and(...conditions));
    const total = Number(totalRow?.total ?? 0);

    const rows = await db
      .select({
        id: marketingContacts.id,
        tenantDomain: marketingContacts.tenantDomain,
        email: marketingContacts.email,
        firstName: marketingContacts.firstName,
        lastName: marketingContacts.lastName,
        company: marketingContacts.company,
        jobTitle: marketingContacts.jobTitle,
        linkedinUrl: marketingContacts.linkedinUrl,
        lifecycleStage: marketingContacts.lifecycleStage,
        isMarketingContact: marketingContacts.isMarketingContact,
        score: marketingContacts.score,
        hubspotContactId: marketingContacts.hubspotContactId,
        source: marketingContacts.source,
        metadata: marketingContacts.metadata,
        lastEventAt: marketingContacts.lastEventAt,
        emailOptOut: marketingContacts.emailOptOut,
        emailOptOutAt: marketingContacts.emailOptOutAt,
        emailOptOutSource: marketingContacts.emailOptOutSource,
        protectionSummary: contactProtectionProjection(),
        engagement: contactEngagementProjection(engagementPolicy),
        createdAt: marketingContacts.createdAt,
        updatedAt: marketingContacts.updatedAt,
      })
      .from(marketingContacts)
      .where(and(...conditions))
      .orderBy(desc(marketingContacts.lastEventAt))
      .limit(pageSize)
      .offset(offset);

    // Sales context: latest campaign membership per contact (two-step merge —
    // a join would duplicate contacts on multiple memberships).
    const memberships = await latestMembershipByContact(ctx.tenantDomain, rows.map((r) => r.id));

    res.json({
      data: rows.map((r) => ({ ...r, ...(memberships.get(r.id) ?? EMPTY_SALES_CONTEXT) })),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    });
  });

  // ──────────────────────────────────────────────────────────
  // CONTACT CREATE / IMPORT
  // ──────────────────────────────────────────────────────────
  app.post("/api/marketing-contacts", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      const input = contactInputFromBody(req.body ?? {});
      validatePerson(input);
      if (input.email) {
        const owner = await findManagedContact(ctx.tenantDomain, normaliseEmail(input.email));
        if (owner && ((owner.metadata as any)?.deletedAt || owner.email !== normaliseEmail(input.email))) {
          return res.status(409).json({ error: "This address belongs to an existing or deleted contact. Edit the original person instead." });
        }
      }
      if (input.linkedinUrl) {
        const [owner] = await db.select().from(marketingContacts).where(and(
          eq(marketingContacts.tenantDomain, ctx.tenantDomain), eq(marketingContacts.linkedinUrl, input.linkedinUrl),
        )).limit(1);
        if ((owner?.metadata as any)?.deletedAt) return res.status(409).json({ error: "This LinkedIn profile belongs to a deleted contact." });
      }
      if (!input.email && !input.linkedinUrl) {
        const [contact] = await db.insert(marketingContacts).values({
          ...input, tenantDomain: ctx.tenantDomain, source: "manual",
        }).returning();
        return res.status(201).json({ contactId: contact.id, created: true });
      }
      const result = await importContactIntoMarketing(ctx.tenantDomain, input, "manual");
      res.status(result.created ? 201 : 200).json({ ok: true, ...result });
    } catch (err: any) {
      const status = err?.statusCode ?? (err?.code === "23505" ? 409 : 500);
      res.status(status).json({ error: err.message || "Could not add contact" });
    }
  });

  app.post("/api/marketing-contacts/import-csv/preview", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const parsed = contactImportRequest.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Provide 1–1000 source rows and their column mapping; no rows are truncated." });
    try {
      const ctx = await getRequestContext(req);
      res.json(await previewContactImport(parsed.data, ctx.tenantDomain, req.session.userId!));
    } catch {
      res.status(500).json({ error: "Could not load protection preview. Nothing was imported." });
    }
  });

  app.post("/api/marketing-contacts/import-csv", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      const parsed = contactImportRequest.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Source rows and mapping are required. Preview the original CSV first." });
      if (!verifyImportPreview(parsed.data, ctx.tenantDomain, req.session.userId!)) {
        return res.status(409).json({ error: "Preview expired, changed, or belongs to another workspace. Review a fresh protection preview." });
      }
      res.json(await persistContactImport(parsed.data, ctx.tenantDomain));
    } catch (err: any) {
      res.status(err?.statusCode ?? 500).json({ error: err.message || "Import incomplete; nothing was committed.",
        created: 0, updated: 0, skipped: 0, failed: req.body?.rows?.length ?? 0, processed: 0, rolledBack: true, row: err.row });
    }
  });

  for (const action of ["preview", "confirm"] as const) {
    app.post(`/api/marketing-contacts/known-mailboxes/${action}`, async (req, res) => {
      if (!await guardContacts(req, res)) return;
      try {
        const ctx = await getRequestContext(req);
        const scope = { tenant: ctx.tenantDomain, market: ctx.marketId ?? "", userId: ctx.userId, role: ctx.userRole };
        res.json(await (action === "preview" ? previewKnownMailboxes(scope, req.body) : confirmKnownMailboxes(scope, req.body)));
      } catch (err: any) {
        res.status(err.statusCode ?? err.status ?? 500).json({ error: err.statusCode || err.status ? err.message : "Could not confirm these addresses. Nothing was cleared." });
      }
    });
  }

  app.get("/api/marketing-contacts/:id/import-protections", async (req, res) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      res.json((await contactImportEvidence(ctx.tenantDomain, req.params.id))
        .map(row => ({ ...row, canReview: canReviewImportHolds(ctx.userRole) })));
    } catch {
      res.status(500).json({ error: "Could not load import protection evidence" });
    }
  });

  app.post("/api/marketing-contacts/:id/import-protections/:protectionId/reviews", async (req, res) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      if (!canReviewImportHolds(ctx.userRole)) return res.status(403).json({ error: "Only domain or global admins may review import holds" });
      res.json(await reviewImportedHold(ctx.tenantDomain, req.params.id, req.params.protectionId,
        { id: ctx.userId, role: ctx.userRole }, req.body));
    } catch (err: any) {
      res.status(err.statusCode ?? err.status ?? 500).json({ error: err.statusCode || err.status ? err.message : "Could not save review. Reload history before retrying." });
    }
  });

  // Specific path must be registered before the generic /:id contact route.
  app.get("/api/marketing-contacts/hubspot/search", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      if (!await storage.getHubspotConnection(ctx.tenantDomain)) {
        return res.status(409).json({ error: "HubSpot is not connected for this organization." });
      }
      const { listContacts } = await import("../services/hubspot-integration");
      const query = typeof req.query.q === "string" ? req.query.q : undefined;
      const contacts = await listContacts(ctx.tenantDomain, { query, limit: 50 });
      res.json({ contacts });
    } catch (err: any) {
      res.status(502).json({ error: err.message || "Could not search HubSpot contacts" });
    }
  });

  app.post("/api/marketing-contacts/hubspot/import", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      if (!await storage.getHubspotConnection(ctx.tenantDomain)) {
        return res.status(409).json({ error: "HubSpot is not connected for this organization." });
      }
      const ids = Array.isArray(req.body?.contactIds)
        ? req.body.contactIds.filter((id: unknown): id is string => typeof id === "string").slice(0, 100)
        : [];
      if (!ids.length) return res.status(400).json({ error: "Select at least one HubSpot contact to import." });

      const { getTenantClient } = await import("../services/hubspot-integration");
      const { client } = await getTenantClient(ctx.tenantDomain);
      let created = 0;
      let updated = 0;
      let skipped = 0;
      for (const id of ids) {
        const hsContact = await client.crm.contacts.basicApi.getById(id, [
          "firstname", "lastname", "email", "jobtitle", "company", "hs_linkedin_url",
        ]);
        const props = (hsContact.properties ?? {}) as Record<string, string | undefined>;
        const result = await importContactIntoMarketing(ctx.tenantDomain, {
          email: props.email ?? null,
          firstName: props.firstname ?? null,
          lastName: props.lastname ?? null,
          company: props.company ?? null,
          jobTitle: props.jobtitle ?? null,
          linkedinUrl: props.hs_linkedin_url ?? null,
          lifecycleStage: "subscriber",
        }, "hubspot");
        if (result.skipped) {
          skipped++;
          continue;
        }
        await db
          .update(marketingContacts)
          .set({ hubspotContactId: hsContact.id, updatedAt: new Date() })
          .where(eq(marketingContacts.id, result.contactId!));
        if (result.created) created++;
        else updated++;
      }
      res.json({ ok: true, created, updated, skipped, processed: ids.length });
    } catch (err: any) {
      res.status(502).json({ error: err.message || "HubSpot import failed" });
    }
  });

  // ──────────────────────────────────────────────────────────
  // FULL HUBSPOT CONTACT REFRESH
  // ──────────────────────────────────────────────────────────
  // This is intentionally not the daily bounded enrichment sweep, nor the
  // Settings → HubSpot "Sync now" competitor/deal sync. It pages through the
  // entire connected portal and retains a durable status record for Contacts.
  app.post("/api/marketing-contacts/hubspot/full-refresh", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      const user = await storage.getUser(ctx.userId);
      if (!user || !["Domain Admin", "Global Admin"].includes(user.role)) {
        return res.status(403).json({ error: "Admin access required to refresh all HubSpot contacts." });
      }
      if (!await storage.getHubspotConnection(ctx.tenantDomain)) {
        return res.status(409).json({ error: "HubSpot is not connected for this organization." });
      }

      // Lock per tenant inside the same transaction that creates the row.
      // A read-then-insert check alone can start two complete CRM scans if
      // two admins click the control at almost the same time.
      const start = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`hubspot-full-contact-refresh:${ctx.tenantDomain}`}))`);
        const [initialExisting] = await tx
          .select({
            id: scheduledJobRuns.id,
            status: scheduledJobRuns.status,
            createdAt: scheduledJobRuns.createdAt,
          })
          .from(scheduledJobRuns)
          .where(and(
            eq(scheduledJobRuns.tenantDomain, ctx.tenantDomain),
            eq(scheduledJobRuns.jobType, "hubspotFullContactRefresh"),
            inArray(scheduledJobRuns.status, ["pending", "running"]),
          ))
          .orderBy(desc(scheduledJobRuns.createdAt))
          .limit(1);
        let existing: typeof initialExisting | undefined = initialExisting;
        if (
          existing?.status === "pending" &&
          existing.createdAt.getTime() < Date.now() - FULL_HUBSPOT_REFRESH_PENDING_TIMEOUT_MS
        ) {
          const [reclaimed] = await tx
            .update(scheduledJobRuns)
            .set({
              status: "failed",
              completedAt: new Date(),
              errorMessage: "The refresh worker did not start within 15 minutes. Start a new full refresh to retry.",
            })
            .where(and(
              eq(scheduledJobRuns.id, existing.id),
              eq(scheduledJobRuns.status, "pending"),
              sql`${scheduledJobRuns.createdAt} < ${new Date(Date.now() - FULL_HUBSPOT_REFRESH_PENDING_TIMEOUT_MS)}`,
            ))
            .returning({ id: scheduledJobRuns.id });
          if (reclaimed) {
            existing = undefined;
          } else {
            [existing] = await tx
              .select({
                id: scheduledJobRuns.id,
                status: scheduledJobRuns.status,
                createdAt: scheduledJobRuns.createdAt,
              })
              .from(scheduledJobRuns)
              .where(and(
                eq(scheduledJobRuns.tenantDomain, ctx.tenantDomain),
                eq(scheduledJobRuns.jobType, "hubspotFullContactRefresh"),
                inArray(scheduledJobRuns.status, ["pending", "running"]),
              ))
              .orderBy(desc(scheduledJobRuns.createdAt))
              .limit(1);
          }
        }
        if (existing) return { existing, job: null };

        const [job] = await tx
          .insert(scheduledJobRuns)
          .values({
            id: randomUUID(),
            jobType: "hubspotFullContactRefresh",
            tenantDomain: ctx.tenantDomain,
            targetName: "All HubSpot contacts",
            status: "pending",
            result: {
              scope: "all contacts in the connected HubSpot portal",
              pages: 0,
              processed: 0,
              created: 0,
              updated: 0,
              skipped: 0,
              failed: 0,
              rateLimited: 0,
            },
          })
          .returning();
        return { existing: null, job };
      });

      if (start.existing) {
        return res.status(409).json({
          error: "A full HubSpot contact refresh is already in progress.",
          jobId: start.existing.id,
          status: start.existing.status,
        });
      }
      const job = start.job!;

      const { enqueueFullHubSpotContactRefresh } = await import("../services/hubspot-service");
      enqueueFullHubSpotContactRefresh(job.id, ctx.tenantDomain);

      res.status(202).json({ ok: true, jobId: job.id, status: "pending" });
    } catch (err: any) {
      console.error("[marketing-contacts] could not start full HubSpot contact refresh:", err.message);
      res.status(500).json({ error: err.message || "Could not start full HubSpot contact refresh" });
    }
  });

  app.get("/api/marketing-contacts/hubspot/full-refresh/status", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      const user = await storage.getUser(ctx.userId);
      if (!user || !["Domain Admin", "Global Admin"].includes(user.role)) {
        return res.status(403).json({ error: "Admin access required to view full refresh status." });
      }

      const [job] = await db
        .select({
          id: scheduledJobRuns.id,
          status: scheduledJobRuns.status,
          result: scheduledJobRuns.result,
          errorMessage: scheduledJobRuns.errorMessage,
          startedAt: scheduledJobRuns.startedAt,
          completedAt: scheduledJobRuns.completedAt,
          createdAt: scheduledJobRuns.createdAt,
        })
        .from(scheduledJobRuns)
        .where(and(
          eq(scheduledJobRuns.tenantDomain, ctx.tenantDomain),
          eq(scheduledJobRuns.jobType, "hubspotFullContactRefresh"),
        ))
        .orderBy(desc(scheduledJobRuns.createdAt))
        .limit(1);

      res.json({ job: job ?? null });
    } catch (err: any) {
      console.error("[marketing-contacts] could not read full HubSpot refresh status:", err.message);
      res.status(500).json({ error: err.message || "Could not read full HubSpot refresh status" });
    }
  });

  // ──────────────────────────────────────────────────────────
  // SINGLE CONTACT
  // ──────────────────────────────────────────────────────────
  app.get("/api/marketing-contacts/:id", async (req: Request, res: Response, next) => {
    if (!await guardContacts(req, res)) return;
    // Keep the generic contact route from swallowing the Segments page routes
    // registered later in this module.
    if (req.params.id === "segments") return next();
    const ctx = await getRequestContext(req);
    const engagementPolicy = await getTenantEngagementPolicy(ctx.tenantDomain);

    const [contact] = await db
      .select({
        id: marketingContacts.id,
        tenantDomain: marketingContacts.tenantDomain,
        email: marketingContacts.email,
        firstName: marketingContacts.firstName,
        lastName: marketingContacts.lastName,
        company: marketingContacts.company,
        jobTitle: marketingContacts.jobTitle,
        linkedinUrl: marketingContacts.linkedinUrl,
        lifecycleStage: marketingContacts.lifecycleStage,
        isMarketingContact: marketingContacts.isMarketingContact,
        score: marketingContacts.score,
        hubspotContactId: marketingContacts.hubspotContactId,
        source: marketingContacts.source,
        metadata: marketingContacts.metadata,
        lastEventAt: marketingContacts.lastEventAt,
        emailOptOut: marketingContacts.emailOptOut,
        emailOptOutAt: marketingContacts.emailOptOutAt,
        emailOptOutSource: marketingContacts.emailOptOutSource,
        engagement: contactEngagementProjection(engagementPolicy),
        createdAt: marketingContacts.createdAt,
        updatedAt: marketingContacts.updatedAt,
      })
      .from(marketingContacts)
      .where(
        and(
          eq(marketingContacts.id, req.params.id),
          eq(marketingContacts.tenantDomain, ctx.tenantDomain),
          activeContact,
        ),
      )
      .limit(1);

    if (!contact) return res.status(404).json({ error: "Contact not found" });
    const [memberships, campaignMemberships] = await Promise.all([
      latestMembershipByContact(ctx.tenantDomain, [contact.id]),
      allMembershipsForContact(ctx.tenantDomain, contact.id),
    ]);
    res.json({
      ...contact,
      ...(memberships.get(contact.id) ?? EMPTY_SALES_CONTEXT),
      campaignMemberships,
    });
  });

  app.patch("/api/marketing-contacts/:id", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      const [existing] = await db.select().from(marketingContacts).where(and(
        eq(marketingContacts.tenantDomain, ctx.tenantDomain), eq(marketingContacts.id, req.params.id), activeContact,
      )).limit(1);
      if (!existing) return res.status(404).json({ error: "Contact not found" });
      const input = contactInputFromBody({ ...existing, ...(req.body ?? {}) });
      const updated = await savePerson(ctx.tenantDomain, req.params.id, input, false, undefined, await contactChangeActor(ctx.userId));
      res.json({ ok: true, contact: updated });
    } catch (err: any) {
      const status = err?.statusCode ?? (err?.code === "23505" ? 409 : 500);
      res.status(status).json({ error: err.message || "Could not update contact" });
    }
  });

  // ──────────────────────────────────────────────────────────
  // SINGLE-CONTACT HUBSPOT SYNC
  // ──────────────────────────────────────────────────────────
  // Available to normal Contacts users. This is the immediate, record-level
  // alternative to waiting for the daily batch enrichment job.
  app.post("/api/marketing-contacts/:id/sync-hubspot", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    try {
      const ctx = await getRequestContext(req);
      const connection = await storage.getHubspotConnection(ctx.tenantDomain);
      if (!connection) {
        return res.status(409).json({
          error: "HubSpot is not connected for this organization. Ask an administrator to connect it in Settings.",
        });
      }

      const { syncSingleContactWithHubSpot } = await import("../services/hubspot-service");
      const result = await syncSingleContactWithHubSpot({
        tenantDomain: ctx.tenantDomain,
        contactId: req.params.id,
      });

      if (result.status === "no_email") {
        return res.status(400).json({
          error: "This contact has no email address, so it cannot be matched to HubSpot.",
        });
      }
      res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error("[marketing-contacts] single HubSpot sync failed:", err.message);
      res.status(err?.statusCode ?? 500).json({ error: err.message || "HubSpot sync failed" });
    }
  });

  // ──────────────────────────────────────────────────────────
  // CONTACT TIMELINE
  // ──────────────────────────────────────────────────────────
  app.get("/api/marketing-contacts/:id/events", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const ctx = await getRequestContext(req);

    const [contact] = await db
      .select({ id: marketingContacts.id })
      .from(marketingContacts)
      .where(
        and(
          eq(marketingContacts.id, req.params.id),
          eq(marketingContacts.tenantDomain, ctx.tenantDomain),
        ),
      )
      .limit(1);

    if (!contact) return res.status(404).json({ error: "Contact not found" });

    const limit = Math.min(
      Math.max(parseInt(req.query.limit as string || "100", 10) || 100, 1),
      500,
    );

    const events = await db
      .select()
      .from(marketingContactEvents)
      .where(eq(marketingContactEvents.contactId, contact.id))
      .orderBy(desc(marketingContactEvents.occurredAt))
      .limit(limit);

    res.json(events);
  });

  // ──────────────────────────────────────────────────────────
  // CUSTOMER JOURNEY — ordered touchpoints with credit shares
  //
  // GET /api/marketing-contacts/:id/journey?model=linear
  //
  // Returns the contact's touchpoint sequence leading up to
  // each conversion event, with credit allocated per the
  // requested attribution model. Includes ALL touchpoints
  // (not just pre-conversion ones) for display purposes.
  // ──────────────────────────────────────────────────────────
  app.get("/api/marketing-contacts/:id/journey", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const ctx = await getRequestContext(req);

    const [contact] = await db
      .select()
      .from(marketingContacts)
      .where(
        and(
          eq(marketingContacts.id, req.params.id),
          eq(marketingContacts.tenantDomain, ctx.tenantDomain),
        ),
      )
      .limit(1);

    if (!contact) return res.status(404).json({ error: "Contact not found" });

    const modelParam = (req.query.model as string) || "last-touch";
    const model: AttributionModel = (ATTRIBUTION_MODELS as string[]).includes(modelParam)
      ? (modelParam as AttributionModel)
      : "last-touch";

    // Load all events for this contact (ascending — oldest first)
    const events = await db
      .select()
      .from(marketingContactEvents)
      .where(eq(marketingContactEvents.contactId, contact.id))
      .orderBy(asc(marketingContactEvents.occurredAt))
      .limit(500);

    // Build campaign-resolution lookup tables from two sources:
    //   a) marketing_links: slug → campaignId (for link_click events)
    //   b) email_sends → generated_emails: sendId → campaignId (for email
    //      events whose metadata contains { sendId } set by the backfill worker)
    const [linkRows, sendRows] = await Promise.all([
      db
        .select({ slug: marketingLinks.slug, campaignId: marketingLinks.campaignId })
        .from(marketingLinks)
        .where(eq(marketingLinks.tenantDomain, ctx.tenantDomain)),
      db
        .select({ sendId: emailSends.id, campaignId: generatedEmails.campaignId })
        .from(emailSends)
        .innerJoin(generatedEmails, eq(emailSends.generatedEmailId, generatedEmails.id))
        .where(eq(emailSends.tenantDomain, ctx.tenantDomain)),
    ]);

    const slugToCampaign = new Map<string, string | null>(
      linkRows.map((l) => [l.slug, l.campaignId]),
    );
    const sendIdToCampaign = new Map<string, string | null>(
      sendRows.map((s) => [s.sendId, s.campaignId]),
    );

    const campaignIds = Array.from(
      new Set(
        [...linkRows.map((l) => l.campaignId), ...sendRows.map((s) => s.campaignId)]
          .filter((id): id is string => !!id),
      ),
    );
    const campaignNameById = new Map<string, string>();
    if (campaignIds.length > 0) {
      const camps = await db
        .select({ id: campaigns.id, name: campaigns.name })
        .from(campaigns)
        .where(
          and(
            eq(campaigns.tenantDomain, ctx.tenantDomain),
            inArray(campaigns.id, campaignIds),
          ),
        );
      for (const c of camps) campaignNameById.set(c.id, c.name);
    }

    // Identify conversion events to determine credit windows
    const conversionIndices = events
      .map((ev, i) => ({ ev, i }))
      .filter(({ ev }) => isConversionEvent(ev.eventType, ev.metadata as any))
      .map(({ i }) => i);

    // Build touchpoints for attribution — use the last conversion as the reference
    // (or use all events if no conversion found, showing journey without conversion)
    const lastConvIdx = conversionIndices.length > 0 ? conversionIndices[conversionIndices.length - 1] : -1;

    // Resolve campaign via three paths (in priority order):
    //   1. metadata.campaignId — explicitly stored
    //   2. metadata.sendId    — email events resolved via email_sends → generated_emails
    //   3. metadata.slug      — link-click events resolved via marketing_links
    const toTouchpoint = (ev: (typeof events)[0]): Touchpoint => {
      const meta = ev.metadata as Record<string, unknown> | null;
      const directCampaignId = meta?.campaignId as string | null | undefined;
      const sendId = meta?.sendId as string | undefined;
      const slug = meta?.slug as string | undefined;
      const resolvedCampaignId = directCampaignId
        ?? (sendId ? (sendIdToCampaign.get(sendId) ?? null) : null)
        ?? (slug ? (slugToCampaign.get(slug) ?? null) : null);
      return {
        id: ev.id,
        occurredAt: ev.occurredAt,
        eventType: ev.eventType,
        channel: deriveChannel(ev.eventType, ev.source),
        campaignId: resolvedCampaignId ?? null,
        campaignName: resolvedCampaignId ? (campaignNameById.get(resolvedCampaignId) ?? null) : null,
        metadata: meta,
      };
    };

    // Credit only pre-conversion touchpoints; mark conversion events separately
    let creditMap = new Map<string, number>();
    if (lastConvIdx > 0) {
      const preTouchpoints = events.slice(0, lastConvIdx).filter(
        (ev) => !isConversionEvent(ev.eventType, ev.metadata as any),
      );
      if (preTouchpoints.length > 0) {
        const credited = allocateCredit(preTouchpoints.map(toTouchpoint), model);
        for (const c of credited) creditMap.set(c.id, c.credit);
      }
    }

    const journey = events.map((ev) => {
      const tp = toTouchpoint(ev);
      const isConversion = isConversionEvent(ev.eventType, ev.metadata as any);
      const credit = creditMap.get(ev.id) ?? null;
      return {
        ...tp,
        isConversion,
        credit,
        creditPct: credit != null ? `${(credit * 100).toFixed(1)}%` : null,
        occurredAt: ev.occurredAt.toISOString(),
        source: ev.source,
      };
    });

    res.json({
      contact,
      model,
      journey,
      hasConversion: lastConvIdx >= 0,
      conversionCount: conversionIndices.length,
    });
  });

  // ──────────────────────────────────────────────────────────
  // ADMIN BACKFILL (protected — Domain Admin or Global Admin)
  // ──────────────────────────────────────────────────────────
  app.post("/api/admin/marketing-contacts/backfill", async (req: Request, res: Response) => {
    if (!req.session?.userId) return res.status(401).json({ error: "Not authenticated" });

    try {
      const ctx = await getRequestContext(req);
      const user = await storage.getUser(ctx.userId);
      if (!user || !["Domain Admin", "Global Admin"].includes(user.role)) {
        return res.status(403).json({ error: "Admin access required" });
      }

      const summary = await backfillContactTimeline(ctx.tenantDomain);
      const optOutSummary = await backfillContactOptOuts(ctx.tenantDomain);
      const { backfillOutreachTouchEvents } = await import("../services/marketing-contact-service");
      const outreachSummary = await backfillOutreachTouchEvents(ctx.tenantDomain);
      res.json({
        ok: true,
        ...summary,
        optOutsFromSendGrid: optOutSummary.fromSendGrid,
        optOutsFromHubSpot: optOutSummary.fromHubSpot,
        outreachEventsCreated: outreachSummary.eventsCreated,
        outreachEventsSkipped: outreachSummary.eventsSkipped,
      });
    } catch (err: any) {
      console.error("[marketing-contacts] backfill failed:", err.message);
      res.status(500).json({ error: err.message || "Backfill failed" });
    }
  });

  // ──────────────────────────────────────────────────────────
  // ADMIN HUBSPOT ENRICHMENT BATCH — manually trigger per-tenant
  // HubSpot contact enrichment using the tenant's connected
  // OAuth portal. Requires Domain Admin or Global Admin.
  // ──────────────────────────────────────────────────────────
  app.post("/api/admin/marketing-contacts/enrich-hubspot", async (req: Request, res: Response) => {
    if (!req.session?.userId) return res.status(401).json({ error: "Not authenticated" });

    try {
      const ctx = await getRequestContext(req);
      const user = await storage.getUser(ctx.userId);
      if (!user || !["Domain Admin", "Global Admin"].includes(user.role)) {
        return res.status(403).json({ error: "Admin access required" });
      }

      const plan = await getTenantPlan(ctx.tenantDomain);
      const gate = await checkFeatureAccessAsync(plan, "marketingContacts");
      if (!gate.allowed) {
        return res.status(403).json({ error: gate.reason, upgradeRequired: gate.upgradeRequired });
      }

      const { syncHubSpotContactEnrichment } = await import(
        "../services/hubspot-service"
      );
      const forceAll = req.body?.forceAll === true;
      const limit = typeof req.body?.limit === "number" ? Math.min(req.body.limit, 1000) : 200;

      const result = await syncHubSpotContactEnrichment({
        tenantDomain: ctx.tenantDomain,
        limit,
        forceAll,
      });
      // This is intentionally a bounded batch, not a "sync all" operation.
      // Expose its precise scope so callers cannot mistake it for a full CRM
      // import or an all-contact refresh.
      res.json({
        ok: true,
        scope: forceAll ? "contacts with an email, up to the requested limit" : "unlinked contacts, up to the requested limit",
        limit,
        ...result,
      });
    } catch (err: any) {
      console.error("[marketing-contacts] HubSpot enrichment failed:", err.message);
      res.status(500).json({ error: err.message || "Enrichment failed" });
    }
  });

  // ──────────────────────────────────────────────────────────
  // ADMIN CONTACT MERGE — collapse a duplicate contact into a
  // keeper, repointing prospect memberships and timeline events.
  // Requires Domain Admin or Global Admin.
  // ──────────────────────────────────────────────────────────
  app.post("/api/admin/marketing-contacts/merge", async (req: Request, res: Response) => {
    if (!req.session?.userId) return res.status(401).json({ error: "Not authenticated" });

    try {
      const ctx = await getRequestContext(req);
      const user = await storage.getUser(ctx.userId);
      if (!user || !["Domain Admin", "Global Admin"].includes(user.role)) {
        return res.status(403).json({ error: "Admin access required" });
      }

      const { keeperId, duplicateId } = req.body ?? {};
      if (typeof keeperId !== "string" || !keeperId.trim()) {
        return res.status(422).json({ error: "keeperId is required" });
      }
      if (typeof duplicateId !== "string" || !duplicateId.trim()) {
        return res.status(422).json({ error: "duplicateId is required" });
      }
      if (keeperId === duplicateId) {
        return res.status(422).json({ error: "keeperId and duplicateId must differ" });
      }

      const { mergeContacts } = await import("../services/prospect-contact-service");
      const result = await mergeContacts(ctx.tenantDomain, keeperId.trim(), duplicateId.trim());
      res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error("[marketing-contacts] merge failed:", err.message);
      const status = err.message?.includes("not found") ? 404
        : err.message?.includes("not belong") ? 403
        : 500;
      res.status(status).json({ error: err.message || "Merge failed" });
    }
  });

  // NOTE: the HubSpot identity reconciliation sweep was retired with the
  // single contact table — sales and marketing share one hubspotContactId.

  // ──────────────────────────────────────────────────────────
  // SEGMENT CRUD
  // ──────────────────────────────────────────────────────────

  /** List all segments for the tenant */
  app.get("/api/marketing-contacts/segments", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const ctx = await getRequestContext(req);
    const rows = await db
      .select()
      .from(marketingContactSegments)
      .where(eq(marketingContactSegments.tenantDomain, ctx.tenantDomain))
      .orderBy(desc(marketingContactSegments.updatedAt));
    res.json(rows);
  });

  /** Create a new segment */
  app.post("/api/marketing-contacts/segments", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const ctx = await getRequestContext(req);
    const { name, description, rules } = req.body ?? {};
    if (!name || typeof name !== "string") {
      return res.status(400).json({ error: "name is required" });
    }
    const ruleError = validateRules(rules);
    if (ruleError) return res.status(400).json({ error: ruleError });
    const [row] = await db
      .insert(marketingContactSegments)
      .values({
        id: randomUUID(),
        tenantDomain: ctx.tenantDomain,
        name: name.trim(),
        description: description?.trim() || null,
        rules: rules as SegmentRule[],
        createdBy: ctx.userId,
      })
      .returning();
    res.status(201).json(row);
  });

  /** Update a segment */
  app.put("/api/marketing-contacts/segments/:id", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const ctx = await getRequestContext(req);
    const { name, description, rules } = req.body ?? {};
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (name && typeof name === "string") patch.name = name.trim();
    if (typeof description === "string") patch.description = description.trim() || null;
    if (rules !== undefined) {
      const ruleError = validateRules(rules);
      if (ruleError) return res.status(400).json({ error: ruleError });
      patch.rules = rules;
    }
    const [updated] = await db
      .update(marketingContactSegments)
      .set(patch)
      .where(
        and(
          eq(marketingContactSegments.id, req.params.id),
          eq(marketingContactSegments.tenantDomain, ctx.tenantDomain),
        ),
      )
      .returning();
    if (!updated) return res.status(404).json({ error: "Segment not found" });
    res.json(updated);
  });

  /** Delete a segment */
  app.delete("/api/marketing-contacts/segments/:id", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const ctx = await getRequestContext(req);
    const [deleted] = await db
      .delete(marketingContactSegments)
      .where(
        and(
          eq(marketingContactSegments.id, req.params.id),
          eq(marketingContactSegments.tenantDomain, ctx.tenantDomain),
        ),
      )
      .returning({ id: marketingContactSegments.id });
    if (!deleted) return res.status(404).json({ error: "Segment not found" });
    res.json({ ok: true });
  });

  /**
   * Preview a segment — evaluates rules and returns matching contacts + count.
   * Accepts either a saved segment id OR an ad-hoc rules array in the body.
   */
  app.post("/api/marketing-contacts/segments/preview", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const ctx = await getRequestContext(req);
    const { segmentId, rules } = req.body ?? {};
    try {
      if (segmentId && typeof segmentId === "string") {
        const { segment, contacts } = await resolveSegmentContacts(segmentId, ctx.tenantDomain, 200);
        return res.json({ count: contacts.length, contacts, previewCount: segment.previewCount });
      }
      if (Array.isArray(rules)) {
        const ruleError = validateRules(rules);
        if (ruleError) return res.status(400).json({ error: ruleError });
        const contacts = await evaluateSegmentRules(ctx.tenantDomain, rules as SegmentRule[], 200);
        return res.json({ count: contacts.length, contacts });
      }
      return res.status(400).json({ error: "Provide segmentId or rules array" });
    } catch (err: any) {
      const status = err?.status ?? 500;
      res.status(status).json({ error: err?.message || "Preview failed" });
    }
  });

  /**
   * Resolve a saved segment to the full contact list (up to 2000 rows).
   * Used by the email sender when targeting a segment.
   */
  app.get("/api/marketing-contacts/segments/:id/contacts", async (req: Request, res: Response) => {
    if (!await guardContacts(req, res)) return;
    const ctx = await getRequestContext(req);
    try {
      const { segment, contacts } = await resolveSegmentContacts(req.params.id, ctx.tenantDomain);
      res.json({ segment, contacts, count: contacts.length });
    } catch (err: any) {
      const status = err?.status ?? 500;
      res.status(status).json({ error: err?.message || "Failed to resolve segment" });
    }
  });
}
