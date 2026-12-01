/**
 * Brand & Voice: how Orbit writes and looks for you, in one place. "Company
 * voice" is the workspace's writing perspective; "Your voice" is the personal
 * voice drafts use when they write as you; "Social accounts" holds each
 * account's voice override; "Visual identity" holds brand colors and fonts.
 * These were in Settings, Sales Outreach Settings and each social account.
 */
export const BRAND_VOICE_PATH = "/app/marketing/brand-voice";

export const BRAND_VOICE_TABS = ["company", "personal", "accounts", "visual"] as const;
export type BrandVoiceTab = (typeof BRAND_VOICE_TABS)[number];

export function isBrandVoiceTab(value: string | null | undefined): value is BrandVoiceTab {
  return !!value && (BRAND_VOICE_TABS as readonly string[]).includes(value);
}

/** Canonical URL for a Brand & Voice tab ("company" is the default). */
export function brandVoiceHref(tab: BrandVoiceTab = "company"): string {
  return tab === "company" ? BRAND_VOICE_PATH : `${BRAND_VOICE_PATH}?tab=${tab}`;
}
