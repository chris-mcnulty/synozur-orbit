import { z } from "zod";

export const socialEditorialApproachSchema = z.enum(["auto", "general", "artist"]);
export type SocialEditorialApproach = z.infer<typeof socialEditorialApproachSchema>;
export interface SocialEditorialProfile {
  editorialApproach?: string | null;
  editorialGuidance?: string | null;
}
export const socialEditorialUpdateSchema = z.object({
  editorialApproach: socialEditorialApproachSchema.optional(),
  editorialGuidance: z.string().trim().max(8000).nullable().optional(),
});
/** A perspective-only save must never reset saved editorial settings. */
export function mergeSocialEditorialSettings(current: SocialEditorialProfile | null | undefined, body: unknown) {
  const parsed = socialEditorialUpdateSchema.safeParse(body);
  if (!parsed.success) throw Object.assign(new Error("Choose a valid editorial approach and keep guidance to 8,000 characters or fewer."), { statusCode: 400 });
  return {
    editorialApproach: (parsed.data.editorialApproach ?? current?.editorialApproach ?? "auto") as SocialEditorialApproach,
    editorialGuidance: parsed.data.editorialGuidance === undefined
      ? current?.editorialGuidance ?? null : parsed.data.editorialGuidance?.trim() || null,
  };
}

export function isCascadiaPublishingIdentity(accountName: string): boolean {
  const identity = accountName.toLowerCase().replace(/[^a-z0-9]/g, "");
  return /^(?:cascadia|cascadiaoceanic)(?:photography)?(?:instagram|facebook|linkedin|twitter|x)?$/.test(identity);
}
export function resolveSocialEditorialApproach(accountName: string, profile?: SocialEditorialProfile | null): "artist" | "general" {
  if (profile?.editorialApproach === "artist" || profile?.editorialApproach === "general") return profile.editorialApproach;
  return isCascadiaPublishingIdentity(accountName) ? "artist" : "general";
}

export const ARTIST_EDITORIAL_GUIDANCE = `Write as an artist inviting someone to look closely, not as a catalog or B2B sales copywriter.
Lead with a supported visual detail, documented artistic choice, or true story behind the work.
Keep the voice observant, specific, restrained, accessible, and conversational. Preserve natural cadence and honest uncertainty when supported by the source.
For a charity fundraiser, focus on the documented personal reason, the people or cause being helped, and a direct invitation. Do not recast it as a trend in commerce or an analysis of how buyers evaluate an offer.
Do not explain "the implication for buyers", "the practical consequence", or "a defined cause during a defined timeframe". Say the useful detail directly.
Do not turn every post into the same size-and-price catalog with a different opening. Use practical ordering details selectively; preserve exact donation terms, discounts, deadlines and qualifiers whenever you mention them. Never turn proceeds into revenue, profit, a tax benefit, or a guaranteed individual outcome.
Use source-supported parts of the story for variety: the photograph, documented motivation, the cause, or useful ordering information. Do not force a trend, unsupported artistic intention, or a new personal opinion to satisfy an assigned angle.
Do not open with the title, dimensions, price, or purchase instructions unless this is explicitly a sales announcement.
Use first-person accounts only when the supplied source attributes the experience to this narrator. Changing I/we/third person changes the narrator only, never the rest of the brand.
Sales language and CTAs are optional, not a requirement. When appropriate, a fundraiser can invite direct giving without a purchase, but only when that option is supplied in the source.
Never invent capture conditions, personal experiences, abandoned buildings, elapsed years, print materials, exhibitions, or gallery endorsements.
Do not suggest replacing the actual artwork with generated imagery.
This is style guidance, not a factual source. Personal histories, offers, beneficiaries and anecdotes must come from the actual source supplied for this generation, not from examples or writing instructions.`;

export function defaultSocialEditorialGuidance(accountName: string, profile?: SocialEditorialProfile | null): string {
  if (resolveSocialEditorialApproach(accountName, profile) !== "artist") return "";
  return `${isCascadiaPublishingIdentity(accountName) ? "Cascadia Oceanic" : "Artist and fundraiser"} editorial profile (style only, not a factual source):\n${ARTIST_EDITORIAL_GUIDANCE}`;
}
export function effectiveSocialEditorialGuidance(accountName: string, profile?: SocialEditorialProfile | null): string {
  return profile?.editorialGuidance?.trim() || defaultSocialEditorialGuidance(accountName, profile);
}
