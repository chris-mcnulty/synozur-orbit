import { useState, useSyncExternalStore } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import { contactManagementRequest, contactManagementQueryPrefixes, getContactManagementScope } from "@/lib/contact-management-request";
import { useUser } from "@/lib/userContext";

interface Preview {
  name: string;
  managed: boolean;
  total: number;
  usable: number;
  skippedUnengaged?: number;
  skippedNonMarketing?: number;
  permissionNotice: string;
  people: Array<{ id: string; name: string; email: string | null; reasons: string[] }>;
}

function buildFilterSkipParts(
  preview: Pick<Preview, "skippedUnengaged" | "skippedNonMarketing">,
  excludeUnengaged: boolean,
  marketingContactsOnly: boolean,
): string[] {
  const parts: string[] = [];
  if (marketingContactsOnly) {
    parts.push(`${preview.skippedNonMarketing ?? 0} skipped as non-marketing`);
  }
  if (excludeUnengaged) {
    parts.push(`${preview.skippedUnengaged ?? 0} skipped as unengaged`);
  }
  return parts;
}

export function SelectedContactsEmailPreview({
  contactIds,
  categories,
  excludeUnengaged = false,
  marketingContactsOnly = false,
}: {
  contactIds: string[];
  categories: string[];
  excludeUnengaged?: boolean;
  marketingContactsOnly?: boolean;
}) {
  const context = useSyncExternalStore(subscribeTabContext, getContactManagementScope);
  const query = useQuery<Preview>({
    queryKey: ["/api/audience-cleanup", context, "selection", contactIds, categories, excludeUnengaged, marketingContactsOnly],
    queryFn: () => {
      const params = new URLSearchParams();
      if (excludeUnengaged) params.set("excludeUnengaged", "1");
      if (marketingContactsOnly) params.set("marketingContactsOnly", "1");
      const qs = params.toString();
      const url = `/api/marketing-contacts/selected-email-preview${qs ? `?${qs}` : ""}`;
      return contactManagementRequest(context, url, "POST", { contactIds, categories });
    },
    enabled: contactIds.length > 0,
  });
  if (!contactIds.length) return null;
  if (query.isLoading) return <p className="text-xs">Checking selected recipients…</p>;
  if (query.isError) return <p role="alert" className="text-xs text-destructive">Could not check selected recipients. <Button variant="link" onClick={() => query.refetch()}>Retry</Button></p>;
  if (!query.data) return null;
  const skipParts = buildFilterSkipParts(query.data, excludeUnengaged, marketingContactsOnly);
  return <div className="space-y-1 text-xs">
    <p>{query.data.total} selected contacts · {query.data.usable} usable email recipients · {query.data.total - query.data.usable} currently unusable</p>
    {skipParts.length > 0 && (
      <p className="text-muted-foreground" data-testid="preview-filter-skips">
        Send filters: {skipParts.join(" · ")}
      </p>
    )}
    <p className="text-muted-foreground">{query.data.permissionNotice}</p>
    <details><summary className="cursor-pointer">Review unusable selected contacts</summary>
      {query.data.people.filter(p => p.reasons.length).map(p => <p key={p.id}>{p.name} · {p.email || "No email address"} · {p.reasons.join("; ")}</p>)}
    </details>
  </div>;
}

export default function AudienceCleanup({
  kind,
  id,
  previewOnly = false,
  categories = [],
  excludeUnengaged = false,
  marketingContactsOnly = false,
}: {
  kind: "marketing" | "legacy" | "list";
  id: string;
  previewOnly?: boolean;
  categories?: string[];
  excludeUnengaged?: boolean;
  marketingContactsOnly?: boolean;
}) {
  const context = useSyncExternalStore(subscribeTabContext, getContactManagementScope);
  return <Cleanup key={`${context}:${kind}:${id}:${categories.join(",")}`} {...{ kind, id, context, previewOnly, categories, excludeUnengaged, marketingContactsOnly }} />;
}
function Cleanup({
  kind,
  id,
  context,
  previewOnly,
  categories,
  excludeUnengaged,
  marketingContactsOnly,
}: {
  kind: string;
  id: string;
  context: string;
  previewOnly: boolean;
  categories: string[];
  excludeUnengaged: boolean;
  marketingContactsOnly: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [finished, setFinished] = useState<number | null>(null);
  const client = useQueryClient();
  const { user } = useUser();
  const canManage = ["Domain Admin", "Global Admin"].includes(user?.role ?? "");
  const url = `/api/audience-cleanup/${kind}/${id}`;
  const query = useQuery<Preview>({
    queryKey: ["/api/audience-cleanup", context, kind, id, categories, previewOnly, excludeUnengaged, marketingContactsOnly],
    queryFn: () => {
      const params = new URLSearchParams({
        forSend: previewOnly ? "1" : "0",
        categories: categories.join(","),
      });
      if (excludeUnengaged) params.set("excludeUnengaged", "1");
      if (marketingContactsOnly) params.set("marketingContactsOnly", "1");
      return contactManagementRequest(context, `${url}?${params.toString()}`);
    },
    staleTime: 0,
  });
  const mutation = useMutation({
    mutationFn: (ids: string[]) => contactManagementRequest(context, url, "POST", { ids, confirmed: true }),
    onSuccess: result => {
      if (getContactManagementScope() !== context) return;
      setFinished(result.removed); setOpen(false); setSelected([]);
      for (const prefix of contactManagementQueryPrefixes) client.invalidateQueries({ queryKey: [prefix] });
    },
  });
  if (query.isLoading) return <p className="text-xs text-muted-foreground">Checking current email recipients…</p>;
  if (query.isError) return <p role="alert" className="text-xs text-destructive">Could not check email recipients. <Button variant="link" size="sm" onClick={() => query.refetch()}>Retry</Button></p>;
  const preview = query.data;
  if (!preview) return null;
  const unusable = preview.people.filter(p => p.reasons.length);
  const skipParts = buildFilterSkipParts(preview, excludeUnengaged, marketingContactsOnly);
  return <div className="space-y-2 text-xs">
    <p><strong>{preview.total}</strong> total members · <strong>{preview.usable}</strong> usable email recipients · <strong>{unusable.length}</strong> currently unusable</p>
    {skipParts.length > 0 && (
      <p className="text-muted-foreground" data-testid="preview-filter-skips">
        Send filters: {skipParts.join(" · ")}
      </p>
    )}
    <p className="text-muted-foreground">{preview.permissionNotice}</p>
    {finished !== null && <p role="status">{finished} memberships removed. Contacts and other audiences were not deleted.</p>}
    {!previewOnly && <Button variant="outline" size="sm" onClick={() => { setFinished(null); setSelected(unusable.map(p => p.id)); setOpen(true); }}>Review unusable email recipients</Button>}
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Clean “{preview.name}”</DialogTitle><DialogDescription>Review {unusable.length} currently unusable recipients out of {preview.total} members. Deselect any exceptions. Confirming removes membership from this audience only, never contacts, consent restrictions or delivery history. Rule-based audiences retain exclusions across refresh.</DialogDescription></DialogHeader>
        {preview.managed && <p className="text-sm">This is a read-only HubSpot mirror. Manage membership in HubSpot; no local changes will be made. <a className="underline text-primary" href="/app/settings?tab=connections">Open connection settings</a></p>}
        {!unusable.length ? <p>No currently unusable recipients found.</p> :
          <div className="space-y-2">{unusable.map(person => <label key={person.id} className="flex gap-3 rounded border p-3">
            {!preview.managed && <Checkbox checked={selected.includes(person.id)} onCheckedChange={checked => setSelected(old => checked ? [...old, person.id] : old.filter(i => i !== person.id))} />}
            <span><span className="block text-sm font-medium">{person.name || person.email || "Unnamed contact"}</span><span className="block">{person.email || "No email address"}</span><span className="block text-muted-foreground">{person.reasons.join("; ")}</span></span>
          </label>)}</div>}
        {mutation.isError && <p role="alert" className="text-sm text-destructive">{mutation.error.message}</p>}
        <DialogFooter><Button variant="outline" disabled={mutation.isPending} onClick={() => setOpen(false)}>Cancel</Button>
          {!preview.managed && canManage && <Button variant="destructive" disabled={!selected.length || mutation.isPending} onClick={() => mutation.mutate(selected)}>{mutation.isPending ? "Removing…" : `Confirm removal of ${selected.length} members`}</Button>}</DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
