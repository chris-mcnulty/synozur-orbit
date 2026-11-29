import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { classifyContactImport, summarizeContactImport, type ContactImportInput, type ImportDecision } from "@shared/contact-import";
import { IMPORT_HOLD_FILTERS } from "@shared/contact-protection-filters";
import {
  canReviewImportHolds, importHoldEvidenceType, importHoldReviewRequest,
  importPermissionConfirmationRequest, importMailboxConfirmationRequest, importHoldLabel, type ImportHoldReviewInput,
} from "@shared/contact-import-review";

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
      AND (p.unsubscribed OR (jsonb_array_length(p.holds)>0 AND EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(p.holds) held(hold)
        WHERE NOT EXISTS (SELECT 1 FROM contact_import_hold_reviews r
          WHERE r.tenant_domain=p.tenant_domain AND r.protection_id=p.id AND r.contact_id=p.contact_id
            AND r.hold=held.hold AND r.decision='release'
            AND r.reviewed_email=lower(address.email)
            AND r.reviewed_email=lower(COALESCE(c.email,p.email)))
      )))
  `);
  return new Set((result.rows as { email: string }[]).map(r => r.email));
}

/** Capture current import-block explanations for the send ledger, never as permission. */
export async function importedDeliveryReasons(tenant: string, emails: string[], executor: Pick<typeof db, "execute"> = db): Promise<Map<string, string>> {
  if (!emails.length) return new Map();
  const result = await executor.execute(sql`
    SELECT DISTINCT lower(address.email) AS email, reasons.reason
    FROM contact_import_protections p
    LEFT JOIN marketing_contacts c ON c.id=p.contact_id AND c.tenant_domain=p.tenant_domain
    CROSS JOIN LATERAL (VALUES (p.email),(c.email)) address(email)
    CROSS JOIN LATERAL (
      SELECT 'unsubscribe' AS reason WHERE p.unsubscribed
      UNION ALL
      SELECT held.hold FROM jsonb_array_elements_text(p.holds) held(hold)
      WHERE NOT EXISTS (SELECT 1 FROM contact_import_hold_reviews r
        WHERE r.tenant_domain=p.tenant_domain AND r.protection_id=p.id AND r.contact_id=p.contact_id
          AND r.hold=held.hold AND r.decision='release'
          AND r.reviewed_email=lower(address.email)
          AND r.reviewed_email=lower(COALESCE(c.email,p.email)))
    ) reasons
    WHERE p.tenant_domain=${tenant} AND lower(address.email) IN (${sql.join(emails.map(e => sql`${e.trim().toLowerCase()}`), sql`,`)})
    ORDER BY email, reasons.reason
  `);
  const grouped = new Map<string, string[]>();
  for (const row of result.rows as { email: string; reason: string }[]) {
    const labels = grouped.get(row.email) ?? [];
    labels.push(row.reason === "unsubscribe" ? "Unsubscribed from marketing email"
      : IMPORT_HOLD_FILTERS.find(option => option.value === row.reason)?.label ?? importHoldLabel(row.reason));
    grouped.set(row.email, labels);
  }
  return new Map([...grouped].map(([email, labels]) => [email, [...new Set(labels)].join("; ")]));
}
/** A local diagnostic, never cached authorization or a provider consent check. */
export async function contactEmailRestrictions(tenant: string, contactId: string, executor: Pick<typeof db, "execute"> = db): Promise<string[]> {
  const result = await executor.execute(sql`
    WITH target AS (
      SELECT lower(email) AS email,email_opt_out,email_opt_out_source
      FROM marketing_contacts WHERE tenant_domain=${tenant} AND id=${contactId}
    ), relevant_imports AS (
      SELECT p.*,lower(COALESCE(c.email,p.email)) AS current_email
      FROM contact_import_protections p
      LEFT JOIN marketing_contacts c ON c.id=p.contact_id AND c.tenant_domain=p.tenant_domain
      CROSS JOIN target t
      WHERE p.tenant_domain=${tenant} AND (lower(p.email)=t.email OR lower(c.email)=t.email)
    )
    SELECT DISTINCT code FROM (
      SELECT 'import:'||held.hold AS code
      FROM relevant_imports p CROSS JOIN target t
      CROSS JOIN LATERAL jsonb_array_elements_text(p.holds) held(hold)
      WHERE NOT EXISTS (
        SELECT 1 FROM contact_import_hold_reviews r
        WHERE r.tenant_domain=p.tenant_domain AND r.protection_id=p.id AND r.contact_id=p.contact_id
          AND r.hold=held.hold AND r.decision='release'
          AND r.reviewed_email=t.email AND r.reviewed_email=p.current_email
      )
      UNION ALL SELECT 'unsubscribe' FROM relevant_imports WHERE unsubscribed
      UNION ALL SELECT 'unsubscribe' FROM target WHERE email_opt_out AND email_opt_out_source IS DISTINCT FROM 'recovery_hold'
      UNION ALL SELECT 'recovery_hold' FROM target WHERE email_opt_out_source='recovery_hold'
      UNION ALL SELECT 'suppression:'||s.reason FROM email_suppressions s CROSS JOIN target t
        WHERE s.tenant_domain=${tenant} AND lower(s.email)=t.email
      UNION ALL SELECT 'category_opt_out' FROM email_subscription_preferences p CROSS JOIN target t
        WHERE p.tenant_domain=${tenant} AND lower(p.email)=t.email AND p.opted_out_at IS NOT NULL
      UNION ALL SELECT 'missing_email' FROM target WHERE email IS NULL OR email=''
    ) restrictions ORDER BY code
  `);
  const labels: Record<string, string> = {
    unsubscribe: "Unsubscribed from marketing email",
    recovery_hold: "An existing recovery protection still requires review",
    category_opt_out: "Unsubscribed from one or more email categories; eligibility depends on the category you send",
    missing_email: "No email address is saved for this contact",
    "suppression:unsubscribe": "Unsubscribed from marketing email",
    "suppression:spam": "A spam complaint blocks sending",
    "suppression:spamreport": "A spam complaint blocks sending",
    "suppression:complaint": "A spam complaint blocks sending",
    "suppression:bounce": "A previous bounce blocks sending",
    "suppression:hard_bounce": "A previous bounce blocks sending",
    "suppression:recovery_hold": "An existing recovery protection still requires review",
  };
  return [...new Set((result.rows as { code: string }[]).map(({ code }) =>
    code.startsWith("import:") ? importHoldLabel(code.slice(7))
      : labels[code] ?? `Sending blocked: ${code.replace("suppression:", "").replaceAll("_", " ")}`))];
}

export async function contactImportEvidence(tenant: string, contactId: string) {
  const result = await db.execute(sql`SELECT p.id,p.subscription,p.evidence,p.holds,p.unsubscribed,p.created_at AS "createdAt",
    lower(COALESCE(c.email,p.email)) AS "currentEmail"
    FROM contact_import_protections p
    LEFT JOIN marketing_contacts c ON c.id=p.contact_id AND c.tenant_domain=p.tenant_domain
    WHERE p.tenant_domain=${tenant} AND p.contact_id=${contactId} ORDER BY p.created_at,p.id`);
  const history = await db.execute(sql`SELECT id,protection_id AS "protectionId",hold,decision,reviewer_id AS "reviewerId",
    reason,evidence_type AS "evidenceType",evidence_reference AS "evidenceReference",evidence_summary AS "evidenceSummary",
    evidence_observed_at AS "evidenceObservedAt",reviewed_email AS "reviewedEmail",created_at AS "createdAt",
    protection_snapshot->>'reviewBasis' AS "permissionBasis"
    FROM contact_import_hold_reviews WHERE tenant_domain=${tenant} AND contact_id=${contactId} ORDER BY created_at,id`);
  const remainingBlockers = await contactEmailRestrictions(tenant, contactId);
  return (result.rows as any[]).map(row => {
    const reviews = (history.rows as any[]).filter(r => r.protectionId === row.id);
    return { ...row, reviews, remainingBlockers, activeHolds: row.holds.filter((hold: string) =>
      !reviews.some(r => r.hold === hold && r.decision === "release" && r.reviewedEmail === row.currentEmail)) };
  });
}

/** Explicit admin-only review. No contact, preference, suppression or provider writes. */
export async function reviewImportedHold(
  tenant: string, contactId: string, protectionId: string,
  reviewer: { id: string; role: string }, body: unknown,
) {
  const fail = (message: string, statusCode = 409): never => { throw Object.assign(new Error(message), { statusCode }); };
  if (!reviewer.id || !canReviewImportHolds(reviewer.role)) fail("Only domain or global admins may review import holds", 403);
  const confirmation = importPermissionConfirmationRequest.safeParse(body);
  const mailboxConfirmation = importMailboxConfirmationRequest.safeParse(body);
  const parsed = importHoldReviewRequest.safeParse(body);
  if (!confirmation.success && !mailboxConfirmation.success && !parsed.success) fail(
    typeof body === "object" && body !== null && "mode" in body
      ? "Confirm the current email address using the confirmation checkbox. The optional note must be 4,000 characters or fewer."
      : "Select one hold and provide a reason, evidence reference, summary, timestamp and current email", 400);
  const confirmedAt = new Date().toISOString();
  const input: ImportHoldReviewInput = confirmation.success ? {
    hold: "no_affirmative_permission", decision: "release",
    reason: "Administrator confirmed existing email permission and corrected the imported Wix status."
      + (confirmation.data.note ? ` Note: ${confirmation.data.note}` : ""),
    evidenceType: "affirmative_permission",
    permissionBasis: "wix_entry_correction", existingPermissionConfirmed: true,
    evidenceReference: `Administrator confirmation by ${reviewer.id}`,
    evidenceSummary: "The administrator confirms this person already gave permission to receive marketing email at this address and Wix's never-subscribed status was incorrect.",
    // This is the attestation time, not a fabricated historical consent date.
    evidenceObservedAt: confirmedAt, expectedEmail: confirmation.data.expectedEmail,
  } : mailboxConfirmation.success ? {
    hold: "catch-all", decision: "release",
    reason: "Administrator confirmed this is a known, working mailbox."
      + (mailboxConfirmation.data.note ? ` Note: ${mailboxConfirmation.data.note}` : ""),
    evidenceType: "delivery_risk_resolution",
    evidenceReference: `Mailbox confirmation by ${reviewer.id}`,
    evidenceSummary: "The administrator confirms this exact mailbox is known and working. This releases only the imported catch-all uncertainty; it is not email verification or marketing permission.",
    evidenceObservedAt: confirmedAt, expectedEmail: mailboxConfirmation.data.expectedEmail,
  } : parsed.data!;
  if (input.evidenceType !== importHoldEvidenceType(input.hold)) fail("Evidence must address this specific hold", 400);
  return db.transaction(async tx => {
    // Lock the identity too: an address edit cannot race a release for an old address.
    const contact = await tx.execute(sql`SELECT email FROM marketing_contacts
      WHERE tenant_domain=${tenant} AND id=${contactId} FOR UPDATE`);
    if (!contact.rows.length) fail("Contact not found", 404);
    const result = await tx.execute(sql`SELECT * FROM contact_import_protections
      WHERE tenant_domain=${tenant} AND contact_id=${contactId} AND id=${protectionId} FOR UPDATE`);
    const protection = result.rows[0] as any;
    if (!protection) fail("Import protection not found", 404);
    const email = ((contact.rows[0] as any).email || protection.email).trim().toLowerCase();
    if (email !== input.expectedEmail) fail("Contact email changed. Reload evidence before reviewing.");
    if (!protection.holds.includes(input.hold)) fail("This hold does not belong to the selected import", 400);
    if (mailboxConfirmation.success && (protection.unsubscribed || email !== protection.email.trim().toLowerCase())) {
      fail("Mailbox confirmation applies only to the original imported address without an imported unsubscribe", 400);
    }
    const observed = Date.parse(input.evidenceObservedAt);
    const now = Date.now();
    const correction = input.permissionBasis === "wix_entry_correction";
    const importedAt = new Date(protection.created_at).getTime();
    if (correction) {
      if (protection.subscription !== "never_subscribed" || protection.unsubscribed ||
          input.hold !== "no_affirmative_permission") {
        fail("Wix entry corrections apply only to the permission hold on never-subscribed records without an imported unsubscribe", 400);
      }
      if (email !== protection.email.trim().toLowerCase()) {
        fail("Existing permission must match the original imported email address", 400);
      }
      if (input.existingPermissionConfirmed !== true) {
        fail("Confirm documented existing marketing permission and that the Wix status was a data-entry error", 400);
      }
      if (!confirmation.success && (!Number.isFinite(observed) || observed <= 0 || observed > now || observed > importedAt)) {
        fail("Existing permission evidence must be dated on or before this import and not in the future", 400);
      }
    } else if (!mailboxConfirmation.success && (observed > now || observed < now - 30 * 86400000 || observed <= importedAt)) {
      fail("Evidence must be collected after import, within the last 30 days, and not in the future", 400);
    }
    const prior = await tx.execute(sql`SELECT id FROM contact_import_hold_reviews
      WHERE tenant_domain=${tenant} AND protection_id=${protectionId} AND reviewed_email=${email}
        AND hold=${input.hold} AND decision='release'`);
    if (prior.rows.length) fail("This hold was already released for this address. Reload the review history.");
    const id = randomUUID();
    await tx.execute(sql`INSERT INTO contact_import_hold_reviews
      (id,tenant_domain,contact_id,protection_id,hold,decision,reviewer_id,reviewer_role,reason,
       evidence_type,evidence_reference,evidence_summary,evidence_observed_at,reviewed_email,protection_snapshot)
      VALUES (${id},${tenant},${contactId},${protectionId},${input.hold},${input.decision},${reviewer.id},${reviewer.role},
        ${input.reason},${input.evidenceType},${input.evidenceReference},${input.evidenceSummary},
        ${input.evidenceObservedAt}::timestamptz,${email},${JSON.stringify({
          ...protection,
          reviewBasis: confirmation.success ? "wix_admin_confirmation" : mailboxConfirmation.success ? "admin_mailbox_confirmation" : input.permissionBasis ?? "new_permission",
          existingPermissionConfirmed: input.existingPermissionConfirmed === true,
          ...(confirmation.success ? { confirmationRecordedAt: confirmedAt, historicalPermissionDateProvided: false } : {}),
          ...(mailboxConfirmation.success ? { confirmationRecordedAt: confirmedAt, externalVerificationPerformed: false } : {}),
        })}::jsonb)`);
    return { ok: true, id, decision: input.decision, remainingBlockers: await contactEmailRestrictions(tenant, contactId, tx) };
  });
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
    let identityLocked = false;
    for (const row of rows) {
      if (row.error) { skipped++; continue; }
      const i = row.identity;
      try {
        if (!identityLocked) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant + ":contact-person-identity"},0))`);
          identityLocked = true;
        }
        // Serialize competing imports, including LinkedIn-only identities.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant + ":" + (i.email || i.linkedinUrl)},0))`);
        const existing = await tx.execute(sql`SELECT id,email,email_opt_out_source,metadata FROM marketing_contacts
          WHERE tenant_domain=${tenant} AND
          ((${i.email}<>'' AND (lower(email)=${i.email} OR coalesce(metadata->'previousEmails','[]'::jsonb) ? ${i.email}))
            OR (${i.linkedinUrl}<>'' AND linkedin_url=${i.linkedinUrl}))
          FOR UPDATE`);
        if (existing.rows.length > 1) throw new Error("Email and LinkedIn match different contacts; review required");
        const match = existing.rows[0] as { id: string; email: string | null; metadata?: any } | undefined;
        if (match?.metadata?.deletedAt) { skipped++; continue; }
        if (match?.email && i.email && match.email.toLowerCase() !== i.email) throw new Error("LinkedIn matches a different email; review required");
        const id = match?.id ?? randomUUID();
        if (match) {
          await tx.execute(sql`UPDATE marketing_contacts SET
            email=CASE WHEN metadata->>'emailManuallyManaged'='true' THEN email ELSE COALESCE(email,NULLIF(${i.email},'')) END,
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
