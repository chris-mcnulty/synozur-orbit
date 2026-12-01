import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { generatedPosts } from "@shared/schema";
import { campaignFilterCondition, STANDALONE_CAMPAIGN } from "../calendar-campaign-filter";

const render = (campaignId: string) => new PgDialect().sqlToQuery(campaignFilterCondition(generatedPosts.campaignId, campaignId));

describe("campaignFilterCondition", () => {
  it("matches items with no campaign for the standalone filter", () => {
    const { sql, params } = render(STANDALONE_CAMPAIGN);
    expect(sql).toMatch(/"campaign_id" is null/);
    expect(params).toEqual([]);
  });

  it("matches one campaign otherwise", () => {
    const { sql, params } = render("camp-1");
    expect(sql).toMatch(/"campaign_id" = \$1/);
    expect(params).toEqual(["camp-1"]);
  });
});
