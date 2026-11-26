import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const state = vi.hoisted(() => ({ rows: [] as any[], condition: undefined as any }));
vi.mock("../../db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (condition: unknown) => {
          state.condition = condition;
          return { orderBy: () => ({ limit: async () => state.rows }) };
        },
      }),
    }),
  },
}));
import { resolveEmailSenderIdentity } from "../email-sender-identity";

beforeEach(() => { state.rows = []; state.condition = undefined; });
describe("workspace sender identity resolution", () => {
  it("resolves only the configured default in the current workspace", async () => {
    state.rows = [{ id: "sender", tenantDomain: "tenant.test", isDefault: true }];
    expect((await resolveEmailSenderIdentity("tenant.test"))?.id).toBe("sender");
    const query = new PgDialect().sqlToQuery(state.condition);
    expect(query.params).toEqual(["tenant.test", true]);
    expect(query.sql).toContain('"tenant_domain"');
    expect(query.sql).toContain('"is_default"');
  });
  it("scopes an explicit override to both identity and workspace", async () => {
    state.rows = [{ id: "override" }];
    expect((await resolveEmailSenderIdentity("tenant.test", "override"))?.id).toBe("override");
    const query = new PgDialect().sqlToQuery(state.condition);
    expect(query.params).toEqual(["tenant.test", "override"]);
    expect(query.sql).not.toContain('"is_default"');
  });
  it("preserves the account fallback only when no workspace default exists", async () => {
    expect(await resolveEmailSenderIdentity("tenant.test")).toBeUndefined();
  });
  it.each(["deleted", "foreign-tenant-sender"])("rejects unavailable explicit sender %s instead of silently falling back", async id => {
    await expect(resolveEmailSenderIdentity("tenant.test", id)).rejects.toMatchObject({ status: 422 });
  });
});
