import { describe, expect, it } from "vitest";
import { matchesTopicFilter, mergeTopicDimensions, selectionForContext, toggleSelectedId } from "./catalog-selection";

describe("catalog selection and topic behavior", () => {
  it("keeps explicit selections when adding and removing IDs across pages", () => {
    const pageOne = toggleSelectedId([], "print-a");
    const acrossPages = toggleSelectedId(pageOne, "print-b");
    expect(acrossPages).toEqual(["print-a", "print-b"]);
    expect(toggleSelectedId(acrossPages, "print-a")).toEqual(["print-b"]);
  });

  it("discards IDs when the tenant or market context changes", () => {
    expect(selectionForContext(["print-a", "print-b"], "tenant-a:market-1", "tenant-a:market-1")).toEqual(["print-a", "print-b"]);
    expect(selectionForContext(["print-a"], "tenant-a:market-1", "tenant-b:market-1")).toEqual([]);
  });

  it("supports any and all topic matching", () => {
    expect(matchesTopicFilter(["Product", "Gas stations"], ["product", "gas stations"], "all")).toBe(true);
    expect(matchesTopicFilter(["Product", "Landscapes"], ["Product", "Cityscapes"], "any")).toBe(true);
    expect(matchesTopicFilter(["Product", "Landscapes"], ["Product", "Cityscapes"], "all")).toBe(false);
    expect(matchesTopicFilter(["Product", "Landscapes"], ["Product", "Landscapes"], "all")).toBe(true);
  });

  it("changes topics without dropping seasons or locations", () => {
    expect(mergeTopicDimensions(
      { topics: ["Product", "Landscapes"], seasons: ["Summer"], locations: ["Coast"] },
      ["Cityscapes"], ["Product"],
    )).toEqual({ topics: ["Landscapes", "Cityscapes"], seasons: ["Summer"], locations: ["Coast"] });
  });
});
