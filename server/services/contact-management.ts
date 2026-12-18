import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { marketingContacts, emailSuppressions, emailRecipients } from "@shared/schema";
import { db } from "../db";
import { z } from "zod";
import { setContactChangeActor, type ContactChangeActor } from "./contact-change-history";

// Lifecycle flags live independently of address-level consent and suppression.
export const activeContact = sql`${marketingContacts.metadata}->>'deletedAt' IS NULL`;
// Restored records are visible people, not automatically targetable people.
export const targetableContact = sql`(${activeContact} AND ${marketingContacts.metadata}->>'restorationHold' IS NULL)`;
export function contactConfirmationName(contact: { firstName: string | null; lastName: string | null; email: string | null; id: string }) {
  return [contact.firstName, contact.lastName].filter(Boolean).join(" ") || contact.email || contact.id;
}

/** Explicit restoration never writes consent, memberships, or queued messages. */
export async function restorePerson(tenant: string, id: string, confirmName: unknown, actor: ContactChangeActor) {
  return withContactIdentityLock(tenant, async tx => {
    await setContactChangeActor(tx, actor);
    const [current] = await tx.select().from(marketingContacts).where(and(
      eq(marketingContacts.id, id), eq(marketingContacts.tenantDomain, tenant),
    )).for("update");
    if (!current) throw Object.assign(new Error("Deleted contact not found."), { statusCode: 404 });
    const metadata = { ...(current.metadata ?? {}) } as Record<string, any>;
    if (!metadata.deletedAt) throw Object.assign(new Error("This contact is no longer deleted. Refresh the deleted contacts view."), { statusCode: 409 });
    if (confirmName !== contactConfirmationName(current)) {
      throw Object.assign(new Error("Type the selected contact's name exactly to confirm restoration."), { statusCode: 400 });
    }
    const addresses = [...new Set([current.email, ...(Array.isArray(metadata.previousEmails) ? metadata.previousEmails : [])]
      .filter((email): email is string => typeof email === "string" && !!email.trim())
      .map(email => email.trim().toLowerCase()))];
    // Check *all* retained identities, including tombstones and retired aliases.
    const [owner] = await tx.select({ id: marketingContacts.id }).from(marketingContacts).where(and(
      eq(marketingContacts.tenantDomain, tenant), sql`${marketingContacts.id} <> ${id}`,
      or(
        addresses.length ? sql`(lower(${marketingContacts.email}) IN (${sql.join(addresses.map(email => sql`${email}`), sql`,`)})
          OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(${marketingContacts.metadata}->'previousEmails','[]'::jsonb)) alias(email)
            WHERE lower(alias.email) IN (${sql.join(addresses.map(email => sql`${email}`), sql`,`)})))` : undefined,
        current.hubspotContactId ? eq(marketingContacts.hubspotContactId, current.hubspotContactId) : undefined,
        current.linkedinUrl ? sql`lower(rtrim(${marketingContacts.linkedinUrl},'/')) = lower(rtrim(${current.linkedinUrl},'/'))` : undefined,
        // Do not treat matching names as identity conflicts.
        sql`false`,
      ),
    )).limit(1);
    if (owner) throw Object.assign(new Error("This identity is associated with another contact. Resolve the conflict before restoring."), { statusCode: 409 });
    const deletedAt = metadata.deletedAt;
    delete metadata.deletedAt;
    const now = new Date();
    const [restored] = await tx.update(marketingContacts).set({
      metadata: { ...metadata, restorationHold: true, restoredAt: now.toISOString(), restoredBy: actor.id, lastDeletedAt: deletedAt },
      outreachHold: true, updatedAt: now,
    }).where(and(eq(marketingContacts.id, id), eq(marketingContacts.tenantDomain, tenant))).returning();
    // Also cover old retained records and a stale audience refresh during deletion.
    await tx.execute(sql`DELETE FROM marketing_segment_members WHERE tenant_domain=${tenant} AND contact_id=${id}`);
    return restored;
  });
}
export const validContactEmail = z.string().email().max(254);
export function validatePerson(input: { email: string | null; linkedinUrl: string | null; firstName: string | null; lastName: string | null }) {
  if (input.email && !validContactEmail.safeParse(input.email).success) {
    throw Object.assign(new Error("Enter a valid email address or leave it blank."), { statusCode: 400 });
  }
  if (!input.email && !input.linkedinUrl && !input.firstName && !input.lastName) {
    throw Object.assign(new Error("Add a person's name, email address or LinkedIn profile."), { statusCode: 400 });
  }
}

/** Aliases retain address-list relationships and stop automatic re-creation. */
export async function findManagedContact(tenant: string, email: string, hubspotId?: string | null, executor: Pick<typeof db, "select"> = db) {
  const [contact] = await executor.select().from(marketingContacts).where(and(
    eq(marketingContacts.tenantDomain, tenant),
    or(eq(marketingContacts.email, email),
      sql`coalesce(${marketingContacts.metadata}->'previousEmails', '[]'::jsonb) ? ${email}`,
      hubspotId ? eq(marketingContacts.hubspotContactId, hubspotId) : undefined),
  )).limit(1);
  return contact;
}

/** Shared by manual corrections and automatic identity writers. No provider
 * request may run while this short database-only lock is held. */
export async function withContactIdentityLock<T>(tenant: string, fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant + ":contact-person-identity"},0))`);
    return fn(tx);
  });
}

/** Lock the person while saving. No subscription or suppression is ever erased. */
export async function savePerson(tenant: string, id: string, input: {
  email: string | null; firstName: string | null; lastName: string | null;
  company: string | null; jobTitle: string | null; linkedinUrl: string | null; lifecycleStage: string;
  isMarketingContact?: boolean;
}, deleting = false, executor?: Parameters<Parameters<typeof db.transaction>[0]>[0], actor?: ContactChangeActor) {
  if (!deleting) validatePerson(input);
  const persist = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => {
    await setContactChangeActor(tx, actor);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant + ":contact-person-identity"},0))`);
    const [current] = await tx.select().from(marketingContacts).where(and(
      eq(marketingContacts.id, id), eq(marketingContacts.tenantDomain, tenant), activeContact,
    )).for("update");
    if (!current) throw Object.assign(new Error("Contact not found"), { statusCode: 404 });
    const email = input.email?.trim().toLowerCase() || null;
    const metadata = (current.metadata ?? {}) as Record<string, any>;
    const previousEmails = new Set<string>((metadata.previousEmails ?? []).filter((value: unknown) => typeof value === "string")
      .map((value: string) => value.trim().toLowerCase()));
    const oldEmail = current.email?.trim().toLowerCase();
    if (current.email && (deleting || current.email !== email)) {
      previousEmails.add(oldEmail!);
      // Contact-level opt-out must continue protecting the previous address.
      if (current.emailOptOut) await tx.insert(emailSuppressions).values({
        tenantDomain: tenant, email: oldEmail!, reason: "unsubscribe", source: "contact_management",
      }).onConflictDoNothing();
    }
    // A retired address belongs to its original identity until explicitly resolved.
    if (email && email !== current.email) {
      const [owner] = await tx.select({ id: marketingContacts.id }).from(marketingContacts).where(and(
        eq(marketingContacts.tenantDomain, tenant),
        sql`${marketingContacts.id} <> ${id}`,
        or(eq(marketingContacts.email, email), sql`coalesce(${marketingContacts.metadata}->'previousEmails','[]'::jsonb) ? ${email}`),
      )).limit(1);
      if (owner) throw Object.assign(new Error("This address is already associated with another contact."), { statusCode: 409 });
    }
    const updateFields = deleting
      ? {}
      : {
          email,
          firstName: input.firstName,
          lastName: input.lastName,
          company: input.company,
          jobTitle: input.jobTitle,
          linkedinUrl: input.linkedinUrl,
          lifecycleStage: input.lifecycleStage,
          ...(typeof input.isMarketingContact === "boolean" ? { isMarketingContact: input.isMarketingContact } : {}),
        };
    const [updated] = await tx.update(marketingContacts).set({
      ...updateFields,
      metadata: { ...metadata, previousEmails: [...previousEmails],
        ...(current.email !== email ? { emailManuallyManaged: true } : {}),
        ...(deleting ? { deletedAt: new Date().toISOString() } : {}) },
      ...(deleting ? { outreachHold: true } : {}),
      updatedAt: new Date(),
    }).where(and(eq(marketingContacts.id, id), eq(marketingContacts.tenantDomain, tenant))).returning();
    // Address entries are kept for history but cannot remain active after deletion.
    if (deleting) {
      await tx.execute(sql`DELETE FROM marketing_segment_members WHERE tenant_domain=${tenant} AND contact_id=${id}`);
      const addresses = [...previousEmails, oldEmail].filter((e): e is string => !!e);
      if (addresses.length) await tx.execute(sql`INSERT INTO email_suppressions(tenant_domain,email,reason,source)
        SELECT DISTINCT ON (lower(r.email)) ${tenant},lower(r.email),
          CASE WHEN r.status='unsubscribed' THEN 'unsubscribe' ELSE 'bounce' END,'contact_management'
        FROM email_recipients r WHERE r.tenant_domain=${tenant} AND lower(r.email) IN (${sql.join(addresses.map(e => sql`${e}`), sql`,`)})
          AND r.status IN ('unsubscribed','bounced') AND NOT EXISTS (
            SELECT 1 FROM email_suppressions s WHERE s.tenant_domain=${tenant} AND lower(s.email)=lower(r.email))
        ORDER BY lower(r.email),r.status DESC ON CONFLICT DO NOTHING`);
      for (const address of addresses) await tx.update(emailRecipients).set({ status: "manual_remove" }).where(and(
        eq(emailRecipients.tenantDomain, tenant), sql`lower(${emailRecipients.email})=${address}`,
      ));
      if (addresses.length) await tx.execute(sql`UPDATE email_recipient_lists l SET recipient_count=(
        SELECT count(*) FROM email_recipients r WHERE r.list_id=l.id AND r.tenant_domain=l.tenant_domain AND r.status='active'
      ),updated_at=now() WHERE l.tenant_domain=${tenant} AND EXISTS (
        SELECT 1 FROM email_recipients r WHERE r.list_id=l.id AND r.tenant_domain=l.tenant_domain
          AND lower(r.email) IN (${sql.join(addresses.map(e => sql`${e}`), sql`,`)})
      )`);
    }
    return updated;
  };
  return executor ? persist(executor) : withContactIdentityLock(tenant, persist);
}

/**
 * Bulk-update Orbit's native marketing contact classification for active
 * contacts. Runs under the tenant identity lock with trusted actor context so
 * the PostgreSQL trigger records an atomic contact_change_history entry for
 * every contact whose status actually changed. Never writes to HubSpot or
 * modifies opt-out / hold state.
 */
export async function bulkUpdateMarketingContactStatus(
  tenant: string,
  contactIds: string[],
  isMarketingContact: boolean,
  actor: ContactChangeActor,
): Promise<{ updated: number; unchanged: number; contactIds: string[] }> {
  const uniqueIds = [...new Set(contactIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))];
  if (!uniqueIds.length || uniqueIds.length > 500) {
    throw Object.assign(new Error("Select between 1 and 500 contacts."), { statusCode: 400 });
  }
  return withContactIdentityLock(tenant, async tx => {
    await setContactChangeActor(tx, actor);
    const existing = await tx
      .select({ id: marketingContacts.id, isMarketingContact: marketingContacts.isMarketingContact })
      .from(marketingContacts)
      .where(and(
        eq(marketingContacts.tenantDomain, tenant),
        inArray(marketingContacts.id, uniqueIds),
        activeContact,
      ));
    if (existing.length === 0) {
      throw Object.assign(new Error("No active contacts found for the selected IDs."), { statusCode: 404 });
    }
    const changed = await tx
      .update(marketingContacts)
      .set({ isMarketingContact, updatedAt: new Date() })
      .where(and(
        eq(marketingContacts.tenantDomain, tenant),
        inArray(marketingContacts.id, existing.map(c => c.id)),
        activeContact,
        ne(marketingContacts.isMarketingContact, isMarketingContact),
      ))
      .returning({ id: marketingContacts.id });
    return {
      updated: changed.length,
      unchanged: existing.length - changed.length,
      contactIds: changed.map(r => r.id),
    };
  });
}
