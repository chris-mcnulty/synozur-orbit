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
    "This explicit perspective takes priority over conflicting stylistic suggestions elsewhere, but never over factual accuracy or source-only restrictions.",
    "Preserve the original speaker in quotations and third-party attribution. Never turn another person's work, opinions or experiences into the narrator's.",
    "Do not invent personal memories, creative intent, capture conditions, ownership, feelings or experiences to create first-person copy. Use first-person claims only where the supplied source supports attribution to this narrator; otherwise use a restrained, source-supported observation.",
    "Keep the existing editorial quality and specificity. Do not add empty I think/I believe phrases, unsupported opinions, or extra promotional language merely to signal perspective.",
  ].join("\n");
}
