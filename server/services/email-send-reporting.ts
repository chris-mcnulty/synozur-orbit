/** Counts only persisted send-time facts; never reconstructs an old audience from today's membership. */
export function emailSendReportingCounts(totalRecipients: number, knownRecipients: number, skipped: number) {
  return {
    selectedRecipientCount: Math.max(Number(totalRecipients) || 0, Number(knownRecipients) || 0),
    skippedCount: Number(skipped) || 0,
  };
}

export function emailSendRecipientCounts(totalRecipients: number, recipients: Array<{ email: string; status: string }>) {
  const known = new Set(recipients.map(row => row.email.trim().toLowerCase()));
  const skipped = new Set(recipients.filter(row => row.status === "suppressed").map(row => row.email.trim().toLowerCase()));
  return emailSendReportingCounts(totalRecipients, known.size, skipped.size);
}
