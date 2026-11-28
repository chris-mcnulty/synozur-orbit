import { describe, expect, it } from "vitest";
import {
  ARTIST_EDITORIAL_GUIDANCE, defaultSocialEditorialGuidance, effectiveSocialEditorialGuidance,
  mergeSocialEditorialSettings, resolveSocialEditorialApproach,
} from "./social-editorial-guidance";

describe("editable editorial settings are independent of narrator", () => {
  it("keeps automatic Cascadia art guidance isolated from other brands and source mentions", () => {
    expect(resolveSocialEditorialApproach("Cascadia Oceanic")).toBe("artist");
    for (const account of ["Chris", "Synozur", "Cascadia competitor analysis"]) {
      expect(resolveSocialEditorialApproach(account)).toBe("general");
      expect(defaultSocialEditorialGuidance(account)).toBe("");
    }
  });
  it("lets any account explicitly select art guidance without renaming the account", () => {
    expect(resolveSocialEditorialApproach("Chris", { editorialApproach: "artist" })).toBe("artist");
    expect(defaultSocialEditorialGuidance("Chris", { editorialApproach: "artist" })).toContain("charity fundraiser");
    expect(defaultSocialEditorialGuidance("Cascadia", { editorialApproach: "general" })).toBe("");
  });
  it("keeps a custom override exact and uses the preset only when no override is saved", () => {
    expect(effectiveSocialEditorialGuidance("Cascadia", { editorialGuidance: "My deliberate custom wording." }))
      .toBe("My deliberate custom wording.");
    expect(effectiveSocialEditorialGuidance("Cascadia", { editorialGuidance: null })).toContain(ARTIST_EDITORIAL_GUIDANCE);
  });
  it("preserves editorial choices on a perspective-only update or omitted fields", () => {
    const saved = { editorialApproach: "artist", editorialGuidance: "Keep my warmth and uncertainty." };
    expect(mergeSocialEditorialSettings(saved, { person: "first", authorPerspective: "individual" })).toEqual(saved);
    expect(mergeSocialEditorialSettings(saved, { editorialApproach: "general" })).toEqual({ ...saved, editorialApproach: "general" });
    expect(saved.editorialGuidance).toBe("Keep my warmth and uncertainty.");
    expect(mergeSocialEditorialSettings(null, {})).toEqual({ editorialApproach: "auto", editorialGuidance: null });
  });
  it("restores only guidance when deliberately cleared", () => {
    expect(mergeSocialEditorialSettings({ editorialApproach: "artist", editorialGuidance: "Custom" }, { editorialGuidance: "  " }))
      .toEqual({ editorialApproach: "artist", editorialGuidance: null });
  });
  it.each([{ editorialApproach: "first_person" }, { editorialApproach: null }, { editorialGuidance: 1 }, { editorialGuidance: "x".repeat(8001) }])("rejects invalid settings instead of silently truncating or resetting", body => {
    expect(() => mergeSocialEditorialSettings(null, body)).toThrow("Choose a valid editorial approach");
  });
  it("does not turn fundraiser style guidance into campaign facts", () => {
    expect(ARTIST_EDITORIAL_GUIDANCE).toContain("not a factual source");
    expect(ARTIST_EDITORIAL_GUIDANCE).toContain("Never turn proceeds into revenue, profit");
    expect(ARTIST_EDITORIAL_GUIDANCE).not.toMatch(/PorchLight|MERRYMERRY|volunteered for years|\$125/);
  });
});
