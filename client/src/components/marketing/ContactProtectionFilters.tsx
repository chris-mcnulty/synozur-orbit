import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  SUBSCRIPTION_FILTERS, IMPORT_HOLD_FILTERS,
  type ContactProtectionFilters as FilterValues,
} from "@shared/contact-protection-filters";

export default function ContactProtectionFilters({
  value, onChange,
}: { value: FilterValues; onChange: (value: FilterValues) => void }) {
  return <div className="space-y-2 mb-4">
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1">
        <Label htmlFor="contact-subscription-filter">Subscription evidence</Label>
        <select id="contact-subscription-filter" value={value.subscription}
          onChange={event => onChange({ ...value, subscription: event.target.value as FilterValues["subscription"] })}
          className="h-10 w-full sm:w-60 rounded-md border border-input bg-background px-3 text-sm">
          {SUBSCRIPTION_FILTERS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="contact-import-hold-filter">Active import holds</Label>
        <select id="contact-import-hold-filter" value={value.importHold}
          onChange={event => onChange({ ...value, importHold: event.target.value as FilterValues["importHold"] })}
          className="h-10 w-full sm:w-64 rounded-md border border-input bg-background px-3 text-sm">
          {IMPORT_HOLD_FILTERS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
      <Button variant={value.contactView ? "default" : "outline"} aria-pressed={!!value.contactView}
        onClick={() => onChange({subscription:"", importHold:"", contactView: value.contactView ? "" : "wix_correction_needed"})}>
        Wix correction needed
      </Button>
    </div>
    <p className="text-xs text-muted-foreground">
      Filters combine with search, stage and origin across all contacts. Subscription evidence is historical; multiple imports can match multiple categories.
      {" "}Released holds are excluded. No active import holds does not mean permission to send.
    </p>
    {value.contactView && <p className="text-xs text-muted-foreground">
      Showing unresolved “never subscribed” permission holds for the original email, excluding known global unsubscribes.
      Other delivery risks may still apply. Open a contact to review the evidence.
    </p>}
  </div>;
}
