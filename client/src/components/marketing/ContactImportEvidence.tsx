import { useQuery } from "@tanstack/react-query";
import { getTabContextSnapshot } from "@/lib/tabContext";

export default function ContactImportEvidence({ contactId }: { contactId: string }) {
  const { data, isError } = useQuery<Array<{
    subscription: string; evidence: Record<string,string>; holds: string[]; unsubscribed: boolean;
  }>>({
    queryKey: ["/api/marketing-contacts", contactId, "import-protections", getTabContextSnapshot()],
    queryFn: async () => {
      const res = await fetch(`/api/marketing-contacts/${contactId}/import-protections`);
      if (!res.ok) throw new Error("Could not load import protections");
      return res.json();
    },
  });
  if (isError) return <p className="text-xs text-destructive">Import protection evidence could not be loaded. Do not assume this contact is sendable.</p>;
  if (!data?.length) return null;
  return <div className="rounded-md border p-3 space-y-2 text-xs">
    <p className="font-semibold">Imported subscription and delivery evidence</p>
    {data.map((row, index) => <div key={index} className="space-y-1">
      <p>Source subscription: {row.subscription.replaceAll("_"," ")}{row.unsubscribed ? " · Global unsubscribe" : ""}</p>
      {row.holds.length > 0 && <p className="text-amber-600 dark:text-amber-400">Independent send hold: {row.holds.join(", ")}. Requires separate review; changing preferences does not release this hold.</p>}
      <p>Validation: {[row.evidence.validationStatus,row.evidence.validationSubstatus,row.evidence.validationDate].filter(Boolean).join(" · ") || "Not provided"}</p>
      <p>Historical activity: {row.evidence.activity || "Not provided"} {row.evidence.activityDate}</p>
    </div>)}
    <p className="text-muted-foreground">Source subscription and engagement history do not grant new affirmative permission.</p>
  </div>;
}
