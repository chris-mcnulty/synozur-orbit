import { and, eq, or, sql } from "drizzle-orm";
import { marketingContacts, emailSuppressions, emailRecipients } from "@shared/schema";
import { db } from "../db";
import { z } from "zod";
import { setContactChangeActor, type ContactChangeActor } from "./contact-change-history";

// Lifecycle flags live independently of address-level consent and suppression.
export const activeContact = sql`${marketingContacts.metadata}->>'deletedAt' IS NULL`;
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
    const [updated] = await tx.update(marketingContacts).set({
      ...(deleting ? {} : { ...input, email }),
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

/** Restoration never restores membership, consent, or queued delivery. */
export async function restorePerson(tenant: string, id: string, actor: ContactChangeActor) {
  return withContactIdentityLock(tenant, async tx => {
    await setContactChangeActor(tx, actor);
    const [restored] = await tx.update(marketingContacts).set({
      metadata: sql`coalesce(${marketingContacts.metadata},'{}'::jsonb) - 'deletedAt'`,
      outreachHold: true, updatedAt: new Date(),
    }).where(and(eq(marketingContacts.tenantDomain, tenant), eq(marketingContacts.id, id),
      sql`${marketingContacts.metadata}->>'deletedAt' IS NOT NULL`)).returning();
    if (!restored) throw Object.assign(new Error("Deleted contact not found"), { statusCode: 404 });
    return restored;
  });
}
