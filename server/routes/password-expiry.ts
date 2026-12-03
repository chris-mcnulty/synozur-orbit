import type { Express } from "express";
import { storage } from "../storage";
import { toPublicUser } from "../utils/public-user";
import {
  canExpirePasswords,
  changeUserPassword,
  expirePasswords,
  markSessionAuthenticated,
} from "../auth/password-expiry";

const MAX_USERS_PER_REQUEST = 500;

export function registerPasswordExpiryRoutes(app: Express) {
  // Admin: require a password change for one or more users.
  app.post("/api/team/members/password-expiry", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }
      const actor = await storage.getUser(req.session.userId);
      if (!actor) {
        return res.status(401).json({ error: "Not authenticated" });
      }
      if (!canExpirePasswords(actor.role)) {
        return res.status(403).json({ error: "Only Domain Admins and Global Admins can require password changes." });
      }

      const raw = req.body?.userIds;
      if (!Array.isArray(raw) || raw.length === 0 || !raw.every((id) => typeof id === "string" && id.length > 0)) {
        return res.status(400).json({ error: "userIds must be a non-empty list of user IDs" });
      }
      const userIds = Array.from(new Set(raw as string[]));
      if (userIds.length > MAX_USERS_PER_REQUEST) {
        return res.status(400).json({ error: `You can require a password change for at most ${MAX_USERS_PER_REQUEST} users at a time.` });
      }

      const outcome = await expirePasswords(actor, userIds, (id) => storage.getUser(id));
      res.json(outcome);
    } catch (error: any) {
      console.error("[Password Expiry] Error:", error);
      res.status(500).json({ error: "Failed to require password changes" });
    }
  });

  // Forced "Set a new password" screen. The request gate only lets a flagged
  // user reach this after a fresh sign-in, so the current password is not
  // asked for again.
  app.post("/api/me/password/required-change", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }
      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(401).json({ error: "Not authenticated" });
      }
      if (!user.passwordChangeRequired) {
        return res.status(409).json({ error: "A password change is not required for your account." });
      }

      const result = await changeUserPassword(user, req.body?.newPassword, { via: "forced_change" });
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }

      // Continue with a fresh session so nothing from the pre-change session
      // carries over.
      const { activeTenantId, activeMarketId } = req.session;
      req.session.regenerate((err) => {
        if (err) {
          console.error("[Password Expiry] Session regenerate failed:", err);
          return res.status(500).json({ error: "Your password was changed. Please sign in again." });
        }
        req.session.userId = user.id;
        markSessionAuthenticated(req);
        if (activeTenantId) req.session.activeTenantId = activeTenantId;
        if (activeMarketId) req.session.activeMarketId = activeMarketId;
        req.session.save((saveErr) => {
          if (saveErr) {
            console.error("[Password Expiry] Session save failed:", saveErr);
            return res.status(500).json({ error: "Your password was changed. Please sign in again." });
          }
          res.json(toPublicUser(result.user));
        });
      });
    } catch (error: any) {
      console.error("[Password Expiry] Forced change error:", error);
      res.status(500).json({ error: "Failed to change password" });
    }
  });
}
