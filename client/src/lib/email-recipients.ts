const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Address usability only; consent and delivery eligibility remain server-owned. */
export function normalizeRecipientEmail(email: string | null | undefined): string | null {
  const normalized = email?.trim().toLowerCase();
  return normalized && EMAIL_RE.test(normalized) ? normalized : null;
}

export function uniqueRecipientEmails(emails: readonly (string | null | undefined)[]): string[] {
  return [...new Set(emails.map(normalizeRecipientEmail).filter((email): email is string => email !== null))];
}
