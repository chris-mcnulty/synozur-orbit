import { describe, expect, it } from "vitest";
import {
  collateralPromptLines, isCompleteReorder, normalizeKeyPoints, packAddProblem, pickCollateral, shareableLink, suggestKeyPoints, type CollateralItem,
} from "../outreach-collateral-core";
import { buildOutreachContextBlock } from "../outreach-context-core";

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

describe("collateral in the draft prompt", () => {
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
  it("accepts a public, active asset that isn't already in the pack", () => {
    expect(packAddProblem(asset(), ["a0"])).toBeNull();
  });
  it("refuses missing, archived, link-less, duplicate assets and a full pack", () => {
    expect(packAddProblem(undefined, [])?.status).toBe(404);
    expect(packAddProblem(asset({ status: "archived" }), [])?.status).toBe(404);
    expect(packAddProblem(asset({ url: "/objects/uploads/paper.pdf" }), [])).toMatchObject({ status: 422, message: expect.stringContaining("no public link") });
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
