import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../ai-provider", () => ({ completeForFeature: vi.fn() }));
import { completeForFeature } from "../ai-provider";
import { ensureSocialCopyQuality, SocialCopyQualityError } from "../social-copy-quality";
import { socialGenerationErrorMessage } from "@shared/social-generation-error";
import { socialCopyLength } from "../social-copy-length";

const ai = vi.mocked(completeForFeature);
const opts = { platform: "linkedin", tenantDomain: "test.example" };
const reply = (text: string) => ({ text, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, model: "test" });

beforeEach(() => vi.resetAllMocks());

describe("bounded social copy repair", () => {
  it("leaves clean copy byte-for-byte unchanged without calling AI", async () => {
    const content = "The team removed one handoff.\n\nReview the release plan.";
    expect(await ensureSocialCopyQuality({ ...opts, content })).toBe(content);
    expect(ai).not.toHaveBeenCalled();
  });

  it("repairs the named pattern once and preserves facts, links and handles", async () => {
    const content = "This isn't a dashboard. It's a plan for 12 teams. Ask @acme: https://example.com/plan";
    const fixed = "The plan covers 12 teams. Ask @acme: https://example.com/plan";
    ai.mockResolvedValue(reply(fixed));
    expect(await ensureSocialCopyQuality({ ...opts, content })).toBe(fixed);
    expect(ai).toHaveBeenCalledTimes(1);
    const [, prompt, config] = ai.mock.calls[0];
    expect(prompt).toContain("binary reframe");
    expect(prompt).toContain("ONLY factual source");
    expect(prompt).toContain("unaffected sentences");
    expect(config?.tenantDomain).toBe(opts.tenantDomain);
    expect(config?.systemPrompt).toContain("Style rules supply NO facts");
  });

  it("rejects a still-bad repair without retrying or returning the original", async () => {
    ai.mockResolvedValue(reply("This isn't a dashboard. It's a plan."));
    await expect(ensureSocialCopyQuality({ ...opts, content: "This isn't a dashboard. It's a plan." }))
      .rejects.toThrow(SocialCopyQualityError);
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it.each([
    "The plan covers 99 teams. https://example.com/plan",
    "The plan covers 12 teams. https://evil.example/plan",
    "The plan covers 12 teams.",
    "The plan covers 12 teams and saves 50%. https://example.com/plan",
  ])("rejects changed or invented protected facts: %s", async (fixed) => {
    ai.mockResolvedValue(reply(fixed));
    await expect(ensureSocialCopyQuality({
      ...opts, content: "This isn't a dashboard. It's a plan for 12 teams. https://example.com/plan",
    })).rejects.toThrow("protected facts or links");
  });

  it("preserves quoted source material", async () => {
    const content = 'The author calls “This isn’t X. It’s Y.” a stock rhetorical setup.';
    expect(await ensureSocialCopyQuality({ ...opts, content })).toBe(content);
    expect(ai).not.toHaveBeenCalled();
  });

  it("repairs length violations and rechecks the platform limit", async () => {
    ai.mockResolvedValue(reply("A".repeat(281)));
    await expect(ensureSocialCopyQuality({
      ...opts, platform: "twitter", content: "B".repeat(290),
    })).rejects.toThrow("platform length limit");
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it("shortens an otherwise faithful X repair once more using its measured hashtag budget", async () => {
    const url = "https://example.com/event";
    const content = `Join 9 speakers. ${"a".repeat(270)} ${url}`;
    const first = `Join 9 speakers. ${"a".repeat(245)} ${url}`;
    const final = `Join 9 speakers for the roundtable. ${url}`;
    ai.mockResolvedValueOnce(reply(first)).mockResolvedValueOnce(reply(final));
    expect(await ensureSocialCopyQuality({
      ...opts, platform: "x", content, hashtags: ["TribalNet", "Minburn"],
    })).toBe(final);
    expect(ai).toHaveBeenCalledTimes(2);
    const prompt = ai.mock.calls[1][1];
    const tagCost = socialCopyLength("", "x", ["TribalNet", "Minburn"]);
    expect(prompt).toContain(`reserve ${tagCost} characters`);
    expect(prompt).toContain(`is ${280 - tagCost} weighted characters`);
    expect(prompt).toContain(`Current delivered length is ${socialCopyLength(first, "x", ["TribalNet", "Minburn"])}`);
    expect(prompt).toContain("originalDraft");
    expect(socialCopyLength(final, "x", ["TribalNet", "Minburn"])).toBeLessThanOrEqual(280);
  });

  it("still rejects changed protected facts during the extra shortening attempt", async () => {
    const content = `Join 9 speakers. ${"a".repeat(290)}`;
    ai.mockResolvedValueOnce(reply(content)).mockResolvedValueOnce(reply("Join 8 speakers."));
    await expect(ensureSocialCopyQuality({ ...opts, platform: "twitter", content }))
      .rejects.toThrow("protected facts or links");
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it("does not retry a length repair that also introduced an editorial violation", async () => {
    ai.mockResolvedValue(reply(`What if ${"a".repeat(290)}`));
    await expect(ensureSocialCopyQuality({ ...opts, platform: "twitter", content: "a".repeat(300) }))
      .rejects.toThrow("what-if opener");
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it("does not add extra repair attempts for other platforms", async () => {
    ai.mockResolvedValue(reply("a".repeat(3001)));
    await expect(ensureSocialCopyQuality({ ...opts, content: "b".repeat(3100) }))
      .rejects.toThrow("platform length limit");
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it("checks cancellation during the extra shortening attempt", async () => {
    const content = "a".repeat(300);
    let active = true;
    ai.mockResolvedValueOnce(reply(content)).mockImplementationOnce(async () => {
      active = false;
      return reply("Short enough.");
    });
    await expect(ensureSocialCopyQuality({
      ...opts, platform: "twitter", content,
      assertActive: () => { if (!active) throw new Error("cancelled"); },
    })).rejects.toThrow("cancelled");
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it("explains X length failures without exposing raw provider or database errors", () => {
    expect(socialGenerationErrorMessage(new SocialCopyQualityError("twitter", ["platform length limit (280)"], 2).message))
      .toContain("280-character limit");
    for (const error of [null, undefined, "private SQL credentials", "Provider token error"]) {
      expect(socialGenerationErrorMessage(error)).toBe("Post generation could not finish. No new posts were saved. Try generating again.");
    }
  });

  it("fails visibly if the repair provider fails", async () => {
    ai.mockRejectedValue(new Error("private provider details"));
    await expect(ensureSocialCopyQuality({ ...opts, content: "What if planning worked?" }))
      .rejects.toThrow("repair unavailable");
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it("checks cancellation before and after a repair", async () => {
    let active = true;
    const assertActive = () => { if (!active) throw new Error("cancelled"); };
    ai.mockImplementation(async () => {
      active = false;
      return reply("The plan assigns an owner.");
    });
    await expect(ensureSocialCopyQuality({
      ...opts, content: "What if planning worked?", assertActive,
    })).rejects.toThrow("cancelled");
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it.each([191, 220, 279, 280])("accepts valid X copy of %i characters without a needless repair", async (length) => {
    const content = "a".repeat(length);
    expect(await ensureSocialCopyQuality({ ...opts, platform: "twitter", content })).toBe(content);
    expect(ai).not.toHaveBeenCalled();
  });

  it("counts separately stored hashtags and the publisher's two-newline separator", async () => {
    const content = "a".repeat(260);
    ai.mockResolvedValue(reply("a".repeat(250)));
    expect(await ensureSocialCopyQuality({
      ...opts, platform: "x", content, hashtags: ["campaign", "#research"],
    })).toBe("a".repeat(250));
    expect(ai).toHaveBeenCalledTimes(1);
    expect(ai.mock.calls[0][1]).toContain('["campaign","#research"]');
  });

  it("does not reject a long raw URL that fits X's weighted limit", async () => {
    const content = `${"a".repeat(240)} https://example.com/${"long-path".repeat(30)}`;
    expect(content.length).toBeGreaterThan(280);
    expect(await ensureSocialCopyQuality({ ...opts, platform: "twitter", content })).toBe(content);
    expect(ai).not.toHaveBeenCalled();
  });

  it("still repairs slop in a valid-length X post", async () => {
    const content = `This isn't a dashboard. It's a plan. ${"a".repeat(175)}`;
    ai.mockResolvedValue(reply(`The plan assigns an owner. ${"a".repeat(175)}`));
    await ensureSocialCopyQuality({ ...opts, platform: "twitter", content });
    expect(ai).toHaveBeenCalledTimes(1);
    expect(ai.mock.calls[0][1]).toContain("binary reframe");
    expect(ai.mock.calls[0][1]).not.toContain("platform length limit");
  });
});
