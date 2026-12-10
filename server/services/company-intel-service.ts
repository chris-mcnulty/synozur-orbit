import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { db } from "../db";
import { activity, battlecards, companyProfiles, competitors, marketingContacts, organizations } from "@shared/schema";
import {
  buildCompanyIntelSummary, companyIntelFingerprint, fresherTimestamp, isCompanyIntelStale, matchTrackedCompany,
  stringList, type CompanyIntelFacts, type CompanyMatchBasis, type TrackedCompanyCandidate, type TrackedCompanyKind,
} from "./company-intel-core";
import { isCrawlQueuedForTarget } from "./job-queue";

/** What the compose UI needs to offer (and the composer needs to include) company intelligence. */
export interface ProspectCompanyIntel {
  kind: TrackedCompanyKind;
  id: string;
  name: string;
  basis: CompanyMatchBasis;
  freshAt: Date | null;
  stale: boolean;
  /** Competitor auto-paused or manually excluded from scheduled crawling. */
  paused: boolean;
  refreshQueued: boolean;
  summary: string;
  fingerprint: string;
}

const RECENT_ACTIVITY_DAYS = 90;

/**
 * Match a prospect to a tracked company in the same tenant and market and
 * return a compact intelligence summary. Returns null when nothing matches.
 * Every query is tenant-scoped; candidates from other tenants are never read.
 */
export async function findProspectCompanyIntel(input: {
  tenantDomain: string;
  marketId: string | null;
  isDefaultMarket?: boolean;
  email?: string | null;
  companyName?: string | null;
  website?: string | null;
}, now: Date = new Date()): Promise<ProspectCompanyIntel | null> {
  const { tenantDomain, marketId } = input;
  if (!marketId) return null;

  const compRows = await db.select({ c: competitors, orgDomain: organizations.canonicalDomain })
    .from(competitors)
    .leftJoin(organizations, eq(organizations.id, competitors.organizationId))
    .where(and(eq(competitors.tenantDomain, tenantDomain), eq(competitors.marketId, marketId), isNull(competitors.projectId)))
    .orderBy(desc(competitors.createdAt));
  const profileRows = await db.select({ p: companyProfiles, orgDomain: organizations.canonicalDomain })
    .from(companyProfiles)
    .leftJoin(organizations, eq(organizations.id, companyProfiles.organizationId))
    .where(and(eq(companyProfiles.tenantDomain, tenantDomain),
      input.isDefaultMarket ? or(eq(companyProfiles.marketId, marketId), isNull(companyProfiles.marketId)) : eq(companyProfiles.marketId, marketId)));

  const candidates: TrackedCompanyCandidate[] = [
    ...compRows.filter((r) => r.c.status !== "deleted").map((r) => ({ kind: "competitor" as const, id: r.c.id, name: r.c.name, url: r.c.url, orgDomain: r.orgDomain, tenantDomain: r.c.tenantDomain })),
    ...profileRows.map((r) => ({ kind: "company_profile" as const, id: r.p.id, name: r.p.companyName, url: r.p.websiteUrl, orgDomain: r.orgDomain, tenantDomain: r.p.tenantDomain })),
  ];
  const match = matchTrackedCompany(input, candidates, tenantDomain);
  if (!match) return null;
  const { company, basis } = match;

  const since = new Date(now.getTime() - RECENT_ACTIVITY_DAYS * 86_400_000);
  const recentActivity = await db.select({ summary: activity.summary, description: activity.description, date: activity.date, createdAt: activity.createdAt })
    .from(activity)
    .where(and(eq(activity.tenantDomain, tenantDomain),
      company.kind === "competitor" ? eq(activity.competitorId, company.id) : eq(activity.companyProfileId, company.id)))
    .orderBy(desc(activity.createdAt))
    .limit(10);
  const recentChanges = stringList(
    recentActivity.filter((a) => a.createdAt >= since).map((a) => a.summary || a.description), 4, 220);

  let facts: CompanyIntelFacts;
  let freshAt: Date | null;
  let paused = false;
  if (company.kind === "competitor") {
    const row = compRows.find((r) => r.c.id === company.id)!.c;
    const [org] = row.organizationId
      ? await db.select({ lastFullCrawl: organizations.lastFullCrawl }).from(organizations).where(eq(organizations.id, row.organizationId))
      : [];
    freshAt = fresherTimestamp(row.lastFullCrawl, org?.lastFullCrawl);
    paused = row.excludeFromCrawl;
    const cards = await db.select().from(battlecards)
      .where(and(eq(battlecards.competitorId, row.id), eq(battlecards.tenantDomain, tenantDomain), inArray(battlecards.status, ["published", "draft"])))
      .orderBy(desc(battlecards.updatedAt));
    const card = cards.find((c) => c.status === "published") ?? cards[0];
    const analysis = (row.analysisData ?? {}) as Record<string, unknown>;
    const quick = (card?.quickStats ?? {}) as Record<string, unknown>;
    facts = {
      name: row.name, kind: "competitor",
      positioning: (analysis.summary ?? analysis.valueProposition ?? analysis.positioning) as string | undefined,
      industry: row.industry, headquarters: row.headquarters, employeeCount: row.employeeCount,
      recentChanges,
      news: stringList((row.blogSnapshot as any)?.latestTitles, 3, 160),
      weaknesses: stringList(card?.weaknesses, 3),
      talkingPoints: [...stringList(card?.ourAdvantages, 2), ...stringList(card?.talkTracks, 1)],
      marketContext: (quick.marketPosition ?? analysis.marketPosition ?? analysis.targetAudience) as string | undefined,
    };
  } else {
    const row = profileRows.find((r) => r.p.id === company.id)!.p;
    freshAt = fresherTimestamp(row.lastFullCrawl, row.lastAnalysis);
    const analysis = (row.analysisData ?? {}) as Record<string, unknown>;
    facts = {
      name: row.companyName, kind: "company_profile",
      positioning: (row.description ?? analysis.valueProposition ?? analysis.summary) as string | undefined,
      industry: row.industry, headquarters: row.headquarters, employeeCount: row.employeeCount,
      recentChanges,
      news: stringList((row.blogSnapshot as any)?.latestTitles, 3, 160),
      marketContext: analysis.targetAudience as string | undefined,
    };
  }

  const summary = buildCompanyIntelSummary(facts);
  return {
    kind: company.kind,
    id: company.id,
    name: company.name,
    basis,
    freshAt,
    stale: isCompanyIntelStale(freshAt, now),
    paused,
    refreshQueued: isCrawlQueuedForTarget(company.id, tenantDomain),
    summary,
    fingerprint: companyIntelFingerprint({ kind: company.kind, id: company.id, freshAt, summary }),
  };
}

/** Best-effort company website stored on a contact by imports (never required). */
export function contactWebsite(metadata: unknown): string | null {
  const m = (metadata ?? {}) as Record<string, unknown>;
  const v = m.website ?? m.companyWebsite ?? m.companyDomain;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Tracked-company match + intel for a prospect (tenant + market scoped). */
export async function loadProspectCompanyIntel(
  tenantDomain: string,
  prospect: { contactId: string; email?: string | null; companyName?: string | null },
  marketId: string | null,
  isDefaultMarket?: boolean,
): Promise<ProspectCompanyIntel | null> {
  const [contact] = await db.select({ metadata: marketingContacts.metadata }).from(marketingContacts)
    .where(and(eq(marketingContacts.id, prospect.contactId), eq(marketingContacts.tenantDomain, tenantDomain)));
  return findProspectCompanyIntel({
    tenantDomain, marketId, isDefaultMarket,
    email: prospect.email, companyName: prospect.companyName, website: contactWebsite(contact?.metadata),
  });
}
