import { randomBytes } from "crypto";
import { and, desc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { contentAssets, outreachAssetLinks, outreachCampaigns, outreachTouches, prospects, type OutreachAssetLink } from "@shared/schema";
import { db } from "../db";
import { shouldRecordTimelineOpen } from "./outreach-collateral-core";

/** 24 random bytes as base64url: 32 unguessable URL-safe characters. */
export function newAssetLinkToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * This person's link to a pack item, created on first use and reused after,
 * so every draft (and resend) carries the same link and opens add up.
 */
export async function getOrCreateAssetLink(input: {
  tenantDomain: string; campaignId: string; prospectId: string; resourceId: string; contentAssetId: string | null;
}): Promise<OutreachAssetLink> {
  await db.insert(outreachAssetLinks).values({ ...input, token: newAssetLinkToken() })
    .onConflictDoNothing({ target: [outreachAssetLinks.prospectId, outreachAssetLinks.resourceId] });
  const [link] = await db.select().from(outreachAssetLinks).where(and(
    eq(outreachAssetLinks.prospectId, input.prospectId), eq(outreachAssetLinks.resourceId, input.resourceId)));
  return link;
}

/** A link with what it opens and whose it is, or null when the token is unknown. */
export async function resolveAssetLink(token: string) {
  const [row] = await db.select({ link: outreachAssetLinks, asset: contentAssets, contactId: prospects.contactId, campaignName: outreachCampaigns.name })
    .from(outreachAssetLinks)
    .leftJoin(contentAssets, eq(contentAssets.id, outreachAssetLinks.contentAssetId))
    .innerJoin(prospects, eq(prospects.id, outreachAssetLinks.prospectId))
    .innerJoin(outreachCampaigns, eq(outreachCampaigns.id, outreachAssetLinks.campaignId))
    .where(eq(outreachAssetLinks.token, token));
  return row ?? null;
}

/**
 * Count an open (bots excluded by the caller) and, on the first open and then
 * at most daily, add it to the contact's timeline.
 */
export async function recordAssetOpen(resolved: NonNullable<Awaited<ReturnType<typeof resolveAssetLink>>>, now = new Date()) {
  const { link, asset } = resolved;
  await db.update(outreachAssetLinks).set({
    openCount: sql`${outreachAssetLinks.openCount} + 1`,
    firstOpenedAt: link.firstOpenedAt ?? now,
    lastOpenedAt: now,
  }).where(eq(outreachAssetLinks.id, link.id));
  if (!shouldRecordTimelineOpen(link.lastOpenedAt, now)) return;
  const { appendContactEvent } = await import("./marketing-contact-service");
  await appendContactEvent({
    contactId: resolved.contactId,
    tenantDomain: link.tenantDomain,
    eventType: "asset_open",
    source: "sales_outreach",
    occurredAt: now,
    metadata: { assetTitle: asset?.title ?? "Shared collateral", campaignId: link.campaignId, campaignName: resolved.campaignName },
  });
}

/** What this person has opened in this campaign, most recent first. */
export async function prospectAssetOpens(prospectId: string) {
  const rows = await db.select({
    title: contentAssets.title, openCount: outreachAssetLinks.openCount,
    firstOpenedAt: outreachAssetLinks.firstOpenedAt, lastOpenedAt: outreachAssetLinks.lastOpenedAt,
  }).from(outreachAssetLinks)
    .leftJoin(contentAssets, eq(contentAssets.id, outreachAssetLinks.contentAssetId))
    .where(and(eq(outreachAssetLinks.prospectId, prospectId), gt(outreachAssetLinks.openCount, 0), isNotNull(outreachAssetLinks.lastOpenedAt)))
    .orderBy(desc(outreachAssetLinks.lastOpenedAt));
  return rows.map((r) => ({ title: r.title ?? "Shared collateral", openCount: r.openCount, firstOpenedAt: r.firstOpenedAt!, lastOpenedAt: r.lastOpenedAt! }));
}

/**
 * Per pack item: how many people it went to (a draft featuring it was approved
 * or sent; links are created at drafting, so they'd overcount), and how many
 * people opened it.
 */
export async function packOpenCounts(campaignId: string): Promise<Map<string, { sent: number; opened: number }>> {
  const sentRows = await db.select({
    resourceId: outreachTouches.resourceId,
    people: sql<number>`count(distinct ${outreachTouches.prospectId})::int`,
  }).from(outreachTouches)
    .where(and(eq(outreachTouches.campaignId, campaignId), isNotNull(outreachTouches.resourceId),
      inArray(outreachTouches.status, ["approved", "sent", "replied", "bounced"])))
    .groupBy(outreachTouches.resourceId);
  const openedRows = await db.select({
    resourceId: outreachAssetLinks.resourceId,
    people: sql<number>`count(*)::int`,
  }).from(outreachAssetLinks)
    .where(and(eq(outreachAssetLinks.campaignId, campaignId), isNotNull(outreachAssetLinks.resourceId), gt(outreachAssetLinks.openCount, 0)))
    .groupBy(outreachAssetLinks.resourceId);
  const counts = new Map<string, { sent: number; opened: number }>();
  for (const r of sentRows) counts.set(r.resourceId!, { sent: Number(r.people), opened: 0 });
  for (const r of openedRows) {
    const current = counts.get(r.resourceId!) ?? { sent: 0, opened: 0 };
    // A link can be opened before its draft's status catches up (e.g. sent by
    // hand from Outlook), so never show more openers than recipients.
    counts.set(r.resourceId!, { sent: Math.max(current.sent, Number(r.people)), opened: Number(r.people) });
  }
  return counts;
}
