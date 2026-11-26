import { describe, expect, it } from "vitest";
import { buildRotation, canonicalCatalogUrl, changeTopics, matchesTopics, mergeAssetTags, normalizeTopics, zonedPostingDate, type RotationInput } from "./catalog";

const input: RotationInput = {
  startDate: "2027-03-12", numberOfDays: 12, postingTime: "09:30", timeZone: "America/Los_Angeles",
  includeSaturday: true, includeSunday: true, assetIds: ["gas-station", "coast", "city"], accountIds: ["ig", "li"],
};
describe("catalog classification", () => {
  it("normalizes reusable independent labels without conflating product associations", () => {
    expect(normalizeTopics([" Product ", "Landscapes", "product", "Gas   stations"])).toEqual(["Product", "Landscapes", "Gas stations"]);
    expect(matchesTopics({ topics: ["Product", "Gas stations"] }, ["product", "Gas stations"], "all")).toBe(true);
    expect(matchesTopics({ topics: ["Product"] }, ["product", "Cityscapes"], "all")).toBe(false);
    expect(matchesTopics({ topics: ["Product"] }, ["product", "Cityscapes"], "any")).toBe(true);
    expect(matchesTopics(null, [], "all")).toBe(true);
  });
  it("preserves seasonal and location tags in partial edits and scoped bulk changes", () => {
    const tags = { seasons: ["Winter"], locations: ["Oregon"], topics: ["Product", "City"] };
    expect(mergeAssetTags(tags, { topics: ["Gas stations"] })).toEqual({ ...tags, topics: ["Gas stations"] });
    expect(changeTopics(tags, ["Gas stations", "PRODUCT"], ["city"])).toEqual({ ...tags, topics: ["Product", "Gas stations"] });
    expect(mergeAssetTags(tags, null)).toEqual(tags);
    expect(mergeAssetTags(tags, { seasons: [] })).toEqual({ ...tags, seasons: [] });
    expect(() => normalizeTopics(["x".repeat(81)])).toThrow();
  });
});
describe("catalog URL identity", () => {
  it("deduplicates fragments, tracking, hostname casing and trailing slashes", () => {
    expect(canonicalCatalogUrl("https://www.EXAMPLE.com/Print/?utm_source=fb#buy")).toBe("https://example.com/Print");
    expect(canonicalCatalogUrl("https://example.com/a?b=2&a=1")).toBe(canonicalCatalogUrl("https://example.com/a?a=1&b=2"));
  });
  it("preserves semantic query parameters and case-sensitive artwork paths", () => {
    expect(canonicalCatalogUrl("https://example.com/art?id=1")).not.toBe(canonicalCatalogUrl("https://example.com/art?id=2"));
    expect(canonicalCatalogUrl("https://example.com/Print")).not.toBe(canonicalCatalogUrl("https://example.com/print"));
    expect(() => canonicalCatalogUrl("javascript:alert(1)")).toThrow();
    expect(() => canonicalCatalogUrl("https://user:pass@example.com/a")).toThrow();
  });
});
describe("saved daily rotation", () => {
  it("is deterministic across reopening and deliberately changes with a new seed", () => {
    expect(buildRotation(input, "saved", "plan")).toEqual(buildRotation(input, "saved", "plan"));
    expect(buildRotation(input, "saved", "plan").days).not.toEqual(buildRotation(input, "reshuffle", "plan").days);
  });
  it("finishes every pass before repeats and never repeats adjacent multi-print days", () => {
    const days = buildRotation({ ...input, numberOfDays: 365 }, "balanced", "plan").days;
    for (let i = 0; i + 3 <= days.length; i += 3) expect(new Set(days.slice(i, i + 3).map(d => d.assetId)).size).toBe(3);
    for (let i = 1; i < days.length; i++) expect(days[i].assetId).not.toBe(days[i - 1].assetId);
    const counts = input.assetIds.map(a => days.filter(d => d.assetId === a).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(days).toHaveLength(365);
  });
  it("does not truncate a single-print campaign above prior platform/run caps", () => {
    const plan = buildRotation({ ...input, assetIds: ["gas-station"], numberOfDays: 365 }, "single", "id");
    expect(plan.days).toHaveLength(365);
    expect(new Set(plan.days.map(d => d.assetId))).toEqual(new Set(["gas-station"]));
    expect(plan.days.length * plan.accountIds.length).toBe(730);
  });
  it("shows unfeatured prints for short runs and keeps one print across accounts each day", () => {
    const plan = buildRotation({ ...input, numberOfDays: 1 }, "short", "id");
    expect(plan.uncoveredAssetIds).toHaveLength(2);
    expect([...plan.uncoveredAssetIds, plan.days[0].assetId].sort()).toEqual([...input.assetIds].sort());
    expect(plan.days[0]).toHaveProperty("scheduledAt");
    expect(plan.accountIds).toEqual(["ig", "li"]);
  });
  it("includes an eligible start day and skips each weekend option independently", () => {
    const plan = buildRotation({ ...input, startDate: "2027-03-13", numberOfDays: 3, includeSaturday: false, includeSunday: false }, "weekdays", "id");
    expect(plan.days.map(d => d.date)).toEqual(["2027-03-15", "2027-03-16", "2027-03-17"]);
    const sunday = buildRotation({ ...input, startDate: "2027-03-13", numberOfDays: 1, includeSaturday: false }, "weekdays", "id");
    expect(sunday.days[0].date).toBe("2027-03-14");
  });
  it("recalculates UTC offsets across both daylight-saving transitions", () => {
    expect(zonedPostingDate("2027-03-13", "09:30", input.timeZone)).toBe("2027-03-13T17:30:00.000Z");
    expect(zonedPostingDate("2027-03-14", "09:30", input.timeZone)).toBe("2027-03-14T16:30:00.000Z");
    expect(zonedPostingDate("2027-11-06", "09:30", input.timeZone)).toBe("2027-11-06T16:30:00.000Z");
    expect(zonedPostingDate("2027-11-07", "09:30", input.timeZone)).toBe("2027-11-07T17:30:00.000Z");
    expect(zonedPostingDate("2027-11-07", "01:30", input.timeZone)).toBe("2027-11-07T08:30:00.000Z");
    expect(() => zonedPostingDate("2027-03-14", "02:30", input.timeZone)).toThrow("does not exist");
  });
  it("rejects invalid dates, durations and zones; deduplicates exact asset/account selections", () => {
    expect(() => buildRotation({ ...input, startDate: "2027-02-30" }, "", "")).toThrow();
    expect(() => buildRotation({ ...input, numberOfDays: 366 }, "", "")).toThrow();
    expect(() => buildRotation({ ...input, timeZone: "invalid" }, "", "")).toThrow();
    const plan = buildRotation({ ...input, assetIds: ["a", "a"], accountIds: ["ig", "ig"] }, "x", "id");
    expect(plan.assetIds).toEqual(["a"]);
    expect(plan.accountIds).toEqual(["ig"]);
  });
});
