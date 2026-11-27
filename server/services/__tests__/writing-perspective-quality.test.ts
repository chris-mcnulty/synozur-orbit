import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../ai-provider", () => ({ completeForFeature: vi.fn() }));
import { completeForFeature } from "../ai-provider";
import { ensureSocialCopyQuality, SocialCopyQualityError } from "../social-copy-quality";
import { ensureAssetSummaryQuality, AssetSummaryQualityError } from "../asset-summary-quality";
import { findWritingPerspectiveViolations, narratorProse } from "@shared/writing-perspective";

const ai = vi.mocked(completeForFeature);
const reply = (text: string) => ({ text, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, model: "test" });
const social = { platform: "linkedin", tenantDomain: "test.example" };

beforeEach(() => vi.resetAllMocks());

describe("narrator detection", () => {
  it("accepts I/my copy in an individual draft and flags corporate we/our", () => {
    expect(findWritingPerspectiveViolations(
      "I painted this series over the winter. My studio light changed the palette for the last three canvases.",
      "first_person_individual")).toEqual([]);
    expect(findWritingPerspectiveViolations(
      "We painted this series over the winter. Our studio light changed the palette for the last three canvases.",
      "first_person_individual")[0]).toMatch(/company we\/our.*individual/);
  });

  it("accepts we/our copy in a company draft and flags individual I/my", () => {
    expect(findWritingPerspectiveViolations(
      "We rebuilt the onboarding flow this quarter. Our support queue is shorter as a result.",
      "first_person_company")).toEqual([]);
    expect(findWritingPerspectiveViolations(
      "I rebuilt the onboarding flow this quarter. My support queue is shorter as a result.",
      "first_person_company")[0]).toMatch(/individual I\/my.*company/);
  });

  it("flags first-person narration in third-person brand copy but allows addressing the reader", () => {
    expect(findWritingPerspectiveViolations(
      "Acme rebuilt the onboarding flow this quarter. You can try the new setup from the dashboard today.",
      "third_person")).toEqual([]);
    expect(findWritingPerspectiveViolations(
      "We rebuilt the onboarding flow this quarter, and I think our customers will notice quickly.",
      "third_person")[0]).toMatch(/first person.*third-person/);
  });

  it("ignores quotations, attributed speech, URLs, handles and the country US", () => {
    const text = [
      'Acme published the 2026 field study.',
      '"We spent our whole budget on this and we would do it again," one customer wrote.',
      "According to the CFO, we should expect our costs to fall.",
      "> We loved it. Our team uses it daily.",
      "Read it at https://example.com/we/our/report or ask @weareacme. It covers teams across the US and Canada.",
    ].join("\n");
    expect(narratorProse(text)).not.toMatch(/\b(?:we|our)\b/i);
    expect(findWritingPerspectiveViolations(text, "third_person")).toEqual([]);
    expect(findWritingPerspectiveViolations(text, "first_person_individual")).toEqual([]);
  });

  it("does not treat roman numerals as an I narrator", () => {
    expect(findWritingPerspectiveViolations(
      "Phase I of the Acme rollout ends in May. Part I of the guide covers Type I errors for the analytics team.",
      "third_person")).toEqual([]);
  });

  it("stays silent on sparse or ambiguous copy and when no perspective is resolved", () => {
    expect(findWritingPerspectiveViolations("We open Friday.", "first_person_individual")).toEqual([]);
    expect(findWritingPerspectiveViolations("Join us at booth 12 for the launch demo this week.", "third_person")).toEqual([]);
    expect(findWritingPerspectiveViolations(
      "We rebuilt the onboarding flow and our team shipped it.", null)).toEqual([]);
    // A single stray plural in otherwise individual copy is not a narrator switch.
    expect(findWritingPerspectiveViolations(
      "I finished the last canvas on Sunday. My partner and I hung it together and we celebrated with dinner.",
      "first_person_individual")).toEqual([]);
  });
});

describe("social copy narrator repair", () => {
  const corporate = "We painted this series over the winter. Our studio light changed the palette for the last three canvases.";

  it("leaves matching copy unchanged without calling AI", async () => {
    const content = "I painted this series over the winter. My studio light changed the palette for the last three canvases.";
    expect(await ensureSocialCopyQuality({ ...social, content, writingPerspective: "first_person_individual" })).toBe(content);
    expect(ai).not.toHaveBeenCalled();
  });

  it("does not check narrator when no perspective is supplied (existing callers unchanged)", async () => {
    expect(await ensureSocialCopyQuality({ ...social, content: corporate })).toBe(corporate);
    expect(ai).not.toHaveBeenCalled();
  });

  it("makes one source-preserving repair with narrator guidance", async () => {
    const fixed = "I painted this series over the winter. My studio light changed the palette for the last three canvases.";
    ai.mockResolvedValue(reply(fixed));
    expect(await ensureSocialCopyQuality({ ...social, content: corporate, writingPerspective: "first_person_individual" })).toBe(fixed);
    expect(ai).toHaveBeenCalledTimes(1);
    const [, prompt] = ai.mock.calls[0];
    expect(prompt).toContain("narrator switched to company we/our");
    expect(prompt).toContain("Narrator repair");
    expect(prompt).toContain("Leave quotations and attributed speech exactly as written");
    expect(prompt).toContain("without inventing personal experience");
    expect(prompt).toContain("ONLY factual source");
  });

  it("rejects a repair that still switches narrator, without retrying", async () => {
    ai.mockResolvedValue(reply(corporate));
    await expect(ensureSocialCopyQuality({ ...social, content: corporate, writingPerspective: "first_person_individual" }))
      .rejects.toThrow(/narrator switched/);
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it("rejects a repair that invents first-person experience or extra material", async () => {
    const content = "Acme shipped the new scheduler today. We think our customers will like it a lot.";
    ai.mockResolvedValue(reply(
      "Acme shipped the new scheduler today after the founders spent years living with this exact pain in their own previous companies and finally deciding to fix it for everyone else too.",
    ));
    const err = await ensureSocialCopyQuality({ ...social, content, writingPerspective: "third_person" }).catch(e => e);
    expect(err).toBeInstanceOf(SocialCopyQualityError);
    expect(err.message).toContain("narrator repair added claims or material");
  });

  it("fails explicitly when the repair is unavailable", async () => {
    ai.mockRejectedValue(new Error("down"));
    const err = await ensureSocialCopyQuality({ ...social, content: corporate, writingPerspective: "first_person_individual" }).catch(e => e);
    expect(err).toBeInstanceOf(SocialCopyQualityError);
    expect(err.message).toContain("repair unavailable");
    expect(err.message).toContain("No affected copy was saved");
  });

  it("rejects a narrator repair that alters a quotation", async () => {
    const content = 'We shipped the new scheduler today and our team is proud. "It saved me an hour," said one customer.';
    ai.mockResolvedValue(reply('Acme shipped the new scheduler today and the team is proud. "It saved an hour," said one customer.'));
    await expect(ensureSocialCopyQuality({ ...social, content, writingPerspective: "third_person" }))
      .rejects.toThrow(/protected facts/);
  });
});

describe("asset summary narrator repair", () => {
  const draft = "In this post we walk through how our team cut onboarding from 14 days to 5.";

  it("returns a matching summary unchanged", async () => {
    const ok = "The post walks through how Acme cut onboarding from 14 days to 5.";
    expect(await ensureAssetSummaryQuality(ok, "third_person")).toBe(ok);
    expect(ai).not.toHaveBeenCalled();
  });

  it("repairs once while preserving numbers", async () => {
    const fixed = "The post walks through how the team cut onboarding from 14 days to 5.";
    ai.mockResolvedValue(reply(fixed));
    expect(await ensureAssetSummaryQuality(draft, "third_person")).toBe(fixed);
    expect(ai.mock.calls[0][1]).toContain("Narrator repair");
  });

  it("rejects a repair that drops protected numbers or still uses we", async () => {
    ai.mockResolvedValue(reply("The post walks through how the team cut onboarding time."));
    await expect(ensureAssetSummaryQuality(draft, "third_person")).rejects.toThrow(AssetSummaryQualityError);
    ai.mockResolvedValue(reply(draft));
    await expect(ensureAssetSummaryQuality(draft, "third_person")).rejects.toThrow(/narrator switched/);
  });

  it("does not check narrator without a resolved perspective", async () => {
    expect(await ensureAssetSummaryQuality(draft)).toBe(draft);
    expect(ai).not.toHaveBeenCalled();
  });
});

describe("review regressions", () => {
  it("ignores ASCII single-quoted speech without confusing contractions or possessives", () => {
    const text = "Acme shipped the scheduler to the teams' leads. One reviewer said nothing else, just 'We love it, our whole crew uses it and we won't go back.' It's live now for every customer.";
    expect(findWritingPerspectiveViolations(text, "third_person")).toEqual([]);
    expect(narratorProse("It's the teams' plan; we don't wait and our crew ships weekly.")).toMatch(/\bwe\b/);
    expect(findWritingPerspectiveViolations(
      "We don't wait for permission. Our crew ships weekly and it's the teams' favorite habit.",
      "third_person")).not.toEqual([]);
  });

  it("rejects a narrator repair that rewrites single-quoted speech", async () => {
    const content = "We shipped the scheduler today and our team is proud. One customer: 'It saved me an hour every week.'";
    ai.mockResolvedValue(reply("Acme shipped the scheduler today and the team is proud. One customer: 'It saved an hour every week.'"));
    await expect(ensureSocialCopyQuality({ ...social, content, writingPerspective: "third_person" }))
      .rejects.toThrow(/protected facts/);
  });

  it("accepts a valid singular-to-company summary repair that drops sentence-initial My and I'm", async () => {
    const draft = "My guide shows how I cut onboarding at Acme from 14 days to 5. I'm sharing the checklist I used.";
    const fixed = "Our guide shows how we cut onboarding at Acme from 14 days to 5. We are sharing the checklist we used.";
    ai.mockResolvedValue(reply(fixed));
    expect(await ensureAssetSummaryQuality(draft, "first_person_company")).toBe(fixed);
  });

  it("accepts a valid singular-to-third-person summary repair but still protects real names", async () => {
    const draft = "My guide shows how I cut onboarding at Acme from 14 days to 5. I'm sharing the checklist.";
    ai.mockResolvedValue(reply("The guide shows how onboarding at Acme went from 14 days to 5, with the checklist."));
    expect(await ensureAssetSummaryQuality(draft, "third_person")).toContain("Acme");
    ai.mockResolvedValue(reply("The guide shows how onboarding went from 14 days to 5, with the checklist."));
    await expect(ensureAssetSummaryQuality(draft, "third_person")).rejects.toThrow(/protected facts, names/);
  });

  it("narrator-only mode ignores other editorial patterns", async () => {
    const content = "This isn't a dashboard. It's a plan for the 12 studio pieces I finished this winter.";
    expect(await ensureSocialCopyQuality({ ...social, content, writingPerspective: "first_person_individual", narratorOnly: true })).toBe(content);
    expect(ai).not.toHaveBeenCalled();
  });
});
