import { useState } from "react";
import type { CampaignClassification } from "@shared/campaign-classification";
import { classificationPatchSchema } from "@shared/campaign-classification";
import type { MeetingContact } from "@shared/conference-meetings";
import type { ContactFamiliarity } from "@shared/outreach-context";
import { resolvedMessagingGroup } from "@shared/relationship-messaging-group";
import NewProspectClassification, { type NewProspectClassificationValue } from "./new-prospect-classification";
import type { MessagingGroup } from "./use-outreach-context";
import { isValidLinkedInProfileUrl } from "@shared/linkedin-outreach";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { PersonFields, joinName, splitDisplayName, type PersonFieldValues } from "@/components/contacts/PersonFields";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export interface EditableCampaignContact {
  id: string; name: string; title: string | null; companyName: string | null; email: string | null; linkedinUrl: string | null;
  /** The shared contact's own name parts (newer API responses). Falls back to splitting `name`. */
  firstName?: string | null; lastName?: string | null;
  classification?: CampaignClassification | null; meeting?: MeetingContact | null;
  messagingGroup?: MessagingGroup | null; familiarity?: ContactFamiliarity;
  messagingGroupAutomatic?: boolean; signals?: Record<string, unknown> | null;
}
export function initialContactSettings(contact: EditableCampaignContact): NewProspectClassificationValue {
  return {
    classification: {
      tags: [...contact.classification?.tags ?? []], tagsMode: "replace",
      eventRoles: [...contact.classification?.eventRoles ?? []],
      sourceDetail: contact.classification?.sourceDetail ?? "",
      meetingPriority: contact.classification?.meetingPriority ?? "normal",
      relationships: [...contact.meeting?.relationships ?? ["unknown"]],
      attendance: contact.meeting?.attendance ?? "unknown", attendanceEvidence: contact.meeting?.attendanceEvidence ?? "",
    },
    ...resolvedMessagingGroup(contact), familiarity: contact.familiarity ?? "unknown",
  };
}
/** Unlike create/import, empty reviewed settings are intentional resets, not omitted values. */
export function reviewedContactSettings(value: NewProspectClassificationValue) {
  const patch = value.classification ?? {};
  return {
    classification: classificationPatchSchema.parse({
      ...patch, tags: [...new Set((patch.tags ?? []).map(tag => tag.trim()).filter(Boolean))], tagsMode: "replace",
      eventRoles: patch.eventRoles ?? [], sourceDetail: patch.sourceDetail?.trim() ?? "",
      relationships: patch.relationships?.length ? patch.relationships : ["unknown"],
    }),
    ...(value.messagingGroupAutomatic ? {} : { messagingGroup: value.messagingGroup ?? null }),
    familiarity: value.familiarity ?? "unknown",
  };
}
/**
 * Person fields for the shared editor, preferring the contact's own
 * first/last name. Responses that include the name-part fields are used as-is
 * even when both are null (an email-only contact, whose display `name` is the
 * email address); only older responses without the fields fall back to
 * splitting the display name.
 */
export function initialPersonFields(contact: EditableCampaignContact): PersonFieldValues {
  const hasParts = contact.firstName !== undefined || contact.lastName !== undefined;
  const { firstName, lastName } = hasParts
    ? { firstName: contact.firstName ?? "", lastName: contact.lastName ?? "" }
    : splitDisplayName(contact.name);
  return {
    firstName, lastName, email: contact.email ?? "", company: contact.companyName ?? "",
    jobTitle: contact.title ?? "", linkedinUrl: contact.linkedinUrl ?? "",
  };
}

export default function ContactEditDialog({ contact, onClose, onSave, contactRecordHref }: {
  contact: EditableCampaignContact; onClose: () => void; onSave: (payload: object) => Promise<unknown>;
  /** Link to the full shared contact record in Marketing (timeline, lifecycle, HubSpot). Omit to hide. */
  contactRecordHref?: string;
}) {
  // Parent keys by tenant/user/campaign/contact. Reopening starts a fresh review.
  const [details, setDetails] = useState<PersonFieldValues>(() => initialPersonFields(contact));
  const displayName = joinName(details);
  // Same rule as Marketing's editor: a person needs a name, email or LinkedIn.
  const hasIdentity = !!(displayName || details.email.trim() || details.linkedinUrl.trim());
  const [settings, setSettings] = useState(() => initialContactSettings(contact));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
      <DialogHeader><DialogTitle>Edit contact</DialogTitle><DialogDescription>Person details are the same contact record Marketing sees, shared across campaigns and used for composing and HubSpot sync. Relationships, tags, event details, messaging group and familiarity below apply to this campaign. Save them together; nothing is sent.</DialogDescription>
        {contactRecordHref && <Link href={contactRecordHref} className="inline-flex w-fit items-center gap-1 text-xs font-medium text-primary hover:underline" data-testid="link-open-contact-record">
          Open full contact record (timeline, lifecycle, HubSpot) <ArrowRight className="h-3 w-3" />
        </Link>}
      </DialogHeader>
      <form className="space-y-4" onSubmit={async event => {
        event.preventDefault(); if (saving) return; setError("");
        if (details.linkedinUrl.trim() && !isValidLinkedInProfileUrl(details.linkedinUrl)) { setError("Enter a valid LinkedIn person profile URL or leave it blank."); return; }
        try {
          // Explicit first/last names, so the server never re-splits a display
          // name over what Marketing entered. `name` stays for older readers.
          const payload = {
            firstName: details.firstName.trim(), lastName: details.lastName.trim(), name: displayName,
            title: details.jobTitle, companyName: details.company, email: details.email, linkedinUrl: details.linkedinUrl,
            ...reviewedContactSettings(settings),
          };
          setSaving(true); await onSave(payload);
        } catch (cause) { setError(cause instanceof Error ? cause.message.replace(/^\d+:\s*/, "") : "Could not save contact. Please retry."); }
        finally { setSaving(false); }
      }}>
        <fieldset disabled={saving} className="space-y-4">
          <PersonFields value={details} onChange={setDetails} idPrefix="prospect-edit" testIdPrefix="input-edit-prospect" />
          <NewProspectClassification mode="edit" value={settings} onChange={setSettings} />
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter className="gap-2"><Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving || !hasIdentity} data-testid="button-save-prospect-edit">{saving ? "Saving…" : "Save changes"}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
