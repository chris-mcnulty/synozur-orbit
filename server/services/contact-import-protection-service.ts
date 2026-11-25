import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { classifyContactImport, summarizeContactImport, type ContactImportInput, type ImportDecision } from "@shared/contact-import";

const previewKey = randomBytes(32); // Restart expires previews; never authorizes delivery.
const digest = (input: ContactImportInput) => createHash("sha256").update(JSON.stringify([input.rows, input.mapping])).digest("hex");
export function signImportPreview(input: ContactImportInput, tenant: string, user: string) {
  const payload = Buffer.from(JSON.stringify({ tenant, user, hash: digest(input), expires: Date.now() + 15 * 60000 })).toString("base64url");
  return `${payload}.${createHmac("sha256", previewKey).update(payload).digest("base64url")}`;
}
export function verifyImportPreview(input: ContactImportInput, tenant: string, user: string): boolean {
  try {
    const [payload, sig, extra] = (input.previewToken ?? "").split(".");
    if (!payload || !sig || extra) return false;
    const expected = createHmac("sha256", previewKey).update(payload).digest();
    const actual = Buffer.from(sig, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
    return decoded.tenant === tenant && decoded.user === user && decoded.hash === digest(input) && decoded.expires > Date.now();
  } catch { return false; }
}

/** Always queried fresh, including queued sends and immediately before delivery.
 * Match original address AND current identity so editing an address cannot release a hold. */
export async function importedDeliveryBlocks(tenant: string, emails: string[], executor: Pick<typeof db, "execute"> = db): Promise<Set<string>> {
  if (!emails.length) return new Set<string>();
  const normalized = emails.map(e => e.trim().toLowerCase());
  const result = await executor.execute(sql`
    SELECT DISTINCT lower(address.email) AS email
    FROM contact_import_protections p
    LEFT JOIN marketing_contacts c ON c.id=p.contact_id AND c.tenant_domain=p.tenant_domain
    CROSS JOIN LATERAL (VALUES (p.email),(c.email)) address(email)
    WHERE p.tenant_domain=${tenant} AND lower(address.email) IN (${sql.join(normalized.map(e => sql`${e}`), sql`,`)})
      AND (p.unsubscribed OR jsonb_array_length(p.holds)>0)
  `);
  return new Set((result.rows as { email: string }[]).map(r => r.email));
}
export async function contactImportEvidence(tenant: string, contactId: string) {
  const result = await db.execute(sql`SELECT subscription,evidence,holds,unsubscribed,created_at AS "createdAt"
    FROM contact_import_protections WHERE tenant_domain=${tenant} AND contact_id=${contactId} ORDER BY created_at`);
  return result.rows;
}
async function existingProtectedEmails(tenant: string, emails: string[], executor: Pick<typeof db,"execute"> = db) {
  const blocked = await importedDeliveryBlocks(tenant, emails, executor);
  if (!emails.length) return blocked;
  const result = await executor.execute(sql`
    SELECT lower(email) AS email FROM marketing_contacts WHERE tenant_domain=${tenant}
      AND (email_opt_out OR email_opt_out_source='recovery_hold')
    UNION SELECT lower(email) FROM email_suppressions WHERE tenant_domain=${tenant}
    UNION SELECT lower(email) FROM email_subscription_preferences WHERE tenant_domain=${tenant} AND opted_out_at IS NOT NULL
  `);
  for (const r of result.rows as {email:string}[]) blocked.add(r.email);
  return blocked;
}
export function mergeImportDecisions(input: ContactImportInput) {
  const rows = classifyContactImport(input);
  // Merge before the first write: duplicate order never creates an unprotected interval.
  const groups = new Map<string, ImportDecision[]>();
  for (const row of rows) {
    if (!row.identity.email || row.error) continue;
    const list = groups.get(row.identity.email) ?? [];
    list.push(row); groups.set(row.identity.email, list);
  }
  for (const list of groups.values()) {
    const holds = [...new Set(list.flatMap(r => r.holds))];
    const unsubscribed = list.some(r => r.unsubscribe);
    if (new Set(list.map(r => r.subscription)).size > 1) holds.push("duplicate_subscription_conflict");
    for (const row of list) {
      row.holds = [...new Set(holds)];
      row.unsubscribe = unsubscribed;
      row.eligibility = unsubscribed ? "globally_unsubscribed" : holds.length ? "held_for_review" : row.eligibility;
    }
  }
  return rows;
}
export async function previewContactImport(input: ContactImportInput, tenant: string, user: string) {
  const rows = mergeImportDecisions(input);
  const emails = rows.map(r => r.identity.email).filter(Boolean);
  const blocked = await existingProtectedEmails(tenant, emails);
  for (const row of rows) if (!row.error && blocked.has(row.identity.email)) row.eligibility = "existing_protection";
  return { tenantDomain: tenant, rows, summary: summarizeContactImport(rows), previewToken: signImportPreview(input, tenant, user) };
}

/** All rows commit together. A failure rolls back identities AND every protection;
 * retries are idempotent and never call a provider, a workflow, or consent opt-in. */
export async function persistContactImport(input: ContactImportInput, tenant: string) {
  const rows = mergeImportDecisions(input);
  return db.transaction(async tx => {
    let created = 0, updated = 0, skipped = 0;
    for (const row of rows) {
      if (row.error) { skipped++; continue; }
      const i = row.identity;
      try {
        // Serialize competing imports, including LinkedIn-only identities.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant + ":" + (i.email || i.linkedinUrl)},0))`);
        const existing = await tx.execute(sql`SELECT id,email,email_opt_out_source FROM marketing_contacts
          WHERE tenant_domain=${tenant} AND
          ((${i.email}<>'' AND lower(email)=${i.email}) OR (${i.linkedinUrl}<>'' AND linkedin_url=${i.linkedinUrl}))
          FOR UPDATE`);
        if (existing.rows.length > 1) throw new Error("Email and LinkedIn match different contacts; review required");
        const match = existing.rows[0] as { id: string; email: string | null } | undefined;
        if (match?.email && i.email && match.email.toLowerCase() !== i.email) throw new Error("LinkedIn matches a different email; review required");
        const id = match?.id ?? randomUUID();
        if (match) {
          await tx.execute(sql`UPDATE marketing_contacts SET
            email=COALESCE(email,NULLIF(${i.email},'')),
            first_name=COALESCE(NULLIF(${i.firstName},''),first_name),
            last_name=COALESCE(NULLIF(${i.lastName},''),last_name),
            company=COALESCE(NULLIF(${i.company},''),company),
            job_title=COALESCE(NULLIF(${i.jobTitle},''),job_title),
            linkedin_url=COALESCE(NULLIF(${i.linkedinUrl},''),linkedin_url),
            lifecycle_stage=CASE WHEN array_position(ARRAY['subscriber','lead','mql','sql','opportunity','customer','evangelist']::text[],${i.lifecycleStage})
              > array_position(ARRAY['subscriber','lead','mql','sql','opportunity','customer','evangelist']::text[],lifecycle_stage)
              THEN ${i.lifecycleStage} ELSE lifecycle_stage END,
            email_opt_out=email_opt_out OR ${row.unsubscribe},
            email_opt_out_at=CASE WHEN ${row.unsubscribe} THEN COALESCE(email_opt_out_at,now()) ELSE email_opt_out_at END,
            email_opt_out_source=CASE WHEN ${row.unsubscribe} THEN COALESCE(email_opt_out_source,'wix_import') ELSE email_opt_out_source END,
            updated_at=now() WHERE id=${id} AND tenant_domain=${tenant}`);
          updated++;
        } else {
          await tx.execute(sql`INSERT INTO marketing_contacts
            (id,tenant_domain,email,first_name,last_name,company,job_title,linkedin_url,lifecycle_stage,source,
             email_opt_out,email_opt_out_at,email_opt_out_source)
            VALUES (${id},${tenant},NULLIF(${i.email},''),NULLIF(${i.firstName},''),NULLIF(${i.lastName},''),
              NULLIF(${i.company},''),NULLIF(${i.jobTitle},''),NULLIF(${i.linkedinUrl},''),${i.lifecycleStage || "subscriber"},'import',
              ${row.unsubscribe},CASE WHEN ${row.unsubscribe} THEN now() END,CASE WHEN ${row.unsubscribe} THEN 'wix_import' END)`);
          created++;
        }
        if (i.email) {
          const evidenceId = createHash("sha256").update(JSON.stringify([tenant, id, row.evidence, row.subscription, row.holds, row.unsubscribe])).digest("hex");
          await tx.execute(sql`INSERT INTO contact_import_protections(id,tenant_domain,email,contact_id,subscription,evidence,holds,unsubscribed)
            VALUES (${evidenceId},${tenant},${i.email},${id},${row.subscription},${JSON.stringify(row.evidence)}::jsonb,
              ${JSON.stringify(row.holds)}::jsonb,${row.unsubscribe}) ON CONFLICT(id) DO NOTHING`);
          if (row.unsubscribe) {
            await tx.execute(sql`INSERT INTO email_suppressions(tenant_domain,email,reason,source)
              SELECT ${tenant},${i.email},'unsubscribe','wix_import'
              WHERE NOT EXISTS (SELECT 1 FROM email_suppressions WHERE tenant_domain=${tenant} AND lower(email)=${i.email})`);
            await tx.execute(sql`UPDATE email_recipients SET status='unsubscribed' WHERE tenant_domain=${tenant} AND lower(email)=${i.email}`);
          }
        }
      } catch {
        throw Object.assign(new Error(`Import incomplete at CSV row ${row.row}. No rows were committed; resolve the identity conflict or persistence error and retry.`),
          { statusCode: 409, row: row.row, created: 0, updated: 0, skipped: 0, failed: rows.length, processed: 0, rolledBack: true });
      }
    }
    const blocked = await existingProtectedEmails(tenant, rows.filter(r=>!r.error).map(r=>r.identity.email).filter(Boolean),tx);
    for (const row of rows) if (!row.error && blocked.has(row.identity.email)) row.eligibility="existing_protection";
    return { ok: true, created, updated, skipped, failed: 0, processed: rows.length,
      errors: rows.filter(r => r.error).map(r => ({ row: r.row, error: r.error })), protections: summarizeContactImport(rows) };
  });
}
