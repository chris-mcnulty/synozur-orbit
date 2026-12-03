import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { users } from "@shared/schema";
import { encryptLegacyGraphTokens, openGraphToken, sealGraphToken } from "../planner-graph-client";
import { toPublicUser } from "../../utils/public-user";

describe("Microsoft Graph tokens at rest", () => {
  it("seals tokens so the stored value is not the token, and opens them back", () => {
    const sealed = sealGraphToken("1.AXYZ-refresh-token");
    expect(sealed).toMatch(/^v1:/);
    expect(sealed).not.toContain("refresh-token");
    expect(openGraphToken(sealed)).toBe("1.AXYZ-refresh-token");
  });

  it("reads legacy plain-text tokens and treats undecryptable values as absent", () => {
    expect(openGraphToken("1.AXYZ-legacy")).toBe("1.AXYZ-legacy");
    expect(openGraphToken("v1:bad:bad:bad")).toBeNull();
    expect(openGraphToken(null)).toBeNull();
    expect(sealGraphToken(null)).toBeNull();
  });

  it("never sends passwords or Graph tokens to the browser", () => {
    const pub = toPublicUser({ id: "u1", email: "a@b.c", password: "$2b$hash", graphAccessToken: "a", graphRefreshToken: "r", graphScopes: "Tasks.ReadWrite" });
    expect(pub).toEqual({ id: "u1", email: "a@b.c", graphScopes: "Tasks.ReadWrite" });
  });
});

describe.skipIf(!process.env.DATABASE_URL)("encryptLegacyGraphTokens", () => {
  let db: typeof import("../../db").db;
  const id = randomUUID();
  beforeAll(async () => {
    ({ db } = await import("../../db"));
    await db.insert(users).values({
      id, email: `graph-token-${id}@example.invalid`, password: "__SSO_USER__", name: "Graph token fixture",
      company: "example.invalid", avatar: "GT", graphAccessToken: "legacy-access", graphRefreshToken: "legacy-refresh",
    } as any);
  });
  afterAll(async () => { await db.delete(users).where(eq(users.id, id)); });

  it("encrypts plain-text rows once and leaves them readable", async () => {
    expect(await encryptLegacyGraphTokens()).toBeGreaterThanOrEqual(1);
    const [row] = await db.select().from(users).where(eq(users.id, id));
    expect(row.graphAccessToken).toMatch(/^v1:/);
    expect(row.graphRefreshToken).toMatch(/^v1:/);
    expect(openGraphToken(row.graphRefreshToken)).toBe("legacy-refresh");
    expect(openGraphToken(row.graphAccessToken)).toBe("legacy-access");
    const again = await encryptLegacyGraphTokens();
    const [after] = await db.select().from(users).where(eq(users.id, id));
    expect(after.graphRefreshToken).toBe(row.graphRefreshToken);
    expect(again).toBe(0);
  });
});
