import { db } from "../db";
import { sql } from "drizzle-orm";
import { storage } from "../storage";
import { getTenantAccessToken, hasHubspotEmailScopes, HUBSPOT_REST_HOST } from "./hubspot-integration";
import { fetchConsentState, isHubspotEmailSyncEnabled, pushUnsubscribe } from "./hubspot-email-sync";

/** Called inside the same transaction as local suppression. Replays never erase
 * an already-confirmed remote outcome; category re-opt-outs explicitly requeue. */
export async function enqueueConsentOptOut(
  tx: Pick<typeof db, "execute">, tenant: string, email: string, category?: string,
) {
  await tx.execute(sql`
    INSERT INTO hubspot_consent_outbox(tenant_domain,email,scope,category)
    VALUES (${tenant},${email.trim().toLowerCase()},${category ? "category" : "global"},${category ?? ""})
    ON CONFLICT(tenant_domain,email,scope,category) DO UPDATE
    SET status='pending', attempts=0, next_attempt_at=now(), updated_at=now(), last_error=NULL
    WHERE hubspot_consent_outbox.status <> 'processing'
  `);
}

/** Global means all portal subscriptions, not just the category of the last send.
 * Fetch definitions on every retry so partially completed fan-out is idempotent.
 * Missing scopes/definitions are failed, never mislabeled synchronized. */
export async function mirrorGlobalOptOut(tenant: string, email: string): Promise<void> {
  const conn = await storage.getHubspotConnection(tenant);
  if (!conn || !hasHubspotEmailScopes(conn) || !await isHubspotEmailSyncEnabled(tenant)) {
    throw new Error("HubSpot connection, consent permission, or email sync feature unavailable");
  }
  const { accessToken } = await getTenantAccessToken(tenant);
  const res = await fetch(`${HUBSPOT_REST_HOST}/communication-preferences/v3/definitions`, {
    headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HubSpot subscription definitions rejected (${res.status})`);
  const payload = await res.json();
  const definitions = payload.subscriptionDefinitions;
  if (!Array.isArray(definitions) || !definitions.length || payload.paging?.next) {
    throw new Error("HubSpot subscription definitions incomplete or unavailable");
  }
  for (const definition of definitions) {
    if (!definition.id) throw new Error("HubSpot subscription definition has no ID");
    const id = String(definition.id);
    if (await pushUnsubscribe(tenant, email, id) !== "ok") {
      throw new Error("HubSpot did not confirm an unsubscribe");
    }
    if (await fetchConsentState(accessToken, email, id) !== "unsubscribed") {
      throw new Error("HubSpot unsubscribe read-back did not confirm suppression");
    }
  }
}

export async function processConsentOutbox(): Promise<void> {
  // Atomic leases support multiple server instances. Expired operations are
  // safe to retry: unsubscribe is idempotent, and this worker never subscribes.
  const claimed = await db.execute(sql`
    WITH due AS (
      SELECT id FROM hubspot_consent_outbox
      WHERE (status IN ('pending','failed') AND next_attempt_at <= now() AND attempts < 10)
         OR (status='processing' AND updated_at < now() - interval '10 minutes')
      ORDER BY next_attempt_at LIMIT 10 FOR UPDATE SKIP LOCKED
    )
    UPDATE hubspot_consent_outbox o SET status='processing',attempts=attempts+1,updated_at=now()
    FROM due WHERE o.id=due.id RETURNING o.*
  `);
  for (const row of claimed.rows as any[]) {
    try {
      if (row.scope === "global") {
        await mirrorGlobalOptOut(row.tenant_domain, row.email);
      } else {
        const id = await storage.getHubspotSubscriptionId(row.tenant_domain, row.category);
        if (!id) throw new Error("Category has no explicit HubSpot mapping");
        if (await pushUnsubscribe(row.tenant_domain, row.email, id) !== "ok") {
          throw new Error("HubSpot rejected or could not confirm unsubscribe");
        }
        const { accessToken } = await getTenantAccessToken(row.tenant_domain);
        if (await fetchConsentState(accessToken, row.email, id) !== "unsubscribed") {
          throw new Error("HubSpot unsubscribe read-back unconfirmed");
        }
      }
      await db.execute(sql`UPDATE hubspot_consent_outbox SET status='synchronized',last_error=NULL,updated_at=now()
        WHERE id=${row.id} AND status='processing' AND attempts=${row.attempts}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unsubscribe synchronization failed";
      const delaySeconds = Math.min(86400, 60 * 2 ** Math.min(row.attempts, 10));
      await db.execute(sql`UPDATE hubspot_consent_outbox SET status='failed',last_error=${message},
        next_attempt_at=now() + ${delaySeconds} * interval '1 second',updated_at=now()
        WHERE id=${row.id} AND status='processing' AND attempts=${row.attempts}`);
    }
  }
}
