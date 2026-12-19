import type { Express } from "express";
import { randomBytes, randomUUID } from "crypto";
import bcrypt from "bcrypt";
import { storage } from "../storage";
import { getRequestContext, ContextError, getActiveTenantId } from "../context";
import { toContextFilter, hasAdminAccess } from "./helpers";
import { calculateScores, calculateBaselineScore, getCurrentWeeklyPeriod, type ScoreBreakdown } from "../services/scoring-service";
import { getPlanFeatures, getPlanFeaturesAsync, getTenantCompetitorCount, getMonthlyAnalysisCount, MANUAL_ACTION_KEYS, resolveEffectivePlan, type ManualActionKey } from "../services/plan-policy";
import { getManualActionUsageSummary, grantManualActionBonus } from "../services/manual-action-quota";
import { isLinkedInDirectPublishEnabled } from "../services/platform-credentials-service";
import { normalizeToCanonicalDomain } from "../utils/url-normalization";
import { REDIRECT_URI } from "../auth/msal-config";
import { toPublicUser } from "../utils/public-user";
import { markSessionAuthenticated, passwordRuleError } from "../auth/password-expiry";
import {
  DEFAULT_ENGAGEMENT_MIN_DELIVERED,
  DEFAULT_ENGAGEMENT_WINDOW_DAYS,
  MAX_ENGAGEMENT_MIN_DELIVERED,
  MAX_ENGAGEMENT_WINDOW_DAYS,
  MIN_ENGAGEMENT_MIN_DELIVERED,
  MIN_ENGAGEMENT_WINDOW_DAYS,
  resolveTenantEngagementSettings,
} from "@shared/contact-engagement";

export function registerTenantAdminRoutes(app: Express) {
  const resolveEntraConsentTenant = async (req: any, currentUser: any) => {
    // Domain Admins are always scoped to their own organization, even if a
    // different tenant id is supplied in a browser header.
    if (currentUser.role !== "Global Admin") {
      const domain = currentUser.email.split("@")[1];
      return storage.getTenantByDomain(domain);
    }

    // A Global Admin may intentionally work in a different active tenant.
    const activeTenantId = getActiveTenantId(req);
    if (activeTenantId) {
      return storage.getTenant(activeTenantId);
    }

    const domain = currentUser.email.split("@")[1];
    return storage.getTenantByDomain(domain);
  };

  // ==================== TENANT ADMIN - TEAM MANAGEMENT ====================

  // Get team members for current tenant (Domain Admin or Global Admin)
  app.get("/api/team/members", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      // Only Domain Admin or Global Admin can view team
      if (user.role !== "Domain Admin" && user.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const domain = user.email.split("@")[1];
      const members = await storage.getUsersByDomain(domain);
      
      res.json(members.map(u => toPublicUser(u)));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Update team member role (Domain Admin or Global Admin)
  app.patch("/api/team/members/:userId/role", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const currentUser = await storage.getUser(req.session.userId);
      if (!currentUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (currentUser.role !== "Domain Admin" && currentUser.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const targetUser = await storage.getUser(req.params.userId);
      if (!targetUser) {
        return res.status(404).json({ error: "Target user not found" });
      }

      // Verify same domain (only Synozur Global Admins can modify cross-tenant)
      const currentDomain = currentUser.email.split("@")[1];
      const targetDomain = targetUser.email.split("@")[1];
      const isSynozurAdmin = currentUser.role === "Global Admin" && currentDomain === "synozur.com";
      if (!isSynozurAdmin && currentDomain !== targetDomain) {
        return res.status(403).json({ error: "Cannot modify users from another tenant" });
      }

      const { role } = req.body;
      const validRoles = ["Standard User", "Analyst", "Domain Admin"];
      if (!role || !validRoles.includes(role)) {
        return res.status(400).json({ error: "Invalid role. Must be 'Standard User', 'Analyst', or 'Domain Admin'" });
      }

      // Cannot demote self
      if (targetUser.id === currentUser.id && role !== currentUser.role) {
        return res.status(400).json({ error: "Cannot change your own role" });
      }

      // Cannot promote to Global Admin (only via database)
      if (role === "Global Admin") {
        return res.status(400).json({ error: "Cannot promote to Global Admin" });
      }

      // Seat-limit guard: enforce bucket caps when moving a user INTO a new bucket.
      // Same-bucket switches (e.g. Standard User ↔ Analyst) don't change bucket counts
      // and are handled by a separate guard. Stripe total-seat limits are not re-checked
      // here because a role change doesn't add a net user to the tenant.
      const isNewRoleReadWrite = role === "Standard User" || role === "Analyst";
      const isCurrentRoleReadWrite = targetUser.role === "Standard User" || targetUser.role === "Analyst";
      const isNewRoleAdmin = role === "Domain Admin";
      const isCurrentRoleAdmin = targetUser.role === "Domain Admin" || targetUser.role === "Global Admin";

      const movingIntoReadWrite = isNewRoleReadWrite && !isCurrentRoleReadWrite;
      const movingIntoAdmin = isNewRoleAdmin && !isCurrentRoleAdmin;

      if (movingIntoReadWrite || movingIntoAdmin) {
        const tenant = await storage.getTenantByDomain(targetDomain);
        if (tenant) {
          const tenantUsers = await storage.getUsersByDomain(targetDomain);
          const allInvites = await storage.getTenantInvitesByDomain(targetDomain);
          const pendingInvites = allInvites.filter(i => i.status === "pending");
          const adminUserLimit = (tenant as any).adminUserLimit ?? 1;
          const readWriteUserLimit = (tenant as any).readWriteUserLimit ?? 2;

          // Exclude the target user's current slot from counts — their seat is being
          // reassigned, not added, so counting them would cause a false positive.
          const adminCount = tenantUsers.filter(
            u => u.id !== targetUser.id && (u.role === "Domain Admin" || u.role === "Global Admin")
          ).length;
          const readWriteCount = tenantUsers.filter(
            u => u.id !== targetUser.id && (u.role === "Standard User" || u.role === "Analyst")
          ).length;
          const pendingAdmins = pendingInvites.filter(i => i.invitedRole === "Domain Admin").length;
          const pendingReadWrite = pendingInvites.filter(
            i => i.invitedRole === "Standard User" || i.invitedRole === "Analyst"
          ).length;

          if (movingIntoAdmin && adminCount + pendingAdmins >= adminUserLimit) {
            return res.status(400).json({
              error: `Admin user limit reached (${adminCount + pendingAdmins}/${adminUserLimit} used by Domain Admins and Global Admins). Upgrade your plan to add more admin users.`,
            });
          }
          if (movingIntoReadWrite && readWriteCount + pendingReadWrite >= readWriteUserLimit) {
            return res.status(400).json({
              error: `Read-write user limit reached (${readWriteCount + pendingReadWrite}/${readWriteUserLimit} used by Standard Users and Analysts). Upgrade your plan to add more.`,
            });
          }
        }
      }

      const updated = await storage.updateUser(req.params.userId, { role });
      res.json(toPublicUser(updated));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Toggle email verification (Domain Admin or Global Admin)
  app.patch("/api/team/members/:userId/verification", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const currentUser = await storage.getUser(req.session.userId);
      if (!currentUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (currentUser.role !== "Domain Admin" && currentUser.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const targetUser = await storage.getUser(req.params.userId);
      if (!targetUser) {
        return res.status(404).json({ error: "Target user not found" });
      }

      // Verify same domain (only Synozur Global Admins can modify cross-tenant)
      const currentDomain = currentUser.email.split("@")[1];
      const targetDomain = targetUser.email.split("@")[1];
      const isSynozurAdmin = currentUser.role === "Global Admin" && currentDomain === "synozur.com";
      if (!isSynozurAdmin && currentDomain !== targetDomain) {
        return res.status(403).json({ error: "Cannot modify users from another tenant" });
      }

      // Cannot modify self
      if (targetUser.id === currentUser.id) {
        return res.status(400).json({ error: "Cannot change your own verification status" });
      }

      const { emailVerified } = req.body;
      if (typeof emailVerified !== "boolean") {
        return res.status(400).json({ error: "emailVerified must be a boolean" });
      }

      const updated = await storage.updateUser(req.params.userId, { emailVerified });
      res.json(toPublicUser(updated));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Remove team member (Domain Admin or Global Admin)
  app.delete("/api/team/members/:userId", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const currentUser = await storage.getUser(req.session.userId);
      if (!currentUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (currentUser.role !== "Domain Admin" && currentUser.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const targetUser = await storage.getUser(req.params.userId);
      if (!targetUser) {
        return res.status(404).json({ error: "Target user not found" });
      }

      // Cannot delete self
      if (targetUser.id === currentUser.id) {
        return res.status(400).json({ error: "Cannot remove yourself" });
      }

      // Verify same domain (only Synozur Global Admins can modify cross-tenant)
      const currentDomain = currentUser.email.split("@")[1];
      const targetDomain = targetUser.email.split("@")[1];
      const isSynozurAdmin = currentUser.role === "Global Admin" && currentDomain === "synozur.com";
      if (!isSynozurAdmin && currentDomain !== targetDomain) {
        return res.status(403).json({ error: "Cannot remove users from another tenant" });
      }

      // Cannot remove Domain Admin (must demote first)
      if (targetUser.role === "Domain Admin" && currentUser.role !== "Global Admin") {
        return res.status(400).json({ error: "Cannot remove Domain Admin. Demote first." });
      }

      await storage.deleteUser(req.params.userId);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ==================== TENANT ADMIN - ENTRA ID USER PROVISIONING ====================

  // Search Entra ID users from Microsoft Graph API
  app.get("/api/team/entra/search", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const currentUser = await storage.getUser(req.session.userId);
      if (!currentUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (currentUser.role !== "Domain Admin" && currentUser.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const query = req.query.q as string;
      if (!query || query.length < 2) {
        return res.status(400).json({ error: "Search query must be at least 2 characters" });
      }

      const { searchEntraUsers, isGraphApiConfigured } = await import("../services/entra-graph-service");
      
      if (!isGraphApiConfigured()) {
        return res.status(503).json({ error: "Microsoft Graph API is not configured. Please contact Synozur support." });
      }

      // Use active tenant context for Global Admins, otherwise use user's email domain
      let tenant;
      if (currentUser.role === "Global Admin" && getActiveTenantId(req)) {
        tenant = await storage.getTenant(getActiveTenantId(req)!);
        console.log(`[Entra Search] Global Admin using active tenant context: ${tenant?.domain}, Azure Tenant ID: ${tenant?.entraTenantId}`);
      } else {
        const userDomain = currentUser.email.split("@")[1];
        tenant = await storage.getTenantByDomain(userDomain);
        console.log(`[Entra Search] Using user domain tenant: ${tenant?.domain}, Azure Tenant ID: ${tenant?.entraTenantId}`);
      }
      
      if (!tenant?.entraTenantId) {
        console.log(`[Entra Search] No Azure Tenant ID configured for tenant: ${tenant?.domain}`);
        return res.status(400).json({ 
          error: "Azure Tenant ID is not configured for this organization. Please contact your administrator to set up Entra ID integration." 
        });
      }

      console.log(`[Entra Search] Searching for "${query}" in Azure tenant: ${tenant.entraTenantId}`);
      const result = await searchEntraUsers(query, tenant.entraTenantId);
      
      if (result.error) {
        return res.status(500).json({ error: result.error });
      }

      res.json(result.users);
    } catch (error: any) {
      console.error("Entra search error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // Check if Entra ID is configured (admin only)
  app.get("/api/team/entra/status", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const currentUser = await storage.getUser(req.session.userId);
      if (!currentUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (currentUser.role !== "Domain Admin" && currentUser.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const { isGraphApiConfigured } = await import("../services/entra-graph-service");
      
      // Check if base credentials are configured
      if (!isGraphApiConfigured()) {
        return res.json({ configured: false, reason: "platform" });
      }
      
      // Use active tenant context for Global Admins, otherwise use user's email domain
      let tenant;
      if (currentUser.role === "Global Admin" && getActiveTenantId(req)) {
        tenant = await storage.getTenant(getActiveTenantId(req)!);
      } else {
        const userDomain = currentUser.email.split("@")[1];
        tenant = await storage.getTenantByDomain(userDomain);
      }
      
      if (!tenant?.entraTenantId) {
        return res.json({ configured: false, reason: "tenant" });
      }
      
      res.json({ configured: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Resolve whether the active tenant can review consent for the shared Orbit
  // Entra app. Domain Admins remain scoped to their own tenant.
  app.get("/api/team/entra/admin-consent-status", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const currentUser = await storage.getUser(req.session.userId);
      if (!currentUser) {
        return res.status(404).json({ error: "User not found" });
      }
      if (currentUser.role !== "Domain Admin" && currentUser.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const tenant = await resolveEntraConsentTenant(req, currentUser);
      res.json({
        available: Boolean(process.env.ENTRA_CLIENT_ID && tenant?.entraTenantId),
        tenantDomain: tenant?.domain || null,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Return a tenant-specific consent URL using the established Entra callback,
  // so the shared app does not need a second redirect URI.
  app.get("/api/team/entra/admin-consent-url", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const currentUser = await storage.getUser(req.session.userId);
      if (!currentUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (currentUser.role !== "Domain Admin" && currentUser.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const clientId = process.env.ENTRA_CLIENT_ID;
      if (!clientId) {
        return res.status(503).json({ error: "Entra ID not configured" });
      }

      const tenant = await resolveEntraConsentTenant(req, currentUser);
      
      if (!tenant?.entraTenantId) {
        return res.status(400).json({ error: "Azure Tenant ID is not configured for this organization" });
      }

      const state = randomBytes(32).toString("base64url");
      req.session.entraAdminConsent = {
        state,
        tenantId: tenant.entraTenantId,
        initiatedAt: Date.now(),
      };

      const consentUrl = new URL(
        `https://login.microsoftonline.com/${encodeURIComponent(tenant.entraTenantId)}/v2.0/adminconsent`
      );
      consentUrl.searchParams.set("client_id", clientId);
      consentUrl.searchParams.set("scope", "https://graph.microsoft.com/.default");
      consentUrl.searchParams.set("redirect_uri", REDIRECT_URI);
      consentUrl.searchParams.set("state", state);

      res.json({ 
        url: consentUrl.toString(),
        tenantId: tenant.entraTenantId,
        tenantDomain: tenant.domain
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Provision user directly from Entra ID
  app.post("/api/team/entra/provision", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const currentUser = await storage.getUser(req.session.userId);
      if (!currentUser) {
        return res.status(404).json({ error: "User not found" });
      }

      if (currentUser.role !== "Domain Admin" && currentUser.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const { entraUserId, email, displayName, jobTitle, role, sendWelcomeEmail } = req.body;

      if (!email || !displayName) {
        return res.status(400).json({ error: "Email and display name are required" });
      }

      const validRoles = ["Standard User", "Analyst", "Domain Admin"];
      if (role && !validRoles.includes(role)) {
        return res.status(400).json({ error: "Invalid role. Must be 'Standard User', 'Analyst', or 'Domain Admin'" });
      }

      // Validate domain access
      const currentDomain = currentUser.email.split("@")[1];
      const newUserDomain = email.split("@")[1];
      if (currentDomain !== newUserDomain && currentUser.role !== "Global Admin") {
        return res.status(400).json({ error: `User must have an @${currentDomain} email address` });
      }

      // Check if user already exists
      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        return res.status(400).json({ error: "User already exists with this email" });
      }

      // Get tenant info based on new user's domain (not current user's domain for cross-tenant provisioning)
      const tenant = await storage.getTenantByDomain(newUserDomain);
      if (!tenant) {
        return res.status(400).json({ error: `No tenant found for domain @${newUserDomain}. The tenant must be created first.` });
      }

      // Create user with SSO marker (no password needed for Entra users)
      const avatar = displayName.charAt(0).toUpperCase();
      const newUser = await storage.createUser({
        email,
        password: "__SSO_USER__", // Marker for SSO-only users (never used for login)
        name: displayName,
        role: role || "Standard User",
        company: tenant.name,
        companySize: "",
        jobTitle: jobTitle || "",
        industry: "",
        country: "",
        avatar,
        emailVerified: true, // SSO users are pre-verified
        status: "active",
        entraId: entraUserId || null,
        authProvider: "entra", // Mark as SSO user
      });

      // Update tenant user count
      await storage.updateTenant(tenant.id, { 
        userCount: (tenant.userCount || 0) + 1 
      });

      // Send welcome email if requested
      if (sendWelcomeEmail) {
        const { sendUserProvisionedWelcomeEmail } = await import("../services/email-service");
        const baseUrl = process.env.REPLIT_DEV_DOMAIN 
          ? `https://${process.env.REPLIT_DEV_DOMAIN}`
          : "https://orbit.synozur.com";
        
        await sendUserProvisionedWelcomeEmail(
          email,
          displayName,
          tenant.name,
          role || "Standard User",
          currentUser.name,
          baseUrl
        );
      }

      res.json(toPublicUser(newUser));
    } catch (error: any) {
      console.error("Entra provision error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // ==================== TENANT ADMIN - INVITATIONS ====================

  // Get seat usage counts for the invite dialog
  app.get("/api/team/seat-usage", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (user.role !== "Domain Admin" && user.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const domain = user.email.split("@")[1];
      const tenant = await storage.getTenantByDomain(domain);
      const tenantUsers = await storage.getUsersByDomain(domain);
      const allInvites = await storage.getTenantInvitesByDomain(domain);
      const pendingInvites = allInvites.filter((i) => i.status === "pending");

      const seatCount = (tenant as any)?.seatCount as number | null | undefined;
      const stripeSeatsManaged = !!seatCount && !(tenant as any)?.billingManagedManually;

      if (stripeSeatsManaged) {
        const totalUsed = tenantUsers.length + pendingInvites.length;
        return res.json({
          stripeSeatsManaged: true,
          seatCount: seatCount!,
          totalUsed,
          adminCount: null,
          adminUserLimit: null,
          readWriteCount: null,
          readWriteUserLimit: null,
        });
      }

      const adminUserLimit = (tenant as any)?.adminUserLimit ?? 1;
      const readWriteUserLimit = (tenant as any)?.readWriteUserLimit ?? 2;

      const adminCount =
        tenantUsers.filter((u) => u.role === "Domain Admin" || u.role === "Global Admin").length +
        pendingInvites.filter((i) => i.invitedRole === "Domain Admin").length;
      const readWriteCount =
        tenantUsers.filter((u) => u.role === "Standard User" || u.role === "Analyst").length +
        pendingInvites.filter((i) => i.invitedRole === "Standard User" || i.invitedRole === "Analyst").length;

      return res.json({
        stripeSeatsManaged: false,
        seatCount: null,
        totalUsed: null,
        adminCount,
        adminUserLimit,
        readWriteCount,
        readWriteUserLimit,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Get pending invites for current tenant
  app.get("/api/team/invites", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (user.role !== "Domain Admin" && user.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const domain = user.email.split("@")[1];
      const invites = await storage.getTenantInvitesByDomain(domain);
      res.json(invites);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Send team invite
  app.post("/api/team/invites", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (user.role !== "Domain Admin" && user.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const { email, role } = req.body;
      if (!email || !email.includes("@")) {
        return res.status(400).json({ error: "Valid email required" });
      }

      const domain = user.email.split("@")[1];
      const inviteeDomain = email.split("@")[1];
      
      // Must invite users to same domain
      if (inviteeDomain !== domain) {
        return res.status(400).json({ error: `Invitees must have an @${domain} email address` });
      }

      // Check if user already exists
      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        return res.status(400).json({ error: "User already exists with this email" });
      }

      // Check for existing pending invite
      const existingInvites = await storage.getTenantInvitesByDomain(domain);
      const pendingInvite = existingInvites.find(i => i.email === email && i.status === "pending");
      if (pendingInvite) {
        return res.status(400).json({ error: "Invite already pending for this email" });
      }

      const validRoles = ["Standard User", "Analyst", "Domain Admin"];
      const invitedRole = validRoles.includes(role) ? role : "Standard User";

      // Check user role limits
      const tenant = await storage.getTenantByDomain(domain);
      if (tenant) {
        const tenantUsers = await storage.getUsersByDomain(domain);

        // Stripe seat-count enforcement: when the tenant has a paid subscription
        // with a known seat quantity, that quantity is the source of truth for
        // the total allowed users — purchased seats override the static plan
        // role caps so customers can buy more capacity self-serve.
        const seatCount = (tenant as any).seatCount as number | null | undefined;
        const stripeSeatsManaged =
          !!seatCount && !(tenant as any).billingManagedManually;
        const pendingInvites = existingInvites.filter((i) => i.status === "pending");

        if (stripeSeatsManaged) {
          if (tenantUsers.length + pendingInvites.length >= seatCount!) {
            return res.status(400).json({
              error: `Seat limit reached (${seatCount} seats purchased). Increase your subscription quantity from Settings → Manage Billing to invite more users.`,
            });
          }
        } else {
          // Legacy plan-based caps (used when Stripe is not driving seats)
          const adminUserLimit = (tenant as any).adminUserLimit ?? 1;
          const readWriteUserLimit = (tenant as any).readWriteUserLimit ?? 2;

          const adminCount = tenantUsers.filter(u => u.role === "Domain Admin" || u.role === "Global Admin").length;
          const readWriteCount = tenantUsers.filter(u => u.role === "Standard User" || u.role === "Analyst").length;
          const pendingAdmins = pendingInvites.filter(i => i.invitedRole === "Domain Admin").length;
          const pendingReadWrite = pendingInvites.filter(i => i.invitedRole === "Standard User" || i.invitedRole === "Analyst").length;

          if (invitedRole === "Domain Admin") {
            if (adminCount + pendingAdmins >= adminUserLimit) {
              return res.status(400).json({
                error: `Admin user limit (${adminUserLimit}) reached for this tenant. Upgrade your plan to add more admin users.`,
              });
            }
          } else {
            if (readWriteCount + pendingReadWrite >= readWriteUserLimit) {
              return res.status(400).json({
                error: `Read-write user limit reached (${readWriteCount + pendingReadWrite}/${readWriteUserLimit} used by Standard Users and Analysts). Upgrade your plan to add more.`,
              });
            }
          }
        }
      }

      // Generate token
      const token = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

      const invite = await storage.createTenantInvite({
        token,
        email,
        tenantDomain: domain,
        invitedRole,
        invitedBy: user.id,
        status: "pending",
        expiresAt,
      });

      // TODO: Send invite email with token link
      // For now, return the invite with token for testing
      res.json({ ...invite, inviteLink: `/auth/accept-invite?token=${token}` });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Revoke invite
  app.delete("/api/team/invites/:id", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (user.role !== "Domain Admin" && user.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const invite = await storage.getTenantInvite(req.params.id);
      if (!invite) {
        return res.status(404).json({ error: "Invite not found" });
      }

      const domain = user.email.split("@")[1];
      if (invite.tenantDomain !== domain && user.role !== "Global Admin") {
        return res.status(403).json({ error: "Cannot revoke invites from another tenant" });
      }

      await storage.updateTenantInvite(req.params.id, { status: "revoked" });
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Accept invite (public endpoint for invitee)
  app.post("/api/team/invites/accept", async (req, res) => {
    try {
      const { token, password, name } = req.body;
      
      if (!token) {
        return res.status(400).json({ error: "Token required" });
      }
      const passwordError = passwordRuleError(password);
      if (passwordError) {
        return res.status(400).json({ error: passwordError });
      }
      if (!name || !name.trim()) {
        return res.status(400).json({ error: "Name required" });
      }

      const invite = await storage.getTenantInviteByToken(token);
      if (!invite) {
        return res.status(404).json({ error: "Invite not found" });
      }

      if (invite.status !== "pending") {
        return res.status(400).json({ error: "Invite is no longer valid" });
      }

      if (new Date() > new Date(invite.expiresAt)) {
        await storage.updateTenantInvite(invite.id, { status: "expired" });
        return res.status(400).json({ error: "Invite has expired" });
      }

      // Check if user already exists
      const existingUser = await storage.getUserByEmail(invite.email);
      if (existingUser) {
        return res.status(400).json({ error: "User already exists" });
      }

      // Get tenant info
      const tenant = await storage.getTenantByDomain(invite.tenantDomain);
      if (!tenant) {
        return res.status(400).json({ error: "Tenant not found" });
      }

      // Re-check user limits at acceptance time. Stripe seats are source of
      // truth when a paid subscription exists; otherwise fall back to the
      // legacy per-role plan caps.
      const tenantUsers = await storage.getUsersByDomain(invite.tenantDomain);
      const seatCount = (tenant as any).seatCount as number | null | undefined;
      const stripeSeatsManaged =
        !!seatCount && !(tenant as any).billingManagedManually;

      if (stripeSeatsManaged) {
        if (tenantUsers.length >= seatCount!) {
          return res.status(400).json({
            error: `Seat limit reached (${seatCount} seats purchased). Ask your administrator to add a seat from Settings → Manage Billing.`,
          });
        }
      } else {
        const adminUserLimit = (tenant as any).adminUserLimit ?? 1;
        const readWriteUserLimit = (tenant as any).readWriteUserLimit ?? 2;
        const adminCount = tenantUsers.filter(u => u.role === "Domain Admin" || u.role === "Global Admin").length;
        const standardCount = tenantUsers.filter(u => u.role === "Standard User").length;

        if (invite.invitedRole === "Domain Admin") {
          if (adminCount >= adminUserLimit) {
            return res.status(400).json({
              error: `Admin user limit (${adminUserLimit}) reached. Contact your administrator.`,
            });
          }
        } else {
          if (standardCount >= readWriteUserLimit) {
            return res.status(400).json({
              error: `User limit (${readWriteUserLimit}) reached. Contact your administrator.`,
            });
          }
        }
      }

      // Hash password and create user
      const hashedPassword = await bcrypt.hash(password, 10);
      const avatar = name.split(" ").map((n: string) => n[0]).join("").toUpperCase().slice(0, 2);

      const newUser = await storage.createUser({
        email: invite.email,
        password: hashedPassword,
        name: name.trim(),
        role: invite.invitedRole,
        company: tenant.name,
        companySize: "",
        jobTitle: "",
        industry: "",
        country: "",
        avatar,
        emailVerified: true,
        status: "active",
        passwordChangedAt: new Date(),
      });

      // Mark invite as accepted
      await storage.updateTenantInvite(invite.id, { 
        status: "accepted",
        acceptedAt: new Date(),
      });

      // Update tenant user count
      await storage.updateTenant(tenant.id, { 
        userCount: tenant.userCount + 1 
      });

      // Set session
      req.session.userId = newUser.id;
      markSessionAuthenticated(req);

      res.json(toPublicUser(newUser));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ==================== TENANT ADMIN - SETTINGS ====================

  // Get dashboard scores with calculated values for baseline and competitors
  app.get("/api/dashboard/scores", async (req, res) => {
    try {
      const ctx = await getRequestContext(req);
      
      // Get baseline company profile
      const companyProfile = await storage.getCompanyProfileByContext(toContextFilter(ctx));
      
      // Get competitors
      const competitors = await storage.getCompetitorsByContext(toContextFilter(ctx));
      
      // Get market businessType for score weighting
      const contextFilter = toContextFilter(ctx);
      const market = contextFilter.marketId ? await storage.getMarket(contextFilter.marketId) : null;
      const businessType = (market as any)?.businessType || "b2b";
      
      // Calculate baseline scores using dedicated baseline function
      let baselineScores: ScoreBreakdown | null = null;
      let baselineTrend: { previousScore: number; delta: number; direction: string } | null = null;
      
      if (companyProfile) {
        baselineScores = calculateBaselineScore({
          description: companyProfile.description,
          crawlData: companyProfile.crawlData as any,
          blogSnapshot: companyProfile.blogSnapshot as any,
          linkedInEngagement: companyProfile.linkedInEngagement as any,
          instagramEngagement: companyProfile.instagramEngagement as any,
          lastCrawl: companyProfile.lastCrawl,
          analysisData: companyProfile.analysisData as any,
        }, businessType);
        
        // Get trend data from score history
        const previousScore = await storage.getLatestScoreForEntity("baseline", companyProfile.id);
        if (previousScore) {
          const delta = Math.round((baselineScores.overallScore - previousScore.overallScore) * 100) / 100;
          baselineTrend = {
            previousScore: previousScore.overallScore,
            delta,
            direction: delta > 0 ? "up" : delta < 0 ? "down" : "stable"
          };
        }
      }
      
      // Calculate competitor scores
      const competitorScores = competitors.map(c => {
        const analysisData = c.analysisData as any;
        const scores = calculateScores(
          analysisData,
          c.linkedInEngagement as any,
          c.instagramEngagement as any,
          c.crawlData as any,
          c.blogSnapshot as any,
          c.lastCrawl ? new Date(c.lastCrawl) : null,
          businessType
        );
        return {
          id: c.id,
          name: c.name,
          ...scores,
        };
      });
      
      // Calculate market average
      const avgInnovation = competitorScores.length > 0
        ? competitorScores.reduce((sum, c) => sum + c.innovationScore, 0) / competitorScores.length
        : 50;
      const avgMarketPresence = competitorScores.length > 0
        ? competitorScores.reduce((sum, c) => sum + c.marketPresenceScore, 0) / competitorScores.length
        : 50;
      const avgOverall = competitorScores.length > 0
        ? competitorScores.reduce((sum, c) => sum + c.overallScore, 0) / competitorScores.length
        : 50;
      
      // Calculate delta vs market average
      const baselineOverall = baselineScores?.overallScore || 0;
      const deltaVsMarket = baselineOverall - avgOverall;
      const deltaPercent = avgOverall > 0 ? Math.round((deltaVsMarket / avgOverall) * 100) : 0;
      
      // Save score history for baseline (once per period to avoid duplicates)
      if (companyProfile && baselineScores) {
        try {
          const existingScore = await storage.getLatestScoreForEntity("baseline", companyProfile.id);
          const currentPeriod = getCurrentWeeklyPeriod(); // YYYY-Wxx format
          const existingPeriod = existingScore?.period || null;
          
          // Only save if no history exists yet OR we're in a new period
          if (!existingScore || existingPeriod !== currentPeriod) {
            await storage.createScoreHistory({
              entityType: "baseline",
              entityId: companyProfile.id,
              entityName: companyProfile.companyName || "Your Company",
              tenantDomain: ctx.tenantDomain,
              marketId: ctx.marketId,
              innovationScore: Math.round(baselineScores.innovationScore),
              marketPresenceScore: Math.round(baselineScores.marketPresenceScore),
              contentActivityScore: Math.round(baselineScores.contentActivityScore),
              socialEngagementScore: Math.round(baselineScores.socialEngagementScore),
              overallScore: Math.round(baselineScores.overallScore),
              period: currentPeriod,
              scoreBreakdown: baselineScores.factors,
            });
            console.log(`[Score History] Saved baseline score for period ${currentPeriod}: ${baselineScores.overallScore}`);
          }
        } catch (historyError) {
          console.error("[Score History] Failed to save baseline score:", historyError);
          // Non-blocking - continue even if history save fails
        }
      }
      
      res.json({
        baseline: baselineScores ? {
          name: companyProfile?.companyName || 'Your Company',
          id: companyProfile?.id,
          ...baselineScores,
          trend: baselineTrend,
        } : null,
        competitors: competitorScores,
        marketAverages: {
          innovationScore: Math.round(avgInnovation * 100) / 100,
          marketPresenceScore: Math.round(avgMarketPresence * 100) / 100,
          overallScore: Math.round(avgOverall * 100) / 100,
        },
        deltaVsMarket: {
          absolute: Math.round(deltaVsMarket * 100) / 100,
          percent: deltaPercent,
        },
      });
    } catch (error: any) {
      if (error instanceof ContextError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error("Dashboard scores error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // Get basic tenant info (plan, premium status) for any authenticated user
  app.get("/api/tenant/info", async (req, res) => {
    try {
      const ctx = await getRequestContext(req);

      const tenant = await storage.getTenant(ctx.tenantId);
      
      if (!tenant) {
        const defaultFeatures = getPlanFeatures("trial");
        return res.json({
          plan: "trial",
          isPremium: false,
          features: defaultFeatures,
          engagementWindowDays: DEFAULT_ENGAGEMENT_WINDOW_DAYS,
          engagementMinDelivered: DEFAULT_ENGAGEMENT_MIN_DELIVERED,
          defaultExcludeUnengaged: false,
          defaultMarketingContactsOnly: false,
          usage: { competitorCount: 0, monthlyAnalysisCount: 0 },
        });
      }

      const domain = tenant.domain;
      const effectivePlanForFeatures = resolveEffectivePlan(tenant);
      const isPremium = ["pro", "professional", "enterprise", "unlimited"].includes(effectivePlanForFeatures);
      const features = await getPlanFeaturesAsync(effectivePlanForFeatures);

      const [competitorCount, monthlyAnalysisCount, manualActionRows] = await Promise.all([
        getTenantCompetitorCount(domain),
        getMonthlyAnalysisCount(domain),
        getManualActionUsageSummary(domain, effectivePlanForFeatures),
      ]);

      // Keyed object so clients can look up quota status by action key without scanning an array.
      const manualActionUsage: Record<string, typeof manualActionRows[number]> = {};
      for (const row of manualActionRows) manualActionUsage[row.action] = row;

      const engagementSettings = resolveTenantEngagementSettings(tenant);

      res.json({
        plan: tenant.plan,
        isPremium,
        name: tenant.name,
        mailingAddress: tenant.mailingAddress ?? null,
        features,
        // LinkedIn direct posting is gated until LinkedIn approves the shared
        // Synozur app; the UI uses this to show "coming soon" instead of a
        // broken Connect button.
        linkedinDirectPublishEnabled: isLinkedInDirectPublishEnabled(),
        socialPostingJitterEnabled: tenant.socialPostingJitterEnabled ?? true,
        engagementWindowDays: engagementSettings.windowDays,
        engagementMinDelivered: engagementSettings.minDelivered,
        defaultExcludeUnengaged: engagementSettings.defaultExcludeUnengaged,
        defaultMarketingContactsOnly: engagementSettings.defaultMarketingContactsOnly,
        usage: {
          competitorCount,
          monthlyAnalysisCount,
        },
        limits: {
          competitorLimit: features.competitorLimit as number,
          analysisLimit: features.analysisLimit as number,
        },
        manualActionUsage,
        // billing snapshot for client banners / billing card
        billing: (() => {
          const inGrace = !!(
            tenant.paymentGraceUntil &&
            tenant.paymentGraceUntil.getTime() > Date.now()
          );
          const hasPaid = !!(
            tenant.stripeSubscriptionId &&
            (tenant.subscriptionStatus === "active" ||
              tenant.subscriptionStatus === "trialing")
          );
          // Effective plan tier: derived from Stripe subscription state when
          // billing is not manually managed. If the tenant has no active paid
          // subscription and is not in grace, paid persisted plan tiers are
          // downgraded to "free" for read-time consistency, even if a sweep
          // hasn't run yet.
          let effectivePlan = tenant.plan;
          const persistedPaid = ["pro", "professional", "enterprise", "unlimited"].includes(
            (tenant.plan || "").toLowerCase(),
          );
          if (!tenant.billingManagedManually && persistedPaid && !hasPaid && !inGrace) {
            effectivePlan = "free";
          }
          return {
            subscriptionStatus: tenant.subscriptionStatus ?? null,
            currentPeriodEnd: tenant.currentPeriodEnd ?? null,
            seatCount: tenant.seatCount ?? null,
            paymentGraceUntil: tenant.paymentGraceUntil ?? null,
            inPaymentGrace: inGrace,
            hasPaidSubscription: hasPaid,
            billingManagedManually: !!tenant.billingManagedManually,
            selfServeEnabled: !tenant.billingManagedManually,
            effectivePlan,
          };
        })(),
      });
    } catch (error: any) {
      if (error instanceof ContextError) {
        return res.status(error.status).json({ error: error.message });
      }
      res.status(500).json({ error: error.message });
    }
  });

  // Get current tenant settings (Domain Admin or Global Admin)
  app.get("/api/tenant/settings", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      const domain = user.email.split("@")[1];
      const tenant = await storage.getTenantByDomain(domain);
      
      if (!tenant) {
        return res.status(404).json({ error: "Tenant not found" });
      }

      res.json(tenant);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Update tenant settings (Domain Admin or Global Admin)
  app.patch("/api/tenant/settings", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (user.role !== "Domain Admin" && user.role !== "Global Admin") {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const domain = user.email.split("@")[1];
      const tenant = await storage.getTenantByDomain(domain);
      
      if (!tenant) {
        return res.status(404).json({ error: "Tenant not found" });
      }

      const hexColorRegex = /^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/;
      const validFrequencies = ["daily", "weekly", "disabled"];
      
      const { name, logoUrl, faviconUrl, primaryColor, secondaryColor, monitoringFrequency, entraClientId, entraTenantId, entraClientSecret, entraEnabled, allowedAuthProviders } = req.body;
      const updateData: Record<string, any> = {};
      
      if (name && typeof name === "string" && name.trim()) {
        updateData.name = name.trim();
      }
      if (logoUrl !== undefined) {
        updateData.logoUrl = logoUrl || null;
      }
      if (faviconUrl !== undefined) {
        updateData.faviconUrl = faviconUrl || null;
      }
      // CAN-SPAM physical mailing address for marketing email footers.
      const { mailingAddress } = req.body;
      if (mailingAddress !== undefined) {
        updateData.mailingAddress = typeof mailingAddress === "string" && mailingAddress.trim()
          ? mailingAddress.trim().slice(0, 500)
          : null;
      }
      if (primaryColor && hexColorRegex.test(primaryColor)) {
        updateData.primaryColor = primaryColor;
      }
      if (secondaryColor && hexColorRegex.test(secondaryColor)) {
        updateData.secondaryColor = secondaryColor;
      }
      const { accentColor, neutralColor } = req.body;
      if (accentColor && hexColorRegex.test(accentColor)) {
        updateData.accentColor = accentColor;
      }
      if (neutralColor && hexColorRegex.test(neutralColor)) {
        updateData.neutralColor = neutralColor;
      }
      if (monitoringFrequency && validFrequencies.includes(monitoringFrequency)) {
        updateData.monitoringFrequency = monitoringFrequency;
      }
      // Tenant-level Entra ID configuration (Domain Admin editable)
      if (entraClientId !== undefined) {
        updateData.entraClientId = entraClientId?.trim() || null;
      }
      if (entraTenantId !== undefined) {
        updateData.entraTenantId = entraTenantId?.trim() || null;
      }
      if (entraClientSecret !== undefined) {
        updateData.entraClientSecret = entraClientSecret?.trim() || null;
      }
      if (typeof entraEnabled === "boolean") {
        updateData.entraEnabled = entraEnabled;
      }
      // Task #105: per-tenant allowed auth providers
      if (Array.isArray(allowedAuthProviders)) {
        const valid = ["entra", "google", "password"];
        const cleaned = allowedAuthProviders
          .filter((p: any) => typeof p === "string" && valid.includes(p));
        if (cleaned.length === 0) {
          return res.status(400).json({ error: "At least one auth provider must be allowed" });
        }
        updateData.allowedAuthProviders = Array.from(new Set(cleaned));
      }

      const { socialPostingJitterEnabled } = req.body;
      if (typeof socialPostingJitterEnabled === "boolean") {
        updateData.socialPostingJitterEnabled = socialPostingJitterEnabled;
      }

      const {
        engagementWindowDays,
        engagementMinDelivered,
        defaultExcludeUnengaged,
        defaultMarketingContactsOnly,
      } = req.body;
      if (engagementWindowDays !== undefined) {
        const parsed = typeof engagementWindowDays === "number"
          ? engagementWindowDays
          : typeof engagementWindowDays === "string" && engagementWindowDays.trim() !== ""
            ? Number(engagementWindowDays)
            : NaN;
        if (
          !Number.isInteger(parsed) ||
          parsed < MIN_ENGAGEMENT_WINDOW_DAYS ||
          parsed > MAX_ENGAGEMENT_WINDOW_DAYS
        ) {
          return res.status(400).json({
            error: `Engagement lookback window must be a whole number between ${MIN_ENGAGEMENT_WINDOW_DAYS} and ${MAX_ENGAGEMENT_WINDOW_DAYS} days`,
          });
        }
        updateData.engagementWindowDays = parsed;
      }
      if (engagementMinDelivered !== undefined) {
        const parsed = typeof engagementMinDelivered === "number"
          ? engagementMinDelivered
          : typeof engagementMinDelivered === "string" && engagementMinDelivered.trim() !== ""
            ? Number(engagementMinDelivered)
            : NaN;
        if (
          !Number.isInteger(parsed) ||
          parsed < MIN_ENGAGEMENT_MIN_DELIVERED ||
          parsed > MAX_ENGAGEMENT_MIN_DELIVERED
        ) {
          return res.status(400).json({
            error: `Minimum delivered emails must be a whole number between ${MIN_ENGAGEMENT_MIN_DELIVERED} and ${MAX_ENGAGEMENT_MIN_DELIVERED}`,
          });
        }
        updateData.engagementMinDelivered = parsed;
      }
      if (defaultExcludeUnengaged !== undefined) {
        if (typeof defaultExcludeUnengaged !== "boolean") {
          return res.status(400).json({ error: "defaultExcludeUnengaged must be a boolean" });
        }
        updateData.defaultExcludeUnengaged = defaultExcludeUnengaged;
      }
      if (defaultMarketingContactsOnly !== undefined) {
        if (typeof defaultMarketingContactsOnly !== "boolean") {
          return res.status(400).json({ error: "defaultMarketingContactsOnly must be a boolean" });
        }
        updateData.defaultMarketingContactsOnly = defaultMarketingContactsOnly;
      }

      if (Object.keys(updateData).length === 0) {
        return res.status(400).json({ error: "No valid fields to update" });
      }

      const updated = await storage.updateTenant(tenant.id, updateData);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ==================== TENANT ADMIN - COMPANY ROSTER ====================

  app.get("/api/tenant/company-roster", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (!hasAdminAccess(user.role)) {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const tenantDomain = user.email.split("@")[1];
      const tenant = await storage.getTenantByDomain(tenantDomain);
      if (!tenant) {
        return res.status(404).json({ error: "Tenant not found" });
      }

      const tenantMarkets = await storage.getMarketsByTenant(tenant.id);
      const allCompetitors = await storage.getCompetitorsByTenantDomain(tenantDomain);
      const allProfiles = await storage.getCompanyProfilesByTenantDomain(tenantDomain);

      interface RosterEntry {
        id: string;
        name: string;
        canonicalDomain: string;
        url: string;
        organizationId: string | null;
        organizationName: string | null;
        faviconUrl: string | null;
        lastCrawl: string | null;
        lastFullCrawl: string | null;
        lastSocialCrawl: string | null;
        lastWebsiteMonitor: string | null;
        markets: Array<{
          marketId: string;
          marketName: string;
          role: "baseline" | "competitor";
          entityId: string;
        }>;
        sourceType: "competitor" | "baseline" | "both";
        linkedInUrl: string | null;
        instagramUrl: string | null;
        twitterUrl: string | null;
      }

      const rosterMap = new Map<string, RosterEntry>();

      const marketNameMap = new Map<string, string>();
      for (const m of tenantMarkets) {
        marketNameMap.set(m.id, m.name);
      }

      const allOrgIds = [
        ...allCompetitors.map(c => c.organizationId),
        ...allProfiles.map(p => p.organizationId),
      ].filter((id): id is string => Boolean(id));
      const orgMap = await storage.getOrganizationsByIds(allOrgIds);

      for (const comp of allCompetitors) {
        if (comp.status !== "Active") continue;
        const domain = normalizeToCanonicalDomain(comp.url);
        let entry = rosterMap.get(domain);
        if (!entry) {
          const org: any = comp.organizationId ? orgMap.get(comp.organizationId) || null : null;
          entry = {
            id: comp.id,
            name: comp.name,
            canonicalDomain: domain,
            url: comp.url,
            organizationId: comp.organizationId || null,
            organizationName: org?.name || null,
            faviconUrl: comp.faviconUrl || org?.faviconUrl || null,
            lastCrawl: comp.lastCrawl || org?.lastCrawl || null,
            lastFullCrawl: (comp.lastFullCrawl || org?.lastFullCrawl)?.toString() || null,
            lastSocialCrawl: (comp.lastSocialCrawl || org?.lastSocialCrawl)?.toString() || null,
            lastWebsiteMonitor: (comp.lastWebsiteMonitor || org?.lastWebsiteMonitor)?.toString() || null,
            markets: [],
            sourceType: "competitor",
            linkedInUrl: comp.linkedInUrl || org?.linkedInUrl || null,
            instagramUrl: comp.instagramUrl || org?.instagramUrl || null,
            twitterUrl: comp.twitterUrl || org?.twitterUrl || null,
          };
          rosterMap.set(domain, entry);
        }

        const marketName = comp.marketId ? (marketNameMap.get(comp.marketId) || "Unknown") : "Default";
        entry.markets.push({
          marketId: comp.marketId || "",
          marketName,
          role: "competitor",
          entityId: comp.id,
        });
      }

      for (const profile of allProfiles) {
        const domain = normalizeToCanonicalDomain(profile.websiteUrl);
        let entry = rosterMap.get(domain);
        if (!entry) {
          const org: any = profile.organizationId ? orgMap.get(profile.organizationId) || null : null;
          entry = {
            id: profile.id,
            name: profile.companyName,
            canonicalDomain: domain,
            url: profile.websiteUrl,
            organizationId: profile.organizationId || null,
            organizationName: org?.name || null,
            faviconUrl: profile.logoUrl || org?.faviconUrl || null,
            lastCrawl: profile.lastCrawl || org?.lastCrawl || null,
            lastFullCrawl: (profile.lastFullCrawl || org?.lastFullCrawl)?.toString() || null,
            lastSocialCrawl: (profile.lastSocialCrawl || org?.lastSocialCrawl)?.toString() || null,
            lastWebsiteMonitor: (profile.lastWebsiteMonitor || org?.lastWebsiteMonitor)?.toString() || null,
            markets: [],
            sourceType: "baseline",
            linkedInUrl: profile.linkedInUrl || org?.linkedInUrl || null,
            instagramUrl: profile.instagramUrl || org?.instagramUrl || null,
            twitterUrl: profile.twitterUrl || org?.twitterUrl || null,
          };
          rosterMap.set(domain, entry);
        } else {
          if (entry.sourceType === "competitor") {
            entry.sourceType = "both";
          }
        }

        const marketName = profile.marketId ? (marketNameMap.get(profile.marketId) || "Unknown") : "Default";
        entry.markets.push({
          marketId: profile.marketId || "",
          marketName,
          role: "baseline",
          entityId: profile.id,
        });
      }

      const roster = Array.from(rosterMap.values()).sort((a, b) => a.name.localeCompare(b.name));

      const duplicates = detectDuplicates(roster);

      res.json({ roster, duplicates, totalMarkets: tenantMarkets.length });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/tenant/company-roster/merge", async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (!hasAdminAccess(user.role)) {
        return res.status(403).json({ error: "Access denied - Admin only" });
      }

      const { primaryDomain, secondaryDomain } = req.body;
      if (!primaryDomain || !secondaryDomain) {
        return res.status(400).json({ error: "Both primaryDomain and secondaryDomain are required" });
      }
      if (primaryDomain === secondaryDomain) {
        return res.status(400).json({ error: "Cannot merge a company with itself" });
      }

      const tenantDomain = user.email.split("@")[1];
      const allCompetitors = await storage.getCompetitorsByTenantDomain(tenantDomain);
      const allProfiles = await storage.getCompanyProfilesByTenantDomain(tenantDomain);

      const primaryCompetitors = allCompetitors.filter(c => normalizeToCanonicalDomain(c.url) === primaryDomain && c.status === "Active");
      const secondaryCompetitors = allCompetitors.filter(c => normalizeToCanonicalDomain(c.url) === secondaryDomain && c.status === "Active");
      const primaryProfiles = allProfiles.filter(p => normalizeToCanonicalDomain(p.websiteUrl) === primaryDomain);
      const secondaryProfiles = allProfiles.filter(p => normalizeToCanonicalDomain(p.websiteUrl) === secondaryDomain);

      const hasPrimary = primaryCompetitors.length > 0 || primaryProfiles.length > 0;
      const hasSecondary = secondaryCompetitors.length > 0 || secondaryProfiles.length > 0;

      if (!hasPrimary) {
        return res.status(404).json({ error: "Primary company not found in this tenant" });
      }
      if (!hasSecondary) {
        return res.status(404).json({ error: "Secondary company not found in this tenant" });
      }

      const primaryEntity = primaryCompetitors[0] || primaryProfiles[0];
      let targetOrgId = primaryEntity.organizationId;
      if (!targetOrgId) {
        const url = primaryCompetitors[0]?.url || primaryProfiles[0]?.websiteUrl;
        const name = primaryCompetitors[0]?.name || primaryProfiles[0]?.companyName;
        const org = await storage.findOrCreateOrganization(url, name);
        targetOrgId = org.id;
        for (const c of primaryCompetitors) {
          await storage.updateCompetitor(c.id, { organizationId: targetOrgId } as any);
        }
        for (const p of primaryProfiles) {
          await storage.updateCompanyProfile(p.id, { organizationId: targetOrgId });
        }
      }

      for (const c of secondaryCompetitors) {
        const oldOrgId = c.organizationId;
        if (oldOrgId === targetOrgId) continue;
        await storage.updateCompetitor(c.id, { organizationId: targetOrgId } as any);
        await storage.incrementOrgRefCount(targetOrgId);
        if (oldOrgId) {
          await storage.decrementOrgRefCount(oldOrgId);
        }
      }

      for (const p of secondaryProfiles) {
        const oldOrgId = p.organizationId;
        if (oldOrgId === targetOrgId) continue;
        await storage.updateCompanyProfile(p.id, { organizationId: targetOrgId });
        await storage.incrementOrgRefCount(targetOrgId);
        if (oldOrgId) {
          await storage.decrementOrgRefCount(oldOrgId);
        }
      }

      const secondaryName = secondaryCompetitors[0]?.name || secondaryProfiles[0]?.companyName || secondaryDomain;
      const primaryName = primaryCompetitors[0]?.name || primaryProfiles[0]?.companyName || primaryDomain;

      await storage.createActivity({
        type: "merge",
        sourceType: "baseline",
        competitorName: primaryName,
        description: `Merged "${secondaryName}" (${secondaryDomain}) into "${primaryName}" (${primaryDomain})`,
        summary: `Company records consolidated under organization linked to ${primaryDomain}`,
        date: new Date().toISOString(),
        impact: "Low",
        userId: user.id,
        tenantDomain,
      });

      res.json({
        success: true,
        message: `Merged ${secondaryDomain} into ${primaryDomain}`,
        targetOrganizationId: targetOrgId,
        mergedCompetitors: secondaryCompetitors.length,
        mergedProfiles: secondaryProfiles.length,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\b(inc|llc|ltd|corp|co|company|group|holdings|technologies|technology|tech|solutions|services|software)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface DuplicateGroup {
  reason: string;
  entries: Array<{ canonicalDomain: string; name: string }>;
}

function detectDuplicates(
  roster: Array<{ canonicalDomain: string; name: string; organizationId: string | null }>
): DuplicateGroup[] {
  const groups: DuplicateGroup[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < roster.length; i++) {
    for (let j = i + 1; j < roster.length; j++) {
      const a = roster[i];
      const b = roster[j];
      const pairKey = [a.canonicalDomain, b.canonicalDomain].sort().join("|");
      if (seen.has(pairKey)) continue;

      if (a.organizationId && b.organizationId && a.organizationId === b.organizationId) {
        continue;
      }

      const normA = normalizeCompanyName(a.name);
      const normB = normalizeCompanyName(b.name);
      if (normA.length >= 3 && normB.length >= 3) {
        if (normA === normB) {
          seen.add(pairKey);
          groups.push({
            reason: "Identical company name",
            entries: [
              { canonicalDomain: a.canonicalDomain, name: a.name },
              { canonicalDomain: b.canonicalDomain, name: b.name },
            ],
          });
          continue;
        }

        const maxLen = Math.max(normA.length, normB.length);
        const dist = levenshteinDistance(normA, normB);
        const similarity = 1 - dist / maxLen;
        if (similarity >= 0.8) {
          seen.add(pairKey);
          groups.push({
            reason: `Similar name (${Math.round(similarity * 100)}% match)`,
            entries: [
              { canonicalDomain: a.canonicalDomain, name: a.name },
              { canonicalDomain: b.canonicalDomain, name: b.name },
            ],
          });
        }
      }
    }
  }

  return groups;
}
