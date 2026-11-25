import { sql, type SQL } from "drizzle-orm";
import { PERMISSION_HOLDS, type ContactProtectionFilters } from "@shared/contact-protection-filters";

// These predicates run against the outer marketing_contacts row before count
// and pagination. EXISTS avoids duplicating contacts with several imports.
const protectionScope = sql`p.tenant_domain=marketing_contacts.tenant_domain
  AND (p.contact_id=marketing_contacts.id OR lower(p.email)=lower(marketing_contacts.email))`;
const protectionFrom = sql`contact_import_protections p
  LEFT JOIN marketing_contacts original_contact
    ON original_contact.id=p.contact_id AND original_contact.tenant_domain=p.tenant_domain`;

const activeHold = sql`NOT EXISTS (
  SELECT 1 FROM contact_import_hold_reviews r
  WHERE r.tenant_domain=p.tenant_domain AND r.protection_id=p.id AND r.contact_id=p.contact_id
    AND r.hold=held.hold AND r.decision='release'
    AND r.reviewed_email=lower(marketing_contacts.email)
    AND r.reviewed_email=lower(COALESCE(original_contact.email,p.email))
)`;
const globalUnsubscribe = sql`(
  (marketing_contacts.email_opt_out AND marketing_contacts.email_opt_out_source IS DISTINCT FROM 'recovery_hold')
  OR EXISTS (SELECT 1 FROM contact_import_protections p WHERE ${protectionScope} AND p.unsubscribed)
  OR EXISTS (SELECT 1 FROM email_suppressions s
    WHERE s.tenant_domain=marketing_contacts.tenant_domain
      AND lower(s.email)=lower(marketing_contacts.email) AND s.reason='unsubscribe')
)`;

export function contactProtectionConditions(filters: ContactProtectionFilters): SQL[] {
  const conditions: SQL[] = [];
  if (filters.subscription === "unsubscribed") {
    conditions.push(globalUnsubscribe);
  } else if (filters.subscription === "not_provided") {
    conditions.push(sql`NOT EXISTS (SELECT 1 FROM contact_import_protections p
      WHERE ${protectionScope} AND p.subscription <> 'not_provided')`);
  } else if (filters.subscription) {
    conditions.push(sql`EXISTS (SELECT 1 FROM contact_import_protections p
      WHERE ${protectionScope} AND p.subscription=${filters.subscription})`);
  }
  if (filters.importHold) {
    const permissionHolds = sql.join(PERMISSION_HOLDS.map(hold => sql`${hold}`), sql`,`);
    let match: SQL = sql`true`;
    if (filters.importHold === "permission_review") match = sql`held.hold IN (${permissionHolds})`;
    else if (filters.importHold === "delivery_risk") match = sql`held.hold NOT IN (${permissionHolds})`;
    else if (!["any", "none"].includes(filters.importHold)) match = sql`held.hold=${filters.importHold}`;
    const exists = sql`EXISTS (SELECT 1 FROM ${protectionFrom}
      CROSS JOIN LATERAL jsonb_array_elements_text(p.holds) held(hold)
      WHERE ${protectionScope} AND ${match} AND ${activeHold})`;
    conditions.push(filters.importHold === "none" ? sql`NOT (${exists})` : exists);
  }
  if (filters.contactView === "wix_correction_needed") {
    conditions.push(sql`NOT ${globalUnsubscribe}`);
    conditions.push(sql`EXISTS (SELECT 1 FROM ${protectionFrom}
      CROSS JOIN LATERAL jsonb_array_elements_text(p.holds) held(hold)
      WHERE ${protectionScope} AND p.contact_id=marketing_contacts.id
        AND lower(p.email)=lower(marketing_contacts.email)
        AND p.subscription='never_subscribed' AND NOT p.unsubscribed
        AND held.hold='no_affirmative_permission' AND ${activeHold})`);
  }
  return conditions;
}
