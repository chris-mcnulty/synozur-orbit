import { db } from "../db";
import { sql } from "drizzle-orm";
import { storage } from "../storage";
import { hasHubspotEmailScopes } from "./hubspot-integration";
import { isHubspotEmailSyncEnabled } from "./hubspot-email-sync";
import { importedDeliveryBlocks } from "./contact-import-protection-service";

export const ROLLOUT_CHECKS = [
  ["tenant_scope", "Confirm Synozur tenant and connected portal; import all, send eligible only"],
  ["sender_auth", "Verify sender and domain SPF, DKIM and DMARC authentication"],
  ["reply_to", "Verify monitored reply-to address"],
  ["mailing_address", "Verify physical mailing address in the delivered footer"],
  ["webhook", "Verify signed delivery, bounce, spam and unsubscribe webhooks"],
  ["subscription_mapping", "Review the single marketing category and exact HubSpot subscription mapping"],
  ["unsubscribe_roundtrip", "Record internal unsubscribe round-trip and HubSpot read-back evidence"],
  ["recovery_holds", "Review recovery holds against current category-specific permission; release separately"],
  ["engagement_policy", "Approve engagement evidence window and delivered-message threshold before applying exclusions"],
  ["import_reconciliation", "Record authorized full-import totals, conflicts, failures and reconciliation"],
  ["pilot_audience", "Record pilot eligible count and every exclusion count after fresh consent checks"],
  ["stop_criteria", "Approve staged-send volume, monitoring owner, bounce/complaint thresholds and stop criteria"],
  ["launch_authorization", "Record separate authorization for import, hold release, enrollment and each send stage"],
] as const;

export function classifyEngagement(
  input: { lastStrongAt?: string | Date | null; firstDeliveredAt?: string | Date | null; deliveredInWindow: number },
  windowDays = 180, minDelivered = 5, now = Date.now(),
): "engaged" | "unengaged" | "unknown" {
  const cutoff = now - windowDays * 86400000;
  if (input.lastStrongAt && +new Date(input.lastStrongAt) >= cutoff) return "engaged";
  if (input.firstDeliveredAt && +new Date(input.firstDeliveredAt) <= cutoff
    && input.deliveredInWindow >= minDelivered) return "unengaged";
  return "unknown";
}

export function classifyEligibility(input: {
  email: string | null; held: boolean; optedOut: boolean;
  mappingReady: boolean; state?: string; fresh: boolean; importHeld?: boolean;
}): string {
  if (!input.email?.trim()) return "missing_email";
  if (input.importHeld) return "import_protection";
  if (input.held) return "recovery_hold";
  if (input.optedOut || (input.fresh && input.state === "unsubscribed")) return "opted_out";
  if (!input.mappingReady || !input.fresh || input.state !== "subscribed") return "unknown_permission";
  return "eligible";
}

export async function getOutboundReadiness(tenant: string, category: string | null, windowDays: number, minDelivered: number) {
  const conn = await storage.getHubspotConnection(tenant);
  const subscriptionId = category ? await storage.getHubspotSubscriptionId(tenant, category) : null;
  const categoriesResult = await db.execute(sql`SELECT name FROM email_subscription_types
    WHERE tenant_domain=${tenant} AND is_enabled AND NOT is_transactional ORDER BY name`);
  const categoryValid = categoriesResult.rows.some((r: any) => r.name === category);
  const mappingReady = !!(conn && categoryValid && subscriptionId && hasHubspotEmailScopes(conn)
    && await isHubspotEmailSyncEnabled(tenant));
  const rows = await db.execute(sql`
    SELECT c.id,c.email,c.hubspot_contact_id,c.metadata,c.email_opt_out,c.email_opt_out_source,
      e.state,e.checked_at,e.subscription_id,
      EXISTS(SELECT 1 FROM email_suppressions s WHERE s.tenant_domain=c.tenant_domain AND s.email=lower(c.email))
      OR EXISTS(SELECT 1 FROM email_subscription_preferences p
        JOIN email_subscription_types t ON t.id=p.subscription_type_id AND t.tenant_domain=p.tenant_domain
        WHERE p.tenant_domain=c.tenant_domain AND p.email=lower(c.email) AND t.name=${category}
        AND p.opted_out_at IS NOT NULL) AS suppressed,
      GREATEST((SELECT max(ev.occurred_at) FROM marketing_contact_events ev
        WHERE ev.tenant_domain=c.tenant_domain AND ev.contact_id=c.id
        AND ev.event_type IN ('email_click','link_click','form_submit')),
        (SELECT max(r.clicked_at) FROM email_send_recipients r
          JOIN email_sends s ON s.id=r.send_id AND s.tenant_domain=r.tenant_domain
          WHERE r.tenant_domain=c.tenant_domain AND lower(r.email)=lower(c.email))) AS last_strong_at,
      (SELECT min(r.delivered_at) FROM email_send_recipients r
        JOIN email_sends s ON s.id=r.send_id AND s.tenant_domain=r.tenant_domain
        WHERE r.tenant_domain=c.tenant_domain AND lower(r.email)=lower(c.email)) AS first_delivered_at,
      (SELECT count(DISTINCT r.send_id)::int FROM email_send_recipients r
        JOIN email_sends s ON s.id=r.send_id AND s.tenant_domain=r.tenant_domain
        WHERE r.tenant_domain=c.tenant_domain AND lower(r.email)=lower(c.email)
        AND r.delivered_at >= now() - ${windowDays} * interval '1 day') AS delivered_in_window
    FROM marketing_contacts c LEFT JOIN hubspot_consent_evidence e
      ON e.tenant_domain=c.tenant_domain AND e.email=lower(c.email) AND e.category=${category}
    WHERE c.tenant_domain=${tenant} ORDER BY c.email NULLS LAST
  `);
  const importBlocked = await importedDeliveryBlocks(tenant, (rows.rows as any[]).map(r => r.email).filter(Boolean));
  const counts = { total: rows.rows.length, linked: 0, missingEmail: 0, recoveryHeld: 0, importHeld: 0,
    optedOut: 0, unknownPermission: 0, eligible: 0, engaged: 0, unengaged: 0, unknownHistory: 0 };
  let consentCheckedAt: string | null = null;
  const contacts = (rows.rows as any[]).map(row => {
    if (row.hubspot_contact_id) counts.linked++;
    const held = row.email_opt_out_source === "recovery_hold";
    const fresh = !!row.checked_at && Date.now() - +new Date(row.checked_at) < 15 * 60000
      && row.subscription_id === subscriptionId;
    const eligibility = classifyEligibility({email:row.email,held,importHeld:importBlocked.has(row.email?.toLowerCase()),optedOut:row.email_opt_out || row.suppressed,
      mappingReady,state:row.state,fresh});
    const countKey = { missing_email: "missingEmail", recovery_hold: "recoveryHeld", import_protection: "importHeld", opted_out: "optedOut",
      unknown_permission: "unknownPermission", eligible: "eligible" }[eligibility] as keyof typeof counts;
    counts[countKey]++;
    const engagement = classifyEngagement({lastStrongAt:row.last_strong_at,firstDeliveredAt:row.first_delivered_at,
      deliveredInWindow:Number(row.delivered_in_window)},windowDays,minDelivered);
    counts[engagement === "unknown" ? "unknownHistory" : engagement]++;
    if (fresh) {
      const checked = new Date(row.checked_at).toISOString();
      if (!consentCheckedAt || checked < consentCheckedAt) consentCheckedAt = checked;
    }
    const source = row.metadata?.hubspotSourceSnapshot;
    return { id:row.id,email:row.email,eligibility,engagement,
      deliveredInWindow:Number(row.delivered_in_window),firstDeliveredAt:row.first_delivered_at,
      lastStrongAt:row.last_strong_at,consentCheckedAt:row.checked_at,
      hubspotStatus:source?.marketingStatus === "true" ? "marketing"
        : source?.marketingStatus === "false" ? "non_marketing" : "unknown",
      hubspotStatusObservedAt:source?.observedAt ?? null,
      hubspotHistory:source?.lastClickAt || source?.lastSendAt || source?.delivered
        ? `HubSpot-only evidence: last click ${source.lastClickAt ?? "unknown"}; last send ${source.lastSendAt ?? "unknown"}; cumulative deliveries ${source.delivered ?? "unknown"}. Not Orbit inactivity or permission.`
        : "unknown" };
  });
  const sync = await db.execute(sql`SELECT id,email,scope,category,status,attempts,last_error AS "lastError",updated_at AS "updatedAt"
    FROM hubspot_consent_outbox WHERE tenant_domain=${tenant} ORDER BY updated_at DESC LIMIT 100`);
  const checks = await db.execute(sql`SELECT key,verified,evidence,verified_at AS "verifiedAt"
    FROM hubspot_rollout_checks WHERE tenant_domain=${tenant}`);
  return { governed:!!conn || counts.linked > 0 || checks.rows.some((r:any)=>r.key==="hubspot_governed"),
    mappingReady,category,subscriptionId,consentCheckedAt,counts,
    policy:{windowDays,minDelivered,applied:false},syncJobs:sync.rows,categories:categoriesResult.rows,contacts,
    checklist:ROLLOUT_CHECKS.map(([key,label]) => ({key,label,verified:false,evidence:null,verifiedAt:null,
      ...checks.rows.find((row:any) => row.key === key)})) };
}
