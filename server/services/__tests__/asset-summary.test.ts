import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../ai-provider", () => ({ completeForFeature: vi.fn() }));
vi.mock("../../db", () => ({ db: {} }));
vi.mock("../headless-crawler", () => ({ isHeadlessAvailable: () => false, fetchPageHeadless: vi.fn() }));
vi.mock("../../utils/url-validator", () => ({
  validateUrlWithDnsCheck: vi.fn(async (url: string) => ({ isValid: true, normalizedUrl: url })),
}));

import { completeForFeature } from "../ai-provider";
import { extractContentFromUrl, generateContentSummary } from "../content-extraction";
import { SOCIAL_EDITORIAL_POLICY } from "../../prompts/social-editorial-policy";

const ai = vi.mocked(completeForFeature);
const reply = (text: string) => ({ text }) as Awaited<ReturnType<typeof completeForFeature>>;
const generate = () => generateContentSummary(
  "Acme review process", "Acme uses a weekly review.", "Acme assigns owners at its weekly review.",
  "https://example.com/review", "Use a warm, direct tenant voice. Unrelated brand revenue: $999.",
);

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe("asset summary generation", () => {
  it("returns clean first-pass output with tenant voice and the canonical style policy", async () => {
    const clean = "Acme assigns owners at its weekly review.";
    ai.mockResolvedValue(reply(clean));
    expect(await generate()).toBe(clean);
    expect(ai).toHaveBeenCalledTimes(1);
    const prompt = ai.mock.calls[0][1];
    expect(prompt).toContain(SOCIAL_EDITORIAL_POLICY);
    expect(prompt).toContain("warm, direct tenant voice");
    expect(prompt).toContain("NEVER evidence");
    expect(prompt).toContain("Only the supplied asset title, meta description and page content");
    expect(prompt).not.toContain("surprising stat");
    expect(prompt).not.toContain("150-250 words");
  });

  it.each([
    "What if the best review assigned owners? Acme assigns owners weekly.",
    "How can reviews assign owners? Acme assigns owners weekly.",
    "This isn't just a review, but also an owner assignment. Acme assigns owners weekly.",
    "This isn’t a dashboard. It’s a review. Acme assigns owners weekly.",
    "Acme assigns owners weekly. The future belongs to decisive teams.",
  ])("repairs a structural violation once: %s", async draft => {
    const clean = "Acme assigns owners weekly.";
    ai.mockResolvedValueOnce(reply(draft)).mockResolvedValueOnce(reply(clean));
    expect(await generate()).toBe(clean);
    expect(ai).toHaveBeenCalledTimes(2);
    const [, repairPrompt, repairOptions] = ai.mock.calls[1];
    expect(repairPrompt).toContain(JSON.stringify({ draft }));
    expect(repairPrompt).toContain("ONLY factual source");
    expect(repairPrompt).not.toContain("$999");
    expect(repairPrompt).not.toContain("https://example.com/review");
    expect(repairOptions?.systemPrompt).toContain(SOCIAL_EDITORIAL_POLICY);
    expect(repairOptions?.systemPrompt).not.toContain("Unrelated brand revenue");
  });

  it("fails explicitly after one unsuccessful repair, without returning rejected copy", async () => {
    ai.mockResolvedValue(reply("What if the best review assigned owners?"));
    await expect(generate()).rejects.toThrow("No summary was saved");
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it("fails explicitly when repair is unavailable without exposing provider details", async () => {
    ai.mockResolvedValueOnce(reply("What if reviews worked?"))
      .mockRejectedValueOnce(new Error("private provider error"));
    await expect(generate()).rejects.toThrow("repair unavailable");
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it("rejects empty generated or repaired output", async () => {
    ai.mockResolvedValue(reply("  "));
    await expect(generate()).rejects.toThrow("empty summary");
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it("retains even short source text and requests restrained sparse-source copy", async () => {
    ai.mockResolvedValue(reply("Acme hosts a review."));
    await generateContentSummary("Review", "", "Acme hosts a review.", "", "Use my voice.");
    const prompt = ai.mock.calls[0][1];
    expect(prompt).toContain("## Page Content\nAcme hosts a review.");
    expect(prompt).toContain("1-2 restrained sentences or less");
    expect(prompt).toContain("Never pad or invent statistics");
    await generateContentSummary("Review", "A weekly review.", "", "");
    expect(ai.mock.calls[1][1]).toContain("No full page content is available.");
  });

  const protectedDraft = 'What if reviews worked? Acme assigns 12 owners on May 6, 2026. Ada calls it “weekly review”. https://acme.test/review';
  const protectedRepair = 'Acme assigns 12 owners on May 6, 2026. Ada calls it “weekly review”. https://acme.test/review';
  it("accepts a targeted repair preserving names, numbers, dates, URLs and quotations", async () => {
    ai.mockResolvedValueOnce(reply(protectedDraft)).mockResolvedValueOnce(reply(protectedRepair));
    expect(await generate()).toBe(protectedRepair);
  });
  it.each([
    protectedRepair.replace("12", "13"),
    protectedRepair.replace("Acme", "Contoso"),
    protectedRepair.replace("Ada", "Grace"),
    protectedRepair.replace("2026", "2027"),
    protectedRepair.replace("/review", "/changed"),
    protectedRepair.replace("weekly review", "daily review"),
  ])("rejects fact-changing repairs: %s", async changed => {
    ai.mockResolvedValueOnce(reply(protectedDraft)).mockResolvedValueOnce(reply(changed));
    await expect(generate()).rejects.toThrow("protected facts");
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it("does not ban legitimate terminology or attributed rhetorical examples", async () => {
    const clean = 'Acme uses a robust estimator. Ada critiques “What if the best review worked?” and “This isn’t X. It’s Y.” as examples.';
    ai.mockResolvedValue(reply(clean));
    expect(await generate()).toBe(clean);
    expect(ai).toHaveBeenCalledTimes(1);
  });
});

describe("optional URL extraction summary", () => {
  it("keeps extracted material usable when the summary fails its repair", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      '<html><head><title>Acme review</title><meta name="description" content="A weekly owner review"></head><body><article>Acme assigns owners at a weekly review with its project team.</article></body></html>',
    )));
    ai.mockResolvedValue(reply("What if the best review worked?"));
    const result = await extractContentFromUrl("https://example.com/");
    expect(result.title).toBe("Acme review");
    expect(result.content).toContain("Acme assigns owners");
    expect(result.aiSummary).toBeNull();
    expect(ai).toHaveBeenCalledTimes(2);
  });
});
