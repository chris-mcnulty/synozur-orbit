import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { marketingContacts, marketingSegments, marketingContactSegments, emailRecipientLists } from "@shared/schema";
import { evaluateSegmentRules, type SegmentRule } from "./marketing-contact-service";
import { importedDeliveryReasons } from "./contact-import-protection-service";
import { activeContact } from "./contact-management";
import { setContactChangeActor, type ContactChangeActor } from "./contact-change-history";
import { getNonMarketingEmailsForSend, getUnengagedEmailsForSend } from "./contact-engagement-service";

export type AudienceKind = "marketing" | "legacy" | "list";
export interface AudiencePerson { id: string; contactId: string | null; name: string; email: string | null; reasons: string[] }
export interface SendPreviewFilters {
  excludeUnengaged?: boolean;
  marketingContactsOnly?: boolean;
}
const fail = (message: string, status = 400): never => { throw Object.assign(new Error(message), { status }); };

export async function lifecycleAddressRestrictions(tenant: string, emails: string[], executor: Pick<typeof db, "execute"> = db) {
  const reasons = new Map<string, string[]>();
  if (!emails.length) return reasons;
  const list = sql.join([...new Set(emails.map(e => e.trim().toLowerCase()))].map(e => sql`${e}`), sql`,`);
  const result = await executor.execute(sql`SELECT lower(email) email,
    CASE WHEN metadata->>'deletedAt' IS NOT NULL THEN 'Contact deleted' ELSE 'Restored contact held for review' END reason FROM marketing_contacts
    WHERE tenant_domain=${tenant} AND (metadata->>'deletedAt' IS NOT NULL OR metadata->>'restorationHold' IS NOT NULL) AND lower(email) IN (${list})
    UNION ALL SELECT lower(a.email), CASE WHEN c.metadata->>'deletedAt' IS NOT NULL
      THEN 'Contact deleted' ELSE 'Address removed or replaced on contact' END
    FROM marketing_contacts c CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(c.metadata->'previousEmails','[]'::jsonb)) a(email)
    WHERE c.tenant_domain=${tenant} AND lower(a.email) IN (${list}) AND (c.email IS NULL OR lower(c.email)<>lower(a.email))`);
  for (const row of result.rows as { email: string; reason: string }[]) reasons.set(row.email, [row.reason]);
  return reasons;
}

export async function audienceDefinition(tenant: string, market: string, kind: AudienceKind, id: string, executor: Pick<typeof db, "select"> = db) {
  const table = kind === "marketing" ? marketingSegments : kind === "legacy" ? marketingContactSegments : emailRecipientLists;
  const [audience] = await executor.select().from(table).where(and(
    eq(table.id, id), eq(table.tenantDomain, tenant),
    kind === "list" ? eq(emailRecipientLists.marketId, market) : undefined,
  ));
  if (!audience) fail("Audience not found in this workspace.", 404);
  return audience as any;
}

/** Same local blocks as delivery; no provider writes, paid validation, or authorization. */
export async function addressRestrictions(tenant: string, emails: string[], categoryIds: string[] = [], executor: Pick<typeof db, "execute"> = db) {
  const unique = [...new Set(emails.map(e => e.trim().toLowerCase()).filter(Boolean))];
  const reasons = new Map<string, string[]>();
  if (!unique.length) return reasons;
  const list = sql.join(unique.map(e => sql`${e}`), sql`,`);
  const rows = await executor.execute(sql`
    SELECT lower(email) email, CASE reason
      WHEN 'unsubscribe' THEN 'Unsubscribed' WHEN 'bounce' THEN 'Bounce suppression'
      ELSE 'Sending blocked: ' || replace(reason,'_',' ') END reason
    FROM email_suppressions WHERE tenant_domain=${tenant} AND lower(email) IN (${list})
    UNION ALL
    SELECT lower(email), CASE WHEN email_opt_out_source='recovery_hold' THEN 'Recovery hold' ELSE 'Unsubscribed' END
    FROM marketing_contacts WHERE tenant_domain=${tenant} AND lower(email) IN (${list})
      AND (email_opt_out OR email_opt_out_source='recovery_hold')
  `);
  for (const row of rows.rows as { email: string; reason: string }[]) reasons.set(row.email, [...(reasons.get(row.email) ?? []), row.reason]);
  for (const [email, blocks] of await lifecycleAddressRestrictions(tenant, unique, executor)) reasons.set(email, [...(reasons.get(email) ?? []), ...blocks]);
  for (const [email, reason] of await importedDeliveryReasons(tenant, unique, executor)) reasons.set(email, [...(reasons.get(email) ?? []), reason]);
  if (categoryIds.length) {
    const prefs = await executor.execute(sql`SELECT DISTINCT lower(p.email) email FROM email_subscription_preferences p
      JOIN email_subscription_types t ON t.id=p.subscription_type_id AND t.tenant_domain=p.tenant_domain
      WHERE p.tenant_domain=${tenant} AND lower(p.email) IN (${list}) AND p.opted_out_at IS NOT NULL
      AND NOT t.is_transactional AND t.id IN (${sql.join(categoryIds.map(id => sql`${id}`), sql`,`)})`);
    for (const row of prefs.rows as { email: string }[]) reasons.set(row.email, [...(reasons.get(row.email) ?? []), "Unsubscribed from selected category"]);
  }
  return reasons;
}

export async function previewAudience(
  tenant: string,
  market: string,
  kind: AudienceKind,
  id: string,
  categoryIds: string[] = [],
  executor: Pick<typeof db, "select" | "execute"> = db,
  forSend = false,
  sendFilters?: SendPreviewFilters,
) {
  const audience = await audienceDefinition(tenant, market, kind, id, executor);
  let people: AudiencePerson[];
  if (kind === "list") {
    const result = await executor.execute(sql`SELECT id, NULL::text AS "contactId",coalesce(name,'') name,email,status
      FROM email_recipients WHERE tenant_domain=${tenant} AND list_id=${id} AND status<>'manual_remove'
      ORDER BY id LIMIT 10001`);
    people = (result.rows as any[]).map(r => ({ ...r, reasons: r.status === "active" ? [] :
      [r.status === "unsubscribed" ? "Unsubscribed" : r.status === "bounced" ? "List entry marked bounced" : `List status: ${r.status}`] }));
  } else {
    let contacts;
    if (kind === "legacy") {
      contacts = await evaluateSegmentRules(tenant, audience.rules as SegmentRule[], 10001, undefined, executor);
      if (contacts.length > 10000) fail("This audience exceeds the 10,000-member preview limit. Split it before cleanup.", 422);
      const excluded = await executor.execute(sql`SELECT contact_id FROM audience_contact_exclusions
        WHERE tenant_domain=${tenant} AND audience_type='legacy' AND audience_id=${id}`);
      const ids = new Set(excluded.rows.map((r: any) => r.contact_id));
      contacts = contacts.filter(c => !ids.has(c.id));
    } else {
      const result = await executor.select({ contact: marketingContacts }).from(marketingContacts).where(and(
        eq(marketingContacts.tenantDomain, tenant), activeContact,
        sql`exists (select 1 from marketing_segment_members m where m.tenant_domain=${tenant}
          and m.segment_id=${id} and m.contact_id=${marketingContacts.id})`,
        sql`not exists (select 1 from audience_contact_exclusions x where x.tenant_domain=${tenant}
          and x.audience_type='marketing' and x.audience_id=${id} and x.contact_id=${marketingContacts.id})`,
      )).limit(10001);
      contacts = result.map(r => r.contact);
    }
    people = contacts.map(c => ({ id: c.id, contactId: c.id,
      name: [c.firstName, c.lastName].filter(Boolean).join(" "), email: c.email, reasons: [] }));
  }
  if (people.length > 10000) fail("This audience exceeds the 10,000-member preview limit. Split it before cleanup.", 422);
  return { name: audience.name, managed: audience.source === "hubspot_list", source: audience.source ?? kind,
    ...await previewPeople(tenant, people, categoryIds, executor, forSend, sendFilters) };
}

// Inline Send-dialog previews run over an HTTP GET; checking thousands of
// contacts one-by-one against HubSpot would time out the browser request.
// Larger audiences still validate HubSpot governance prerequisites here and
// run the full live per-recipient consent check in the background send worker.
const INLINE_HUBSPOT_PREVIEW_MAX = 200;

export async function previewPeople(
  tenant: string,
  people: AudiencePerson[],
  categoryIds: string[] = [],
  executor: Pick<typeof db, "execute"> = db,
  forSend = false,
  sendFilters?: SendPreviewFilters,
) {
  const blocks = await addressRestrictions(tenant, people.flatMap(p => p.email ? [p.email] : []), categoryIds, executor);
  let permissionNotice = "Email availability is not permission. Category consent and delivery protections are checked again before sending.";
  if (forSend) {
    const { isHubspotGoverned, requireHubspotConsent } = await import("./hubspot-email-sync");
    if (await isHubspotGoverned(tenant)) {
      if (categoryIds.length !== 1) fail("Select one email category to check this audience's send eligibility.", 409);
      const category = await executor.execute(sql`SELECT name FROM email_subscription_types
        WHERE tenant_domain=${tenant} AND id=${categoryIds[0]} AND is_enabled=true`);
      if (!category.rows.length) fail("Select an available email category.", 409);
      const categoryName = String(category.rows[0].name);
      const candidates = people.flatMap(p => p.email && !blocks.has(p.email.trim().toLowerCase()) ? [p.email.trim().toLowerCase()] : []);
      if (candidates.length > INLINE_HUBSPOT_PREVIEW_MAX) {
        const { storage } = await import("../storage");
        const conn = await storage.getHubspotConnection(tenant);
        if (!conn) fail("HubSpot-governed delivery blocked: reconnect HubSpot and verify consent.", 409);
        if (!await storage.getHubspotSubscriptionId(tenant, categoryName)) {
          fail("HubSpot-governed delivery requires one explicit marketing category with a category-specific HubSpot mapping.", 409);
        }
        permissionNotice = `This audience has ${candidates.length.toLocaleString()} email candidates, which is too large for a live HubSpot preview here. Every recipient's HubSpot permission for "${categoryName}" will be verified before sending.`;
      } else if (candidates.length) {
        const providerBlocks = await requireHubspotConsent(tenant, candidates, categoryName);
        for (const email of providerBlocks) blocks.set(email, [providerBlocks.unknown?.has(email)
          ? "Email permission not confirmed in HubSpot" : "Unsubscribed in HubSpot"]);
      }
    }
  }
  for (const person of people) {
    const normalized = person.email?.trim().toLowerCase();
    person.reasons = [...new Set([...person.reasons,
      ...(!normalized ? ["No email address"] : blocks.get(normalized) ?? [])])];
  }
  let skippedNonMarketing = 0;
  let skippedUnengaged = 0;
  if (sendFilters?.marketingContactsOnly) {
    const remaining = people
      .filter(p => !p.reasons.length && p.email)
      .map(p => p.email!.trim().toLowerCase());
    if (remaining.length) {
      const nonMarketing = await getNonMarketingEmailsForSend(tenant, remaining, executor);
      for (const person of people) {
        if (person.reasons.length || !person.email) continue;
        const detail = nonMarketing.get(person.email.trim().toLowerCase());
        if (detail) {
          person.reasons = [...person.reasons, detail];
          skippedNonMarketing += 1;
        }
      }
    }
  }
  if (sendFilters?.excludeUnengaged) {
    const remaining = people
      .filter(p => !p.reasons.length && p.email)
      .map(p => p.email!.trim().toLowerCase());
    if (remaining.length) {
      const unengaged = await getUnengagedEmailsForSend(tenant, remaining, undefined, executor);
      for (const person of people) {
        if (person.reasons.length || !person.email) continue;
        const match = unengaged.get(person.email.trim().toLowerCase());
        if (match) {
          person.reasons = [...person.reasons, match.detail];
          skippedUnengaged += 1;
        }
      }
    }
  }
  return {
    total: people.length,
    usable: people.filter(p => !p.reasons.length).length,
    skippedUnengaged,
    skippedNonMarketing,
    people,
    permissionNotice,
  };
}

export async function cleanAudience(tenant: string, market: string, kind: AudienceKind, id: string, ids: string[], actor?: ContactChangeActor) {
  return db.transaction(async tx => {
    await setContactChangeActor(tx, actor);
    // Serialize with segment refresh and static edits. Re-check source under lock.
    const table = kind === "marketing" ? marketingSegments : kind === "legacy" ? marketingContactSegments : emailRecipientLists;
    const [audience] = await tx.select().from(table).where(and(eq(table.id, id), eq(table.tenantDomain, tenant),
      kind === "list" ? eq(emailRecipientLists.marketId, market) : undefined)).for("update");
    if (!audience) fail("Audience not found.", 404);
    if ((audience as any).source === "hubspot_list") fail("Manage this mirrored audience in HubSpot. Local cleanup cannot change its source.", 409);
    // Re-evaluate immediately before mutation; stale previews cannot remove now-usable members.
    const preview = await previewAudience(tenant, market, kind, id, [], tx);
    const unusable = new Set(preview.people.filter(p => p.reasons.length).map(p => p.id));
    if (ids.some(member => !unusable.has(member))) fail("Membership or eligibility changed. Preview again before removing members.", 409);
    if (kind === "list") {
      await tx.execute(sql`INSERT INTO email_suppressions(tenant_domain,email,reason,source)
        SELECT tenant_domain,lower(email),CASE WHEN status='unsubscribed' THEN 'unsubscribe' ELSE 'bounce' END,'audience_cleanup'
        FROM email_recipients r WHERE tenant_domain=${tenant} AND list_id=${id}
          AND id IN (${sql.join(ids.map(i => sql`${i}`), sql`,`)}) AND status IN ('unsubscribed','bounced')
          AND NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE s.tenant_domain=r.tenant_domain AND lower(s.email)=lower(r.email))`);
      await tx.execute(sql`UPDATE email_recipients SET status='manual_remove' WHERE tenant_domain=${tenant}
        AND list_id=${id} AND id IN (${sql.join(ids.map(i => sql`${i}`), sql`,`)})`);
      await tx.execute(sql`UPDATE email_recipient_lists SET recipient_count=(SELECT count(*) FROM email_recipients
        WHERE tenant_domain=${tenant} AND list_id=${id} AND status='active'),updated_at=now()
        WHERE id=${id} AND tenant_domain=${tenant} AND market_id=${market}`);
    } else {
      if (kind === "legacy" || (audience as any).source === "rules") {
        for (const contactId of ids) await tx.execute(sql`INSERT INTO audience_contact_exclusions(tenant_domain,audience_type,audience_id,contact_id)
          VALUES (${tenant},${kind},${id},${contactId}) ON CONFLICT DO NOTHING`);
      }
      if (kind === "marketing") await tx.execute(sql`DELETE FROM marketing_segment_members WHERE tenant_domain=${tenant}
        AND segment_id=${id} AND contact_id IN (${sql.join(ids.map(i => sql`${i}`), sql`,`)})`);
      if (kind === "legacy") await tx.execute(sql`UPDATE marketing_contact_segments SET preview_count=${preview.total - ids.length},
        previewed_at=now(),updated_at=now() WHERE tenant_domain=${tenant} AND id=${id}`);
    }
    return { removed: ids.length };
  });
}
