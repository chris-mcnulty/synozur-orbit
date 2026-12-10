import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({
  rows: [] as unknown[][],
  web: vi.fn(),
  apollo: vi.fn(),
  expand: vi.fn(),
}));

vi.mock("../../db", () => {
  const chain = (): any => ({
    from: chain, innerJoin: chain,
    where: async () => io.rows.shift() ?? [],
  });
  return { db: { select: chain } };
});
vi.mock("../prospect-contact-service", () => ({
  addCampaignMembership: vi.fn(), ensureContactForPerson: vi.fn(), getProspectsWithContacts: vi.fn(),
}));
vi.mock("../web-discovery-provider", () => ({
  searchWeb: io.web, isWebSearchAvailable: () => true, webDiscoveryReason: () => "",
}));
vi.mock("../salesnav-discovery-provider", () => ({
  searchSalesNavigator: vi.fn(), isSalesNavigatorAvailable: () => false, salesNavigatorReason: () => "",
  SalesNavDiscoveryError: class extends Error {},
}));
vi.mock("../apollo-discovery-provider", () => ({
  searchApollo: io.apollo, searchApolloCompaniesFirst: vi.fn(),
  isApolloAvailable: () => true, apolloReason: () => "",
  ApolloDiscoveryError: class extends Error {},
}));
vi.mock("../discovery-intent-expansion", () => ({ expandCriteria: io.expand }));

import { discoverProspects } from "../discovery-service";
import { extractJsonObject, normalizeParsedRequest, parsedRequestToCriteria, ProspectRequestError } from "../discovery-request-parser";
import { buildTitleFilterGroups, locationMatch } from "../hubspot-profile-search";

const campaign = {
  id: "campaign", tenantDomain: "test.example", targetPersonaIds: [],
  targetingFilter: { targetRoles: ["CIO"], industries: ["Insurance"], namedAccounts: ["Other"] },
};

beforeEach(() => {
  vi.clearAllMocks();
  io.rows = [[campaign], []];
  io.expand.mockImplementation(async (_tenant: string, criteria: unknown) => ({ criteria, detail: { method: "none" } }));
  io.apollo.mockResolvedValue({
    candidates: [{ name: "Dana Ortiz", title: "Operating Partner", companyName: "Northpoint Capital", geography: "New York, NY", source: "apollo" }],
    droppedCount: 0, appliedFilters: {},
  });
});

describe("plain-language prospect request", () => {
  const parsed = normalizeParsedRequest({
    roles: ["Operating Partner", "VP Portfolio Operations", "operating partner"],
    industries: ["Private Equity"],
    geographies: ["New York, NY"],
    segments: [],
    company: null,
  });

  it("cleans and de-duplicates the model's fields", () => {
    expect(parsed.roles).toEqual(["Operating Partner", "VP Portfolio Operations"]);
    expect(parsed.company).toBeNull();
    expect(normalizeParsedRequest({ roles: "CEO", company: "null" })).toMatchObject({ roles: [], company: null });
    expect(() => extractJsonObject("no json here")).toThrow(ProspectRequestError);
  });

  it("replaces the campaign targeting for one search without changing the campaign", async () => {
    const result = await discoverProspects("test.example", "campaign", {
      backend: "apollo", criteria: parsedRequestToCriteria(parsed),
    });
    const input = io.apollo.mock.calls[0][1];
    expect(input.criteria.roles).toEqual(["Operating Partner", "VP Portfolio Operations"]);
    expect(input.criteria.industries).toEqual(["Private Equity"]);
    expect(input.criteria.geographies).toEqual(["New York, NY"]);
    expect(input.namedAccounts).toBeUndefined();
    expect(io.expand).toHaveBeenCalled();
    expect(campaign.targetingFilter.targetRoles).toEqual(["CIO"]);
    expect(result.candidates[0].scored.score).toBeGreaterThan(0);
  });

  it("restricts to a company only when the description names one", async () => {
    await discoverProspects("test.example", "campaign", {
      backend: "apollo", criteria: parsedRequestToCriteria({ ...parsed, company: "Northpoint Capital" }),
    });
    expect(io.apollo.mock.calls[0][1]).toMatchObject({ company: "Northpoint Capital", namedAccounts: ["Northpoint Capital"] });
  });
});

describe("HubSpot description search helpers", () => {
  it("builds one AND group of title words per title, within HubSpot limits", () => {
    const groups = buildTitleFilterGroups(["VP of Portfolio Operations", "Operating Partner", "a", "b", "c", "d", "e", "f"]);
    expect(groups[0].filters.map(f => f.value)).toEqual(["vp", "portfolio", "operations"]);
    expect(groups.length).toBeLessThanOrEqual(5);
    expect(groups.flatMap(g => g.filters).length).toBeLessThanOrEqual(18);
  });

  it("matches places by city or state, keeps unknown locations, and drops other places", () => {
    expect(locationMatch({ city: "New York", state: "NY" }, ["New York area"])).toBe("match");
    expect(locationMatch({ city: "Brooklyn", state: "New York" }, ["New York, NY"])).toBe("match");
    expect(locationMatch({ city: null, state: null }, ["New York, NY"])).toBe("unknown");
    expect(locationMatch({ city: "Austin", state: "TX" }, ["New York, NY"])).toBe("other");
  });
});

describe("Apollo preview relevance in discovery", () => {
  const nicheRequest = {
    backend: "apollo" as const,
    criteria: parsedRequestToCriteria(normalizeParsedRequest({
      roles: ["Owner"], industries: ["Home decor"], geographies: ["Seattle, Washington"], segments: [], company: null,
    })),
  };
  const webDecorator = { name: "Jamie Lee", title: "Owner", companyName: "Cedar & Moss Interiors", source: "web" };
  const preview = { id: "p1", displayName: "Dana O***z", title: "Principal Designer", companyName: "Cedar & Moss Interiors", companyDomain: null };
  const filters = { personTitles: ["Owner"], locations: ["Seattle, Washington"], industries: ["Home decor"], employeeRanges: [], namedAccounts: [], skippedSegments: [] };

  beforeEach(() => {
    io.web.mockResolvedValue({
      candidates: [webDecorator], droppedCount: 0, usage: { inputTokens: 1, outputTokens: 1 },
      searchCount: 1, provider: "test", model: "test",
    });
  });

  it("shows no industry-dropped previews and explains why, with web research as the main results", async () => {
    io.apollo.mockResolvedValue({
      candidates: [{ name: "Jeff Bezos", title: "Founder", companyName: "Amazon", source: "apollo" }],
      relaxationApplied: "broadened to senior decision-makers across all industries in the target locations",
      droppedCount: 0, appliedFilters: filters,
      matchScope: "industry_dropped", offTopicWithheldCount: 7,
      // Defensive: even if a provider leaked previews, discovery must drop them.
      previews: [{ ...preview, id: "satya", displayName: "Satya N***a", companyName: "Microsoft" }], unrevealedCount: 1,
    });
    const result = await discoverProspects("test.example", "campaign", nicheRequest);
    expect(result.apolloPreviews ?? []).toEqual([]);
    expect(result.apolloPreviewScope).toBeUndefined();
    expect(result.backend).toBe("web");
    expect(result.candidates.map(c => c.candidate.name)).toEqual(["Jamie Lee"]);
    expect(result.fallbackReason).toContain("no matches in Home decor for Seattle, Washington");
    expect(result.fallbackReason).toContain("7 off-topic results were withheld");
    expect(result.fallbackReason).not.toContain("matching previews");
    expect(result.apolloDiagnostics).toEqual(filters);
    expect(result.relaxationApplied).toBeUndefined();
  });

  it("labels same-industry broadened previews as broadened, never as matches", async () => {
    io.apollo.mockResolvedValue({
      candidates: [], droppedCount: 0, appliedFilters: filters, previews: [preview], unrevealedCount: 1,
      matchScope: "broadened", relaxationApplied: "company-size filter removed",
    });
    const result = await discoverProspects("test.example", "campaign", nicheRequest);
    expect(result.apolloPreviews).toEqual([preview]);
    expect(result.apolloPreviewScope).toBe("broadened");
    expect(result.relaxationApplied).toBe("company-size filter removed");
    expect(result.fallbackReason).toContain("previews from a broadened search (company-size filter removed)");
    expect(result.fallbackReason).not.toContain("matching previews");
    expect(result.candidates).toHaveLength(1);
  });

  it("keeps calling exact-filter previews matching previews", async () => {
    io.apollo.mockResolvedValue({
      candidates: [], droppedCount: 0, appliedFilters: filters, previews: [preview], unrevealedCount: 1, matchScope: "exact",
    });
    const result = await discoverProspects("test.example", "campaign", nicheRequest);
    expect(result.apolloPreviews).toEqual([preview]);
    expect(result.apolloPreviewScope).toBe("exact");
    expect(result.fallbackReason).toContain("1 matching previews");
  });
});
