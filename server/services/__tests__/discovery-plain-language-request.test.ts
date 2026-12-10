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
