import { Linkedin, Mail } from "lucide-react";
import { isValidLinkedInProfileUrl } from "@shared/linkedin-outreach";

/** The contact details a person needs before Orbit can reach them on each channel. */
export interface ReachablePerson {
  email?: string | null;
  linkedinUrl?: string | null;
}

export function missingReach(p: ReachablePerson) {
  return {
    email: !p.email?.trim(),
    linkedin: !isValidLinkedInProfileUrl(p.linkedinUrl),
  };
}

/** True when the person has no address for the given channel. */
export function lacksChannel(p: ReachablePerson, channel: "email" | "linkedin") {
  return missingReach(p)[channel];
}

/**
 * Small amber markers shown on a contact row when the email address or
 * LinkedIn profile is missing, so gaps are visible before drafting.
 * Only channels the campaign uses are checked.
 */
export function MissingReachBadges({ person, channels, testId }: { person: ReachablePerson; channels: string[]; testId?: string }) {
  const missing = missingReach(person);
  const showEmail = channels.includes("email") && missing.email;
  const showLinkedIn = channels.includes("linkedin") && missing.linkedin;
  if (!showEmail && !showLinkedIn) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-testid={testId}>
      {showEmail && <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400" title="No email address on file">
        <Mail className="h-3 w-3" aria-hidden />No email
      </span>}
      {showLinkedIn && <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400" title="No LinkedIn profile on file">
        <Linkedin className="h-3 w-3" aria-hidden />No LinkedIn
      </span>}
    </span>
  );
}

/** "VP Marketing · Acme" style line from whatever is known. */
export function roleLine(p: { title?: string | null; companyName?: string | null } | undefined | null) {
  if (!p) return "";
  return [p.title?.trim(), p.companyName?.trim()].filter(Boolean).join(" · ");
}
