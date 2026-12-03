import type { Request, Response, NextFunction, RequestHandler } from "express";
import bcrypt from "bcrypt";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { users, userSecurityEvents, type User } from "@shared/schema";
import {
  checkPassword,
  hasOrbitPassword,
  PASSWORD_CHANGE_REQUIRED_CODE,
} from "@shared/password-policy";
import { logAuditEvent } from "./recaptcha";

/**
 * Admin-forced password expiry.
 *
 * Session cut-off: every sign-in stamps `session.authenticatedAt`. When an
 * admin expires a password we record `passwordExpiredAt`; any session that
 * started before that moment (or has no stamp at all) is treated as signed
 * out on its next request. This works the same with the PostgreSQL and the
 * Redis session store because it never has to enumerate stored sessions.
 */

export type PasswordChangeVia = "self_service" | "forced_change" | "reset_link";

function tenantDomainOf(email: string): string {
  return (email.split("@")[1] || "").toLowerCase();
}

/** Marks the current session as freshly signed in. Call at every sign-in. */
export function markSessionAuthenticated(req: Request): void {
  req.session.authenticatedAt = Date.now();
}

/**
 * Returns a plain-language error when `newPassword` does not meet the rules,
 * or null when it is acceptable.
 */
export function passwordRuleError(newPassword: unknown): string | null {
  if (typeof newPassword !== "string" || newPassword.length === 0) {
    return "A password is required.";
  }
  return checkPassword(newPassword).message;
}

export type PasswordChangeResult =
  | { ok: true; user: User }
  | { ok: false; status: number; error: string };

/**
 * The single place a user's password is replaced. Enforces the rules,
 * rejects reuse of the current password, clears any admin-forced change
 * requirement, stamps the change time, and writes the audit trail.
 */
export async function changeUserPassword(
  user: User,
  newPassword: unknown,
  opts: { via: PasswordChangeVia; actorUserId?: string | null },
): Promise<PasswordChangeResult> {
  const ruleError = passwordRuleError(newPassword);
  if (ruleError) return { ok: false, status: 400, error: ruleError };
  const password = newPassword as string;

  if (user.password && await bcrypt.compare(password, user.password)) {
    return { ok: false, status: 400, error: "Your new password must be different from your current password." };
  }

  const hashed = await bcrypt.hash(password, 10);
  const changedAt = new Date();
  const clearedRequirement = !!user.passwordChangeRequired;

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(users)
      .set({ password: hashed, passwordChangeRequired: false, passwordChangedAt: changedAt })
      .where(eq(users.id, user.id))
      .returning();
    await tx.insert(userSecurityEvents).values({
      tenantDomain: tenantDomainOf(user.email),
      userId: user.id,
      actorUserId: opts.actorUserId ?? user.id,
      action: "password_changed",
      details: { via: opts.via, clearedRequirement },
    });
    return row;
  });

  logAuditEvent("password_changed", {
    userId: user.id,
    actorUserId: opts.actorUserId ?? user.id,
    via: opts.via,
    clearedRequirement,
    at: changedAt.toISOString(),
  });

  return { ok: true, user: updated };
}

export type ExpirySkipReason = "not_found" | "sso_only" | "self";

export interface ExpiryOutcome {
  expired: { id: string; email: string; name: string }[];
  skipped: { id: string; email?: string; name?: string; reason: ExpirySkipReason }[];
  expiredAt: string;
}

export function canExpirePasswords(role: string | null | undefined): boolean {
  return role === "Domain Admin" || role === "Global Admin";
}

/**
 * Requires a password change for each listed user the actor may manage.
 * Domain Admins (and Global Admins outside Synozur) are limited to their own
 * tenant; Synozur Global Admins may act on any tenant. Users outside scope are reported as not found so the response
 * never reveals accounts in other tenants.
 */
export async function expirePasswords(
  actor: User,
  userIds: string[],
  loadUser: (id: string) => Promise<User | undefined>,
): Promise<ExpiryOutcome> {
  const actorDomain = tenantDomainOf(actor.email);
  // Cross-tenant authority matches the rest of user management: only Synozur
  // Global Admins may act outside their own tenant.
  const isGlobal = actor.role === "Global Admin" && actorDomain === "synozur.com";
  const expiredAt = new Date();
  const outcome: ExpiryOutcome = { expired: [], skipped: [], expiredAt: expiredAt.toISOString() };

  for (const id of userIds) {
    const target = await loadUser(id);
    if (!target || (!isGlobal && tenantDomainOf(target.email) !== actorDomain)) {
      outcome.skipped.push({ id, reason: "not_found" });
      continue;
    }
    if (target.id === actor.id) {
      outcome.skipped.push({ id, email: target.email, name: target.name, reason: "self" });
      continue;
    }
    if (!hasOrbitPassword(target)) {
      outcome.skipped.push({ id, email: target.email, name: target.name, reason: "sso_only" });
      continue;
    }

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordChangeRequired: true, passwordExpiredAt: expiredAt, passwordExpiredBy: actor.id })
        .where(eq(users.id, target.id));
      await tx.insert(userSecurityEvents).values({
        tenantDomain: tenantDomainOf(target.email),
        userId: target.id,
        actorUserId: actor.id,
        action: "password_expired",
        details: { actorEmail: actor.email, actorRole: actor.role },
      });
    });
    logAuditEvent("password_expired", {
      userId: target.id,
      actorUserId: actor.id,
      tenantDomain: tenantDomainOf(target.email),
      at: expiredAt.toISOString(),
    });
    outcome.expired.push({ id: target.id, email: target.email, name: target.name });
  }

  return outcome;
}

// ── Request gate ─────────────────────────────────────────────────────────────

export interface PasswordGateState {
  passwordChangeRequired: boolean;
  passwordExpiredAt: Date | null;
}

/** Routes a user who must change their password can still reach. */
export function isAllowedWhilePasswordChangeRequired(method: string, rawPath: string): boolean {
  // Express routing is case-insensitive, so compare lower-cased paths.
  const path = rawPath.toLowerCase();
  const m = method.toUpperCase();
  if (m === "GET" && path === "/api/me") return true;
  if (m === "POST" && (path === "/api/logout" || path === "/api/login")) return true;
  if (m === "POST" && path === "/api/me/password/required-change") return true;
  if (m === "PATCH" && path === "/api/me/password") return true;
  // Public sign-in, SSO and reset flows.
  if (path === "/api/auth" || path.startsWith("/api/auth/")) return true;
  return false;
}

export type GateDecision = "pass" | "end_session" | "block";

export function evaluatePasswordGate(
  state: PasswordGateState | null,
  sessionAuthenticatedAt: number | undefined,
  method: string,
  path: string,
): GateDecision {
  if (!state) return "pass";
  // The cut-off is permanent: a session that began before the most recent
  // expiry stays invalid even after the user has set a new password from
  // another session (or via a reset link).
  if (state.passwordExpiredAt) {
    const expiredAtMs = new Date(state.passwordExpiredAt).getTime();
    if (typeof sessionAuthenticatedAt !== "number" || sessionAuthenticatedAt < expiredAtMs) {
      return "end_session";
    }
  }
  if (!state.passwordChangeRequired) return "pass";
  return isAllowedWhilePasswordChangeRequired(method, path) ? "pass" : "block";
}

async function loadGateState(userId: string): Promise<PasswordGateState | null> {
  const [row] = await db
    .select({ passwordChangeRequired: users.passwordChangeRequired, passwordExpiredAt: users.passwordExpiredAt })
    .from(users)
    .where(eq(users.id, userId));
  return row ?? null;
}

function gatedPath(rawPath: string): boolean {
  // Express matches routes case-insensitively ("/API/me" reaches "/api/me").
  const path = rawPath.toLowerCase();
  // Every route family that trusts the session: APIs, OAuth consent, and
  // private object downloads. Token-based public links (/d, /p, /u, /r,
  // /public-objects) do not use the session.
  return ["/api", "/oauth", "/objects"].some((prefix) => path === prefix || path.startsWith(prefix + "/"));
}

export function createPasswordChangeGate(
  load: (userId: string) => Promise<PasswordGateState | null> = loadGateState,
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.session?.userId;
    if (!userId || !gatedPath(req.path)) return next();
    let state: PasswordGateState | null;
    try {
      state = await load(userId);
    } catch (err) {
      return next(err);
    }
    const decision = evaluatePasswordGate(state, req.session.authenticatedAt, req.method, req.path);
    if (decision === "pass") return next();
    if (decision === "end_session") {
      // The session predates the admin's expiry: replace it with an empty
      // one, so this and every later request is treated as signed out.
      return req.session.regenerate((err) => {
        if (err) return next(err);
        next();
      });
    }
    return res.status(403).json({
      error: "You need to set a new password before you can continue.",
      code: PASSWORD_CHANGE_REQUIRED_CODE,
      passwordChangeRequired: true,
    });
  };
}
