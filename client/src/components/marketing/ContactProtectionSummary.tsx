import { Badge } from "@/components/ui/badge";
import { IMPORT_HOLD_FILTERS, type ContactProtectionSummary as Summary } from "@shared/contact-protection-filters";

const sourceLabels: Record<string, string> = {
  subscribed: "Imported as subscribed",
  never_subscribed: "Imported as never subscribed",
  unsubscribed: "Imported as unsubscribed",
  unknown: "Unknown imported status",
};
const holdLabel = (hold: string) =>
  IMPORT_HOLD_FILTERS.find(option => option.value === hold)?.label ?? hold.replaceAll("_", " ");

/** Read-only; receives the list projection and never fetches per-contact data. */
export default function ContactProtectionSummary({ summary }: { summary?: Summary }) {
  if (!summary) return <span className="text-xs text-muted-foreground">Protection summary unavailable — not send permission</span>;
  return <div className="mt-1 flex max-w-md flex-wrap gap-1" aria-label="Subscription evidence and protections">
    {summary.globallyUnsubscribed && <Badge variant="destructive">Globally unsubscribed</Badge>}
    {summary.recoveryHold && <Badge variant="outline" className="text-amber-700 dark:text-amber-400">Recovery hold</Badge>}
    {summary.sourceSubscriptions.length
      ? summary.sourceSubscriptions.map(status => <Badge key={status} variant="outline"
          title="Historical source evidence only. This is not current permission to send.">
          {sourceLabels[status] ?? `Imported status: ${status.replaceAll("_", " ")}`}
        </Badge>)
      : <Badge variant="outline">No imported subscription evidence</Badge>}
    {summary.activeHolds.length
      ? summary.activeHolds.map(hold => <Badge key={hold} variant="outline"
          className="text-amber-700 dark:text-amber-400">
          {summary.retainedHolds.includes(hold) ? "Reviewed · retained" : "Active hold"}: {holdLabel(hold)}
        </Badge>)
      : <Badge variant="outline" title="No active import holds is not permission to send. Other delivery protections may apply.">
          No active import holds
        </Badge>}
    {summary.releasedHolds.map(hold => <Badge key={`released-${hold}`} variant="secondary"
      title="Released for this reviewed address only. Other holds, unsubscribes and provider category permission remain independent.">
      Reviewed · released: {holdLabel(hold)}
    </Badge>)}
    <span className="w-full text-[10px] text-muted-foreground">Evidence only · not permission to send</span>
  </div>;
}
