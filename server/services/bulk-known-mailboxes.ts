import { createHash, createHmac, randomUUID, timingSafeEqual } from "crypto";
import { sql } from "drizzle-orm";
import { db } from "../db";
import {
  bulkKnownMailboxConfirmRequest, bulkKnownMailboxPreviewRequest, canReviewImportHolds, importHoldLabel,
  type BulkKnownMailboxPreview, type BulkKnownMailboxResult, type KnownMailboxContact,
} from "@shared/contact-import-review";
import { IMPORT_HOLD_FILTERS } from "@shared/contact-protection-filters";

interface Scope { tenant: string; market: string; userId: string; role: string }
interface Contact { id: string; email: string | null; first_name: string | null; last_name: string | null; email_opt_out: boolean }
interface Protection {
  id: string; contact_id: string; email: string; holds: string[];
  evidence: Record<string, string>; unsubscribed: boolean;
}
interface Review { id: string; protection_id: string; hold: string; decision: string; reviewed_email: string }
interface Release { contactId: string; email: string; protection: Protection; hold: string }
type Executor = Pick<typeof db, "execute">;
function fail(message: string, statusCode = 409): never { throw Object.assign(new Error(message), { statusCode }); }
function signingKey() {
  // A preview may be confirmed by a different production worker. Use the
  // existing shared session secret, isolated from other token purposes.
  const secret = process.env.SESSION_SECRET;
  if (!secret) fail("Bulk mailbox confirmation is not configured. No addresses were changed.", 503);
  return createHmac("sha256", secret).update("bulk-known-mailboxes:v1").digest();
}
const normalizedEmail = (email: string | null) => (email ?? "").trim().toLowerCase();
const label = (hold: string) => IMPORT_HOLD_FILTERS.find(option => option.value === hold)?.label ?? importHoldLabel(hold);
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item) =>
  item && typeof item === "object" && !Array.isArray(item) && !(item instanceof Date)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const hash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
function authorize(scope: Scope) {
  if (!scope.userId || !canReviewImportHolds(scope.role)) fail("Only domain or global admins may confirm known mailboxes", 403);
}

/** Only secondary flags whose entire validation cause is the confirmed soft warning may follow it. */
export function knownMailboxHoldReleases(holds: string[], evidence: Record<string, string>): string[] {
  const release: string[] = holds.filter(hold => hold === "catch-all" || hold === "role_based");
  if (!release.length) return [];
  const status = (evidence.validationStatus ?? "").trim().toLowerCase().replace(/_/g, "-");
  const detail = (evidence.validationSubstatus ?? "").trim().toLowerCase();
  const conflicting = holds.includes("conflicting_protection_columns");
  const roleOnlyReview = status === "valid" && detail === "role_based" && !conflicting;
  const unrelatedValidation = holds.some(hold => [
    "invalid", "abuse", "spamtrap", "unknown", "do_not_mail", "global_suppression",
  ].includes(hold)) || (holds.includes("validation_review") && !roleOnlyReview);
  if (roleOnlyReview && !unrelatedValidation && holds.includes("validation_review")) release.push("validation_review");
  if (!conflicting && !unrelatedValidation && holds.includes("validation_date_review")
      && ["valid", "catch-all", "do-not-mail"].includes(status)
      && ["", "role_based", "alias_address", "alternate"].includes(detail)
      && (status !== "do-not-mail" || detail === "role_based")) release.push("validation_date_review");
  return [...new Set(release)].sort();
}

async function plan(executor: Executor, scope: Scope, selection: KnownMailboxContact[], lock = false) {
  const sorted = [...selection].sort((a, b) => a.contactId.localeCompare(b.contactId));
  const ids = sql.join(sorted.map(contact => sql`${contact.contactId}`), sql`,`);
  const contacts = (await executor.execute(sql`SELECT id,email,first_name,last_name,email_opt_out
    FROM marketing_contacts WHERE tenant_domain=${scope.tenant} AND id IN (${ids})
    ORDER BY id ${lock ? sql`FOR UPDATE` : sql``}`)).rows as unknown as Contact[];
  const protections = (await executor.execute(sql`SELECT * FROM contact_import_protections
    WHERE tenant_domain=${scope.tenant} AND contact_id IN (${ids}) ORDER BY id
    ${lock ? sql`FOR UPDATE` : sql``}`)).rows as unknown as Protection[];
  const reviews = (await executor.execute(sql`SELECT id,protection_id,hold,decision,reviewed_email
    FROM contact_import_hold_reviews WHERE tenant_domain=${scope.tenant}
    AND contact_id IN (${ids}) ORDER BY id`)).rows as unknown as Review[];
  const releases: Release[] = [];
  const output: BulkKnownMailboxPreview["contacts"] = [];
  for (const selected of sorted) {
    const contact = contacts.find(contact => contact.id === selected.contactId);
    const email = normalizedEmail(contact?.email ?? null);
    const imports = protections.filter(row => row.contact_id === selected.contactId);
    let reason: string | undefined;
    if (!contact) reason = "Contact is no longer available in this workspace.";
    else if (!email || email !== selected.expectedEmail) reason = "Email changed. Refresh the contact before confirming it.";
    else if (contact.email_opt_out || imports.some(row => row.unsubscribed)) reason = "Unsubscribed contact — unchanged.";
    else if (imports.some(row => row.holds.some(hold => ["catch-all", "role_based"].includes(hold))
        && normalizedEmail(row.email) !== email)) reason = "Address differs from the original import. Review this contact individually.";
    const contactReleases: Release[] = [];
    if (!reason) {
      for (const protection of imports) {
        const active = protection.holds.filter(hold => !reviews.some(review => review.protection_id === protection.id
          && review.hold === hold && review.decision === "release" && review.reviewed_email === email));
        // Base causes come from the original import, even if a previous review
        // released one of them. Never treat an unrelated review as a soft flag.
        const allowed = knownMailboxHoldReleases(protection.holds, protection.evidence);
        for (const hold of allowed.filter(hold => active.includes(hold))) contactReleases.push({ contactId: selected.contactId, email, protection, hold });
      }
      if (!contactReleases.length) reason = "No catch-all or role-based warnings to clear.";
    }
    releases.push(...contactReleases);
    output.push({
      contactId: selected.contactId, email: email || selected.expectedEmail,
      name: contact ? [contact.first_name, contact.last_name].filter(Boolean).join(" ") || null : null,
      holdsToRelease: [...new Set(contactReleases.map(release => label(release.hold)))],
      status: reason ? "skipped" : "eligible", ...(reason ? { reason } : {}),
    });
  }
  return {
    contacts: output, releases,
    fingerprint: hash({ contacts, protections, reviews, selection: sorted }),
    selectionHash: hash(sorted),
  };
}
function sign(payload: Record<string, unknown>) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${createHmac("sha256", signingKey()).update(body).digest("base64url")}`;
}
function verify(token: string, scope: Scope, selectionHash: string) {
  try {
    const [body, signature, extra] = token.split(".");
    if (!body || !signature || extra) return null;
    const expected = createHmac("sha256", signingKey()).update(body).digest();
    const received = Buffer.from(signature, "base64url");
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString());
    if (payload.tenant !== scope.tenant || payload.market !== scope.market || payload.userId !== scope.userId
        || payload.selectionHash !== selectionHash || !Number.isFinite(payload.expires) || payload.expires <= Date.now()) return null;
    return payload as { fingerprint: string };
  } catch { return null; }
}

export async function previewKnownMailboxes(scope: Scope, body: unknown): Promise<BulkKnownMailboxPreview> {
  authorize(scope);
  const parsed = bulkKnownMailboxPreviewRequest.safeParse(body);
  if (!parsed.success) fail("Select between 1 and 500 contacts with their current email addresses.", 400);
  const result = await plan(db, scope, parsed.data!.contacts);
  const eligibleCount = result.contacts.filter(contact => contact.status === "eligible").length;
  return {
    selectedCount: result.contacts.length, eligibleCount, skippedCount: result.contacts.length - eligibleCount,
    contacts: result.contacts,
    previewToken: sign({ tenant: scope.tenant, market: scope.market, userId: scope.userId,
      selectionHash: result.selectionHash, fingerprint: result.fingerprint, expires: Date.now() + 15 * 60_000 }),
  };
}

export async function confirmKnownMailboxes(scope: Scope, body: unknown): Promise<BulkKnownMailboxResult> {
  authorize(scope);
  const parsed = bulkKnownMailboxConfirmRequest.safeParse(body);
  if (!parsed.success) fail("Confirm the selected addresses. The optional note must be 4,000 characters or fewer.", 400);
  const input = parsed.data!;
  const selectionHash = hash([...input.contacts].sort((a, b) => a.contactId.localeCompare(b.contactId)));
  const token = verify(input.previewToken, scope, selectionHash);
  if (!token) fail("Preview expired or the workspace/selection changed. Review a fresh preview.");
  return db.transaction(async tx => {
    const current = await plan(tx, scope, input.contacts, true);
    if (token.fingerprint !== current.fingerprint) fail("Contacts or warnings changed. Nothing was cleared. Review a fresh preview.");
    const batchId = randomUUID();
    const confirmedAt = new Date().toISOString();
    if (current.releases.length) {
      const values = current.releases.map(release => sql`(
        ${randomUUID()},${scope.tenant},${release.contactId},${release.protection.id},${release.hold},'release',
        ${scope.userId},${scope.role},${"Administrator confirmed this is a known, working mailbox." + (input.note ? ` Note: ${input.note}` : "")},
        'delivery_risk_resolution',${`Bulk mailbox confirmation ${batchId}`},
        'Administrator attestation for this exact mailbox; not external verification or marketing permission.',
        ${confirmedAt}::timestamptz,${release.email},${JSON.stringify({
          ...release.protection, reviewBasis: "admin_bulk_mailbox_confirmation", batchId,
          confirmationRecordedAt: confirmedAt, externalVerificationPerformed: false,
        })}::jsonb)`);
      await tx.execute(sql`INSERT INTO contact_import_hold_reviews
        (id,tenant_domain,contact_id,protection_id,hold,decision,reviewer_id,reviewer_role,reason,
         evidence_type,evidence_reference,evidence_summary,evidence_observed_at,reviewed_email,protection_snapshot)
        VALUES ${sql.join(values, sql`,`)}`);
    }
    const confirmedCount = current.contacts.filter(contact => contact.status === "eligible").length;
    return { confirmedCount, releasedHoldCount: current.releases.length, skippedCount: current.contacts.length - confirmedCount };
  });
}
