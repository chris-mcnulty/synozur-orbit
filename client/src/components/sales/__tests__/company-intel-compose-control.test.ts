import { describe, expect, it } from "vitest";
import { effectiveIncludeCompanyIntel, freshnessLabel, type ProspectCompanyIntel } from "../company-intel-compose-control";

const company = (stale: boolean): ProspectCompanyIntel => ({
  kind: "competitor", id: "c", name: "Acme", basis: "domain", freshAt: null, stale, paused: false,
  refreshQueued: false, hasSummary: true, fingerprint: "f".repeat(64),
});

describe("company intel compose control", () => {
  it("defaults on only for recent data, respects an explicit choice, and is off without a match", () => {
    expect(effectiveIncludeCompanyIntel(company(false), undefined)).toBe(true);
    expect(effectiveIncludeCompanyIntel(company(true), undefined)).toBe(false);
    expect(effectiveIncludeCompanyIntel(company(true), true)).toBe(true);
    expect(effectiveIncludeCompanyIntel(company(false), false)).toBe(false);
    expect(effectiveIncludeCompanyIntel(null, true)).toBe(false);
  });

  it("describes freshness in days", () => {
    const now = new Date("2026-12-10T12:00:00Z").getTime();
    expect(freshnessLabel(new Date(now - 3 * 86_400_000).toISOString(), now)).toBe("Updated 3 days ago");
    expect(freshnessLabel(new Date(now - 3600_000).toISOString(), now)).toBe("Updated today");
    expect(freshnessLabel(null, now)).toBe("Never refreshed");
  });
});
