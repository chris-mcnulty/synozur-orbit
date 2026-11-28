import { Badge } from "@/components/ui/badge";
import { IMPORT_HOLD_FILTERS, PERMISSION_HOLDS, type ContactProtectionSummary as Summary } from "@shared/contact-protection-filters";

const holdLabel = (hold: string) =>
  IMPORT_HOLD_FILTERS.find(option => option.value === hold)?.label ?? "Email needs review";

/** One local email status, not historical import evidence or send authorization. */
export function contactEmailStatus(summary?: Summary) {
  if (!summary) return { label: "Email status unavailable", reason: "Open the contact to check its email status.", blocked: false };
  if (summary.globallyUnsubscribed) return { label: "Unsubscribed", reason: "This contact is unsubscribed from marketing email.", blocked: true };
  if (summary.recoveryHold) return { label: "Email paused", reason: "This address has a recovery hold. Open the contact to review it.", blocked: false };
  const holds = summary.activeHolds;
  const reasons = holds.map(holdLabel).join("; ");
  if (holds.some(h => ["historical_complaint", "abuse", "spamtrap", "global_suppression", "invalid", "do_not_mail"].includes(h))) {
    return { label: "Email blocked", reason: reasons, blocked: true };
  }
  if (holds.includes("historical_bounce")) return { label: "Email bounced", reason: reasons, blocked: true };
  if (holds.some(h => (PERMISSION_HOLDS as readonly string[]).includes(h))) return { label: "Permission needed", reason: reasons, blocked: false };
  if (holds.includes("catch-all")) return { label: "Confirm mailbox", reason: reasons, blocked: false };
  if (holds.length) return { label: "Email needs review", reason: reasons, blocked: false };
  return { label: "No email holds", reason: "No local email holds. Subscription category and provider checks still apply when sending.", blocked: false };
}

export default function ContactProtectionSummary({ summary }: { summary?: Summary }) {
  const status = contactEmailStatus(summary);
  return <Badge variant={status.blocked ? "destructive" : "outline"} className="mt-1 w-fit text-[11px] font-normal"
    aria-label={`Email status: ${status.label}`} title={status.reason}>
    {status.label}
  </Badge>;
}
