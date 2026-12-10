import { describe, expect, it } from "vitest";
import { detectSeoTitleSuffix } from "./seo-title-suffix";

const url = "https://www.synozur.com/white-papers/where-the-operating-model-meets-the-budget";

describe("detectSeoTitleSuffix", () => {
  it("finds a company pipe suffix", () => {
    expect(detectSeoTitleSuffix("Where the Operating Model Meets the Budget | The Synozur Alliance", { url })).toEqual({
      clipped: "Where the Operating Model Meets the Budget",
      suffix: " | The Synozur Alliance",
    });
  });

  it("clips SEO taglines between pipes as well", () => {
    expect(detectSeoTitleSuffix("FinOps for AI Maturity Model | Free AI Spend Assessment | The Synozur Alliance", { url })?.clipped)
      .toBe("FinOps for AI Maturity Model");
  });

  it("finds pipe suffixes even without knowing the brand", () => {
    expect(detectSeoTitleSuffix("Quarterly Planning Guide | Acme")?.clipped).toBe("Quarterly Planning Guide");
  });

  it("finds dash suffixes only when they name the site or company", () => {
    expect(detectSeoTitleSuffix("Polaris 065: Licensing and Sovereignty – Synozur", { url })?.clipped)
      .toBe("Polaris 065: Licensing and Sovereignty");
    expect(detectSeoTitleSuffix("Copilot Rollout — The Synozur Alliance", { brandNames: ["The Synozur Alliance"] })?.clipped)
      .toBe("Copilot Rollout");
    expect(detectSeoTitleSuffix("Reboot Before You Résumé - Keith Anderson", { url })).toBeNull();
    expect(detectSeoTitleSuffix("AI Spend - What Changed", {})).toBeNull();
  });

  it("handles short product names", () => {
    expect(detectSeoTitleSuffix("Vega | The Synozur Alliance", { url })?.clipped).toBe("Vega");
    expect(detectSeoTitleSuffix("Vega - The Synozur Alliance Company OS", { url })?.clipped).toBe("Vega");
    expect(detectSeoTitleSuffix("Synozur Bookings - AI Strategy and Design", { url })).toBeNull();
  });

  it("leaves clean titles and very short heads alone", () => {
    expect(detectSeoTitleSuffix("Microsoft put a meter on AI spend", { url })).toBeNull();
    expect(detectSeoTitleSuffix("AI | The Synozur Alliance", { url })).toBeNull();
    expect(detectSeoTitleSuffix("", { url })).toBeNull();
  });
});
