import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { unusedSocialPostsWhere } from "./unused-social-posts";
import { UNUSED_POST_STATUSES } from "@shared/unused-social-posts";

describe("atomic unused social post deletion predicate", () => {
  it("scopes deletion to the tenant, campaign, and explicit reviewed IDs", () => {
    const query = new PgDialect().sqlToQuery(unusedSocialPostsWhere("tenant-a", "campaign-a", ["post-a", "post-b"])!);
    expect(query.params.slice(0, 4)).toEqual(["tenant-a", "campaign-a", "post-a", "post-b"]);
    for (const column of ["tenant_domain", "campaign_id", "id"]) expect(query.sql).toContain(`"${column}"`);
    expect(query.params.slice(4, -1)).toEqual([...UNUSED_POST_STATUSES]);
    expect(query.params.at(-1)).toBe(0);
  });

  it("rechecks schedule, delivery, retry, and claim fields in the DELETE itself", () => {
    const query = new PgDialect().sqlToQuery(unusedSocialPostsWhere("tenant", "campaign", ["post"])!);
    for (const column of [
      "scheduled_date", "published_at", "published_url", "publish_claim_token",
      "publish_claim_owner", "publish_claim_expires_at", "publish_next_attempt_at", "publish_error",
    ]) {
      expect(query.sql).toContain(`"${column}" is null`);
    }
    expect(query.sql).toMatch(/"publish_attempt_count" = \$/);
  });

  it("cannot match anything with an empty reviewed ID list", () => {
    const query = new PgDialect().sqlToQuery(unusedSocialPostsWhere("tenant", "campaign", [])!);
    expect(query.sql).toContain("false");
  });
});
