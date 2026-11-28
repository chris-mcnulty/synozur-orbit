import { z } from "zod";

export const WRITING_PERSPECTIVES = [
  "first_person_individual", "first_person_company", "third_person",
] as const;
export type WritingPerspective = typeof WRITING_PERSPECTIVES[number];
export type WritingPerspectiveSelection = WritingPerspective | "brand_default";
export const writingPerspectiveSchema = z.enum(WRITING_PERSPECTIVES);
export const writingPerspectiveSelectionSchema = z.union([writingPerspectiveSchema, z.literal("brand_default")]);
export function parseWritingPerspectiveSelection(value: unknown): WritingPerspectiveSelection | undefined {
  const parsed = writingPerspectiveSelectionSchema.optional().safeParse(value);
  if (!parsed.success) throw Object.assign(new Error("Choose a valid writing perspective"), {statusCode:400,status:400});
  return parsed.data;
}
export const writingPerspectiveSettingsRequest = z.object({
  writingPerspective: writingPerspectiveSchema.nullable(),
}).strict();
/** Draft kinds that can remember their own perspective. */
export const DRAFT_WRITING_PERSPECTIVE_KINDS = ["asset", "post", "email"] as const;
export type DraftWritingPerspectiveKind = typeof DRAFT_WRITING_PERSPECTIVE_KINDS[number];
export const draftWritingPerspectiveKindSchema = z.enum(DRAFT_WRITING_PERSPECTIVE_KINDS);
/** null clears the saved choice so the draft inherits again. */
export const draftWritingPerspectiveRequest = z.object({
  writingPerspective: writingPerspectiveSchema.nullable(),
}).strict();
export function writingPerspectiveLabel(value: WritingPerspective): string {
  return WRITING_PERSPECTIVE_OPTIONS.find(o => o.value === value)?.label ?? value;
}
export const WRITING_PERSPECTIVE_OPTIONS: { value: WritingPerspective; label: string; description: string }[] = [
  {value:"first_person_individual",label:"First person (I / my)",description:"Speak as an individual, such as an artist or personal brand."},
  {value:"first_person_company",label:"First person (we / our)",description:"Speak on behalf of a company or team."},
  {value:"third_person",label:"Third person (brand name)",description:"Refer to the brand or author by name rather than I or we."},
];

export interface AccountWritingPerspective {
  person: string;
  authorPerspective: string;
  useBrandWritingPerspective?: boolean;
}

/**
 * Explicit generation choice > saved draft choice > existing account choice >
 * brand > legacy guidance.
 */
export function resolveWritingPerspective(input: {
  selection?: WritingPerspectiveSelection;
  draftOverride?: WritingPerspective | null;
  brandDefault?: WritingPerspective | null;
  accountProfile?: AccountWritingPerspective | null;
}): WritingPerspective | null {
  if (input.selection && input.selection !== "brand_default") return input.selection;
  if (input.draftOverride) return input.draftOverride;
  const account = input.accountProfile;
  if (account && !account.useBrandWritingPerspective) {
    return account.person === "third" ? "third_person"
      : account.authorPerspective === "brand" ? "first_person_company" : "first_person_individual";
  }
  return input.brandDefault ?? null;
}

/** Fact-free style only; safe even for strict source/prompt-only generation. */
export function writingPerspectiveInstruction(perspective?: WritingPerspective | null): string {
  if (!perspective) return "";
  const voice: Record<WritingPerspective, string> = {
    first_person_individual: "Use first-person singular for the narrator: I, me, my. Do not refer to the narrator by name as though they were someone else. Do not use corporate we/our for an individual.",
    first_person_company: "Use first-person plural for the narrator: we, us, our. Speak as the company or team, not as a single individual.",
    third_person: "Use third person for the narrator: the supplied brand/author name, they, or the team. Do not narrate as I, me, my, we, us, or our. Directly addressing the reader as you is allowed.",
  };
  return [
    "## Writing perspective (narrator style, not a factual source)",
    voice[perspective],
    "This explicit perspective overrides conflicting narrator choices only, never factual accuracy or source-only restrictions.",
    "Retain the rest of the brand: its editorial approach, tone, style, phrase preferences, examples, emoji and hashtag policies, and campaign context. Adapt only the narrator when an example uses different pronouns; choosing first person is not a request for a generic personal voice or a replacement brand.",
    "Preserve the original speaker in quotations and third-party attribution. Never turn another person's work, opinions or experiences into the narrator's.",
    "Do not invent personal memories, creative intent, capture conditions, ownership, feelings or experiences to create first-person copy. Use first-person claims only where the supplied source supports attribution to this narrator; otherwise use a restrained, source-supported observation.",
    "Keep the existing editorial quality and specificity. Do not add empty I think/I believe phrases, unsupported opinions, or extra promotional language merely to signal perspective.",
  ].join("\n");
}

// ── Narrator consistency check (new AI output only) ─────────────────────────
// Deliberately conservative: it ignores quotations, URLs, handles, hashtags
// and sentences that attribute speech or work to someone, needs repeated
// evidence, and stays silent on sparse copy where the narrator is ambiguous.

const ATTRIBUTED_SENTENCE = /\b(?:according to|said|says|saying|wrote|writes|told|tells|recall(?:s|ed)|explain(?:s|ed)|puts it|put it|in (?:his|her|their) words|quot(?:e|es|ed|ing))\b/i;
const ROMAN_NUMERAL_CONTEXT = /\b(?:part|phase|type|class|chapter|season|level|tier|stage|act|book|volume|vol\.|war|series|gen|title|category|schedule|form|section|article|king|queen|henry|elizabeth|louis|charles|george|james|william)\s+$/i;
const MIN_NARRATION_WORDS = 8;

/**
 * ASCII single-quoted speech: the opening quote follows whitespace/start and
 * the closing quote precedes whitespace/punctuation, so contractions (don't)
 * and possessives (teams') are never mistaken for quotation boundaries.
 */
export const SINGLE_QUOTED_SPEECH = /(?<=^|[\s(\[{:—–-])'(?=[\p{L}\p{N}])(?:[^'\n]|(?<=[\p{L}\p{N}])'(?=\p{L}))*?[^\s']'(?=$|[\s.,;:!?)\]}—–-])/gmu;

/** Quoted material in any common style; protected from narrator repairs. */
export function quotedSegments(text: string): string[] {
  return [
    ...(text.match(/"[^"\n]+"|“[^”\n]+”|‘[^’\n]+’|«[^»\n]+»/g) ?? []),
    ...(text.match(SINGLE_QUOTED_SPEECH) ?? []),
  ];
}

/** Prose spoken by the narrator: quotations, links and attributed sentences removed. */
export function narratorProse(text: string): string {
  const stripped = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*>.*$/gm, " ")
    .replace(/https?:\/\/\S+|www\.\S+|\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, " ")
    .replace(/[@#][\p{L}\p{N}_]+/gu, " ")
    .replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|«[^»\n]*»/g, " \u0000 ")
    .replace(SINGLE_QUOTED_SPEECH, " \u0000 ");
  return stripped
    .split(/(?<=[.!?])\s+|\n+/)
    .filter(sentence => !sentence.includes("\u0000") && !ATTRIBUTED_SENTENCE.test(sentence))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface NarratorPronounCounts { singular: number; plural: number; words: number }

export function countNarratorPronouns(text: string): NarratorPronounCounts {
  const prose = narratorProse(text);
  let singular = 0;
  for (const m of prose.matchAll(/\bI\b(?![-/.]\w)/g)) {
    if (!ROMAN_NUMERAL_CONTEXT.test(prose.slice(0, m.index))) singular++;
  }
  singular += (prose.match(/\b(?:me|my|mine|myself)\b/gi) ?? []).filter(w => w !== "ME").length;
  // "US" in capitals is almost always the country.
  const plural = (prose.match(/\b(?:we|us|our|ours|ourselves)\b/gi) ?? []).filter(w => w !== "US").length;
  const words = (prose.match(/[\p{L}\p{N}'’-]+/gu) ?? []).length;
  return { singular, plural, words };
}

/**
 * Human-readable mismatches between new AI copy and the resolved narrator.
 * Empty when no perspective is resolved, the copy is too sparse to judge, or
 * the evidence is a single stray pronoun.
 */
export function findWritingPerspectiveViolations(text: string, perspective?: WritingPerspective | null): string[] {
  if (!perspective) return [];
  const { singular, plural, words } = countNarratorPronouns(text);
  if (words < MIN_NARRATION_WORDS) return [];
  if (perspective === "first_person_individual" && plural >= 2 && plural > singular) {
    return ["narrator switched to company we/our in a first-person individual (I/my) draft"];
  }
  if (perspective === "first_person_company" && singular >= 2 && singular > plural) {
    return ["narrator switched to individual I/my in a first-person company (we/our) draft"];
  }
  if (perspective === "third_person" && singular + plural >= 2) {
    return ["narrator switched to first person (I/we) in a third-person draft"];
  }
  return [];
}

/** Repair-only guidance. Pronoun change, never new ownership or experience. */
export function writingPerspectiveRepairGuidance(perspective: WritingPerspective): string {
  const target: Record<WritingPerspective, string> = {
    first_person_individual: "an individual speaking as I / me / my, not as a company we / our",
    first_person_company: "a company or team speaking as we / us / our, not as a single I / my",
    third_person: "third person: a brand or author name that already appears in the draft, they, or the team; no I / me / my / we / us / our",
  };
  return [
    `Narrator repair: the copy must be narrated as ${target[perspective]}.`,
    "Change only narrator pronouns and the minimum surrounding grammar. Leave quotations and attributed speech exactly as written.",
    "If a statement cannot move to this narrator without inventing personal experience, memories, intent, feelings, ownership or authorship, restate it as a restrained observation of the stated facts instead of claiming it for the narrator.",
    "Do not add names, people, claims, opinions or first-person statements that are not in the draft.",
  ].join("\n");
}

/**
 * Post-repair guard: a perspective repair may only re-voice existing
 * narration. It must not add first-person claims or new material.
 */
export function perspectiveRepairAddedMaterial(draft: string, repaired: string): boolean {
  const before = countNarratorPronouns(draft);
  const after = countNarratorPronouns(repaired);
  const draftWords = (draft.match(/[\p{L}\p{N}'’-]+/gu) ?? []).length;
  const repairedWords = (repaired.match(/[\p{L}\p{N}'’-]+/gu) ?? []).length;
  return after.singular + after.plural > before.singular + before.plural
    || repairedWords > Math.ceil(draftWords * 1.25) + 5;
}
