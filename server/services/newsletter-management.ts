import { and, count, desc, eq, ilike, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { campaigns, emailRecipientLists, emailSenderIdentities, generatedEmails, marketingSegments } from "@shared/schema";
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
  senderIdentityId: generatedEmails.senderIdentityId,
  senderIdentityName: emailSenderIdentities.name,
  senderIdentityEmail: emailSenderIdentities.email,
  marketingSegmentId: generatedEmails.marketingSegmentId,
  marketingSegmentName: marketingSegments.name,
  recipientListId: generatedEmails.recipientListId,
  recipientListName: emailRecipientLists.name,
  stage: newsletterStage,
};

type OptionalIdResult =
  | { provided: false }
  | { provided: true; value: string | null }
  | { error: string };

function normalizeOptionalId(raw: unknown, label: string): OptionalIdResult {
  if (raw === undefined) return { provided: false };
  if (raw === null || raw === "") return { provided: true, value: null };
  if (typeof raw !== "string") return { error: `Choose a valid ${label}.` };
  const trimmed = raw.trim();
  if (!trimmed) return { provided: true, value: null };
  if (trimmed.length > 100) return { error: `Choose a valid ${label}.` };
  return { provided: true, value: trimmed };
}

export type DraftDeliveryTargetInput = {
  senderIdentityId?: unknown;
  marketingSegmentId?: unknown;
  recipientListId?: unknown;
};

export type DraftDeliveryTargetValidationResult =
  | {
      ok: true;
      values: {
        senderIdentityId?: string | null;
        marketingSegmentId?: string | null;
        recipientListId?: string | null;
      };
    }
  | { ok: false; status: number; error: string };

/**
 * Validates optional draft-level sender identity and audience target IDs against
 * the active tenant/market scope and enforces mutual exclusivity between a saved
 * audience (marketing segment) and a recipient list.
 */
export async function validateDraftDeliveryTargets(
  scope: NewsletterScope,
  input: DraftDeliveryTargetInput,
  mode: "create" | "patch",
): Promise<DraftDeliveryTargetValidationResult> {
  const sender = normalizeOptionalId(input.senderIdentityId, "sender identity");
  if ("error" in sender) return { ok: false, status: 400, error: sender.error };

  const segment = normalizeOptionalId(input.marketingSegmentId, "audience");
  if ("error" in segment) return { ok: false, status: 400, error: segment.error };

  const list = normalizeOptionalId(input.recipientListId, "recipient list");
  if ("error" in list) return { ok: false, status: 400, error: list.error };

  if (segment.provided && segment.value && list.provided && list.value) {
    return { ok: false, status: 400, error: "Choose either an audience or a recipient list, not both." };
  }

  if (sender.provided && sender.value) {
    const [row] = await db.select({ id: emailSenderIdentities.id })
      .from(emailSenderIdentities)
      .where(and(
        eq(emailSenderIdentities.id, sender.value),
        eq(emailSenderIdentities.tenantDomain, scope.tenantDomain),
      ))
      .limit(1);
    if (!row) return { ok: false, status: 400, error: "Sender identity not found in this workspace." };
  }

  if (segment.provided && segment.value) {
    const [row] = await db.select({ id: marketingSegments.id })
      .from(marketingSegments)
      .where(and(
        eq(marketingSegments.id, segment.value),
        eq(marketingSegments.tenantDomain, scope.tenantDomain),
      ))
      .limit(1);
    if (!row) return { ok: false, status: 400, error: "Audience not found in this workspace." };
  }

  if (list.provided && list.value) {
    const [row] = await db.select({ id: emailRecipientLists.id })
      .from(emailRecipientLists)
      .where(and(
        eq(emailRecipientLists.id, list.value),
        eq(emailRecipientLists.tenantDomain, scope.tenantDomain),
        sql`${emailRecipientLists.marketId} IS NOT DISTINCT FROM ${scope.marketId}`,
      ))
      .limit(1);
    if (!row) return { ok: false, status: 400, error: "Recipient list not found in this workspace." };
  }

  const values: {
    senderIdentityId?: string | null;
    marketingSegmentId?: string | null;
    recipientListId?: string | null;
  } = {};

  if (sender.provided) values.senderIdentityId = sender.value;
  if (segment.provided) values.marketingSegmentId = segment.value;
  if (list.provided) values.recipientListId = list.value;

  if (mode === "patch") {
    if (segment.provided && segment.value && !list.provided) {
      values.recipientListId = null;
    } else if (list.provided && list.value && !segment.provided) {
      values.marketingSegmentId = null;
    }
  }

  return { ok: true, values };
}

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
    db.select(newsletterSummaryColumns).from(generatedEmails)
      .leftJoin(emailSenderIdentities, and(
        eq(emailSenderIdentities.id, generatedEmails.senderIdentityId),
        eq(emailSenderIdentities.tenantDomain, scope.tenantDomain),
      ))
      .leftJoin(marketingSegments, and(
        eq(marketingSegments.id, generatedEmails.marketingSegmentId),
        eq(marketingSegments.tenantDomain, scope.tenantDomain),
      ))
      .leftJoin(emailRecipientLists, and(
        eq(emailRecipientLists.id, generatedEmails.recipientListId),
        eq(emailRecipientLists.tenantDomain, scope.tenantDomain),
        sql`${emailRecipientLists.marketId} IS NOT DISTINCT FROM ${scope.marketId}`,
      ))
      .where(where)
      .orderBy(desc(generatedEmails.createdAt), desc(generatedEmails.id))
      .limit(query.pageSize).offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(generatedEmails).where(where),
  ]);
  return buildPaginatedEnvelope(items, Number(totals[0]?.total ?? 0), query);
}

export async function getSavedNewsletter(scope: NewsletterScope, id: string) {
  const [row] = await db.select({
    email: generatedEmails,
    senderIdentityName: emailSenderIdentities.name,
    senderIdentityEmail: emailSenderIdentities.email,
    marketingSegmentName: marketingSegments.name,
    recipientListName: emailRecipientLists.name,
  })
    .from(generatedEmails)
    .leftJoin(emailSenderIdentities, and(
      eq(emailSenderIdentities.id, generatedEmails.senderIdentityId),
      eq(emailSenderIdentities.tenantDomain, scope.tenantDomain),
    ))
    .leftJoin(marketingSegments, and(
      eq(marketingSegments.id, generatedEmails.marketingSegmentId),
      eq(marketingSegments.tenantDomain, scope.tenantDomain),
    ))
    .leftJoin(emailRecipientLists, and(
      eq(emailRecipientLists.id, generatedEmails.recipientListId),
      eq(emailRecipientLists.tenantDomain, scope.tenantDomain),
      sql`${emailRecipientLists.marketId} IS NOT DISTINCT FROM ${scope.marketId}`,
    ))
    .where(and(scopeWhere(scope), eq(generatedEmails.id, id)))
    .limit(1);
  if (!row) return undefined;
  return {
    ...row.email,
    senderIdentityName: row.senderIdentityName ?? null,
    senderIdentityEmail: row.senderIdentityEmail ?? null,
    marketingSegmentName: row.marketingSegmentName ?? null,
    recipientListName: row.recipientListName ?? null,
  };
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
