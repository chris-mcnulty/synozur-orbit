import type { WritingPerspective } from "@shared/writing-perspective";
import { resolveSocialEditorialApproach, type SocialEditorialProfile } from "@shared/social-editorial-guidance";
/**
 * Orbit's social post generation engine: the prompt, angles, platform rules, quality repair and
 * tracked-link conventions shared by every social draft generator (campaign generation and
 * catalog rotations). Add new generators on top of these helpers instead of writing a new prompt.
 */
import { INSTAGRAM_EDITORIAL_GUIDE, accountEditorialGuide, CASCADIA_CONTENT_ANGLES, socialCaptionForDelivery } from "./social-editorial-policy";
import { SOCIAL_POST_NO_SLOP_RULES } from "./social-post-writing-quality";
import { ensureSocialCopyQuality } from "./social-copy-quality";
import { wrapOutboundLinksInText, slugifyForUtm } from "./marketing-links-helpers";

export type ContentAngle = { name: string; directive: string };

function isValidVariant(v: any): boolean {
  if (!v || typeof v !== "object") return false;
  if (typeof v.content !== "string" || v.content.trim().length === 0) return false;
  return true;
}

function normalizeVariant(v: any): { content: string; hashtags: string[]; imagePrompt: string } {
  return {
    content: (v.content as string).trim(),
    hashtags: Array.isArray(v.hashtags)
      ? v.hashtags.filter((h: any) => typeof h === "string")
      : [],
    imagePrompt: typeof v.imagePrompt === "string" ? v.imagePrompt : "",
  };
}

export function extractJsonVariants(raw: string): any[] {
  let cleaned = raw
    .replace(/```(?:json)?\s*\n?/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  const strategies: Array<() => any[]> = [
    () => {
      const arrMatch = cleaned.match(/\[[\s\S]*\]/);
      if (!arrMatch) throw new Error("no array");
      return JSON.parse(arrMatch[0]);
    },
    () => {
      const objects: any[] = [];
      const objRegex = /\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g;
      let m;
      while ((m = objRegex.exec(cleaned)) !== null) {
        try {
          const parsed = JSON.parse(m[0]);
          if (parsed.content) objects.push(parsed);
        } catch {}
      }
      if (objects.length === 0) throw new Error("no objects");
      return objects;
    },
    () => {
      const singleObj = cleaned.match(/\{[\s\S]*\}/);
      if (!singleObj) throw new Error("no object");
      const parsed = JSON.parse(singleObj[0]);
      if (Array.isArray(parsed)) return parsed;
      return [parsed];
    },
  ];

  for (const strategy of strategies) {
    try {
      const result = strategy();
      const items = Array.isArray(result) ? result : [result];
      const validated = items.filter(isValidVariant).map(normalizeVariant);
      if (validated.length > 0) return validated;
    } catch {}
  }

  throw new Error("All extraction strategies failed");
}

export function buildFallbackVariants(raw: string): any[] {
  const contentRegex = /"content"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  const blocks: any[] = [];
  let m;
  while ((m = contentRegex.exec(raw)) !== null) {
    try {
      const content = JSON.parse(`"${m[1]}"`);
      if (content.trim().length >= 10) {
        blocks.push({ content: content.trim(), hashtags: [], imagePrompt: "" });
      }
    } catch {}
  }
  if (blocks.length > 0) return blocks;

  const cleanedText = raw
    .replace(/```(?:json)?\s*\n?/gi, "")
    .replace(/```\s*/g, "")
    .replace(/[\[\]{}"]/g, " ")
    .replace(/,\s*$/gm, "")
    .replace(/^\s*"?\w+"\s*:\s*/gm, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (cleanedText.length >= 10) {
    return [{ content: cleanedText, hashtags: [], imagePrompt: "" }];
  }

  return [{ content: "Post generation failed — please try again.", hashtags: [], imagePrompt: "" }];
}

/**
 * Distinct creative angles used to ensure each generated post takes a meaningfully
 * different approach. The generator rotates through these so consecutive scheduled
 * days never reuse the same hook, structure, or rhetorical device.
 */
export const CONTENT_ANGLES: { name: string; directive: string }[] = [
  { name: "concrete observation",        directive: "Lead with a specific observation from the source. State it plainly; do not use a question or a generalization." },
  { name: "surprising statistic",        directive: "Lead with a specific, surprising statistic or data point that anchors the reader's attention." },
  { name: "short story / anecdote",      directive: "Tell a short, concrete story or anecdote (2-3 sentences) that illustrates the theme through a real situation." },
  { name: "informed point of view",      directive: "State a well-supported point of view based on the supplied material. Never call it a hot take or set it up as contrarian." },
  { name: "practical tradeoff",          directive: "Explain a concrete choice, what changed, and the practical consequence. Do not frame it as a binary contrast." },
  { name: "specific recommendation",    directive: "Give one precise recommendation and the reason it works. State it directly; do not use 'Here's how' or 'Did you know'." },
  { name: "behind-the-scenes",           directive: "Pull back the curtain — show the process, the decision, or the work behind the result." },
  { name: "trend commentary",            directive: "Explain a current industry shift through a specific implication for the reader. Avoid vague trend commentary." },
  { name: "concrete outcome",            directive: "Describe a useful outcome in concrete terms: who benefits, what changes, and why it matters." },
  { name: "step-by-step breakdown",      directive: "Lay out 3 concrete steps or principles as a short numbered or bullet-style list inside the body." },
  { name: "case comparison",             directive: "Compare two specific approaches using facts from the source. Explain the relevant difference without a binary 'not X, but Y' construction." },
  { name: "insight-led explanation",     directive: "Lead with a concise, original observation and explain the evidence or mechanism behind it. Do not invent a quote." },
];


export function getPlatformGuide(platform: string): string {
  const guides: Record<string, string> = {
    linkedin: "Professional tone. 150-300 words. Include a clear value proposition and a call to action. Use line breaks for readability. Include the source URL once as a call-to-action link — never repeat it.",
    twitter: "HARD LIMIT: 280 characters TOTAL for content + hashtags combined. Keep post body under 180 characters to leave room for hashtags and a URL. One punchy sentence + URL. NEVER duplicate the URL. Do NOT write long-form content. Count characters carefully.",
    instagram: INSTAGRAM_EDITORIAL_GUIDE,
    facebook: "Friendly and informative. 100-250 words. End with a plain CTA, not a rhetorical question. Include the source URL once — never repeat it.",
  };
  return guides[platform === "x" ? "twitter" : platform] ?? "Professional and engaging. Clear call to action.";
}

function deduplicateUrls(text: string): string {
  const urlPattern = /https?:\/\/\S+/g;
  const urls = text.match(urlPattern);
  if (!urls || urls.length <= 1) return text;
  const seen = new Set<string>();
  return text.replace(urlPattern, (match) => {
    const normalized = match.replace(/\/+$/, "").toLowerCase();
    if (seen.has(normalized)) return "";
    seen.add(normalized);
    return match;
  }).replace(/\s{2,}/g, " ").trim();
}

export function applyPlatformRules(text: string, platform: string, hashtags?: string[], opts: { deferLengthCheck?: boolean } = {}): { content: string; hashtags: string[] } {
  let tags = hashtags ?? [];
  text = socialCaptionForDelivery(platform, text);
  text = deduplicateUrls(text);

  // Generated copy gets a fact-preserving repair against the actual delivery
  // length instead of being truncated before the quality check can inspect it.
  if ((platform === "twitter" || platform === "x") && !opts.deferLengthCheck) {
    const hashtagLine = tags.map(h => `#${h}`).join(" ");
    const totalLen = text.length + (hashtagLine ? hashtagLine.length + 1 : 0);

    if (totalLen > 280) {
      const urlMatch = text.match(/https?:\/\/\S+/);
      const url = urlMatch ? urlMatch[0] : "";
      const textWithoutUrl = url ? text.replace(url, "").trim() : text;

      const fitWithHashtags = (body: string, ht: string[], u: string): string | null => {
        const htLine = ht.map(h => `#${h}`).join(" ");
        const parts = [body, u, htLine].filter(Boolean);
        const combined = parts.join(u && htLine ? " " : u ? " " : "\n");
        const total = body.length + (u ? u.length + 1 : 0) + (htLine ? htLine.length + 1 : 0);
        return total <= 280 ? combined : null;
      };

      const maxBodyForFull = 280 - (url ? url.length + 1 : 0) - (hashtagLine ? hashtagLine.length + 1 : 0);
      if (maxBodyForFull >= 40) {
        const trimmed = textWithoutUrl.substring(0, maxBodyForFull).replace(/[,.\s]+\S*$/, "").trim();
        text = [trimmed, url].filter(Boolean).join(" ");
      } else {
        const reducedTags = tags.slice(0, 2);
        const reducedLine = reducedTags.map(h => `#${h}`).join(" ");
        const maxBodyReduced = 280 - (url ? url.length + 1 : 0) - (reducedLine ? reducedLine.length + 1 : 0);
        if (maxBodyReduced >= 40) {
          const trimmed = textWithoutUrl.substring(0, maxBodyReduced).replace(/[,.\s]+\S*$/, "").trim();
          text = [trimmed, url].filter(Boolean).join(" ");
          tags = reducedTags;
        } else {
          tags = [];
          const maxBody = 280 - (url ? url.length + 1 : 0);
          if (maxBody >= 30) {
            const trimmed = textWithoutUrl.substring(0, maxBody).replace(/[,.\s]+\S*$/, "").trim();
            text = [trimmed, url].filter(Boolean).join(" ");
          } else {
            text = text.substring(0, 280);
          }
        }
      }
    }
  } else {
    text = deduplicateUrls(text);
  }

  return { content: text, hashtags: tags };
}

/** Angle set for a publishing identity: Cascadia gets art-first angles, everyone else the standard set. */
export function anglesForAccount(accountName: string, profile?: SocialEditorialProfile | null): ContentAngle[] {
  return resolveSocialEditorialApproach(accountName, profile) === "artist" ? CASCADIA_CONTENT_ANGLES : CONTENT_ANGLES;
}

export interface SocialPostPromptInput {
  account: { platform: string; accountName: string };
  pool: { context: string; sourceUrl: string | null; thematic: boolean };
  angles: ContentAngle[];
  usedOpenings: string[];
  /** Rule 7 of the prompt: what may be used as a factual source. */
  factContract: string;
  /** Context sections placed before the source (mission, briefs, grounding, personas…). Empty strings are skipped. */
  contextSections?: string[];
  /** Fact-free account voice instructions (tone, style, emoji/hashtag policy). */
  voiceInstructions?: string;
  /** Saved editorial settings; independent of narrator perspective. */
  editorialProfile?: SocialEditorialProfile | null;
  hashtagPolicy?: string | null;
  /** Writing perspective instruction for the account (fact-free). */
  perspectiveInstruction?: string;
  /** Overrides rule 2 (link handling) for generators that attach links deterministically. */
  linkRule?: string;
}

export function buildSocialPostPrompt(input: SocialPostPromptInput): string {
  const { account, pool, angles, usedOpenings } = input;
  const batchSize = angles.length;
  const anglesBlock = angles
    .map((a, i) => `Variant ${i + 1} — ANGLE: "${a.name}". ${a.directive}`)
    .join("\n");
  const avoidBlock = usedOpenings.length > 0
    ? `\n\n## Already-used openings — do NOT reuse, paraphrase, or echo these first lines:\n${usedOpenings.map((o, i) => `${i + 1}. "${o}"`).join("\n")}`
    : "";
  const artist = resolveSocialEditorialApproach(account.accountName, input.editorialProfile) === "artist";
  const hashtagCount = input.hashtagPolicy === "none" ? "an empty array; this account does not use hashtags"
    : input.hashtagPolicy === "minimal" ? "1-2 relevant hashtags"
    : input.hashtagPolicy === "heavy" ? "6 or more relevant hashtags, within the platform's delivered-text limit"
    : account.platform === "twitter" ? "2-3 short, relevant hashtags" : "3-5 relevant hashtags";
  const linkRule = input.linkRule ?? (account.platform === "instagram" ? "Do not include any URL or tracking redirect in the caption. Source URLs below are references only, not text to publish." : pool.sourceUrl ? artist
    ? `Include the reference URL ONCE: ${pool.sourceUrl}. A natural invitation is optional; do not force a generic Learn more closer or repeat the URL.`
    : `Include the reference URL ONCE in the post body with a clear CTA (e.g. "Learn more: ${pool.sourceUrl}"). NEVER include the URL more than once.` : "Do NOT fabricate or include any URLs unless they appear in the brief below.");
  const sections = (input.contextSections ?? []).filter(Boolean).map(section => `${section}\n\n`).join("");
  const voiceBlock = input.voiceInstructions?.trim() ? `\n## Account voice (style only, not a factual source)\n${input.voiceInstructions.trim()}\n` : "";
  return `You are an expert social media copywriter. Generate ${batchSize} variant ${account.platform} post${batchSize > 1 ? "s" : ""} for the account "${account.accountName}" based on the following ${pool.thematic ? "campaign theme brief" : "content"}.

CRITICAL ANTI-REPETITION RULES — follow strictly:
- Each variant MUST commit to its assigned ANGLE below. Do NOT blend angles.
- Each variant MUST have a completely distinct opening hook (first sentence). Do not reuse the same words, questions, statistics, or phrasing across variants.
- Vary sentence structure, rhythm, and rhetorical device across variants.
- Do NOT start two variants with the same word, the same phrase, or the same sentence pattern.

NO-AI-SLOP REQUIREMENTS — follow strictly:
- ${SOCIAL_POST_NO_SLOP_RULES}

ASSIGNED ANGLES (one per variant, in order):
${anglesBlock}${avoidBlock}

GENERAL RULES:
1. ${pool.thematic ? "The brief below is the creative starting point — rewrite and adapt it into compelling social copy. Do NOT copy it verbatim. Bring your own angle, voice, and structure." : "Strip and ignore all non-editorial material from the source content: copyright notices, cookie banners, navigation menus, headers/footers, newsletter signup forms, boilerplate \"About Us\", social sharing button text, comment sections. Only use the actual article substance and key messages."}
2. ${linkRule}
3. Do NOT include hashtags inline in the post content — put them only in the "hashtags" array field.
4. Hashtags must be single words or camelCase compound words only (e.g. "DigitalTransformation", not "Digital Transformation"). No spaces, no # symbol, no special characters.
5. ${account.platform === "twitter" || account.platform === "x" ? "Twitter/X posts have a HARD 280 weighted-character limit for the body, two separating newlines, and hashtags combined. Each URL counts as 23 characters. Aim for a body around 190 characters to leave room for 2-3 short hashtags; 190 is a drafting target, not a separate limit. Never end on a partial clause." : "Follow the platform length guidelines below."}
6. Write clean, professional copy. No placeholder text, no "[insert link]" or similar instructions.
7. ${input.factContract}

${sections}${pool.context}

## Platform Guidelines
${getPlatformGuide(account.platform)}

${accountEditorialGuide(account.accountName, input.editorialProfile)}
${input.perspectiveInstruction ?? ""}${voiceBlock}
Only use an assigned angle when supported by the source. If it requires missing statistics, stories, or facts, use a concrete source-supported observation instead.

Return ONLY a valid JSON array (no markdown fences, no explanation) of ${batchSize} object${batchSize > 1 ? "s" : ""}, each with:
- "content": string (the post body — ${account.platform === "instagram" ? "no URLs or tracking links" : input.linkRule ? "follow rule 2 for links" : "include the source URL naturally if one was provided"}, no inline hashtags)
- "hashtags": string[] (${hashtagCount}; when present each is a single camelCase word, no # prefix)
- "imagePrompt": string (a suggested image description for this post)`;
}

/** Normalizes hashtags and merges the campaign's always-on hashtags. */
export function mergeCampaignHashtags(raw: unknown, alwaysHashtags: readonly string[] = []): string[] {
  const clean = (h: string) => h.replace(/^#/, "").replace(/\s+/g, "").trim();
  const tags = (Array.isArray(raw) ? raw : []).filter((h): h is string => typeof h === "string").map(clean).filter(h => h.length > 0 && h.length < 50);
  const existing = new Set(tags.map(h => h.toLowerCase()));
  for (const tag of alwaysHashtags.map(clean).filter(Boolean)) {
    if (!existing.has(tag.toLowerCase())) { tags.push(tag); existing.add(tag.toLowerCase()); }
  }
  return tags;
}

/** Platform rules + the bounded no-AI-slop repair. Call on new AI output before persistence. */
export async function finalizeSocialCopy(opts: { content: string; hashtags: string[]; platform: string; tenantDomain: string; assertActive?: () => void; writingPerspective?: WritingPerspective | null }) {
  const adapted = applyPlatformRules(opts.content, opts.platform, opts.hashtags, { deferLengthCheck: true });
  adapted.content = await ensureSocialCopyQuality({
    content: adapted.content, platform: opts.platform, tenantDomain: opts.tenantDomain,
    hashtags: adapted.hashtags, assertActive: opts.assertActive, writingPerspective: opts.writingPerspective,
  });
  return adapted;
}

/** Orbit tracked links for a social post: one redirect per outbound URL with the shared UTM convention. */
export function trackSocialPostLinks(content: string, opts: {
  tenantDomain: string; marketId: string; campaignId: string; campaignName?: string | null; platform?: string | null;
  userId: string; redirectBase: { protocol?: string; host?: string };
}, options: Parameters<typeof wrapOutboundLinksInText>[2] = {}) {
  const platformSource = opts.platform || "social";
  return wrapOutboundLinksInText(content, {
    tenantDomain: opts.tenantDomain, marketId: opts.marketId, campaignId: opts.campaignId, userId: opts.userId,
    utm: { source: platformSource, medium: "social", campaign: slugifyForUtm(opts.campaignName, "campaign") },
    source: "post-wrap", redirectBase: opts.redirectBase,
    label: `${platformSource} · ${opts.campaignName ?? "campaign"}`,
  }, options);
}
