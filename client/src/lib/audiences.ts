/**
 * Audiences & Consent: who you can email and what they agreed to, in one
 * place. "Audiences" holds rule-based, static and HubSpot-mirrored audiences
 * (and older recipient lists); "Subscriptions" holds the preference types
 * recipients opt in and out of, with their HubSpot mapping; "Suppressions"
 * lists addresses that never receive marketing email. These were split
 * across Contacts, Email Sends, an unlinked Subscription Types page and
 * Settings; their old URLs redirect here.
 */
export const AUDIENCES_PATH = "/app/marketing/audiences";

export const AUDIENCE_TABS = ["audiences", "subscriptions", "suppressions"] as const;
export type AudienceTab = (typeof AUDIENCE_TABS)[number];

export function isAudienceTab(value: string | null | undefined): value is AudienceTab {
  return !!value && (AUDIENCE_TABS as readonly string[]).includes(value);
}

/** Canonical URL for an Audiences & Consent tab ("audiences" is the default). */
export function audiencesHref(tab: AudienceTab = "audiences", params: Record<string, string> = {}): string {
  const query = new URLSearchParams(tab === "audiences" ? {} : { tab });
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const qs = query.toString();
  return qs ? `${AUDIENCES_PATH}?${qs}` : AUDIENCES_PATH;
}
