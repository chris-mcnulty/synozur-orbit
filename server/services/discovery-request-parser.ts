/**
 * Plain-language prospect requests ("private equity portfolio operations
 * leaders in the New York area") → structured search criteria.
 *
 * The parsed criteria drive ONE discovery search. They never change the
 * campaign's saved targeting. The AI only splits the sentence into fields;
 * it must not add roles, industries or places the seller did not ask for
 * (the separate intent-expansion pass handles synonyms and nearby areas).
 */
import { completeForFeature } from "./ai-provider";
import { AI_FEATURES } from "@shared/schema";
import type { IcpCriteria } from "./prospector-core";

export interface ParsedProspectRequest {
  roles: string[];
  industries: string[];
  geographies: string[];
  segments: string[];
  /** A single named employer, only when the seller explicitly named one. */
  company: string | null;
}

export class ProspectRequestError extends Error {
  status = 422;
}

const SYSTEM_PROMPT = `You turn a salesperson's plain-language description of who they want to reach into search filters for a B2B contact database (Apollo, HubSpot).
Return ONLY a JSON object with these keys:
- "roles": array of short, real job titles people actually hold (e.g. "Operating Partner", "VP Portfolio Operations"). Split combined phrases into separate titles. Max 8.
- "industries": array of industry labels (e.g. "Private Equity", "Venture Capital"). Max 4.
- "geographies": array of places as written or their standard form (e.g. "New York, NY"). Max 4.
- "segments": array of company-size or type labels only if stated (e.g. "mid-market", "$1B+ AUM"). Max 3.
- "company": a single company name or domain ONLY if the person explicitly named one employer, otherwise null.
Rules: use only what the description says or directly implies. Do not invent extra places, industries or seniority. Use [] for anything not mentioned.`;

function cleanList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const text = item.replace(/\s+/g, " ").trim().slice(0, 120);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

/** Validate the model's JSON. Exported for tests. */
export function normalizeParsedRequest(raw: unknown): ParsedProspectRequest {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const company = typeof obj.company === "string" ? obj.company.trim().slice(0, 200) : "";
  return {
    roles: cleanList(obj.roles, 8),
    industries: cleanList(obj.industries, 4),
    geographies: cleanList(obj.geographies, 4),
    segments: cleanList(obj.segments, 3),
    company: company && company.toLowerCase() !== "null" ? company : null,
  };
}

/** Pull the first JSON object out of a model response. Exported for tests. */
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new ProspectRequestError("Orbit couldn't understand that description. Try naming a job title and a place or industry.");
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new ProspectRequestError("Orbit couldn't understand that description. Try naming a job title and a place or industry.");
  }
}

export function parsedRequestToCriteria(parsed: ParsedProspectRequest): IcpCriteria {
  return {
    roles: parsed.roles,
    industries: parsed.industries,
    geographies: parsed.geographies,
    segments: parsed.segments,
    namedAccounts: parsed.company ? [parsed.company] : [],
  };
}

export async function parseProspectRequest(tenantDomain: string, request: string): Promise<ParsedProspectRequest> {
  const text = request.trim();
  if (text.length < 3) throw new ProspectRequestError("Describe who you're looking for.");
  const result = await completeForFeature(
    AI_FEATURES.PROSPECT_RESEARCH,
    `Description: """${text.slice(0, 500)}"""`,
    { systemPrompt: SYSTEM_PROMPT, maxTokens: 600, temperature: 0, tenantDomain },
  );
  const parsed = normalizeParsedRequest(extractJsonObject(result.text));
  if (!parsed.roles.length && !parsed.industries.length && !parsed.company) {
    throw new ProspectRequestError("Add a job title, industry or company so Orbit knows who to search for.");
  }
  return parsed;
}
