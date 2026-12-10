import { describe, expect, it } from "vitest";
import { buildAssetLinkRules, displayTitle, repairAssetLinks } from "../email-asset-links";

const CTA = "https://orion.synozur.com/finops-for-ai?utm_source=email&amp;utm_campaign=finops";
const MODEL = { title: "FinOps for AI Maturity Model | Free AI Spend Assessment | The Synozur Alliance", url: "https://www.synozur.com/models/finops-for-ai-maturity-model" };
const PAPER = { title: "Where the Operating Model Meets the Budget | The Synozur Alliance", url: "https://www.synozur.com/white-papers/where-the-operating-model-meets-the-budget" };
const button = (href: string, text: string) =>
  `<table><tr><td bgcolor="#810FFB"><a href="${href}" style="display:inline-block">${text}</a></td></tr></table>`;

// Shape of the real FinOps newsletter: the CTA URL reused for the white paper's button.
const finopsEmail = `<table><tr><td><p>The <strong>FinOps for AI Maturity Model</strong> covers six dimensions.</p></td></tr>
<tr><td>${button(CTA, "Take the 10-question assessment")}</td></tr>
<tr><td><p>If you would rather read first, our white paper, <strong>Where the Operating Model Meets the Budget</strong>, explains why AI spend behaves like labor.</p></td></tr>
<tr><td>${button(CTA, "See where you stand")}</td></tr></table>`;

describe("repairAssetLinks", () => {
  it("points the white paper's button at the white paper and keeps the call to action", () => {
    const out = repairAssetLinks(finopsEmail, [MODEL, PAPER]);
    expect(out.repaired).toBe(1);
    const hrefs = Array.from(out.html.matchAll(/href="([^"]+)"/g)).map(m => m[1]);
    expect(hrefs).toEqual([CTA, PAPER.url]);
    // The maturity model is promoted by the deliberate assessment button.
    expect(out.unlinkedAssets).toEqual([]);
  });

  it("never changes the first use of a link", () => {
    const html = `<p>Where the Operating Model Meets the Budget</p>${button(CTA, "Read")}`;
    const out = repairAssetLinks(html, [PAPER]);
    expect(out.html).toBe(html);
    expect(out.repaired).toBe(0);
  });

  it("leaves a repeated link alone when its section names no selected asset or more than one", () => {
    const html = `${button(CTA, "One")}<p>Unrelated copy.</p>${button(CTA, "Two")}`;
    expect(repairAssetLinks(html, [PAPER]).html).toBe(html);
    const both = `${button(CTA, "One")}<p>FinOps for AI Maturity Model and Where the Operating Model Meets the Budget</p>${button(CTA, "Two")}`;
    expect(repairAssetLinks(both, [MODEL, PAPER]).html).toBe(both);
  });

  it("does not move a link to an asset the email already links", () => {
    const html = `${button(PAPER.url, "Paper")}${button(CTA, "One")}<p>Where the Operating Model Meets the Budget</p>${button(CTA, "Two")}`;
    expect(repairAssetLinks(html, [PAPER]).repaired).toBe(0);
  });

  it("reports assets the email neither links nor promotes", () => {
    const html = `<p>Nothing about the paper.</p>${button(CTA, "Go")}`;
    expect(repairAssetLinks(html, [PAPER]).unlinkedAssets).toEqual(["Where the Operating Model Meets the Budget"]);
  });

  it("escapes ampersands in the asset URL", () => {
    const asset = { title: "Where the Operating Model Meets the Budget", url: "https://x.example/p?a=1&b=2" };
    const out = repairAssetLinks(`${button(CTA, "A")}<p>Where the Operating Model Meets the Budget</p>${button(CTA, "B")}`, [asset]);
    expect(out.html).toContain('href="https://x.example/p?a=1&amp;b=2"');
    expect(out.unlinkedAssets).toEqual([]);
  });
});

describe("buildAssetLinkRules", () => {
  it("lists each asset with its own URL and limits the CTA URL to the primary button", () => {
    const rules = buildAssetLinkRules([MODEL, PAPER, { title: "No link", url: null }], "Take it → https://orion.example");
    expect(rules).toContain(`"Where the Operating Model Meets the Budget" → ${PAPER.url}`);
    expect(rules).toContain("only for the primary call-to-action button");
    expect(rules).not.toContain("No link");
  });

  it("is empty when no asset has a URL", () => {
    expect(buildAssetLinkRules([{ title: "X", url: null }], null)).toBe("");
  });

  it("drops site-name suffixes from page titles", () => {
    expect(displayTitle(PAPER.title)).toBe("Where the Operating Model Meets the Budget");
  });
});
