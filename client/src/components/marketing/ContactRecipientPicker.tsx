import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTabContextSnapshot, getTabMarketId, getTabTenantId, subscribeTabContext } from "@/lib/tabContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Search, X } from "lucide-react";
import type { MarketingContact as StoredMarketingContact } from "@shared/schema";
import { normalizeRecipientEmail, uniqueRecipientEmails } from "@/lib/email-recipients";

export interface MarketingContact extends Pick<StoredMarketingContact, "id" | "email"> {
  firstName?: string | null;
  lastName?: string | null;
  name?: string | null;
  company?: string | null;
}

interface ContactsResponse {
  data: MarketingContact[];
  pagination?: { page?: number; pageCount?: number; totalPages?: number; total?: number; hasNextPage?: boolean };
}

interface ContactRecipientPickerProps {
  selectedIds: string[];
  onSelectedIdsChange: (ids: string[]) => void;
  mode: "campaign" | "test";
  typedEmails?: string[];
  onTypedEmailsChange?: (emails: string[]) => void;
  onSelectedContactsChange?: (contacts: MarketingContact[]) => void;
  selfEmail?: string | null;
  className?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseRecipientEmails(input: string): { emails: string[]; invalid: string[] } {
  const tokens = input.split(/[,\s;]+/).map(value => value.trim().toLowerCase()).filter(Boolean);
  const emails = [...new Set(tokens.filter(value => EMAIL_RE.test(value)))];
  const invalid = [...new Set(tokens.filter(value => !EMAIL_RE.test(value)))];
  return { emails, invalid };
}

export default function ContactRecipientPicker({
  selectedIds,
  onSelectedIdsChange,
  mode,
  typedEmails = [],
  onTypedEmailsChange,
  onSelectedContactsChange,
  selfEmail: selfEmailProp,
  className = "",
}: ContactRecipientPickerProps) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [emailDraft, setEmailDraft] = useState("");
  const [selectedRecords, setSelectedRecords] = useState<MarketingContact[]>([]);
  const selectedRecordsRef = useRef<MarketingContact[]>([]);
  const [context, setContext] = useState(getTabContextSnapshot());
  const marketId = getTabMarketId();
  const tenantId = getTabTenantId();

  useEffect(() => subscribeTabContext(() => {
    const next = getTabContextSnapshot();
    if (next !== context) {
      setContext(next);
      setPage(1);
      setSearch("");
      onSelectedIdsChange([]);
      onTypedEmailsChange?.([]);
      selectedRecordsRef.current = [];
      setSelectedRecords([]);
      onSelectedContactsChange?.([]);
    }
  }), [context, onSelectedIdsChange, onTypedEmailsChange]);

  useEffect(() => setPage(1), [search]);
  const query = useQuery<ContactsResponse>({
    queryKey: ["/api/marketing-contacts", tenantId, marketId, search, page, 25],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), pageSize: "25" });
      if (search.trim()) params.set("q", search.trim());
      const response = await fetch(`/api/marketing-contacts?${params}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load contacts.");
      return response.json();
    },
  });
  const contacts = query.data?.data ?? [];
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const pageCount = query.data?.pagination?.totalPages ?? query.data?.pagination?.pageCount ?? 1;
  const hasNextPage = query.data?.pagination?.hasNextPage ?? page < pageCount;

  // Refresh selected rows from loaded results, but retain other search pages.
  // A cleared/changed email must not remain in the parent's test-send payload.
  useEffect(() => {
    const loaded = new Map(contacts.map(contact => [contact.id, contact]));
    const retained = new Map(selectedRecordsRef.current.map(contact => [contact.id, contact]));
    const nextIds = selectedIds.filter(id => !loaded.has(id) || normalizeRecipientEmail(loaded.get(id)?.email));
    const nextRecords = nextIds.flatMap(id => {
      const contact = loaded.get(id) ?? retained.get(id);
      return contact && normalizeRecipientEmail(contact.email) ? [contact] : [];
    });
    if (JSON.stringify(nextRecords) !== JSON.stringify(selectedRecordsRef.current)) {
      selectedRecordsRef.current = nextRecords;
      setSelectedRecords(nextRecords);
      onSelectedContactsChange?.(nextRecords);
    }
    if (nextIds.length !== selectedIds.length) onSelectedIdsChange(nextIds);
  }, [contacts, selectedIds, onSelectedIdsChange, onSelectedContactsChange]);

  const toggleContact = (id: string, checked: boolean) => {
    const contact = contacts.find(item => item.id === id);
    if (checked && (!contact || !normalizeRecipientEmail(contact.email))) return;
    const nextIds = checked ? [...new Set([...selectedIds, id])] : selectedIds.filter(item => item !== id);
    const priorRecords = selectedRecordsRef.current.filter(item => selectedSet.has(item.id) && normalizeRecipientEmail(item.email));
    const nextRecords = checked
      ? contact ? [...priorRecords.filter(item => item.id !== id), contact] : priorRecords
      : priorRecords.filter(item => nextIds.includes(item.id));
    if (checked && (mode === "test"
      ? uniqueRecipientEmails([...typedEmails, ...nextRecords.map(item => item.email)]).length > 10
      : nextIds.length > 500)) return;
    selectedRecordsRef.current = nextRecords.filter(item => nextIds.includes(item.id));
    setSelectedRecords(selectedRecordsRef.current);
    onSelectedIdsChange(nextIds);
    onSelectedContactsChange?.(selectedRecordsRef.current);
  };
  const addTypedEmails = () => {
    const parsed = parseRecipientEmails(emailDraft);
    const allRecipients = uniqueRecipientEmails([...typedEmails, ...selectedRecordsRef.current.map(item => item.email), ...parsed.emails]);
    if (!parsed.emails.length || parsed.invalid.length || allRecipients.length > 10) return;
    onTypedEmailsChange?.(uniqueRecipientEmails([...typedEmails, ...parsed.emails]));
    setEmailDraft("");
  };
  const parsedDraft = parseRecipientEmails(emailDraft);
  const invalidDraft = parsedDraft.invalid.length > 0;
  const recipientEmails = uniqueRecipientEmails([...typedEmails, ...selectedRecords.filter(item => selectedSet.has(item.id)).map(item => item.email)]);
  const recipientCount = recipientEmails.length;
  const emailLimit = uniqueRecipientEmails([...recipientEmails, ...parsedDraft.emails]).length > 10;
  const selfEmail = normalizeRecipientEmail(selfEmailProp);
  const canAddSelf = mode === "test" && !!selfEmail && !recipientEmails.includes(selfEmail) && recipientCount < 10;
  const searchedEmail = mode === "test" && EMAIL_RE.test(search.trim().toLowerCase()) ? search.trim().toLowerCase() : null;
  const canAddSearchedEmail = !!searchedEmail && !recipientEmails.includes(searchedEmail) && recipientCount < 10;
  const addDirectTestEmail = (email: string) => {
    const next = uniqueRecipientEmails([...typedEmails, email]);
    if (uniqueRecipientEmails([...next, ...selectedRecordsRef.current.map(item => item.email)]).length > 10) return;
    onTypedEmailsChange?.(next);
  };

  return (
    <section className={`space-y-3 ${className}`} aria-label="Choose email recipients">
      <div className="rounded-md border border-border/80 bg-muted/25 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">{mode === "campaign" ? "Campaign audience" : "Test recipients"}</p>
          {canAddSelf && selfEmail && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => addDirectTestEmail(selfEmail)}
              data-testid="button-add-self-test-recipient"
            >
              Add myself ({selfEmail})
            </Button>
          )}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {mode === "campaign"
            ? "Choose tenant contacts. They will be saved as a static audience and sent through the campaign audience path."
            : "Send a test only to the selected contacts and/or typed addresses. Test recipients never become a campaign audience."}
        </p>
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Search contacts" placeholder="Search tenant contacts by name or email" className="pl-9" value={search} onChange={event => setSearch(event.target.value)} />
      </div>
      {query.isLoading ? (
        <div className="space-y-2" aria-label="Loading contacts">{[0, 1, 2].map(i => <div key={i} className="h-12 rounded-md bg-muted/60 animate-pulse" />)}</div>
      ) : query.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-3">
            <span>{query.error instanceof Error ? query.error.message : "Contact search failed."}</span>
            <Button size="sm" variant="outline" onClick={() => query.refetch()}>Retry</Button>
          </AlertDescription>
        </Alert>
      ) : contacts.length === 0 ? (
        <div className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground space-y-2">
          <p>{search ? "No tenant contacts match this search." : "No contacts are available in this tenant."}</p>
          {canAddSearchedEmail && searchedEmail && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => { addDirectTestEmail(searchedEmail); setSearch(""); }}
              data-testid="button-add-searched-test-email"
            >
              Add {searchedEmail} as test recipient
            </Button>
          )}
        </div>
      ) : (
        <div className="divide-y rounded-md border">
          {contacts.map(contact => {
            const email = normalizeRecipientEmail(contact.email);
            const displayName = contact.name || [contact.firstName, contact.lastName].filter(Boolean).join(" ") || email || "Unnamed contact";
            return (
              <label key={contact.id} className={`flex items-center gap-3 px-3 py-2.5 ${email ? "cursor-pointer hover:bg-muted/40" : "cursor-not-allowed"}`}>
                <Checkbox checked={!!email && selectedSet.has(contact.id)} disabled={!email || (!selectedSet.has(contact.id) && (mode === "test"
                  ? uniqueRecipientEmails([...recipientEmails, email]).length > 10
                  : selectedIds.length >= 500))} onCheckedChange={value => toggleContact(contact.id, value === true)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{displayName}</span>
                  <span className="block truncate font-mono text-xs text-muted-foreground">{email || (contact.email?.trim() ? "Invalid email address — cannot receive email" : "No email address — cannot receive email")}</span>
                </span>
                {contact.company && <span className="hidden max-w-36 truncate text-xs text-muted-foreground sm:block">{contact.company}</span>}
              </label>
            );
          })}
        </div>
      )}
      {selectedIds.length > 0 && (
        <div className="space-y-2 rounded-md border bg-muted/20 p-3">
          <div className="flex items-center justify-between gap-2"><p className="text-xs font-medium">Selected contacts</p><span className="text-xs text-muted-foreground">{mode === "test" ? `${recipientCount}/10 total test recipients` : `${selectedIds.length}/500`}</span></div>
          <div className="max-h-36 space-y-1 overflow-y-auto">
            {selectedRecords.filter(contact => selectedSet.has(contact.id)).map(contact => <div key={contact.id} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate font-mono">{contact.email}</span>
              <button type="button" aria-label={`Remove ${contact.email}`} className="text-muted-foreground hover:text-foreground" onClick={() => toggleContact(contact.id, false)}><X className="h-3.5 w-3.5" /></button>
            </div>)}
            {selectedRecords.filter(contact => selectedSet.has(contact.id)).length < selectedIds.length && <p className="text-xs text-muted-foreground">Some selected contacts are outside the loaded search pages.</p>}
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          {selectedIds.length} contact{selectedIds.length === 1 ? "" : "s"} selected
          {query.data?.pagination?.total !== undefined ? ` · ${query.data.pagination.total.toLocaleString()} in tenant` : ""}
        </span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage(value => Math.max(1, value - 1))}>Previous</Button>
          <Button size="sm" variant="outline" disabled={!hasNextPage || query.isFetching} onClick={() => setPage(value => value + 1)}>Next</Button>
        </div>
      </div>
      {mode === "test" && (
        <div className="space-y-2 border-t pt-3">
          <label className="text-sm font-medium" htmlFor="test-recipient-addresses">Additional test addresses</label>
          <p className="text-xs text-muted-foreground">Optional; up to 10 total test recipients, including selected contacts. Separate with commas, spaces, or new lines.</p>
          <div className="flex gap-2">
            <Input id="test-recipient-addresses" value={emailDraft} onChange={event => setEmailDraft(event.target.value)} placeholder="reviewer@example.com" onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addTypedEmails(); } }} />
            <Button type="button" variant="outline" onClick={addTypedEmails} disabled={!emailDraft.trim() || invalidDraft || emailLimit}>Add</Button>
          </div>
          {invalidDraft && <p className="text-xs text-destructive">Check address format: {parsedDraft.invalid.join(", ")}</p>}
          {emailLimit && <p className="text-xs text-destructive">A test can include at most 10 total recipients.</p>}
          {typedEmails.length > 0 && <div className="flex flex-wrap gap-1.5">{typedEmails.map(email => (
            <Badge key={email} variant="secondary" className="gap-1 font-mono text-xs">{email}<button type="button" aria-label={`Remove ${email}`} onClick={() => onTypedEmailsChange?.(typedEmails.filter(value => value !== email))}><X className="h-3 w-3" /></button></Badge>
          ))}</div>}
          <p className="text-xs text-muted-foreground">{recipientCount}/10 total test recipients</p>
        </div>
      )}
    </section>
  );
}
