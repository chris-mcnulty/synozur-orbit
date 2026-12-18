/**
 * Marketing Delivery Routes — Task #97
 *
 * Endpoints for direct social publishing & email campaign delivery:
 *   - POST   /api/social-accounts/:id/oauth/connect       → returns redirect URL
 *   - GET    /api/social-accounts/oauth/callback          → completes OAuth
 *   - POST   /api/social-accounts/:id/disconnect          → wipes tokens
 *   - POST   /api/generated-posts/:id/publish             → publish-now
 *   - GET    /api/generated-posts/:id/publish-attempts    → audit trail
 *   - GET    /api/email-recipient-lists                   → list/create/edit
 *   - POST   /api/email-recipient-lists
 *   - PATCH  /api/email-recipient-lists/:id
 *   - DELETE /api/email-recipient-lists/:id
 *   - GET    /api/email-recipient-lists/:id/recipients
 *   - POST   /api/email-recipient-lists/:id/recipients    (single + bulk)
 *   - DELETE /api/email-recipient-lists/:id/recipients/:rid
 *   - GET    /api/email-suppressions
 *   - POST   /api/email-suppressions
 *   - DELETE /api/email-suppressions/:id
 *   - GET    /api/email-sends                              (Sends tab)
 *   - GET    /api/email-sends/:id
 *   - POST   /api/generated-emails/:id/send                (dispatch send)
 *   - GET    /u/:token                                     (public unsub – HTML)
 *   - POST   /u/:token                                     (public unsub – action)
 *   - POST   /api/webhooks/sendgrid                        (delivery events)
 *   - GET    /api/marketing-audit-log                      (admin audit)
 *
 * The `/u/:token` and `/api/webhooks/sendgrid` handlers are PUBLIC — they
 * must be registered BEFORE the auth middleware in the main routes file.
 * Everything else is gated by `directPublishing` / `directEmailDelivery`
 * via `checkFeatureAccessAsync`.
 */

import type { Express, Request, Response } from "express";
import { db } from "../db";
import { contactChangeActor, setContactChangeActor } from "../services/contact-change-history";
import { and, eq, ne, desc, inArray, sql, notInArray, isNull } from "drizzle-orm";
import { randomBytes } from "crypto";
import { testRecipientsSchema } from "@shared/audience-selection";
import { sendTestCopies } from "../services/email-test-copies";
import {
  socialAccounts,
  socialPublishAttempts,
  generatedPosts,
  generatedEmails,
  emailCampaignVariants,
  emailRecipientLists,
  emailRecipients,
  emailSuppressions,
  emailSends,
  emailSendRecipients,
  emailSenderIdentities,
  emailSubscriptionTypes,
  emailSubscriptionPreferences,
  marketingAuditLog,
  marketingContacts,
  prospects,
} from "@shared/schema";
import { resolveTokensPreview, KNOWN_TOKENS } from "../services/email-ab-test";
import { getRequestContext } from "../context";
import { storage } from "../storage";
import { checkFeatureAccessAsync } from "../services/plan-policy";
import { encryptSecret } from "../utils/encryption";
import { getPublisher } from "../services/social-publishers";
import { publishPostNow } from "../services/marketing-publish-worker";
import {
  dispatchEmailSend,
  previewListDeliverability,
  verifyUnsubscribeToken,
  verifySendGridWebhook,
} from "../services/email-campaign-sender";
import { LinkedInPublisher } from "../services/social-publishers/linkedin";
import { decryptSecret } from "../utils/encryption";
import { pushEmailTimelineEvent } from "../services/hubspot-timeline";
import { timelineEventId, type TimelineEventKey } from "../services/hubspot-email-sync-core";
import { enqueueConsentOptOut } from "../services/hubspot-consent-outbox";
import { isHubspotGoverned } from "../services/hubspot-email-sync";
import { importedDeliveryBlocks } from "../services/contact-import-protection-service";
import { preferenceCenterHtml, renderPublicEmailPage, type EmailPageBrand } from "../services/public-email-pages";
import { secureEmailBaseUrl } from "../services/email-public-origin";
import { recordRecipientFirstClick } from "../services/email-recipient-clicks";
import { buildExternalSendRow, mergeSendHistory } from "../services/email-sends-history-core";
import { emailSendReportingCounts, emailSendRecipientCounts } from "../services/email-send-reporting";
import {
  alignOAuthResultToExistingIdentity,
  consolidateDuplicateConnectionsFromOAuth,
  recoverPreviousConnectionManually,
} from "../services/social-connection-recovery";

/** Branding is decorative: a branding outage must never prevent an opt-out. */
async function loadEmailPageBrand(tenantDomain: string): Promise<EmailPageBrand | undefined> {
  try {
    const tenant = await storage.getTenantByDomain(tenantDomain);
    if (!tenant) return undefined;
    return { name: tenant.name, logoUrl: tenant.logoUrl, primaryColor: tenant.primaryColor, secondaryColor: tenant.secondaryColor };
  } catch (err: any) {
    console.warn("[Preferences] Sender branding unavailable:", err?.message);
    return undefined;
  }
}

/**
 * Best-effort mirror of a recipient engagement event to its HubSpot contact
 * timeline (marketing-email sync Phase 2). No-ops when the recipient has no
 * resolved contact or no timeline template is configured. Never throws.
 */
async function pushRecipientTimeline(
  recipient: any,
  eventKey: TimelineEventKey,
  tokens: Record<string, string | number>,
  occurredAt: Date,
): Promise<void> {
  if (!recipient?.hubspotContactId || !recipient?.sendId) return;
  try {
    await pushEmailTimelineEvent(recipient.tenantDomain, {
      contactId: recipient.hubspotContactId,
      eventKey,
      eventId: timelineEventId(recipient.sendId, recipient.id, eventKey),
      tokens: { sendId: recipient.sendId, ...tokens },
      occurredAt,
    });
  } catch { /* best-effort */ }
}

// ─── helpers ─────────────────────────────────────────────────────────────────

async function getTenantPlan(tenantDomain: string): Promise<string> {
  const tenant = await storage.getTenantByDomain(tenantDomain);
  return tenant?.plan ?? "free";
}

async function guardFeature(req: Request, res: Response, feature: string): Promise<boolean> {
  if (!req.session.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return false;
  }
  try {
    const ctx = await getRequestContext(req);
    const plan = await getTenantPlan(ctx.tenantDomain);
    const gate = await checkFeatureAccessAsync(plan, feature);
    if (!gate.allowed) {
      res.status(403).json({ error: gate.reason, upgradeRequired: gate.upgradeRequired, requiredPlan: gate.requiredPlan });
      return false;
    }
    return true;
  } catch (err: any) {
    const status = (err && typeof err === "object" && "status" in err) ? (err.status as number) : 500;
    res.status(status).json({ error: status === 401 ? "Not authenticated" : status === 403 ? "Forbidden" : "Internal server error" });
    return false;
  }
}

function getBaseUrl(req: Request): string {
  const proto = (req.headers["x-forwarded-proto"] as string) || req.protocol || "https";
  const host = req.get("host");
  return `${proto}://${host}`;
}

// In-memory store of CSRF state for OAuth flow. The per-state record is
// short-lived; if the user takes longer than 10 minutes the flow expires.
// codeVerifier is set for PKCE flows (Twitter/X).
const oauthStates = new Map<string, { tenantDomain: string; userId: string; socialAccountId: string; expiresAt: number; redirectUri: string; codeVerifier?: string }>();
/** Exported for test seeding only — do not use in application code. */
export const _oauthStates = oauthStates;
function purgeExpiredStates() {
  const now = Date.now();
  oauthStates.forEach((v, k) => {
    if (v.expiresAt < now) oauthStates.delete(k);
  });
}

// ─── public/auth-less routes ─────────────────────────────────────────────────
// These must be registered BEFORE auth/Vite catch-alls.

export function registerMarketingDeliveryPublicRoutes(app: Express) {
  app.use(["/p/:token", "/u/:token"], (req, res, next) => {
    // These URLs are bearer links. Do not cache them or leak tokens to logo hosts.
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });
    const protocol = String(req.headers["x-forwarded-proto"] || req.protocol).split(",")[0].trim();
    if (process.env.NODE_ENV === "production" && protocol === "http") {
      return res.redirect(307, `${secureEmailBaseUrl(process.env.PUBLIC_APP_URL || getBaseUrl(req))}${req.originalUrl}`);
    }
    next();
  });
  // Public unsubscribe page — minimal HTML; supports List-Unsubscribe one-click
  // (POST) per RFC 8058 and a clickable confirmation page (GET).
  app.get("/u/:token", async (req, res) => {
    const decoded = verifyUnsubscribeToken(req.params.token);
    if (!decoded) {
      res.status(400).send(`<!doctype html><html><body style="font-family:sans-serif;padding:40px;text-align:center;"><h2>Invalid unsubscribe link</h2><p>This link is not valid or has expired.</p></body></html>`);
      return;
    }
    const [recipient] = await db.select().from(emailSendRecipients)
      .where(eq(emailSendRecipients.unsubscribeToken, req.params.token));
    if (!recipient) return res.status(404).send(renderPublicEmailPage({
      title: "Link unavailable", heading: "This link is unavailable",
      bodyHtml: "<p class=\"intro\">We could not find this email record. Please contact the sender.</p>",
    }));
    res.status(200).send(renderPublicEmailPage({
      title: "Unsubscribe", heading: "Unsubscribe from marketing emails", email: recipient.email,
      brand: await loadEmailPageBrand(recipient.tenantDomain),
      bodyHtml: `<p class="intro">Confirm to stop all marketing emails from this sender.</p>
      <form method="POST" action="/u/${encodeURIComponent(req.params.token)}">
        <button type="submit">Confirm unsubscribe</button>
      </form>
      <p class="recovery-copy">Transactional messages, such as receipts or security notices, may still arrive.</p>`,
    }));
  });

  app.post("/u/:token", async (req, res) => {
    const decoded = verifyUnsubscribeToken(req.params.token);
    if (!decoded) {
      res.status(400).send("Invalid unsubscribe link");
      return;
    }
    let brand: EmailPageBrand | undefined;
    try {
      const [recipientRow] = await db.select().from(emailSendRecipients)
        .where(eq(emailSendRecipients.unsubscribeToken, req.params.token));
      if (!recipientRow) {
        res.status(404).send("Unsubscribe record not found");
        return;
      }
      brand = await loadEmailPageBrand(recipientRow.tenantDomain);
      // Commit suppression and remote work BEFORE any acknowledgement/telemetry.
      // Replayed requests must repair suppression even if a previous attempt
      // stamped the recipient before failing.
      await writeGlobalOptOut(recipientRow.tenantDomain, recipientRow.email);
      // Idempotent: only stamp + increment the first time. Re-clicking the
      // unsubscribe button or replaying the POST must not double-count.
      if (recipientRow.status !== "unsubscribed" && !recipientRow.unsubscribedAt) {
        const changed = await db.update(emailSendRecipients).set({
          status: "unsubscribed",
          unsubscribedAt: new Date(),
        }).where(and(
          eq(emailSendRecipients.unsubscribeToken, req.params.token),
          // Re-check transition state inside the WHERE so two concurrent
          // requests cannot both succeed at the increment step.
          ne(emailSendRecipients.status, "unsubscribed"),
        )).returning({ id: emailSendRecipients.id });

        // writeGlobalOptOut creates the email_suppressions row AND upserts
        // opt-outs for every enabled non-transactional type so per-type
        // suppression stays in sync with the global choice.

        await db.update(emailRecipients).set({ status: "unsubscribed" })
          .where(and(
            eq(emailRecipients.tenantDomain, recipientRow.tenantDomain),
            eq(emailRecipients.email, recipientRow.email),
          ));

        if (changed.length) await db.update(emailSends).set({
          unsubscribeCount: sql`${emailSends.unsubscribeCount} + 1`,
        }).where(eq(emailSends.id, recipientRow.sendId));

        await db.insert(marketingAuditLog).values({
          tenantDomain: recipientRow.tenantDomain,
          action: "email_unsubscribe",
          entityType: "email_send_recipient",
          entityId: recipientRow.id,
          status: "ok",
          message: "Public unsubscribe",
          details: { email: recipientRow.email, sendId: recipientRow.sendId },
        });
        await pushRecipientTimeline(recipientRow, "email_unsubscribed", {}, new Date());
        // Mirror the opt-out to HubSpot using the send's subscription category so
        // the correct per-category subscription mapping is applied.
      }
    } catch (err: any) {
      console.error("[Unsubscribe] Failed:", err.message);
      return res.status(503).send("We could not confirm your unsubscribe. Please retry. No success has been recorded.");
    }
    res.status(200).send(renderPublicEmailPage({
      title: "You're unsubscribed", heading: "You're unsubscribed", brand,
      bodyHtml: "<p class=\"intro\">You will no longer receive marketing emails from this sender. Transactional messages, such as receipts or security notices, may still arrive.</p>",
    }));
  });

  // Preference center (Phase 3) — a richer hosted page than the one-click
  // /u/:token. Single "Marketing" subscription in v1: lets a recipient see
  // their status and unsubscribe or resubscribe. Reuses the per-send token.
  // ── Preference center helpers ────────────────────────────────────────────

  /** Load tenant subscription types with opted-out state for a given email. */
  async function loadPreferenceState(tenantDomain: string, email: string) {
    const allTypes = await db.select().from(emailSubscriptionTypes)
      .where(and(
        eq(emailSubscriptionTypes.tenantDomain, tenantDomain),
        eq(emailSubscriptionTypes.isEnabled, true),
      ))
      .orderBy(emailSubscriptionTypes.sortOrder, emailSubscriptionTypes.name);

    if (allTypes.length === 0) return [];

    const prefs = await db.select().from(emailSubscriptionPreferences)
      .where(and(
        eq(emailSubscriptionPreferences.tenantDomain, tenantDomain),
        eq(emailSubscriptionPreferences.email, email.toLowerCase()),
        inArray(emailSubscriptionPreferences.subscriptionTypeId, allTypes.map(t => t.id)),
      ));
    const prefMap = new Map(prefs.map(p => [p.subscriptionTypeId, p]));

    return allTypes.map(t => ({
      id: t.id,
      name: t.name,
      description: t.description,
      isTransactional: t.isTransactional,
      hubspotTypeId: t.hubspotTypeId,
      // opted out = preference row exists AND optedOutAt is set
      optedOut: !t.isTransactional && (prefMap.get(t.id)?.optedOutAt != null),
    }));
  }

  app.get("/p/:token", async (req, res) => {
    const decoded = verifyUnsubscribeToken(req.params.token);
    if (!decoded) return res.status(400).send("Invalid preferences link");
    try {
      const [row] = await db.select().from(emailSendRecipients)
        .where(eq(emailSendRecipients.unsubscribeToken, req.params.token));
      if (!row) return res.status(404).send("Preferences record not found");

      const [sup] = await db.select({ id: emailSuppressions.id }).from(emailSuppressions)
        .where(and(
          eq(emailSuppressions.tenantDomain, row.tenantDomain),
          eq(emailSuppressions.email, row.email.toLowerCase()),
        ));
      const globallyUnsubscribed = !!sup;
      const types = await loadPreferenceState(row.tenantDomain, row.email);
      res.status(200).send(preferenceCenterHtml(req.params.token, row.email, types, false, globallyUnsubscribed,
        !await isHubspotGoverned(row.tenantDomain), await loadEmailPageBrand(row.tenantDomain)));
    } catch (err: any) {
      console.error("[Preferences] Load failed:", err?.message);
      res.status(500).send("Could not load your preferences");
    }
  });

  app.post("/p/:token", async (req, res) => {
    const decoded = verifyUnsubscribeToken(req.params.token);
    if (!decoded) return res.status(400).send("Invalid preferences link");
    try {
      const [row] = await db.select().from(emailSendRecipients)
        .where(eq(emailSendRecipients.unsubscribeToken, req.params.token));
      if (!row) return res.status(404).send("Preferences record not found");

      const email = row.email.toLowerCase();
      const body = req.body ?? {};
      const action = String(body.action ?? "").toLowerCase();
      const now = new Date();
      if (action !== "unsubscribe" && (await importedDeliveryBlocks(row.tenantDomain, [email])).has(email)) {
        return res.status(409).send("Imported subscription or delivery-risk protection requires a separate review. Saving preferences cannot release it.");
      }

      // A global opt-out never authorizes resubscription of other categories.
      if (action === "resubscribe_all") {
        if (await isHubspotGoverned(row.tenantDomain)) {
          return res.status(409).send("Global resubscription requires a category-specific consent review. Your opt-out and any recovery holds remain in place.");
        }
        await db.transaction(async tx => {
          const held = await tx.select({ id: marketingContacts.id }).from(marketingContacts).where(and(
            eq(marketingContacts.tenantDomain,row.tenantDomain),eq(marketingContacts.email,email),
            eq(marketingContacts.emailOptOutSource,"recovery_hold"),
          ));
          if (held.length) throw Object.assign(new Error("Recovery hold requires review"), {status:409});
          await tx.delete(emailSuppressions).where(and(eq(emailSuppressions.tenantDomain,row.tenantDomain),
            eq(emailSuppressions.email,email),eq(emailSuppressions.reason,"unsubscribe")));
          await tx.update(emailSubscriptionPreferences).set({optedOutAt:null,updatedAt:now}).where(and(
            eq(emailSubscriptionPreferences.tenantDomain,row.tenantDomain),eq(emailSubscriptionPreferences.email,email)));
          await tx.update(marketingContacts).set({emailOptOut:false,emailOptOutAt:null,emailOptOutSource:null,updatedAt:now}).where(and(
            eq(marketingContacts.tenantDomain,row.tenantDomain),eq(marketingContacts.email,email)));
          await tx.update(emailRecipients).set({status:"active"}).where(and(
            eq(emailRecipients.tenantDomain,row.tenantDomain),eq(emailRecipients.email,email)));
        });
        return res.status(200).send(preferenceCenterHtml(req.params.token,email,await loadPreferenceState(row.tenantDomain,email),true,false,false,await loadEmailPageBrand(row.tenantDomain)));
      }

      // ── Global unsubscribe (from preference-center "Unsubscribe all" path) ─
      if (action === "unsubscribe") {
        await writeGlobalOptOut(row.tenantDomain, email);
        await db.update(emailRecipients).set({ status: "unsubscribed" })
          .where(and(eq(emailRecipients.tenantDomain, row.tenantDomain), eq(emailRecipients.email, email)));
        if (row.status !== "unsubscribed" && !row.unsubscribedAt) {
          const changed = await db.update(emailSendRecipients).set({ status: "unsubscribed", unsubscribedAt: now })
            .where(and(eq(emailSendRecipients.id, row.id), ne(emailSendRecipients.status, "unsubscribed"))).returning({id:emailSendRecipients.id});
          if (changed.length) await db.update(emailSends).set({ unsubscribeCount: sql`${emailSends.unsubscribeCount} + 1` })
            .where(eq(emailSends.id, row.sendId));
        }
        await pushRecipientTimeline(row, "email_unsubscribed", {}, now);
        const types = await loadPreferenceState(row.tenantDomain, email);
        return res.status(200).send(preferenceCenterHtml(req.params.token, email, types, true, true, false, await loadEmailPageBrand(row.tenantDomain)));
      }

      // ── Per-type preferences (normal form submit) ─────────────────────────
      // Block per-type saves for globally suppressed contacts — they must
      // resubscribe first so their intent is unambiguous.
      const [sup] = await db.select({ id: emailSuppressions.id }).from(emailSuppressions)
        .where(and(
          eq(emailSuppressions.tenantDomain, row.tenantDomain),
          eq(emailSuppressions.email, email),
        ));
      if (sup) {
        const types = await loadPreferenceState(row.tenantDomain, email);
        return res.status(200).send(preferenceCenterHtml(req.params.token, email, types, false, true, false, await loadEmailPageBrand(row.tenantDomain)));
      }

      // Load all enabled non-transactional types for the tenant.
      const allTypes = await db.select({
        id: emailSubscriptionTypes.id,
        name: emailSubscriptionTypes.name,
        isTransactional: emailSubscriptionTypes.isTransactional,
      }).from(emailSubscriptionTypes)
        .where(and(
          eq(emailSubscriptionTypes.tenantDomain, row.tenantDomain),
          eq(emailSubscriptionTypes.isEnabled, true),
        ));

      const nonTransactional = allTypes.filter(t => !t.isTransactional);

      // For each non-transactional type: checkbox checked → opted in; unchecked → opted out.
      for (const type of nonTransactional) {
        const isOptedIn = !!body[`optedin_${type.id}`];
        const optedOutAt = isOptedIn ? null : now;

        const [previous] = await db.select().from(emailSubscriptionPreferences).where(and(
          eq(emailSubscriptionPreferences.tenantDomain, row.tenantDomain),
          eq(emailSubscriptionPreferences.email, email),
          eq(emailSubscriptionPreferences.subscriptionTypeId, type.id),
        ));
        // Only explicit opt-outs are synchronized here. Opting back in requires
        // a reviewed category-specific process; a checkbox cannot erase a hold.
        if (isOptedIn && previous?.optedOutAt && await isHubspotGoverned(row.tenantDomain)) {
          return res.status(409).send("Opting back in requires a category-specific consent review. Existing opt-outs remain in place.");
        }
        await db.transaction(async tx => {
        await tx.insert(emailSubscriptionPreferences).values({
          tenantDomain: row.tenantDomain,
          email,
          subscriptionTypeId: type.id,
          optedOutAt,
        }).onConflictDoUpdate({
          target: [
            emailSubscriptionPreferences.tenantDomain,
            emailSubscriptionPreferences.email,
            emailSubscriptionPreferences.subscriptionTypeId,
          ],
          set: { optedOutAt, updatedAt: now },
        });
        if (!isOptedIn && await isHubspotGoverned(row.tenantDomain)) {
          await enqueueConsentOptOut(tx, row.tenantDomain, email, type.name);
        }
        });

        // Mirror to HubSpot using the category-mapped subscription ID. Pass
        // undefined for the subscriptionIdOverride so the resolver looks up
        // hubspot_subscription_mappings by type name (4th arg), falling back
        // to the tenant's global default subscription ID.
      }

      // Audit log
      await db.insert(marketingAuditLog).values({
        tenantDomain: row.tenantDomain,
        action: "email_preferences_updated",
        entityType: "email_send_recipient",
        entityId: row.id,
        status: "ok",
        message: "Preference-center per-type update",
        details: { email, sendId: row.sendId },
      });

      const types = await loadPreferenceState(row.tenantDomain, email);
      res.status(200).send(preferenceCenterHtml(req.params.token, email, types, true, false, false, await loadEmailPageBrand(row.tenantDomain)));
    } catch (err: any) {
      console.error("[Preferences] Update failed:", err?.message);
      res.status(err?.status === 409 ? 409 : 500).send(err?.status === 409 ? err.message : "Could not update your preferences");
    }
  });

  // SendGrid Event Webhook — bounce/dropped/spam/unsubscribe/open/click events.
  // SendGrid posts a JSON array of events. We match by `orbit_unsub_token`
  // custom arg; if missing, fall back to email + tenant. Signed events are
  // verified using SENDGRID_WEBHOOK_VERIFICATION_KEY (ECDSA P-256 PEM).
  app.post("/api/webhooks/sendgrid", async (req, res) => {
    const sigHeader = req.headers["x-twilio-email-event-webhook-signature"] as string | undefined;
    const tsHeader = req.headers["x-twilio-email-event-webhook-timestamp"] as string | undefined;
    const raw = (req as any).rawBody as Buffer | undefined;
    const verifyResult = verifySendGridWebhook(
      raw ?? JSON.stringify(req.body ?? []),
      sigHeader,
      tsHeader,
    );
    if (!verifyResult.ok) {
      console.warn(`[SendGrid Webhook] Signature verification failed: ${verifyResult.reason}`);
      return res.status(403).json({ error: "Invalid signature", reason: verifyResult.reason });
    }
    const events = Array.isArray(req.body) ? req.body : [];
    let failed = false;
    for (const ev of events) {
      try {
        await handleSendGridEvent(ev);
      } catch (err: any) {
        failed = true;
        console.error("[SendGrid Webhook] Event handling error:", err.message);
      }
    }
    if (failed) return res.status(503).json({error:"Some events could not be persisted; retry the batch"});
    res.status(200).json({ received: events.length });
  });
}

/**
 * Write a global opt-out: adds an email_suppressions row AND upserts
 * opt-out preferences for every enabled non-transactional type so
 * per-type and global suppression stay in sync. Used by every code path
 * that records a "unsubscribe from everything" choice.
 */
async function writeGlobalOptOut(tenantDomain: string, email: string): Promise<void> {
  const normalEmail = email.toLowerCase();
  const now = new Date();
  const governed = await isHubspotGoverned(tenantDomain);

  // Fetch the non-transactional types outside the transaction so we keep the
  // transaction as short as possible (reads-only before the write boundary).
  const types = await db.select({ id: emailSubscriptionTypes.id })
    .from(emailSubscriptionTypes)
    .where(and(
      eq(emailSubscriptionTypes.tenantDomain, tenantDomain),
      eq(emailSubscriptionTypes.isEnabled, true),
      eq(emailSubscriptionTypes.isTransactional, false),
    ));

  // Wrap suppression insert + all preference upserts in a single transaction
  // so a failure cannot leave global and per-type suppression out of sync.
  await db.transaction(async (tx) => {
    if (governed) await enqueueConsentOptOut(tx, tenantDomain, normalEmail);
    await tx.insert(emailSuppressions).values({
      tenantDomain,
      email: normalEmail,
      reason: "unsubscribe",
      source: "public_unsub",
    }).onConflictDoNothing();

    if (types.length > 0) {
      await tx.insert(emailSubscriptionPreferences)
        .values(types.map(type => ({
          tenantDomain,
          email: normalEmail,
          subscriptionTypeId: type.id,
          optedOutAt: now,
        })))
        .onConflictDoUpdate({
          target: [
            emailSubscriptionPreferences.tenantDomain,
            emailSubscriptionPreferences.email,
            emailSubscriptionPreferences.subscriptionTypeId,
          ],
          set: { optedOutAt: now, updatedAt: now },
        });
    }

    // Stamp the marketing_contacts opt-out flag so the email sender has a
    // first-party suppression source without needing a separate backfill run.
    await tx.update(marketingContacts)
      .set({
        emailOptOut: true,
        emailOptOutAt: sql`CASE WHEN ${marketingContacts.emailOptOutSource} = 'recovery_hold'
          THEN ${marketingContacts.emailOptOutAt} ELSE ${now} END`,
        emailOptOutSource: sql`CASE WHEN ${marketingContacts.emailOptOutSource} = 'recovery_hold'
          THEN ${marketingContacts.emailOptOutSource} ELSE ${"public_unsub"} END`,
        updatedAt: now,
      })
      .where(and(
        eq(marketingContacts.tenantDomain, tenantDomain),
        eq(marketingContacts.email, normalEmail),
      ));
  });
}
async function handleSendGridEvent(ev: any) {
  const token = ev.orbit_unsub_token as string | undefined;
  const email = (ev.email as string | undefined)?.toLowerCase();
  const evtType = ev.event as string | undefined;
  if (!evtType) return;

  let recipient: any = null;
  if (token) {
    [recipient] = await db.select().from(emailSendRecipients)
      .where(eq(emailSendRecipients.unsubscribeToken, token));
  }
  if (!recipient && email && ev.orbit_send_id) {
    [recipient] = await db.select().from(emailSendRecipients)
      .where(and(
        eq(emailSendRecipients.sendId, ev.orbit_send_id),
        eq(emailSendRecipients.email, email),
      ));
  }
  if (!recipient) return;

  const now = new Date();
  switch (evtType) {
    case "delivered":
      if (!recipient.deliveredAt) {
        await db.update(emailSendRecipients).set({ status: "delivered", deliveredAt: now })
          .where(eq(emailSendRecipients.id, recipient.id));
        await db.update(emailSends).set({
          deliveredCount: sql`${emailSends.deliveredCount} + 1`,
        }).where(eq(emailSends.id, recipient.sendId));
      }
      break;
    case "bounce":
    case "blocked": {
      // Idempotent: gate the WHERE on prior state so a retried webhook
      // delivery cannot increment bounceCount twice. .returning() tells us
      // whether the transition actually fired.
      const updated = await db.update(emailSendRecipients).set({
        status: "bounced",
        bouncedAt: now,
        errorMessage: ev.reason || ev.response || null,
      }).where(and(
        eq(emailSendRecipients.id, recipient.id),
        ne(emailSendRecipients.status, "bounced"),
      )).returning({ id: emailSendRecipients.id });
      if (updated.length > 0) {
        await db.update(emailSends).set({
          bounceCount: sql`${emailSends.bounceCount} + 1`,
        }).where(eq(emailSends.id, recipient.sendId));
        await db.insert(emailSuppressions).values({
          tenantDomain: recipient.tenantDomain,
          email: recipient.email,
          reason: "bounce",
          source: "sendgrid_event",
          notes: ev.reason || null,
        }).onConflictDoNothing();
        await db.insert(marketingAuditLog).values({
          tenantDomain: recipient.tenantDomain,
          action: "email_bounce",
          entityType: "email_send_recipient",
          entityId: recipient.id,
          status: "warning",
          message: ev.reason || "Bounced",
          details: { email: recipient.email, sendId: recipient.sendId },
        });
        await pushRecipientTimeline(recipient, "email_bounced", { reason: ev.reason || ev.response || "" }, now);
      }
      break;
    }
    case "dropped": {
      const updated = await db.update(emailSendRecipients).set({
        status: "dropped",
        errorMessage: ev.reason || null,
      }).where(and(
        eq(emailSendRecipients.id, recipient.id),
        ne(emailSendRecipients.status, "dropped"),
      )).returning({ id: emailSendRecipients.id });
      if (updated.length > 0) {
        await db.update(emailSends).set({
          failedCount: sql`${emailSends.failedCount} + 1`,
        }).where(eq(emailSends.id, recipient.sendId));
      }
      break;
    }
    case "spamreport": {
      const updated = await db.update(emailSendRecipients).set({ status: "spam" })
        .where(and(
          eq(emailSendRecipients.id, recipient.id),
          ne(emailSendRecipients.status, "spam"),
        )).returning({ id: emailSendRecipients.id });
      if (updated.length > 0) {
        await db.update(emailSends).set({
          spamCount: sql`${emailSends.spamCount} + 1`,
        }).where(eq(emailSends.id, recipient.sendId));
        await db.insert(emailSuppressions).values({
          tenantDomain: recipient.tenantDomain,
          email: recipient.email,
          reason: "spam",
          source: "sendgrid_event",
        }).onConflictDoNothing();
        // Stamp the contact opt-out flag so the sender suppresses this address
        // on future list sends without requiring a backfill run.
        await db.update(marketingContacts)
          .set({
            emailOptOut: true,
            emailOptOutAt: now,
            emailOptOutSource: sql`CASE WHEN ${marketingContacts.emailOptOutSource} = 'recovery_hold'
              THEN ${marketingContacts.emailOptOutSource} ELSE ${"sendgrid_event"} END`,
            updatedAt: now,
          })
          .where(and(
            eq(marketingContacts.tenantDomain, recipient.tenantDomain),
            eq(marketingContacts.email, recipient.email.toLowerCase()),
          ));
      }
      break;
    }
    case "open": {
      // First-open semantics: only stamp + increment on the very first
      // open per recipient. Webhook retries (and subsequent opens) are
      // ignored so the per-send openCount remains a stable "unique opens"
      // figure that does not drift upward on SendGrid replays.
      if (recipient.openedAt) break;
      const updated = await db.update(emailSendRecipients).set({
        openedAt: now,
        openCount: 1,
        ...(recipient.deliveredAt ? {} : { status: "delivered", deliveredAt: now }),
      }).where(and(
        eq(emailSendRecipients.id, recipient.id),
        sql`${emailSendRecipients.openedAt} IS NULL`,
      )).returning({ id: emailSendRecipients.id });
      if (updated.length > 0) {
        await db.update(emailSends).set({
          openCount: sql`${emailSends.openCount} + 1`,
          ...(recipient.deliveredAt ? {} : { deliveredCount: sql`${emailSends.deliveredCount} + 1` }),
        }).where(eq(emailSends.id, recipient.sendId));
        await pushRecipientTimeline(recipient, "email_opened", { openCount: 1 }, now);
      }
      break;
    }
    case "click": {
      // First-click semantics, mirroring open. Shared with Orbit's /r/
      // redirect so the two click sources never double-count.
      await recordRecipientFirstClick(recipient, typeof ev.url === "string" ? ev.url : null, now);
      break;
    }
    case "unsubscribe":
    case "group_unsubscribe": {
      await writeGlobalOptOut(recipient.tenantDomain, recipient.email);
      const updated = await db.update(emailSendRecipients).set({
        status: "unsubscribed",
        unsubscribedAt: now,
      }).where(and(
        eq(emailSendRecipients.id, recipient.id),
        ne(emailSendRecipients.status, "unsubscribed"),
      )).returning({ id: emailSendRecipients.id });
      if (updated.length === 0) break;
      await db.update(emailSends).set({
        unsubscribeCount: sql`${emailSends.unsubscribeCount} + 1`,
      }).where(eq(emailSends.id, recipient.sendId));
      // writeGlobalOptOut creates the email_suppressions row AND upserts
      // opt-outs for every non-transactional type so per-type suppression
      // stays in sync with this global choice.
      await pushRecipientTimeline(recipient, "email_unsubscribed", {}, now);
      // Mirror the opt-out to HubSpot using the send's subscription category.
      break;
    }
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]!));
}

// ─── authenticated routes ────────────────────────────────────────────────────

// hint: Logic changed on both sides. Requires understanding intent of each change.
export function registerMarketingDeliveryRoutes(app: Express) {
  // ───── Social OAuth Connect ─────
  app.post("/api/social-accounts/:id/oauth/connect", async (req, res) => {
    if (!await guardFeature(req, res, "directPublishing")) return;
    const ctx = await getRequestContext(req);
    const [account] = await db.select().from(socialAccounts)
      .where(and(eq(socialAccounts.id, req.params.id), eq(socialAccounts.tenantDomain, ctx.tenantDomain)));
    if (!account) return res.status(404).json({ error: "Account not found" });

    const publisher = getPublisher(account.platform);
    if (!publisher || !publisher.supported || !publisher.getOAuthAuthorizeUrl) {
      return res.status(400).json({ error: `Direct publishing is not supported for ${account.platform} yet.` });
    }
    if (!await publisher.oauthConfigured(ctx.tenantDomain)) {
      // Every platform uses a single Synozur-owned OAuth app (the
      // Buffer/Hootsuite model) — tenants never register their own. When a
      // platform isn't connectable yet it's because Synozur hasn't configured
      // and enabled the shared app, not because the tenant is missing setup.
      const error = account.platform === "linkedin"
        ? "LinkedIn direct posting isn't available yet — it's pending LinkedIn's app review. We'll turn on one-click Connect as soon as it's approved."
        : `${account.platform} posting isn't available on Orbit yet — Synozur is finishing setup of the shared ${account.platform} app. We'll turn on one-click Connect as soon as it's approved.`;
      return res.status(503).json({
        error,
        // Tenants can no longer self-configure OAuth apps, so never redirect
        // them to a credentials page — this is a platform-level state.
        configureRequired: false,
        platform: account.platform,
      });
    }

    purgeExpiredStates();
    const state = randomBytes(24).toString("base64url");
    const redirectUri = `${getBaseUrl(req)}/api/social-accounts/oauth/callback`;
    let authorize: string | { url: string; codeVerifier?: string };
    try {
      authorize = await publisher.getOAuthAuthorizeUrl({
        redirectUri,
        state,
        tenantDomain: ctx.tenantDomain,
      });
    } catch (err: any) {
      return res.status(503).json({ error: err.message || "OAuth connect is not available for this platform." });
    }
    // Publishers may return a plain URL or { url, codeVerifier } for PKCE.
    const url = typeof authorize === "string" ? authorize : authorize.url;
    const codeVerifier = typeof authorize === "string" ? undefined : authorize.codeVerifier;
    oauthStates.set(state, {
      tenantDomain: ctx.tenantDomain,
      userId: req.session.userId!,
      socialAccountId: account.id,
      redirectUri,
      expiresAt: Date.now() + 10 * 60 * 1000,
      codeVerifier,
    });
    res.json({ authorizeUrl: url });
  });

  app.get("/api/social-accounts/oauth/callback", async (req, res) => {
    const { state, code, error: errParam, error_description } = req.query as Record<string, string | undefined>;
    if (!state || !oauthStates.has(state)) {
      return res.status(400).send("Invalid or expired OAuth state");
    }
    const ctx = oauthStates.get(state)!;
    oauthStates.delete(state);
    if (errParam) {
      return res.status(400).send(`OAuth error: ${escapeHtml(error_description || errParam)}`);
    }
    if (!code) return res.status(400).send("Missing authorization code");

    const [account] = await db.select().from(socialAccounts)
      .where(and(eq(socialAccounts.id, ctx.socialAccountId), eq(socialAccounts.tenantDomain, ctx.tenantDomain)));
    if (!account) return res.status(404).send("Account not found");

    const publisher = getPublisher(account.platform);
    if (!publisher?.exchangeOAuthCode) {
      return res.status(400).send("Platform does not support OAuth");
    }
    try {
      const result = await publisher.exchangeOAuthCode(code, ctx.redirectUri, {
        tenantDomain: ctx.tenantDomain,
        codeVerifier: ctx.codeVerifier,
      });
      let verifiedSameLinkedInPrincipal = false;
      if (
        account.platform === "linkedin" &&
        account.authorUrn &&
        result.authorUrn !== account.authorUrn &&
        account.encryptedAccessToken &&
        result.accountId?.startsWith("urn:li:person:")
      ) {
        try {
          const linkedInPublisher = publisher instanceof LinkedInPublisher
            ? publisher
            : new LinkedInPublisher();
          const previousAccess = await linkedInPublisher.fetchAdminOrganizationAccess(
            decryptSecret(account.encryptedAccessToken),
          );
          verifiedSameLinkedInPrincipal = previousAccess.memberUrn === result.accountId;
        } catch (identityErr: any) {
          console.warn(
            "[OAuth Callback] Could not verify previous LinkedIn member identity:",
            identityErr?.message || identityErr,
          );
        }
      }
      const oauthResult = alignOAuthResultToExistingIdentity(account, result, {
        verifiedSameLinkedInPrincipal,
      });
      // Provider IDs/URNs are stable across reconnects. If delete/recreate or
      // earlier recovery attempts produced multiple Orbit rows for the same
      // provider identity, collapse all of them before persisting the fresh
      // credential. This works for X, LinkedIn, and other providers that return
      // a stable account identity.
      const recovery = await consolidateDuplicateConnectionsFromOAuth(
        account,
        oauthResult,
        ctx.userId,
      );
      if (!recovery) {
        // A manual recovery may have claimed this replacement row while the
        // provider was completing OAuth. Never let a late callback reactivate
        // the replacement after its linked work was restored to the original.
        // `needs_reconnect` is an expected OAuth starting state and must be
        // allowed to become active again after the provider accepts new tokens.
        const [persistedAccount] = await db.update(socialAccounts).set({
          encryptedAccessToken: encryptSecret(oauthResult.accessToken),
          encryptedRefreshToken: oauthResult.refreshToken ? encryptSecret(oauthResult.refreshToken) : null,
          tokenExpiresAt: oauthResult.expiresAt ?? null,
          tokenScope: oauthResult.scope ?? null,
          authorMode: oauthResult.authorMode,
          authorUrn: oauthResult.authorUrn,
          // Persist the list of identities the user can publish as so the
          // author-picker UI and /linkedin/select-author endpoint have data
          // to work with without re-querying LinkedIn on every page load.
          availableAuthors: oauthResult.availableAuthors ?? null,
          accountId: oauthResult.accountId ?? account.accountId,
          accountName: oauthResult.accountName ?? account.accountName,
          profileUrl: oauthResult.profileUrl ?? account.profileUrl,
          connectedAt: new Date(),
          connectedBy: ctx.userId,
          lastPublishError: null,
          status: "active",
          updatedAt: new Date(),
        }).where(and(
          eq(socialAccounts.id, account.id),
          eq(socialAccounts.tenantDomain, ctx.tenantDomain),
          inArray(socialAccounts.status, ["active", "needs_reconnect"]),
        )).returning({ id: socialAccounts.id });
        if (!persistedAccount) {
          return res.send(`<!doctype html><html><body style="font-family:sans-serif;max-width:480px;margin:48px auto;padding:24px;text-align:center;">
            <h2>Connection restored elsewhere</h2>
            <p>This account was restored to its previous record while authorization completed. Return to Social Accounts to continue.</p>
            <script>setTimeout(()=>{ window.location.href='/app/marketing/social-accounts'; }, 1800);</script>
          </body></html>`);
        }
      }

      await db.insert(marketingAuditLog).values({
        tenantDomain: ctx.tenantDomain,
        userId: ctx.userId,
        action: "social_oauth_connect",
        entityType: "social_account",
        entityId: recovery?.recoveredAccountId ?? account.id,
        status: "ok",
        message: recovery
          ? `Connected ${account.platform} and restored its previous account record`
          : `Connected ${account.platform}`,
        details: { authorUrn: oauthResult.authorUrn, recovered: Boolean(recovery) },
      });
      res.send(`<!doctype html><html><body style="font-family:sans-serif;max-width:480px;margin:48px auto;padding:24px;text-align:center;">
        <h2>Connected!</h2>
        <p>${escapeHtml(account.platform)} account is now connected.${recovery ? " Your existing posts and campaign settings were restored." : ""} You can close this window and return to Orbit.</p>
        <script>setTimeout(()=>{ try { window.close(); } catch{} window.location.href='/app/marketing/social-accounts'; }, 1500);</script>
      </body></html>`);
    } catch (err: any) {
      console.error("[OAuth Callback] Failed:", err.message);
      await db.insert(marketingAuditLog).values({
        tenantDomain: ctx.tenantDomain,
        userId: ctx.userId,
        action: "social_oauth_connect",
        entityType: "social_account",
        entityId: account.id,
        status: "error",
        message: err.message || "OAuth callback failed",
      });
      res.status(500).send(`OAuth callback failed: ${escapeHtml(err.message || "unknown")}`);
    }
  });

  app.post("/api/social-accounts/:id/disconnect", async (req, res) => {
    if (!await guardFeature(req, res, "directPublishing")) return;
    const ctx = await getRequestContext(req);
    const [account] = await db.select().from(socialAccounts)
      .where(and(eq(socialAccounts.id, req.params.id), eq(socialAccounts.tenantDomain, ctx.tenantDomain)));
    if (!account) return res.status(404).json({ error: "Account not found" });
    await db.update(socialAccounts).set({
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      tokenScope: null,
      authorMode: null,
      authorUrn: null,
      connectedAt: null,
      connectedBy: null,
      lastPublishError: null,
      updatedAt: new Date(),
    }).where(eq(socialAccounts.id, account.id));
    res.json({ success: true });
  });

  // Lists prior disconnected rows an operator can explicitly restore. The
  // automatic OAuth path only restores an unambiguous LinkedIn identity match;
  // this is the deliberate, confirmed fallback when that match is unavailable.
  app.get("/api/social-accounts/:id/recovery-candidates", async (req, res) => {
    if (!await guardFeature(req, res, "directPublishing")) return;
    const ctx = await getRequestContext(req);
    const [replacement] = await db.select().from(socialAccounts).where(and(
      eq(socialAccounts.id, req.params.id),
      eq(socialAccounts.tenantDomain, ctx.tenantDomain),
    ));
    if (!replacement) return res.status(404).json({ error: "Social account not found" });
    if (replacement.status !== "active" || !replacement.encryptedAccessToken) {
      return res.status(409).json({ error: "Reconnect this account successfully before restoring a previous connection." });
    }
    const marketCondition = replacement.marketId
      ? eq(socialAccounts.marketId, replacement.marketId)
      : sql`${socialAccounts.marketId} IS NULL`;
    const candidates = await db.select({
      id: socialAccounts.id,
      accountName: socialAccounts.accountName,
      accountId: socialAccounts.accountId,
      authorUrn: socialAccounts.authorUrn,
      status: socialAccounts.status,
    }).from(socialAccounts).where(and(
      eq(socialAccounts.tenantDomain, ctx.tenantDomain),
      eq(socialAccounts.platform, replacement.platform),
      marketCondition,
      inArray(socialAccounts.status, ["inactive", "needs_reconnect"]),
    ));
    res.json(candidates.filter(candidate => candidate.id !== replacement.id));
  });

  app.post("/api/social-accounts/:id/recover-previous-connection", async (req, res) => {
    if (!await guardFeature(req, res, "directPublishing")) return;
    const ctx = await getRequestContext(req);
    const previousAccountId = typeof req.body?.previousAccountId === "string"
      ? req.body.previousAccountId
      : "";
    if (!previousAccountId) {
      return res.status(400).json({ error: "previousAccountId is required" });
    }
    const [replacement] = await db.select().from(socialAccounts).where(and(
      eq(socialAccounts.id, req.params.id),
      eq(socialAccounts.tenantDomain, ctx.tenantDomain),
    ));
    const [previous] = await db.select().from(socialAccounts).where(and(
      eq(socialAccounts.id, previousAccountId),
      eq(socialAccounts.tenantDomain, ctx.tenantDomain),
    ));
    if (!replacement || !previous) return res.status(404).json({ error: "Social account not found" });
    if (replacement.status !== "active" || !replacement.encryptedAccessToken) {
      return res.status(409).json({ error: "Reconnect this account successfully before restoring a previous connection." });
    }
    try {
      const recovery = await recoverPreviousConnectionManually(
        replacement,
        previous,
        ctx.userId,
      );
      res.json(recovery);
    } catch (err: any) {
      res.status(400).json({ error: err.message || "Could not restore the previous connection." });
    }
  });

  // ───── Publish now / attempts log ─────
  app.post("/api/generated-posts/:id/publish", async (req, res) => {
    if (!await guardFeature(req, res, "directPublishing")) return;
    const ctx = await getRequestContext(req);
    const [post] = await db.select().from(generatedPosts)
      .where(and(eq(generatedPosts.id, req.params.id), eq(generatedPosts.tenantDomain, ctx.tenantDomain)));
    if (!post) return res.status(404).json({ error: "Post not found" });
    // Approval gating — only approved or previously-failed posts can be
    // published. Drafts/rejected/already-published posts must not bypass
    // the review workflow.
    if (post.status !== "approved" && post.status !== "publish_failed") {
      return res.status(409).json({
        error: `Post must be approved before publishing (current status: ${post.status}).`,
        status: post.status,
      });
    }
    const result = await publishPostNow(post.id, req.session.userId!);
    if (!result.success) {
      const status = result.errorCode === "publish_in_progress" ||
        result.errorCode === "publish_outcome_unknown"
        ? 409
        : 502;
      return res.status(status).json({
        error: result.errorMessage || "Publish failed",
        code: result.errorCode,
      });
    }
    res.json({ success: true, publishedUrl: result.publishedUrl });
  });

  // ───── LinkedIn organization picker (author selection) ─────
  // Returns the available author identities (personal + admin orgs) the
  // user can publish as. The list is captured at OAuth time and cached on
  // the social_account row; this endpoint also supports a live-refresh
  // by re-querying LinkedIn's organizationAcls when ?refresh=1.
  app.get("/api/social-accounts/:id/linkedin/authors", async (req, res) => {
    if (!await guardFeature(req, res, "directPublishing")) return;
    const ctx = await getRequestContext(req);
    const [account] = await db.select().from(socialAccounts)
      .where(and(eq(socialAccounts.id, req.params.id), eq(socialAccounts.tenantDomain, ctx.tenantDomain)));
    if (!account) return res.status(404).json({ error: "Account not found" });
    if (account.platform !== "linkedin") {
      return res.status(400).json({ error: "Only LinkedIn accounts support author selection" });
    }
    if (req.query.refresh === "1" && account.encryptedAccessToken) {
      try {
        const accessToken = decryptSecret(account.encryptedAccessToken);
        const publisher = new LinkedInPublisher();
        const orgs = await publisher.fetchAdminOrganizations(accessToken);
        const personal = (account.availableAuthors ?? []).find(a => a.mode === "person")
          || (account.authorUrn?.startsWith("urn:li:person:")
            ? { mode: "person" as const, urn: account.authorUrn, name: account.accountName ?? "Personal" }
            : null);
        const refreshed = personal ? [personal, ...orgs] : orgs;
        await db.update(socialAccounts).set({
          availableAuthors: refreshed,
          updatedAt: new Date(),
        }).where(eq(socialAccounts.id, account.id));
        return res.json({ authors: refreshed, current: { mode: account.authorMode, urn: account.authorUrn } });
      } catch (err: any) {
        console.warn("[LinkedIn authors] refresh failed:", err?.message);
      }
    }
    res.json({
      authors: account.availableAuthors ?? [],
      current: { mode: account.authorMode, urn: account.authorUrn },
    });
  });

  // Switch which author identity this account publishes as. The new mode
  // and URN must match an entry in availableAuthors.
  app.post("/api/social-accounts/:id/linkedin/select-author", async (req, res) => {
    if (!await guardFeature(req, res, "directPublishing")) return;
    const ctx = await getRequestContext(req);
    const { authorUrn } = req.body ?? {};
    if (typeof authorUrn !== "string" || !authorUrn.startsWith("urn:li:")) {
      return res.status(400).json({ error: "authorUrn is required (urn:li:person:... or urn:li:organization:...)" });
    }
    const [account] = await db.select().from(socialAccounts)
      .where(and(eq(socialAccounts.id, req.params.id), eq(socialAccounts.tenantDomain, ctx.tenantDomain)));
    if (!account) return res.status(404).json({ error: "Account not found" });
    const candidate = (account.availableAuthors ?? []).find(a => a.urn === authorUrn);
    if (!candidate) {
      return res.status(400).json({ error: "Selected author is not in this account's available authors list" });
    }
    await db.update(socialAccounts).set({
      authorMode: candidate.mode,
      authorUrn: candidate.urn,
      accountName: candidate.name,
      updatedAt: new Date(),
    }).where(eq(socialAccounts.id, account.id));
    await db.insert(marketingAuditLog).values({
      tenantDomain: ctx.tenantDomain,
      userId: req.session.userId!,
      action: "social_author_change",
      entityType: "social_account",
      entityId: account.id,
      status: "ok",
      message: `Now publishing as ${candidate.name} (${candidate.mode})`,
      details: { authorUrn: candidate.urn, mode: candidate.mode },
    });
    res.json({ success: true, current: { mode: candidate.mode, urn: candidate.urn, name: candidate.name } });
  });

  // ───── Bluesky app-password connect (non-OAuth) ─────
  // Bluesky uses atproto app-passwords rather than OAuth. The user generates
  // an app password in their Bluesky settings, hands it to us, and we
  // validate by creating a session. The password is stored encrypted under
  // `encryptedAccessToken` because the publisher re-creates a session on
  // every publish.
  app.post("/api/social-accounts/:id/bluesky/connect", async (req, res) => {
    if (!await guardFeature(req, res, "directPublishing")) return;
    const ctx = await getRequestContext(req);
    const [account] = await db.select().from(socialAccounts)
      .where(and(eq(socialAccounts.id, req.params.id), eq(socialAccounts.tenantDomain, ctx.tenantDomain)));
    if (!account) return res.status(404).json({ error: "Account not found" });
    if (account.platform !== "bluesky") {
      return res.status(400).json({ error: "This route is for Bluesky accounts only" });
    }
    const { identifier, appPassword } = req.body ?? {};
    if (typeof identifier !== "string" || typeof appPassword !== "string" || !identifier.trim() || !appPassword.trim()) {
      return res.status(400).json({ error: "identifier and appPassword are required" });
    }
    try {
      const { BlueskyPublisher } = await import("../services/social-publishers/bluesky");
      const publisher = new BlueskyPublisher();
      const result = await publisher.connectWithAppPassword(identifier, appPassword);
      await db.update(socialAccounts).set({
        encryptedAccessToken: encryptSecret(result.accessToken),
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        tokenScope: null,
        authorMode: result.authorMode,
        authorUrn: result.authorUrn,
        availableAuthors: result.availableAuthors ?? null,
        accountId: result.accountId ?? account.accountId,
        accountName: result.accountName ?? account.accountName,
        profileUrl: result.profileUrl ?? account.profileUrl,
        connectedAt: new Date(),
        connectedBy: req.session.userId!,
        lastPublishError: null,
        status: "active",
        updatedAt: new Date(),
      }).where(eq(socialAccounts.id, account.id));
      await db.insert(marketingAuditLog).values({
        tenantDomain: ctx.tenantDomain,
        userId: req.session.userId!,
        action: "social_oauth_connect",
        entityType: "social_account",
        entityId: account.id,
        status: "ok",
        message: "Connected Bluesky (app password)",
        details: { handle: result.accountName },
      });
      res.json({ success: true, accountName: result.accountName });
    } catch (err: any) {
      console.error("[Bluesky Connect] Failed:", err.message);
      await db.insert(marketingAuditLog).values({
        tenantDomain: ctx.tenantDomain,
        userId: req.session.userId!,
        action: "social_oauth_connect",
        entityType: "social_account",
        entityId: account.id,
        status: "error",
        message: err.message || "Bluesky connect failed",
      });
      res.status(400).json({ error: err.message || "Bluesky connect failed" });
    }
  });

  // NOTE: Per-tenant platform OAuth credentials have been removed. Social
  // platforms now use a single Synozur-owned OAuth app each (managed by a
  // Global Admin at Admin → Platform Credentials, see server/routes/admin.ts).
  // Tenants connect one-click from the Social Accounts page; they never
  // register their own app or paste credentials.

  app.get("/api/generated-posts/:id/publish-attempts", async (req, res) => {
    if (!await guardFeature(req, res, "directPublishing")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(socialPublishAttempts)
      .where(and(
        eq(socialPublishAttempts.postId, req.params.id),
        eq(socialPublishAttempts.tenantDomain, ctx.tenantDomain),
      ))
      .orderBy(desc(socialPublishAttempts.attemptedAt))
      .limit(20);
    res.json(rows);
  });

  // ───── Recipient Lists ─────
  app.get("/api/email-recipient-lists", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(emailRecipientLists)
      .where(and(
        eq(emailRecipientLists.tenantDomain, ctx.tenantDomain),
        eq(emailRecipientLists.marketId, ctx.marketId),
      ))
      .orderBy(desc(emailRecipientLists.createdAt));
    res.json(rows);
  });

  app.post("/api/email-recipient-lists", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const { name, description } = req.body ?? {};
    if (!name || typeof name !== "string") return res.status(400).json({ error: "Name is required" });
    const [row] = await db.insert(emailRecipientLists).values({
      tenantDomain: ctx.tenantDomain,
      marketId: ctx.marketId,
      name: name.trim(),
      description: description ?? null,
      createdBy: req.session.userId!,
    }).returning();
    res.status(201).json(row);
  });

  app.patch("/api/email-recipient-lists/:id", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    if (req.body?.name !== undefined && (typeof req.body.name !== "string" || !req.body.name.trim() || req.body.name.trim().length > 200)) {
      return res.status(400).json({ error: "List name must be between 1 and 200 characters." });
    }
    const updates: any = {};
    if (typeof req.body?.name === "string") updates.name = req.body.name.trim();
    if (typeof req.body?.description === "string") updates.description = req.body.description;
    updates.updatedAt = new Date();
    const [updated] = await db.update(emailRecipientLists).set(updates)
      .where(and(
        eq(emailRecipientLists.id, req.params.id),
        eq(emailRecipientLists.tenantDomain, ctx.tenantDomain),
        ctx.marketId ? eq(emailRecipientLists.marketId, ctx.marketId) : isNull(emailRecipientLists.marketId),
      )).returning({ id: emailRecipientLists.id });
    if (!updated) return res.status(404).json({ error: "List not found" });
    res.json({ success: true });
  });

  app.delete("/api/email-recipient-lists/:id", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const scope = and(
      eq(emailRecipientLists.id, req.params.id),
      eq(emailRecipientLists.tenantDomain, ctx.tenantDomain),
      ctx.marketId ? eq(emailRecipientLists.marketId, ctx.marketId) : isNull(emailRecipientLists.marketId),
    );
    const [existing] = await db.select({ id: emailRecipientLists.id }).from(emailRecipientLists).where(scope).limit(1);
    if (!existing) return res.status(404).json({ error: "List not found" });
    const [activeSend] = await db.select({ id: emailSends.id }).from(emailSends).where(and(
      eq(emailSends.tenantDomain, ctx.tenantDomain), eq(emailSends.listId, req.params.id),
      inArray(emailSends.status, ["pending", "queued", "sending", "ab_holdback"]),
    )).limit(1);
    if (activeSend) return res.status(409).json({ error: "This list is used by an upcoming or active email delivery. Cancel or finish that delivery before deleting the list." });
    const actor = await contactChangeActor(ctx.userId);
    try {
    const [deleted] = await db.transaction(async tx => {
      await setContactChangeActor(tx, actor);
      await tx.select({ id: emailRecipientLists.id }).from(emailRecipientLists).where(scope).for("update");
      // Delete entries while the audience name is still available to history.
      await tx.delete(emailRecipients).where(and(eq(emailRecipients.listId, req.params.id),
        eq(emailRecipients.tenantDomain, ctx.tenantDomain),
        sql`exists (select 1 from ${emailRecipientLists} where ${scope})`,
        sql`not exists (select 1 from ${emailSends} where ${emailSends.listId} = ${req.params.id} and ${emailSends.status} in ('pending', 'queued', 'sending', 'ab_holdback'))`));
      const result = await tx.delete(emailRecipientLists).where(and(scope,
      sql`not exists (select 1 from ${emailSends} where ${emailSends.listId} = ${emailRecipientLists.id} and ${emailSends.status} in ('pending', 'queued', 'sending', 'ab_holdback'))`,
    )).returning({ id: emailRecipientLists.id });
      if (!result.length) throw new Error("List changed or an email delivery started. Reload before deleting.");
      return result;
    });
    if (!deleted) return res.status(409).json({ error: "List changed or an email delivery started. Reload before deleting." });
    res.json({ success: true });
    } catch {
      res.status(409).json({ error: "List changed or could not be deleted. No changes were saved. Reload before deleting." });
    }
  });

  // ───── HubSpot lists as send audiences ─────
  // Browse the tenant's HubSpot contact lists, annotated with any linked
  // Orbit segment (import status, last sync, member count).
  app.get("/api/marketing/hubspot-lists", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    try {
      const { listHubspotContactLists } = await import("../services/hubspot-integration");
      const { marketingSegments, marketingSegmentMembers } = await import("@shared/schema");
      const lists = await listHubspotContactLists(ctx.tenantDomain);

      const linked = await db
        .select()
        .from(marketingSegments)
        .where(and(
          eq(marketingSegments.tenantDomain, ctx.tenantDomain),
          eq(marketingSegments.source, "hubspot_list"),
        ));
      const memberCounts = linked.length > 0
        ? await db
            .select({
              segmentId: marketingSegmentMembers.segmentId,
              memberCount: sql<number>`count(*)::int`,
            })
            .from(marketingSegmentMembers)
            .where(inArray(marketingSegmentMembers.segmentId, linked.map(s => s.id)))
            .groupBy(marketingSegmentMembers.segmentId)
        : [];
      const countMap = new Map(memberCounts.map(c => [c.segmentId, Number(c.memberCount)]));
      const linkedByListId = new Map(linked.map(s => [s.hubspotListId, s]));

      res.json(lists.map(l => {
        const seg = linkedByListId.get(l.listId);
        return {
          ...l,
          linkedSegment: seg ? {
            id: seg.id,
            name: seg.name,
            syncStatus: seg.hubspotSyncStatus,
            syncError: seg.hubspotSyncError,
            lastSyncedAt: seg.lastHubspotSyncAt,
            memberCount: countMap.get(seg.id) ?? 0,
          } : null,
        };
      }));
    } catch (err: any) {
      res.status(502).json({ error: err?.message || "Failed to fetch HubSpot lists" });
    }
  });

  // Import (or re-link) a HubSpot list as an Orbit segment. Creates/finds the
  // linked segment immediately and runs the membership sync through the job
  // queue; the client polls the segment's sync status via the browse endpoint.
  app.post("/api/marketing/hubspot-lists/:listId/import", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    try {
      const { listHubspotContactLists } = await import("../services/hubspot-integration");
      const { ensureHubspotListSegment, enqueueHubspotListSegmentSync } =
        await import("../services/hubspot-list-segment-service");

      // Validate the list exists in the tenant's HubSpot (also gets its name).
      const lists = await listHubspotContactLists(ctx.tenantDomain);
      const list = lists.find(l => l.listId === String(req.params.listId));
      if (!list) return res.status(404).json({ error: "HubSpot list not found" });

      const { segment, created } = await ensureHubspotListSegment({
        tenantDomain: ctx.tenantDomain,
        listId: list.listId,
        listName: list.name,
        createdBy: req.session.userId!,
      });

      // Kick off the sync in the background (job queue) — don't block the
      // request on a potentially large import.
      enqueueHubspotListSegmentSync(segment).catch(err =>
        console.warn(`[HubSpot List Segment] Import sync failed for ${segment.id}: ${err?.message ?? err}`));

      res.status(created ? 201 : 200).json({ segment, created, syncing: true });
    } catch (err: any) {
      const status = err?.status ?? 502;
      res.status(status).json({ error: err?.message || "Failed to import HubSpot list" });
    }
  });

  // Re-sync a linked segment's membership from HubSpot on demand.
  app.post("/api/marketing-segments/:id/hubspot-sync", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    try {
      const { marketingSegments } = await import("@shared/schema");
      const [segment] = await db
        .select()
        .from(marketingSegments)
        .where(and(
          eq(marketingSegments.id, req.params.id),
          eq(marketingSegments.tenantDomain, ctx.tenantDomain),
        ));
      if (!segment) return res.status(404).json({ error: "Segment not found" });
      if (segment.source !== "hubspot_list" || !segment.hubspotListId) {
        return res.status(400).json({ error: "Segment is not linked to a HubSpot list" });
      }
      const { enqueueHubspotListSegmentSync } = await import("../services/hubspot-list-segment-service");
      enqueueHubspotListSegmentSync(segment).catch(err =>
        console.warn(`[HubSpot List Segment] Manual sync failed for ${segment.id}: ${err?.message ?? err}`));
      res.status(202).json({ syncing: true, segmentId: segment.id });
    } catch (err: any) {
      const status = err?.status ?? 500;
      res.status(status).json({ error: err?.message || "Failed to start sync" });
    }
  });

  app.get("/api/email-recipient-lists/:id/recipients", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(emailRecipients)
      .where(and(
        eq(emailRecipients.listId, req.params.id),
        eq(emailRecipients.tenantDomain, ctx.tenantDomain),
      ))
      .orderBy(desc(emailRecipients.createdAt))
      .limit(2000);
    res.json(rows);
  });

  app.post("/api/email-recipient-lists/:id/recipients", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const [list] = await db.select().from(emailRecipientLists)
      .where(and(eq(emailRecipientLists.id, req.params.id), eq(emailRecipientLists.tenantDomain, ctx.tenantDomain),
        ctx.marketId ? eq(emailRecipientLists.marketId, ctx.marketId) : isNull(emailRecipientLists.marketId)));
    if (!list) return res.status(404).json({ error: "List not found" });

    // Accept either { email, name } or { entries: "email,name\nemail2..." } CSV-ish.
    const incoming: Array<{ email: string; name: string | null }> = [];
    if (Array.isArray(req.body?.recipients)) {
      for (const r of req.body.recipients) {
        if (typeof r?.email === "string" && r.email.includes("@")) {
          incoming.push({ email: r.email.trim().toLowerCase(), name: typeof r.name === "string" ? r.name : null });
        }
      }
    } else if (typeof req.body?.bulkText === "string") {
      for (const line of req.body.bulkText.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const [emailRaw, nameRaw] = trimmed.split(",");
        if (emailRaw && emailRaw.includes("@")) {
          incoming.push({ email: emailRaw.trim().toLowerCase(), name: nameRaw?.trim() || null });
        }
      }
    } else if (typeof req.body?.email === "string" && req.body.email.includes("@")) {
      incoming.push({ email: req.body.email.trim().toLowerCase(), name: typeof req.body.name === "string" ? req.body.name : null });
    }
    if (incoming.length === 0) return res.status(400).json({ error: "No valid email addresses provided" });

    // Count only rows actually inserted by checking the returning() result
    // length — duplicates suppressed by onConflictDoNothing return zero rows.
    try {
      const actor = await contactChangeActor(ctx.userId);
      const result = await db.transaction(async tx => {
        await setContactChangeActor(tx, actor);
        const [locked] = await tx.select().from(emailRecipientLists).where(and(
          eq(emailRecipientLists.id, list.id), eq(emailRecipientLists.tenantDomain, ctx.tenantDomain),
        )).for("update");
        if (!locked) throw new Error("List no longer available");
        let inserted = 0;
        let skipped = 0;
        for (const r of incoming) {
        const result = await tx.insert(emailRecipients).values({
          listId: list.id,
          tenantDomain: ctx.tenantDomain,
          email: r.email,
          name: r.name,
          status: "active",
        }).onConflictDoNothing().returning({ id: emailRecipients.id });
        if (result.length > 0) inserted += 1;
        else skipped += 1;
        }
        const [{ c }] = await tx.select({ c: sql<number>`count(*)::int` }).from(emailRecipients)
          .where(and(eq(emailRecipients.listId, list.id), eq(emailRecipients.tenantDomain, ctx.tenantDomain)));
        await tx.update(emailRecipientLists).set({ recipientCount: c, updatedAt: new Date() })
          .where(and(eq(emailRecipientLists.id, list.id), eq(emailRecipientLists.tenantDomain, ctx.tenantDomain)));
        return { inserted, skipped, total: c };
      });
      res.status(201).json(result);
    } catch {
      res.status(500).json({ error: "Could not save list recipients. No changes were saved." });
    }
  });

  // Update a recipient's name, email, and/or status.
  app.patch("/api/email-recipient-lists/:id/recipients/:rid", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);

    const [existing] = await db.select().from(emailRecipients).where(and(
      eq(emailRecipients.id, req.params.rid),
      eq(emailRecipients.listId, req.params.id),
      eq(emailRecipients.tenantDomain, ctx.tenantDomain),
    ));
    if (!existing) return res.status(404).json({ error: "Recipient not found" });

    const VALID_STATUSES = ["active", "unsubscribed", "bounced", "manual_remove"];
    const updates: Record<string, unknown> = {};

    if (typeof req.body?.name === "string") updates.name = req.body.name.trim() || null;
    if (req.body?.name === null) updates.name = null;

    if (typeof req.body?.email === "string") {
      const newEmail = req.body.email.trim().toLowerCase();
      if (!newEmail.includes("@")) return res.status(400).json({ error: "Invalid email address" });
      if (newEmail !== existing.email) {
        // Check uniqueness within the list.
        const [conflict] = await db.select({ id: emailRecipients.id }).from(emailRecipients)
          .where(and(
            eq(emailRecipients.listId, req.params.id),
            eq(emailRecipients.tenantDomain, ctx.tenantDomain),
            eq(emailRecipients.email, newEmail),
          ));
        if (conflict) return res.status(409).json({ error: "That email address is already in this list" });
        updates.email = newEmail;
      }
    }

    if (typeof req.body?.status === "string") {
      if (!VALID_STATUSES.includes(req.body.status)) {
        return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(", ")}` });
      }
      updates.status = req.body.status;
    }

    if (Object.keys(updates).length === 0) return res.json(existing);

    const actor = await contactChangeActor(ctx.userId);
    try {
    const [updated] = await db.transaction(async tx => {
      await setContactChangeActor(tx, actor);
      return tx.update(emailRecipients).set(updates)
      .where(and(
        eq(emailRecipients.id, req.params.rid),
        eq(emailRecipients.listId, req.params.id),
        eq(emailRecipients.tenantDomain, ctx.tenantDomain),
      ))
      .returning();
    });
    res.json(updated);
    } catch {
      res.status(500).json({ error: "Could not update recipient. No changes were saved." });
    }
  });

  app.delete("/api/email-recipient-lists/:id/recipients/:rid", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const actor = await contactChangeActor(ctx.userId);
    try {
    const c = await db.transaction(async tx => {
    await setContactChangeActor(tx, actor);
    await tx.delete(emailRecipients)
      .where(and(
        eq(emailRecipients.id, req.params.rid),
        eq(emailRecipients.listId, req.params.id),
        eq(emailRecipients.tenantDomain, ctx.tenantDomain),
      ));
    const [{ c }] = await tx.select({ c: sql<number>`count(*)::int` }).from(emailRecipients)
      .where(eq(emailRecipients.listId, req.params.id));
    await tx.update(emailRecipientLists).set({ recipientCount: c, updatedAt: new Date() })
      .where(eq(emailRecipientLists.id, req.params.id));
    return c;
    });
    res.json({ success: true, total: c });
    } catch {
      res.status(500).json({ error: "Could not remove recipient. No changes were saved." });
    }
  });

  // ───── Suppressions ─────
  app.get("/api/email-suppressions", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(emailSuppressions)
      .where(eq(emailSuppressions.tenantDomain, ctx.tenantDomain))
      .orderBy(desc(emailSuppressions.createdAt))
      .limit(500);
    res.json(rows);
  });

  app.post("/api/email-suppressions", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const { email, reason, notes } = req.body ?? {};
    if (typeof email !== "string" || !email.includes("@")) return res.status(400).json({ error: "Valid email required" });
    const [row] = await db.insert(emailSuppressions).values({
      tenantDomain: ctx.tenantDomain,
      email: email.trim().toLowerCase(),
      reason: reason || "manual",
      source: "admin_ui",
      notes: notes ?? null,
    }).onConflictDoNothing().returning();
    res.status(201).json(row || { success: true });
  });

  app.delete("/api/email-suppressions/:id", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    await db.delete(emailSuppressions)
      .where(and(eq(emailSuppressions.id, req.params.id), eq(emailSuppressions.tenantDomain, ctx.tenantDomain)));
    res.json({ success: true });
  });

  // ───── Sender Identities ─────
  app.get("/api/email-sender-identities", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(emailSenderIdentities)
      .where(eq(emailSenderIdentities.tenantDomain, ctx.tenantDomain))
      .orderBy(desc(emailSenderIdentities.isDefault), emailSenderIdentities.name);
    res.json(rows);
  });

  app.post("/api/email-sender-identities", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const { name, email, replyToEmail, isDefault } = req.body ?? {};
    if (typeof name !== "string" || !name.trim()) return res.status(400).json({ error: "name is required" });
    if (typeof email !== "string" || !email.includes("@")) return res.status(400).json({ error: "Valid email required" });
    // If marking default, clear any existing default first.
    if (isDefault) {
      await db.update(emailSenderIdentities).set({ isDefault: false })
        .where(eq(emailSenderIdentities.tenantDomain, ctx.tenantDomain));
    }
    const [row] = await db.insert(emailSenderIdentities).values({
      tenantDomain: ctx.tenantDomain,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      replyToEmail: typeof replyToEmail === "string" && replyToEmail.includes("@") ? replyToEmail.trim().toLowerCase() : null,
      isDefault: isDefault === true,
    }).returning();
    res.status(201).json(row);
  });

  app.patch("/api/email-sender-identities/:id", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const [existing] = await db.select().from(emailSenderIdentities)
      .where(and(eq(emailSenderIdentities.id, req.params.id), eq(emailSenderIdentities.tenantDomain, ctx.tenantDomain)));
    if (!existing) return res.status(404).json({ error: "Sender identity not found" });
    const updates: Record<string, unknown> = {};
    if (typeof req.body?.name === "string" && req.body.name.trim()) updates.name = req.body.name.trim();
    if (typeof req.body?.email === "string" && req.body.email.includes("@")) updates.email = req.body.email.trim().toLowerCase();
    if (typeof req.body?.replyToEmail === "string") {
      updates.replyToEmail = req.body.replyToEmail.includes("@") ? req.body.replyToEmail.trim().toLowerCase() : null;
    }
    if (req.body?.replyToEmail === null) updates.replyToEmail = null;
    if (req.body?.isDefault === true) {
      await db.update(emailSenderIdentities).set({ isDefault: false })
        .where(and(eq(emailSenderIdentities.tenantDomain, ctx.tenantDomain), ne(emailSenderIdentities.id, req.params.id)));
      updates.isDefault = true;
    } else if (req.body?.isDefault === false) {
      updates.isDefault = false;
    }
    if (Object.keys(updates).length === 0) return res.json(existing);
    const [updated] = await db.update(emailSenderIdentities).set(updates)
      .where(and(eq(emailSenderIdentities.id, req.params.id), eq(emailSenderIdentities.tenantDomain, ctx.tenantDomain)))
      .returning();
    res.json(updated);
  });

  app.delete("/api/email-sender-identities/:id", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    await db.delete(emailSenderIdentities)
      .where(and(eq(emailSenderIdentities.id, req.params.id), eq(emailSenderIdentities.tenantDomain, ctx.tenantDomain)));
    res.json({ success: true });
  });

  // ───── Sends (Sends tab) ─────
  // Project the columns the Sends UI expects: include the email subject from
  // generated_emails and alias recipient_count → totalRecipients so the
  // client component can render without an extra round-trip.
  app.get("/api/email-sends", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const rows = await db.select({
      id: emailSends.id,
      emailId: emailSends.generatedEmailId,
      subject: generatedEmails.subject,
      listId: emailSends.listId,
      testRecipient: emailSends.testRecipient,
      status: emailSends.status,
      scheduledAt: emailSends.scheduledAt,
      totalRecipients: emailSends.recipientCount,
      sentCount: emailSends.sentCount,
      failedCount: emailSends.failedCount,
      bounceCount: emailSends.bounceCount,
      unsubscribeCount: emailSends.unsubscribeCount,
      spamCount: emailSends.spamCount,
      openCount: emailSends.openCount,
      clickCount: emailSends.clickCount,
      deliveredCount: emailSends.deliveredCount,
      errorMessage: emailSends.errorMessage,
      startedAt: emailSends.startedAt,
      completedAt: emailSends.completedAt,
      createdAt: emailSends.createdAt,
    }).from(emailSends)
      .leftJoin(generatedEmails, eq(generatedEmails.id, emailSends.generatedEmailId))
      .where(and(
        eq(emailSends.tenantDomain, ctx.tenantDomain),
        eq(emailSends.marketId, ctx.marketId),
      ))
      .orderBy(desc(emailSends.createdAt))
      .limit(100);
    // Externally-sent newsletters (marked sent via HubSpot etc.) carry the
    // explicit sent_externally provenance flag and have no delivering
    // email_sends row. Surface them here as synthetic rows so all send
    // history lives on one page. Exclude any email that has a real
    // email_sends row (any status) — its history is already listed above and
    // cancelled/failed rows must not be duplicated as external entries.
    const externals = await db.select({
      id: generatedEmails.id,
      subject: generatedEmails.subject,
      sentAt: generatedEmails.sentAt,
      createdAt: generatedEmails.createdAt,
      hubspotEmailId: generatedEmails.hubspotEmailId,
      hubspotEmailUrl: generatedEmails.hubspotEmailUrl,
    }).from(generatedEmails)
      .where(and(
        eq(generatedEmails.tenantDomain, ctx.tenantDomain),
        eq(generatedEmails.marketId, ctx.marketId),
        eq(generatedEmails.status, "sent"),
        eq(generatedEmails.sentExternally, true),
        sql`NOT EXISTS (
          SELECT 1 FROM email_sends es
          WHERE es.generated_email_id = ${generatedEmails.id}
        )`,
      ))
      .orderBy(desc(generatedEmails.sentAt))
      .limit(100);
    const recordedCounts = rows.length ? await db.select({
      sendId: emailSendRecipients.sendId,
      known: sql<number>`count(distinct lower(${emailSendRecipients.email}))::int`,
      skipped: sql<number>`count(distinct lower(${emailSendRecipients.email})) filter (where ${emailSendRecipients.status} = 'suppressed')::int`,
    }).from(emailSendRecipients).where(and(
      eq(emailSendRecipients.tenantDomain, ctx.tenantDomain),
      inArray(emailSendRecipients.sendId, rows.map(row => row.id)),
    )).groupBy(emailSendRecipients.sendId) : [];
    const countsBySend = new Map(recordedCounts.map(row => [row.sendId, row]));
    res.json(mergeSendHistory(rows.map(row => {
      const counts = countsBySend.get(row.id);
      return { ...row, ...emailSendReportingCounts(row.totalRecipients, counts?.known ?? 0, counts?.skipped ?? 0) };
    }), externals.map(buildExternalSendRow)));
  });

  app.get("/api/email-sends/:id", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    // Project the same shape the list endpoint returns so the drill-down
    // dialog can reuse the EmailSend interface (subject, totalRecipients,
    // openCount, …) without remapping raw column names.
    const [send] = await db.select({
      id: emailSends.id,
      emailId: emailSends.generatedEmailId,
      subject: generatedEmails.subject,
      listId: emailSends.listId,
      testRecipient: emailSends.testRecipient,
      status: emailSends.status,
      scheduledAt: emailSends.scheduledAt,
      totalRecipients: emailSends.recipientCount,
      sentCount: emailSends.sentCount,
      failedCount: emailSends.failedCount,
      bounceCount: emailSends.bounceCount,
      unsubscribeCount: emailSends.unsubscribeCount,
      spamCount: emailSends.spamCount,
      openCount: emailSends.openCount,
      clickCount: emailSends.clickCount,
      deliveredCount: emailSends.deliveredCount,
      errorMessage: emailSends.errorMessage,
      startedAt: emailSends.startedAt,
      completedAt: emailSends.completedAt,
      createdAt: emailSends.createdAt,
    }).from(emailSends)
      .leftJoin(generatedEmails, eq(generatedEmails.id, emailSends.generatedEmailId))
      .where(and(eq(emailSends.id, req.params.id), eq(emailSends.tenantDomain, ctx.tenantDomain)));
    if (!send) return res.status(404).json({ error: "Send not found" });
    const recipients = await db.select({
      id: emailSendRecipients.id,
      email: emailSendRecipients.email,
      name: emailSendRecipients.name,
      status: emailSendRecipients.status,
      suppressionReason: emailSendRecipients.suppressionReason,
      errorMessage: emailSendRecipients.errorMessage,
      sentAt: emailSendRecipients.sentAt,
      deliveredAt: emailSendRecipients.deliveredAt,
      bouncedAt: emailSendRecipients.bouncedAt,
      unsubscribedAt: emailSendRecipients.unsubscribedAt,
      openedAt: emailSendRecipients.openedAt,
      clickedAt: emailSendRecipients.clickedAt,
      openCount: emailSendRecipients.openCount,
      clickCount: emailSendRecipients.clickCount,
      hubspotContactId: emailSendRecipients.hubspotContactId,
      hsSyncStatus: emailSendRecipients.hsSyncStatus,
    }).from(emailSendRecipients)
      .where(eq(emailSendRecipients.sendId, send.id))
      .orderBy(emailSendRecipients.email)
      .limit(500);
    // HubSpot sync reconciliation summary (Phase 4): how many recipients
    // resolved to a contact vs unmatched/pending/errored.
    const syncRows = await db.select({
      status: emailSendRecipients.hsSyncStatus,
      count: sql<number>`count(*)::int`,
    }).from(emailSendRecipients)
      .where(and(eq(emailSendRecipients.sendId, send.id), notInArray(emailSendRecipients.status, ["suppressed"])))
      .groupBy(emailSendRecipients.hsSyncStatus);
    const hubspotSync = { resolved: 0, skipped: 0, pending: 0, error: 0 };
    for (const row of syncRows) {
      const key = (row.status ?? "pending") as keyof typeof hubspotSync;
      if (key in hubspotSync) hubspotSync[key] += Number(row.count);
      else hubspotSync.pending += Number(row.count);
    }
    // Count recipients suppressed as active prospects for the send summary.
    const [prospectSuppressedRow] = await db.select({
      count: sql<number>`count(*)::int`,
    }).from(emailSendRecipients)
      .where(and(
        eq(emailSendRecipients.sendId, send.id),
        eq(emailSendRecipients.suppressionReason, "active_prospect"),
      ));
    const suppressedProspectCount = Number(prospectSuppressedRow?.count ?? 0);
    // Flag recipients who are active sales prospects (not replied/dormant) so
    // the marketing team gets the same cross-awareness the sales rep has.
    const recipientEmails = recipients.map(r => r.email).filter(Boolean) as string[];
    let activeProspectEmailSet = new Set<string>();
    if (recipientEmails.length > 0) {
      const activeProspectRows = await db
        .select({ email: marketingContacts.email })
        .from(prospects)
        .innerJoin(marketingContacts, eq(marketingContacts.id, prospects.contactId))
        .where(and(
          eq(prospects.tenantDomain, ctx.tenantDomain),
          inArray(marketingContacts.email, recipientEmails),
          notInArray(prospects.status, ["replied", "dormant"]),
        ));
      for (const p of activeProspectRows) {
        if (p.email) activeProspectEmailSet.add(p.email.toLowerCase());
      }
    }
    const recipientsWithProspectFlag = recipients.map(r => ({
      ...r,
      isActiveProspect: r.email ? activeProspectEmailSet.has(r.email.toLowerCase()) : false,
    }));
    res.json({ ...send, ...emailSendRecipientCounts(send.totalRecipients, recipients), recipients: recipientsWithProspectFlag, hubspotSync, suppressedProspectCount });
  });

  // Admin-only stats reconciliation for completed sends (e.g. backfilling
  // SendGrid totals from before the signed Event Webhook was enabled, or
  // importing a bounce list onto a completed send).
  app.post("/api/email-sends/:id/reconcile-stats", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const caller = await storage.getUser(req.session.userId!);
    if (!caller || !["Global Admin", "Domain Admin"].includes(caller.role)) {
      return res.status(403).json({ error: "Domain Admin access required" });
    }
    const [send] = await db.select().from(emailSends)
      .where(and(eq(emailSends.id, req.params.id), eq(emailSends.tenantDomain, ctx.tenantDomain)));
    if (!send) return res.status(404).json({ error: "Send not found" });
    if (!["sent", "partial", "completed"].includes(send.status)) {
      return res.status(409).json({ error: "Only completed sends can have their stats reconciled." });
    }

    const body = req.body ?? {};
    const parseNonNegInt = (v: unknown, label: string): number | undefined => {
      if (v === undefined || v === null || v === "") return undefined;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 1_000_000) {
        throw Object.assign(new Error(`${label} must be a whole number of 0 or more.`), { status: 400 });
      }
      return n;
    };

    let deliveredCount: number | undefined;
    let openCount: number | undefined;
    let clickCount: number | undefined;
    let bounceCount: number | undefined;
    let spamCount: number | undefined;
    let unsubscribeCount: number | undefined;
    try {
      deliveredCount = parseNonNegInt(body.deliveredCount, "Delivered count");
      openCount = parseNonNegInt(body.openCount, "Opens count");
      clickCount = parseNonNegInt(body.clickCount, "Clicks count");
      bounceCount = parseNonNegInt(body.bounceCount, "Bounced count");
      spamCount = parseNonNegInt(body.spamCount, "Spam count");
      unsubscribeCount = parseNonNegInt(body.unsubscribeCount, "Unsubscribe count");
    } catch (err: any) {
      return res.status(err.status || 400).json({ error: err.message });
    }

    const rawBounced: unknown[] = Array.isArray(body.bouncedEmails) ? body.bouncedEmails : [];
    if (rawBounced.length > 5000) {
      return res.status(400).json({ error: "Upload at most 5,000 bounced email addresses per reconciliation." });
    }
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const bouncedEmails = Array.from(new Set(
      rawBounced
        .filter((e): e is string => typeof e === "string")
        .map(e => e.trim().toLowerCase())
        .filter(e => emailRe.test(e)),
    ));
    const suppressBouncedEmails = body.suppressBouncedEmails !== false;
    const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : null;

    if (
      deliveredCount === undefined &&
      openCount === undefined &&
      clickCount === undefined &&
      bounceCount === undefined &&
      spamCount === undefined &&
      unsubscribeCount === undefined &&
      bouncedEmails.length === 0
    ) {
      return res.status(400).json({ error: "Provide at least one updated stat or bounced email list." });
    }
    if (deliveredCount !== undefined && send.sentCount > 0 && deliveredCount > send.sentCount) {
      return res.status(400).json({ error: `Delivered count (${deliveredCount}) cannot exceed Sent count (${send.sentCount}).` });
    }
    if (bounceCount !== undefined && send.sentCount > 0 && bounceCount > send.sentCount) {
      return res.status(400).json({ error: `Bounced count (${bounceCount}) cannot exceed Sent count (${send.sentCount}).` });
    }

    const now = new Date();
    const result = await db.transaction(async tx => {
      let bouncedRecipientsMarked = 0;
      let suppressionsAdded = 0;

      if (bouncedEmails.length > 0) {
        for (let i = 0; i < bouncedEmails.length; i += 500) {
          const chunk = bouncedEmails.slice(i, i + 500);
          const updatedRcpts = await tx.update(emailSendRecipients)
            .set({
              status: "bounced",
              bouncedAt: now,
              errorMessage: "Reconciled bounce",
            })
            .where(and(
              eq(emailSendRecipients.sendId, send.id),
              eq(emailSendRecipients.tenantDomain, ctx.tenantDomain),
              inArray(sql`lower(${emailSendRecipients.email})`, chunk),
              notInArray(emailSendRecipients.status, ["bounced", "suppressed"]),
            ))
            .returning({ id: emailSendRecipients.id });
          bouncedRecipientsMarked += updatedRcpts.length;

          if (suppressBouncedEmails) {
            const existing = await tx.select({ email: emailSuppressions.email })
              .from(emailSuppressions)
              .where(and(
                eq(emailSuppressions.tenantDomain, ctx.tenantDomain),
                inArray(sql`lower(${emailSuppressions.email})`, chunk),
              ));
            const existingSet = new Set(existing.map(r => r.email.toLowerCase()));
            const toInsert = chunk.filter(e => !existingSet.has(e));
            if (toInsert.length > 0) {
              await tx.insert(emailSuppressions).values(
                toInsert.map(email => ({
                  tenantDomain: ctx.tenantDomain,
                  email,
                  reason: "bounce",
                  source: "admin_reconcile",
                  notes: note ?? "Reconciled from provider bounce report",
                })),
              ).onConflictDoNothing();
              suppressionsAdded += toInsert.length;
            }
          }
        }
      }

      let effectiveBounceCount = bounceCount;
      if (effectiveBounceCount === undefined && bouncedEmails.length > 0) {
        const [bouncedRow] = await tx.select({ count: sql<number>`count(*)::int` })
          .from(emailSendRecipients)
          .where(and(
            eq(emailSendRecipients.sendId, send.id),
            eq(emailSendRecipients.tenantDomain, ctx.tenantDomain),
            eq(emailSendRecipients.status, "bounced"),
          ));
        effectiveBounceCount = Math.max(send.bounceCount, Number(bouncedRow?.count ?? 0));
      }

      const patch: Partial<typeof emailSends.$inferInsert> = {};
      if (deliveredCount !== undefined) patch.deliveredCount = deliveredCount;
      if (openCount !== undefined) patch.openCount = openCount;
      if (clickCount !== undefined) patch.clickCount = clickCount;
      if (effectiveBounceCount !== undefined) patch.bounceCount = effectiveBounceCount;
      if (spamCount !== undefined) patch.spamCount = spamCount;
      if (unsubscribeCount !== undefined) patch.unsubscribeCount = unsubscribeCount;

      const [updatedSend] = Object.keys(patch).length > 0
        ? await tx.update(emailSends).set(patch).where(eq(emailSends.id, send.id)).returning()
        : [send];

      await tx.insert(marketingAuditLog).values({
        tenantDomain: ctx.tenantDomain,
        marketId: send.marketId ?? null,
        userId: req.session.userId!,
        action: "email_send_stats_reconciled",
        entityType: "email_send",
        entityId: send.id,
        status: "ok",
        message: note ?? "Reconciled send statistics from provider report",
        details: {
          before: {
            deliveredCount: send.deliveredCount,
            openCount: send.openCount,
            clickCount: send.clickCount,
            bounceCount: send.bounceCount,
            spamCount: send.spamCount,
            unsubscribeCount: send.unsubscribeCount,
          },
          after: {
            deliveredCount: updatedSend.deliveredCount,
            openCount: updatedSend.openCount,
            clickCount: updatedSend.clickCount,
            bounceCount: updatedSend.bounceCount,
            spamCount: updatedSend.spamCount,
            unsubscribeCount: updatedSend.unsubscribeCount,
          },
          bouncedRecipientsMarked,
          suppressionsAdded,
          note,
        },
      });

      return { send: updatedSend, bouncedRecipientsMarked, suppressionsAdded };
    });

    res.json({ ok: true, ...result });
  });

  // Prospect check — UI calls this when a list is selected so we can warn the
  // operator if any recipients are currently in an active sales cadence.
  // Active prospect = status NOT IN ('replied', 'dormant').
  // Read-only; no state changes.
  app.post("/api/email-prospect-check", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const { listId } = req.body ?? {};
    if (!listId || typeof listId !== "string") {
      return res.status(400).json({ error: "listId is required" });
    }
    try {
      // Load all active recipients from the list.
      const recipients = await db
        .select({ email: emailRecipients.email })
        .from(emailRecipients)
        .where(and(
          eq(emailRecipients.listId, listId),
          eq(emailRecipients.tenantDomain, ctx.tenantDomain),
          eq(emailRecipients.status, "active"),
        ))
        .limit(5000);
      if (recipients.length === 0) {
        return res.json({ count: 0, emails: [] });
      }
      const candidateEmails = recipients.map(r => r.email.trim().toLowerCase());
      const activeProspects = await db
        .select({
          email: marketingContacts.email,
          firstName: marketingContacts.firstName,
          lastName: marketingContacts.lastName,
          companyName: marketingContacts.company,
          status: prospects.status,
        })
        .from(prospects)
        .innerJoin(marketingContacts, eq(marketingContacts.id, prospects.contactId))
        .where(and(
          eq(prospects.tenantDomain, ctx.tenantDomain),
          inArray(marketingContacts.email, candidateEmails),
          notInArray(prospects.status, ["replied", "dormant"]),
        ));
      res.json({
        count: activeProspects.length,
        emails: activeProspects.map(p => p.email),
        prospects: activeProspects.map(p => ({
          email: p.email,
          name: [p.firstName, p.lastName].filter(Boolean).join(" "),
          companyName: p.companyName,
          status: p.status,
        })),
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to check prospects" });
    }
  });

  // Pre-send suppression preview — UI calls this when the operator selects a
  // list so we can surface "X deliverable / Y suppressed (with reasons)"
  // before the user confirms the send. Read-only; no state changes.
  app.get("/api/email-recipient-lists/:listId/deliverability", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    try {
      const preview = await previewListDeliverability({
        tenantDomain: ctx.tenantDomain,
        listId: req.params.listId,
      });
      res.json(preview);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to preview deliverability" });
    }
  });

  // ── Mark an email as sent externally (e.g. via HubSpot) ───────────────────
  app.post("/api/generated-emails/:id/mark-sent", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    try {
      const ctx = await getRequestContext(req);
      const [email] = await db.select().from(generatedEmails)
        .where(and(eq(generatedEmails.id, req.params.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain)));
      if (!email) return res.status(404).json({ error: "Email not found" });
      const { sentAt: sentAtRaw, hubspotEmailId, hubspotEmailUrl } = req.body ?? {};
      const sentAt = sentAtRaw ? new Date(sentAtRaw) : (email.sentAt ?? new Date());
      // Optional link to the HubSpot marketing email this was sent as.
      // Accept a pasted URL and/or a raw numeric id; derive the id from the
      // URL when possible (e.g. .../marketing-email/12345/... or ?emailId=).
      let hsId: string | null = typeof hubspotEmailId === "string" && /^\d{1,20}$/.test(hubspotEmailId.trim()) ? hubspotEmailId.trim() : null;
      // Server-side URL validation: only persist HTTPS links on HubSpot-owned
      // hosts. A pasted javascript:/data: URL must never reach an <a href>.
      let hsUrl: string | null = null;
      if (typeof hubspotEmailUrl === "string" && hubspotEmailUrl.trim()) {
        try {
          const u = new URL(hubspotEmailUrl.trim());
          const hostOk = u.hostname === "hubspot.com" || u.hostname.endsWith(".hubspot.com");
          if (u.protocol !== "https:" || !hostOk) {
            return res.status(400).json({ error: "The HubSpot link must be an https:// URL on a hubspot.com domain." });
          }
          hsUrl = u.toString().slice(0, 2000);
        } catch {
          return res.status(400).json({ error: "The HubSpot link is not a valid URL." });
        }
      }
      if (!hsId && hsUrl) {
        const m = hsUrl.match(/(?:marketing-email|email)\/(?:[a-z-]+\/)?(\d{5,})/i) ?? hsUrl.match(/[?&]emailId=(\d+)/i);
        if (m) hsId = m[1];
      }
      // Cancel any not-yet-delivered Orbit (SendGrid) sends for this email so an
      // external "already sent via HubSpot" flag can't race a queued delivery
      // into a duplicate. In-flight ("sending") rows are left alone — they are
      // already being delivered and terminalize on their own.
      const cancelled = await db.update(emailSends)
        .set({ status: "failed", errorMessage: "Cancelled — email was marked as sent externally (e.g. via HubSpot).", completedAt: new Date() })
        .where(and(
          eq(emailSends.generatedEmailId, email.id),
          eq(emailSends.tenantDomain, ctx.tenantDomain),
          inArray(emailSends.status, ["pending", "queued"]),
        ))
        .returning({ id: emailSends.id });
      await db.update(generatedEmails)
        .set({
          status: "sent", sentAt, sentExternally: true, updatedAt: new Date(),
          ...(hsId ? { hubspotEmailId: hsId } : {}),
          ...(hsUrl ? { hubspotEmailUrl: hsUrl } : {}),
        })
        .where(and(eq(generatedEmails.id, email.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain)));
      res.json({ ok: true, sentAt: sentAt.toISOString(), cancelledQueuedSends: cancelled.length });
    } catch (err: any) {
      console.error("[mark-sent]", err.message);
      res.status(500).json({ error: err.message || "Failed to mark email as sent" });
    }
  });

  // ── Fetch HubSpot open/click stats for a linked email ────────────────────
  app.get("/api/generated-emails/:id/hubspot-stats", async (req, res) => {
    if (!await guardFeature(req, res, "emailNewsletters")) return;
    try {
      const ctx = await getRequestContext(req);
      const [email] = await db.select({
        id: generatedEmails.id,
        hubspotEmailId: generatedEmails.hubspotEmailId,
        tenantDomain: generatedEmails.tenantDomain,
      }).from(generatedEmails)
        .where(and(eq(generatedEmails.id, req.params.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain)));
      if (!email) return res.status(404).json({ error: "Email not found" });
      if (!email.hubspotEmailId) return res.status(400).json({ error: "No HubSpot email ID is linked to this newsletter." });

      const { fetchHubspotEmailStats, hasHubspotMarketingEmailScopes } = await import("../services/hubspot-integration");
      const { storage } = await import("../storage");
      const conn = await storage.getHubspotConnection(ctx.tenantDomain);
      if (!conn) return res.status(400).json({ error: "HubSpot is not connected for this account." });
      if (!hasHubspotMarketingEmailScopes(conn)) {
        return res.status(403).json({
          error: "HubSpot email statistics are not available for this connection because HubSpot restricts the marketing-email scope.",
          code: "HUBSPOT_MARKETING_EMAIL_SCOPE_UNAVAILABLE",
        });
      }
      const stats = await fetchHubspotEmailStats(ctx.tenantDomain, email.hubspotEmailId);
      if (!stats) return res.status(404).json({ error: "HubSpot could not find statistics for this email. It may still be sending." });
      res.json(stats);
    } catch (err: any) {
      console.error("[hubspot-stats]", err.message);
      res.status(500).json({ error: err.message || "Failed to fetch HubSpot stats" });
    }
  });

  app.post("/api/generated-emails/:id/send", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const [email] = await db.select().from(generatedEmails)
      .where(and(eq(generatedEmails.id, req.params.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain),
        sql`${generatedEmails.marketId} IS NOT DISTINCT FROM ${ctx.marketId}`));
    if (!email) return res.status(404).json({ error: "Email not found" });

    const { listId, segmentId, testRecipient, testRecipients, scheduledAt, trackOpens, trackClicks, excludeActiveProspects, excludeUnengaged, marketingContactsOnly, senderIdentityId, subscriptionTypeIds } = req.body ?? {};
    if ([listId, segmentId].some(id => id != null && (typeof id !== "string" || !id.trim() || id.length > 100))) {
      return res.status(400).json({ error: "Choose a valid audience." });
    }
    const explicitAudienceCount = [listId, segmentId, testRecipient, testRecipients]
      .filter(v => v !== undefined && v !== null && v !== "").length;
    if (explicitAudienceCount > 1) {
      return res.status(400).json({ error: "Choose exactly one audience: recipient list, segment, or test addresses." });
    }
    const isTest = testRecipients !== undefined || !!testRecipient;
    const effectiveListId = explicitAudienceCount > 0
      ? (typeof listId === "string" && listId.trim() ? listId.trim() : null)
      : (email.recipientListId ?? null);
    const effectiveSegmentId = explicitAudienceCount > 0
      ? (typeof segmentId === "string" && segmentId.trim() ? segmentId.trim() : null)
      : (email.marketingSegmentId ?? null);
    if (!isTest && (!effectiveListId && !effectiveSegmentId)) {
      return res.status(400).json({ error: "Choose exactly one audience: recipient list, segment, or test addresses." });
    }
    if (effectiveListId && effectiveSegmentId) {
      return res.status(400).json({ error: "Choose exactly one audience: recipient list, segment, or test addresses." });
    }
    const effectiveSenderIdentityId = senderIdentityId !== undefined
      ? (typeof senderIdentityId === "string" && senderIdentityId.trim() ? senderIdentityId.trim() : null)
      : (email.senderIdentityId ?? null);

    const parsedTests = isTest ? testRecipientsSchema.safeParse(testRecipients ?? [testRecipient]) : null;
    if (parsedTests && !parsedTests.success) {
      return res.status(400).json({ error: "Enter between 1 and 10 valid test email addresses." });
    }
    if (isTest && scheduledAt) {
      return res.status(400).json({ error: "Test copies are sent immediately and cannot be scheduled." });
    }

    // Validate segmentId belongs to this tenant before dispatching.
    if (effectiveSegmentId && !isTest) {
      const { marketingSegments } = await import("@shared/schema");
      const [seg] = await db.select({ id: marketingSegments.id })
        .from(marketingSegments)
        .where(and(eq(marketingSegments.id, effectiveSegmentId), eq(marketingSegments.tenantDomain, ctx.tenantDomain)));
      if (!seg) return res.status(404).json({ error: "Segment not found" });
    }

    // Approval gating — only approved emails (or already-sent ones being
    // re-sent to a different list) may be dispatched. Test sends to the
    // creator are exempt so reviewers can preview without a state change.
    const allowedStatuses = new Set(["approved", "sent"]);
    if (!isTest && !allowedStatuses.has(email.status)) {
      return res.status(409).json({
        error: `Email must be approved before sending (current status: ${email.status}).`,
        status: email.status,
      });
    }
    if (effectiveListId && !isTest) {
      const [list] = await db.select({ id: emailRecipientLists.id }).from(emailRecipientLists).where(and(
        eq(emailRecipientLists.id, effectiveListId), eq(emailRecipientLists.tenantDomain, ctx.tenantDomain),
        sql`${emailRecipientLists.marketId} IS NOT DISTINCT FROM ${ctx.marketId}`,
      ));
      if (!list) return res.status(404).json({ error: "Recipient list not found in this workspace." });
    }

    let scheduledAtDate: Date | null = null;
    if (scheduledAt) {
      const d = new Date(scheduledAt);
      if (isNaN(d.getTime())) return res.status(400).json({ error: "Invalid scheduledAt" });
      scheduledAtDate = d;
    }

    try {
      if (testRecipients !== undefined && parsedTests?.success) {
        const result = await sendTestCopies(parsedTests.data, address => dispatchEmailSend({
          tenantDomain: ctx.tenantDomain, marketId: ctx.marketId, email,
          testRecipient: address, createdBy: req.session.userId!, baseUrl: getBaseUrl(req),
          trackOpens: typeof trackOpens === "boolean" ? trackOpens : undefined,
          trackClicks: typeof trackClicks === "boolean" ? trackClicks : undefined,
          senderIdentityId: effectiveSenderIdentityId,
          subscriptionTypeIds: Array.isArray(subscriptionTypeIds) ? subscriptionTypeIds.filter((x: any) => typeof x === "string") : [],
        }));
        return res.status(201).json(result);
      }
      const result = await dispatchEmailSend({
        tenantDomain: ctx.tenantDomain,
        marketId: ctx.marketId,
        email,
        listId: effectiveListId,
        segmentId: effectiveSegmentId,
        testRecipient: parsedTests?.success ? parsedTests.data[0] : null,
        createdBy: req.session.userId!,
        baseUrl: getBaseUrl(req),
        scheduledAt: scheduledAtDate,
        trackOpens: typeof trackOpens === "boolean" ? trackOpens : undefined,
        trackClicks: typeof trackClicks === "boolean" ? trackClicks : undefined,
        excludeActiveProspects: excludeActiveProspects === true,
        excludeUnengaged: excludeUnengaged === true,
        marketingContactsOnly: marketingContactsOnly === true,
        senderIdentityId: effectiveSenderIdentityId,
        subscriptionTypeIds: Array.isArray(subscriptionTypeIds) ? subscriptionTypeIds.filter((x: any) => typeof x === "string") : [],
      });
      res.status(201).json(result);
    } catch (err: any) {
      const status = err?.status ?? 500;
      res.status(status).json({ error: err?.message || "Failed to dispatch send" });
    }
  });

  // ───── Subscription Types ─────

  app.get("/api/email-subscription-types", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(emailSubscriptionTypes)
      .where(eq(emailSubscriptionTypes.tenantDomain, ctx.tenantDomain))
      .orderBy(emailSubscriptionTypes.sortOrder, emailSubscriptionTypes.name);
    res.json(rows);
  });

  app.post("/api/email-subscription-types", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const caller = await storage.getUser(req.session.userId!);
    if (!caller || !["Global Admin", "Domain Admin"].includes(caller.role)) {
      return res.status(403).json({ error: "Domain Admin access required" });
    }
    const { name, description, isTransactional, hubspotTypeId, isEnabled, sortOrder } = req.body ?? {};
    if (!name?.trim()) return res.status(400).json({ error: "name is required" });
    try {
      const [row] = await db.insert(emailSubscriptionTypes).values({
        tenantDomain: ctx.tenantDomain,
        name: String(name).trim(),
        description: description ? String(description).trim() : null,
        isTransactional: isTransactional === true,
        hubspotTypeId: hubspotTypeId ? String(hubspotTypeId).trim() : null,
        isEnabled: isEnabled !== false,
        sortOrder: typeof sortOrder === "number" ? sortOrder : 0,
        createdBy: req.session.userId!,
      }).returning();
      res.status(201).json(row);
    } catch (err: any) {
      if (err?.code === "23505") return res.status(409).json({ error: "A subscription type with that name already exists" });
      throw err;
    }
  });

  app.patch("/api/email-subscription-types/:id", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const caller = await storage.getUser(req.session.userId!);
    if (!caller || !["Global Admin", "Domain Admin"].includes(caller.role)) {
      return res.status(403).json({ error: "Domain Admin access required" });
    }
    const { name, description, isTransactional, hubspotTypeId, isEnabled, sortOrder } = req.body ?? {};
    const update: Record<string, unknown> = { updatedAt: new Date() };
    if (name !== undefined) update.name = String(name).trim();
    if (description !== undefined) update.description = description ? String(description).trim() : null;
    if (isTransactional !== undefined) update.isTransactional = isTransactional === true;
    if (hubspotTypeId !== undefined) update.hubspotTypeId = hubspotTypeId ? String(hubspotTypeId).trim() : null;
    if (isEnabled !== undefined) update.isEnabled = isEnabled !== false;
    if (sortOrder !== undefined) update.sortOrder = Number(sortOrder);
    const [updated] = await db.update(emailSubscriptionTypes).set(update as any)
      .where(and(
        eq(emailSubscriptionTypes.id, req.params.id),
        eq(emailSubscriptionTypes.tenantDomain, ctx.tenantDomain),
      )).returning();
    if (!updated) return res.status(404).json({ error: "Not found" });
    res.json(updated);
  });

  app.delete("/api/email-subscription-types/:id", async (req, res) => {
    if (!await guardFeature(req, res, "directEmailDelivery")) return;
    const ctx = await getRequestContext(req);
    const caller = await storage.getUser(req.session.userId!);
    if (!caller || !["Global Admin", "Domain Admin"].includes(caller.role)) {
      return res.status(403).json({ error: "Domain Admin access required" });
    }
    const deleted = await db.delete(emailSubscriptionTypes)
      .where(and(
        eq(emailSubscriptionTypes.id, req.params.id),
        eq(emailSubscriptionTypes.tenantDomain, ctx.tenantDomain),
      )).returning({ id: emailSubscriptionTypes.id });
    if (deleted.length === 0) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  });

  // ───── Audit log ─────
  app.get("/api/marketing-audit-log", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    const rows = await db.select().from(marketingAuditLog)
      .where(eq(marketingAuditLog.tenantDomain, ctx.tenantDomain))
      .orderBy(desc(marketingAuditLog.createdAt))
      .limit(200);
    res.json(rows);
  });

  // ───── A/B Test variant management ──────────────────────────────────────

  /** List variants for an email (currently only B). */
  app.get("/api/generated-emails/:id/variants", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    const [email] = await db.select({ id: generatedEmails.id }).from(generatedEmails)
      .where(and(eq(generatedEmails.id, req.params.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain)));
    if (!email) return res.status(404).json({ error: "Email not found" });
    const variants = await db.select().from(emailCampaignVariants)
      .where(eq(emailCampaignVariants.generatedEmailId, req.params.id));
    res.json(variants);
  });

  /** Create or update the B variant. */
  app.put("/api/generated-emails/:id/variants/B", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    const [email] = await db.select().from(generatedEmails)
      .where(and(eq(generatedEmails.id, req.params.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain)));
    if (!email) return res.status(404).json({ error: "Email not found" });
    const { subject, htmlBody, textBody } = req.body ?? {};
    if (!subject || typeof subject !== "string") {
      return res.status(400).json({ error: "subject is required" });
    }
    const [existing] = await db.select({ id: emailCampaignVariants.id }).from(emailCampaignVariants)
      .where(and(
        eq(emailCampaignVariants.generatedEmailId, req.params.id),
        eq(emailCampaignVariants.variantLabel, "B"),
      ));
    if (existing) {
      const [updated] = await db.update(emailCampaignVariants).set({
        subject,
        htmlBody: htmlBody ?? "",
        textBody: textBody ?? null,
        updatedAt: new Date(),
      }).where(eq(emailCampaignVariants.id, existing.id)).returning();
      return res.json(updated);
    }
    const [created] = await db.insert(emailCampaignVariants).values({
      generatedEmailId: req.params.id,
      tenantDomain: ctx.tenantDomain,
      variantLabel: "B",
      subject,
      htmlBody: htmlBody ?? "",
      textBody: textBody ?? null,
    }).returning();
    res.status(201).json(created);
  });

  /** Delete the B variant (also disables A/B on the parent email). */
  app.delete("/api/generated-emails/:id/variants/B", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    const [email] = await db.select({ id: generatedEmails.id }).from(generatedEmails)
      .where(and(eq(generatedEmails.id, req.params.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain)));
    if (!email) return res.status(404).json({ error: "Email not found" });
    await db.delete(emailCampaignVariants)
      .where(and(
        eq(emailCampaignVariants.generatedEmailId, req.params.id),
        eq(emailCampaignVariants.variantLabel, "B"),
      ));
    await db.update(generatedEmails).set({
      abTestEnabled: false,
      updatedAt: new Date(),
    }).where(eq(generatedEmails.id, req.params.id));
    res.json({ ok: true });
  });

  /** Update A/B test configuration on the email (split %, metric, hours). */
  app.patch("/api/generated-emails/:id/ab-config", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    const [email] = await db.select().from(generatedEmails)
      .where(and(eq(generatedEmails.id, req.params.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain)));
    if (!email) return res.status(404).json({ error: "Email not found" });
    const { abTestEnabled, abTestSplit, abWinnerMetric, abEvaluationHours } = req.body ?? {};
    const patch: Partial<typeof email> = { updatedAt: new Date() } as any;
    if (typeof abTestEnabled === "boolean") (patch as any).abTestEnabled = abTestEnabled;
    if (typeof abTestSplit === "number") (patch as any).abTestSplit = Math.max(5, Math.min(49, abTestSplit));
    if (abWinnerMetric === "open_rate" || abWinnerMetric === "click_rate") (patch as any).abWinnerMetric = abWinnerMetric;
    if (typeof abEvaluationHours === "number" && abEvaluationHours >= 1) (patch as any).abEvaluationHours = abEvaluationHours;
    const [updated] = await db.update(generatedEmails).set(patch as any).where(eq(generatedEmails.id, req.params.id)).returning();
    res.json(updated);
  });

  /** Get A/B test results (open/click rates per variant). */
  app.get("/api/generated-emails/:id/ab-results", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    const [email] = await db.select().from(generatedEmails)
      .where(and(eq(generatedEmails.id, req.params.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain)));
    if (!email) return res.status(404).json({ error: "Email not found" });

    // Scope to the most recent test run: find the holdback row (one per run)
    // ordered by creation time and use its abTestRunId to pull the A/B sends.
    const [latestHoldback] = await db.select({ runId: emailSends.abTestRunId })
      .from(emailSends)
      .where(and(
        eq(emailSends.generatedEmailId, req.params.id),
        eq(emailSends.isAbHoldback, true),
        sql`${emailSends.abTestRunId} IS NOT NULL`,
      ))
      .orderBy(desc(emailSends.createdAt))
      .limit(1);

    const sends = latestHoldback?.runId
      ? await db.select().from(emailSends)
          .where(and(
            eq(emailSends.abTestRunId, latestHoldback.runId),
            eq(emailSends.isAbHoldback, false),
            sql`${emailSends.abVariantLabel} IS NOT NULL`,
          ))
      : [];

    const sendA = sends.find(s => s.abVariantLabel === "A");
    const sendB = sends.find(s => s.abVariantLabel === "B");
    const [bVariant] = await db.select({ subject: emailCampaignVariants.subject }).from(emailCampaignVariants)
      .where(and(
        eq(emailCampaignVariants.generatedEmailId, req.params.id),
        eq(emailCampaignVariants.variantLabel, "B"),
      ));
    res.json({
      abTestEnabled: email.abTestEnabled,
      abWinnerMetric: email.abWinnerMetric ?? "open_rate",
      abEvaluationHours: email.abEvaluationHours,
      abTestSplit: email.abTestSplit,
      winnerVariantLabel: email.abWinnerVariantLabel ?? null,
      winnerDeclaredAt: email.abWinnerDeclaredAt ?? null,
      variantA: sendA ? {
        subjectLine: email.subject,
        recipientCount: sendA.recipientCount,
        openCount: sendA.openCount,
        clickCount: sendA.clickCount,
        openRate: sendA.recipientCount > 0 ? sendA.openCount / sendA.recipientCount : 0,
        clickRate: sendA.recipientCount > 0 ? sendA.clickCount / sendA.recipientCount : 0,
        status: sendA.status,
      } : null,
      variantB: sendB ? {
        subjectLine: bVariant?.subject ?? "",
        recipientCount: sendB.recipientCount,
        openCount: sendB.openCount,
        clickCount: sendB.clickCount,
        openRate: sendB.recipientCount > 0 ? sendB.openCount / sendB.recipientCount : 0,
        clickRate: sendB.recipientCount > 0 ? sendB.clickCount / sendB.recipientCount : 0,
        status: sendB.status,
      } : null,
    });
  });

  /** Preview email with personalization tokens resolved from a sample contact. */
  app.post("/api/generated-emails/:id/preview-tokens", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    const ctx = await getRequestContext(req);
    const [email] = await db.select().from(generatedEmails)
      .where(and(eq(generatedEmails.id, req.params.id), eq(generatedEmails.tenantDomain, ctx.tenantDomain)));
    if (!email) return res.status(404).json({ error: "Email not found" });
    const { contactId, variant } = req.body ?? {};
    let subject = email.subject;
    let htmlBody = email.htmlBody;
    if (variant === "B") {
      const [bVariant] = await db.select().from(emailCampaignVariants)
        .where(and(
          eq(emailCampaignVariants.generatedEmailId, req.params.id),
          eq(emailCampaignVariants.variantLabel, "B"),
        ));
      if (bVariant) { subject = bVariant.subject; htmlBody = bVariant.htmlBody; }
    }
    // Resolve tokens — if no contactId use synthetic example values
    const resolvedSubject = await resolveTokensPreview(subject, ctx.tenantDomain, contactId ?? null);
    const resolvedHtml = await resolveTokensPreview(htmlBody, ctx.tenantDomain, contactId ?? null);
    // Fetch sample contact for display
    let sampleContact: any = null;
    if (contactId) {
      const [c] = await db.select({ email: marketingContacts.email, firstName: marketingContacts.firstName, company: marketingContacts.company })
        .from(marketingContacts)
        .where(and(eq(marketingContacts.id, contactId), eq(marketingContacts.tenantDomain, ctx.tenantDomain)));
      sampleContact = c ?? null;
    }
    res.json({ subject: resolvedSubject, htmlBody: resolvedHtml, sampleContact, knownTokens: KNOWN_TOKENS });
  });

  /** List available personalization tokens (for the token picker). */
  app.get("/api/email-personalization-tokens", async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    res.json(KNOWN_TOKENS);
  });
}
