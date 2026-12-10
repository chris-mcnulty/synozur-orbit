import { describe, expect, it } from "vitest";
import { buildComposePrompt, campaignBriefBlock, mergeDraftingNote } from "../outreach-composer-core";

describe("shared campaign brief in every draft", () => {
  it("includes goal, message, ask, notes and standing notes once for the whole campaign", () => {
    const block = campaignBriefBlock({
      goal: "Book meetings in New York next week", groupGoal: "Book meetings in New York next week",
      message: "Portfolio operations playbook", callToAction: "30-minute coffee", notes: "Tue-Thu only",
      draftingNotes: "I'm staying in Midtown.",
    });
    expect(block).toContain("Campaign goal: Book meetings in New York next week");
    expect(block).not.toContain("messaging group");
    expect(block).toContain("Key message: Portfolio operations playbook");
    expect(block).toContain("never ask the sender to restate");
    expect(block).toContain("Midtown");
    expect(campaignBriefBlock({})).toBe("");
  });

  it("adds a group goal rather than replacing the campaign goal", () => {
    const block = campaignBriefBlock({ goal: "Book meetings", groupGoal: "Re-engage former customers" });
    expect(block).toContain("Campaign goal: Book meetings");
    expect(block).toContain("Goal for this person's messaging group: Re-engage former customers");
  });

  it("puts the brief into the compose prompt", () => {
    const prompt = buildComposePrompt({
      channel: "email", stepNumber: 1, purpose: "intro", prospect: { name: "Dana Ortiz" },
      salesGoal: "Book meetings", campaignBrief: { goal: "Book meetings", message: "Playbook" },
    });
    expect(prompt).toContain("## Shared campaign brief");
    expect(prompt.match(/Campaign goal:/g)).toHaveLength(1);
  });

  it("remembers answers without duplicates or truncating old notes", () => {
    expect(mergeDraftingNote(null, "  In NYC Tue-Thu ")).toBe("In NYC Tue-Thu");
    expect(mergeDraftingNote("In NYC Tue-Thu", "in nyc   tue-thu")).toBeNull();
    expect(mergeDraftingNote("A", "B")).toBe("A\n\nB");
    expect(mergeDraftingNote("x".repeat(5999), "more")).toBeNull();
  });
});
