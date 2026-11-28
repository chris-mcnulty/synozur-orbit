import { describe, expect, it, vi } from "vitest";
vi.mock("../../db", () => ({ db: {} }));
import { buildSystemPrompt, snapshotVoiceProfile } from "../voice-service";
import { anglesForAccount, buildSocialPostPrompt } from "../social-post-engine";
import { WRITING_PERSPECTIVES } from "@shared/writing-perspective";

const account: any = { id: "artist-account", accountName: "Chris", platform: "facebook" };
const profile: any = {
  id: "voice", person: "third", authorPerspective: "brand",
  editorialApproach: "artist", editorialGuidance: "Keep the local, artist-led point of view. No buyer analysis.",
  styleGuidance: "Keep deliberate pauses and honest uncertainty.",
  soundLikeMeInstructions: "Gentle invitation, never a hard sales pitch.",
  toneAttributes: { warm: 0.9 }, preferredPhrases: ["look closely"], forbiddenPhrases: ["cause-driven commerce"],
  emojiPolicy: "none", hashtagPolicy: "none", maxLength: 1200,
  sampleSnippets: [{ label: "Cadence", content: "We wondered what would remain." }],
};
describe("social brand retention across narrator changes", () => {
  it.each(WRITING_PERSPECTIVES)("retains the full saved brand with %s", writingPerspective => {
    const voice = buildSystemPrompt({ account, profile, frameworks: [], platform: account.platform, writingPerspective });
    for (const expected of [
      profile.editorialGuidance, profile.styleGuidance, profile.soundLikeMeInstructions,
      "warm", "look closely", "cause-driven commerce", "Do not use emoji", "Do not include any hashtags",
      "1200", "We wondered what would remain.", "style only, not factual sources",
      "Retain the rest of the brand", "overrides conflicting narrator choices only",
    ]) expect(voice).toContain(expected);
    expect(voice).not.toContain("Speak in the third person");
    expect(voice).not.toContain("Cascadia Oceanic editorial profile");
    expect(profile.person).toBe("third");
    expect(profile.editorialApproach).toBe("artist");
  });
  it("uses the saved art approach and custom wording in the shared generation prompt for a personal-named account", () => {
    const angles = anglesForAccount(account.accountName, profile);
    expect(angles.map(angle => angle.name)).not.toContain("trend commentary");
    expect(angles.map(angle => angle.name)).toContain("look closely");
    const voiceInstructions = buildSystemPrompt({
      account, profile, frameworks: [], platform: account.platform, writingPerspective: "first_person_individual",
    });
    const prompt = buildSocialPostPrompt({
      account, editorialProfile: profile, voiceInstructions, hashtagPolicy: profile.hashtagPolicy, angles: [angles[0]], usedOpenings: [],
      pool: { thematic: false, sourceUrl: null, context: "SOURCE: A chimney was decorated for the holiday." },
      factContract: "ONLY the supplied source may supply facts, including personal histories and offers.",
    });
    expect(prompt).toContain(profile.styleGuidance);
    expect(prompt).toContain(profile.editorialGuidance);
    expect(prompt).toContain("I, me, my");
    expect(prompt).toContain("ONLY the supplied source");
    expect(prompt).toContain("look closely");
    expect(prompt).toContain("an empty array; this account does not use hashtags");
    expect(prompt).not.toContain("Cascadia Oceanic editorial profile");
  });
  it("retains a general-brand approach when first person is selected", () => {
    const general = { ...profile, editorialApproach: "general", editorialGuidance: "Precise business voice." };
    const prompt = buildSystemPrompt({ account, profile: general, frameworks: [], platform: "linkedin", writingPerspective: "first_person_individual" });
    expect(prompt).toContain("Precise business voice.");
    expect(prompt).not.toContain("charity fundraiser");
    expect(anglesForAccount("Cascadia", general)).toEqual(anglesForAccount("Synozur"));
  });
  it("snapshots saved editorial choices without modifying them or existing posts", () => {
    const snapshot = snapshotVoiceProfile(profile);
    expect(snapshot).toMatchObject({ editorialApproach: "artist", editorialGuidance: profile.editorialGuidance,
      person: "third", styleGuidance: profile.styleGuidance });
    expect(profile.person).toBe("third");
  });
});
