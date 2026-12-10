import { describe, expect, it } from "vitest";
import {
  assetLinkUrl, collateralPromptLines, engagementPromptLines, isAssetLinkToken, isCompleteReorder, isHostedFile, missingCollateralLinkFlag,
  normalizeKeyPoints, packAddProblem, pickCollateral, shareableLink, shouldRecordTimelineOpen, stripDocumentFraming, suggestKeyPoints, withAdvisory, type CollateralItem,
} from "../outreach-collateral-core";
import { buildOutreachContextBlock } from "../outreach-context-core";
import { nextComposeStep } from "../cadence-core";

const item = (over: Partial<CollateralItem>): CollateralItem => ({
  id: "i", label: null, injectAtStep: null, sortOrder: 0, keyPoints: [], title: "Paper", link: "https://example.com/p", isExternal: false, ...over,
});

describe("shareableLink", () => {
  it("accepts public web addresses only", () => {
    expect(shareableLink("https://example.com/paper")).toBe("https://example.com/paper");
    expect(shareableLink("/objects/uploads/paper.pdf")).toBeNull();
    expect(shareableLink("javascript:alert(1)")).toBeNull();
    expect(shareableLink("  ")).toBeNull();
  });
});

describe("pickCollateral", () => {
  const pack = [
    item({ id: "a", sortOrder: 2 }),
    item({ id: "b", sortOrder: 0 }),
    item({ id: "c", sortOrder: 1, link: null }),
    item({ id: "pinned", sortOrder: 3, injectAtStep: 3 }),
  ];
  it("features the item pinned to the step first", () => {
    expect(pickCollateral(pack, { stepNumber: 3 })?.id).toBe("pinned");
  });
  it("otherwise features the next unpinned item with a link, in pack order, not yet sent", () => {
    expect(pickCollateral(pack, { stepNumber: 1 })?.id).toBe("b");
    expect(pickCollateral(pack, { stepNumber: 2, alreadySent: ["b"] })?.id).toBe("a");
    expect(pickCollateral(pack, { stepNumber: 4, alreadySent: ["a", "b"] })).toBeNull();
  });
  it("honours an explicit choice or none", () => {
    expect(pickCollateral(pack, { stepNumber: 1, choice: "a" })?.id).toBe("a");
    expect(pickCollateral(pack, { stepNumber: 3, choice: "none" })).toBeNull();
    expect(pickCollateral(pack, { stepNumber: 1, choice: "gone" })).toBeNull();
  });
});

describe("key points", () => {
  it("trims, de-duplicates and caps them", () => {
    expect(normalizeKeyPoints(["  One  point ", "one point", "", "Two"])).toEqual(["One point", "Two"]);
    expect(normalizeKeyPoints(Array.from({ length: 12 }, (_, i) => `Point ${i}`))).toHaveLength(8);
    expect(normalizeKeyPoints(["x".repeat(500)])[0]).toHaveLength(300);
  });
  it("starts from the asset's summary sentences", () => {
    expect(suggestKeyPoints("AI spend grows fast. Most teams lack a baseline! Short. Finance and IT must share one view")).toEqual([
      "AI spend grows fast.", "Most teams lack a baseline!", "Finance and IT must share one view",
    ]);
    expect(suggestKeyPoints(null)).toEqual([]);
  });
});

describe("document framing in suggested key points", () => {
  it("states the idea instead of describing the document", () => {
    expect(suggestKeyPoints("This page argues those controls still depend on leadership decisions. It also lays out a governance split between finance and IT.")).toEqual([
      "Those controls still depend on leadership decisions.",
      "A governance split between finance and IT.",
    ]);
    expect(stripDocumentFraming("The white paper explains how leaders decide where AI creates value.")).toBe("How leaders decide where AI creates value.");
    expect(stripDocumentFraming("Leaders review spend against outcomes monthly.")).toBe("Leaders review spend against outcomes monthly.");
  });
});

describe("collateral in the draft prompt", () => {
  it("keeps mentions conversational instead of summarizing the piece", () => {
    const text = collateralPromptLines(item({ title: "AI FinOps", keyPoints: ["A", "B"] })).join("\n");
    expect(text).toContain("Do not summarize or review it");
    expect(text).toContain("the core argument is");
    expect(text).toContain("at most one idea");
  });
  it("sends it as a link, grounds claims in its key points, and never calls it attached", () => {
    const text = collateralPromptLines(item({ title: "AI FinOps", keyPoints: ["Inference is 70% of cost."] })).join("\n");
    expect(text).toContain("Link: https://example.com/p");
    expect(text).toContain("Never say it is attached");
    expect(text).toContain("- Inference is 70% of cost.");
  });
  it("credits an external article's source", () => {
    const text = collateralPromptLines(item({ isExternal: true, link: "https://www.hbr.org/ai-roi" })).join("\n");
    expect(text).toContain("an external article from hbr.org, not the sender's own work");
    expect(text).toContain("make no claims about its content");
  });
  it("names it without a link in a LinkedIn connection request", () => {
    const text = collateralPromptLines(item({ title: "AI FinOps" }), { connectRequest: true }).join("\n");
    expect(text).toContain("Mention it by name only; do not include a link.");
    expect(text).not.toContain("https://example.com/p");
  });
});

describe("seller's note in the outreach context", () => {
  it("is passed to drafts as authoritative sender context", () => {
    const block = buildOutreachContextBlock(null, [], [], "known", "Met at Money20/20; worried about GPU spend.");
    expect(block).toContain("Sender's note on why they're reaching out");
    expect(block).toContain(JSON.stringify("Met at Money20/20; worried about GPU spend."));
    expect(buildOutreachContextBlock(null, [], [], "known")).not.toContain("Sender's note");
  });
});

describe("pack rules", () => {
  const asset = (over: Record<string, unknown> = {}) => ({ id: "a1", status: "active", url: "https://example.com/p", ...over });
  it("accepts a public or uploaded, active asset that isn't already in the pack", () => {
    expect(packAddProblem(asset(), ["a0"])).toBeNull();
    // Uploaded files go out through each person's own link.
    expect(packAddProblem(asset({ url: null, fileUrl: "/objects/uploads/paper.pdf" }), [])).toBeNull();
  });
  it("refuses missing, archived, unsendable, duplicate assets and a full pack", () => {
    expect(packAddProblem(undefined, [])?.status).toBe(404);
    expect(packAddProblem(asset({ status: "archived" }), [])?.status).toBe(404);
    expect(packAddProblem(asset({ url: "/objects/uploads/paper.pdf" }), [])).toMatchObject({ status: 422, message: expect.stringContaining("nothing to send") });
    expect(packAddProblem(asset(), ["a1"])?.status).toBe(409);
    expect(packAddProblem(asset(), Array.from({ length: 20 }, (_, i) => `x${i}`))?.message).toContain("up to 20");
  });
  it("only accepts a reorder that lists every item once", () => {
    expect(isCompleteReorder(["a", "b"], ["b", "a"])).toBe(true);
    expect(isCompleteReorder(["a", "b"], ["a"])).toBe(false);
    expect(isCompleteReorder(["a", "b"], ["a", "a"])).toBe(false);
    expect(isCompleteReorder(["a", "b"], ["a", "c"])).toBe(false);
  });
});

describe("per-person links", () => {
  it("only accepts well-formed tokens and builds the person's link", () => {
    expect(isAssetLinkToken("A".repeat(32))).toBe(true);
    expect(isAssetLinkToken("A".repeat(31))).toBe(false);
    expect(isAssetLinkToken("../../etc/passwd-xxxxxxxxxxxxxxxxx")).toBe(false);
    expect(assetLinkUrl("tok", "https://orbit.example.com/")).toBe("https://orbit.example.com/d/tok");
  });
  it("treats only Orbit uploads as hosted files", () => {
    expect(isHostedFile("/objects/uploads/x.pdf")).toBe(true);
    expect(isHostedFile("https://example.com/x.pdf")).toBe(false);
    expect(isHostedFile(null)).toBe(false);
  });
  it("features an uploaded file it can host, and credits external sources by their own address", () => {
    expect(pickCollateral([item({ id: "f", link: null, hostedFile: true })], { stepNumber: 1 })?.id).toBe("f");
    const text = collateralPromptLines(item({ isExternal: true, link: "https://orbit.example.com/d/tok", sourceUrl: "https://hbr.org/x" })).join("\n");
    expect(text).toContain("from hbr.org");
    expect(text).toContain("Link: https://orbit.example.com/d/tok");
  });
  it("adds an open to the timeline the first time, then at most daily", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    expect(shouldRecordTimelineOpen(null, now)).toBe(true);
    expect(shouldRecordTimelineOpen(new Date("2026-12-01T09:00:00Z"), now)).toBe(false);
    expect(shouldRecordTimelineOpen(new Date("2026-11-30T11:00:00Z"), now)).toBe(true);
  });
  it("lets drafts build on what was opened without revealing tracking", () => {
    const lines = engagementPromptLines([{ title: "AI FinOps", lastOpenedAt: "2026-11-28T10:00:00Z" }]).join("\n");
    expect(lines).toContain('"AI FinOps", most recently 2026-11-28');
    expect(lines).toContain("Never say or imply that you know they opened");
    expect(engagementPromptLines([])).toEqual([]);
  });
  it("flags a draft missing the person's exact link", () => {
    expect(missingCollateralLinkFlag("See https://o.example/d/tok", "https://o.example/d/tok", "Paper")).toBeNull();
    // The review shows flag details, so the link to add is in the detail itself.
    expect(missingCollateralLinkFlag("See https://o.example/d/to", "https://o.example/d/tok", "Paper")).toMatchObject({
      flag: { kind: "collateral_link", detail: 'The draft doesn\'t include this person\'s link to "Paper". Add it before approving: https://o.example/d/tok' },
      fix: "Add it before approving: https://o.example/d/tok",
    });
    expect(missingCollateralLinkFlag("No link", null, "Paper")).toBeNull();
    // On edits it matches the token path, so a draft written on another host passes.
    expect(missingCollateralLinkFlag("See https://old.example/d/tok", "https://new.example/d/tok", "Paper", "/d/tok")).toBeNull();
    expect(withAdvisory({ pass: true, flags: [], suggestedFixes: [] }, null)).toEqual({ pass: true, flags: [], suggestedFixes: [] });
    const base = { pass: true, flags: [], suggestedFixes: [] as string[] };
    const merged = withAdvisory(base, missingCollateralLinkFlag("x", "https://o.example/d/tok", "Paper"));
    expect(merged.flags).toHaveLength(1);
    expect(base.flags).toHaveLength(0);
  });
});

describe("nextComposeStep", () => {
  it("drafts the lowest template step not yet done, and stays on a step while its draft is pending", () => {
    expect(nextComposeStep([1, 2, 3], [])).toBe(1);
    expect(nextComposeStep([1, 2, 3], [1])).toBe(2);
    expect(nextComposeStep([1, 2, 3], [1, 3])).toBe(2);
  });
  it("continues past the template, or counts up without one", () => {
    expect(nextComposeStep([1, 2], [1, 2])).toBe(3);
    expect(nextComposeStep([], [1, 2])).toBe(3);
    expect(nextComposeStep([], [])).toBe(1);
  });
});
