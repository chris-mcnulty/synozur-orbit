import { z } from "zod";

export const CONTACT_IMPORT_FIELDS = [
  { key: "email", label: "Email", aliases: ["email", "email1", "emailaddress"] },
  { key: "firstName", label: "First name", aliases: ["firstname", "first"] },
  { key: "lastName", label: "Last name", aliases: ["lastname", "last"] },
  { key: "company", label: "Company", aliases: ["company", "companyname", "organization"] },
  { key: "jobTitle", label: "Job title", aliases: ["jobtitle", "title", "role"] },
  { key: "linkedinUrl", label: "LinkedIn profile", aliases: ["linkedin", "linkedinurl", "linkedinprofile"] },
  { key: "lifecycleStage", label: "Lifecycle stage", aliases: ["lifecyclestage", "lifecycle"] },
  { key: "subscription", label: "Source email subscription", aliases: ["emailsubscriberstatus", "subscriptionstatus"] },
  { key: "validationStatus", label: "ZeroBounce status", aliases: ["zbstatus"] },
  { key: "validationSubstatus", label: "ZeroBounce substatus", aliases: ["zbsubstatus"] },
  { key: "validationDate", label: "Validation date", aliases: ["zbvalidationtimestamp"] },
  { key: "activity", label: "Source last activity", aliases: ["lastactivity"] },
  { key: "activityDate", label: "Source activity date", aliases: ["lastactivitydate(utc+0)"] },
] as const;
export type ContactImportField = typeof CONTACT_IMPORT_FIELDS[number]["key"];
export type ContactImportMapping = Record<ContactImportField, string>;
export const compactImportHeader = (s: string) => s.replace(/^\uFEFF/, "").toLowerCase().replace(/[\s_-]/g, "");
export function initialContactImportMapping(headers: string[]): ContactImportMapping {
  return Object.fromEntries(CONTACT_IMPORT_FIELDS.map(f => [
    f.key, headers.find(h => (f.aliases as readonly string[]).includes(compactImportHeader(h))) ?? "",
  ])) as ContactImportMapping;
}
export const contactImportRequest = z.object({
  rows: z.array(z.record(z.string().max(20000))).min(1).max(1000),
  mapping: z.record(z.string().max(200)).default({}),
  previewToken: z.string().max(2000).optional(),
});
export type ContactImportInput = z.infer<typeof contactImportRequest>;
export interface ImportDecision {
  row: number;
  identity: Record<"email" | "firstName" | "lastName" | "company" | "jobTitle" | "linkedinUrl" | "lifecycleStage", string>;
  evidence: Record<string, string>;
  subscription: "subscribed" | "unsubscribed" | "never_subscribed" | "unknown" | "not_provided";
  bucket: string;
  holds: string[];
  unsubscribe: boolean;
  eligibility: string;
  error?: string;
}
const identityKeys = ["email", "firstName", "lastName", "company", "jobTitle", "linkedinUrl", "lifecycleStage"] as const;
const protectionKeys = ["subscription", "validationStatus", "validationSubstatus", "validationDate", "activity", "activityDate"] as const;
export function classifyContactImport(input: ContactImportInput): ImportDecision[] {
  return input.rows.map((raw, index) => {
    const auto = initialContactImportMapping(Object.keys(raw));
    const read = (key: ContactImportField) => {
      // Recognized Wix protection columns cannot be ignored or remapped away.
      const column = (protectionKeys as readonly string[]).includes(key) && auto[key] ? auto[key] : input.mapping[key];
      return column ? (raw[column] ?? "").trim() : "";
    };
    const identity = Object.fromEntries(identityKeys.map(k => [k, read(k)])) as ImportDecision["identity"];
    identity.email = identity.email.toLowerCase();
    identity.linkedinUrl = identity.linkedinUrl.replace(/\/+$/, "");
    const evidence = Object.fromEntries(protectionKeys.map(k => [k, read(k)]));
    for (const [key, value] of Object.entries(raw)) {
      if (/^ZB_/i.test(key) || CONTACT_IMPORT_FIELDS.some(f => (protectionKeys as readonly string[]).includes(f.key)
        && (f.aliases as readonly string[]).includes(compactImportHeader(key)))) evidence[key] = value;
    }
    const sub = evidence.subscription.toLowerCase();
    const wix = !!auto.subscription || !!auto.validationStatus || !!input.mapping.subscription;
    const subscription: ImportDecision["subscription"] = sub === "subscribed" ? "subscribed"
      : sub === "unsubscribed" ? "unsubscribed" : sub === "never subscribed" ? "never_subscribed"
      : wix ? "unknown" : "not_provided";
    const status = evidence.validationStatus.toLowerCase().replace(/_/g, "-");
    const detail = evidence.validationSubstatus.toLowerCase();
    const holds: string[] = [];
    let additionalUnsubscribe = false;
    for (const key of protectionKeys) {
      const field = CONTACT_IMPORT_FIELDS.find(f=>f.key===key)!;
      const columns = Object.keys(raw).filter(h=>(field.aliases as readonly string[]).includes(compactImportHeader(h)));
      if (input.mapping[key] && !columns.includes(input.mapping[key])) columns.push(input.mapping[key]);
      const values = columns.map(h=>(raw[h] ?? "").trim().toLowerCase());
      if (new Set(values).size > 1) holds.push("conflicting_protection_columns");
      if (key === "subscription" && values.includes("unsubscribed")) additionalUnsubscribe = true;
    }
    if (subscription === "never_subscribed") holds.push("no_affirmative_permission");
    if (subscription === "unknown") holds.push("subscription_review");
    if (["abuse", "spamtrap", "catch-all", "invalid", "unknown"].includes(status)) holds.push(status);
    if (["global_suppression", "role_based"].includes(detail)) holds.push(detail);
    if ((status && !["valid", "abuse", "spamtrap", "catch-all", "invalid", "unknown", "do-not-mail"].includes(status))
      || (status === "do-not-mail" && !["global_suppression", "role_based"].includes(detail))
      || (detail && !["global_suppression", "role_based", "alias_address", "alternate"].includes(detail))
      || (detail && !status)
      || (evidence.validationDate && !status)
      || (status === "valid" && ["global_suppression", "role_based"].includes(detail))) holds.push("validation_review");
    if (evidence.validationDate && (!/^\d{4}-\d{2}-\d{2}$/.test(evidence.validationDate)
      || !Number.isFinite(Date.parse(evidence.validationDate))
      || new Date(evidence.validationDate).toISOString().slice(0,10) !== evidence.validationDate)) holds.push("validation_date_review");
    if (status && !evidence.validationDate) holds.push("validation_date_review");
    const activity = evidence.activity.toLowerCase();
    if (/bounc/.test(activity)) holds.push("historical_bounce");
    if (/spam|complaint/.test(activity)) holds.push("historical_complaint");
    const unsubscribe = additionalUnsubscribe || subscription === "unsubscribed" || /unsubscribed/.test(activity);
    if (unsubscribe && subscription !== "unsubscribed") holds.push("subscription_conflict");
    const bucket = subscription === "unsubscribed" ? "unsubscribed" : subscription === "never_subscribed" ? "never_subscribed"
      : ["abuse", "spamtrap"].includes(status) ? status
      : ["global_suppression", "role_based"].includes(detail) ? detail
      : status === "catch-all" ? "catch_all" : holds.length ? "review" : "ready";
    const error = !identity.email && !identity.linkedinUrl ? "Missing email or LinkedIn identity"
      : identity.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.email) ? "Invalid email"
      : identity.lifecycleStage && !["subscriber","lead","mql","sql","opportunity","customer","evangelist"].includes(identity.lifecycleStage) ? "Invalid lifecycle stage"
      : (wix || holds.length || unsubscribe) && !identity.email ? "Source protections require an email identity" : undefined;
    return { row: index + 2, identity, evidence, subscription, bucket, holds: [...new Set(holds)], unsubscribe,
      eligibility: error ? "skipped_invalid_identity" : unsubscribe ? "globally_unsubscribed"
        : holds.length ? "held_for_review" : "normal_send_checks_required", error };
  });
}
export function summarizeContactImport(rows: ImportDecision[]) {
  const buckets: Record<string, number> = {};
  for (const row of rows) buckets[row.bucket] = (buckets[row.bucket] ?? 0) + 1;
  return { total: rows.length, buckets, unsubscribed: rows.filter(r => r.unsubscribe).length,
    held: rows.filter(r => r.holds.length).length, skipped: rows.filter(r => r.error).length,
    protected: rows.filter(r => r.unsubscribe || r.holds.length || r.eligibility === "existing_protection").length };
}
