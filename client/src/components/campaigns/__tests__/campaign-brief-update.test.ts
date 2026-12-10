import { describe, expect, it } from "vitest";
import { addProposal, appendProposal, replaceProposal } from "../CampaignBriefUpdate";

describe("brief update proposals", () => {
  it("skips replacements the campaign already matches", () => {
    expect(replaceProposal("name", "Name", "NY  Launch", "ny launch", "quote")).toBeNull();
    expect(replaceProposal("name", "Name", "Old", "New", "quote")).toMatchObject({ kind: "replace", current: "Old", proposed: "New" });
  });

  it("needs a quoted passage", () => {
    expect(replaceProposal("name", "Name", "Old", "New", undefined)).toBeNull();
    expect(addProposal("industries", "Industries", [], ["Finance"], undefined)).toBeNull();
  });

  it("only proposes list items the campaign doesn't have", () => {
    const p = addProposal("industries", "Industries", ["Finance"], ["finance", "Legal", "Legal "], "quote");
    expect(p).toMatchObject({ kind: "add", proposed: ["Legal", "Legal "] });
    expect(addProposal("industries", "Industries", ["Finance"], ["FINANCE"], "quote")).toBeNull();
  });

  it("only appends lines not already in the text", () => {
    const p = appendProposal("description", "Details", "Audience: CFOs in NYC", ["Audience: CFOs in NYC", "Themes: AI", null], "quote");
    expect(p).toMatchObject({ kind: "append", proposed: "Themes: AI" });
    expect(appendProposal("description", "Details", "Themes: AI", ["Themes: AI"], "quote")).toBeNull();
  });
});
