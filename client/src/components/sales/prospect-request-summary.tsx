import { Badge } from "@/components/ui/badge";
import type { InterpretedProspectRequest } from "./use-hubspot-preview";

/** Shows how Orbit read a plain-language prospect description. */
export default function ProspectRequestSummary({
  interpreted, source,
}: { interpreted: InterpretedProspectRequest; source: string }) {
  const groups: { label: string; values: string[] }[] = [
    { label: "Job titles", values: interpreted.roles },
    { label: "Industries", values: interpreted.industries },
    { label: "Places", values: interpreted.geographies },
    { label: "Company size", values: interpreted.segments },
    { label: "Company", values: interpreted.company ? [interpreted.company] : [] },
  ].filter((group) => group.values.length > 0);
  return (
    <div className="space-y-1.5 rounded-md border bg-muted/30 px-3 py-2 text-xs" data-testid="prospect-request-summary">
      <p className="text-muted-foreground">Orbit searched {source} for:</p>
      {groups.map((group) => (
        <div key={group.label} className="flex flex-wrap items-center gap-1">
          <span className="mr-1 font-medium">{group.label}:</span>
          {group.values.map((value) => (
            <Badge key={value} variant="secondary" className="font-normal">{value}</Badge>
          ))}
        </div>
      ))}
      <p className="text-muted-foreground">Not quite right? Reword your description and search again.</p>
    </div>
  );
}
