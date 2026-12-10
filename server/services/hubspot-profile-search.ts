/**
 * Build a HubSpot CRM contact search from job titles and places taken from a
 * plain-language prospect request. Pure helpers, kept separate for tests.
 *
 * HubSpot limits: 5 filter groups (OR'd), 6 filters per group (AND'd),
 * 18 filters total. Each title becomes one group whose significant words must
 * all appear in the contact's job title.
 */

const STOP_WORDS = new Set(["of", "and", "the", "for", "at", "in", "to", "a", "an", "&", "or"]);

export function titleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .split(/[^a-z0-9+]+/i)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .slice(0, 3);
}

export function buildTitleFilterGroups(roles: string[]) {
  const groups: { filters: { propertyName: string; operator: string; value: string }[] }[] = [];
  const seen = new Set<string>();
  for (const role of roles) {
    const tokens = titleTokens(role);
    const key = tokens.join(" ");
    if (!tokens.length || seen.has(key)) continue;
    seen.add(key);
    groups.push({ filters: tokens.map((value) => ({ propertyName: "jobtitle", operator: "CONTAINS_TOKEN", value })) });
    if (groups.length >= 5) break;
  }
  return groups;
}

const US_STATES: Record<string, string> = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut",
  de: "delaware", dc: "district of columbia", fl: "florida", ga: "georgia", hi: "hawaii", id: "idaho", il: "illinois",
  in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland",
  ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri", mt: "montana",
  ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey", nm: "new mexico", ny: "new york",
  nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma", or: "oregon", pa: "pennsylvania",
  ri: "rhode island", sc: "south carolina", sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah",
  vt: "vermont", va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming",
};

function placeTerms(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\b(area|metro|region|greater|city)\b/g, " ")
    .split(/[,/]| - /)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .flatMap((part) => (US_STATES[part] ? [part, US_STATES[part]] : [part]));
}

/**
 * "match" when the contact's city/state overlaps a requested place, "unknown"
 * when HubSpot has no location for them, otherwise "other".
 */
export function locationMatch(
  contact: { city?: string | null; state?: string | null },
  geographies: string[],
): "match" | "unknown" | "other" {
  if (!geographies.length) return "match";
  const parts = [contact.city, contact.state].filter((v): v is string => !!v && !!v.trim());
  if (!parts.length) return "unknown";
  const contactTerms = new Set(parts.flatMap(placeTerms));
  const wanted = geographies.flatMap(placeTerms);
  return wanted.some((term) => contactTerms.has(term)) ? "match" : "other";
}
