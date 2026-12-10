/**
 * Details Orbit can read out of an uploaded campaign brief. Every value comes
 * with the passage of the brief it was taken from, so the user can confirm
 * it before it fills in any campaign form. Nothing is saved by extraction.
 */

export type CampaignBriefFieldKind = "text" | "list" | "date";

export const CAMPAIGN_BRIEF_FIELDS = {
  name: { label: "Campaign name", kind: "text", hint: "The campaign's name or working title." },
  goal: { label: "Goal", kind: "text", hint: "The outcome the campaign is meant to achieve (e.g. 20 meetings, 500 signups)." },
  objective: { label: "Objective / summary", kind: "text", hint: "What the campaign is about and why it is running, in a sentence or two." },
  message: { label: "Key message / offer", kind: "text", hint: "The core message, offer or value proposition." },
  audience: { label: "Audience", kind: "text", hint: "Who the campaign is aimed at, as described in the brief." },
  targetRoles: { label: "Target roles", kind: "list", hint: "Job titles or roles to reach (one per item)." },
  industries: { label: "Industries", kind: "list", hint: "Industries or verticals to target." },
  geographies: { label: "Locations", kind: "list", hint: "Regions, countries or cities to target." },
  companySize: { label: "Company size / segment", kind: "text", hint: "Company size, revenue band or segment." },
  themes: { label: "Themes / topics", kind: "list", hint: "Content themes, topics or talking points." },
  callToAction: { label: "Call to action", kind: "text", hint: "What the audience is asked to do." },
  channels: { label: "Channels", kind: "list", hint: "Channels named in the brief (email, LinkedIn, events, ...)." },
  eventName: { label: "Event", kind: "text", hint: "The event, conference or launch the campaign is tied to." },
  eventDate: { label: "Event / launch date", kind: "date", hint: "Date of the event or launch." },
  startDate: { label: "Start date", kind: "date", hint: "When the campaign starts." },
  endDate: { label: "End date", kind: "date", hint: "When the campaign ends." },
  notes: { label: "Other requirements", kind: "text", hint: "Other must-haves from the brief: constraints, budget, tone, mandatory content." },
} as const satisfies Record<string, { label: string; kind: CampaignBriefFieldKind; hint: string }>;

export type CampaignBriefFieldKey = keyof typeof CAMPAIGN_BRIEF_FIELDS;
export const CAMPAIGN_BRIEF_FIELD_KEYS = Object.keys(CAMPAIGN_BRIEF_FIELDS) as CampaignBriefFieldKey[];

export interface ExtractedBriefField {
  /** Text/date fields are strings (dates as YYYY-MM-DD); list fields are string arrays. */
  value: string | string[];
  /** The passage of the brief the value was taken from. */
  evidence: string;
}

export type ExtractedCampaignBrief = Partial<Record<CampaignBriefFieldKey, ExtractedBriefField>>;

export interface CampaignBriefExtractResponse {
  fields: ExtractedCampaignBrief;
  /** True when the document was longer than Orbit reads and the end was not considered. */
  truncated: boolean;
  /** Fields the AI proposed but Orbit dropped because the brief didn't support them. */
  dropped: number;
  fileName?: string;
}

export const CAMPAIGN_BRIEF_MAX_BYTES = 10 * 1024 * 1024;
export const CAMPAIGN_BRIEF_FILE_TYPES = ["pdf", "docx", "txt", "md"] as const;
