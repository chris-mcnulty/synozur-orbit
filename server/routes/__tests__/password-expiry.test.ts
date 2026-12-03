/**
 * Admin-forced password expiry and the password rules.
 *
 * Covers tenant scoping, SSO exclusion, the session cut-off, blocked access
 * while a change is required, clearing the requirement through every change
 * path, rejection of password reuse, and the rules on every path that sets a
 * password. Storage and the database are mocked; sessions use the real
 * express-session machinery (memory store) so cut-off behaviour is real.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import express from "express";
import session from "express-session";
import request from "supertest";
import bcrypt from "bcrypt";

const dbState = vi.hoisted(() => ({
  updates: [] as Record<string, any>[],
  inserts: [] as Record<string, any>[],
}));

vi.mock("../../db", () => {
  const tx = {
    update: () => ({
      set: (values: Record<string, any>) => ({
        where: () => {
          dbState.updates.push(values);
          const done: any = Promise.resolve();
          done.returning = async () => [{ ...values, __updated: true }];
          return done;
        },
      }),
    }),
    insert: () => ({
      values: async (values: Record<string, any>) => {
        dbState.inserts.push(values);
      },
    }),
  };
  return {
    db: {
      transaction: async (fn: (t: typeof tx) => Promise<any>) => fn(tx),
      select: () => ({ from: () => ({ where: () => Promise.resolve([]) }) }),
    },
    crawlDb: {},
    pool: {},
  };
});

const storageMock = vi.hoisted(() => ({
  getUser: vi.fn(),
  getUserByEmail: vi.fn(),
  getTenantByDomain: vi.fn(),
  isdomainBlocked: vi.fn(),
  createUser: vi.fn(),
  createTenant: vi.fn(),
  createMarket: vi.fn(),
  updateUser: vi.fn(),
  getPasswordResetToken: vi.fn(),
  markPasswordResetTokenUsed: vi.fn(),
  getTenantInviteByToken: vi.fn(),
  updateTenantInvite: vi.fn(),
  getUsersByDomain: vi.fn(),
  updateTenant: vi.fn(),
}));
vi.mock("../../storage", () => ({ storage: storageMock }));

vi.mock("../../services/rate-limiter", () => ({
  consumeRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  GLOBAL_TENANT: "__global__",
  PASSWORD_RESET_RATE_LIMIT_PER_HOUR: 5,
  SIGNUP_RATE_LIMIT_PER_10_MIN: 5,
}));
vi.mock("../../services/hubspot-service", () => ({ syncNewAccountToHubSpot: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../services/scheduled-jobs", () => ({ sendDigestNowForUser: vi.fn() }));

import { registerAuthRoutes } from "../auth";
import { registerPasswordExpiryRoutes } from "../password-expiry";
import { registerTenantAdminRoutes } from "../tenant-admin";
import {
  createPasswordChangeGate,
  evaluatePasswordGate,
  expirePasswords,
  type PasswordGateState,
} from "../../auth/password-expiry";
import { checkPassword } from "@shared/password-policy";

const OLD_PASSWORD = "OldPassw0rd";
const NEW_PASSWORD = "BrandNew9Pass";
let oldHash: string;

function makeUser(overrides: Record<string, any> = {}) {
  return {
    id: "u-1",
    email: "pat@acme.com",
    name: "Pat",
    role: "Standard User",
    authProvider: "local",
    googleId: null,
    password: oldHash,
    passwordChangeRequired: false,
    passwordExpiredAt: null,
    passwordExpiredBy: null,
    passwordChangedAt: null,
    status: "active",
    ...overrides,
  };
}

/** Real sessions; the gate reads flag state from the in-memory `users` map. */
function buildApp(users: Map<string, any>) {
  const app = express();
  app.use(express.json());
  app.use(session({ secret: "test", resave: false, saveUninitialized: false }));
  app.use(createPasswordChangeGate(async (id): Promise<PasswordGateState | null> => {
    const u = users.get(id);
    return u ? { passwordChangeRequired: u.passwordChangeRequired, passwordExpiredAt: u.passwordExpiredAt } : null;
  }));
  // A pre-existing session from before the expiry (no sign-in stamp).
  app.post("/test/legacy-session", (req, res) => {
    req.session.userId = req.body.userId;
    res.json({ ok: true });
  });
  app.get("/api/protected", (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
    res.json({ ok: true });
  });
  registerAuthRoutes(app);
  registerPasswordExpiryRoutes(app);
  return app;
}

beforeEach(async () => {
  oldHash ??= await bcrypt.hash(OLD_PASSWORD, 4);
  vi.clearAllMocks();
  dbState.updates.length = 0;
  dbState.inserts.length = 0;
  storageMock.getTenantByDomain.mockResolvedValue(null);
});

describe("password rules", () => {
  it("requires 8+ characters with upper, lower and a number; symbols optional", () => {
    expect(checkPassword("Abcdefg1").valid).toBe(true);
    expect(checkPassword("Abcdef1!").valid).toBe(true);
    expect(checkPassword("Abc1").message).toBe("Your password needs at least 8 characters.");
    expect(checkPassword("abcdefg1").message).toBe("Your password needs an uppercase letter.");
    expect(checkPassword("ABCDEFG1").message).toBe("Your password needs a lowercase letter.");
    expect(checkPassword("Abcdefgh").message).toBe("Your password needs a number.");
    expect(checkPassword("").missing).toEqual(["length", "uppercase", "lowercase", "number"]);
  });
});

describe("gate decisions", () => {
  const flagged = { passwordChangeRequired: true, passwordExpiredAt: new Date(1_000) };
  it("passes users without a requirement", () => {
    expect(evaluatePasswordGate({ passwordChangeRequired: false, passwordExpiredAt: null }, undefined, "GET", "/api/x")).toBe("pass");
  });
  it("keeps rejecting pre-expiry sessions after the requirement is cleared", () => {
    const cleared = { passwordChangeRequired: false, passwordExpiredAt: new Date(1_000) };
    expect(evaluatePasswordGate(cleared, 999, "GET", "/api/x")).toBe("end_session");
    expect(evaluatePasswordGate(cleared, undefined, "GET", "/api/x")).toBe("end_session");
    expect(evaluatePasswordGate(cleared, 2_000, "GET", "/api/x")).toBe("pass");
  });
  it("matches allowed routes case-insensitively", () => {
    expect(evaluatePasswordGate(flagged, 2_000, "GET", "/API/ME")).toBe("pass");
    expect(evaluatePasswordGate(flagged, 2_000, "PATCH", "/API/me/notifications")).toBe("block");
  });
  it("ends sessions that started before the expiry or have no sign-in stamp", () => {
    expect(evaluatePasswordGate(flagged, undefined, "GET", "/api/me")).toBe("end_session");
    expect(evaluatePasswordGate(flagged, 999, "GET", "/api/me")).toBe("end_session");
  });
  it("allows only the change, sign-out and who-am-I routes after a fresh sign-in", () => {
    expect(evaluatePasswordGate(flagged, 2_000, "GET", "/api/me")).toBe("pass");
    expect(evaluatePasswordGate(flagged, 2_000, "POST", "/api/logout")).toBe("pass");
    expect(evaluatePasswordGate(flagged, 2_000, "POST", "/api/me/password/required-change")).toBe("pass");
    expect(evaluatePasswordGate(flagged, 2_000, "GET", "/api/competitors")).toBe("block");
    expect(evaluatePasswordGate(flagged, 2_000, "PATCH", "/api/me/demographics")).toBe("block");
  });
});

describe("expiring passwords (scope, SSO exclusion, audit)", () => {
  const admin = { id: "admin-1", email: "boss@acme.com", name: "Boss", role: "Domain Admin", authProvider: "local" };
  const users: Record<string, any> = {
    local: { id: "local", email: "a@acme.com", name: "A", authProvider: "local" },
    entra: { id: "entra", email: "b@acme.com", name: "B", authProvider: "entra" },
    google: { id: "google", email: "c@acme.com", name: "C", authProvider: "google" },
    other: { id: "other", email: "x@other.com", name: "X", authProvider: "local" },
  };
  const load = async (id: string) => users[id] ?? (id === admin.id ? admin : undefined);

  it("limits Domain Admins to their own tenant and skips SSO-only and self", async () => {
    const out = await expirePasswords(admin as any, ["local", "entra", "google", "other", "missing", "admin-1"], load as any);
    expect(out.expired.map((u) => u.id)).toEqual(["local"]);
    expect(out.skipped).toEqual([
      { id: "entra", email: "b@acme.com", name: "B", reason: "sso_only" },
      { id: "google", email: "c@acme.com", name: "C", reason: "sso_only" },
      { id: "other", reason: "not_found" },
      { id: "missing", reason: "not_found" },
      { id: "admin-1", email: "boss@acme.com", name: "Boss", reason: "self" },
    ]);
    expect(dbState.updates).toHaveLength(1);
    expect(dbState.updates[0]).toMatchObject({ passwordChangeRequired: true, passwordExpiredBy: "admin-1" });
    expect(dbState.updates[0].passwordExpiredAt).toBeInstanceOf(Date);
    expect(dbState.inserts).toEqual([
      expect.objectContaining({ action: "password_expired", userId: "local", actorUserId: "admin-1", tenantDomain: "acme.com" }),
    ]);
  });

  it("lets Global Admins act on any tenant", async () => {
    const global = { ...admin, id: "g-1", email: "ops@synozur.com", role: "Global Admin" };
    const out = await expirePasswords(global as any, ["other"], load as any);
    expect(out.expired.map((u) => u.id)).toEqual(["other"]);
  });

  it("keeps Global Admins outside Synozur inside their own tenant", async () => {
    const tenantGlobal = { ...admin, id: "g-2", email: "root@acme.com", role: "Global Admin" };
    const out = await expirePasswords(tenantGlobal as any, ["other", "local"], load as any);
    expect(out.expired.map((u) => u.id)).toEqual(["local"]);
    expect(out.skipped).toEqual([{ id: "other", reason: "not_found" }]);
  });

  it("forbids Consultants and Standard Users at the endpoint", async () => {
    for (const role of ["Consultant", "Standard User", "Analyst"]) {
      const app = buildApp(new Map());
      storageMock.getUser.mockResolvedValue({ ...admin, role });
      const agent = request.agent(app);
      await agent.post("/test/legacy-session").send({ userId: "admin-1" });
      const res = await agent.post("/api/team/members/password-expiry").send({ userIds: ["local"] });
      expect(res.status).toBe(403);
    }
    expect(dbState.updates).toHaveLength(0);
  });

  it("expires through the endpoint for a Domain Admin", async () => {
    const app = buildApp(new Map());
    storageMock.getUser.mockImplementation(load as any);
    const agent = request.agent(app);
    await agent.post("/test/legacy-session").send({ userId: "admin-1" });
    const res = await agent.post("/api/team/members/password-expiry").send({ userIds: ["local", "entra"] });
    expect(res.status).toBe(200);
    expect(res.body.expired.map((u: any) => u.id)).toEqual(["local"]);
    expect(res.body.skipped.map((u: any) => u.reason)).toEqual(["sso_only"]);
  });
});

describe("session cut-off and forced change", () => {
  it("signs out sessions from before the expiry, then confines a fresh sign-in to the change screen", async () => {
    const user = makeUser();
    const users = new Map([[user.id, user]]);
    const app = buildApp(users);
    storageMock.getUser.mockImplementation(async (id: string) => users.get(id));
    storageMock.getUserByEmail.mockImplementation(async (email: string) => [...users.values()].find((u) => u.email === email));

    // Signed in before the admin acts.
    const agent = request.agent(app);
    const login = await agent.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.code).toBeUndefined();
    expect((await agent.get("/api/protected")).status).toBe(200);

    // Admin expires the password.
    await new Promise((r) => setTimeout(r, 5));
    user.passwordChangeRequired = true;
    user.passwordExpiredAt = new Date();

    // Next request: the old session is gone.
    expect((await agent.get("/api/protected")).status).toBe(401);
    expect((await agent.get("/api/me")).status).toBe(401);

    // Signing in with the old password returns the signal and blocks everything else.
    await new Promise((r) => setTimeout(r, 5));
    const relogin = await agent.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    expect(relogin.status).toBe(200);
    expect(relogin.body.code).toBe("PASSWORD_CHANGE_REQUIRED");
    const blocked = await agent.get("/api/protected");
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("PASSWORD_CHANGE_REQUIRED");
    expect((await agent.get("/api/me")).status).toBe(200);

    // Reuse and weak passwords are rejected.
    const reuse = await agent.post("/api/me/password/required-change").send({ newPassword: OLD_PASSWORD });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error).toMatch(/different from your current password/);
    const weak = await agent.post("/api/me/password/required-change").send({ newPassword: "short" });
    expect(weak.status).toBe(400);
    expect(weak.body.error).toMatch(/at least 8 characters/);
    expect(dbState.updates).toHaveLength(0);

    // A valid change clears the requirement and keeps the user signed in.
    const changed = await agent.post("/api/me/password/required-change").send({ newPassword: NEW_PASSWORD });
    expect(changed.status).toBe(200);
    expect(dbState.updates[0]).toMatchObject({ passwordChangeRequired: false });
    expect(dbState.updates[0].passwordChangedAt).toBeInstanceOf(Date);
    expect(dbState.inserts[0]).toMatchObject({ action: "password_changed", userId: user.id, details: { via: "forced_change", clearedRequirement: true } });
    user.passwordChangeRequired = false;
    expect((await agent.get("/api/protected")).status).toBe(200);
  });

  it("cannot be bypassed with mixed-case API paths", async () => {
    const user = makeUser();
    const users = new Map([[user.id, user]]);
    const app = buildApp(users);
    storageMock.getUser.mockImplementation(async (id: string) => users.get(id));
    storageMock.getUserByEmail.mockResolvedValue(user);
    const agent = request.agent(app);
    await agent.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    await new Promise((r) => setTimeout(r, 5));
    user.passwordChangeRequired = true;
    user.passwordExpiredAt = new Date();
    await new Promise((r) => setTimeout(r, 5));
    // Fresh sign-in, then a mixed-case request to a closed route.
    await agent.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    const res = await agent.get("/API/Protected");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PASSWORD_CHANGE_REQUIRED");
  });

  it("ends a stale mixed-case session too", async () => {
    const user = makeUser();
    const users = new Map([[user.id, user]]);
    const app = buildApp(users);
    storageMock.getUser.mockImplementation(async (id: string) => users.get(id));
    storageMock.getUserByEmail.mockResolvedValue(user);
    const agent = request.agent(app);
    await agent.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    await new Promise((r) => setTimeout(r, 5));
    user.passwordChangeRequired = true;
    user.passwordExpiredAt = new Date();
    expect((await agent.get("/Api/PROTECTED")).status).toBe(401);
  });

  it("keeps an idle pre-expiry session signed out after the password is changed elsewhere", async () => {
    const user = makeUser();
    const users = new Map([[user.id, user]]);
    const app = buildApp(users);
    storageMock.getUser.mockImplementation(async (id: string) => users.get(id));
    storageMock.getUserByEmail.mockResolvedValue(user);

    const idle = request.agent(app);
    await idle.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    expect((await idle.get("/api/protected")).status).toBe(200);

    await new Promise((r) => setTimeout(r, 5));
    user.passwordChangeRequired = true;
    user.passwordExpiredAt = new Date();
    await new Promise((r) => setTimeout(r, 5));

    // A second session signs in and completes the change.
    const fresh = request.agent(app);
    await fresh.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    const changed = await fresh.post("/api/me/password/required-change").send({ newPassword: NEW_PASSWORD });
    expect(changed.status).toBe(200);
    user.passwordChangeRequired = false;

    // The idle session from before the expiry is still rejected; the new one works.
    expect((await idle.get("/api/protected")).status).toBe(401);
    expect((await fresh.get("/api/protected")).status).toBe(200);
  });

  it("applies to private object downloads too", async () => {
    const user = makeUser();
    const users = new Map([[user.id, user]]);
    const app = buildApp(users);
    app.get("/objects/:path", (req, res) => {
      if (!req.session.userId) return res.status(401).json({ error: "Not authenticated" });
      res.json({ ok: true });
    });
    storageMock.getUser.mockImplementation(async (id: string) => users.get(id));
    storageMock.getUserByEmail.mockResolvedValue(user);
    const stale = request.agent(app);
    await stale.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    expect((await stale.get("/objects/file")).status).toBe(200);
    await new Promise((r) => setTimeout(r, 5));
    user.passwordChangeRequired = true;
    user.passwordExpiredAt = new Date();
    await new Promise((r) => setTimeout(r, 5));
    expect((await stale.get("/Objects/file")).status).toBe(401);
    const fresh = request.agent(app);
    await fresh.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    expect((await fresh.get("/objects/file")).status).toBe(403);
  });

  it("rejects the forced-change route for users who are not flagged", async () => {
    const user = makeUser();
    const users = new Map([[user.id, user]]);
    const app = buildApp(users);
    storageMock.getUser.mockResolvedValue(user);
    storageMock.getUserByEmail.mockResolvedValue(user);
    const agent = request.agent(app);
    await agent.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });
    const res = await agent.post("/api/me/password/required-change").send({ newPassword: NEW_PASSWORD });
    expect(res.status).toBe(409);
  });
});

describe("other change paths clear the requirement and enforce the rules", () => {
  it("own password change: rules, reuse, and clearing", async () => {
    const user = makeUser({ passwordChangeRequired: true, passwordExpiredAt: new Date(Date.now() - 60_000) });
    const users = new Map([[user.id, user]]);
    const app = buildApp(users);
    storageMock.getUser.mockResolvedValue(user);
    storageMock.getUserByEmail.mockResolvedValue(user);
    const agent = request.agent(app);
    await agent.post("/api/login").send({ email: user.email, password: OLD_PASSWORD });

    const weak = await agent.patch("/api/me/password").send({ currentPassword: OLD_PASSWORD, newPassword: "alllowercase1" });
    expect(weak.status).toBe(400);
    expect(weak.body.error).toBe("Your password needs an uppercase letter.");
    const reuse = await agent.patch("/api/me/password").send({ currentPassword: OLD_PASSWORD, newPassword: OLD_PASSWORD });
    expect(reuse.status).toBe(400);
    const ok = await agent.patch("/api/me/password").send({ currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD });
    expect(ok.status).toBe(200);
    expect(dbState.updates[0]).toMatchObject({ passwordChangeRequired: false });
    expect(dbState.inserts[0]).toMatchObject({ details: { via: "self_service", clearedRequirement: true } });
  });

  it("forgot-password reset: rules, reuse, and clearing", async () => {
    const user = makeUser({ passwordChangeRequired: true });
    const app = buildApp(new Map());
    storageMock.getUser.mockResolvedValue(user);
    storageMock.getPasswordResetToken.mockResolvedValue({ token: "t", userId: user.id, used: false, expiresAt: new Date(Date.now() + 60_000) });

    const weak = await request(app).post("/api/auth/reset-password").send({ token: "t", newPassword: "NoDigitsHere" });
    expect(weak.status).toBe(400);
    expect(weak.body.error).toBe("Your password needs a number.");
    const reuse = await request(app).post("/api/auth/reset-password").send({ token: "t", newPassword: OLD_PASSWORD });
    expect(reuse.status).toBe(400);
    expect(storageMock.markPasswordResetTokenUsed).not.toHaveBeenCalled();

    const ok = await request(app).post("/api/auth/reset-password").send({ token: "t", newPassword: NEW_PASSWORD });
    expect(ok.status).toBe(200);
    expect(dbState.updates[0]).toMatchObject({ passwordChangeRequired: false });
    expect(dbState.inserts[0]).toMatchObject({ details: { via: "reset_link", clearedRequirement: true } });
    expect(storageMock.markPasswordResetTokenUsed).toHaveBeenCalledWith("t");
  });

  it("sign-up enforces the rules on the server", async () => {
    const app = buildApp(new Map());
    const res = await request(app).post("/api/register").send({
      email: "new@fresh.com", password: "123456", name: "New", company: "Fresh", avatar: "N",
      companySize: "1-10", jobTitle: "CEO", industry: "Tech", country: "US",
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at least 8 characters/);
    expect(storageMock.createUser).not.toHaveBeenCalled();
  });

  it("invite acceptance enforces the rules on the server", async () => {
    const app = express();
    app.use(express.json());
    app.use(session({ secret: "test", resave: false, saveUninitialized: false }));
    registerTenantAdminRoutes(app);
    const res = await request(app).post("/api/team/invites/accept").send({ token: "tok", password: "lowercase123", name: "Ivy" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Your password needs an uppercase letter.");
    expect(storageMock.getTenantInviteByToken).not.toHaveBeenCalled();
  });
});
