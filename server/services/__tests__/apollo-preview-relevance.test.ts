/**
 * Apollo's last relaxation tier drops the industry filter, which turns a
 * niche request ("PNW home decorators") into "any senior leader in the area".
 * People found only by that tier must be withheld, while exact and
 * same-industry broadened previews are kept and classified.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchApollo } from "../apollo-discovery-provider";

const hasIndustry = (body: Record<string, any>) => !!(body.q_keywords || body.q_organization_keyword_tags);

function stubApollo(respond: (body: Record<string, any>) => unknown[]) {
  const bodies: Record<string, any>[] = [];
  const fetchMock = vi.fn(async (_url: string, opts?: RequestInit) => {
    const body = JSON.parse(String(opts?.body));
    bodies.push(body);
    const data = { people: respond(body) };
    return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return bodies;
}

const techCeo = { id: "p-satya", first_name: "Satya", last_name_obfuscated: "N***a", title: "CEO", organization: { name: "Microsoft" } };
const decorator = { id: "p-dana", first_name: "Dana", last_name_obfuscated: "O***z", title: "Principal Designer", organization: { name: "Cedar & Moss Interiors" } };
const request = {
  limit: 25,
  criteria: { roles: ["Owner", "Principal Designer"], industries: ["Home decor"], geographies: ["Seattle, Washington"], segments: ["small business"] },
};

describe("Apollo preview relevance classification", () => {
  beforeEach(() => { process.env.APOLLO_API_KEY = "test-key"; });
  afterEach(() => { delete process.env.APOLLO_API_KEY; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("withholds people found only after the industry filter is dropped", async () => {
    const bodies = stubApollo(body => hasIndustry(body) ? [] : [techCeo, { name: "Jeff Bezos", title: "Founder", organization: { name: "Amazon" } }]);
    const result = await searchApollo("tenant.example", request);
    expect(hasIndustry(bodies[0])).toBe(true);
    expect(hasIndustry(bodies.at(-1)!)).toBe(false);
    expect(result.matchScope).toBe("industry_dropped");
    expect(result.offTopicWithheldCount).toBe(2);
    expect(result.previews ?? []).toEqual([]);
    expect(result.candidates).toEqual([]);
    expect(result.unrevealedCount ?? 0).toBe(0);
    expect(result.relaxationApplied).toBeUndefined();
  });

  it("keeps exact-filter previews and labels them exact", async () => {
    stubApollo(() => [decorator]);
    const result = await searchApollo("tenant.example", request);
    expect(result.matchScope).toBe("exact");
    expect(result.previews?.map(p => p.id)).toEqual(["p-dana"]);
    expect(result.relaxationApplied).toBeUndefined();
    expect(result.offTopicWithheldCount).toBeUndefined();
  });

  it("keeps same-industry broadened previews and labels them broadened", async () => {
    const bodies = stubApollo(body => hasIndustry(body) && !body.person_titles ? [decorator] : []);
    const result = await searchApollo("tenant.example", request);
    expect(result.matchScope).toBe("broadened");
    expect(result.previews?.map(p => p.id)).toEqual(["p-dana"]);
    expect(result.relaxationApplied).toMatch(/senior decision-makers/);
    expect(result.relaxationApplied).not.toMatch(/all industries/);
    expect(hasIndustry(bodies.at(-1)!)).toBe(true);
  });
});
