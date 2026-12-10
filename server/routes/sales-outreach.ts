import type { Express } from "express";
import { registerRoughContactImportRoutes } from "./rough-contact-import";
import { registerApolloRevealRoutes } from "./apollo-reveal";
import { registerCampaignClassificationRoutes } from "./campaign-classification";
import { registerOutreachCollateralRoutes } from "./outreach-collateral";
import { requestPublicBaseUrl } from "./outreach-asset-links";
import { registerOutreachContextRoutes } from "./outreach-context";
import { registerOutreachWorkspaceRoutes } from "./outreach-workspace";
import { registerEmailThreadRoutes } from "./email-thread";
import { registerOutreachDraftBatchRoutes } from "./outreach-draft-batches";
import { registerOutreachCampaignMoveRoutes } from "./outreach-campaign-move";
import { newProspectMetadata } from "@shared/outreach-campaign-workspace";
import { editCampaignContact } from "../services/campaign-contact-edit-service";
import { contactChangeActor, setContactChangeActor } from "../services/contact-change-history";
import { ClassificationError } from "../services/campaign-classification-service";
import { campaignDirectoryMeetings } from "../services/campaign-directory-meetings";
import { OutreachContextError, outreachContextPerson, validateOutreachContext } from "../services/outreach-context-service";
import { effectiveScoringFacts } from "@shared/prospect-scoring";
import { signApolloPreviews } from "../services/apollo-reveal-core";
import { z } from "zod";
import { db } from "../db";
import {
  outreachSettings,
  externalOutreachActivities,
  outreachCampaigns,
  campaigns as marketingCampaigns,
  prospects,
  personas,
  outreachTouches,
  outreachSendLedger,
  socialAccountVoiceProfiles,
  emailSendRecipients,
  emailSends,
  generatedEmails,
  emailRecipients,
  marketingContacts,
  type InsertOutreachSettings,
  type OutreachChannel,
  type ProspectWithContact,
} from "@shared/schema";
import { and, desc, eq, inArray, isNotNull, isNull, notInArray, or } from "drizzle-orm";
import { randomBytes } from "crypto";
import { getRequestContext } from "../context";
import { storage } from "../storage";
import { guardFeature, guardManualAction, logAiUsage } from "./helpers";
import { reserveManualAction } from "../services/manual-action-quota";
import { assessSalesOutreachReadiness } from "../services/sales-outreach-readiness";
import { createCampaignFromInterview, getCampaign } from "../services/outreach-interview-service";
import { researchProspect } from "../services/prospector-service";
import { enrichProspectContact, EnrichError } from "../services/prospect-enrich-service";
import { isLinkedInFormat, isOutreachIntent, isValidLinkedInProfileUrl } from "@shared/linkedin-outreach";
import {
  discoverProspects,
  importDiscoveredProspects,
  getDiscoveryBackends,
} from "../services/discovery-service";
import { parseProspectRequest, parsedRequestToCriteria, ProspectRequestError, type ParsedProspectRequest } from "../services/discovery-request-parser";
import type { DiscoveryCandidate } from "../services/discovery-provider-core";
import { appendCampaignDraftingNote, collateralLinkAdvisory, composeTouch, loadComplianceContext } from "../services/outreach-composer-service";
import { withAdvisory } from "../services/outreach-collateral-core";
import { OutreachComposeError, assertOutreachDraftContent } from "../services/outreach-draft-outcome";
import { MeetingError, validateMeetingApproval } from "../services/conference-meetings-service";
import { sharpenContent } from "../services/copywriter-service";
import { scanCompliance } from "../services/compliance-core";
import { createOutlookDraft, OutlookDraftError } from "../services/outlook-draft-service";
import { outreachEmailHtml } from "../services/outreach-email-html";
import { buildPlannerConsentUrl, MAIL_SCOPES } from "../services/planner-graph-client";
import { getRedirectUri } from "./planner";
import { listContacts, listHubspotContactLists, listContactsFromHubspotList, searchContactsByProfile, upsertContact, logContactNote, hasHubspotListScopes } from "../services/hubspot-integration";
import { preWarmMarketingCache } from "../services/hubspot-contact-resolver";
import {
  addCampaignMembership,
  ensureContactForPerson,
  getProspectWithContact,
  listCampaignProspects,
  updateContactPersonFields,
  flattenProspect,
} from "../services/prospect-contact-service";
import { scoreProspectAgainstAll, type PersonaRef } from "../services/prospector-core";
import { extractOutboundVoice, getPersonalVoiceProfile, VoiceExtractError } from "../services/outbound-voice-service";
import { assertApprovalAllowed, getOutreachSummary, tickCadence, detectMailboxActivity } from "../services/cadence-service";
import { getLinkedInCapabilities, sendLinkedInMessage } from "../services/linkedin-provider";
import { getCampaignPerformance } from "../services/outreach-performance-service";
import { emitOutreachTouchJourneyEvent } from "../services/marketing-contact-service";

import { loadProspectCompanyIntel } from "../services/company-intel-service";

function domainOf(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  return at >= 0 ? email.slice(at + 1).toLowerCase() : null;
}

/**
 * Score newly imported prospects against all campaign personas and persist
 * the best-match ICP score + breakdown. Intended to be called fire-and-forget
 * after a bulk insert so the prospect list shows scores without waiting for an
 * explicit Research step.
 *
 * Uses `scoreProspectAgainstAll` (the same function as `researchProspect`) so
 * multi-persona campaigns never penalise a prospect who fits a non-primary
 * persona.
 */
async function scoreAndUpdateImportedProspects(
  tenantDomain: string,
  campaignId: string,
  importedProspects: ProspectWithContact[],
): Promise<void> {
  if (importedProspects.length === 0) return;
  try {
    const [campaign] = await db
      .select()
      .from(outreachCampaigns)
      .where(eq(outreachCampaigns.id, campaignId));
    if (!campaign || campaign.tenantDomain !== tenantDomain) return;

    const personaIds = campaign.targetPersonaIds ?? [];
    let campaignPersonas: PersonaRef[] = [];
    if (personaIds.length > 0) {
      const rows = await db
        .select({ id: personas.id, name: personas.name, role: personas.role, industry: personas.industry, companySize: personas.companySize })
        .from(personas)
        .where(eq(personas.tenantDomain, tenantDomain));
      campaignPersonas = rows.filter((p) => personaIds.includes(p.id));
    }

    const filter = campaign.targetingFilter ?? undefined;

    await Promise.all(
      importedProspects.map(async (prospect) => {
        const attrs = {
          companyName: prospect.companyName,
          ...effectiveScoringFacts(prospect),
          email: prospect.email,
          linkedinUrl: prospect.linkedinUrl,
        };
        const scored = scoreProspectAgainstAll(campaignPersonas, filter, attrs);
        const breakdown = scored.matchedPersonaName
          ? { ...scored.breakdown, matchedPersonaName: scored.matchedPersonaName }
          : scored.breakdown;
        await db
          .update(prospects)
          .set({ icpScore: scored.score, scoreBreakdown: breakdown, updatedAt: new Date() })
          .where(eq(prospects.id, prospect.id));
      }),
    );
  } catch (err) {
    console.error("[sales-outreach:scoreAndUpdateImportedProspects]", err);
  }
}

/**
 * Sales Outreach routes (Phase 0 — foundation).
 *
 * Ships the readiness check (is this tenant + seller ready to run outreach?)
 * and the per-tenant circuit-breaker / cap settings. Prospecting, composing,
 * and cadence land in later phases. See docs/sales-outreach-campaign-plan.md.
 */

// Conservative defaults a tenant gets before any are saved (mirrors the schema
// table defaults so the UI shows real numbers before the first save).
const DEFAULT_SETTINGS = {
  globalPause: false,
  masterDailyCap: 100,
  emailDailyCap: 50,
  emailWeeklyCap: 200,
  linkedinDailyCap: 15,
  linkedinWeeklyCap: 50,
  weeklyPerDomainCap: 3,
  minReplyRateFloor: 0,
  defaultVoiceProfileId: null as string | null,
};

// Numeric cap fields, with sane bounds so config can't disable the breakers.
const NUMERIC_CAPS: { key: keyof typeof DEFAULT_SETTINGS; min: number; max: number }[] = [
  { key: "masterDailyCap", min: 0, max: 1000 },
  { key: "emailDailyCap", min: 0, max: 1000 },
  { key: "emailWeeklyCap", min: 0, max: 5000 },
  { key: "linkedinDailyCap", min: 0, max: 100 },
  { key: "linkedinWeeklyCap", min: 0, max: 500 },
  { key: "weeklyPerDomainCap", min: 0, max: 100 },
];

export function registerSalesOutreachRoutes(app: Express) {
  registerOutreachContextRoutes(app);
  registerOutreachCollateralRoutes(app);
  registerCampaignClassificationRoutes(app);
  registerOutreachWorkspaceRoutes(app);
  registerEmailThreadRoutes(app);
  registerOutreachDraftBatchRoutes(app);
  registerRoughContactImportRoutes(app);
  registerApolloRevealRoutes(app);
  registerOutreachCampaignMoveRoutes(app);
  // Readiness — informational, ungated (matches /api/marketing/context-readiness).
  app.get("/api/sales-outreach/readiness", async (req, res) => {
    try {
      const ctx = await getRequestContext(req);
      const report = await assessSalesOutreachReadiness(
        ctx.tenantDomain,
        ctx.userId,
        ctx.marketId,
        ctx.isDefaultMarket,
      );
      res.json(report);
    } catch (err: any) {
      console.error("[sales-outreach-readiness]", err);
      res.status(500).json({ error: err.message || "Failed to assess sales outreach readiness" });
    }
  });

  // Circuit-breaker / cap settings for the tenant.
  app.get("/api/sales-outreach/settings", async (req, res) => {
    try {
      const ctx = await getRequestContext(req);
      const [row] = await db
        .select()
        .from(outreachSettings)
        .where(eq(outreachSettings.tenantDomain, ctx.tenantDomain));
      res.json(row ?? { tenantDomain: ctx.tenantDomain, ...DEFAULT_SETTINGS });
    } catch (err: any) {
      console.error("[sales-outreach-settings:get]", err);
      res.status(500).json({ error: err.message || "Failed to load outreach settings" });
    }
  });

  app.put("/api/sales-outreach/settings", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const body = req.body ?? {};

      const update: Partial<InsertOutreachSettings> = { tenantDomain: ctx.tenantDomain };
      if (typeof body.globalPause === "boolean") update.globalPause = body.globalPause;
      for (const { key, min, max } of NUMERIC_CAPS) {
        const v = body[key];
        if (typeof v === "number" && Number.isFinite(v)) {
          update[key] = Math.min(max, Math.max(min, Math.round(v))) as never;
        }
      }
      if (typeof body.minReplyRateFloor === "number" && Number.isFinite(body.minReplyRateFloor)) {
        update.minReplyRateFloor = Math.min(1, Math.max(0, body.minReplyRateFloor));
      }
      if (typeof body.defaultVoiceProfileId === "string" || body.defaultVoiceProfileId === null) {
        update.defaultVoiceProfileId = body.defaultVoiceProfileId;
      }

      const [saved] = await db
        .insert(outreachSettings)
        .values({ ...DEFAULT_SETTINGS, ...update, tenantDomain: ctx.tenantDomain, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: outreachSettings.tenantDomain,
          set: { ...update, updatedAt: new Date() },
        })
        .returning();
      res.json(saved);
    } catch (err: any) {
      console.error("[sales-outreach-settings:put]", err);
      res.status(500).json({ error: err.message || "Failed to save outreach settings" });
    }
  });

  // ── Campaigns ──────────────────────────────────────────────────────────────

  // Create a campaign from the onboarding interview brief. The interview wizard
  // (UI) collects answers; this persists the campaign + a default cadence.
  app.post("/api/sales-outreach/campaigns", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const body = req.body ?? {};
      const name = String(body.name ?? "").trim();
      if (!name) return res.status(400).json({ error: "Campaign name is required" });

      // Default to the creator's personal voice profile so drafts sound like them.
      let voiceProfileId = body.voiceProfileId ?? null;
      if (!voiceProfileId) {
        const personal = await getPersonalVoiceProfile(ctx.userId);
        voiceProfileId = personal?.id ?? null;
      }

      const result = await createCampaignFromInterview({
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId,
        createdBy: ctx.userId,
        name,
        answers: body.answers ?? {},
        productId: body.productId ?? null,
        targetPersonaIds: Array.isArray(body.targetPersonaIds) ? body.targetPersonaIds : null,
        conferenceId: body.conferenceId ?? null,
        eventDate: body.eventDate ? new Date(body.eventDate) : null,
        voiceProfileId,
      });
      res.status(201).json(result);
    } catch (err: any) {
      console.error("[sales-outreach-campaigns:create]", err);
      res.status(500).json({ error: err.message || "Failed to create campaign" });
    }
  });

  app.get("/api/sales-outreach/campaigns", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      // Allow an explicit status filter (e.g. ?status=archived) — otherwise hide
      // archived and soft-deleted campaigns from the default list.
      const statusFilter = typeof req.query.status === "string" ? req.query.status : null;
      const whereClause = statusFilter
        ? and(eq(outreachCampaigns.tenantDomain, ctx.tenantDomain), eq(outreachCampaigns.status, statusFilter))
        : and(
            eq(outreachCampaigns.tenantDomain, ctx.tenantDomain),
            notInArray(outreachCampaigns.status, ["archived", "deleted"]),
          );
      const rows = await db
        .select()
        .from(outreachCampaigns)
        .where(whereClause)
        .orderBy(desc(outreachCampaigns.updatedAt));
      res.json(rows);
    } catch (err: any) {
      console.error("[sales-outreach-campaigns:list]", err);
      res.status(500).json({ error: err.message || "Failed to list campaigns" });
    }
  });

  app.get("/api/sales-outreach/campaigns/:id", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      res.json(campaign);
    } catch (err: any) {
      console.error("[sales-outreach-campaigns:get]", err);
      res.status(500).json({ error: err.message || "Failed to load campaign" });
    }
  });

  const patchCampaignSchema = z.object({
    name: z.string().min(1).max(200).optional(),
    goalType: z.enum(["meeting", "event_invite", "intro", "nurture"]).optional(),
    salesGoal: z.string().max(1000).nullable().optional(),
    productId: z.string().uuid().nullable().optional(),
    conferenceId: z.string().nullable().optional(),
    marketingCampaignId: z.string().max(100).nullable().optional(),
    targetPersonaIds: z.array(z.string()).nullable().optional(),
    channels: z.array(z.enum(["email", "linkedin"])).nullable().optional(),
    status: z.enum(["draft", "active", "paused", "completed", "archived", "deleted"]).optional(),
    targetingFilter: z.object({
      geographies: z.array(z.string()).optional(),
      industries: z.array(z.string()).optional(),
      segments: z.array(z.string()).optional(),
      namedAccounts: z.array(z.string()).optional(),
      targetRoles: z.array(z.string()).optional(),
    }).optional(),
    eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    // Standing notes applied to every draft in this campaign.
    draftingNotes: z.string().max(6000).nullable().optional(),
    // Wording the composer uses; merged into the saved interview answers.
    interview: z.object({
      goal: z.string().max(1000).optional(),
      message: z.string().max(4000).optional(),
      callToAction: z.string().max(1000).optional(),
      notes: z.string().max(8000).optional(),
    }).optional(),
  });

  // Update editable campaign fields (goal, targeting, name, etc.).
  // Scoped to the active tenant; only admins or the campaign creator may edit.
  app.patch("/api/sales-outreach/campaigns/:id", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });

      // Only the campaign creator or an admin may edit.
      const isAdmin = ctx.userRole === "Domain Admin" || ctx.userRole === "Global Admin";
      if (!isAdmin && campaign.createdBy !== ctx.userId) {
        return res.status(403).json({ error: "Only the campaign owner or an admin can edit this campaign." });
      }

      const parsed = patchCampaignSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid request body", details: parsed.error.flatten() });
      }
      const body = parsed.data;

      const update: Record<string, unknown> = { updatedAt: new Date() };
      if (body.name !== undefined) update.name = body.name.trim();
      if (body.goalType !== undefined) update.goalType = body.goalType;
      if (body.salesGoal !== undefined) update.salesGoal = body.salesGoal?.trim() || null;
      if (body.productId !== undefined) update.productId = body.productId;
      if (body.conferenceId !== undefined) update.conferenceId = body.conferenceId;
      if (body.marketingCampaignId !== undefined) {
        if (body.marketingCampaignId) {
          const [linked] = await db.select({ id: marketingCampaigns.id }).from(marketingCampaigns).where(and(
            eq(marketingCampaigns.id, body.marketingCampaignId),
            eq(marketingCampaigns.tenantDomain, ctx.tenantDomain),
            notInArray(marketingCampaigns.status, ["deleted"]),
          ));
          if (!linked) return res.status(400).json({ error: "That marketing campaign was not found." });
        }
        update.marketingCampaignId = body.marketingCampaignId || null;
      }
      if (body.targetPersonaIds !== undefined) update.targetPersonaIds = body.targetPersonaIds;
      if (body.channels !== undefined) {
        update.channels = body.channels && body.channels.length > 0 ? body.channels : null;
      }
      if (body.status !== undefined) update.status = body.status;
      if (body.targetingFilter !== undefined) {
        update.targetingFilter = body.targetingFilter;
      }
      if (body.eventDate !== undefined) update.eventDate = body.eventDate ? new Date(body.eventDate) : null;
      if (body.draftingNotes !== undefined) update.draftingNotes = body.draftingNotes?.trim() || null;
      if (body.interview !== undefined) {
        const changes = Object.fromEntries(Object.entries(body.interview).map(([k, v]) => [k, v?.trim() || undefined]));
        update.interview = { ...(campaign.interview ?? {}), ...changes };
      }

      const [updated] = await db
        .update(outreachCampaigns)
        .set(update)
        .where(eq(outreachCampaigns.id, campaign.id))
        .returning();
      res.json(updated);
    } catch (err: any) {
      console.error("[sales-outreach-campaigns:patch]", err);
      res.status(500).json({ error: err.message || "Failed to update campaign" });
    }
  });

  // Soft-delete a campaign (sets status = 'deleted'). Only the creator or an admin.
  app.delete("/api/sales-outreach/campaigns/:id", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });

      const isAdmin = ctx.userRole === "Domain Admin" || ctx.userRole === "Global Admin";
      if (!isAdmin && campaign.createdBy !== ctx.userId) {
        return res.status(403).json({ error: "Only the campaign owner or an admin can delete this campaign." });
      }

      await db
        .update(outreachCampaigns)
        .set({ status: "deleted", updatedAt: new Date() })
        .where(eq(outreachCampaigns.id, campaign.id));
      res.json({ ok: true });
    } catch (err: any) {
      console.error("[sales-outreach-campaigns:delete]", err);
      res.status(500).json({ error: err.message || "Failed to delete campaign" });
    }
  });

  // ── Prospects ──────────────────────────────────────────────────────────────

  app.get("/api/sales-outreach/campaigns/:id/prospects", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const rows = await listCampaignProspects(campaign.id, req.query.removed === "true");
      rows.sort((a, b) => (b.icpScore ?? -1) - (a.icpScore ?? -1));
      const recent = rows.length ? await db.selectDistinctOn([externalOutreachActivities.contactId], {
        contactId: externalOutreachActivities.contactId, direction: externalOutreachActivities.direction,
        outcome: externalOutreachActivities.outcome, occurredAt: externalOutreachActivities.occurredAt,
      }).from(externalOutreachActivities).where(and(eq(externalOutreachActivities.tenantDomain, ctx.tenantDomain),
        inArray(externalOutreachActivities.contactId, rows.map(r => r.contactId))))
        .orderBy(externalOutreachActivities.contactId, desc(externalOutreachActivities.occurredAt), desc(externalOutreachActivities.id)) : [];
      const summaries = new Map(recent.map(({ contactId, ...summary }) => [contactId, summary]));
      const meetings = campaign.conferenceId && rows.length
        ? await campaignDirectoryMeetings(ctx.tenantDomain, campaign.id, campaign.conferenceId) : null;
      res.json(rows.map(row => ({
        ...row, externalActivitySummary: summaries.get(row.contactId) ?? null,
        meetingTimezone: meetings?.byPerson.get(row.id)?.timezone ?? meetings?.timezone ?? null,
        calendarInvitation: meetings?.byPerson.has(row.id) ? { status: meetings.byPerson.get(row.id)!.status } : null,
      })));
    } catch (err: any) {
      console.error("[sales-outreach-prospects:list]", err);
      res.status(500).json({ error: err.message || "Failed to list prospects" });
    }
  });

  // Tenant-wide list of outreach drafts awaiting approval — powers the
  // cross-area "Needs your attention" inbox. Per-prospect approval still
  // happens on the campaign page; this is just the roll-up.
  app.get("/api/sales-outreach/pending-approvals", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const rows = await db
        .select({
          id: outreachTouches.id,
          prospectId: outreachTouches.prospectId,
          campaignId: outreachTouches.campaignId,
          channel: outreachTouches.channel,
          stepNumber: outreachTouches.stepNumber,
          subject: outreachTouches.subject,
          // outreach_touches has no created_at column; generatedAt is the
          // creation timestamp. Expose it as createdAt for the client.
          createdAt: outreachTouches.generatedAt,
          prospectFirstName: marketingContacts.firstName,
          prospectLastName: marketingContacts.lastName,
          prospectEmail: marketingContacts.email,
          companyName: marketingContacts.company,
          campaignName: outreachCampaigns.name,
        })
        .from(outreachTouches)
        .leftJoin(prospects, eq(prospects.id, outreachTouches.prospectId))
        .leftJoin(marketingContacts, eq(marketingContacts.id, prospects.contactId))
        .leftJoin(outreachCampaigns, eq(outreachCampaigns.id, outreachTouches.campaignId))
        .where(and(
          eq(outreachTouches.tenantDomain, ctx.tenantDomain),
          eq(outreachTouches.status, "draft_pending_approval"),
        ))
        .orderBy(desc(outreachTouches.generatedAt))
        .limit(50);
      res.json(rows.map(({ prospectFirstName, prospectLastName, prospectEmail, ...r }) => ({
        ...r,
        prospectName: [prospectFirstName, prospectLastName].filter(Boolean).join(" ") || prospectEmail || "",
      })));
    } catch (err: any) {
      console.error("[sales-outreach:pending-approvals]", err);
      res.status(500).json({ error: err.message || "Failed to list pending approvals" });
    }
  });

  // Add a prospect to a campaign (manual entry; HubSpot/LinkedIn import lands later).
  app.post("/api/sales-outreach/campaigns/:id/prospects", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });

      const body = req.body ?? {};
      const metadata = newProspectMetadata(body);
      if (Object.keys(metadata).length && !["Analyst", "Domain Admin", "Global Admin"].includes(ctx.userRole)) {
        return res.status(403).json({ error: "Your role cannot classify campaign contacts." });
      }
      if (campaign.marketId && campaign.marketId !== ctx.marketId) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      const parsedPerson = z.object({
        name: z.string().trim().max(300).optional().default(""),
        email: z.string().trim().toLowerCase().max(320).optional().default(""),
        title: z.string().trim().max(300).nullish(),
        companyName: z.string().trim().max(300).nullish(),
        linkedinUrl: z.string().trim().max(2000).nullish(),
      }).safeParse(body);
      if (!parsedPerson.success) return res.status(400).json({ error: "Invalid prospect contact details" });
      const person = parsedPerson.data;
      if (!person.name && !person.email) return res.status(400).json({ error: "Enter a name or email address" });
      if (person.email && !z.string().email().safeParse(person.email).success) {
        return res.status(400).json({ error: "Enter a valid email address" });
      }

      // Single contact table: find-or-create the person, then add membership.
      const { contactId } = await ensureContactForPerson(ctx.tenantDomain, {
        ...person,
        email: person.email || null,
        hubspotContactId: body.hubspotContactId ?? null,
        hubspotCompanyId: body.hubspotCompanyId ?? null,
      }, "sales_manual");
      const { membershipId, created } = await addCampaignMembership({
        campaignId: campaign.id,
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId || null,
        contactId,
        source: body.source ?? "manual",
        ownerUserId: body.ownerUserId ?? ctx.userId,
        status: "new",
        ...metadata,
        signals: metadata.signals ? { ...body.signals, ...metadata.signals } : body.signals ?? null,
      });
      // Repeated add of the same person returns the existing membership (200).
      res.status(created ? 201 : 200).json(await getProspectWithContact(membershipId));
    } catch (err: any) {
      console.error("[sales-outreach-prospects:create]", err);
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.issues.map(issue => issue.message).join("; ") });
      res.status(500).json({ error: err.message || "Failed to add prospect" });
    }
  });

  // Edit a prospect's contact details (name, title, company, email, linkedinUrl).
  // Only fills/corrects fields — does not change status, score, or dossier.
  app.patch("/api/sales-outreach/prospects/:id", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);

      const prospect = await getProspectWithContact(req.params.id);
      if (!prospect || prospect.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }

      const body = req.body ?? {};

      // Name: explicit firstName/lastName (the shared contact editor sends
      // these) win over the single display `name`, which the server can only
      // split heuristically. With name parts, a person needs a name, email or
      // LinkedIn (Marketing's rule); the legacy `name` path still needs a name.
      const hasNameParts = body.firstName !== undefined || body.lastName !== undefined;
      const namePart = (value: unknown, fallback: string | null | undefined) =>
        value === undefined ? (fallback ?? null) : (typeof value === "string" && value.trim() ? value.trim().slice(0, 150) : null);
      const firstName = hasNameParts ? namePart(body.firstName, prospect.firstName) : undefined;
      const lastName = hasNameParts ? namePart(body.lastName, prospect.lastName) : undefined;
      const rawName = hasNameParts
        ? [firstName, lastName].filter(Boolean).join(" ")
        : body.name !== undefined ? String(body.name).trim() : prospect.name;
      if (!hasNameParts && !rawName) return res.status(400).json({ error: "Prospect name is required" });

      // email: validate format when a non-empty value is provided
      let email = prospect.email;
      if (body.email !== undefined) {
        const rawEmail = typeof body.email === "string" ? body.email.trim() : "";
        if (!rawEmail) {
          email = null;
        } else {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
            return res.status(400).json({ error: "Invalid email address" });
          }
          email = rawEmail;
        }
      }

      // linkedinUrl: validate format when a non-empty value is provided
      let linkedinUrl = prospect.linkedinUrl;
      if (body.linkedinUrl !== undefined) {
        const rawLi = typeof body.linkedinUrl === "string" ? body.linkedinUrl.trim() : "";
        if (!rawLi) {
          linkedinUrl = null;
        } else {
          if (!isValidLinkedInProfileUrl(rawLi)) {
            return res.status(400).json({ error: "LinkedIn URL must be a valid linkedin.com/in/… profile link" });
          }
          linkedinUrl = rawLi;
        }
      }

      if (hasNameParts && !rawName && !email && !linkedinUrl) {
        return res.status(400).json({ error: "Add a name, email, or LinkedIn profile for this contact" });
      }

      // Person fields live on the shared marketing contact now.
      const patch: Parameters<typeof updateContactPersonFields>[1] = hasNameParts
        ? { firstName, lastName, email, linkedinUrl }
        : { name: rawName, email, linkedinUrl };
      if (body.title !== undefined) {
        patch.title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : null;
      }
      if (body.companyName !== undefined) {
        patch.companyName = typeof body.companyName === "string" && body.companyName.trim() ? body.companyName.trim() : null;
      }
      const hasCampaignSettings = ["classification", "messagingGroup", "familiarity"].some(key => body[key] !== undefined);
      if (hasCampaignSettings) {
        if (!["Analyst", "Domain Admin", "Global Admin"].includes(ctx.userRole)) return res.status(403).json({ error: "Your role cannot edit campaign contacts." });
        await editCampaignContact(ctx.tenantDomain, ctx.marketId, prospect.id, patch, body, await contactChangeActor(ctx.userId));
      } else {
        await db.transaction(async tx => {
          await setContactChangeActor(tx, await contactChangeActor(ctx.userId));
          await updateContactPersonFields(prospect.contactId, patch, tx);
        });
      }
      res.json(await getProspectWithContact(prospect.id));
    } catch (err: any) {
      console.error("[sales-outreach-prospects:patch]", err);
      if (err instanceof ClassificationError) return res.status(err.status).json({ error: err.message });
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.issues.map(issue => issue.message).join("; ") });
      res.status(500).json({ error: err.message || "Failed to update prospect" });
    }
  });

  // Which discovery backends are available (web is free; Sales Navigator is
  // gated on the LinkedIn MCP). Informational — drives the discovery UI.
  app.get("/api/sales-outreach/discovery/status", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      res.json({ backends: getDiscoveryBackends() });
    } catch (err: any) {
      console.error("[sales-outreach-discovery:status]", err);
      res.status(500).json({ error: err.message || "Failed to read discovery status" });
    }
  });

  // Outbound discovery: find net-new ICP-matching prospects from public sources.
  // Returns scored, deduped candidates for review — nothing is imported here.
  // Metered (AI web search). The seller imports selected candidates separately.
  app.post("/api/sales-outreach/campaigns/:id/discover", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const company = z.string().trim().max(200).optional().safeParse(req.body?.company);
      if (!company.success) return res.status(400).json({ error: "Company must be a name or domain up to 200 characters" });
      const requestText = z.string().trim().max(500).optional().safeParse(req.body?.request);
      if (!requestText.success) return res.status(400).json({ error: "Keep the description under 500 characters" });
      if (!(await guardManualAction(req, res, "discoverProspects"))) return;

      const body = req.body ?? {};
      // Plain-language request ("PE portfolio operations leaders in New York")
      // → one-off search criteria. Never written to the campaign's targeting.
      let interpretedRequest: ParsedProspectRequest | undefined;
      if (requestText.data) {
        try {
          interpretedRequest = await parseProspectRequest(ctx.tenantDomain, requestText.data);
        } catch (err) {
          if (err instanceof ProspectRequestError) return res.status(err.status).json({ error: err.message });
          throw err;
        }
      }
      const result = await discoverProspects(ctx.tenantDomain, campaign.id, {
        backend: ["salesnav", "apollo", "web"].includes(body.backend) ? body.backend : undefined,
        limit: body.limit,
        company: company.data || undefined,
        criteria: interpretedRequest ? parsedRequestToCriteria(interpretedRequest) : undefined,
      });

      if (result.provider && result.model) {
        await logAiUsage(
          { tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, userId: ctx.userId },
          "discoverProspects",
          result.provider,
          result.model,
          { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens },
          undefined,
          { searchCount: result.searchCount, backend: result.backend },
        );
      }
      const restrictedCompany = company.data || interpretedRequest?.company || undefined;
      res.json({
        ...result,
        interpretedRequest: interpretedRequest ?? null,
        apolloPreviews: result.apolloPreviews?.length
          ? signApolloPreviews(result.apolloPreviews, {
              tenantDomain: ctx.tenantDomain, campaignId: campaign.id, userId: ctx.userId,
            }, restrictedCompany, process.env.SESSION_SECRET ?? "")
          : [],
      });
    } catch (err: any) {
      console.error("[sales-outreach-discovery:search]", err);
      res.status(500).json({ error: err.message || "Failed to discover prospects" });
    }
  });

  // Import selected discovered candidates as prospects (manual gate — the seller
  // reviews ICP fit first). Each lands as a `new` prospect for research.
  app.post("/api/sales-outreach/campaigns/:id/discover/import", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      if (!["Analyst", "Domain Admin", "Global Admin"].includes(ctx.userRole)) return res.status(403).json({ error: "Your role cannot import campaign contacts." });
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign || (campaign.marketId && campaign.marketId !== ctx.marketId)) return res.status(404).json({ error: "Campaign not found" });

      const raw = req.body?.candidates;
      if (!Array.isArray(raw) || raw.length === 0) {
        return res.status(400).json({ error: "No candidates to import" });
      }
      // Only accept the candidate fields we control; never trust client status/score.
      // Sanitize URL fields to http/https only — they are persisted and rendered as links.
      function safeImportUrl(v: unknown): string | null {
        if (typeof v !== "string" || !v.trim()) return null;
        try {
          const u = new URL(v.trim());
          return u.protocol === "http:" || u.protocol === "https:" ? v.trim() : null;
        } catch { return null; }
      }
      const candidates: DiscoveryCandidate[] = raw
        .filter((c: any) => c && typeof c.name === "string" && c.name.trim())
        .map((c: any) => ({
          name: String(c.name).trim(),
          title: c.title ?? null,
          companyName: c.companyName ?? null,
          email: c.email ?? null,
          linkedinUrl: safeImportUrl(c.linkedinUrl),
          geography: c.geography ?? null,
          industry: c.industry ?? null,
          segment: c.segment ?? null,
          sourceUrl: safeImportUrl(c.sourceUrl),
          source: c.source === "salesnav" ? "salesnav" : c.source === "apollo" ? "apollo" : "web",
          confidence: c.confidence === "verified" ? "verified" : c.confidence === "reconfirm" ? "reconfirm" : null,
        }));
      if (candidates.length === 0) {
        return res.status(400).json({ error: "No valid candidates to import" });
      }

      const result = await importDiscoveredProspects(ctx.tenantDomain, campaign.id, candidates, {
        ownerUserId: ctx.userId,
        marketId: ctx.marketId || null,
        metadata: req.body,
      });
      res.status(201).json({ imported: result.imported.length, skipped: result.skipped, prospects: result.imported });
    } catch (err: any) {
      console.error("[sales-outreach-discovery:import]", err);
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.issues.map(issue => issue.message).join("; ") });
      res.status(500).json({ error: err.message || "Failed to import prospects" });
    }
  });

  // Read-only prospect dossier — accessible to marketing users viewing a linked contact.
  //
  // Authorization: requires the marketingContacts feature (same gate as the contacts list),
  // AND the requested prospect must be linked to at least one marketing contact in this
  // tenant (via marketing_contacts.source_prospect_id). This prevents arbitrary prospect
  // ID enumeration by users who happen to be authenticated in the same tenant.
  app.get("/api/sales-outreach/prospects/:id", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "marketingContacts"))) return;
      const ctx = await getRequestContext(req);

      // Single contact table: every membership is linked to a marketing
      // contact by construction, so tenant scoping is the only gate needed.
      const p = await getProspectWithContact(req.params.id);
      if (!p || p.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }
      res.json({
        id: p.id,
        name: p.name,
        title: p.title,
        companyName: p.companyName,
        email: p.email,
        linkedinUrl: p.linkedinUrl,
        icpScore: p.icpScore,
        scoreBreakdown: p.scoreBreakdown,
        status: p.status,
        disqualifiedReason: p.disqualifiedReason,
        researchDossier: p.researchDossier,
        signals: p.signals,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      });
    } catch (err: any) {
      console.error("[sales-outreach] GET prospect/:id failed:", err.message);
      res.status(500).json({ error: "Failed to load prospect" });
    }
  });

  // Tracked-company match + freshness for the optional "Include company
  // intelligence" compose control. Read-only and unmetered; tenant + market
  // scoped through the campaign. `company: null` when nothing matches.
  app.get("/api/sales-outreach/prospects/:id/company-intel", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "outreachComposer"))) return;
      const ctx = await getRequestContext(req);
      const p = await getProspectWithContact(req.params.id);
      if (!p || p.tenantDomain !== ctx.tenantDomain) return res.status(404).json({ error: "Prospect not found" });
      const { campaign } = await outreachContextPerson(ctx.tenantDomain, p.id, ctx.marketId);
      const intel = await loadProspectCompanyIntel(ctx.tenantDomain, p, campaign.marketId || ctx.marketId, ctx.isDefaultMarket);
      if (!intel) return res.json({ company: null });
      const { summary: _summary, ...company } = intel;
      res.json({ company: { ...company, freshAt: company.freshAt?.toISOString() ?? null, hasSummary: !!_summary.trim() } });
    } catch (err: any) {
      if (err instanceof OutreachContextError) return res.status(err.status).json({ error: err.message, code: err.code });
      console.error("[sales-outreach] GET company-intel failed:", err.message);
      res.status(500).json({ error: "Failed to load company intelligence" });
    }
  });

  // Research + ICP-score a prospect (AI dossier). Metered.
  app.post("/api/sales-outreach/prospects/:id/research", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "prospectResearch"))) return;
      const ctx = await getRequestContext(req);

      // Validate ownership before metering for cleaner audit logs.
      const prospect = await getProspectWithContact(req.params.id);
      if (!prospect || prospect.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }
      if (!(await guardManualAction(req, res, "generateProspectDossier"))) return;

      // Best-effort contact enrichment as part of research: backfill a missing
      // LinkedIn URL / email (Apollo first, then web) so the dossier + scoring
      // use them. It still reserves the metered `enrichProspectContact` slot so
      // the Apollo/AI cost is gated + tracked against the plan — but when that
      // quota is exhausted we skip enrichment silently and research proceeds.
      try {
        const tenant = await storage.getTenantByDomain(ctx.tenantDomain);
        const plan = tenant?.plan ?? "free";
        const reservation = await reserveManualAction(ctx.tenantDomain, plan, "enrichProspectContact", ctx.userId);
        if (reservation.ok) {
          try {
            const enr = await enrichProspectContact(ctx.tenantDomain, req.params.id);
            reservation.commit(true); // external calls ran — count it
            if (enr.provider && enr.model) {
              await logAiUsage(
                { tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, userId: ctx.userId },
                "enrichProspectContact",
                enr.provider,
                enr.model,
                { input_tokens: enr.usage?.inputTokens, output_tokens: enr.usage?.outputTokens },
                undefined,
                { searchCount: enr.searchCount, found: enr.found, sources: enr.sources, viaResearch: true },
              );
            }
          } catch {
            // Nothing missing, no source configured, or a provider hiccup: no
            // billable work happened — release the reserved slot.
            reservation.commit(false);
          }
        }
      } catch {
        // Never block research on enrichment plumbing.
      }

      const result = await researchProspect(ctx.tenantDomain, req.params.id, {
        isDefaultMarket: ctx.isDefaultMarket,
      });
      await logAiUsage(
        { tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, userId: ctx.userId },
        "generateProspectDossier",
        result.provider,
        result.model,
        { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens },
      );
      res.json(result);
    } catch (err: any) {
      console.error("[sales-outreach-prospects:research]", err);
      res.status(500).json({ error: err.message || "Failed to research prospect" });
    }
  });

  // Enrich a prospect's missing contact details (LinkedIn URL and/or email)
  // from the public web. Only fills blanks; metered. Returns what was found so
  // the UI can light up the LinkedIn deep-link / paste flow.
  app.post("/api/sales-outreach/prospects/:id/enrich", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "prospectResearch"))) return;
      const ctx = await getRequestContext(req);

      const prospect = await getProspectWithContact(req.params.id);
      if (!prospect || prospect.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }
      if (prospect.linkedinUrl && prospect.email) {
        return res.status(409).json({ error: "This prospect already has a LinkedIn profile and an email.", code: "nothing_missing" });
      }
      if (!(await guardManualAction(req, res, "enrichProspectContact"))) return;

      const result = await enrichProspectContact(ctx.tenantDomain, req.params.id);
      // Only the web-search path consumes AI tokens; Apollo is a direct API call.
      if (result.provider && result.model) {
        await logAiUsage(
          { tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, userId: ctx.userId },
          "enrichProspectContact",
          result.provider,
          result.model,
          { input_tokens: result.usage?.inputTokens, output_tokens: result.usage?.outputTokens },
          undefined,
          { searchCount: result.searchCount, found: result.found, sources: result.sources },
        );
      }
      res.json({ prospect: result.prospect, found: result.found, sources: result.sources, notes: result.notes });
    } catch (err: any) {
      if (err instanceof EnrichError) {
        const status = err.code === "source_unavailable" ? 503 : err.code === "nothing_missing" ? 409 : 404;
        return res.status(status).json({ error: err.message, code: err.code });
      }
      console.error("[sales-outreach:enrich]", err);
      res.status(500).json({ error: err.message || "Failed to enrich prospect" });
    }
  });

  // ── Composing & touches ──────────────────────────────────────────────────

  // Compose a draft touch (email or LinkedIn) for a prospect. Metered + scanned.
  app.post("/api/sales-outreach/prospects/:id/compose", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "outreachComposer"))) return;
      const ctx = await getRequestContext(req);

      const prospect = await getProspectWithContact(req.params.id);
      if (!prospect || prospect.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }
      const clarification = z.string().trim().max(6000).optional().safeParse(req.body?.additionalContext);
      if (!clarification.success) return res.status(400).json({ error: "Clarification must be text up to 6000 characters" });
      await outreachContextPerson(ctx.tenantDomain, prospect.id, ctx.marketId);
      const contextFingerprint = z.string().regex(/^[a-f0-9]{64}$/).optional().parse(req.body?.contextFingerprint);
      if (!(await guardManualAction(req, res, "generateOutreachDraft"))) return;

      const channel: OutreachChannel | undefined =
        req.body?.channel === "linkedin" || req.body?.channel === "email" ? req.body.channel : undefined;
      const stepNumber = Number.isInteger(req.body?.stepNumber) ? req.body.stepNumber : undefined;
      const linkedinFormat = isLinkedInFormat(req.body?.linkedinFormat) ? req.body.linkedinFormat : undefined;
      const intent = isOutreachIntent(req.body?.intent) ? req.body.intent : undefined;
      // Which collateral-pack item to feature: "auto" (default), "none" or an item id.
      const collateral = z.string().trim().min(1).max(100).optional().parse(req.body?.collateral);
      const includeCompanyIntel = z.boolean().optional().parse(req.body?.includeCompanyIntel) === true;
      const companyIntelFingerprint = z.string().regex(/^[a-f0-9]{64}$/).optional().parse(req.body?.companyIntelFingerprint);

      const result = await composeTouch(ctx.tenantDomain, req.params.id, {
        userId: ctx.userId,
        contextFingerprint,
        channel,
        stepNumber,
        linkedinFormat,
        intent,
        additionalContext: clarification.data,
        isDefaultMarket: ctx.isDefaultMarket,
        collateral,
        publicBaseUrl: requestPublicBaseUrl(req),
        includeCompanyIntel,
        companyIntelFingerprint,
        marketId: ctx.marketId,
      });
      await logAiUsage(
        { tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, userId: ctx.userId },
        "generateOutreachDraft",
        result.provider,
        result.model,
        { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens },
      );
      // "Use this for everyone in this campaign": keep the answer as a standing
      // drafting note so the next person's draft doesn't ask again.
      let rememberedContext = false;
      if (req.body?.rememberContext === true && clarification.data) {
        rememberedContext = await appendCampaignDraftingNote(ctx.tenantDomain, prospect.campaignId, clarification.data);
      }
      res.status(201).json({ ...result, rememberedContext });
    } catch (err: any) {
      if (err instanceof OutreachComposeError) {
        return res.status(422).json({ error: err.message, code: err.code, questions: err.questions });
      }
      if (err instanceof MeetingError) return res.status(err.status).json({ error: err.message });
      if (err instanceof OutreachContextError) return res.status(err.status).json({ error: err.message, code: err.code });
      if (err instanceof z.ZodError) return res.status(400).json({ error: "Invalid composition context." });
      console.error("[sales-outreach:compose]", err);
      res.status(500).json({ error: err.message || "Failed to compose draft" });
    }
  });

  app.get("/api/sales-outreach/prospects/:id/touches", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const [prospect] = await db.select().from(prospects).where(eq(prospects.id, req.params.id));
      if (!prospect || prospect.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }
      const rows = await db
        .select()
        .from(outreachTouches) /* membership id unchanged */
        .where(eq(outreachTouches.prospectId, prospect.id))
        .orderBy(outreachTouches.stepNumber);
      res.json(rows);
    } catch (err: any) {
      console.error("[sales-outreach:touches]", err);
      res.status(500).json({ error: err.message || "Failed to list touches" });
    }
  });

  // Edit a draft (subject/body) and re-run the compliance scan.
  app.patch("/api/sales-outreach/touches/:id", async (req, res) => {
    try {
      const ctx = await getRequestContext(req);
      const [touch] = await db.select().from(outreachTouches).where(eq(outreachTouches.id, req.params.id));
      if (!touch || touch.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Touch not found" });
      }
      if (touch.status !== "draft_pending_approval") {
        return res.status(409).json({ error: "Only pending drafts can be edited." });
      }

      const subject = typeof req.body?.subject === "string" ? req.body.subject : touch.subject;
      const body = typeof req.body?.body === "string" ? req.body.body : touch.body;
      assertOutreachDraftContent(body ?? "", subject);

      const prospect = await getProspectWithContact(touch.prospectId);
      const cc = await loadComplianceContext(ctx.tenantDomain, touch.voiceProfileId);
      // Same checks as when the draft was written, including the collateral link.
      const compliance = withAdvisory(scanCompliance({
        channel: touch.channel as OutreachChannel,
        subject,
        body: body ?? "",
        recipientEmail: prospect?.email,
        suppressedEmails: cc.suppressedEmails,
        ownDomains: cc.ownDomains,
        forbiddenPhrases: cc.forbidden,
      }), await collateralLinkAdvisory(touch, body ?? "", requestPublicBaseUrl(req)));

      const [updated] = await db
        .update(outreachTouches)
        .set({ subject, body, complianceFlags: compliance })
        .where(eq(outreachTouches.id, touch.id))
        .returning();
      res.json({ touch: updated, compliance });
    } catch (err: any) {
      if (err instanceof OutreachComposeError) return res.status(422).json({ error: err.message, code: err.code, questions: err.questions });
      console.error("[sales-outreach:touch-edit]", err);
      res.status(500).json({ error: err.message || "Failed to update draft" });
    }
  });

  // Sharpen a touch draft — remove AI-slop patterns (minimum effective edit).
  // Accepts the current edited body+subject from the client (may differ from DB).
  // Returns { body, subject, changelog } without auto-saving.
  app.post("/api/sales-outreach/touches/:id/sharpen", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);

      const [touch] = await db.select().from(outreachTouches).where(eq(outreachTouches.id, req.params.id));
      if (!touch || touch.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Touch not found" });
      }

      const body = typeof req.body?.body === "string" ? req.body.body.trim() : (touch.body ?? "").trim();
      const subject = typeof req.body?.subject === "string" ? req.body.subject.trim() : touch.subject ?? null;
      if (!body) return res.status(409).json({ error: "This touch has no content to sharpen." });

      const result = await sharpenContent({
        tenantDomain: ctx.tenantDomain,
        content: body,
        subject,
      });

      if (!result.content.trim()) {
        return res.status(502).json({ error: "The AI did not return a usable result. Please try again." });
      }

      res.json({
        body: result.content,
        subject: result.subject ?? subject,
        changelog: result.changelog,
        usage: result.usage,
        model: result.model,
      });
    } catch (err: any) {
      console.error("[outreach sharpen]", err);
      res.status(500).json({ error: err.message || "Failed to sharpen draft" });
    }
  });

  // Approve a draft → create it in the seller's Outlook Drafts (human sends).
  // LinkedIn has no send API yet, so it's marked approved as copy-assist.
  app.post("/api/sales-outreach/touches/:id/approve", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);

      const [touch] = await db.select().from(outreachTouches).where(eq(outreachTouches.id, req.params.id));
      if (!touch || touch.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Touch not found" });
      }
      if (touch.status !== "draft_pending_approval") {
        return res.status(409).json({ error: "Draft is not pending approval." });
      }
      // Also stop assistant notes saved by older versions before any ledger
      // claim, Outlook draft creation, or LinkedIn delivery is attempted.
      try {
        assertOutreachDraftContent(touch.body ?? "", touch.subject);
      } catch (err) {
        if (err instanceof OutreachComposeError) return res.status(422).json({ error: err.message, code: err.code, questions: err.questions });
        throw err;
      }

      // Compliance hard blockers (suppression / self-email) cannot be approved.
      const flags = touch.complianceFlags;
      if (flags && flags.pass === false) {
        return res.status(422).json({ error: "Resolve compliance blockers before approving.", flags });
      }

      const prospect = await getProspectWithContact(touch.prospectId);

      // Circuit breakers: master + per-channel + per-domain caps + global pause,
      // counted from the durable send ledger. Fails closed.
      try {
        await outreachContextPerson(ctx.tenantDomain, touch.prospectId, ctx.marketId);
        await validateOutreachContext(ctx.tenantDomain, touch.prospectId, touch.outreachContext);
      } catch (error) {
        if (error instanceof OutreachContextError) return res.status(error.status).json({ error: error.message, code: error.code });
        throw error;
      }
      const meetingCampaign = prospect ? await getCampaign(ctx.tenantDomain, prospect.campaignId) : undefined;
      if (touch.meetingContext || meetingCampaign?.meetingBrief?.enabled) {
        try {
          await validateMeetingApproval(ctx.tenantDomain, touch.prospectId, touch.meetingContext, touch.generatedAt);
        } catch (error) {
          return res.status(error instanceof MeetingError ? error.status : 409).json({
            error: error instanceof Error ? error.message : "Review the meeting context before approving.",
          });
        }
      }
      const decision = await assertApprovalAllowed(
        ctx.tenantDomain,
        touch.channel as OutreachChannel,
        domainOf(prospect?.email),
      );
      if (!decision.allowed) {
        return res.status(423).json({ error: decision.reason, code: "cap_reached" });
      }

      // Fail closed: never approve (and draft) an email touch without a
      // recipient — the contact's email may have been cleared since compose.
      if (touch.channel === "email" && !prospect?.email) {
        return res.status(422).json({
          error: "Prospect has no email address — add one before approving this email touch.",
          code: "missing_recipient",
        });
      }
      if (touch.channel === "linkedin" && !prospect?.linkedinUrl?.trim()) {
        return res.status(422).json({
          error: "Prospect has no LinkedIn profile URL — add one before approving this LinkedIn touch.",
          code: "missing_recipient",
        });
      }

      let outlookDraftId: string | null = null;
      let linkedinThreadRef: string | null = null;
      let webLink: string | undefined;
      let deliveryNote: string | undefined;
      if (touch.channel === "email") {
        try {
          const draft = await createOutlookDraft({
            userId: ctx.userId,
            subject: touch.subject ?? "(no subject)",
            body: outreachEmailHtml(touch.body ?? ""),
            toEmail: prospect?.email,
            contentType: "HTML",
          });
          outlookDraftId = draft.draftId;
          webLink = draft.webLink;
        } catch (err) {
          if (err instanceof OutlookDraftError) {
            return res.status(409).json({ error: err.message, code: err.code });
          }
          throw err;
        }
      } else if (touch.channel === "linkedin") {
        // Send via the LinkedIn MCP backend when available; otherwise this is
        // copy-assist — the draft is approved and the seller sends it manually.
        const caps = getLinkedInCapabilities();
        if (caps.canMessage && prospect?.linkedinUrl) {
          try {
            const r = await sendLinkedInMessage(ctx.tenantDomain, { recipientUrl: prospect.linkedinUrl, body: touch.body ?? "" });
            linkedinThreadRef = r.threadRef;
          } catch {
            deliveryNote = "LinkedIn send unavailable — copy the draft and send it manually.";
          }
        } else {
          deliveryNote = caps.reason;
        }
      }

      const { closeLeftoverDrafts } = await import("../services/outreach-superseded-drafts");
      const { updated, closedDrafts } = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(outreachTouches)
          .set({ status: "approved", outlookDraftId, linkedinThreadRef, approvedBy: ctx.userId })
          .where(eq(outreachTouches.id, touch.id))
          .returning();
        // Older or alternative drafts of this same step are now leftovers.
        const closed = await closeLeftoverDrafts(tx, touch);
        return { updated: row, closedDrafts: closed.length };
      });

      // LinkedIn direct send: flow the send into the marketing contact journey
      // immediately (fire-and-forget). Email touches are handled later by
      // detectMailboxActivity once Graph confirms the draft left the Drafts folder.
      if (touch.channel === "linkedin" && linkedinThreadRef) {
        emitOutreachTouchJourneyEvent({
          touchId: touch.id,
          prospectId: touch.prospectId,
          campaignId: touch.campaignId,
          channel: touch.channel,
          subject: touch.subject ?? null,
          sentAt: new Date(),
          tenantDomain: ctx.tenantDomain,
        }).catch(() => {});
      }

      // Advance the prospect to awaiting_reply on approval. This is the
      // deliberate v1 "optimistic" model: the seller sends the Outlook draft
      // themselves, and requiring confirmed-send would stall cadence whenever
      // mailbox detection is unavailable (no consent, or LinkedIn copy-assist).
      // Graph send-detection later stamps the touch `sent` for accurate records.
      if (prospect && prospect.status === "draft_pending_approval") {
        await db
          .update(prospects)
          .set({ status: "awaiting_reply", updatedAt: new Date() })
          .where(eq(prospects.id, prospect.id));
      }

      // Record in the send ledger (authoritative source for the breakers).
      await db.insert(outreachSendLedger).values({
        tenantDomain: ctx.tenantDomain,
        touchId: touch.id,
        channel: touch.channel,
        recipientDomain: domainOf(prospect?.email),
        ownerUserId: ctx.userId,
      });

      // Best-effort HubSpot logging: ensure the contact exists and log the
      // approved outreach as a note. Never fail the approval on a CRM hiccup.
      if (prospect) {
        try {
          const conn = await storage.getHubspotConnection(ctx.tenantDomain);
          if (conn) {
            const [first, ...rest] = (prospect.name || "").split(" ");
            const contactId =
              prospect.hubspotContactId ||
              (await pushProspectToHubspot(ctx.tenantDomain, prospect, first, rest.join(" ")));
            if (!prospect.hubspotContactId) {
              // HubSpot identity lives on the shared marketing contact now.
              await updateContactPersonFields(prospect.contactId, { hubspotContactId: contactId });
              // Pre-warm marketing cache so the next email send skips the HubSpot search.
              if (prospect.email) {
                preWarmMarketingCache(ctx.tenantDomain, prospect.email, contactId).catch(() => {});
              }
            }
            const summary = `<p><strong>Outreach approved via Orbit</strong> (${touch.channel}, step ${touch.stepNumber})</p>${touch.subject ? `<p>Subject: ${touch.subject}</p>` : ""}`;
            await logContactNote(ctx.tenantDomain, contactId, summary);
          }
        } catch (hsErr: any) {
          console.warn("[sales-outreach:approve] HubSpot logging skipped:", hsErr?.message);
        }
      }

      res.json({ touch: updated, webLink, deliveryNote, closedDrafts });
    } catch (err: any) {
      console.error("[sales-outreach:approve]", err);
      res.status(500).json({ error: err.message || "Failed to approve draft" });
    }
  });

  // LinkedIn capability status (which backend serves posting/messaging).
  app.get("/api/sales-outreach/linkedin/capabilities", async (_req, res) => {
    res.json(getLinkedInCapabilities());
  });

  // Conversion-first performance report for a campaign (feeds ICP targeting).
  app.get("/api/sales-outreach/campaigns/:id/performance", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const report = await getCampaignPerformance(ctx.tenantDomain, req.params.id);
      res.json(report);
    } catch (err: any) {
      if (/not found/i.test(err?.message || "")) return res.status(404).json({ error: err.message });
      console.error("[sales-outreach:performance]", err);
      res.status(500).json({ error: err.message || "Failed to load performance" });
    }
  });

  // ── Mailbox consent (per-seller delegated Graph for Outlook drafts) ─────────

  app.get("/api/sales-outreach/mailbox/status", async (req, res) => {
    try {
      const ctx = await getRequestContext(req);
      const user = await storage.getUser(ctx.userId);
      const scopes = (user?.graphScopes || "").toLowerCase();
      res.json({
        connected: !!user?.graphRefreshToken,
        canDraft: !!user?.graphRefreshToken && scopes.includes("mail."),
        scopes: (user?.graphScopes || "").split(/\s+/).filter(Boolean),
      });
    } catch (err: any) {
      console.error("[sales-outreach:mailbox-status]", err);
      res.status(500).json({ error: err.message || "Failed to load mailbox status" });
    }
  });

  // Build the consent URL for Mail.ReadWrite. We request the UNION of the user's
  // already-granted scopes and the mail scopes so connecting the mailbox never
  // drops Planner. Reuses the shared Planner OAuth callback.
  app.get("/api/sales-outreach/mailbox/consent-url", async (req, res) => {
    try {
      if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
      if (!process.env.ENTRA_CLIENT_ID || !process.env.ENTRA_CLIENT_SECRET) {
        return res.status(503).json({ error: "Microsoft Entra is not configured on this server." });
      }
      const user = await storage.getUser(req.session.userId);
      const existing = (user?.graphScopes || "").split(/\s+/).filter(Boolean);
      const union = Array.from(new Set([...existing, ...MAIL_SCOPES]));

      const returnTo = (req.query.returnTo as string) || "/app/sales/outreach/settings";
      const state = Buffer.from(
        JSON.stringify({ userId: req.session.userId, returnTo, nonce: randomBytes(16).toString("hex") }),
      ).toString("base64url");
      const url = buildPlannerConsentUrl({ state, redirectUri: getRedirectUri(req), scopes: union });
      if (!url) return res.status(503).json({ error: "Failed to build consent URL" });
      res.json({ url });
    } catch (err: any) {
      console.error("[sales-outreach:mailbox-consent]", err);
      res.status(500).json({ error: err.message || "Failed to build consent URL" });
    }
  });

  // ── Outbound voice (personal voice DNA from Sent Items) ─────────────────────

  app.get("/api/sales-outreach/voice", async (req, res) => {
    try {
      const ctx = await getRequestContext(req);
      const profile = await getPersonalVoiceProfile(ctx.userId);
      res.json(profile ?? null);
    } catch (err: any) {
      console.error("[sales-outreach:voice-get]", err);
      res.status(500).json({ error: err.message || "Failed to load voice profile" });
    }
  });

  app.patch("/api/sales-outreach/voice", async (req, res) => {
    try {
      const ctx = await getRequestContext(req);
      const existing = await getPersonalVoiceProfile(ctx.userId);
      const { soundLikeMeInstructions } = req.body ?? {};
      const value = soundLikeMeInstructions === null ? null
        : typeof soundLikeMeInstructions === "string" ? soundLikeMeInstructions.slice(0, 8000)
        : existing?.soundLikeMeInstructions ?? null;
      if (!existing) {
        const [created] = await db
          .insert(socialAccountVoiceProfiles)
          .values({
            tenantDomain: ctx.tenantDomain,
            ownerUserId: ctx.userId,
            createdBy: ctx.userId,
            socialAccountId: null,
            person: "first",
            authorPerspective: "individual",
            soundLikeMeInstructions: value,
          })
          .returning();
        return res.json(created);
      }
      const [updated] = await db
        .update(socialAccountVoiceProfiles)
        .set({ soundLikeMeInstructions: value, updatedAt: new Date() })
        .where(and(eq(socialAccountVoiceProfiles.id, existing.id), isNull(socialAccountVoiceProfiles.socialAccountId)))
        .returning();
      res.json(updated);
    } catch (err: any) {
      console.error("[sales-outreach:voice-patch]", err);
      res.status(500).json({ error: err.message || "Failed to update voice profile" });
    }
  });

  app.post("/api/sales-outreach/voice/extract", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const result = await extractOutboundVoice(ctx.userId, ctx.tenantDomain);
      await logAiUsage(
        { tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, userId: ctx.userId },
        "extractOutboundVoice",
        result.provider,
        result.model,
        { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens },
      );
      res.json({ profile: result.profile, sampleCount: result.sampleCount });
    } catch (err: any) {
      if (err instanceof VoiceExtractError) {
        return res.status(err.code === "insufficient_samples" ? 422 : 409).json({ error: err.message, code: err.code });
      }
      console.error("[sales-outreach:voice-extract]", err);
      res.status(500).json({ error: err.message || "Failed to extract voice" });
    }
  });

  // ── HubSpot two-way ─────────────────────────────────────────────────────────

  // Return all CRM contact lists for the tenant — used to populate the "By list" picker.
  app.get("/api/sales-outreach/campaigns/:id/hubspot-lists", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });
      const conn = await storage.getHubspotConnection(ctx.tenantDomain);
      if (!conn) return res.status(409).json({ error: "HubSpot isn't connected.", code: "no_hubspot" });
      if (!hasHubspotListScopes(conn)) {
        return res.status(409).json({
          error: "HubSpot needs to be reconnected to access contact lists. Go to Settings → Connections and reconnect HubSpot.",
          code: "no_list_scopes",
        });
      }
      const lists = await listHubspotContactLists(ctx.tenantDomain);
      res.json({ lists });
    } catch (err: any) {
      console.error("[sales-outreach:hubspot-lists]", err);
      res.status(500).json({ error: err.message || "Failed to fetch HubSpot lists" });
    }
  });

  // Search HubSpot contacts without importing — for the preview dialog.
  // Pass `listId` to load members of a specific list instead of running a search.
  // Returns contacts with a `alreadyOnCampaign` flag so the UI can grey them out.
  app.post("/api/sales-outreach/campaigns/:id/preview-hubspot", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign || (campaign.marketId && campaign.marketId !== ctx.marketId)) return res.status(404).json({ error: "Campaign not found" });

      const conn = await storage.getHubspotConnection(ctx.tenantDomain);
      if (!conn) return res.status(409).json({ error: "HubSpot isn't connected. Connect it in Settings → Connections.", code: "no_hubspot" });

      const { query, company, listId, limit, profile: profileInput, request: requestText } = z.object({
        query: z.string().trim().max(300).optional(),
        company: z.string().trim().max(200).optional(),
        listId: z.string().max(100).optional(),
        limit: z.number().int().min(1).max(100).default(100),
        // Job titles + places from a plain-language prospect request.
        profile: z.object({
          roles: z.array(z.string().trim().min(1).max(120)).max(8).default([]),
          geographies: z.array(z.string().trim().min(1).max(120)).max(4).default([]),
        }).optional(),
        // Plain-language description; parsed into job titles + places.
        request: z.string().trim().min(3).max(500).optional(),
      }).parse(req.body ?? {});
      if (company && listId) return res.status(400).json({ error: "Choose company search or a HubSpot list, not both." });
      let interpretedRequest: ParsedProspectRequest | null = null;
      if (requestText) {
        if (company || listId || profileInput) return res.status(400).json({ error: "Choose a description search, a company or a list, not more than one." });
        try {
          interpretedRequest = await parseProspectRequest(ctx.tenantDomain, requestText);
        } catch (err) {
          if (err instanceof ProspectRequestError) return res.status(err.status).json({ error: err.message });
          throw err;
        }
      }
      const profile = profileInput ?? (interpretedRequest && !interpretedRequest.company
        ? { roles: interpretedRequest.roles, geographies: interpretedRequest.geographies }
        : undefined);
      if (profileInput && (company || listId)) return res.status(400).json({ error: "Choose a description search, a company or a list, not more than one." });
      if (profile && !profile.roles.length) return res.status(400).json({ error: "Add at least one job title to search HubSpot." });
      const contacts = listId
        ? await listContactsFromHubspotList(ctx.tenantDomain, listId, limit)
        : profile
          ? await searchContactsByProfile(ctx.tenantDomain, { ...profile, limit })
          : await listContacts(ctx.tenantDomain, { query, company: company ?? interpretedRequest?.company ?? undefined, limit });

      // Flag contacts already on this campaign so the UI can show them greyed out.
      const existing = await db
        .select({ hsId: marketingContacts.hubspotContactId, email: marketingContacts.email })
        .from(prospects)
        .innerJoin(marketingContacts, eq(marketingContacts.id, prospects.contactId))
        .where(eq(prospects.campaignId, campaign.id));
      const haveIds = new Set(existing.map((e) => e.hsId).filter(Boolean) as string[]);
      const haveEmails = new Set(existing.map((e) => (e.email || "").toLowerCase()).filter(Boolean));

      const results = contacts.map((c) => ({
        ...c,
        alreadyOnCampaign:
          haveIds.has(c.hubspotContactId) ||
          !!(c.email && haveEmails.has(c.email.toLowerCase())),
      }));

      res.json({ contacts: results, interpretedRequest });
    } catch (err: any) {
      console.error("[sales-outreach:preview-hubspot]", err);
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.issues.map(issue => issue.message).join("; ") });
      res.status(500).json({ error: err.message || "Failed to search HubSpot" });
    }
  });

  // Import selected HubSpot contacts into a campaign as prospects (dedupes).
  // Accepts optional `contactIds` array — only those contacts are imported.
  // If omitted, falls back to fetching by query (legacy behaviour).
  app.post("/api/sales-outreach/campaigns/:id/import-hubspot", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign) return res.status(404).json({ error: "Campaign not found" });

      const conn = await storage.getHubspotConnection(ctx.tenantDomain);
      if (!conn) return res.status(409).json({ error: "HubSpot isn't connected. Connect it in Settings → Connections.", code: "no_hubspot" });

      // contactIds = selective import from the preview dialog.
      // contacts = raw contact objects forwarded from the dialog (avoids a second API call).
      const contactIds: string[] | undefined = Array.isArray(req.body?.contactIds) ? req.body.contactIds : undefined;
      const rawContacts: Array<{ hubspotContactId: string; name: string; jobTitle?: string | null; company?: string | null; email?: string | null; linkedinUrl?: string | null }> | undefined =
        Array.isArray(req.body?.contacts) ? req.body.contacts : undefined;

      let contacts;
      if (rawContacts && rawContacts.length > 0) {
        // Caller forwarded the preview rows — filter to the selected IDs.
        const idSet = new Set(contactIds ?? rawContacts.map((c) => c.hubspotContactId));
        contacts = rawContacts.filter((c) => idSet.has(c.hubspotContactId));
      } else {
        const query = typeof req.body?.query === "string" ? req.body.query : undefined;
        const limit = Number.isInteger(req.body?.limit) ? req.body.limit : 50;
        contacts = await listContacts(ctx.tenantDomain, { query, limit });
        if (contactIds) contacts = contacts.filter((c) => contactIds.includes(c.hubspotContactId));
      }

      // Dedupe against prospects already on this campaign.
      const existing = await db
        .select({ hsId: marketingContacts.hubspotContactId, email: marketingContacts.email })
        .from(prospects)
        .innerJoin(marketingContacts, eq(marketingContacts.id, prospects.contactId))
        .where(eq(prospects.campaignId, campaign.id));
      const haveIds = new Set(existing.map((e) => e.hsId).filter(Boolean) as string[]);
      const haveEmails = new Set(existing.map((e) => (e.email || "").toLowerCase()).filter(Boolean));

      const toInsert = contacts.filter(
        (c) => !haveIds.has(c.hubspotContactId) && !(c.email && haveEmails.has(c.email.toLowerCase())),
      );
      if (toInsert.length > 0) {
        const insertedHubspot: ProspectWithContact[] = [];
        for (const c of toInsert) {
          const { contactId } = await ensureContactForPerson(ctx.tenantDomain, {
            name: c.name,
            title: (c as any).jobTitle ?? null,
            companyName: (c as any).company ?? null,
            email: c.email ?? null,
            linkedinUrl: isValidLinkedInProfileUrl((c as any).linkedinUrl) ? (c as any).linkedinUrl : null,
            hubspotContactId: c.hubspotContactId,
          }, "sales_hubspot");
          const { membershipId, created } = await addCampaignMembership({
            campaignId: campaign.id,
            tenantDomain: ctx.tenantDomain,
            marketId: ctx.marketId || null,
            contactId,
            source: "hubspot",
            ownerUserId: ctx.userId,
            status: "new" as const,
          });
          if (!created) continue; // already on this campaign (retried import)
          const view = await getProspectWithContact(membershipId);
          if (view) insertedHubspot.push(view);
        }
        // Score against all campaign personas immediately so the prospect list
        // shows ICP scores without waiting for an explicit Research step.
        scoreAndUpdateImportedProspects(ctx.tenantDomain, campaign.id, insertedHubspot).catch((err) =>
          console.error("[sales-outreach:import-hubspot:score]", err),
        );
      }
      res.json({ imported: toInsert.length, skipped: contacts.length - toInsert.length, fetched: contacts.length });
    } catch (err: any) {
      console.error("[sales-outreach:import-hubspot]", err);
      res.status(500).json({ error: err.message || "Failed to import from HubSpot" });
    }
  });

  // Bulk import prospects from a CSV export (e.g. Apollo).
  // Accepts a JSON body with a `rows` array of pre-parsed contact objects;
  // parsing happens client-side so the server never touches the raw CSV bytes.
  // Deduplicates against prospects already on the campaign by email.
  app.post("/api/sales-outreach/campaigns/:id/import-csv", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      if (!["Analyst", "Domain Admin", "Global Admin"].includes(ctx.userRole)) return res.status(403).json({ error: "Your role cannot import campaign contacts." });
      const campaign = await getCampaign(ctx.tenantDomain, req.params.id);
      if (!campaign || (campaign.marketId && campaign.marketId !== ctx.marketId)) return res.status(404).json({ error: "Campaign not found" });
      const metadata = newProspectMetadata(req.body ?? {});

      const rawRows: Array<{
        name?: string;
        title?: string | null;
        companyName?: string | null;
        email?: string | null;
        linkedinUrl?: string | null;
      }> = Array.isArray(req.body?.rows) ? req.body.rows : [];

      // Filter out rows with no usable name.
      const validRows = rawRows.filter((r) => String(r.name ?? "").trim().length > 0);
      if (validRows.length === 0) {
        return res.status(400).json({ error: "No valid rows — each row must have at least a name." });
      }

      // Deduplicate within the batch itself (by normalized email, then by name).
      const seenEmails = new Set<string>();
      const seenNames = new Set<string>();
      const dedupedRows = validRows.filter((r) => {
        const email = (r.email || "").trim().toLowerCase();
        const name = String(r.name).trim().toLowerCase();
        if (email) {
          if (seenEmails.has(email)) return false;
          seenEmails.add(email);
        } else {
          if (seenNames.has(name)) return false;
          seenNames.add(name);
        }
        return true;
      });

      // Deduplicate against prospects already on this campaign.
      const existing = await db
        .select({
          email: marketingContacts.email,
          firstName: marketingContacts.firstName,
          lastName: marketingContacts.lastName,
        })
        .from(prospects)
        .innerJoin(marketingContacts, eq(marketingContacts.id, prospects.contactId))
        .where(eq(prospects.campaignId, campaign.id));
      const haveEmails = new Set(existing.map((e) => (e.email || "").toLowerCase()).filter(Boolean));
      const haveNames = new Set(
        existing
          .map((e) => [e.firstName, e.lastName].filter(Boolean).join(" ").toLowerCase())
          .filter(Boolean),
      );

      const toInsert = dedupedRows.filter((r) => {
        const email = (r.email || "").trim().toLowerCase();
        if (email && haveEmails.has(email)) return false;
        if (!email && haveNames.has(String(r.name).trim().toLowerCase())) return false;
        return true;
      });

      const insertedRows: ProspectWithContact[] = [];
      if (toInsert.length > 0) {
        for (const r of toInsert) {
          const { contactId } = await ensureContactForPerson(ctx.tenantDomain, {
            name: String(r.name).trim(),
            title: r.title?.trim() || null,
            companyName: r.companyName?.trim() || null,
            email: r.email?.trim() || null,
            linkedinUrl: isValidLinkedInProfileUrl(r.linkedinUrl) ? r.linkedinUrl!.trim() : null,
          }, "sales_import");
          const { membershipId, created } = await addCampaignMembership({
            campaignId: campaign.id,
            tenantDomain: ctx.tenantDomain,
            marketId: ctx.marketId || null,
            contactId,
            source: "import" as const,
            ownerUserId: ctx.userId,
            status: "new" as const,
            ...metadata,
          });
          if (!created) continue; // already on this campaign (retried import)
          const view = await getProspectWithContact(membershipId);
          if (view) insertedRows.push(view);
        }
        // Score against all campaign personas immediately so the prospect list
        // shows ICP scores without waiting for an explicit Research step.
        scoreAndUpdateImportedProspects(ctx.tenantDomain, campaign.id, insertedRows).catch((err) =>
          console.error("[sales-outreach:import-csv:score]", err),
        );
      }

      const noEmailCount = insertedRows.filter((r) => !r.email).length;
      res.json({
        imported: insertedRows.length,
        skipped: rawRows.length - insertedRows.length,
        total: rawRows.length,
        noEmailCount,
      });
    } catch (err: any) {
      console.error("[sales-outreach:import-csv]", err);
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.issues.map(issue => issue.message).join("; ") });
      res.status(500).json({ error: err.message || "Failed to import CSV" });
    }
  });

  // NOTE: the promote-to-marketing endpoints were retired with the single
  // contact table — every prospect IS a marketing contact by construction.

  app.post("/api/sales-outreach/prospects/:id/sync-hubspot", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const prospect = await getProspectWithContact(req.params.id);
      if (!prospect || prospect.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }
      const conn = await storage.getHubspotConnection(ctx.tenantDomain);
      if (!conn) return res.status(409).json({ error: "HubSpot isn't connected. Connect it in Settings → Connections.", code: "no_hubspot" });

      const [first, ...rest] = (prospect.name || "").split(" ");
      const hubspotContactId = await pushProspectToHubspot(ctx.tenantDomain, prospect, first, rest.join(" "));
      // HubSpot identity lives on the shared marketing contact.
      await updateContactPersonFields(prospect.contactId, { hubspotContactId });
      // Pre-warm marketing cache so the next email send skips the HubSpot search.
      if (prospect.email) {
        preWarmMarketingCache(ctx.tenantDomain, prospect.email, hubspotContactId).catch(() => {});
      }
      res.json({ prospect: { ...prospect, hubspotContactId }, hubspotContactId });
    } catch (err: any) {
      console.error("[sales-outreach:sync-hubspot]", err);
      res.status(500).json({ error: err.message || "Failed to sync to HubSpot" });
    }
  });

  // ── Cadence + Active Outreach summary ───────────────────────────────────────

  // Active Outreach rollup for the Sales home widget.
  app.get("/api/sales-outreach/summary", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      res.json(await getOutreachSummary(ctx.tenantDomain));
    } catch (err: any) {
      console.error("[sales-outreach:summary]", err);
      res.status(500).json({ error: err.message || "Failed to load outreach summary" });
    }
  });

  // Advance due cadence steps + apply the reply-rate floor. Safe to call on a
  // schedule; also exposed for a manual "refresh cadence" action.
  app.post("/api/sales-outreach/cadence/tick", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "outreachCadence"))) return;
      const ctx = await getRequestContext(req);
      const tick = await tickCadence(ctx.tenantDomain);
      // Also read the current seller's mailbox for sends/replies (best-effort).
      const activity = await detectMailboxActivity(ctx.userId, ctx.tenantDomain).catch(() => ({ touchesConfirmedSent: 0, repliesDetected: 0 }));
      res.json({ ...tick, ...activity });
    } catch (err: any) {
      console.error("[sales-outreach:tick]", err);
      res.status(500).json({ error: err.message || "Failed to run cadence tick" });
    }
  });

  // Mark a prospect as having replied (until Graph reply auto-detection lands).
  app.post("/api/sales-outreach/prospects/:id/mark-replied", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "outreachCadence"))) return;
      const ctx = await getRequestContext(req);
      const [prospect] = await db.select().from(prospects).where(eq(prospects.id, req.params.id));
      if (!prospect || prospect.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }
      const [updated] = await db
        .update(prospects)
        .set({ status: "replied", nextActionAt: null, updatedAt: new Date() })
        .where(eq(prospects.id, prospect.id))
        .returning();
      res.json(updated);
    } catch (err: any) {
      console.error("[sales-outreach:mark-replied]", err);
      res.status(500).json({ error: err.message || "Failed to mark replied" });
    }
  });

  // Remove a prospect from a campaign entirely.
  app.delete("/api/sales-outreach/prospects/:id", async (req, res) => {
    try {
      const ctx = await getRequestContext(req);
      const [prospect] = await db.select().from(prospects).where(eq(prospects.id, req.params.id));
      if (!prospect || prospect.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }
      await db.delete(prospects).where(eq(prospects.id, prospect.id));
      res.status(204).end();
    } catch (err: any) {
      console.error("[sales-outreach:prospect-delete]", err);
      res.status(500).json({ error: err.message || "Failed to delete prospect" });
    }
  });

  // Marketing touches — returns any marketing email sends that reached this
  // prospect (matched by email address within the same tenant). Read-only
  // context for the sales rep; no HubSpot calls required.
  app.get("/api/sales-outreach/prospects/:id/marketing-touches", async (req, res) => {
    try {
      if (!(await guardFeature(req, res, "salesOutreachCampaigns"))) return;
      const ctx = await getRequestContext(req);
      const prospect = await getProspectWithContact(req.params.id);
      if (!prospect || prospect.tenantDomain !== ctx.tenantDomain) {
        return res.status(404).json({ error: "Prospect not found" });
      }
      // No email → no marketing matches possible.
      if (!prospect.email) return res.json([]);

      // Step 1a: look up any HubSpot contact IDs associated with this email in
      // the marketing list table (email_recipients). This surfaces resolved CRM
      // links even when prospect.hubspotContactId is null or stale — the
      // marketing pipeline may have already resolved the contact via
      // email_recipients.hubspotContactId.
      const listRecipientRows = await db
        .select({ hubspotContactId: emailRecipients.hubspotContactId })
        .from(emailRecipients)
        .where(and(
          eq(emailRecipients.tenantDomain, ctx.tenantDomain),
          eq(emailRecipients.email, prospect.email!),
          isNotNull(emailRecipients.hubspotContactId),
        ));

      // Collect unique HubSpot contact IDs: from the prospect row itself and
      // from any email_recipients matches.
      const candidateHsIds = new Set<string>();
      if (prospect.hubspotContactId) candidateHsIds.add(prospect.hubspotContactId);
      for (const r of listRecipientRows) {
        if (r.hubspotContactId) candidateHsIds.add(r.hubspotContactId);
      }
      const uniqueHsIds = [...candidateHsIds];

      // Step 1b: all send_recipient rows matching this prospect within the
      // tenant — by email always, and by hubspotContactId when available so
      // we catch rows where the marketing send address differs from the
      // prospect's current email but both map to the same CRM contact.
      const emailOrHsCondition = uniqueHsIds.length > 0
        ? or(
            eq(emailSendRecipients.email, prospect.email!),
            inArray(emailSendRecipients.hubspotContactId, uniqueHsIds),
          )
        : eq(emailSendRecipients.email, prospect.email!);


      const recipientRows = await db
        .select({
          id: emailSendRecipients.id,
          sendId: emailSendRecipients.sendId,
          sentAt: emailSendRecipients.sentAt,
          openedAt: emailSendRecipients.openedAt,
          clickedAt: emailSendRecipients.clickedAt,
          status: emailSendRecipients.status,
        })
        .from(emailSendRecipients)
        .where(and(
          eq(emailSendRecipients.tenantDomain, ctx.tenantDomain),
          emailOrHsCondition,
        ))
        .orderBy(desc(emailSendRecipients.sentAt));

      if (recipientRows.length === 0) return res.json([]);

      // Step 2: resolve send subjects via email_sends → generated_emails.
      const sendIds = [...new Set(recipientRows.map(r => r.sendId))];
      const sendRows = await db
        .select({ id: emailSends.id, generatedEmailId: emailSends.generatedEmailId })
        .from(emailSends)
        .where(inArray(emailSends.id, sendIds));

      const emailIds = [...new Set(sendRows.map(s => s.generatedEmailId).filter(Boolean))] as string[];
      const emailRows = emailIds.length > 0
        ? await db
            .select({ id: generatedEmails.id, subject: generatedEmails.subject })
            .from(generatedEmails)
            .where(inArray(generatedEmails.id, emailIds))
        : [];

      const sendMap = new Map(sendRows.map(s => [s.id, s]));
      const emailMap = new Map(emailRows.map(e => [e.id, e]));

      // Build touches, deduplicating by sendId (edge case: multiple recipient
      // rows can resolve to the same send when email + hubspotContactId both match).
      const seenSendIds = new Set<string>();
      const touches: object[] = [];
      for (const r of recipientRows) {
        if (seenSendIds.has(r.sendId)) continue;
        seenSendIds.add(r.sendId);
        const send = sendMap.get(r.sendId);
        const emailRow = send ? emailMap.get(send.generatedEmailId ?? "") : undefined;
        touches.push({
          sendId: r.sendId,
          subject: emailRow?.subject ?? null,
          sentAt: r.sentAt,
          openedAt: r.openedAt,
          clickedAt: r.clickedAt,
          status: r.status,
        });
      }

      res.json(touches);
    } catch (err: any) {
      console.error("[sales-outreach:marketing-touches]", err);
      res.status(500).json({ error: err.message || "Failed to load marketing touches" });
    }
  });
}

/** Create/update a prospect's HubSpot contact. Shared by manual sync + approve. */
async function pushProspectToHubspot(
  tenantDomain: string,
  prospect: { name: string; email: string | null; title: string | null; companyName: string | null },
  firstName: string,
  lastName: string,
): Promise<string> {
  // upsertContact searches by email then updates-or-creates; it preserves all
  // contact properties on every call and is the canonical sales upsert path.
  return upsertContact(tenantDomain, {
    email: prospect.email,
    firstName: firstName || null,
    lastName: lastName || null,
    jobTitle: prospect.title,
    company: prospect.companyName,
  });
}
