import { z } from "zod";

export const topicListSchema = z.array(z.string().trim().min(1).max(80)).max(100);
export function normalizeTopics(value: unknown): string[] {
  const topics = topicListSchema.parse(value ?? []);
  const seen = new Set<string>();
  return topics.map(t => t.normalize("NFKC").replace(/\s+/g, " ").trim())
    .filter(t => t && !seen.has(t.toLocaleLowerCase("en-US")) && !!seen.add(t.toLocaleLowerCase("en-US")));
}
export type AssetTags = { seasons?: string[]; locations?: string[]; topics?: string[] };
export function mergeAssetTags(existing: AssetTags | null, patch: unknown): AssetTags {
  const parsed = z.object({
    seasons: topicListSchema.optional(), locations: topicListSchema.optional(), topics: topicListSchema.optional(),
  }).parse(patch ?? {});
  return { ...existing, ...parsed, ...(parsed.topics ? { topics: normalizeTopics(parsed.topics) } : {}) };
}
export function changeTopics(tags: AssetTags | null, add: string[], remove: string[]): AssetTags {
  const removed = new Set(normalizeTopics(remove).map(t => t.toLowerCase()));
  return { ...tags, topics: normalizeTopics([...(tags?.topics ?? []), ...add]).filter(t => !removed.has(t.toLowerCase())) };
}
export function matchesTopics(tags: AssetTags | null | undefined, topics: string[], mode: "any" | "all") {
  if (!topics.length) return true;
  const available = new Set((tags?.topics ?? []).map(t => t.normalize("NFKC").trim().toLowerCase()));
  return mode === "all" ? topics.every(t => available.has(t.toLowerCase())) : topics.some(t => available.has(t.toLowerCase()));
}

/** Retain semantic query parameters and case-sensitive paths; strip only known tracking parameters. */
export function canonicalCatalogUrl(raw: string): string {
  const url = new URL(raw.trim());
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Use a public HTTP or HTTPS page URL");
  url.hash = "";
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.href;
}

export const rotationInputSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  numberOfDays: z.number().int().min(1).max(365),
  postingTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  timeZone: z.string().min(1).max(100).refine(tz => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Invalid time zone"),
  includeSaturday: z.boolean(), includeSunday: z.boolean(),
  assetIds: z.array(z.string().min(1)).min(1).max(1000),
  accountIds: z.array(z.string().min(1)).min(1).max(20),
});
export type RotationInput = z.infer<typeof rotationInputSchema>;
export type RotationPlan = RotationInput & {
  id: string; seed: string; confirmed: boolean;
  days: Array<{ date: string; scheduledAt: string; assetId: string }>;
  uncoveredAssetIds: string[];
};

function rng(seed: string) {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => { state += 0x6D2B79F5; let t = state; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
/** Calendar dates, not elapsed 24-hour durations; offsets are recalculated for every day. */
export function zonedPostingDate(date: string, time: string, timeZone: string): string {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const localMs = (ms: number) => {
    const p = Object.fromEntries(formatter.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  };
  // Both sides of transitions; ambiguous times choose the first occurrence.
  const offsets = new Set([-36, 0, 36].map(h => localMs(wall + h * 3600000) - (wall + h * 3600000)));
  const candidates = [...offsets].map(offset => wall - offset).filter(ms => localMs(ms) === wall).sort((a, b) => a - b);
  if (!candidates.length) throw new Error(`${date} ${time} does not exist in ${timeZone} because of daylight saving time. Choose another posting time.`);
  return new Date(candidates[0]).toISOString();
}
export function buildRotation(input: RotationInput, seed: string, id: string): RotationPlan {
  const parsed = rotationInputSchema.parse(input);
  const assetIds = [...new Set(parsed.assetIds)];
  const accountIds = [...new Set(parsed.accountIds)];
  let cursor = new Date(`${parsed.startDate}T00:00:00Z`);
  if (!Number.isFinite(cursor.getTime()) || cursor.toISOString().slice(0, 10) !== parsed.startDate) throw new Error("Invalid start date");
  const random = rng(seed);
  let pass: string[] = [];
  let last: string | undefined;
  const days: RotationPlan["days"] = [];
  while (days.length < parsed.numberOfDays) {
    const dow = cursor.getUTCDay();
    if ((dow !== 6 || parsed.includeSaturday) && (dow !== 0 || parsed.includeSunday)) {
      if (!pass.length) {
        pass = [...assetIds];
        for (let i = pass.length - 1; i > 0; i--) {
          const j = Math.floor(random() * (i + 1));
          [pass[i], pass[j]] = [pass[j], pass[i]];
        }
        if (pass.length > 1 && pass[0] === last) [pass[0], pass[1]] = [pass[1], pass[0]];
      }
      const date = cursor.toISOString().slice(0, 10);
      last = pass.shift()!;
      days.push({ date, scheduledAt: zonedPostingDate(date, parsed.postingTime, parsed.timeZone), assetId: last });
    }
    cursor = new Date(cursor.getTime() + 86400000);
  }
  return { ...parsed, assetIds, accountIds, id, seed, confirmed: false, days, uncoveredAssetIds: assetIds.filter(a => !days.some(d => d.assetId === a)) };
}
