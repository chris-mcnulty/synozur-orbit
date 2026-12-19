/**
 * Contact Engagement Classification Service
 *
 * Computes native Orbit engagement status ("engaged" | "unengaged" | "unknown")
 * from Orbit delivery and strong-engagement history (clicks, replies, form
 * submissions) using configurable inactivity criteria, and surfaces any stored
 * HubSpot unengaged signal alongside it — without requiring HubSpot to be
 * connected.
 *
 * Contacts with no delivery history (or fewer than `minDelivered` distinct
 * delivered sends over the lookback window) are NEVER falsely labeled
 * "unengaged": they stay "unknown".
 */

import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { tenants } from "@shared/schema";
import {
  DEFAULT_ENGAGEMENT_MIN_DELIVERED,
  DEFAULT_ENGAGEMENT_WINDOW_DAYS,
  MAX_ENGAGEMENT_MIN_DELIVERED,
  MAX_ENGAGEMENT_WINDOW_DAYS,
  MIN_ENGAGEMENT_MIN_DELIVERED,
  MIN_ENGAGEMENT_WINDOW_DAYS,
  resolveTenantEngagementSettings,
  type ContactEngagementSummary,
  type EngagementSource,
  type EngagementStatus,
  type TenantEngagementSettings,
} from "@shared/contact-engagement";

export {
  DEFAULT_ENGAGEMENT_MIN_DELIVERED,
  DEFAULT_ENGAGEMENT_WINDOW_DAYS,
  MAX_ENGAGEMENT_MIN_DELIVERED,
  MAX_ENGAGEMENT_WINDOW_DAYS,
  MIN_ENGAGEMENT_MIN_DELIVERED,
  MIN_ENGAGEMENT_WINDOW_DAYS,
  resolveTenantEngagementSettings,
  type ContactEngagementSummary,
  type EngagementSource,
  type EngagementStatus,
  type TenantEngagementSettings,
};

export interface EngagementPolicyOptions {
  windowDays?: number;
  minDelivered?: number;
}

export interface EngagementHistoryInput {
  lastStrongAt?: string | Date | null;
  firstDeliveredAt?: string | Date | null;
  deliveredInWindow: number;
}

export function resolveEngagementPolicy(opts?: EngagementPolicyOptions): {
  windowDays: number;
  minDelivered: number;
} {
  const rawWindow = opts?.windowDays ?? DEFAULT_ENGAGEMENT_WINDOW_DAYS;
  const rawMin = opts?.minDelivered ?? DEFAULT_ENGAGEMENT_MIN_DELIVERED;
  return {
    windowDays:
      Number.isFinite(rawWindow) &&
      rawWindow >= MIN_ENGAGEMENT_WINDOW_DAYS &&
      rawWindow <= MAX_ENGAGEMENT_WINDOW_DAYS
        ? Math.floor(rawWindow)
        : DEFAULT_ENGAGEMENT_WINDOW_DAYS,
    minDelivered:
      Number.isFinite(rawMin) &&
      rawMin >= MIN_ENGAGEMENT_MIN_DELIVERED &&
      rawMin <= MAX_ENGAGEMENT_MIN_DELIVERED
        ? Math.floor(rawMin)
        : DEFAULT_ENGAGEMENT_MIN_DELIVERED,
  };
}

/**
 * Load a tenant's saved engagement thresholds and default send-time exclusion
 * toggles, falling back safely to 180 days / 5 deliveries / false toggles if
 * the tenant row is missing or holds out-of-range values.
 */
export async function getTenantEngagementPolicy(
  tenantDomain: string,
  executor: Partial<Pick<typeof db, "select" | "execute">> = db,
): Promise<TenantEngagementSettings> {
  try {
    if (typeof executor.execute === "function") {
      const result = await executor.execute(sql`
        SELECT
          engagement_window_days AS "engagementWindowDays",
          engagement_min_delivered AS "engagementMinDelivered",
          default_exclude_unengaged AS "defaultExcludeUnengaged",
          default_marketing_contacts_only AS "defaultMarketingContactsOnly"
        FROM tenants
        WHERE domain = ${tenantDomain}
        LIMIT 1
      `);
      const row = (result.rows as Array<any>)[0] ?? null;
      return resolveTenantEngagementSettings(row);
    }
    if (typeof executor.select === "function") {
      const [row] = await executor
        .select({
          engagementWindowDays: tenants.engagementWindowDays,
          engagementMinDelivered: tenants.engagementMinDelivered,
          defaultExcludeUnengaged: tenants.defaultExcludeUnengaged,
          defaultMarketingContactsOnly: tenants.defaultMarketingContactsOnly,
        })
        .from(tenants)
        .where(eq(tenants.domain, tenantDomain))
        .limit(1);
      return resolveTenantEngagementSettings(row ?? null);
    }
  } catch {
    // Safe fallback if tenants table is unavailable in an isolated unit test
  }
  return resolveTenantEngagementSettings(null);
}

/**
 * Pure Orbit-native engagement classifier.
 *  - "engaged": strong engagement (click, reply, form submission) within windowDays.
 *  - "unengaged": first Orbit delivery is at least windowDays old AND at least
 *    minDelivered distinct sends were delivered in the window, with no strong
 *    engagement in the window.
 *  - "unknown": insufficient delivery history (e.g. new or never-emailed contact).
 */
export function classifyEngagement(
  input: EngagementHistoryInput,
  windowDays = DEFAULT_ENGAGEMENT_WINDOW_DAYS,
  minDelivered = DEFAULT_ENGAGEMENT_MIN_DELIVERED,
  now = Date.now(),
): EngagementStatus {
  const policy = resolveEngagementPolicy({ windowDays, minDelivered });
  const cutoff = now - policy.windowDays * 86_400_000;
  if (input.lastStrongAt && +new Date(input.lastStrongAt) >= cutoff) return "engaged";
  if (
    input.firstDeliveredAt &&
    +new Date(input.firstDeliveredAt) <= cutoff &&
    input.deliveredInWindow >= policy.minDelivered
  ) {
    return "unengaged";
  }
  return "unknown";
}

/**
 * Inspect stored HubSpot metadata on a contact (works identically even after
 * HubSpot is disconnected) for an explicit unengaged signal.
 */
export function extractHubspotUnengagedSignal(
  metadata: unknown,
  minDelivered = DEFAULT_ENGAGEMENT_MIN_DELIVERED,
): boolean {
  if (!metadata || typeof metadata !== "object") return false;
  const snapshot = (metadata as Record<string, any>).hubspotSourceSnapshot;
  if (!snapshot || typeof snapshot !== "object") return false;
  if (snapshot.unengaged === true || String(snapshot.unengaged ?? "").toLowerCase() === "true") {
    return true;
  }
  const sendsSince = snapshot.sendsSinceLastEngagement;
  if (sendsSince !== null && sendsSince !== undefined && /^\d+$/.test(String(sendsSince).trim())) {
    return Number(String(sendsSince).trim()) >= minDelivered;
  }
  return false;
}

/**
 * Combine Orbit-native engagement history with any stored HubSpot unengaged
 * signal. Recent Orbit strong engagement always overrides a stale HubSpot
 * unengaged signal.
 */
export function evaluateContactEngagement(
  input: EngagementHistoryInput & { metadata?: unknown },
  opts?: EngagementPolicyOptions & { now?: number },
): ContactEngagementSummary {
  const policy = resolveEngagementPolicy(opts);
  const now = opts?.now ?? Date.now();
  const nativeStatus = classifyEngagement(input, policy.windowDays, policy.minDelivered, now);
  const hubspotUnengaged = extractHubspotUnengagedSignal(input.metadata, policy.minDelivered);

  let status: EngagementStatus = nativeStatus;
  let source: EngagementSource = nativeStatus === "unknown" ? "none" : "orbit";
  if (nativeStatus === "unknown" && hubspotUnengaged) {
    status = "unengaged";
    source = "hubspot";
  }

  const toIso = (value: string | Date | null | undefined) => {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  };

  return {
    status,
    nativeStatus,
    source,
    hubspotUnengaged,
    deliveredInWindow: Number(input.deliveredInWindow) || 0,
    firstDeliveredAt: toIso(input.firstDeliveredAt),
    lastStrongAt: toIso(input.lastStrongAt),
    windowDays: policy.windowDays,
    minDelivered: policy.minDelivered,
  };
}

// ---------------------------------------------------------------------------
// SQL expressions (for GET /api/marketing-contacts, segments, and send checks)
// ---------------------------------------------------------------------------

function buildEngagementSqlParts(opts?: EngagementPolicyOptions) {
  const { windowDays, minDelivered } = resolveEngagementPolicy(opts);
  const cutoffSql = sql`now() - (${windowDays}::int * interval '1 day')`;

  const lastStrongAt = sql`GREATEST(
    (SELECT max(ev.occurred_at) FROM marketing_contact_events ev
      WHERE ev.tenant_domain = marketing_contacts.tenant_domain
        AND ev.contact_id = marketing_contacts.id
        AND ev.event_type IN ('email_click', 'link_click', 'form_submit', 'email_reply', 'reply')),
    (SELECT max(r.clicked_at) FROM email_send_recipients r
      JOIN email_sends s ON s.id = r.send_id AND s.tenant_domain = r.tenant_domain
      WHERE r.tenant_domain = marketing_contacts.tenant_domain
        AND marketing_contacts.email IS NOT NULL
        AND lower(r.email) = lower(marketing_contacts.email)
        AND r.clicked_at IS NOT NULL),
    (SELECT max(p.updated_at) FROM prospects p
      WHERE p.tenant_domain = marketing_contacts.tenant_domain
        AND p.contact_id = marketing_contacts.id
        AND p.status = 'replied')
  )`;

  const firstDeliveredAt = sql`(SELECT min(r.delivered_at) FROM email_send_recipients r
    JOIN email_sends s ON s.id = r.send_id AND s.tenant_domain = r.tenant_domain
    WHERE r.tenant_domain = marketing_contacts.tenant_domain
      AND marketing_contacts.email IS NOT NULL
      AND lower(r.email) = lower(marketing_contacts.email)
      AND r.delivered_at IS NOT NULL)`;

  const deliveredInWindow = sql`COALESCE((SELECT count(DISTINCT r.send_id)::int FROM email_send_recipients r
    JOIN email_sends s ON s.id = r.send_id AND s.tenant_domain = r.tenant_domain
    WHERE r.tenant_domain = marketing_contacts.tenant_domain
      AND marketing_contacts.email IS NOT NULL
      AND lower(r.email) = lower(marketing_contacts.email)
      AND r.delivered_at IS NOT NULL
      AND r.delivered_at >= ${cutoffSql}), 0)`;

  const hubspotUnengaged = sql`(
    lower(coalesce(marketing_contacts.metadata->'hubspotSourceSnapshot'->>'unengaged', '')) = 'true'
    OR CASE
      WHEN coalesce(marketing_contacts.metadata->'hubspotSourceSnapshot'->>'sendsSinceLastEngagement', '') ~ '^[0-9]{1,9}$'
      THEN (marketing_contacts.metadata->'hubspotSourceSnapshot'->>'sendsSinceLastEngagement')::int >= ${minDelivered}::int
      ELSE false
    END
  )`;

  const isEngaged = sql`(${lastStrongAt}) >= ${cutoffSql}`;
  const isNativeUnengaged = sql`((${firstDeliveredAt}) <= ${cutoffSql} AND (${deliveredInWindow}) >= ${minDelivered})`;

  const nativeStatus = sql`CASE
    WHEN ${isEngaged} THEN 'engaged'
    WHEN ${isNativeUnengaged} THEN 'unengaged'
    ELSE 'unknown'
  END`;

  const effectiveStatus = sql`CASE
    WHEN ${isEngaged} THEN 'engaged'
    WHEN ${isNativeUnengaged} OR ${hubspotUnengaged} THEN 'unengaged'
    ELSE 'unknown'
  END`;

  const source = sql`CASE
    WHEN ${isEngaged} THEN 'orbit'
    WHEN ${isNativeUnengaged} THEN 'orbit'
    WHEN ${hubspotUnengaged} THEN 'hubspot'
    ELSE 'none'
  END`;

  return {
    windowDays,
    minDelivered,
    lastStrongAt,
    firstDeliveredAt,
    deliveredInWindow,
    hubspotUnengaged,
    nativeStatus,
    effectiveStatus,
    source,
  };
}

/**
 * Scalar JSONB projection against `marketing_contacts` for list/detail queries.
 * Avoids row-multiplying joins and keeps pagination counts exact.
 */
export function contactEngagementProjection(opts?: EngagementPolicyOptions): SQL<ContactEngagementSummary> {
  const p = buildEngagementSqlParts(opts);
  return sql<ContactEngagementSummary>`jsonb_build_object(
    'status', ${p.effectiveStatus},
    'nativeStatus', ${p.nativeStatus},
    'source', ${p.source},
    'hubspotUnengaged', COALESCE(${p.hubspotUnengaged}, false),
    'deliveredInWindow', ${p.deliveredInWindow},
    'firstDeliveredAt', ${p.firstDeliveredAt},
    'lastStrongAt', ${p.lastStrongAt},
    'windowDays', ${p.windowDays}::int,
    'minDelivered', ${p.minDelivered}::int
  )`;
}

/**
 * SQL predicate against `marketing_contacts` matching a given engagement status
 * (or excluding it when `negate` is true).
 */
export function contactEngagementCondition(
  status: EngagementStatus,
  opts?: EngagementPolicyOptions & { negate?: boolean },
): SQL {
  const p = buildEngagementSqlParts(opts);
  return opts?.negate
    ? sql`(${p.effectiveStatus}) <> ${status}`
    : sql`(${p.effectiveStatus}) = ${status}`;
}

/**
 * Batch send-time evaluator: returns unengaged candidate emails (lowercased)
 * with human-readable exclusion details. Never mutates consent or hold state.
 */
export async function getUnengagedEmailsForSend(
  tenantDomain: string,
  emails: string[],
  opts?: EngagementPolicyOptions,
  executor: Pick<typeof db, "execute"> = db,
): Promise<Map<string, { detail: string; source: EngagementSource; deliveredInWindow: number }>> {
  const unique = [...new Set(emails.map(e => e.trim().toLowerCase()).filter(Boolean))];
  const excluded = new Map<string, { detail: string; source: EngagementSource; deliveredInWindow: number }>();
  if (!unique.length) return excluded;

  let resolvedOpts: EngagementPolicyOptions = opts ?? {};
  if (opts?.windowDays === undefined || opts?.minDelivered === undefined) {
    const tenantPolicy = await getTenantEngagementPolicy(tenantDomain, executor);
    resolvedOpts = {
      windowDays: opts?.windowDays ?? tenantPolicy.windowDays,
      minDelivered: opts?.minDelivered ?? tenantPolicy.minDelivered,
    };
  }

  const p = buildEngagementSqlParts(resolvedOpts);
  const emailList = sql.join(unique.map(e => sql`${e}`), sql`,`);
  const result = await executor.execute(sql`
    SELECT
      lower(marketing_contacts.email) AS email,
      ${p.effectiveStatus} AS status,
      ${p.source} AS source,
      ${p.deliveredInWindow} AS "deliveredInWindow"
    FROM marketing_contacts
    WHERE marketing_contacts.tenant_domain = ${tenantDomain}
      AND marketing_contacts.metadata->>'deletedAt' IS NULL
      AND marketing_contacts.email IS NOT NULL
      AND lower(marketing_contacts.email) IN (${emailList})
  `);

  for (const row of result.rows as Array<{
    email: string;
    status: EngagementStatus;
    source: EngagementSource;
    deliveredInWindow: number;
  }>) {
    if (row.status !== "unengaged") continue;
    const delivered = Number(row.deliveredInWindow) || 0;
    const detail = row.source === "hubspot"
      ? "Unengaged contact (flagged in HubSpot with no recent Orbit engagement)"
      : `Unengaged contact (${delivered} delivered in last ${p.windowDays} days with no clicks, replies, or form submissions)`;
    excluded.set(row.email, { detail, source: row.source, deliveredInWindow: delivered });
  }

  return excluded;
}

/**
 * Batch send-time evaluator: returns candidate emails (lowercased) that should
 * be excluded when `marketingContactsOnly` is enabled.
 * Any active contact explicitly marked `is_marketing_contact = false` (or any
 * list-only address without an active marketing contact record) is excluded.
 */
export async function getNonMarketingEmailsForSend(
  tenantDomain: string,
  emails: string[],
  executor: Pick<typeof db, "execute"> = db,
): Promise<Map<string, string>> {
  const unique = [...new Set(emails.map(e => e.trim().toLowerCase()).filter(Boolean))];
  const excluded = new Map<string, string>();
  if (!unique.length) return excluded;

  const emailList = sql.join(unique.map(e => sql`${e}`), sql`,`);
  const result = await executor.execute(sql`
    SELECT
      lower(marketing_contacts.email) AS email,
      marketing_contacts.is_marketing_contact AS "isMarketingContact"
    FROM marketing_contacts
    WHERE marketing_contacts.tenant_domain = ${tenantDomain}
      AND marketing_contacts.metadata->>'deletedAt' IS NULL
      AND marketing_contacts.email IS NOT NULL
      AND lower(marketing_contacts.email) IN (${emailList})
  `);

  const byEmail = new Map<string, boolean>();
  for (const row of result.rows as Array<{ email: string; isMarketingContact: boolean }>) {
    byEmail.set(row.email, row.isMarketingContact === true);
  }

  for (const email of unique) {
    const flag = byEmail.get(email);
    if (flag === false) {
      excluded.set(email, "Marked as non-marketing contact in Orbit");
    } else if (flag === undefined) {
      excluded.set(email, "Not marked as a marketing contact in Orbit");
    }
  }

  return excluded;
}
