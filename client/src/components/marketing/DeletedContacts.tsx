import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, Building2, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useUser } from "@/lib/userContext";
import { contactManagementQueryPrefixes, contactManagementRequest, getContactManagementScope } from "@/lib/contact-management-request";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";

interface DeletedContact {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  deletedAt: string;
}

interface DeletedContactsResponse {
  contacts: DeletedContact[];
  total: number;
  page: number;
  pageSize: number;
}

function restoreConfirmationName(contact: DeletedContact) {
  return [contact.firstName, contact.lastName].filter(Boolean).join(" ") || contact.email || contact.id;
}

export default function DeletedContacts() {
  const scope = useSyncExternalStore(subscribeTabContext, getContactManagementScope);
  return <DeletedContactsForScope key={scope} scope={scope} />;
}

function DeletedContactsForScope({ scope }: { scope: string }) {
  const { user } = useUser();
  const isAdmin = ["Domain Admin", "Global Admin"].includes(user?.role ?? "");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<DeletedContact | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const pendingGuard = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const contactsQuery = useQuery<DeletedContactsResponse>({
    queryKey: ["/api/marketing-contacts/deleted", scope, page, query],
    enabled: isAdmin,
    queryFn: () => contactManagementRequest(scope, `/api/marketing-contacts/deleted?page=${page}&q=${encodeURIComponent(query)}`),
  });

  const restoreMutation = useMutation({
    mutationFn: (contact: DeletedContact) => {
      if (getContactManagementScope() !== scope) throw new Error("Workspace changed. This action was cancelled.");
      return contactManagementRequest(scope, `/api/marketing-contacts/${encodeURIComponent(contact.id)}/restore`, "POST", {
        confirmName: restoreConfirmationName(contact),
      });
    },
    onSuccess: async () => {
      if (getContactManagementScope() !== scope) return;
      for (const prefix of contactManagementQueryPrefixes) {
        await queryClient.invalidateQueries({ queryKey: [prefix] });
      }
      if (getContactManagementScope() !== scope) return;
      pendingGuard.current = false;
      setSuccessMessage("Contact restored. Its delivery hold remains in place.");
      setSelected(null);
      setConfirmation("");
    },
    onError: () => {
      if (getContactManagementScope() === scope) pendingGuard.current = false;
    },
  });

  if (!isAdmin) {
    return <p className="rounded-md border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">Deleted contacts are available to Domain Admins and Global Admins only.</p>;
  }

  const result = contactsQuery.data;
  const totalPages = Math.max(1, Math.ceil((result?.total ?? 0) / 25));
  const nameToConfirm = selected ? restoreConfirmationName(selected) : "";
  const conflict = restoreMutation.error?.message ?? "";
  const isConflict = /conflict|already restored|no longer deleted|not found/i.test(conflict);

  return (
    <section className="space-y-4" aria-label="Deleted contacts">
      {successMessage && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{successMessage}</p>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Deleted contacts</h2>
          <p className="text-sm text-muted-foreground">Restore a contact record without reactivating its outreach or permissions.</p>
        </div>
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search deleted contacts" className="pl-9" placeholder="Search name, email, company…" value={search} onChange={event => setSearch(event.target.value)} />
        </div>
      </div>

      {contactsQuery.isLoading ? (
        <div className="space-y-2" aria-label="Loading deleted contacts">
          {[0, 1, 2].map(row => <div key={row} className="h-[68px] animate-pulse rounded-md border bg-muted/40" />)}
        </div>
      ) : contactsQuery.isError ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <p>Could not load deleted contacts. {contactsQuery.error.message}</p>
          <Button className="mt-2" size="sm" variant="outline" onClick={() => contactsQuery.refetch()}>Retry</Button>
        </div>
      ) : !result?.contacts.length ? (
        <div className="rounded-md border border-dashed bg-muted/20 px-5 py-10 text-center">
          <ArchiveRestore className="mx-auto mb-2 h-5 w-5 text-muted-foreground" />
          <p className="text-sm font-medium">{query ? "No matching deleted contacts" : "No deleted contacts"}</p>
          <p className="mt-1 text-xs text-muted-foreground">{query ? "Try a different name, email, or company." : "Deleted contact records will appear here."}</p>
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-md border">
            <div className="hidden grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-4 border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground sm:grid">
              <span>Contact</span><span>Company</span><span>Deleted</span><span className="text-right">Action</span>
            </div>
            <div className="divide-y">
              {result.contacts.map(contact => {
                const displayName = [contact.firstName, contact.lastName].filter(Boolean).join(" ") || contact.email || contact.id;
                return <article key={contact.id} className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{displayName}</p>
                    {contact.email && <p className="truncate text-xs text-muted-foreground">{contact.email}</p>}
                  </div>
                  <p className="flex items-center gap-1.5 truncate text-sm text-muted-foreground">{contact.company && <Building2 className="h-3.5 w-3.5 shrink-0" />}{contact.company || "—"}</p>
                  <p className="text-xs text-muted-foreground sm:text-sm">{contact.deletedAt ? new Date(contact.deletedAt).toLocaleDateString() : "—"}</p>
                  <Button className="w-full sm:w-auto" size="sm" variant="outline" onClick={() => { setSelected(contact); setConfirmation(""); restoreMutation.reset(); }}>
                    <ArchiveRestore className="mr-1.5 h-3.5 w-3.5" /> Restore
                  </Button>
                </article>;
              })}
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">{result.total} deleted contact{result.total === 1 ? "" : "s"} · Page {result.page} of {totalPages}</p>
            <div className="flex items-center gap-2 self-end sm:self-auto">
              <Button size="sm" variant="outline" aria-label="Previous page" disabled={page <= 1 || contactsQuery.isFetching} onClick={() => setPage(value => Math.max(1, value - 1))}><ChevronLeft className="h-4 w-4" /> Previous</Button>
              <Button size="sm" variant="outline" aria-label="Next page" disabled={page >= totalPages || contactsQuery.isFetching} onClick={() => setPage(value => value + 1)}>Next <ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        </>
      )}

      <Dialog open={!!selected} onOpenChange={open => { if (!open && !restoreMutation.isPending) { setSelected(null); setConfirmation(""); restoreMutation.reset(); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore “{nameToConfirm}”?</DialogTitle>
            <DialogDescription>
              This restores the same contact identity and retained history. It does not restore audiences, unsent outreach, consent, or delivery eligibility. The contact will remain held from delivery.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="restore-contact-confirmation" className="text-sm font-medium">Type <span className="font-semibold">{nameToConfirm}</span> to confirm</label>
            <Input id="restore-contact-confirmation" autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} />
          </div>
          {restoreMutation.isError && <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{conflict || "Could not restore this contact. Please retry."}</p>
            {isConflict && <Button size="sm" variant="outline" onClick={() => {
              setSelected(null); setConfirmation(""); restoreMutation.reset(); contactsQuery.refetch();
            }}>Refresh deleted contacts</Button>}
          </div>}
          <DialogFooter>
            <Button variant="outline" disabled={restoreMutation.isPending} onClick={() => { setSelected(null); setConfirmation(""); restoreMutation.reset(); }}>Cancel</Button>
            <Button disabled={confirmation !== nameToConfirm || restoreMutation.isPending} onClick={() => {
              if (!selected || pendingGuard.current || confirmation !== nameToConfirm) return;
              pendingGuard.current = true;
              restoreMutation.mutate(selected);
            }}>{restoreMutation.isPending ? "Restoring…" : "Restore contact"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
