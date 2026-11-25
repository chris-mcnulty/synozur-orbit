/**
 * HubSpot marketing-email sync — service (Phase 1).
 *
 * Phase 1 surface is read-only: pull each candidate recipient's subscription
 * (consent) state from HubSpot so the send pipeline can suppress contacts who
 * opted out in HubSpot even when Orbit never recorded it. Writing engagement
 * to contact timelines and pushing unsubscribes back to HubSpot are later
 * phases.
 *
 * Legacy opt-out/backfill callers can inspect skipped results. Commercial
 * delivery MUST use requireHubspotConsent: connected or previously linked
 * tenants fail closed on disabled features, missing scopes or incomplete checks.
 *
 * The 2026-03 communication-preferences endpoints are not modeled by the
 * pinned @hubspot/api-client, so we call them over REST with the tenant's
 * refreshed access token.
 */

import { storage } from "../storage";
import {
  getTenantAccessToken,
  hasHubspotEmailScopes,
  HUBSPOT_REST_HOST,
} from "./hubspot-integration";
import { dedupeEmails, isOptedOutFromStatusPayload, isOptedOutForSubscription, normalizeEmail } from "./hubspot-email-sync-core";
import { checkFeatureAccessAsync } from "./plan-policy";

/**
 * Whether the marketing-email sync feature is enabled for this tenant's plan.
 * Gates every HubSpot sync side-effect so a downgrade or a manual feature
 * override (hubspotEmailSync = false) disables sync even while a HubSpot
 * connection still exists. Fails closed (disabled) on error.
 */
export async function isHubspotEmailSyncEnabled(tenantDomain: string): Promise<boolean> {
  try {
    const tenant = await storage.getTenantByDomain(tenantDomain);
    const gate = await checkFeatureAccessAsync(tenant?.plan || "free", "hubspotEmailSync");
    return gate.allowed;
  } catch {
    return false;
  }
}

// Cap how many per-contact status lookups we perform inline per send. The
// bulk status endpoint (Marketing Hub Enterprise) is a later optimization.
// Lists above this cap return an explicit skipped result; governed delivery
// rejects that result rather than falling back to local suppression.
function boundedInteger(raw: string | undefined, fallback: number, max: number) {
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= max ? value : fallback;
}
const CONSENT_PULL_MAX = boundedInteger(process.env.MARKETING_HS_CONSENT_PULL_MAX, 1000, 5000);
const CONSENT_PULL_CONCURRENCY = boundedInteger(process.env.MARKETING_HS_CONSENT_CONCURRENCY, 5, 10);

export interface ConsentPullResult {
  /** Normalized emails that HubSpot reports as opted out of marketing email. */
  optedOut: Set<string>;
  /** True when the pull actually ran (connected + scoped + within cap). */
  ran: boolean;
  unknown?: Set<string>;
  /** Reason the pull was skipped, for diagnostics/audit. */
  skippedReason?: "disabled" | "not_connected" | "missing_scopes" | "too_large" | "error";
}

const EMPTY_SKIPPED = (reason: ConsentPullResult["skippedReason"]): ConsentPullResult => ({
  optedOut: new Set(),
  ran: false,
  skippedReason: reason,
});

/**
 * Returns the subset of `emails` that HubSpot reports as opted out of
 * marketing email. Best-effort: on any failure returns an empty opted-out set
 * (never throws), so the caller falls back to local suppression alone.
 *
 * When `emailCategory` is provided, the check is scoped to the HubSpot
 * subscription ID mapped to that Orbit category. This means a contact opted
 * out of "Product Updates" is NOT flagged when sending a "Newsletter" and vice
 * versa. Falls back to the default subscription ID when no mapping exists, and
 * to the global aggregate check when neither is configured.
 */
export async function pullSubscriptionStatus(
  tenantDomain: string,
  emails: string[],
  /** Orbit email subscription type name (e.g. "Newsletter"). */
  emailCategory?: string | null,
): Promise<ConsentPullResult> {
  const candidates = dedupeEmails(emails);
  if (candidates.length === 0) return { optedOut: new Set(), ran: true };

  const conn = await storage.getHubspotConnection(tenantDomain);
  if (!conn) return EMPTY_SKIPPED("not_connected");
  if (!(await isHubspotEmailSyncEnabled(tenantDomain))) return EMPTY_SKIPPED("disabled");
  if (!hasHubspotEmailScopes(conn)) return EMPTY_SKIPPED("missing_scopes");
  if (candidates.length > CONSENT_PULL_MAX) return EMPTY_SKIPPED("too_large");

  let accessToken: string;
  try {
    ({ accessToken } = await getTenantAccessToken(tenantDomain));
  } catch {
    return EMPTY_SKIPPED("error");
  }

  // Resolve the subscription ID to use for per-contact checks.
  // When a category-specific mapping exists it is used; otherwise the global
  // default applies. If neither is set, fetchOptedOut uses the aggregate rule.
  const subscriptionId = emailCategory
    ? await resolveSubscriptionIdForCategory(tenantDomain, conn, emailCategory)
    : resolveSubscriptionId(conn);

  const optedOut = new Set<string>();
  const unknown = new Set<string>();
  let hadError = false;

  // Bounded-concurrency worker over the candidate list.
  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < candidates.length) {
      const email = candidates[cursor++];
      try {
        const state = await fetchConsentState(accessToken, email, subscriptionId);
        if (state === "unsubscribed") optedOut.add(email);
        if (state === "unknown") unknown.add(email);
      } catch {
        hadError = true;
        unknown.add(email);
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(CONSENT_PULL_CONCURRENCY, candidates.length) }, worker),
  );

  return { optedOut, unknown, ran: true, skippedReason: hadError ? "error" : undefined };
}

/** A connected portal governs delivery even when its feature/scopes are disabled.
 * Linked contacts remain governed after disconnect. No missing result is permission.
 */
export async function isHubspotGoverned(tenantDomain: string): Promise<boolean> {
  const conn = await storage.getHubspotConnection(tenantDomain);
  const { db } = await import("../db");
  const { and, eq, isNotNull, sql } = await import("drizzle-orm");
  if (conn) {
    // Disconnecting a portal must not silently turn commercial delivery into
    // standalone mode, including manually-entered lists with no CRM-linked rows.
    await db.execute(sql`INSERT INTO hubspot_rollout_checks(tenant_domain,key)
      VALUES (${tenantDomain},'hubspot_governed') ON CONFLICT DO NOTHING`);
    return true;
  }
    const { marketingContacts } = await import("@shared/schema");
    const linked = await db.select({ id: marketingContacts.id }).from(marketingContacts)
      .where(and(eq(marketingContacts.tenantDomain, tenantDomain), isNotNull(marketingContacts.hubspotContactId))).limit(1);
  if (linked.length) return true;
  const marker = await db.execute(sql`SELECT key FROM hubspot_rollout_checks
    WHERE tenant_domain=${tenantDomain} AND key='hubspot_governed' LIMIT 1`);
  return marker.rows.length > 0;
}

export async function requireHubspotConsent(
  tenantDomain: string, emails: string[], category?: string | null,
): Promise<Set<string> & { unknown?: Set<string> }> {
  if (!await isHubspotGoverned(tenantDomain)) return new Set();
  const conn = await storage.getHubspotConnection(tenantDomain);
  if (!conn) throw new Error("HubSpot-governed delivery blocked: reconnect HubSpot and verify consent.");
  if (!category || !await storage.getHubspotSubscriptionId(tenantDomain, category)) {
    throw new Error("HubSpot-governed delivery requires one explicit marketing category with a category-specific HubSpot mapping.");
  }
  const result = await pullSubscriptionStatus(tenantDomain, emails, category);
  if (!result.ran || result.skippedReason) {
    throw new Error(`HubSpot consent check incomplete; delivery blocked (${result.skippedReason || "unavailable"}).`);
  }
  // Diagnostic evidence only. Delivery always checks the provider again.
  const { db } = await import("../db");
  const { sql } = await import("drizzle-orm");
  const subscriptionId = await storage.getHubspotSubscriptionId(tenantDomain, category);
  for (const email of dedupeEmails(emails)) {
    const state = result.optedOut.has(email) ? "unsubscribed"
      : result.unknown?.has(email) ? "unknown" : "subscribed";
    await db.execute(sql`INSERT INTO hubspot_consent_evidence(tenant_domain,email,category,subscription_id,state)
      VALUES (${tenantDomain},${email},${category},${subscriptionId!},${state})
      ON CONFLICT(tenant_domain,email,category) DO UPDATE
      SET state=excluded.state,subscription_id=excluded.subscription_id,checked_at=now()`);
  }
  return Object.defineProperty(new Set([...result.optedOut, ...(result.unknown ?? [])]), "unknown", {
    value: result.unknown,
  });
}

export type ConsentWriteResult = "ok" | "skipped" | "blocked" | "error";

/**
 * Resolve the HubSpot subscription id this tenant uses for marketing email:
 * the per-connection default, or a portal-agnostic env fallback.
 */
function resolveSubscriptionId(conn: { defaultSubscriptionId?: string | null }): string | undefined {
  const id = conn.defaultSubscriptionId || process.env.HUBSPOT_DEFAULT_SUBSCRIPTION_ID;
  return id && String(id).trim() ? String(id).trim() : undefined;
}

/**
 * Look up the HubSpot subscription ID for a given Orbit email category,
 * falling back to the connection's global default when no mapping exists.
 * Returns undefined when neither a mapping nor a default is configured.
 */
async function resolveSubscriptionIdForCategory(
  tenantDomain: string,
  conn: { defaultSubscriptionId?: string | null },
  emailCategory?: string | null,
): Promise<string | undefined> {
  if (emailCategory) {
    const mapped = await storage.getHubspotSubscriptionId(tenantDomain, emailCategory);
    if (mapped) return mapped;
  }
  return resolveSubscriptionId(conn);
}

/**
 * Push an unsubscribe (opt-out) for `email` back to HubSpot's communication
 * preferences. Best-effort, never throws.
 *
 * - "skipped": not connected / missing scopes / no subscription id configured
 *   (local suppression already blocks the send; the pre-send consent pull
 *   keeps HubSpot authoritative once a subscription id is set).
 * - "blocked": HubSpot refused and an independent read did not establish
 *   suppression. This is NOT synchronization success.
 */
export async function pushUnsubscribe(
  tenantDomain: string,
  email: string,
  /** When provided, uses this specific HubSpot subscription ID instead of the tenant default. */
  subscriptionIdOverride?: string | null,
  /** Orbit email category name. Used to look up the mapped subscription ID when no override is given. */
  emailCategory?: string | null,
): Promise<ConsentWriteResult> {
  try {
    if (!(await isHubspotEmailSyncEnabled(tenantDomain))) return "skipped";
    const conn = await storage.getHubspotConnection(tenantDomain);
    if (!conn || !hasHubspotEmailScopes(conn)) return "skipped";
    const subscriptionId = subscriptionIdOverride?.trim()
      || await resolveSubscriptionIdForCategory(tenantDomain, conn, emailCategory);
    if (!subscriptionId) return "skipped";

    const { accessToken } = await getTenantAccessToken(tenantDomain);
    const res = await fetch(`${HUBSPOT_REST_HOST}/communication-preferences/v3/unsubscribe`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ emailAddress: normalizeEmail(email), subscriptionId }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) return "ok";
    // A client error is not proof of an opt-out. Independently verify state.
    if (res.status === 400 || res.status === 409) {
      return await fetchConsentState(accessToken, normalizeEmail(email), subscriptionId) === "unsubscribed" ? "ok" : "blocked";
    }
    return "error";
  } catch {
    return "error";
  }
}

/**
 * Push a (re)subscribe for `email` to HubSpot. Used by the preference center
 * when a recipient opts back in themselves. Best-effort; HubSpot blocks
 * programmatic re-subscribe for contacts who opted out via an email link, in
 * which case this returns "blocked" and the next pre-send consent pull will
 * keep them suppressed — HubSpot stays authoritative.
 */
export async function pushSubscribe(
  tenantDomain: string,
  email: string,
  /** When provided, uses this specific HubSpot subscription ID instead of the tenant default. */
  subscriptionIdOverride?: string | null,
  /** Orbit email category name. Used to look up the mapped subscription ID when no override is given. */
  emailCategory?: string | null,
): Promise<ConsentWriteResult> {
  try {
    if (!(await isHubspotEmailSyncEnabled(tenantDomain))) return "skipped";
    const conn = await storage.getHubspotConnection(tenantDomain);
    if (!conn || !hasHubspotEmailScopes(conn)) return "skipped";
    const subscriptionId = subscriptionIdOverride?.trim()
      || await resolveSubscriptionIdForCategory(tenantDomain, conn, emailCategory);
    if (!subscriptionId) return "skipped";

    const { accessToken } = await getTenantAccessToken(tenantDomain);
    const res = await fetch(`${HUBSPOT_REST_HOST}/communication-preferences/v3/subscribe`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        emailAddress: normalizeEmail(email),
        subscriptionId,
        legalBasis: "CONSENT_WITH_NOTICE",
        legalBasisExplanation: "Contact resubscribed via the email preference center.",
      }),
    });
    if (res.ok) return "ok";
    if (res.status === 400 || res.status === 409) return "blocked";
    return "error";
  } catch {
    return "error";
  }
}

/**
 * Fetch a single recipient's subscription status. A 404 (recipient unknown to
 * the preferences system) is treated as "not opted out".
 *
 * When subscriptionId is provided the check is scoped to that specific
 * subscription (uses isOptedOutForSubscription). Without it the global
 * aggregate logic (isOptedOutFromStatusPayload) applies — opted out only when
 * all subscriptions show UNSUBSCRIBED with no SUBSCRIBED remaining.
 */
export async function fetchConsentState(
  accessToken: string,
  email: string,
  subscriptionId?: string,
): Promise<"subscribed" | "unsubscribed" | "unknown"> {
  const url = `${HUBSPOT_REST_HOST}/communication-preferences/v3/status/email/${encodeURIComponent(email)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 404) return "unknown";
  if (!res.ok) {
    throw new Error(`HubSpot subscription status ${res.status}`);
  }
  const payload = await res.json().catch(() => null);
  if (subscriptionId) {
    const entries = payload?.subscriptionStatuses;
    if (!Array.isArray(entries)) return "unknown";
    const entry = entries.find((s: any) => String(s.id) === subscriptionId);
    if (entry?.status === "UNSUBSCRIBED") return "unsubscribed";
    if (entry?.status === "SUBSCRIBED") return "subscribed";
    return "unknown";
  }
  return isOptedOutFromStatusPayload(payload) ? "unsubscribed" : "unknown";
}
