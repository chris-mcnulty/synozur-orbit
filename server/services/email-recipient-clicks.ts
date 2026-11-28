/**
 * Per-recipient click attribution for Orbit's own HTTPS /r/<slug> links.
 *
 * Each outbound send wraps links once (shared slugs). At delivery time the
 * recipient's existing unsubscribe token is appended as `?e=<token>` so the
 * redirect handler can attribute the click without SendGrid's HTTP-only
 * click-tracking hop. Recording is best-effort and first-click only, matching
 * the SendGrid webhook semantics so both sources never double-count.
 */
import { db } from "../db";
import { and, eq, sql } from "drizzle-orm";
import { emailSendRecipients, emailSends, marketingAuditLog } from "@shared/schema";
import { pushEmailTimelineEvent } from "./hubspot-timeline";
import { timelineEventId } from "./hubspot-email-sync-core";

export const RECIPIENT_CLICK_PARAM = "e";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Append the recipient token to Orbit redirect links on `baseUrl` only.
 * Links that already carry an `e=` parameter are left unchanged (idempotent).
 * Works for both HTML (`&amp;`-encoded) and plain-text bodies.
 */
export function tagRecipientLinks(content: string, baseUrl: string, token: string): string {
  if (!content || !token) return content;
  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    return content;
  }
  const pattern = new RegExp(
    `${escapeRegExp(origin)}/r/([A-Za-z0-9_-]{4,32})(\\?[^\\s"'<>#]*)?(#[^\\s"'<>]*)?`,
    "g",
  );
  const encoded = encodeURIComponent(token);
  return content.replace(pattern, (full, slug: string, query: string | undefined, hash: string | undefined) => {
    const q = query ?? "";
    if (/[?&](?:amp;)?e=/.test(q)) return full;
    const sep = q ? (q.includes("&amp;") ? "&amp;" : "&") : "?";
    return `${origin}/r/${slug}${q}${sep}${RECIPIENT_CLICK_PARAM}=${encoded}${hash ?? ""}`;
  });
}

type ClickRecipient = typeof emailSendRecipients.$inferSelect;

/**
 * First-click recording shared by the SendGrid webhook and the /r/ redirect.
 * Returns true when this call recorded the recipient's first click.
 */
export async function recordRecipientFirstClick(
  recipient: ClickRecipient,
  url: string | null,
  now: Date = new Date(),
): Promise<boolean> {
  if (recipient.clickedAt) return false;
  const updated = await db.update(emailSendRecipients).set({
    clickedAt: now,
    clickCount: 1,
  }).where(and(
    eq(emailSendRecipients.id, recipient.id),
    sql`${emailSendRecipients.clickedAt} IS NULL`,
  )).returning({ id: emailSendRecipients.id });
  if (updated.length === 0) return false;

  await db.update(emailSends).set({
    clickCount: sql`${emailSends.clickCount} + 1`,
  }).where(eq(emailSends.id, recipient.sendId));
  await db.insert(marketingAuditLog).values({
    tenantDomain: recipient.tenantDomain,
    action: "email_click",
    entityType: "email_send_recipient",
    entityId: recipient.id,
    status: "ok",
    message: url ? `Clicked ${url}` : "Clicked link",
    details: { email: recipient.email, sendId: recipient.sendId, url },
  });
  if (recipient.hubspotContactId && recipient.sendId) {
    try {
      await pushEmailTimelineEvent(recipient.tenantDomain, {
        contactId: recipient.hubspotContactId,
        eventKey: "email_clicked",
        eventId: timelineEventId(recipient.sendId, recipient.id, "email_clicked"),
        tokens: { sendId: recipient.sendId, clickCount: 1, url: url ?? "" },
        occurredAt: now,
      });
    } catch { /* best-effort */ }
  }
  return true;
}

/**
 * Attribute a redirect click to a send recipient. The token must belong to a
 * recipient of the same tenant as the link; anything else is ignored.
 */
export async function recordRedirectClick(opts: {
  token: string;
  linkTenantDomain: string;
  destinationUrl: string;
}): Promise<boolean> {
  const token = opts.token.trim();
  if (!token || token.length > 128) return false;
  const [recipient] = await db.select().from(emailSendRecipients)
    .where(eq(emailSendRecipients.unsubscribeToken, token))
    .limit(1);
  if (!recipient || recipient.tenantDomain !== opts.linkTenantDomain) return false;
  return recordRecipientFirstClick(recipient, opts.destinationUrl);
}
