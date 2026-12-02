import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

// Each awaited query takes the next queued result; every where() filter and insert is recorded.
const mocks = vi.hoisted(() => ({ rows: [] as any[][], filters: [] as any[], inserts: [] as any[] }));
vi.mock("../../db", () => {
  const query = (): any => {
    const q: any = {};
    for (const m of ["from", "leftJoin", "orderBy", "limit", "for"]) q[m] = () => q;
    q.where = (filter: unknown) => { mocks.filters.push(filter); return q; };
    q.values = (v: unknown) => { mocks.inserts.push(v); return q; };
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(mocks.rows.shift() ?? []).then(resolve, reject);
    return q;
  };
  const db: any = { select: query, insert: query, update: query };
  db.transaction = (fn: (tx: unknown) => unknown) => fn(db);
  return { db };
});
vi.mock("../outreach-asset-links-service", () => ({ packOpenCounts: async () => new Map() }));

import { addToPack, getPack, listPackCandidates } from "../outreach-collateral-service";

const sql = (filter: unknown) => new PgDialect().sqlToQuery(filter as any);
// Active market is Default; the campaign lives in another market of the same workspace.
const scope = { tenantDomain: "acme.com", marketId: "default-market", campaignId: "vega" };
const vega = { id: "vega", tenantDomain: "acme.com", marketId: "vega-market" };
const asset = { id: "asset-1", title: "Paper", url: "https://example.com/p", fileUrl: null, status: "active", assetType: "whitepaper", aiSummary: null, tags: null, isExternal: false };

beforeEach(() => { mocks.rows.length = 0; mocks.filters.length = 0; mocks.inserts.length = 0; });

describe("collateral pack campaign scope", () => {
  it("loads the pack of a campaign in another market of the workspace", async () => {
    mocks.rows.push([vega], []);
    await expect(getPack(scope)).resolves.toEqual([]);
    const campaignQuery = sql(mocks.filters[0]);
    expect(campaignQuery.params).toEqual(["vega", "acme.com"]);
  });

  it("lists library candidates from the campaign's own market, not the active one", async () => {
    mocks.rows.push([vega], [asset], []);
    const result = await listPackCandidates(scope);
    expect(result.map((c) => c.id)).toEqual(["asset-1"]);
    const assetQuery = sql(mocks.filters[1]);
    expect(assetQuery.params).toContain("vega-market");
    expect(assetQuery.params).not.toContain("default-market");
  });

  it("falls back to the active market's assets when the campaign has no market", async () => {
    mocks.rows.push([{ ...vega, marketId: null }], [], []);
    await listPackCandidates(scope);
    expect(sql(mocks.filters[1]).params).toContain("default-market");
  });

  it("adds an asset from the campaign's market while another market is active", async () => {
    // campaign, asset lookup, row lock, existing items, insert, reloaded pack
    mocks.rows.push([vega], [asset], [], [], [], []);
    await expect(addToPack(scope, { contentAssetId: "asset-1" })).resolves.toEqual([]);
    const assetLookup = sql(mocks.filters[1]);
    expect(assetLookup.params).toEqual(expect.arrayContaining(["asset-1", "acme.com", "vega-market"]));
    expect(assetLookup.params).not.toContain("default-market");
    expect(mocks.inserts).toEqual([expect.objectContaining({ campaignId: "vega", tenantDomain: "acme.com", contentAssetId: "asset-1" })]);
  });

  it("still rejects campaigns from another workspace", async () => {
    mocks.rows.push([]);
    await expect(listPackCandidates({ ...scope, tenantDomain: "other.com" })).rejects.toMatchObject({ message: "Campaign not found.", status: 404 });
    expect(sql(mocks.filters[0]).params).toEqual(["vega", "other.com"]);
    expect(mocks.filters).toHaveLength(1);
  });
});
