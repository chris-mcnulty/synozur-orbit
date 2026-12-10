/**
 * Prospect discovery service.
 *
 * Orchestrates outbound discovery: load the campaign's ICP criteria, run a
 * discovery backend (free web search by default; Sales Navigator when the
 * LinkedIn MCP is wired), dedupe against prospects already on the campaign,
 * ICP-score each candidate so the seller sees fit before importing, and — on a
 * separate, explicit step — import the chosen candidates as `new` prospects.
 *
 * Scoring reuses `prospector-core` unchanged; imported prospects flow into the
 * existing research/compose/cadence pipeline.
 */

import { db } from "../db";
import { newProspectMetadata } from "@shared/outreach-campaign-workspace";
import { prospects, outreachCampaigns, personas, marketingContacts, type ProspectWithContact } from "@shared/schema";
import { eq } from "drizzle-orm";
import { addCampaignMembership, ensureContactForPerson, getProspectsWithContacts } from "./prospect-contact-service";
import { buildIcpCriteria, scoreProspect, scoreProspectAgainstAll, type ScoredProspect, type PersonaRef, type IcpCriteria } from "./prospector-core";
import {
  candidateToAttributes,
  dedupeCandidates,
  normalizeLimit,
  matchesDiscoveryCompany,
  type DiscoveryBackendId,
  type DiscoveryCandidate,
  type DiscoverySearchInput,
} from "./discovery-provider-core";
import { searchWeb, isWebSearchAvailable, webDiscoveryReason } from "./web-discovery-provider";
import {
  searchSalesNavigator,
  isSalesNavigatorAvailable,
  salesNavigatorReason,
  SalesNavDiscoveryError,
} from "./salesnav-discovery-provider";
import {
  searchApollo,
  searchApolloCompaniesFirst,
  isApolloAvailable,
  apolloReason,
  ApolloDiscoveryError,
  type ApolloAppliedFilters,
} from "./apollo-discovery-provider";
import { expandCriteria, type IntentExpansionDetail } from "./discovery-intent-expansion";
import type { ApolloSearchPreview } from "@shared/apollo-reveal";

/** A discovered candidate with its computed ICP fit (preview, not persisted). */
export interface ScoredDiscoveryCandidate {
  candidate: DiscoveryCandidate;
  scored: ScoredProspect;
}

export interface DiscoverResult {
  backend: DiscoveryBackendId;
  apolloPreviews?: ApolloSearchPreview[];
  /**
   * How the Apollo previews were found: `exact` filters, or a `broadened`
   * retry that kept the industry/employer boundary (described by
   * `relaxationApplied`). Previews from an industry-dropped retry are never
   * returned.
   */
  apolloPreviewScope?: "exact" | "broadened";
  /** Off-topic Apollo people withheld because only an industry-dropped retry found them. */
  apolloOffTopicWithheldCount?: number;
  candidates: ScoredDiscoveryCandidate[];
  /** Raw count found before dedup/scoring — lets the UI explain "0 new". */
  foundCount: number;
  /** Candidates silently dropped by name heuristics (single-token, company names, role labels). */
  droppedCount: number;
  usage: { inputTokens: number; outputTokens: number };
  searchCount: number;
  model: string | null;
  provider: string | null;
  /**
   * Set when the primary backend returned 0 results and the service
   * automatically retried with a fallback backend (e.g. Apollo → web).
   */
  fallbackReason?: string;
  /**
   * Structured record of the filters actually sent to Apollo when it
   * returned 0 results. The UI uses this to show which targeting fields
   * the user should broaden.
   */
  apolloDiagnostics?: ApolloAppliedFilters;
  /** Set when Apollo expanded seed companies into a broader similar-company list. */
  expansionSummary?: { seedCompanies: string[]; expandedCount: number };
  /**
   * Set when the strict Apollo query returned 0 results and a progressively
   * broader retry produced the candidates. Human-readable tier description.
   */
  relaxationApplied?: string;
  /** What the AI/static intent-expansion pass added to the targeting before searching. */
  intentExpansion?: IntentExpansionDetail;
  /**
   * Companies-first (event campaigns): the account cluster of fitting
   * organizations that seeded the people lookup.
   */
  accountCluster?: string[];
}

export interface DiscoveryBackendStatus {
  id: DiscoveryBackendId;
  label: string;
  available: boolean;
  reason: string;
}

/** Report which discovery backends are available (drives the UI). */
export function getDiscoveryBackends(): DiscoveryBackendStatus[] {
  return [
    { id: "apollo", label: "Apollo", available: isApolloAvailable(), reason: apolloReason() },
    { id: "web", label: "Web discovery (free)", available: isWebSearchAvailable(), reason: webDiscoveryReason() },
    { id: "salesnav", label: "Sales Navigator", available: isSalesNavigatorAvailable(), reason: salesNavigatorReason() },
  ];
}

/** Load a campaign and flatten its ICP personas + targeting filter into criteria. */
export async function loadCampaignContext(tenantDomain: string, campaignId: string) {
  const [campaign] = await db
    .select()
    .from(outreachCampaigns)
    .where(eq(outreachCampaigns.id, campaignId));
  if (!campaign || campaign.tenantDomain !== tenantDomain) {
    throw new Error("Campaign not found");
  }

  // Load ALL personas targeted by this campaign. The criteria used for search
  // is built from all personas merged (so the search stays as broad as possible),
  // while scoring uses scoreProspectAgainstAll so each candidate is assessed
  // against every persona independently and the best match wins.
  const personaIds = campaign.targetPersonaIds ?? [];
  let campaignPersonas: PersonaRef[] = [];
  if (personaIds.length > 0) {
    const rows = await db
      .select({ id: personas.id, name: personas.name, role: personas.role, industry: personas.industry, companySize: personas.companySize })
      .from(personas)
      .where(eq(personas.tenantDomain, tenantDomain));
    campaignPersonas = rows.filter((p) => personaIds.includes(p.id));
  }

  // Build a merged criteria for search backends (union of all persona fields).
  // The primary persona (first in list) anchors the base; the others contribute
  // extra roles/industries through the filter's targetRoles/industries arrays.
  const primaryPersona = campaignPersonas[0];
  const extraRoles = campaignPersonas.slice(1).map((p) => p.role).filter((r): r is string => !!r);
  const extraIndustries = campaignPersonas.slice(1).map((p) => p.industry).filter((i): i is string => !!i);
  const mergedFilter = {
    ...(campaign.targetingFilter ?? {}),
    targetRoles: [...(campaign.targetingFilter?.targetRoles ?? []), ...extraRoles],
    industries: [...(campaign.targetingFilter?.industries ?? []), ...extraIndustries],
  };
  const criteria = buildIcpCriteria(primaryPersona, mergedFilter);
  return { campaign, criteria, campaignPersonas };
}

/**
 * Discover net-new prospects for a campaign. Returns scored, deduped candidates
 * for the seller to review — nothing is persisted here (see `importDiscovered`).
 */
export async function discoverProspects(
  tenantDomain: string,
  campaignId: string,
  opts: {
    backend?: DiscoveryBackendId;
    limit?: number;
    company?: string;
    /**
     * One-off targeting from a plain-language request. Replaces the campaign
     * targeting for this search and its scoring only; never saved.
     */
    criteria?: IcpCriteria;
  } = {},
): Promise<DiscoverResult> {
  const context = await loadCampaignContext(tenantDomain, campaignId);
  const { campaign, campaignPersonas } = context;
  const override = opts.criteria;
  const rawCriteria = override ? { ...override, namedAccounts: [] } : context.criteria;
  const limit = normalizeLimit(opts.limit);

  // Intent expansion: interpret the targeting (metro suburbs, adjacent
  // industries, title variants) BEFORE searching so niche/local asks don't
  // collapse to zero on literal keyword matching. Skipped when the campaign
  // targets specific named accounts — those searches are already precise.
  const company = opts.company?.trim() || override?.namedAccounts?.[0] || undefined;
  const namedAccounts = company ? [company] : override ? undefined : campaign.targetingFilter?.namedAccounts ?? undefined;
  let criteria = rawCriteria;
  let intentExpansion: IntentExpansionDetail | undefined;
  if (!namedAccounts?.length) {
    const expansion = await expandCriteria(tenantDomain, rawCriteria, campaign.salesGoal);
    criteria = expansion.criteria;
    intentExpansion = expansion.detail.method === "none" ? undefined : expansion.detail;
  }

  const input: DiscoverySearchInput = {
    criteria,
    namedAccounts,
    company,
    goal: campaign.salesGoal,
    limit,
  };

  // Pick a backend. Priority: explicit request → Apollo (if available) → web.
  // Sales Navigator honored only when explicitly requested and provisioned.
  const requested = opts.backend;
  let backend: DiscoveryBackendId;
  if (requested === "salesnav" && isSalesNavigatorAvailable()) backend = "salesnav";
  else if (requested === "apollo" && isApolloAvailable()) backend = "apollo";
  else if (requested === "web") backend = "web";
  else if (isApolloAvailable()) backend = "apollo"; // default to Apollo when key is set
  else backend = "web";

  let found: DiscoveryCandidate[] = [];
  let droppedCount = 0;
  let usage = { inputTokens: 0, outputTokens: 0 };
  let searchCount = 0;
  let model: string | null = null;
  let provider: string | null = null;
  let fallbackReason: string | undefined;
  let apolloDiagnostics: ApolloAppliedFilters | undefined;
  let expansionSummary: DiscoverResult["expansionSummary"] | undefined;
  let relaxationApplied: string | undefined;
  let accountCluster: string[] | undefined;
  let apolloPreviews: ApolloSearchPreview[] | undefined;
  let apolloPreviewScope: DiscoverResult["apolloPreviewScope"];
  let apolloOffTopicWithheldCount: number | undefined;

  if (backend === "salesnav") {
    try {
      const salesNavResult = await searchSalesNavigator(tenantDomain, input);
      found = salesNavResult.candidates;
      droppedCount = salesNavResult.droppedCount;
    } catch (err) {
      if (err instanceof SalesNavDiscoveryError) {
        // Fall back to Apollo or web rather than failing the request.
        backend = isApolloAvailable() ? "apollo" : "web";
      } else {
        throw err;
      }
    }
  }

  if (backend === "apollo") {
    try {
      const apolloResult = await searchApollo(tenantDomain, input);
      const offTopic = apolloResult.matchScope === "industry_dropped";
      // Defensive boundary: nothing from an industry-dropped retry is shown.
      found = offTopic ? [] : apolloResult.candidates;
      droppedCount = apolloResult.droppedCount;
      expansionSummary = apolloResult.expansionSummary;
      relaxationApplied = offTopic ? undefined : apolloResult.relaxationApplied;
      // Never surface people found only after the industry filter was
      // dropped — they answer "any senior leader in the area", not the request.
      apolloPreviews = offTopic ? undefined : apolloResult.previews;
      const unrevealedCount = offTopic ? 0 : apolloResult.unrevealedCount ?? 0;
      if (apolloPreviews?.length) {
        apolloPreviewScope = apolloResult.matchScope === "broadened" ? "broadened" : "exact";
      }
      if (offTopic && apolloResult.offTopicWithheldCount) {
        apolloOffTopicWithheldCount = apolloResult.offTopicWithheldCount;
      }
      const filters = apolloResult.appliedFilters;
      const industryText = filters?.industries?.length ? filters.industries.slice(0, 3).join(", ") : "this industry";
      const areaText = filters?.locations?.length ? filters.locations.slice(0, 3).join(", ") : "the target area";
      const offTopicNotice = offTopic
        ? `Apollo had no matches in ${industryText} for ${areaText}. It only found people after dropping the industry filter, so ${apolloOffTopicWithheldCount ?? "those"} off-topic result${apolloOffTopicWithheldCount === 1 ? " was" : "s were"} withheld.`
        : undefined;
      const previewNoun = apolloPreviewScope === "broadened"
        ? `previews from a broadened search (${apolloResult.relaxationApplied ?? "filters relaxed"})`
        : "matching previews";

      // Companies-first pass for event campaigns: when the people-search
      // yields little, find fitting organizations in the target geography and
      // industry first, then pull the senior decision-makers at each one —
      // the way a human fills an event room. Merged with any people results.
      const isEventCampaign = campaign.goalType === "event_invite";
      if (isEventCampaign && !namedAccounts?.length && found.length < 5) {
        const cf = await searchApolloCompaniesFirst(input);
        if (cf.candidates.length > 0) {
          const seen = new Set(found.map((c) => `${c.name.toLowerCase()}|${(c.companyName ?? "").toLowerCase()}`));
          for (const c of cf.candidates) {
            const key = `${c.name.toLowerCase()}|${(c.companyName ?? "").toLowerCase()}`;
            if (!seen.has(key)) {
              seen.add(key);
              found.push(c);
            }
          }
          accountCluster = cf.accountCluster;
        }
        droppedCount += cf.droppedCount;
      }

      // When Apollo returns 0 results, automatically retry with web discovery
      // so the user sees something useful rather than a blank list. Capture
      // the applied filters so the UI can explain which fields were too narrow.
      if (found.length === 0 && isWebSearchAvailable()) {
        console.log(`[discovery] Apollo returned 0 importable contacts (${unrevealedCount} unrevealed previews${offTopic ? `, ${apolloOffTopicWithheldCount ?? 0} off-topic withheld` : ""}) — falling back to web discovery`);
        // Hidden identities are not a filter failure; don't suggest changing
        // campaign targeting when Apollo already returned previews.
        apolloDiagnostics = unrevealedCount ? undefined : apolloResult.appliedFilters;
        fallbackReason = offTopicNotice
          ? `${offTopicNotice} Showing web research${company ? " restricted to the selected company" : ""} instead.`
          : unrevealedCount
          ? `Apollo returned ${unrevealedCount} ${previewNoun} with hidden surnames, not importable contacts. Revealing them requires Apollo enrichment; no enrichment was requested. Showing web research${company ? " restricted to the selected company" : ""} instead.`
          : company
          ? "Apollo returned no matches — showing web research restricted to the selected company."
          : "Apollo returned no matches for these filters — showing broadened web research results instead.";
        backend = "web";
        // Web fallback researches broadly instead of mirroring the filters
        // that already failed.
        input.broaden = true;
      } else if (found.length === 0 && offTopicNotice) {
        apolloDiagnostics = apolloResult.appliedFilters;
        fallbackReason = offTopicNotice;
      }
    } catch (err) {
      if (err instanceof ApolloDiscoveryError) {
        // Any Apollo error (not_available, api_error, 422 "Value too long", etc.)
        // falls back to web rather than surfacing a 500 to the user.
        console.warn(`[discovery] Apollo error (${err.code}) — falling back to web:`, err.message);
        apolloDiagnostics = undefined; // no filters to show since the call never succeeded
        fallbackReason = `Apollo search failed (${err.message}) — showing web discovery results instead.`;
        backend = "web";
        input.broaden = true;
      } else {
        throw err;
      }
    }
  }

  if (backend === "web") {
    if (!isWebSearchAvailable()) {
      throw new Error(webDiscoveryReason());
    }
    try {
      const web = await searchWeb(tenantDomain, input);
      found = web.candidates;
      droppedCount = web.droppedCount;
      usage = web.usage;
      searchCount = web.searchCount;
      model = web.model;
      provider = web.provider;
    } catch (err) {
      if (!apolloPreviews?.length) throw err;
      backend = "apollo";
      fallbackReason = apolloPreviewScope === "broadened"
        ? "Web research could not complete. Apollo previews from a broadened search (not exact matches) are available below for an optional, explicitly confirmed paid reveal."
        : "Web research could not complete. Matching Apollo previews are available below for an optional, explicitly confirmed paid reveal.";
    }
  }

  // Apply the same restriction to every backend and fallback, before scoring
  // or displaying importable candidates. Never infer employer from an email.
  if (company) found = found.filter(candidate => matchesDiscoveryCompany(candidate, company));
  const foundCount = found.length;

  // Dedup against prospects already on this campaign.
  const existing = await loadExistingCampaignPeople(campaign.id);

  const deduped = dedupeCandidates(found, existing);

  // Score each candidate against ALL campaign personas and keep the best
  // result. This mirrors prospector-service so discovery and research always
  // use the same scoring rules. Pass the original campaign targetingFilter
  // (not the already-flattened IcpCriteria) so buildIcpCriteria can correctly
  // merge each persona's own fields with the campaign-level targeting.
  const scored: ScoredDiscoveryCandidate[] = deduped.map((candidate) => ({
    candidate,
    scored: override
      ? scoreProspect(candidateToAttributes(candidate), rawCriteria)
      : scoreProspectAgainstAll(campaignPersonas, campaign.targetingFilter ?? undefined, candidateToAttributes(candidate)),
  }));
  scored.sort((a, b) => b.scored.score - a.scored.score);

  return { backend, candidates: scored, foundCount, droppedCount, usage, searchCount, model, provider, fallbackReason, apolloDiagnostics, expansionSummary, relaxationApplied, intentExpansion, accountCluster, apolloPreviews, apolloPreviewScope, apolloOffTopicWithheldCount };
}

/**
 * Import selected discovered candidates as `new` prospects on a campaign. The
 * geography/industry/segment/source facts ride in `signals` (where the scorer
 * and dossier already look), so research re-scores against the same evidence.
 */
export async function importDiscoveredProspects(
  tenantDomain: string,
  campaignId: string,
  candidates: DiscoveryCandidate[],
  ctx: { ownerUserId: string; marketId?: string | null; metadata?: unknown },
): Promise<{ imported: ProspectWithContact[]; skipped: number }> {
  // Validate the entire batch's reviewed settings before creating any contacts.
  const { signals: messagingSignals, ...metadata } = newProspectMetadata(ctx.metadata ?? {});
  const [campaign] = await db
    .select()
    .from(outreachCampaigns)
    .where(eq(outreachCampaigns.id, campaignId));
  if (!campaign || campaign.tenantDomain !== tenantDomain) {
    throw new Error("Campaign not found");
  }

  // Re-dedup at import time against the live campaign (the preview may be stale).
  const existing = await loadExistingCampaignPeople(campaign.id);
  const toInsert = dedupeCandidates(candidates, existing);
  const skipped = candidates.length - toInsert.length;

  if (toInsert.length === 0) return { imported: [], skipped };

  // Single contact table: find-or-create each person, then add the
  // campaign-membership row referencing the contact.
  const membershipIds: string[] = [];
  for (const c of toInsert) {
    const { contactId } = await ensureContactForPerson(tenantDomain, {
      name: c.name,
      title: c.title ?? null,
      companyName: c.companyName ?? null,
      email: c.email ?? null,
      linkedinUrl: c.linkedinUrl ?? null,
    }, "sales_discovery");
    const { membershipId, created } = await addCampaignMembership({
      campaignId: campaign.id,
      tenantDomain,
      marketId: ctx.marketId ?? null,
      contactId,
      source: c.source, // "web" | "salesnav"
      signals: {
        geography: c.geography ?? undefined,
        industry: c.industry ?? undefined,
        segment: c.segment ?? undefined,
        sources: c.sourceUrl ? [c.sourceUrl] : undefined,
        discoveryConfidence: c.confidence ?? undefined,
        ...messagingSignals,
      },
      ownerUserId: ctx.ownerUserId,
      status: "new" as const,
      ...metadata,
    });
    if (!created) continue; // already on this campaign (retried import)
    membershipIds.push(membershipId);
  }

  const imported = await getProspectsWithContacts(membershipIds);
  return { imported, skipped };
}

/** Person fields of everyone already on the campaign (for dedupe). */
async function loadExistingCampaignPeople(campaignId: string) {
  const rows = await db
    .select({
      email: marketingContacts.email,
      linkedinUrl: marketingContacts.linkedinUrl,
      firstName: marketingContacts.firstName,
      lastName: marketingContacts.lastName,
      companyName: marketingContacts.company,
    })
    .from(prospects)
    .innerJoin(marketingContacts, eq(marketingContacts.id, prospects.contactId))
    .where(eq(prospects.campaignId, campaignId));
  return rows.map((r) => ({
    email: r.email,
    linkedinUrl: r.linkedinUrl,
    name: [r.firstName, r.lastName].filter(Boolean).join(" "),
    companyName: r.companyName,
  }));
}
