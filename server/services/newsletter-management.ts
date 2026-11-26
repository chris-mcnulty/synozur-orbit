import { and, count, desc, eq, ilike, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { campaigns, generatedEmails } from "@shared/schema";
import { db } from "../db";
import { buildPaginatedEnvelope, toContainsPattern } from "../utils/pagination";

const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Choose a valid date");
export const newsletterListQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(200).default(""),
  status: z.enum(["all", "draft", "approved", "scheduled", "sent"]).default("all"),
  label: z.string().max(200).default("all"),
  campaignId: z.string().max(100).default("all"),
  from: calendarDate.optional(),
  to: calendarDate.optional(),
}).refine(query => !query.from || !query.to || query.from <= query.to, {
  message: "The end date must not precede the start date",
});

export type NewsletterScope = { tenantDomain: string; marketId: string | null };
const scopeWhere = (scope: NewsletterScope) => and(
  eq(generatedEmails.tenantDomain, scope.tenantDomain),
  sql`${generatedEmails.marketId} IS NOT DISTINCT FROM ${scope.marketId}`,
);

// One expression drives both filtering and badges. No body or rendered
// sections are loaded to decide lifecycle.
const newsletterStage = sql<string>`CASE
  WHEN ${generatedEmails.sentAt} IS NOT NULL OR ${generatedEmails.status} = 'sent' THEN 'sent'
  WHEN ${generatedEmails.scheduledAt} IS NOT NULL OR ${generatedEmails.status} = 'scheduled' THEN 'scheduled'
  WHEN ${generatedEmails.status} = 'approved' THEN 'approved'
  ELSE 'draft' END`;

export const newsletterSummaryColumns = {
  id: generatedEmails.id,
  subject: generatedEmails.subject,
  platform: generatedEmails.platform,
  tone: generatedEmails.tone,
  label: generatedEmails.label,
  status: generatedEmails.status,
  campaignId: generatedEmails.campaignId,
  scheduledAt: generatedEmails.scheduledAt,
  sentAt: generatedEmails.sentAt,
  createdAt: generatedEmails.createdAt,
  updatedAt: generatedEmails.updatedAt,
  hubspotEmailId: generatedEmails.hubspotEmailId,
  hubspotEmailUrl: generatedEmails.hubspotEmailUrl,
  abTestEnabled: generatedEmails.abTestEnabled,
  abWinnerVariantLabel: generatedEmails.abWinnerVariantLabel,
  abWinnerDeclaredAt: generatedEmails.abWinnerDeclaredAt,
  fontFamily: generatedEmails.fontFamily,
  sourceAssetIds: generatedEmails.sourceAssetIds,
  stage: newsletterStage,
};

export async function listSavedNewsletters(scope: NewsletterScope, input: unknown) {
  const query = newsletterListQuery.parse(input);
  const conditions = [scopeWhere(scope)];
  if (query.q) {
    const pattern = toContainsPattern(query.q);
    conditions.push(or(ilike(generatedEmails.subject, pattern), ilike(generatedEmails.label, pattern)));
  }
  if (query.status !== "all") conditions.push(sql`${newsletterStage} = ${query.status}`);
  if (query.label === "__unlabeled") conditions.push(sql`(${generatedEmails.label} IS NULL OR ${generatedEmails.label} = '')`);
  else if (query.label !== "all") conditions.push(eq(generatedEmails.label, query.label));
  if (query.campaignId !== "all") conditions.push(eq(generatedEmails.campaignId, query.campaignId));
  // Dates filter creation time, with an inclusive end day and a UTC boundary
  // independent of whichever timezone the application server uses.
  if (query.from) conditions.push(sql`${generatedEmails.createdAt} >= ${`${query.from}T00:00:00`}::timestamp`);
  if (query.to) conditions.push(sql`${generatedEmails.createdAt} < (${`${query.to}T00:00:00`}::timestamp + interval '1 day')`);
  const where = and(...conditions);
  const [items, totals] = await Promise.all([
    db.select(newsletterSummaryColumns).from(generatedEmails).where(where)
      .orderBy(desc(generatedEmails.createdAt), desc(generatedEmails.id))
      .limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(generatedEmails).where(where),
  ]);
  return buildPaginatedEnvelope(items, Number(totals[0]?.total ?? 0), query);
}

export async function getSavedNewsletter(scope: NewsletterScope, id: string) {
  const [row] = await db.select().from(generatedEmails)
    .where(and(scopeWhere(scope), eq(generatedEmails.id, id))).limit(1);
  return row;
}

export async function getNewsletterFilters(scope: NewsletterScope) {
  const [labels, campaignOptions] = await Promise.all([
    db.selectDistinct({ label: generatedEmails.label }).from(generatedEmails)
      .where(and(scopeWhere(scope), isNotNull(generatedEmails.label), ne(generatedEmails.label, "")))
      .orderBy(generatedEmails.label),
    db.selectDistinct({ id: campaigns.id, name: campaigns.name }).from(campaigns)
      .innerJoin(generatedEmails, eq(generatedEmails.campaignId, campaigns.id))
      .where(and(scopeWhere(scope), eq(campaigns.tenantDomain, scope.tenantDomain),
        sql`${campaigns.marketId} IS NOT DISTINCT FROM ${scope.marketId}`))
      .orderBy(campaigns.name, campaigns.id),
  ]);
  return { labels: labels.map(row => row.label!), campaigns: campaignOptions };
}
