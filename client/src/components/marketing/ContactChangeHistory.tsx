import { useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { contactManagementRequest } from "@/lib/contact-management-request";

interface Change {
  id: string; actorId: string | null; actorName: string; createdAt: string;
  origin: "manual" | "automatic"; action: string; changedFields: string[];
  audienceKind: string | null; audienceId: string | null; audienceName: string | null;
}
interface Page { entries: Change[]; nextOffset: number | null }
const fieldLabels: Record<string, string> = {
  is_marketing_contact: "marketing contact status",
};
const labels: Record<string, string> = {
  identity_updated: "Contact details changed", contact_deleted: "Contact deleted",
  contact_restored: "Contact restored", audience_added: "Added to audience", audience_removed: "Removed from audience",
};

export default function ContactChangeHistory({ contactId, context }: { contactId: string; context: string }) {
  const history = useInfiniteQuery<Page>({
    queryKey: ["/api/marketing-contacts", context, contactId, "history"],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => contactManagementRequest(context, `/api/marketing-contacts/${contactId}/history?offset=${pageParam}`),
    getNextPageParam: page => page.nextOffset ?? undefined,
  });
  const entries = history.data?.pages.flatMap(page => page.entries) ?? [];
  return <section aria-label="Contact change history" className="space-y-3">
    <h3 className="text-sm font-semibold">Change history</h3>
    <p className="text-xs text-muted-foreground">Read-only history recorded from now on. Local changes are separate from automatic source updates and relationship notes. Historical sends and remote CRM records are not changed.</p>
    {history.isLoading ? <p className="text-sm">Loading change history…</p> : history.isError ?
      <p role="alert" className="text-sm">Could not load change history. <Button variant="link" onClick={() => history.refetch()}>Retry history</Button></p> :
      !entries.length ? <p className="text-sm text-muted-foreground">No recorded changes yet.</p> :
      <ol className="space-y-2">{entries.map(entry => <li key={entry.id} className="rounded border p-3 space-y-1">
        <p className="text-sm font-medium">{labels[entry.action] ?? entry.action} <Badge variant="outline">{entry.origin === "manual" ? "Local change" : "Automatic source update"}</Badge></p>
        {entry.audienceId && <p className="text-sm">{entry.audienceName || "Removed audience"} · {entry.audienceKind === "list" ? "Recipient list" : entry.audienceKind === "legacy" ? "Saved contact group" : "Audience"}</p>}
        {!!entry.changedFields.length && <p className="text-xs text-muted-foreground">Fields: {entry.changedFields.map(field => fieldLabels[field] ?? field.replaceAll("_", " ")).join(", ")}</p>}
        <p className="text-xs text-muted-foreground">{entry.actorName} · <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time></p>
      </li>)}</ol>}
    {history.hasNextPage && <Button size="sm" variant="outline" disabled={history.isFetchingNextPage} onClick={() => history.fetchNextPage()}>{history.isFetchingNextPage ? "Loading…" : "Load older changes"}</Button>}
  </section>;
}
