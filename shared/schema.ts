import { sql } from "drizzle-orm";
import { pgTable, text, varchar, uuid, timestamp, date, integer, bigint, jsonb, serial, boolean, check, index, uniqueIndex, unique, real, primaryKey, type AnyPgColumn } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { relations } from "drizzle-orm";
import type { EventPresence, MeetingBrief, MeetingContact, MeetingDraftContext, CalendarInvitationState } from "./conference-meetings";
import type { OutcomeInput } from "./win-loss";
import type { RotationPlan } from "./catalog";
import { writingPerspectiveSchema } from "./writing-perspective";

export const salesOutcomes = pgTable("sales_outcomes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").notNull().references(() => markets.id, { onDelete: "cascade" }),
  data: jsonb("data").$type<OutcomeInput>().notNull(),
  source: text("source").notNull(),
  externalId: text("external_id"),
  sourceSnapshot: jsonb("source_snapshot"),
  version: integer("version").notNull().default(1),
  createdBy: varchar("created_by").notNull(),
  updatedBy: varchar("updated_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => ({
  external: uniqueIndex("sales_outcomes_external_idx").on(t.tenantDomain, t.marketId, t.externalId),
  scope: index("sales_outcomes_scope_idx").on(t.tenantDomain, t.marketId),
}));

export const salesOutcomeReviews = pgTable("sales_outcome_reviews", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").notNull().references(() => markets.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  payload: jsonb("payload").notNull(),
  createdBy: varchar("created_by").notNull(),
  approvedBy: varchar("approved_by"),
  approvedAt: timestamp("approved_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => ({ scope: index("sales_outcome_reviews_scope_idx").on(t.tenantDomain, t.marketId, t.kind) }));

// Preserve the delivery ledger even if manual meeting prep is edited or removed.
export const conferenceCalendarInvitations = pgTable("conference_calendar_invitations", {
  prospectId: varchar("prospect_id").primaryKey(),
  tenantDomain: text("tenant_domain").notNull(),
  transactionId: uuid("transaction_id").notNull().unique(),
  state: jsonb("state").$type<CalendarInvitationState>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  name: text("name").notNull(),
  // Valid roles: "Standard User" | "Analyst" | "Domain Admin" | "Consultant" | "Global Admin"
  // Standard User: read-only. Analyst: content authoring + intelligence building (no user/billing mgmt).
  // Domain Admin: full tenant admin. Consultant: cross-tenant read (Synozur staff). Global Admin: superadmin.
  role: text("role").notNull().default("Standard User"),
  company: text("company").notNull(),
  companySize: text("company_size"),
  jobTitle: text("job_title"),
  industry: text("industry"),
  country: text("country"),
  avatar: text("avatar").notNull(),
  entraId: text("entra_id"),
  googleId: text("google_id"),
  authProvider: text("auth_provider").default("local"),
  emailVerified: boolean("email_verified").default(false),
  status: text("status").default("active"), // active, pending_verification, suspended
  weeklyDigestEnabled: boolean("weekly_digest_enabled").default(true), // Opt-in for weekly competitor digest emails
  alertsEnabled: boolean("alerts_enabled").default(false), // Opt-in for real-time competitor change alerts (in-app)
  alertThreshold: text("alert_threshold").default("high"), // "high" | "medium" | "all" — minimum significance to trigger alert
  alertEmailEnabled: boolean("alert_email_enabled").default(false), // Opt-in for competitor change alert emails
  mentionEmailEnabled: boolean("mention_email_enabled").default(true), // Email when @mentioned in a comment
  assignmentEmailEnabled: boolean("assignment_email_enabled").default(true), // Email when assigned an action item
  lastDismissedChangelogVersion: varchar("last_dismissed_changelog_version"),
  // Microsoft Graph delegated tokens for user-context Graph operations
  // (Planner sync, mailbox actions). Captured via incremental consent.
  graphAccessToken: text("graph_access_token"),
  graphRefreshToken: text("graph_refresh_token"),
  graphTokenExpiresAt: timestamp("graph_token_expires_at"),
  graphScopes: text("graph_scopes"), // space-separated scopes granted
  // Admin-forced password expiry. While passwordChangeRequired is true the
  // user may only set a new password; sessions that started before
  // passwordExpiredAt are rejected.
  passwordChangeRequired: boolean("password_change_required").notNull().default(false),
  passwordExpiredAt: timestamp("password_expired_at"),
  passwordExpiredBy: varchar("password_expired_by"),
  passwordChangedAt: timestamp("password_changed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const emailVerificationTokens = pgTable("email_verification_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  token: text("token").notNull().unique(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  company: text("company").notNull(),
  entraId: text("entra_id"),
  azureTenantId: text("azure_tenant_id"),
  expiresAt: timestamp("expires_at").notNull(),
  used: boolean("used").default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  token: text("token").notNull().unique(),
  userId: varchar("user_id").notNull().references(() => users.id),
  email: text("email").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  used: boolean("used").default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const tenantInvites = pgTable("tenant_invites", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  token: text("token").notNull().unique(),
  email: text("email").notNull(),
  tenantDomain: text("tenant_domain").notNull(),
  invitedRole: text("invited_role").notNull().default("Standard User"),
  invitedBy: varchar("invited_by").notNull().references(() => users.id),
  status: text("status").notNull().default("pending"), // pending, accepted, expired, revoked
  expiresAt: timestamp("expires_at").notNull(),
  acceptedAt: timestamp("accepted_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantStatusExpiresIdx: index("tenant_invites_tenant_status_idx").on(table.tenantDomain, table.status, table.expiresAt),
}));

export const tenants = pgTable("tenants", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  domain: text("domain").notNull().unique(),
  name: text("name").notNull(),
  plan: text("plan").notNull().default("trial"), // trial, free, pro, enterprise
  status: text("status").notNull().default("active"),
  trialStartDate: timestamp("trial_start_date"), // When trial period began
  trialEndsAt: timestamp("trial_ends_at"), // When trial period expires (60 days from start)
  lastTrialReminderSent: text("last_trial_reminder_sent"), // Track which reminder was last sent: day7, day30, day46, day53, day57, day59, day60
  userCount: integer("user_count").notNull().default(0),
  competitorLimit: integer("competitor_limit").notNull().default(3),
  analysisLimit: integer("analysis_limit").notNull().default(5),
  adminUserLimit: integer("admin_user_limit").notNull().default(1),
  readWriteUserLimit: integer("read_write_user_limit").notNull().default(2),
  readOnlyUserLimit: integer("read_only_user_limit").notNull().default(5),
  monitoringFrequency: text("monitoring_frequency").default("weekly"), // weekly, daily, disabled
  socialMonitoringEnabled: boolean("social_monitoring_enabled").default(false), // Premium feature
  logoUrl: text("logo_url"),
  faviconUrl: text("favicon_url"),
  // Physical mailing address for CAN-SPAM compliance — injected into every
  // marketing email footer alongside the unsubscribe links.
  mailingAddress: text("mailing_address"),
  // Null preserves existing guidance until the workspace explicitly chooses.
  writingPerspective: text("writing_perspective").$type<import("./writing-perspective").WritingPerspective>(),
  primaryColor: text("primary_color").default("#810FFB"),
  secondaryColor: text("secondary_color").default("#E60CB3"),
  // Extended brand palette for graphics generation
  accentColor: text("accent_color"), // tertiary accent (e.g. chart highlights, CTA)
  neutralColor: text("neutral_color"), // background/neutral tint (e.g. off-white, light grey)
  // Tenant-level Entra ID configuration (Domain Admin editable)
  entraClientId: text("entra_client_id"), // Azure AD App Registration Client ID
  entraTenantId: text("entra_tenant_id"), // Azure AD Tenant ID
  entraClientSecret: text("entra_client_secret"), // Azure AD App Registration Client Secret (encrypted)
  entraEnabled: boolean("entra_enabled").default(false), // Whether tenant-level Entra SSO is enabled
  // Allowed auth providers (subset of: "entra", "google", "password").
  // Empty array means "no restriction" — frontend treats null/empty as default of all three.
  allowedAuthProviders: text("allowed_auth_providers").array().default(sql`ARRAY['entra','google','password']::text[]`),
  // Multi-market settings (Enterprise tier feature)
  multiMarketEnabled: boolean("multi_market_enabled").default(false), // Whether tenant can create multiple markets
  marketLimit: integer("market_limit"), // Maximum number of markets allowed (NULL = unlimited)
  // SharePoint Embedded (SPE) file storage — tenant-level container configuration
  speContainerIdDev: text("spe_container_id_dev"), // SPE container ID for development environment
  speContainerIdProd: text("spe_container_id_prod"), // SPE container ID for production environment
  speStorageEnabled: boolean("spe_storage_enabled").default(false), // Whether SPE storage is active for this tenant
  speMigrationStatus: text("spe_migration_status"), // pending | in_progress | completed | failed
  speMigrationStartedAt: timestamp("spe_migration_started_at"), // When SPE migration began
  // SEO tracking refresh cadence (in days) — null falls back to platform default of 7
  seoRefreshIntervalDays: integer("seo_refresh_interval_days").default(7),
  // Stripe billing
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  subscriptionStatus: text("subscription_status"), // active | trialing | past_due | canceled | incomplete | unpaid | null
  currentPeriodEnd: timestamp("current_period_end"),
  seatCount: integer("seat_count"), // Stripe subscription quantity (paid seats)
  paymentGraceUntil: timestamp("payment_grace_until"), // 7-day grace after payment_failed
  billingManagedManually: boolean("billing_managed_manually").notNull().default(false), // Global Admin override
  // Vega Launchpad direct-push integration (Task #117)
  vegaLaunchpadUrl: text("vega_launchpad_url"), // Base URL of the Vega Launchpad API the tenant pushes to
  vegaLaunchpadApiKey: text("vega_launchpad_api_key"), // API key (or OAuth token) used for push auth
  vegaLaunchpadWorkspaceId: text("vega_launchpad_workspace_id"), // Optional Vega-side workspace/tenant identifier
  vegaLaunchpadConnectedAt: timestamp("vega_launchpad_connected_at"),
  // Public/anonymous endpoint rate limit override (requests per minute).
  // NULL falls back to the platform default (10 rpm).
  publicRateLimitPerMinute: integer("public_rate_limit_per_minute"),
  // Naturalistic posting delay: when true (default) the publish worker adds a
  // random 0–600 s offset to each post so they don't land at exactly :00.
  // Tenants can disable this globally; individual posts can override with
  // exactSchedule = true regardless of this setting.
  socialPostingJitterEnabled: boolean("social_posting_jitter_enabled").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Persistent rate limit buckets — survives server restarts and works across
// multiple processes. Keyed by (tenant_domain, scope, key). Use the literal
// "_global" tenant_domain for non-tenant-scoped limits (e.g. signup by IP).
export const rateLimitBuckets = pgTable("rate_limit_buckets", {
  tenantDomain: text("tenant_domain").notNull(),
  scope: text("scope").notNull(),
  key: text("key").notNull(),
  count: integer("count").notNull().default(0),
  resetAt: timestamp("reset_at").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.tenantDomain, t.scope, t.key] }),
}));

export type RateLimitBucket = typeof rateLimitBuckets.$inferSelect;

// Billing event audit log — provides idempotency for Stripe webhooks
export const billingEvents = pgTable("billing_events", {
  id: text("id").primaryKey(), // Stripe event id (evt_*)
  type: text("type").notNull(),
  tenantId: varchar("tenant_id"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  payload: jsonb("payload"),
  processedAt: timestamp("processed_at").notNull().defaultNow(),
}, (table) => ({
  tenantIdIdx: index("billing_events_tenant_id_idx").on(table.tenantId, table.processedAt),
}));

export type BillingEvent = typeof billingEvents.$inferSelect;

export const domainBlocklist = pgTable("domain_blocklist", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  domain: text("domain").notNull().unique(),
  reason: text("reason"), // e.g., "Personal email provider", "Generic domain"
  createdBy: varchar("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Service Plans - defines plan templates with default limits
export const servicePlans = pgTable("service_plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().unique(), // e.g., "trial", "free", "pro", "enterprise"
  displayName: text("display_name").notNull(), // e.g., "Trial", "Free", "Pro", "Enterprise"
  description: text("description"),
  // Usage limits
  competitorLimit: integer("competitor_limit").notNull().default(3),
  analysisLimit: integer("analysis_limit").notNull().default(5),
  // User limits
  adminUserLimit: integer("admin_user_limit").notNull().default(1),
  readWriteUserLimit: integer("read_write_user_limit").notNull().default(2),
  readOnlyUserLimit: integer("read_only_user_limit").notNull().default(5),
  // Multi-market settings
  multiMarketEnabled: boolean("multi_market_enabled").notNull().default(false),
  marketLimit: integer("market_limit"), // NULL = unlimited
  // Premium features - Monitoring controls
  monitoringFrequency: text("monitoring_frequency").default("weekly"), // weekly, daily, disabled (controls website crawls)
  socialMonitoringEnabled: boolean("social_monitoring_enabled").default(false),
  websiteMonitorEnabled: boolean("website_monitor_enabled").default(false), // AI-powered website change detection
  productMonitorEnabled: boolean("product_monitor_enabled").default(false), // Standalone product URL monitoring
  // Feature access flags - flexible JSONB for easy extensibility
  // Keys are feature identifiers, values are booleans. See FEATURE_REGISTRY in plan-policy.ts.
  features: jsonb("features").notNull().default({}),
  // Trial settings
  trialDays: integer("trial_days"), // Only applicable for trial plan
  // Pricing (for display purposes)
  monthlyPrice: integer("monthly_price"), // In cents, NULL = free or contact sales
  annualPrice: integer("annual_price"), // In cents, NULL = free or contact sales
  // Status
  isActive: boolean("is_active").notNull().default(true),
  isDefault: boolean("is_default").notNull().default(false), // Default plan for new signups
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertServicePlanSchema = createInsertSchema(servicePlans).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertServicePlan = z.infer<typeof insertServicePlanSchema>;
export type ServicePlan = typeof servicePlans.$inferSelect;

// Markets - a "market" is a context containing a baseline company, competitors, and projects
// Enterprise tenants can have multiple markets for different client work
export const markets = pgTable("markets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  businessType: text("business_type").notNull().default("b2b"),
  isDefault: boolean("is_default").notNull().default(false),
  status: text("status").notNull().default("active"), // active, archived
  // Per-market brand colors — used by the event image compositor and PDF renderer.
  // When set, these override the tenant-level primaryColor / secondaryColor.
  primaryColor: text("primary_color"),
  secondaryColor: text("secondary_color"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  lastVisitedAt: timestamp("last_visited_at"),
  // Stamped by generateMatrixForMarket() after every successful rebuild so the
  // staleness check in GET /api/opportunity-matrix has a reliable anchor that
  // is unaffected by user cell edits.
  matrixLastRebuiltAt: timestamp("matrix_last_rebuilt_at"),
}, (table) => ({
  tenantIdIdx: index("markets_tenant_id_idx").on(table.tenantId),
}));

// Consultant access grants - allows consultants to access specific tenants
export const consultantAccess = pgTable("consultant_access", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("active"), // active, revoked
  grantedBy: varchar("granted_by").notNull().references(() => users.id),
  grantedAt: timestamp("granted_at").notNull().defaultNow(),
  revokedAt: timestamp("revoked_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantStatusIdx: index("consultant_access_tenant_status_idx").on(table.tenantId, table.status),
}));

export const clientProjects = pgTable("client_projects", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(), // e.g., "Rightpoint Q1 2026 Analysis"
  clientName: text("client_name").notNull(), // e.g., "Rightpoint"
  clientDomain: text("client_domain"), // optional: rightpoint.com
  description: text("description"),
  analysisType: text("analysis_type").notNull().default("company"), // company, product
  status: text("status").notNull().default("active"), // active, completed, archived
  notifyOnUpdates: boolean("notify_on_updates").default(false), // Notify when competitor site/social updates detected
  tenantDomain: text("tenant_domain").notNull(), // owner tenant (e.g., synozur.com)
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context (nullable for migration)
  ownerUserId: varchar("owner_user_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("client_projects_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const products = pgTable("products", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  productType: text("product_type").notNull().default("product"),
  url: text("url"), // Product page URL
  companyName: text("company_name"), // Company that makes this product
  competitorId: varchar("competitor_id").references(() => competitors.id, { onDelete: "set null" }), // Optional link to competitor
  companyProfileId: varchar("company_profile_id").references(() => companyProfiles.id, { onDelete: "set null" }), // Link to baseline company (for your products)
  isBaseline: boolean("is_baseline").default(false), // True for your products, false for competitor products
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context (nullable for migration)
  createdBy: varchar("created_by").notNull().references(() => users.id),
  crawlData: jsonb("crawl_data"), // Crawled product page data
  analysisData: jsonb("analysis_data"), // AI analysis of product
  linkedInUrl: text("linkedin_url"), // Product-specific LinkedIn page
  instagramUrl: text("instagram_url"), // Product-specific Instagram
  twitterUrl: text("twitter_url"), // Product-specific Twitter/X
  socialCheckFrequency: text("social_check_frequency").default("daily"), // hourly, daily, weekly
  lastSocialCrawl: timestamp("last_social_crawl"), // When social was last checked
  previousWebsiteContent: text("previous_website_content"), // Previous crawl content for change detection
  lastWebsiteMonitor: timestamp("last_website_monitor"), // When website was last monitored for changes
  competitivePositionSummary: text("competitive_position_summary"), // AI-generated 2-3 sentence summary of competitive positioning
  summaryGeneratedAt: timestamp("summary_generated_at"), // When the summary was last generated
  sourceContentAssetId: varchar("source_content_asset_id").references(() => contentAssets.id, { onDelete: "set null" }),
  excludeFromCrawl: boolean("exclude_from_crawl").notNull().default(false),
  consecutiveCrawlFailures: integer("consecutive_crawl_failures").notNull().default(0),
  crawlFlaggedAt: timestamp("crawl_flagged_at"),
  publicFeedbackEnabled: boolean("public_feedback_enabled").notNull().default(false),
  publicFeedbackToken: text("public_feedback_token"),
  feedbackEmailNotificationsEnabled: boolean("feedback_email_notifications_enabled").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("products_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

// Product Features - for tracking product capabilities
export const productFeatures = pgTable("product_features", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  productId: varchar("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  description: text("description"),
  category: text("category"), // e.g., Security, Analytics, UX, Integration
  status: text("status").notNull().default("planned"), // backlog, planned, in_progress, released
  priority: text("priority").default("medium"), // high, medium, low
  targetQuarter: text("target_quarter"), // Q1, Q2, Q3, Q4 or null
  targetYear: integer("target_year"),
  competitorParity: jsonb("competitor_parity"), // JSON array of competitor IDs that have similar features
  sourceType: text("source_type").notNull().default("manual"), // manual, csv, parsed, scraped
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantProductIdx: index("product_features_tenant_product_idx").on(table.tenantDomain, table.productId),
}));

// Roadmap Items - for product roadmap management
export const roadmapItems = pgTable("roadmap_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  productId: varchar("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  featureId: varchar("feature_id").references(() => productFeatures.id, { onDelete: "set null" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  description: text("description"),
  quarter: text("quarter"), // Q1, Q2, Q3, Q4, or null for unscheduled
  year: integer("year"),
  effort: text("effort"), // xs, s, m, l, xl
  status: text("status").notNull().default("planned"), // planned, in_progress, completed, deferred
  aiRecommended: boolean("ai_recommended").default(false),
  fromFeedback: boolean("from_feedback").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantProductIdx: index("roadmap_items_tenant_product_idx").on(table.tenantDomain, table.productId),
}));

// Customer Feedback - user-submitted feature requests/feedback per product
export const productFeedback = pgTable("product_feedback", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  productId: varchar("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  description: text("description"),
  category: text("category"), // optional grouping label
  status: text("status").notNull().default("new"), // new, planned, shipped, declined
  source: text("source").notNull().default("internal"), // internal, public
  submitterUserId: varchar("submitter_user_id").references(() => users.id, { onDelete: "set null" }),
  submitterEmail: text("submitter_email"),
  submitterName: text("submitter_name"),
  submitterIp: text("submitter_ip"),
  promotedFeatureId: varchar("promoted_feature_id").references(() => productFeatures.id, { onDelete: "set null" }),
  voteCount: integer("vote_count").notNull().default(0),
  embedding: jsonb("embedding"), // optional cached embedding/keywords for similarity grouping
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantProductStatusIdx: index("product_feedback_tenant_product_status_idx").on(table.tenantDomain, table.productId, table.status),
}));

export const productFeedbackVotes = pgTable("product_feedback_votes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  feedbackId: varchar("feedback_id").notNull().references(() => productFeedback.id, { onDelete: "cascade" }),
  productId: varchar("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  voterUserId: varchar("voter_user_id").references(() => users.id, { onDelete: "set null" }),
  voterEmail: text("voter_email"),
  voterIp: text("voter_ip"),
  voterKey: text("voter_key").notNull(), // dedupe key: user id, hashed email or hashed ip
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantFeedbackIdx: index("product_feedback_votes_tenant_feedback_idx").on(table.tenantDomain, table.feedbackId),
}));

// Feature Recommendations - AI-generated suggestions
export const featureRecommendations = pgTable("feature_recommendations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  productId: varchar("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  type: text("type").notNull(), // gap, opportunity, priority, risk
  title: text("title").notNull(),
  explanation: text("explanation").notNull(), // Detailed AI rationale
  relatedCompetitors: jsonb("related_competitors"), // JSON array of competitor IDs
  suggestedPriority: text("suggested_priority"), // high, medium, low
  suggestedQuarter: text("suggested_quarter"),
  status: text("status").notNull().default("pending"), // pending, accepted, dismissed
  assignedToUserId: varchar("assigned_to_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  assignedToIdx: index("feature_rec_assigned_to_idx").on(table.assignedToUserId),
  tenantProductStatusIdx: index("feature_recommendations_tenant_product_status_idx").on(table.tenantDomain, table.productId, table.status),
}));

export const projectProducts = pgTable("project_products", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").notNull().references(() => clientProjects.id, { onDelete: "cascade" }),
  productId: varchar("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("competitor"), // baseline, competitor, optional
  source: text("source").notNull().default("manual"), // manual, suggested
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const organizations = pgTable("organizations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  canonicalDomain: text("canonical_domain").notNull().unique(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  status: text("status").notNull().default("active"),
  faviconUrl: text("favicon_url"),
  screenshotUrl: text("screenshot_url"),
  linkedInUrl: text("linkedin_url"),
  instagramUrl: text("instagram_url"),
  twitterUrl: text("twitter_url"),
  facebookUrl: text("facebook_url"),
  blogUrl: text("blog_url"),
  headquarters: text("headquarters"),
  founded: text("founded"),
  employeeCount: text("employee_count"),
  revenue: text("revenue"),
  fundingRaised: text("funding_raised"),
  industry: text("industry"),
  description: text("description"),
  category: text("category"),
  sicCode: text("sic_code"),
  crawlData: jsonb("crawl_data"),
  previousWebsiteContent: text("previous_website_content"),
  linkedInContent: text("linkedin_content"),
  instagramContent: text("instagram_content"),
  twitterContent: text("twitter_content"),
  facebookContent: text("facebook_content"),
  linkedInEngagement: jsonb("linkedin_engagement"),
  instagramEngagement: jsonb("instagram_engagement"),
  twitterEngagement: jsonb("twitter_engagement"),
  facebookEngagement: jsonb("facebook_engagement"),
  blogSnapshot: jsonb("blog_snapshot"),
  lastFullCrawl: timestamp("last_full_crawl"),
  lastWebsiteMonitor: timestamp("last_website_monitor"),
  lastSocialCrawl: timestamp("last_social_crawl"),
  lastCrawl: text("last_crawl"),
  archivedAt: timestamp("archived_at"),
  deletedAt: timestamp("deleted_at"),
  activeReferenceCount: integer("active_reference_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertOrganizationSchema = createInsertSchema(organizations).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type Organization = typeof organizations.$inferSelect;
export type InsertOrganization = z.infer<typeof insertOrganizationSchema>;

export const competitors = pgTable("competitors", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  url: text("url").notNull(),
  linkedInUrl: text("linkedin_url"),
  instagramUrl: text("instagram_url"),
  twitterUrl: text("twitter_url"), // Twitter/X profile URL
  facebookUrl: text("facebook_url"), // Facebook page URL
  blogUrl: text("blog_url"), // Blog or RSS feed URL
  pricingPageUrl: text("pricing_page_url"), // Pricing/plans page URL for pricing intelligence tracker
  faviconUrl: text("favicon_url"), // URL to stored favicon/logo
  screenshotUrl: text("screenshot_url"), // URL to stored homepage screenshot
  lastCrawl: text("last_crawl"),
  lastSocialCrawl: timestamp("last_social_crawl"),
  linkedInContent: text("linkedin_content"), // Last crawled LinkedIn page content for diff (messaging only)
  instagramContent: text("instagram_content"), // Last crawled Instagram page content for diff (messaging only)
  twitterContent: text("twitter_content"), // Last crawled Twitter/X page content for diff
  facebookContent: text("facebook_content"), // Last crawled Facebook page content for diff
  linkedInEngagement: jsonb("linkedin_engagement"), // Snapshot: {followers, posts, reactions, comments}
  instagramEngagement: jsonb("instagram_engagement"), // Snapshot: {followers, posts, likes, comments}
  twitterEngagement: jsonb("twitter_engagement"), // Snapshot: {followers, tweets, retweets, likes}
  facebookEngagement: jsonb("facebook_engagement"), // Snapshot: {followers, likes, posts}
  blogSnapshot: jsonb("blog_snapshot"), // Snapshot: {postCount, latestTitles, capturedAt}
  crawlData: jsonb("crawl_data"), // Multi-page crawl results: {pages[], totalWordCount, crawledAt}
  lastFullCrawl: timestamp("last_full_crawl"), // Timestamp of last multi-page crawl
  previousWebsiteContent: text("previous_website_content"), // Previous crawl content for change detection
  lastWebsiteMonitor: timestamp("last_website_monitor"), // Timestamp of last website change monitoring
  lastPricingCheck: timestamp("last_pricing_check"), // Timestamp of last pricing snapshot capture (drives scheduled pricing monitor cadence)
  socialCheckFrequency: text("social_check_frequency").notNull().default("daily"), // "hourly", "daily", "weekly"
  excludeFromCrawl: boolean("exclude_from_crawl").notNull().default(false),
  status: text("status").notNull().default("Active"),
  userId: varchar("user_id").notNull().references(() => users.id),
  organizationId: varchar("organization_id").references(() => organizations.id, { onDelete: "set null" }),
  tenantDomain: text("tenant_domain"),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context (nullable for migration)
  projectId: varchar("project_id").references(() => clientProjects.id, { onDelete: "set null" }), // Optional: for client project work
  analysisData: jsonb("analysis_data"), // AI analysis results
  // Company profile fields (for battlecard capsule overview)
  headquarters: text("headquarters"), // City, State/Country
  founded: text("founded"), // Year founded
  employeeCount: text("employee_count"), // Approximate number or range, e.g., "50-100" or "500+"
  revenue: text("revenue"), // Revenue range or estimate (e.g., "$10M-$50M", "Series B")
  fundingRaised: text("funding_raised"), // Total funding raised (e.g., "$25M")
  industry: text("industry"), // Industry/sector
  consecutiveCrawlFailures: integer("consecutive_crawl_failures").notNull().default(0),
  crawlFlaggedAt: timestamp("crawl_flagged_at"),
  // Task #100: HubSpot CRM enrichment
  hubspotCompanyId: text("hubspot_company_id"), // HubSpot Company object ID for matched competitor
  hubspotLifecycleStage: text("hubspot_lifecycle_stage"),
  hubspotOpenDealCount: integer("hubspot_open_deal_count").notNull().default(0),
  hubspotOpenDealValue: integer("hubspot_open_deal_value").notNull().default(0), // total amount across open deals (whole units of portal currency)
  hubspotLastSyncAt: timestamp("hubspot_last_sync_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketProjectCreatedIdx: index("competitors_tenant_market_project_created_idx").on(table.tenantDomain, table.marketId, table.projectId, table.createdAt),
  marketProjectCreatedIdx: index("competitors_market_project_created_idx").on(table.marketId, table.projectId, table.createdAt),
}));

export const TONE_LABELS = [
  "confident",
  "defensive",
  "aggressive",
  "measured",
  "promotional",
  "technical",
  "empathetic",
  "urgent",
] as const;
export type ToneLabel = (typeof TONE_LABELS)[number];

export const activity = pgTable("activity", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  type: text("type").notNull(), // change, new_page, blog_post, social_update, product_update
  sourceType: text("source_type").notNull().default("competitor"), // competitor | baseline
  competitorId: varchar("competitor_id").references(() => competitors.id, { onDelete: "cascade" }), // Nullable for baseline activity
  companyProfileId: varchar("company_profile_id").references(() => companyProfiles.id, { onDelete: "cascade" }), // For baseline activity
  competitorName: text("competitor_name").notNull(), // Display name (works for both competitor and baseline)
  description: text("description").notNull(), // Brief description
  summary: text("summary"), // AI-generated summary of what changed
  details: jsonb("details"), // Structured data: {oldContent, newContent, pagesAffected[], blogTitles[], etc.}
  date: text("date").notNull(),
  impact: text("impact").notNull(),
  userId: varchar("user_id").references(() => users.id),
  tenantDomain: text("tenant_domain"),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  // Task #102: Sentiment & tone analysis (analyzer always runs server-side regardless of plan)
  sentimentScore: real("sentiment_score"), // -1.0 (very negative) .. +1.0 (very positive)
  toneLabel: text("tone_label"), // one of TONE_LABELS
  toneNote: text("tone_note"), // one-sentence rationale from analyzer
  analyzedAt: timestamp("analyzed_at"),
  analyzerVersion: text("analyzer_version"), // e.g. "claude-sonnet-4-5", "mock-1"
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  competitorAnalyzedIdx: index("activity_competitor_analyzed_idx").on(table.competitorId, table.analyzedAt),
  competitorCreatedIdx: index("activity_competitor_created_idx").on(table.competitorId, table.createdAt),
  tenantMarketCreatedIdx: index("activity_tenant_market_created_idx").on(table.tenantDomain, table.marketId, table.createdAt),
}));

export const ENGAGEMENT_PLATFORMS = ["linkedin", "instagram", "twitter", "facebook"] as const;
export type EngagementPlatform = (typeof ENGAGEMENT_PLATFORMS)[number];

// Time-series engagement metrics per competitor + platform. One row per crawl so we can
// chart trends in the visualization dashboard. Latest values still live on the
// `competitors` JSONB engagement columns for fast single-record reads.
export const competitorEngagementSnapshots = pgTable("competitor_engagement_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  competitorId: varchar("competitor_id").notNull().references(() => competitors.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(), // one of ENGAGEMENT_PLATFORMS
  followers: integer("followers"),
  posts: integer("posts"),
  reactions: integer("reactions"),
  comments: integer("comments"),
  likes: integer("likes"),
  // Platform-specific extras (tweets count, shares, etc.) without growing the column set.
  raw: jsonb("raw"),
  capturedAt: timestamp("captured_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  competitorPlatformCapturedIdx: index("competitor_engagement_snapshots_competitor_platform_idx").on(
    table.competitorId, table.platform, table.capturedAt
  ),
  tenantCapturedIdx: index("competitor_engagement_snapshots_tenant_captured_idx").on(
    table.tenantDomain, table.capturedAt
  ),
}));

// Pricing intelligence: structured snapshots of competitor pricing pages over time.
// Each row captures the extracted tier structure plus the raw content used for diffing
// the next run. Change summaries are AI-generated when significant changes are detected.
export const competitorPricingSnapshots = pgTable("competitor_pricing_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  competitorId: varchar("competitor_id").references(() => competitors.id, { onDelete: "cascade" }),
  companyProfileId: varchar("company_profile_id").references(() => companyProfiles.id, { onDelete: "cascade" }),
  pricingUrl: text("pricing_url").notNull(),
  // Extracted tiers: [{name, price, billingPeriod, currency, features[], cta, isHighlighted}]
  tiers: jsonb("tiers").notNull(),
  // Free-text fields extracted alongside tiers
  pricingModel: text("pricing_model"), // e.g. "subscription", "usage-based", "perpetual", "freemium"
  currency: text("currency"), // ISO 4217, e.g. "USD"
  hasFreeTier: boolean("has_free_tier"),
  rawContent: text("raw_content"), // Normalised page text used for diffing
  changeScore: integer("change_score").notNull().default(0), // 0..100 from prior snapshot
  changeSummary: text("change_summary"), // AI narrative of change vs. previous snapshot
  // Structured change analysis: {changes: [{kind, description, significance}], categories[]}
  changeAnalysis: jsonb("change_analysis"),
  crawlMethod: text("crawl_method"), // "headless" | "http"
  capturedAt: timestamp("captured_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  competitorCapturedIdx: index("competitor_pricing_snapshots_competitor_captured_idx").on(
    table.competitorId, table.capturedAt
  ),
  tenantCapturedIdx: index("competitor_pricing_snapshots_tenant_captured_idx").on(
    table.tenantDomain, table.capturedAt
  ),
}));

export const recommendations = pgTable("recommendations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  description: text("description").notNull(),
  area: text("area").notNull(),
  impact: text("impact").notNull(),
  status: text("status").notNull().default("pending"), // pending, accepted, dismissed
  assignedTo: varchar("assigned_to").references(() => users.id),
  dismissedAt: timestamp("dismissed_at"),
  acceptedAt: timestamp("accepted_at"),
  competitorId: varchar("competitor_id").references(() => competitors.id, { onDelete: "set null" }),
  productId: varchar("product_id").references(() => products.id, { onDelete: "set null" }),
  projectId: varchar("project_id").references(() => clientProjects.id, { onDelete: "set null" }),
  userId: varchar("user_id").references(() => users.id),
  tenantDomain: text("tenant_domain"),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  // Feedback and prioritization
  thumbsUp: integer("thumbs_up").notNull().default(0),
  thumbsDown: integer("thumbs_down").notNull().default(0),
  isPriority: boolean("is_priority").notNull().default(false),
  // Soft hide with duplicate prevention
  dedupeKey: text("dedupe_key"), // Normalized key for duplicate detection
  dismissedReason: text("dismissed_reason"), // already_done, not_relevant, duplicate, other
  dismissedBy: varchar("dismissed_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketStatusIdx: index("recommendations_tenant_market_status_idx").on(table.tenantDomain, table.marketId, table.status),
}));

export const reports = pgTable("reports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  date: text("date").notNull(),
  type: text("type").notNull(),
  size: text("size").notNull(),
  author: text("author").notNull(),
  status: text("status").notNull(),
  scope: text("scope").notNull().default("baseline"), // "baseline" | "project"
  projectId: varchar("project_id").references(() => clientProjects.id),
  tenantDomain: text("tenant_domain"),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  createdBy: varchar("created_by").references(() => users.id),
  fileUrl: text("file_url"),
  generatedFromDataAsOf: timestamp("generated_from_data_as_of"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("reports_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const analysis = pgTable("analysis", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  tenantDomain: text("tenant_domain"),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  themes: jsonb("themes").notNull(),
  messaging: jsonb("messaging").notNull(),
  gaps: jsonb("gaps").notNull(),
  previousContent: jsonb("previous_content"), // UX3: Snapshot of prior {themes, messaging, gaps} before regeneration
  generatedFromDataAsOf: timestamp("generated_from_data_as_of"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketCreatedIdx: index("analysis_tenant_market_created_idx").on(table.tenantDomain, table.marketId, table.createdAt),
}));

export const battlecards = pgTable("battlecards", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  competitorId: varchar("competitor_id").notNull().references(() => competitors.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  strengths: jsonb("strengths"), // Array of competitor strengths
  weaknesses: jsonb("weaknesses"), // Array of competitor weaknesses
  ourAdvantages: jsonb("our_advantages"), // How we beat this competitor
  comparison: jsonb("comparison"), // Harvey ball feature comparison: [{category, us, them, notes}]
  objections: jsonb("objections"), // Common objections and responses: [{objection, response}]
  talkTracks: jsonb("talk_tracks"), // Sales conversation guides: [{scenario, script}]
  quickStats: jsonb("quick_stats"), // {pricing, marketPosition, targetAudience, keyProducts}
  customNotes: text("custom_notes"), // Free-form notes
  previousContent: jsonb("previous_content"), // UX3: Snapshot of prior battlecard data before regeneration
  status: text("status").notNull().default("draft"), // draft, published
  lastGeneratedAt: timestamp("last_generated_at"),
  generatedFromDataAsOf: timestamp("generated_from_data_as_of"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketCompetitorIdx: index("battlecards_tenant_market_competitor_idx").on(table.tenantDomain, table.marketId, table.competitorId),
}));

export const productBattlecards = pgTable("product_battlecards", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  baselineProductId: varchar("baseline_product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  competitorProductId: varchar("competitor_product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  projectId: varchar("project_id").notNull().references(() => clientProjects.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  strengths: jsonb("strengths"), // Array of competitor product strengths
  weaknesses: jsonb("weaknesses"), // Array of competitor product weaknesses
  ourAdvantages: jsonb("our_advantages"), // How our product beats this competitor
  keyDifferentiators: jsonb("key_differentiators"), // [{feature, ours, theirs}]
  objections: jsonb("objections"), // Common objections and responses: [{objection, response}]
  talkTracks: jsonb("talk_tracks"), // Sales conversation guides: [{scenario, script}]
  featureComparison: jsonb("feature_comparison"), // {feature: {ours: bool/text, theirs: bool/text}}
  customNotes: text("custom_notes"), // Free-form notes
  status: text("status").notNull().default("draft"), // draft, published
  lastGeneratedAt: timestamp("last_generated_at"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("product_battlecards_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

// Relationship reports — on-demand 12-month plans describing how to engage,
// cooperate with, sell to, compete with, speak to, or steer clear of another
// company. Default target is a tracked competitor; the perspective ("us") is
// always the active baseline company profile. Stored as markdown.
export const relationshipReports = pgTable("relationship_reports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  // SOURCE: the baseline company ("us") whose perspective the plan is written from.
  companyProfileId: varchar("company_profile_id").references(() => companyProfiles.id, { onDelete: "set null" }),
  // TARGET option A: a tracked competitor within the source market.
  competitorId: varchar("competitor_id").references(() => competitors.id, { onDelete: "set null" }),
  // TARGET option B: another market's baseline company (cross-market relationship).
  // Only one of competitorId / targetCompanyProfileId should be set per row.
  targetCompanyProfileId: varchar("target_company_profile_id").references(() => companyProfiles.id, { onDelete: "set null" }),
  // Denormalized target identity so reports survive deletion of the FK target and
  // can later support arbitrary external companies without any FK row.
  targetName: text("target_name").notNull(),
  targetUrl: text("target_url"),
  name: text("name").notNull(),
  content: text("content"),
  // { posture?: 'cooperate'|'compete'|'sell_to'|'steer_clear'|'observe',
  //   customGuidance?: string, focus?: string[], lastManualEdit?: string,
  //   versionHistory?: [{ content, savedAt, savedBy }] }
  savedPrompts: jsonb("saved_prompts"),
  status: text("status").notNull().default("not_generated"), // not_generated | generating | generated
  lastGeneratedAt: timestamp("last_generated_at"),
  generatedFromDataAsOf: timestamp("generated_from_data_as_of"),
  generatedBy: varchar("generated_by").references(() => users.id, { onDelete: "set null" }),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("relationship_reports_tenant_market_idx").on(table.tenantDomain, table.marketId),
  competitorIdx: index("relationship_reports_competitor_idx").on(table.competitorId),
  targetProfileIdx: index("relationship_reports_target_profile_idx").on(table.targetCompanyProfileId),
}));

export const insertRelationshipReportSchema = createInsertSchema(relationshipReports).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertRelationshipReport = z.infer<typeof insertRelationshipReportSchema>;
export type RelationshipReport = typeof relationshipReports.$inferSelect;

export const RELATIONSHIP_POSTURES = [
  "cooperate",
  "compete",
  "sell_to",
  "steer_clear",
  "observe",
] as const;
export type RelationshipPosture = (typeof RELATIONSHIP_POSTURES)[number];

// Long-form AI-generated recommendations (GTM plan, messaging framework)
export const longFormRecommendations = pgTable("long_form_recommendations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  type: text("type").notNull(), // gtm_plan, messaging_framework
  // Scope: can be for a project (product analysis) or company profile (company analysis)
  projectId: varchar("project_id").references(() => clientProjects.id, { onDelete: "cascade" }),
  companyProfileId: varchar("company_profile_id").references(() => companyProfiles.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  // The generated content (markdown format)
  content: text("content"),
  // Saved prompts/parameters for regeneration
  savedPrompts: jsonb("saved_prompts"), // {targetRoles: [], distributionChannels: [], customGuidance: string, ...}
  // Status tracking
  status: text("status").notNull().default("not_generated"), // not_generated, generating, generated
  lastGeneratedAt: timestamp("last_generated_at"),
  generatedFromDataAsOf: timestamp("generated_from_data_as_of"),
  generatedBy: varchar("generated_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketTypeIdx: index("long_form_recommendations_tenant_market_type_idx").on(table.tenantDomain, table.marketId, table.type),
}));

export const usersRelations = relations(users, ({ many }) => ({
  competitors: many(competitors),
}));

export const competitorsRelations = relations(competitors, ({ one, many }) => ({
  user: one(users, {
    fields: [competitors.userId],
    references: [users.id],
  }),
  activities: many(activity),
}));

export const activityRelations = relations(activity, ({ one }) => ({
  competitor: one(competitors, {
    fields: [activity.competitorId],
    references: [competitors.id],
  }),
}));

// Account-security audit trail (password expiry by admins and completed
// password changes). Append-only; who did it, to whom, and when.
export const userSecurityEvents = pgTable("user_security_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  userId: varchar("user_id").notNull(),
  actorUserId: varchar("actor_user_id"),
  action: text("action").notNull(), // password_expired | password_changed
  details: jsonb("details"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userCreatedIdx: index("user_security_events_user_created_idx").on(table.userId, table.createdAt),
  tenantCreatedIdx: index("user_security_events_tenant_created_idx").on(table.tenantDomain, table.createdAt),
}));
export type UserSecurityEvent = typeof userSecurityEvents.$inferSelect;

export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
});

export const insertTenantSchema = createInsertSchema(tenants, {
  writingPerspective: writingPerspectiveSchema.nullable().optional(),
}).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// Shared validators for competitor / company-profile social URL fields.
// Used by both the client form (client/src/pages/app/competitors.tsx) and
// the server PATCH/POST routes so malformed URLs are rejected with parity
// (task #79). Empty strings are accepted to allow clearing a link.
const optionalSocialUrl = (regex: RegExp, message: string) =>
  z
    .string()
    .trim()
    .refine((v) => v === "" || regex.test(v), { message });

export const socialLinkSchemas = {
  linkedInUrl: optionalSocialUrl(
    /^https?:\/\/(www\.)?linkedin\.com\/(company|in|school|showcase)\/[A-Za-z0-9._%+-]+\/?.*$/i,
    "Use a LinkedIn URL like https://linkedin.com/company/example",
  ),
  twitterUrl: optionalSocialUrl(
    /^https?:\/\/(www\.)?(twitter\.com|x\.com)\/[A-Za-z0-9_]{1,15}\/?.*$/i,
    "Use a Twitter/X URL like https://x.com/example",
  ),
  instagramUrl: optionalSocialUrl(
    /^https?:\/\/(www\.)?instagram\.com\/[A-Za-z0-9_.]+\/?.*$/i,
    "Use an Instagram URL like https://instagram.com/example",
  ),
  facebookUrl: optionalSocialUrl(
    /^https?:\/\/(www\.)?facebook\.com\/[A-Za-z0-9.\-_]+\/?.*$/i,
    "Use a Facebook URL like https://facebook.com/example",
  ),
  blogUrl: optionalSocialUrl(
    /^https?:\/\/[^\s.]+\.[^\s]+/i,
    "Use a full URL like https://example.com/blog or https://example.com/feed.xml",
  ),
  pricingPageUrl: optionalSocialUrl(
    /^https?:\/\/[^\s.]+\.[^\s]+/i,
    "Use a full URL like https://example.com/pricing",
  ),
} as const;

// Partial schema for PATCH bodies — every field is optional so only
// the keys actually present in the request are validated.
export const competitorSocialLinksUpdateSchema = z.object({
  linkedInUrl: socialLinkSchemas.linkedInUrl.optional().nullable(),
  twitterUrl: socialLinkSchemas.twitterUrl.optional().nullable(),
  instagramUrl: socialLinkSchemas.instagramUrl.optional().nullable(),
  facebookUrl: socialLinkSchemas.facebookUrl.optional().nullable(),
  blogUrl: socialLinkSchemas.blogUrl.optional().nullable(),
  pricingPageUrl: socialLinkSchemas.pricingPageUrl.optional().nullable(),
});

export const insertCompetitorSchema = createInsertSchema(competitors)
  .omit({
    id: true,
    createdAt: true,
    lastCrawl: true,
  })
  .extend({
    linkedInUrl: socialLinkSchemas.linkedInUrl.optional().nullable(),
    twitterUrl: socialLinkSchemas.twitterUrl.optional().nullable(),
    instagramUrl: socialLinkSchemas.instagramUrl.optional().nullable(),
    facebookUrl: socialLinkSchemas.facebookUrl.optional().nullable(),
    blogUrl: socialLinkSchemas.blogUrl.optional().nullable(),
    pricingPageUrl: socialLinkSchemas.pricingPageUrl.optional().nullable(),
  });

export const insertActivitySchema = createInsertSchema(activity).omit({
  id: true,
  createdAt: true,
  sentimentScore: true,
  toneLabel: true,
  toneNote: true,
  analyzedAt: true,
  analyzerVersion: true,
});

export const PRICING_TIER_BILLING_PERIODS = [
  "monthly",
  "annual",
  "quarterly",
  "one-time",
  "usage-based",
  "custom",
] as const;
export type PricingTierBillingPeriod = (typeof PRICING_TIER_BILLING_PERIODS)[number];

export const pricingTierSchema = z.object({
  name: z.string(),
  price: z.string().nullable().optional(), // Raw displayed price string, e.g. "$49/mo" or "Custom"
  priceAmount: z.number().nullable().optional(), // Parsed numeric amount when extractable
  billingPeriod: z.enum(PRICING_TIER_BILLING_PERIODS).nullable().optional(),
  currency: z.string().nullable().optional(),
  features: z.array(z.string()).default([]),
  cta: z.string().nullable().optional(), // "Start free trial", "Contact sales", etc.
  isHighlighted: z.boolean().default(false),
  audience: z.string().nullable().optional(), // e.g. "For startups", "For enterprises"
});
export type PricingTier = z.infer<typeof pricingTierSchema>;

export const pricingChangeAnalysisSchema = z.object({
  changes: z.array(z.object({
    kind: z.enum(["tier_added", "tier_removed", "price_changed", "features_changed", "model_changed", "other"]),
    description: z.string(),
    significance: z.enum(["high", "medium", "low"]),
  })).default([]),
  categories: z.array(z.string()).default([]),
  narrative: z.string().default(""),
});
export type PricingChangeAnalysis = z.infer<typeof pricingChangeAnalysisSchema>;

export const insertCompetitorPricingSnapshotSchema = createInsertSchema(competitorPricingSnapshots).omit({
  id: true,
  createdAt: true,
});
export type InsertCompetitorPricingSnapshot = z.infer<typeof insertCompetitorPricingSnapshotSchema>;
export type CompetitorPricingSnapshot = typeof competitorPricingSnapshots.$inferSelect;

export const insertCompetitorEngagementSnapshotSchema = createInsertSchema(competitorEngagementSnapshots).omit({
  id: true,
  createdAt: true,
});
export type InsertCompetitorEngagementSnapshot = z.infer<typeof insertCompetitorEngagementSnapshotSchema>;
export type CompetitorEngagementSnapshot = typeof competitorEngagementSnapshots.$inferSelect;

export const insertRecommendationSchema = createInsertSchema(recommendations).omit({
  id: true,
  createdAt: true,
});

export const insertReportSchema = createInsertSchema(reports).omit({
  id: true,
  createdAt: true,
});

export const insertAnalysisSchema = createInsertSchema(analysis).omit({
  id: true,
  createdAt: true,
});

export const insertEmailVerificationTokenSchema = createInsertSchema(emailVerificationTokens).omit({
  id: true,
  createdAt: true,
  used: true,
});

export const insertPasswordResetTokenSchema = createInsertSchema(passwordResetTokens).omit({
  id: true,
  createdAt: true,
  used: true,
});

export const insertTenantInviteSchema = createInsertSchema(tenantInvites).omit({
  id: true,
  createdAt: true,
  acceptedAt: true,
});

export const insertDomainBlocklistSchema = createInsertSchema(domainBlocklist).omit({
  id: true,
  createdAt: true,
});

export const insertMarketSchema = createInsertSchema(markets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertConsultantAccessSchema = createInsertSchema(consultantAccess).omit({
  id: true,
  createdAt: true,
  grantedAt: true,
  revokedAt: true,
});

export const insertClientProjectSchema = createInsertSchema(clientProjects).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertProductSchema = createInsertSchema(products).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertProjectProductSchema = createInsertSchema(projectProducts).omit({
  id: true,
  createdAt: true,
});

export const insertProductFeatureSchema = createInsertSchema(productFeatures).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertRoadmapItemSchema = createInsertSchema(roadmapItems).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertFeatureRecommendationSchema = createInsertSchema(featureRecommendations).omit({
  id: true,
  createdAt: true,
});

export const insertProductFeedbackSchema = createInsertSchema(productFeedback).omit({
  id: true,
  voteCount: true,
  createdAt: true,
  updatedAt: true,
});

export const insertProductFeedbackVoteSchema = createInsertSchema(productFeedbackVotes).omit({
  id: true,
  createdAt: true,
});

export const gapDismissals = pgTable("gap_dismissals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  gapIdentifier: text("gap_identifier").notNull(),
  dedupeKey: text("dedupe_key").notNull(),
  status: text("status").notNull().default("dismissed"),
  reason: text("reason"),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  dismissedBy: varchar("dismissed_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("gap_dismissals_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const insertGapDismissalSchema = createInsertSchema(gapDismissals).omit({
  id: true,
  createdAt: true,
});

export const insertBattlecardSchema = createInsertSchema(battlecards).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastGeneratedAt: true,
});

export const insertProductBattlecardSchema = createInsertSchema(productBattlecards).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastGeneratedAt: true,
});

export const insertLongFormRecommendationSchema = createInsertSchema(longFormRecommendations).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type InsertTenant = z.infer<typeof insertTenantSchema>;
export type Tenant = typeof tenants.$inferSelect;
export type InsertEmailVerificationToken = z.infer<typeof insertEmailVerificationTokenSchema>;
export type EmailVerificationToken = typeof emailVerificationTokens.$inferSelect;
export type InsertPasswordResetToken = z.infer<typeof insertPasswordResetTokenSchema>;
export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type InsertTenantInvite = z.infer<typeof insertTenantInviteSchema>;
export type TenantInvite = typeof tenantInvites.$inferSelect;
export type InsertDomainBlocklist = z.infer<typeof insertDomainBlocklistSchema>;
export type DomainBlocklist = typeof domainBlocklist.$inferSelect;
export type InsertMarket = z.infer<typeof insertMarketSchema>;
export type Market = typeof markets.$inferSelect;
export type InsertConsultantAccess = z.infer<typeof insertConsultantAccessSchema>;
export type ConsultantAccess = typeof consultantAccess.$inferSelect;
export type InsertClientProject = z.infer<typeof insertClientProjectSchema>;
export type ClientProject = typeof clientProjects.$inferSelect;
export type InsertProduct = z.infer<typeof insertProductSchema>;
export type Product = typeof products.$inferSelect;
export type InsertProjectProduct = z.infer<typeof insertProjectProductSchema>;
export type ProjectProduct = typeof projectProducts.$inferSelect;
export type InsertProductFeature = z.infer<typeof insertProductFeatureSchema>;
export type ProductFeature = typeof productFeatures.$inferSelect;
export type InsertRoadmapItem = z.infer<typeof insertRoadmapItemSchema>;
export type RoadmapItem = typeof roadmapItems.$inferSelect;
export type InsertFeatureRecommendation = z.infer<typeof insertFeatureRecommendationSchema>;
export type FeatureRecommendation = typeof featureRecommendations.$inferSelect;
export type InsertProductFeedback = z.infer<typeof insertProductFeedbackSchema>;
export type ProductFeedback = typeof productFeedback.$inferSelect;
export type InsertProductFeedbackVote = z.infer<typeof insertProductFeedbackVoteSchema>;
export type ProductFeedbackVote = typeof productFeedbackVotes.$inferSelect;
export type InsertCompetitor = z.infer<typeof insertCompetitorSchema>;
export type Competitor = typeof competitors.$inferSelect;
export type InsertActivity = z.infer<typeof insertActivitySchema>;
export type Activity = typeof activity.$inferSelect;
export type InsertRecommendation = z.infer<typeof insertRecommendationSchema>;
export type Recommendation = typeof recommendations.$inferSelect;
export type InsertReport = z.infer<typeof insertReportSchema>;
export type Report = typeof reports.$inferSelect;
export type InsertAnalysis = z.infer<typeof insertAnalysisSchema>;
export type Analysis = typeof analysis.$inferSelect;
export type InsertBattlecard = z.infer<typeof insertBattlecardSchema>;
export type Battlecard = typeof battlecards.$inferSelect;
export type InsertProductBattlecard = z.infer<typeof insertProductBattlecardSchema>;
export type ProductBattlecard = typeof productBattlecards.$inferSelect;
export type InsertLongFormRecommendation = z.infer<typeof insertLongFormRecommendationSchema>;
export type LongFormRecommendation = typeof longFormRecommendations.$inferSelect;
export type InsertGapDismissal = z.infer<typeof insertGapDismissalSchema>;
export type GapDismissal = typeof gapDismissals.$inferSelect;

// Chat tables for AI conversations
export const conversations = pgTable("conversations", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const messages = pgTable("messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertConversationSchema = createInsertSchema(conversations).omit({
  id: true,
  createdAt: true,
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  createdAt: true,
});

export type Conversation = typeof conversations.$inferSelect;
export type InsertConversation = z.infer<typeof insertConversationSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;

// Grounding documents table for AI context
export const GROUNDING_DOC_CONTEXTS = [
  "competitive_analysis",
  "recommendations",
  "executive_summary",
  "intelligence_briefing",
  "marketing_content",
  "email_generation",
  "product_features",
  "product_roadmap",
  // Authoritative strategy docs the team uploads. When present, these take
  // precedence over the machine-generated equivalents in strategic context.
  "messaging_framework",
  "gtm_plan",
] as const;

export const GROUNDING_DOC_CONTEXT_LABELS: Record<string, string> = {
  competitive_analysis: "Competitive Analysis",
  recommendations: "Recommendations",
  executive_summary: "Executive Summary",
  intelligence_briefing: "Intelligence Briefing",
  marketing_content: "Social Posts & Content Summaries",
  email_generation: "Email Generation",
  product_features: "Product Features",
  product_roadmap: "Product Roadmap",
  messaging_framework: "Messaging & Positioning Framework (authoritative)",
  gtm_plan: "Go-To-Market Plan (authoritative)",
};

export const GROUNDING_DOC_CONTEXT_PRESETS: Record<string, string[]> = {
  all: [...GROUNDING_DOC_CONTEXTS],
  intelligence: ["competitive_analysis", "recommendations", "executive_summary", "intelligence_briefing"],
  marketing: ["marketing_content", "email_generation", "messaging_framework", "gtm_plan"],
  product: ["product_features", "product_roadmap"],
};

export const groundingDocuments = pgTable("grounding_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  fileType: text("file_type").notNull(),
  fileUrl: text("file_url").notNull(),
  fileSize: integer("file_size").notNull(),
  extractedText: text("extracted_text"),
  scope: text("scope").notNull().default("tenant"),
  useCase: text("use_case").notNull().default("intelligence"),
  contexts: jsonb("contexts").$type<string[]>(),
  competitorId: varchar("competitor_id").references(() => competitors.id, { onDelete: "set null" }),
  productId: varchar("product_id").references(() => products.id, { onDelete: "set null" }),
  userId: varchar("user_id").notNull().references(() => users.id),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  speFileId: text("spe_file_id"),
  speContainerId: text("spe_container_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketScopeUsecaseIdx: index("grounding_documents_tenant_market_scope_usecase_idx").on(table.tenantDomain, table.marketId, table.scope, table.useCase),
}));

export const groundingDocumentsRelations = relations(groundingDocuments, ({ one }) => ({
  user: one(users, {
    fields: [groundingDocuments.userId],
    references: [users.id],
  }),
  competitor: one(competitors, {
    fields: [groundingDocuments.competitorId],
    references: [competitors.id],
  }),
  product: one(products, {
    fields: [groundingDocuments.productId],
    references: [products.id],
  }),
}));

export const insertGroundingDocumentSchema = createInsertSchema(groundingDocuments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type GroundingDocument = typeof groundingDocuments.$inferSelect;
export type InsertGroundingDocument = z.infer<typeof insertGroundingDocumentSchema>;

// Per-competitor uploaded documents (datasheets, case studies, annual reports, etc.)
// Competitor-scoped uploaded documents — separate from groundingDocuments to allow distinct UX, scope tags, and
// soft-delete archive workflow without polluting the company grounding library.
export const competitorDocuments = pgTable("competitor_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  competitorId: varchar("competitor_id").notNull().references(() => competitors.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  displayTitle: text("display_title").notNull(),
  scopeTag: text("scope_tag"),
  objectStoragePath: text("object_storage_path"),
  speFileId: text("spe_file_id"),
  speContainerId: text("spe_container_id"),
  byteSize: integer("byte_size").notNull(),
  mimeType: text("mime_type").notNull(),
  fileType: text("file_type").notNull(),
  extractedText: text("extracted_text"),
  status: text("status").notNull().default("active"),
  uploadedByUserId: varchar("uploaded_by_user_id").notNull().references(() => users.id),
  uploadedAt: timestamp("uploaded_at").notNull().defaultNow(),
  archivedAt: timestamp("archived_at"),
}, (table) => ({
  tenantCompetitorIdx: index("competitor_documents_tenant_competitor_status_idx")
    .on(table.tenantDomain, table.competitorId, table.status),
  competitorIdx: index("competitor_documents_competitor_idx").on(table.competitorId),
}));

export const competitorDocumentsRelations = relations(competitorDocuments, ({ one }) => ({
  competitor: one(competitors, {
    fields: [competitorDocuments.competitorId],
    references: [competitors.id],
  }),
  uploadedBy: one(users, {
    fields: [competitorDocuments.uploadedByUserId],
    references: [users.id],
  }),
}));

export const insertCompetitorDocumentSchema = createInsertSchema(competitorDocuments).omit({
  id: true,
  uploadedAt: true,
  archivedAt: true,
});

export type CompetitorDocument = typeof competitorDocuments.$inferSelect;
export type InsertCompetitorDocument = z.infer<typeof insertCompetitorDocumentSchema>;

// Global grounding documents - application-wide AI context (Global Admin only)
export const globalGroundingDocuments = pgTable("global_grounding_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  category: text("category").notNull(), // brand_voice, marketing_guidelines, digital_assets, methodology, etc.
  fileType: text("file_type").notNull(), // pdf, docx, txt, md
  originalFileName: text("original_file_name").notNull(),
  extractedText: text("extracted_text").notNull(), // Extracted text content - we only store this to save space
  wordCount: integer("word_count").notNull().default(0),
  uploadedBy: varchar("uploaded_by").notNull().references(() => users.id),
  isActive: boolean("is_active").notNull().default(true), // Can disable without deleting
  // SharePoint Embedded — drive-item ID when stored in SPE (null = not in SPE)
  speFileId: text("spe_file_id"),
  speContainerId: text("spe_container_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const globalGroundingDocumentsRelations = relations(globalGroundingDocuments, ({ one }) => ({
  uploader: one(users, {
    fields: [globalGroundingDocuments.uploadedBy],
    references: [users.id],
  }),
}));

export const insertGlobalGroundingDocumentSchema = createInsertSchema(globalGroundingDocuments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type GlobalGroundingDocument = typeof globalGroundingDocuments.$inferSelect;
export type InsertGlobalGroundingDocument = z.infer<typeof insertGlobalGroundingDocumentSchema>;

// Company profiles table for baselining own website
// In multi-market mode, each market has its own company profile (baseline)
export const companyProfiles = pgTable("company_profiles", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  tenantDomain: text("tenant_domain").notNull(),
  organizationId: varchar("organization_id").references(() => organizations.id, { onDelete: "set null" }),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context - each market has its baseline
  companyName: text("company_name").notNull(),
  websiteUrl: text("website_url").notNull(),
  logoUrl: text("logo_url"), // Company logo URL (uploaded or external)
  linkedInUrl: text("linkedin_url"),
  instagramUrl: text("instagram_url"),
  twitterUrl: text("twitter_url"), // Twitter/X profile URL
  facebookUrl: text("facebook_url"), // Facebook page URL
  blogUrl: text("blog_url"), // Blog or RSS feed URL for baseline company
  pricingPageUrl: text("pricing_page_url"), // Pricing page URL for baseline company
  lastPricingCheck: timestamp("last_pricing_check"), // Last pricing snapshot capture
  description: text("description"),
  // Directory fields - stable columns for company information
  headquarters: text("headquarters"), // City, State/Country
  founded: text("founded"), // Year founded
  employeeCount: text("employee_count"), // Employee count or range
  industry: text("industry"), // Industry/sector
  revenue: text("revenue"), // Revenue range
  fundingRaised: text("funding_raised"), // Total funding raised (e.g., "$25M")
  lastAnalysis: timestamp("last_analysis"),
  analysisData: jsonb("analysis_data"),
  lastCrawl: text("last_crawl"),
  lastSocialCrawl: timestamp("last_social_crawl"),
  linkedInContent: text("linkedin_content"),
  instagramContent: text("instagram_content"),
  twitterContent: text("twitter_content"),
  facebookContent: text("facebook_content"),
  linkedInEngagement: jsonb("linkedin_engagement"),
  instagramEngagement: jsonb("instagram_engagement"),
  twitterEngagement: jsonb("twitter_engagement"),
  facebookEngagement: jsonb("facebook_engagement"),
  blogSnapshot: jsonb("blog_snapshot"),
  crawlData: jsonb("crawl_data"),
  lastFullCrawl: timestamp("last_full_crawl"),
  previousWebsiteContent: text("previous_website_content"),
  lastWebsiteMonitor: timestamp("last_website_monitor"),
  socialCheckFrequency: text("social_check_frequency").notNull().default("daily"), // "hourly", "daily", "weekly"
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantDomainIdx: index("company_profiles_tenant_domain_idx").on(table.tenantDomain),
}));

export const companyProfilesRelations = relations(companyProfiles, ({ one }) => ({
  user: one(users, {
    fields: [companyProfiles.userId],
    references: [users.id],
  }),
}));

export const insertCompanyProfileSchema = createInsertSchema(companyProfiles).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastAnalysis: true,
  analysisData: true,
});

export type CompanyProfile = typeof companyProfiles.$inferSelect;
export type InsertCompanyProfile = z.infer<typeof insertCompanyProfileSchema>;

// Assessments table for saving analysis snapshots
export const assessments = pgTable("assessments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  userId: varchar("user_id").notNull().references(() => users.id),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  // Snapshot of analysis at time of assessment
  companyProfileSnapshot: jsonb("company_profile_snapshot"),
  competitorsSnapshot: jsonb("competitors_snapshot").notNull(),
  analysisSnapshot: jsonb("analysis_snapshot").notNull(),
  recommendationsSnapshot: jsonb("recommendations_snapshot"),
  // Proxy assessment fields (following Orion pattern)
  isProxy: boolean("is_proxy").notNull().default(false),
  proxyName: text("proxy_name"),
  proxyCompany: text("proxy_company"),
  proxyJobTitle: text("proxy_job_title"),
  proxyIndustry: text("proxy_industry"),
  proxyCompanySize: text("proxy_company_size"),
  proxyCountry: text("proxy_country"),
  // Status and timestamps
  status: text("status").notNull().default("completed"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketCreatedIdx: index("assessments_tenant_market_created_idx").on(table.tenantDomain, table.marketId, table.createdAt),
}));

export const assessmentsRelations = relations(assessments, ({ one }) => ({
  user: one(users, {
    fields: [assessments.userId],
    references: [users.id],
  }),
}));

export const insertAssessmentSchema = createInsertSchema(assessments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type Assessment = typeof assessments.$inferSelect;
export type InsertAssessment = z.infer<typeof insertAssessmentSchema>;

// Page views for traffic analytics
export const pageViews = pgTable("page_views", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  path: text("path").notNull(), // e.g., "/", "/auth/signup"
  sessionId: text("session_id").notNull(), // anonymous session tracking
  ipHash: text("ip_hash"), // hashed IP for unique visitor counting
  userAgent: text("user_agent"),
  referrer: text("referrer"),
  utmSource: text("utm_source"),
  utmMedium: text("utm_medium"),
  utmCampaign: text("utm_campaign"),
  country: text("country"), // IP geolocation country code
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertPageViewSchema = createInsertSchema(pageViews).omit({
  id: true,
  createdAt: true,
});

export type PageView = typeof pageViews.$inferSelect;
export type InsertPageView = z.infer<typeof insertPageViewSchema>;

// Competitor/Product scores for ranking and comparison
// Supports both company-level competitors and standalone products
export const competitorScores = pgTable("competitor_scores", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  competitorId: varchar("competitor_id").references(() => competitors.id, { onDelete: "cascade" }), // Nullable for standalone products
  productId: varchar("product_id").references(() => products.id, { onDelete: "cascade" }), // For product-level scoring
  projectId: varchar("project_id").references(() => clientProjects.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  entityName: text("entity_name"), // Cached name for display (competitor or product name)
  overallScore: integer("overall_score").notNull().default(0), // 0-100 composite score
  marketPresenceScore: integer("market_presence_score").default(0), // 0-100
  innovationScore: integer("innovation_score").default(0), // 0-100
  pricingScore: integer("pricing_score").default(0), // 0-100
  featureBreadthScore: integer("feature_breadth_score").default(0), // 0-100
  contentActivityScore: integer("content_activity_score").default(0), // 0-100
  socialEngagementScore: integer("social_engagement_score").default(0), // 0-100
  trendDirection: text("trend_direction").default("stable"), // rising, falling, stable
  trendDelta: integer("trend_delta").default(0), // Change in overall score from last period
  previousOverallScore: integer("previous_overall_score"), // For trend calculation
  scoreBreakdown: jsonb("score_breakdown"), // Detailed breakdown for UI display
  lastCalculatedAt: timestamp("last_calculated_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("competitor_scores_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const competitorScoresRelations = relations(competitorScores, ({ one }) => ({
  competitor: one(competitors, {
    fields: [competitorScores.competitorId],
    references: [competitors.id],
  }),
  product: one(products, {
    fields: [competitorScores.productId],
    references: [products.id],
  }),
  project: one(clientProjects, {
    fields: [competitorScores.projectId],
    references: [clientProjects.id],
  }),
}));

export const insertCompetitorScoreSchema = createInsertSchema(competitorScores).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastCalculatedAt: true,
});

export type CompetitorScore = typeof competitorScores.$inferSelect;
export type InsertCompetitorScore = z.infer<typeof insertCompetitorScoreSchema>;

// Social metrics time series for trend tracking
export const socialMetrics = pgTable("social_metrics", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  competitorId: varchar("competitor_id").notNull().references(() => competitors.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  platform: text("platform").notNull(), // linkedin, instagram, twitter, blog
  period: text("period").notNull(), // weekly, daily snapshot identifier (e.g., "2026-W03")
  followers: integer("followers").default(0),
  followersDelta: integer("followers_delta").default(0), // Change from previous period
  posts: integer("posts").default(0),
  postsDelta: integer("posts_delta").default(0),
  engagement: integer("engagement").default(0), // Total likes, comments, shares
  engagementDelta: integer("engagement_delta").default(0),
  mentions: integer("mentions").default(0), // Brand mentions (if tracked)
  mentionsDelta: integer("mentions_delta").default(0),
  rawData: jsonb("raw_data"), // Full platform-specific metrics
  capturedAt: timestamp("captured_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketCompetitorCapturedIdx: index("social_metrics_tenant_market_competitor_captured_idx").on(table.tenantDomain, table.marketId, table.competitorId, table.capturedAt),
}));

export const socialMetricsRelations = relations(socialMetrics, ({ one }) => ({
  competitor: one(competitors, {
    fields: [socialMetrics.competitorId],
    references: [competitors.id],
  }),
}));

export const insertSocialMetricSchema = createInsertSchema(socialMetrics).omit({
  id: true,
  createdAt: true,
  capturedAt: true,
});

export type SocialMetric = typeof socialMetrics.$inferSelect;
export type InsertSocialMetric = z.infer<typeof insertSocialMetricSchema>;

// Score history for tracking Orbit Scores over time (competitors and baselines)
export const scoreHistory = pgTable("score_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  entityType: text("entity_type").notNull(), // "competitor" or "baseline"
  entityId: varchar("entity_id").notNull(), // competitorId or companyProfileId
  entityName: text("entity_name").notNull(), // Cached name for display
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  projectId: varchar("project_id").references(() => clientProjects.id, { onDelete: "cascade" }),
  overallScore: integer("overall_score").notNull(), // 0-100
  innovationScore: integer("innovation_score").default(0),
  marketPresenceScore: integer("market_presence_score").default(0),
  contentActivityScore: integer("content_activity_score").default(0),
  socialEngagementScore: integer("social_engagement_score").default(0),
  scoreBreakdown: jsonb("score_breakdown"), // Full breakdown for analysis
  period: text("period").notNull(), // e.g., "2026-01", "2026-W04" 
  recordedAt: timestamp("recorded_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketEntityIdx: index("score_history_tenant_market_entity_idx").on(table.tenantDomain, table.marketId, table.entityType, table.entityId),
}));

export const scoreHistoryRelations = relations(scoreHistory, ({ one }) => ({
  project: one(clientProjects, {
    fields: [scoreHistory.projectId],
    references: [clientProjects.id],
  }),
  market: one(markets, {
    fields: [scoreHistory.marketId],
    references: [markets.id],
  }),
}));

export const insertScoreHistorySchema = createInsertSchema(scoreHistory).omit({
  id: true,
  createdAt: true,
  recordedAt: true,
});

export type ScoreHistory = typeof scoreHistory.$inferSelect;
export type InsertScoreHistory = z.infer<typeof insertScoreHistorySchema>;

// Executive summary cache for fast dashboard loading
export const executiveSummaries = pgTable("executive_summaries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").references(() => clientProjects.id, { onDelete: "cascade" }),
  companyProfileId: varchar("company_profile_id").references(() => companyProfiles.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }), // Market context
  scope: text("scope").notNull().default("baseline"), // baseline or project
  // 4-part executive summary sections
  companySnapshot: text("company_snapshot"), // 1-2 sentence company overview + key facts
  marketPosition: text("market_position"), // Score vs competitors + comparative insights
  competitiveLandscape: text("competitive_landscape"), // Top competitors + themes/gaps
  opportunities: text("opportunities"), // Top recommendations + actions
  // Editing/locking support
  lockedSections: jsonb("locked_sections").default([]), // Array of locked section names
  dataHash: text("data_hash"), // Hash of source data to detect changes
  // Legacy fields for backwards compatibility
  summaryData: jsonb("summary_data"), // Aggregated executive summary payload
  topCompetitors: jsonb("top_competitors"), // Ranked list of top competitors with scores
  keyInsights: jsonb("key_insights"), // AI-generated key insights
  alertItems: jsonb("alert_items"), // Items needing attention (rising competitors, gaps)
  lastGeneratedAt: timestamp("last_generated_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketScopeIdx: index("executive_summaries_tenant_market_scope_idx").on(table.tenantDomain, table.marketId, table.scope),
}));

export const executiveSummariesRelations = relations(executiveSummaries, ({ one }) => ({
  project: one(clientProjects, {
    fields: [executiveSummaries.projectId],
    references: [clientProjects.id],
  }),
  companyProfile: one(companyProfiles, {
    fields: [executiveSummaries.companyProfileId],
    references: [companyProfiles.id],
  }),
}));

export const insertExecutiveSummarySchema = createInsertSchema(executiveSummaries).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastGeneratedAt: true,
});

export type ExecutiveSummary = typeof executiveSummaries.$inferSelect;
export type InsertExecutiveSummary = z.infer<typeof insertExecutiveSummarySchema>;

// F2: Competitive Positioning Map — stores x/y positions per competitor/baseline per tenant
export const competitorPositions = pgTable("competitor_positions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  // Either competitorId (for a tracked competitor) or companyProfileId (for the baseline)
  competitorId: varchar("competitor_id").references(() => competitors.id, { onDelete: "cascade" }),
  companyProfileId: varchar("company_profile_id").references(() => companyProfiles.id, { onDelete: "cascade" }),
  label: text("label").notNull(), // Display name on chart
  xAxis: text("x_axis").notNull().default("Market Presence"), // Which dimension for X
  yAxis: text("y_axis").notNull().default("Innovation"), // Which dimension for Y
  xValue: integer("x_value").notNull().default(50), // 0–100 position
  yValue: integer("y_value").notNull().default(50), // 0–100 position
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  // Enforce exactly one entity per row: either a tracked competitor OR the company baseline
  check("competitor_positions_entity_xor", sql`(${t.competitorId} IS NOT NULL AND ${t.companyProfileId} IS NULL) OR (${t.competitorId} IS NULL AND ${t.companyProfileId} IS NOT NULL)`),
  index("competitor_positions_tenant_market_idx").on(t.tenantDomain, t.marketId),
]);

export const insertCompetitorPositionSchema = createInsertSchema(competitorPositions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type CompetitorPosition = typeof competitorPositions.$inferSelect;
export type InsertCompetitorPosition = z.infer<typeof insertCompetitorPositionSchema>;

// ═══════════════════════════════════════════════════════════════════════════
// AI Provider & Model Management
// Multi-provider support with per-function model assignments.
// Providers: Replit AI (Anthropic/OpenAI), Azure AI Foundry
// ═══════════════════════════════════════════════════════════════════════════

export const AI_PROVIDERS = {
  REPLIT_ANTHROPIC: 'replit_anthropic',
  REPLIT_OPENAI: 'replit_openai',
  AZURE_FOUNDRY: 'azure_foundry',
} as const;

export type AIProviderKey = typeof AI_PROVIDERS[keyof typeof AI_PROVIDERS];

export const AI_FEATURES = {
  COMPETITOR_ANALYSIS: 'competitor_analysis',
  GAP_ANALYSIS: 'gap_analysis',
  RECOMMENDATIONS: 'recommendations',
  BATTLECARD: 'battlecard',
  GTM_PLAN: 'gtm_plan',
  MESSAGING_FRAMEWORK: 'messaging_framework',
  CHANGE_DETECTION: 'change_detection',
  INTELLIGENCE_BRIEFING: 'intelligence_briefing',
  ROADMAP_RECOMMENDATIONS: 'roadmap_recommendations',
  FEATURE_EXTRACTION: 'feature_extraction',
  PRODUCT_ONE_SHEET: 'product_one_sheet',
  MARKETING_TASKS: 'marketing_tasks',
  COMPANY_RESEARCH: 'company_research',
  RELATIONSHIP_REPORT: 'relationship_report',
  // Sales outreach (see docs/sales-outreach-campaign-plan.md)
  OUTREACH_INTERVIEW: 'outreach_interview',
  PROSPECT_RESEARCH: 'prospect_research',
  OUTREACH_COMPOSER: 'outreach_composer',
  OUTREACH_VOICE_EXTRACT: 'outreach_voice_extract',
  // Strategic Intelligence Stack — Task #543 (segment sizing & needs maps).
  // #544 (opportunity_matrix) and #547 (market_study) register their own
  // features when those phases land.
  MARKET_SIZING: 'market_sizing',
  SEGMENT_NEEDS_MAP: 'segment_needs_map',
  SEGMENT_PRIORITY: 'segment_priority',
  // Task #544
  OPPORTUNITY_MATRIX: 'opportunity_matrix',
  // Task #547
  MARKET_STUDY: 'market_study',
  // Unified cross-area executive summary ("Briefing Room").
  EXECUTIVE_SUMMARY: 'executive_summary',
} as const;

export type AIFeature = typeof AI_FEATURES[keyof typeof AI_FEATURES];

export const AI_FEATURE_LABELS: Record<AIFeature, string> = {
  competitor_analysis: 'Competitor Website Analysis',
  gap_analysis: 'Gap Analysis',
  recommendations: 'Recommendations',
  battlecard: 'Battlecard Generation',
  gtm_plan: 'GTM Plan Generation',
  messaging_framework: 'Messaging Framework',
  change_detection: 'Website Change Detection',
  intelligence_briefing: 'Intelligence Briefing',
  roadmap_recommendations: 'Product Roadmap Recommendations',
  feature_extraction: 'Feature Extraction',
  product_one_sheet: 'Product One-Sheet',
  marketing_tasks: 'Marketing Task Generation',
  company_research: 'AI Company Research',
  relationship_report: 'Relationship Report (12-month plan)',
  outreach_interview: 'Outreach Campaign Interview',
  prospect_research: 'Prospect Research & Scoring',
  outreach_composer: 'Outreach Draft Composer',
  outreach_voice_extract: 'Outbound Voice Extraction',
  market_sizing: 'Market Segment Sizing (TAM/SAM)',
  segment_needs_map: 'Segment Needs Map',
  segment_priority: 'Segment Priority Scoring',
  opportunity_matrix: 'GTM Opportunity Matrix Scoring',
  market_study: 'Market Study Wizard',
  executive_summary: 'Unified Executive Summary',
};

export const AI_MODELS: Record<string, readonly string[]> = {
  replit_anthropic: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-sonnet-4', 'claude-opus-4'],
  replit_openai: ['gpt-4o', 'gpt-4o-mini'],
  azure_foundry: ['gpt-5-5', 'claude-sonnet-4-6', 'gpt-5.4', 'gpt-5.2', 'gpt-4o', 'mistral-large', 'cohere-command-r-plus', 'meta-llama-3.1-405b'],
} as const;

export type AzureFoundryEndpointType = 'aoai' | 'inference';

export const AZURE_FOUNDRY_MODEL_ENDPOINT: Record<string, AzureFoundryEndpointType> = {
  'gpt-5-5': 'aoai',
  'claude-sonnet-4-6': 'aoai',
  'gpt-5.4': 'aoai',
  'gpt-5.2': 'aoai',
  'gpt-4o': 'aoai',
  'mistral-large': 'inference',
  'cohere-command-r-plus': 'inference',
  'meta-llama-3.1-405b': 'inference',
};

export const AI_MODEL_INFO: Record<string, {
  name: string;
  description: string;
  costTier: 'free' | 'low' | 'medium' | 'high';
  providers: string[];
  contextWindow: number;
  costPer1kPrompt: number;
  costPer1kCompletion: number;
  endpointType?: AzureFoundryEndpointType;
}> = {
  'gpt-5-5': { name: 'GPT-5.5', description: 'OpenAI flagship — highest capacity (5M TPM)', costTier: 'high', providers: ['azure_foundry'], contextWindow: 128000, costPer1kPrompt: 0.005, costPer1kCompletion: 0.015, endpointType: 'aoai' },
  'claude-sonnet-4-6': { name: 'Claude Sonnet 4.6', description: 'Latest Claude Sonnet via Azure Foundry', costTier: 'high', providers: ['azure_foundry'], contextWindow: 200000, costPer1kPrompt: 0.003, costPer1kCompletion: 0.015, endpointType: 'aoai' },
  'gpt-5.4': { name: 'GPT-5.4', description: 'Latest and most capable OpenAI model', costTier: 'high', providers: ['azure_foundry'], contextWindow: 128000, costPer1kPrompt: 0.005, costPer1kCompletion: 0.015, endpointType: 'aoai' },
  'gpt-5.2': { name: 'GPT-5.2', description: 'Advanced reasoning OpenAI model', costTier: 'high', providers: ['azure_foundry'], contextWindow: 128000, costPer1kPrompt: 0.005, costPer1kCompletion: 0.015, endpointType: 'aoai' },
  'gpt-4o': { name: 'GPT-4o', description: 'Fast multimodal model', costTier: 'medium', providers: ['replit_openai', 'azure_foundry'], contextWindow: 128000, costPer1kPrompt: 0.0025, costPer1kCompletion: 0.01 },
  'gpt-4o-mini': { name: 'GPT-4o Mini', description: 'Cost-effective for simple tasks', costTier: 'low', providers: ['replit_openai'], contextWindow: 128000, costPer1kPrompt: 0.00015, costPer1kCompletion: 0.0006 },
  'mistral-large': { name: 'Mistral Large', description: 'Mistral flagship model via Azure Foundry', costTier: 'medium', providers: ['azure_foundry'], contextWindow: 128000, costPer1kPrompt: 0.002, costPer1kCompletion: 0.006, endpointType: 'inference' },
  'cohere-command-r-plus': { name: 'Cohere Command R+', description: 'Cohere enterprise model via Azure Foundry', costTier: 'medium', providers: ['azure_foundry'], contextWindow: 128000, costPer1kPrompt: 0.0025, costPer1kCompletion: 0.01, endpointType: 'inference' },
  'meta-llama-3.1-405b': { name: 'Meta Llama 3.1 405B', description: 'Meta open-weight flagship model via Azure Foundry', costTier: 'medium', providers: ['azure_foundry'], contextWindow: 128000, costPer1kPrompt: 0.00533, costPer1kCompletion: 0.016, endpointType: 'inference' },
  'claude-sonnet-4-5': { name: 'Claude Sonnet 4.5', description: 'Balanced intelligence and speed', costTier: 'medium', providers: ['replit_anthropic'], contextWindow: 200000, costPer1kPrompt: 0.003, costPer1kCompletion: 0.015 },
  'claude-haiku-4-5': { name: 'Claude Haiku 4.5', description: 'Fast and cost-effective', costTier: 'low', providers: ['replit_anthropic'], contextWindow: 200000, costPer1kPrompt: 0.0008, costPer1kCompletion: 0.004 },
  'claude-sonnet-4': { name: 'Claude Sonnet 4', description: 'Previous generation balanced model', costTier: 'medium', providers: ['replit_anthropic'], contextWindow: 200000, costPer1kPrompt: 0.003, costPer1kCompletion: 0.015 },
  'claude-opus-4': { name: 'Claude Opus 4', description: 'Most capable Claude model', costTier: 'high', providers: ['replit_anthropic'], contextWindow: 200000, costPer1kPrompt: 0.015, costPer1kCompletion: 0.075 },
};

export const AI_PROVIDER_LABELS: Record<string, string> = {
  replit_anthropic: 'Replit AI (Anthropic)',
  replit_openai: 'Replit AI (OpenAI)',
  azure_foundry: 'Azure AI Foundry',
};

export const aiConfiguration = pgTable("ai_configuration", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  defaultProvider: text("default_provider").notNull().default('replit_anthropic'),
  defaultModel: text("default_model").notNull().default('claude-sonnet-4-5'),
  maxTokensPerRequest: integer("max_tokens_per_request").default(8192),
  monthlyTokenBudget: integer("monthly_token_budget"),
  alertThresholds: jsonb("alert_thresholds").$type<number[]>().default([75, 90, 100]),
  alertEnabled: boolean("alert_enabled").default(true),
  updatedBy: varchar("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at").defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertAiConfigurationSchema = createInsertSchema(aiConfiguration).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertAiConfiguration = z.infer<typeof insertAiConfigurationSchema>;
export type AiConfiguration = typeof aiConfiguration.$inferSelect;

export const aiFeatureModelAssignments = pgTable("ai_feature_model_assignments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  feature: text("feature").notNull().unique(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  maxTokens: integer("max_tokens"),
  updatedBy: varchar("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at").defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertAiFeatureModelAssignmentSchema = createInsertSchema(aiFeatureModelAssignments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertAiFeatureModelAssignment = z.infer<typeof insertAiFeatureModelAssignmentSchema>;
export type AiFeatureModelAssignment = typeof aiFeatureModelAssignments.$inferSelect;

export const aiUsageAlerts = pgTable("ai_usage_alerts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  periodMonth: varchar("period_month", { length: 7 }).notNull(),
  thresholdPercent: integer("threshold_percent").notNull(),
  tokenUsageAtAlert: integer("token_usage_at_alert").notNull(),
  monthlyBudget: integer("monthly_budget").notNull(),
  alertedAt: timestamp("alerted_at").notNull().defaultNow(),
  notifiedEmails: jsonb("notified_emails").$type<string[]>(),
});

export const insertAiUsageAlertSchema = createInsertSchema(aiUsageAlerts).omit({
  id: true,
  alertedAt: true,
});
export type InsertAiUsageAlert = z.infer<typeof insertAiUsageAlertSchema>;
export type AiUsageAlert = typeof aiUsageAlerts.$inferSelect;

// AI Usage tracking for monitoring API costs across tenants
export const aiUsage = pgTable("ai_usage", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain"), // null for system-level calls
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  provider: text("provider").notNull(), // openai, anthropic
  model: text("model").notNull(), // gpt-4o, claude-3-5-sonnet, etc.
  operation: text("operation").notNull(), // analyze_competitor, generate_battlecard, etc.
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  totalTokens: integer("total_tokens").notNull().default(0),
  estimatedCost: text("estimated_cost"), // Stored as string to avoid floating point issues
  durationMs: integer("duration_ms"), // How long the API call took
  success: boolean("success").notNull().default(true),
  errorMessage: text("error_message"),
  metadata: jsonb("metadata"), // Additional context like competitor name, project id, etc.
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantCreatedIdx: index("ai_usage_tenant_created_idx").on(table.tenantDomain, table.createdAt),
}));

export const insertAiUsageSchema = createInsertSchema(aiUsage).omit({
  id: true,
  createdAt: true,
});

export type AiUsage = typeof aiUsage.$inferSelect;
export type InsertAiUsage = z.infer<typeof insertAiUsageSchema>;

// Marketing Plans - Enterprise feature for GTM task management
export const marketingPlans = pgTable("marketing_plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  fiscalYear: text("fiscal_year").notNull(), // e.g., "2026"
  description: text("description"),
  configMatrix: jsonb("config_matrix"), // Stores activity group × timeframe × priority selections
  status: text("status").notNull().default("draft"), // draft, active, archived
  createdBy: varchar("created_by").notNull().references(() => users.id),
  // Microsoft Planner integration — links this Orbit plan to an M365 group/plan/bucket
  plannerGroupId: text("planner_group_id"),
  plannerGroupName: text("planner_group_name"),
  plannerPlanId: text("planner_plan_id"),
  plannerPlanName: text("planner_plan_name"),
  plannerBucketId: text("planner_bucket_id"),
  plannerBucketName: text("planner_bucket_name"),
  plannerConnectedBy: varchar("planner_connected_by").references(() => users.id, { onDelete: "set null" }),
  plannerSyncEnabled: boolean("planner_sync_enabled").default(false),
  plannerLastSyncAt: timestamp("planner_last_sync_at"),
  plannerLastSyncError: text("planner_last_sync_error"),
  // Vega Launchpad direct-push history (Task #117)
  vegaLastPushAt: timestamp("vega_last_push_at"),
  vegaLastPushStatus: text("vega_last_push_status"), // success | failure
  vegaLastPushError: text("vega_last_push_error"),
  vegaLastPushBundleId: text("vega_last_push_bundle_id"), // Remote ID returned by the Launchpad
  vegaLastPushedBy: varchar("vega_last_pushed_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketStatusIdx: index("marketing_plans_tenant_market_status_idx").on(table.tenantDomain, table.marketId, table.status),
}));

export const marketingPlansRelations = relations(marketingPlans, ({ many }) => ({
  tasks: many(marketingTasks),
}));

export const insertMarketingPlanSchema = createInsertSchema(marketingPlans).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type MarketingPlan = typeof marketingPlans.$inferSelect;
export type InsertMarketingPlan = z.infer<typeof insertMarketingPlanSchema>;

// Marketing Tasks - Individual tasks within a marketing plan
export const marketingTasks = pgTable("marketing_tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  planId: varchar("plan_id").notNull().references(() => marketingPlans.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description"),
  activityGroup: text("activity_group").notNull(), // Themes, Digital, Outbound, Partners, Events
  timeframe: text("timeframe").notNull(), // Ongoing, Q1, Q2, Q3, Q4, Future
  priority: text("priority").notNull().default("Medium"), // High, Medium, Low
  status: text("status").notNull().default("suggested"), // suggested, accepted, planned, in_progress, completed, cancelled, removed, dismissed
  aiGenerated: boolean("ai_generated").notNull().default(true),
  sourceRecommendationId: varchar("source_recommendation_id").references(() => recommendations.id, { onDelete: "set null" }),
  // Which generation run / briefing produced this AI-suggested task ("why suggested")
  sourceGenerationId: text("source_generation_id"),
  sourceGenerationLabel: text("source_generation_label"),
  // Durable acceptance proof: stamped server-side when a user accepts an AI
  // suggestion. Planner sync eligibility for AI tasks requires this, so later
  // lifecycle changes (in_progress/completed) can never substitute for consent.
  acceptedAt: timestamp("accepted_at"),
  sourceBriefId: varchar("source_brief_id").references(() => contentBriefs.id, { onDelete: "set null" }),
  assignedTo: varchar("assigned_to").references(() => users.id, { onDelete: "set null" }),
  dueDate: timestamp("due_date"),
  plannerTaskId: text("planner_task_id"), // Microsoft Planner task ID for sync
  plannerEtag: text("planner_etag"), // Graph optimistic-concurrency token for the Planner task
  plannerLastSyncedAt: timestamp("planner_last_synced_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const marketingTasksRelations = relations(marketingTasks, ({ one }) => ({
  plan: one(marketingPlans, {
    fields: [marketingTasks.planId],
    references: [marketingPlans.id],
  }),
  sourceRecommendation: one(recommendations, {
    fields: [marketingTasks.sourceRecommendationId],
    references: [recommendations.id],
  }),
  assignee: one(users, {
    fields: [marketingTasks.assignedTo],
    references: [users.id],
  }),
}));

export const insertMarketingTaskSchema = createInsertSchema(marketingTasks).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type MarketingTask = typeof marketingTasks.$inferSelect;
export type InsertMarketingTask = z.infer<typeof insertMarketingTaskSchema>;

// Editorial Calendars — a planning container for a batch of content briefs.
// The Orbit parallel to the Cowork content-strategist's 30-day calendar.
// Consumes the messaging framework (voice/positioning), competitive gaps,
// personas, and SEO demand; the MPF stays the canonical positioning source.
export const CONTENT_BRIEF_FORMATS = [
  "blog_post",
  "linkedin_post",
  "x_post",
  "newsletter",
  "landing_page",
  "video_script",
  "case_study",
  "whitepaper",
  "ebook",
  "podcast_outline",
  "carousel",
  "webinar",
  "press_release",
  "linkedin_digest",
  "other",
] as const;
export type ContentBriefFormat = (typeof CONTENT_BRIEF_FORMATS)[number];

// Form categories — the four "lengths" a format-agnostic content brief can be
// produced in. The interview flow generates concept briefs tagged with the
// categories they suit, then the user picks concrete formats + counts per
// category when expanding the plan onto the calendar.
export const CONTENT_FORM_CATEGORIES = [
  "short_form",
  "mid_form",
  "long_form",
  "digital_interactive",
] as const;
export type ContentFormCategory = (typeof CONTENT_FORM_CATEGORIES)[number];

export const FORM_CATEGORY_FORMATS: Record<ContentFormCategory, ContentBriefFormat[]> = {
  short_form: ["linkedin_post", "x_post", "newsletter"],
  mid_form: ["blog_post", "press_release", "landing_page"],
  long_form: ["whitepaper", "ebook", "case_study", "linkedin_digest"],
  digital_interactive: ["webinar", "video_script", "podcast_outline"],
};

export function formCategoryForFormat(format: ContentBriefFormat): ContentFormCategory | null {
  for (const category of CONTENT_FORM_CATEGORIES) {
    if (FORM_CATEGORY_FORMATS[category].includes(format)) return category;
  }
  return null;
}

// AI voice/topic fit check stamped onto interview-generated briefs at creation
// time. Curation surfaces it to encourage rejecting off-voice or off-topic
// ideas before any content is produced.
export interface BriefFitAssessment {
  voiceFit: "strong" | "moderate" | "weak";
  topicFit: "strong" | "moderate" | "weak";
  recommendation: "keep" | "reject";
  rationale: string;
}

// Answers captured by the campaign content interview, frozen onto the campaign
// (like FoundingSignals) so brief regeneration never changes what was asked.
export interface CampaignInterviewProductMatch {
  productId: string | null; // null when the product isn't in Orbit yet
  productName: string;
  matchedFeatures: string[];
}
export interface CampaignInterview {
  capturedAt: string; // ISO timestamp
  themes: string[];
  newsItems: string[]; // product_release: the top 3-6 news items
  eventDate?: string | null;
  releaseDate?: string | null;
  rampUpStart?: string | null;
  amplificationEnd?: string | null; // always ≥ 30 days after releaseDate
  tempo?: string | null; // the cadence the user accepted, human-readable
  product?: CampaignInterviewProductMatch | null;
  notes?: string | null;
}

// Brief formats that target social channels. Drafting one of these the normal
// way still produces a document-style draft in the Content Library — it only
// becomes a real, schedulable social post via Repurpose. The UI uses this to
// signpost that path.
export const SOCIAL_BRIEF_FORMATS = ["linkedin_post", "x_post"] as const;
export function isSocialBriefFormat(format: string | null | undefined): boolean {
  return !!format && (SOCIAL_BRIEF_FORMATS as readonly string[]).includes(format);
}

export const FUNNEL_STAGES = ["awareness", "consideration", "decision"] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

export const editorialCalendars = pgTable("editorial_calendars", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  description: text("description"),
  periodStart: timestamp("period_start"),
  periodEnd: timestamp("period_end"),
  // Target funnel mix the calendar was generated against (defaults 40/35/25).
  funnelTargets: jsonb("funnel_targets").$type<{ awareness: number; consideration: number; decision: number }>(),
  // The focus/custom guidance the user supplied at generation time.
  focus: text("focus"),
  // Optional owning campaign: when a calendar is generated from a campaign, it
  // is the campaign's content plan. Forward-ref because campaigns is declared
  // later. NULL for standalone editorial calendars.
  campaignId: varchar("campaign_id").references((): AnyPgColumn => campaigns.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("active"), // active, archived
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketStatusIdx: index("editorial_calendars_tenant_market_status_idx").on(table.tenantDomain, table.marketId, table.status),
}));

export const insertEditorialCalendarSchema = createInsertSchema(editorialCalendars).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type EditorialCalendar = typeof editorialCalendars.$inferSelect;
export type InsertEditorialCalendar = z.infer<typeof insertEditorialCalendarSchema>;

// Content Briefs — individual, schedulable content pieces within a calendar.
// Distinct from marketing_tasks (fiscal-year activity planning): a brief is a
// single content asset to produce, with demand evidence and a funnel stage.
export const contentBriefs = pgTable("content_briefs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  calendarId: varchar("calendar_id").notNull().references(() => editorialCalendars.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  format: text("format").notNull().default("blog_post"), // ContentBriefFormat
  targetKeyword: text("target_keyword"),
  // Evidence that people care (keyword volume, recurring question, gap, trend).
  demandSignal: text("demand_signal"),
  funnelStage: text("funnel_stage").notNull().default("awareness"), // FunnelStage
  // What makes our take different from the top existing pieces.
  differentiationAngle: text("differentiation_angle"),
  // The one specific reader this is for (free text), plus optional persona link.
  targetReader: text("target_reader"),
  targetPersonaId: varchar("target_persona_id").references(() => personas.id, { onDelete: "set null" }),
  cta: text("cta"),
  channels: text("channels").array(),
  estimatedHours: real("estimated_hours"),
  // Interview flow: the format-agnostic core idea. `format` stays the anchor
  // suggestion; formCategories list the form lengths the idea suits
  // (short_form / mid_form / long_form / digital_interactive).
  summary: text("summary"),
  formCategories: text("form_categories").array(),
  // AI voice/topic fit check captured at generation (see BriefFitAssessment).
  fitAssessment: jsonb("fit_assessment").$type<BriefFitAssessment>(),
  // Deliverable briefs expanded from a concept brief during interview planning
  // point back at the concept so the calendar can group them.
  derivedFromBriefId: varchar("derived_from_brief_id").references((): AnyPgColumn => contentBriefs.id, { onDelete: "set null" }),
  status: text("status").notNull().default("suggested"), // suggested, accepted, in_progress, drafted, scheduled, approved, published, removed
  aiGenerated: boolean("ai_generated").notNull().default(true),
  // Link to a produced draft once the copywriter runs (Phase 1, step 2).
  contentAssetId: varchar("content_asset_id").references(() => contentAssets.id, { onDelete: "set null" }),
  // Unified Marketing Calendar: a planned/scheduled date so a brief/draft can
  // sit on the calendar, plus lightweight campaign/theme/event assignment.
  // Forward-ref FKs because campaigns/solutionAreas/conferences are declared later.
  scheduledAt: timestamp("scheduled_at"),
  campaignId: varchar("campaign_id").references((): AnyPgColumn => campaigns.id, { onDelete: "set null" }),
  solutionAreaId: varchar("solution_area_id").references((): AnyPgColumn => solutionAreas.id, { onDelete: "set null" }),
  conferenceId: varchar("conference_id").references((): AnyPgColumn => conferences.id, { onDelete: "set null" }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantCalendarStatusIdx: index("content_briefs_tenant_calendar_status_idx").on(table.tenantDomain, table.calendarId, table.status),
  tenantMarketStatusIdx: index("content_briefs_tenant_market_status_idx").on(table.tenantDomain, table.marketId, table.status),
}));

export const editorialCalendarsRelations = relations(editorialCalendars, ({ many }) => ({
  briefs: many(contentBriefs),
}));

export const contentBriefsRelations = relations(contentBriefs, ({ one }) => ({
  calendar: one(editorialCalendars, {
    fields: [contentBriefs.calendarId],
    references: [editorialCalendars.id],
  }),
  persona: one(personas, {
    fields: [contentBriefs.targetPersonaId],
    references: [personas.id],
  }),
}));

export const insertContentBriefSchema = createInsertSchema(contentBriefs).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type ContentBrief = typeof contentBriefs.$inferSelect;
export type InsertContentBrief = z.infer<typeof insertContentBriefSchema>;

// Content Optimizations — SEO + AEO (answer-engine) analysis for a piece of
// content. Produces search metadata, answer blocks / FAQ for AI answer
// engines, validated internal-link suggestions, and content-gap notes.
export interface OptimizationQA {
  question: string;
  answer: string;
}
export interface InternalLinkSuggestion {
  anchorText: string;
  targetAssetId: string;
  targetTitle: string;
  reason: string;
}

export const contentOptimizations = pgTable("content_optimizations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  contentAssetId: varchar("content_asset_id").references(() => contentAssets.id, { onDelete: "set null" }),
  sourceTitle: text("source_title").notNull(),
  // Search metadata (guardrailed: seoTitle ≤60c, metaDescription ≤155c).
  seoTitle: text("seo_title"),
  metaDescription: text("meta_description"),
  slug: text("slug"),
  targetKeyword: text("target_keyword"),
  keywords: text("keywords").array(),
  // Answer-engine optimization: concise Q&A blocks + FAQ schema source.
  answerBlocks: jsonb("answer_blocks").$type<OptimizationQA[]>(),
  faq: jsonb("faq").$type<OptimizationQA[]>(),
  // Internal links validated against the tenant's content_assets inventory.
  internalLinks: jsonb("internal_links").$type<InternalLinkSuggestion[]>(),
  contentGaps: jsonb("content_gaps").$type<string[]>(),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("content_optimizations_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const insertContentOptimizationSchema = createInsertSchema(contentOptimizations).omit({
  id: true,
  createdAt: true,
});
export type ContentOptimization = typeof contentOptimizations.$inferSelect;
export type InsertContentOptimization = z.infer<typeof insertContentOptimizationSchema>;

// Marketing Performance Reports — the closed-loop "performance-analyst" output.
// Joins first-party click data (marketing_links/clicks) and GA4 conversions
// (analytics_daily) to content via campaigns, benchmarks against tenant
// history, and emits recommendations that feed back into the editorial calendar.
export interface MarketingPerformanceMetrics {
  totals: { posts: number; clicks: number; conversions: number; revenue: number; sessions: number };
  benchmark: { hasBaseline: boolean; clicksIndex?: number; conversionsIndex?: number } | null;
  byCampaign: Array<{
    campaignId: string | null;
    name: string;
    posts: number;
    clicks: number;
    conversions: number;
    revenue: number;
  }>;
  perContent: Array<{
    assetId: string;
    title: string;
    postsPublished: number;
    clicks: number;
    campaigns: string[];
  }>;
}

export const marketingPerformanceReports = pgTable("marketing_performance_reports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  periodStart: timestamp("period_start").notNull(),
  periodEnd: timestamp("period_end").notNull(),
  summary: text("summary"),
  metrics: jsonb("metrics").$type<MarketingPerformanceMetrics>(),
  recommendationsEmitted: integer("recommendations_emitted").notNull().default(0),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("marketing_performance_reports_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const insertMarketingPerformanceReportSchema = createInsertSchema(marketingPerformanceReports).omit({
  id: true,
  createdAt: true,
});
export type MarketingPerformanceReport = typeof marketingPerformanceReports.$inferSelect;
export type InsertMarketingPerformanceReport = z.infer<typeof insertMarketingPerformanceReportSchema>;

// Per-category bucket mappings — Phase 2 enables routing each marketing
// activity category to its own Planner bucket. Backwards compatible with
// the single `plannerBucketId` on marketing_plans, which is used as the
// fallback when no per-category mapping exists.
export const marketingPlanBucketMappings = pgTable("marketing_plan_bucket_mappings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  planId: varchar("plan_id").notNull().references(() => marketingPlans.id, { onDelete: "cascade" }),
  activityCategory: text("activity_category").notNull(), // e.g. "events", "digital_marketing"
  bucketId: text("bucket_id").notNull(),
  bucketName: text("bucket_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
export const insertMarketingPlanBucketMappingSchema = createInsertSchema(marketingPlanBucketMappings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type MarketingPlanBucketMapping = typeof marketingPlanBucketMappings.$inferSelect;
export type InsertMarketingPlanBucketMapping = z.infer<typeof insertMarketingPlanBucketMappingSchema>;

// Per-task sync log — auditing every Planner sync direction, fields touched,
// success/failure for the sync banner and debugging.
export const plannerTaskSyncLog = pgTable("planner_task_sync_log", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  planId: varchar("plan_id").notNull().references(() => marketingPlans.id, { onDelete: "cascade" }),
  taskId: varchar("task_id").references(() => marketingTasks.id, { onDelete: "set null" }),
  plannerTaskId: text("planner_task_id"),
  occurredAt: timestamp("occurred_at").notNull().defaultNow(),
  direction: text("direction").notNull(), // pull | push | reconcile | webhook
  fields: jsonb("fields"), // { title?: any, status?: any, ... }
  success: boolean("success").notNull().default(true),
  errorMessage: text("error_message"),
});
export const insertPlannerTaskSyncLogSchema = createInsertSchema(plannerTaskSyncLog).omit({
  id: true,
  occurredAt: true,
});
export type PlannerTaskSyncLog = typeof plannerTaskSyncLog.$inferSelect;
export type InsertPlannerTaskSyncLog = z.infer<typeof insertPlannerTaskSyncLogSchema>;

// Microsoft Graph change-notification subscription per Planner-connected plan.
// Allows Planner→Orbit pushes via webhook with auto-renew.
export const plannerSubscriptions = pgTable("planner_subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  planId: varchar("plan_id").notNull().references(() => marketingPlans.id, { onDelete: "cascade" }),
  subscriptionId: text("subscription_id").notNull(),
  resource: text("resource").notNull(),
  clientState: text("client_state").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  lastRenewedAt: timestamp("last_renewed_at"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
export const insertPlannerSubscriptionSchema = createInsertSchema(plannerSubscriptions).omit({
  id: true,
  createdAt: true,
});
export type PlannerSubscription = typeof plannerSubscriptions.$inferSelect;
export type InsertPlannerSubscription = z.infer<typeof insertPlannerSubscriptionSchema>;

// Intelligence Briefings - AI-synthesized periodic intelligence reports
export const intelligenceBriefings = pgTable("intelligence_briefings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  periodStart: timestamp("period_start").notNull(),
  periodEnd: timestamp("period_end").notNull(),
  status: text("status").notNull().default("draft"), // draft, published
  briefingData: jsonb("briefing_data"), // Full AI-synthesized briefing: narrative, signals, themes, action items
  signalCount: integer("signal_count").notNull().default(0),
  competitorCount: integer("competitor_count").notNull().default(0),
  podcastAudioUrl: text("podcast_audio_url"),
  podcastStatus: text("podcast_status").default("none"), // none, generating, ready, failed
  // Task #112: HubSpot auto-push tracking. Set after a successful push so the
  // UI can render a "Pushed to HubSpot" indicator. `hubspotPushResult` stores
  // counts/reason from the most recent push attempt for diagnostics.
  hubspotPushedAt: timestamp("hubspot_pushed_at"),
  hubspotPushResult: jsonb("hubspot_push_result"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketCreatedIdx: index("intelligence_briefings_tenant_market_created_idx").on(table.tenantDomain, table.marketId, table.createdAt),
}));

export const insertIntelligenceBriefingSchema = createInsertSchema(intelligenceBriefings).omit({
  id: true,
  createdAt: true,
});

export type IntelligenceBriefing = typeof intelligenceBriefings.$inferSelect;
export type InsertIntelligenceBriefing = z.infer<typeof insertIntelligenceBriefingSchema>;

// Briefing Subscriptions - per-user email subscription preferences for weekly briefings
export const briefingSubscriptions = pgTable("briefing_subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  enabled: boolean("enabled").notNull().default(true),
  frequency: text("frequency").notNull().default("weekly"), // weekly
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantUserIdx: index("briefing_subscriptions_tenant_user_idx").on(table.tenantDomain, table.userId),
}));

export const insertBriefingSubscriptionSchema = createInsertSchema(briefingSubscriptions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type BriefingSubscription = typeof briefingSubscriptions.$inferSelect;
export type InsertBriefingSubscription = z.infer<typeof insertBriefingSubscriptionSchema>;

export const scheduledBriefingConfigs = pgTable("scheduled_briefing_configs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  enabled: boolean("enabled").notNull().default(false),
  frequency: text("frequency").notNull().default("weekly"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("scheduled_briefing_configs_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const insertScheduledBriefingConfigSchema = createInsertSchema(scheduledBriefingConfigs).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type ScheduledBriefingConfig = typeof scheduledBriefingConfigs.$inferSelect;
export type InsertScheduledBriefingConfig = z.infer<typeof insertScheduledBriefingConfigSchema>;

// Scheduled Job Runs - Track background job execution history
export const scheduledJobRuns = pgTable("scheduled_job_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  jobType: text("job_type").notNull(), // websiteCrawl, socialMonitor, websiteMonitor, trialReminder, weeklyDigest
  tenantDomain: text("tenant_domain"), // null for system-wide jobs
  targetId: varchar("target_id"), // competitorId, companyProfileId, etc.
  targetName: text("target_name"), // Human-readable name
  status: text("status").notNull().default("pending"), // pending, running, completed, failed
  result: jsonb("result"), // Structured result data
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  // Partial index: ~48% of rows are system-wide (tenant_domain IS NULL) and never
  // queried by tenant, so the partial keeps the index half the size.
  // Verified via EXPLAIN ANALYZE on a prod-scale snapshot (Aug 2026): the previous
  // (tenant, job_type, created_at) order was ignored by the planner because no hot
  // query filters tenant + job_type together.
  tenantCreatedIdx: index("scheduled_job_runs_tenant_created_idx")
    .on(table.tenantDomain, table.createdAt.desc())
    .where(sql`tenant_domain IS NOT NULL`),
  typeCreatedIdx: index("scheduled_job_runs_type_created_idx").on(table.jobType, table.createdAt.desc()),
}));

export const insertScheduledJobRunSchema = createInsertSchema(scheduledJobRuns).omit({
  id: true,
  createdAt: true,
});

export type ScheduledJobRun = typeof scheduledJobRuns.$inferSelect;

// ═══════════════════════════════════════════════════════════════════════════
// Saturn Marketing Integration
// Content library, brand library, campaigns, social accounts, post/email
// generation — all Enterprise-gated, tenant + market scoped.
// ═══════════════════════════════════════════════════════════════════════════

// Content Asset Categories — labels for organizing content assets
export const contentAssetCategories = pgTable("content_asset_categories", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("content_asset_categories_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const insertContentAssetCategorySchema = createInsertSchema(contentAssetCategories).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type ContentAssetCategory = typeof contentAssetCategories.$inferSelect;
export type InsertContentAssetCategory = z.infer<typeof insertContentAssetCategorySchema>;

// Marketing Product Tags — tag assets and campaigns by product/service
export const marketingProductTags = pgTable("marketing_product_tags", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("marketing_product_tags_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const insertMarketingProductTagSchema = createInsertSchema(marketingProductTags).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type MarketingProductTag = typeof marketingProductTags.$inferSelect;
export type InsertMarketingProductTag = z.infer<typeof insertMarketingProductTagSchema>;

// Solution Areas — taxonomy for grouping assets and campaigns by theme
// (e.g., GTM, AI, Cloud Security). Cuts across products and asset types,
// so a campaign can target "AI" and pull workshops, case studies, apps,
// and models tagged to that area in a single sweep. Optional parentId
// supports hierarchy ("AI > Copilot Adoption") — the UI treats them as
// flat until someone needs sub-areas.
export const solutionAreas = pgTable("solution_areas", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description"),
  color: text("color"),
  icon: text("icon"),
  parentId: varchar("parent_id"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  tenantMarketSlugIdx: uniqueIndex("solution_areas_tenant_market_slug_idx")
    .on(t.tenantDomain, t.marketId, t.slug),
}));

export const insertSolutionAreaSchema = createInsertSchema(solutionAreas).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type SolutionArea = typeof solutionAreas.$inferSelect;
export type InsertSolutionArea = z.infer<typeof insertSolutionAreaSchema>;

// Content / brand asset types — first-class enum so campaign assembly can
// group "all workshops + case studies + apps + models" without inferring
// from user-defined category strings or file mime types.
export const CONTENT_ASSET_TYPES = [
  "landing_page",
  "workshop",
  "case_study",
  "app",
  "model",
  "blog_post",
  "whitepaper",
  "video",
  "logo",
  "font",
  "other",
] as const;
export type ContentAssetType = (typeof CONTENT_ASSET_TYPES)[number];

// Multi-format repurposing: Cowork-style metadata carried by each generated
// asset (post, carousel, or library snippet) so the user can see at a glance
// what it is, what it argues, and when to post it.
export interface RepurposeMeta {
  platform?: string | null; // e.g. "LinkedIn", "Blog", "Email", "Video"
  format?: string | null; // human label, e.g. "LinkedIn carousel"
  coreIdea?: string | null; // the one argument the asset makes
  cta?: string | null; // the call to action
  bestPostingWindow?: string | null; // when to publish, e.g. "Tue-Thu, 8-10am"
}

// A single slide of a repurposed LinkedIn carousel. A set is always 5 slides:
// a cover, three body slides, and a close. imageUrl is filled in once the
// branded graphic for the slide has been composited.
export interface CarouselSlide {
  index: number; // 1-based position in the set
  role: "cover" | "body" | "close";
  kicker?: string | null; // small label above the headline
  headline: string;
  supportingLines: string[];
  imageUrl?: string | null; // branded graphic for this slide
}

// Content Assets — marketing content items (copy, articles, slides, etc.)
export const contentAssets = pgTable("content_assets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  description: text("description"),
  url: text("url"),
  content: text("content"),
  aiSummary: text("ai_summary"),
  leadImageUrl: text("lead_image_url"),
  subtitle: text("subtitle"),
  overview: text("overview"),
  postTags: text("post_tags"),
  extractionStatus: text("extraction_status").default("none"),
  fileUrl: text("file_url"),
  fileType: text("file_type"),
  fileSize: integer("file_size"),
  categoryId: varchar("category_id").references(() => contentAssetCategories.id, { onDelete: "set null" }),
  assetType: text("asset_type").notNull().default("other"),
  productIds: text("product_ids").array(),
  // When the asset went live / was published — the date reporting will window
  // traffic against (distinct from createdAt, when it was added to Orbit).
  assetDate: timestamp("asset_date"),
  // Whether the asset originated outside Orbit (e.g. an existing blog post or
  // webinar) vs. produced in Orbit. Drives campaign reporting attribution.
  isExternal: boolean("is_external").notNull().default(false),
  // When this asset has been posted to the Synozur website as a draft via the
  // website MCP, the returned post id/slug are recorded here — marks it pushed
  // and is the key for future get_post_performance traffic pulls.
  websitePostId: text("website_post_id"),
  websitePostSlug: text("website_post_slug"),
  // Lifecycle of the website draft as Orbit last left it: draft | scheduled |
  // published. websiteScheduledFor is set when a future publish is scheduled.
  websitePostStatus: text("website_post_status"),
  websiteScheduledFor: timestamp("website_scheduled_for"),
  // Blog-post website metadata saved from the structured editor panel so they
  // persist across sessions and pre-fill the website publish dialog.
  websiteExcerpt: text("website_excerpt"),
  websiteAuthorId: text("website_author_id"),
  websiteCategoryIds: text("website_category_ids").array(),
  websiteTagIds: text("website_tag_ids").array(),
  // WS3: headline SEO/AEO fields persisted back from the optimizer so they are
  // usable inline on the asset (deeper AEO data — answer blocks, FAQ, gaps —
  // continues to live in content_optimizations, keyed by contentAssetId).
  seoTitle: text("seo_title"),
  metaDescription: text("meta_description"),
  seoSlug: text("seo_slug"),
  seoKeywords: text("seo_keywords").array(),
  seoOptimizedAt: timestamp("seo_optimized_at"),
  // WS3: when this asset was produced by repurposing another asset, the source.
  repurposedFromAssetId: varchar("repurposed_from_asset_id").references((): AnyPgColumn => contentAssets.id, { onDelete: "set null" }),
  // The content brief whose spec motivated this asset, if any. The asset owns
  // this link (input → output points forward); contentBriefs.contentAssetId is
  // retained for back-compat until a later phase drops it. One brief may
  // motivate many assets (blog + social + email).
  sourceBriefId: varchar("source_brief_id").references((): AnyPgColumn => contentBriefs.id, { onDelete: "set null" }),
  // Multi-format repurposer: Cowork-style metadata (platform/format/core idea/
  // CTA/best posting window) for snippets produced by the batch repurposer.
  repurposeMeta: jsonb("repurpose_meta").$type<RepurposeMeta>(),
  tags: jsonb("tags").$type<{ seasons?: string[]; locations?: string[]; topics?: string[] }>(),
  // Saved per-draft writing perspective; NULL inherits account/brand defaults.
  writingPerspective: text("writing_perspective").$type<import("./writing-perspective").WritingPerspective>(),
  status: text("status").notNull().default("active"),
  capturedViaExtension: boolean("captured_via_extension").notNull().default(false),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketStatusIdx: index("content_assets_tenant_market_status_idx").on(table.tenantDomain, table.marketId, table.status),
}));

export const contentAssetsRelations = relations(contentAssets, ({ one, many }) => ({
  category: one(contentAssetCategories, {
    fields: [contentAssets.categoryId],
    references: [contentAssetCategories.id],
  }),
  createdByUser: one(users, {
    fields: [contentAssets.createdBy],
    references: [users.id],
  }),
  sourceBrief: one(contentBriefs, {
    fields: [contentAssets.sourceBriefId],
    references: [contentBriefs.id],
  }),
  productTagLinks: many(contentAssetProductTags),
  solutionAreaLinks: many(contentAssetSolutionAreas),
  campaignAssets: many(campaignAssets),
}));

export const insertContentAssetSchema = createInsertSchema(contentAssets).omit({
  id: true, createdAt: true, updatedAt: true,
  // Saved only through the explicit draft writing-perspective route.
  writingPerspective: true,
});
export type ContentAsset = typeof contentAssets.$inferSelect;
export type InsertContentAsset = z.infer<typeof insertContentAssetSchema>;

export const suggestedContentAssets = pgTable("suggested_content_assets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  companyProfileId: varchar("company_profile_id").notNull().references(() => companyProfiles.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  title: text("title").notNull(),
  pageType: text("page_type"),
  reason: text("reason"),
  suggestedCategory: text("suggested_category"),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("suggested_content_assets_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export type SuggestedContentAsset = typeof suggestedContentAssets.$inferSelect;

// Content Asset ↔ Product Tag join
export const contentAssetProductTags = pgTable("content_asset_product_tags", {
  assetId: varchar("asset_id").notNull().references(() => contentAssets.id, { onDelete: "cascade" }),
  tagId: varchar("tag_id").notNull().references(() => marketingProductTags.id, { onDelete: "cascade" }),
});

// Content Asset ↔ Solution Area join
export const contentAssetSolutionAreas = pgTable("content_asset_solution_areas", {
  assetId: varchar("asset_id").notNull().references(() => contentAssets.id, { onDelete: "cascade" }),
  solutionAreaId: varchar("solution_area_id").notNull().references(() => solutionAreas.id, { onDelete: "cascade" }),
}, (t) => ({
  pk: primaryKey({ columns: [t.assetId, t.solutionAreaId] }),
}));

// Brand Asset Categories
export const brandAssetCategories = pgTable("brand_asset_categories", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("brand_asset_categories_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const insertBrandAssetCategorySchema = createInsertSchema(brandAssetCategories).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type BrandAssetCategory = typeof brandAssetCategories.$inferSelect;
export type InsertBrandAssetCategory = z.infer<typeof insertBrandAssetCategorySchema>;

// Brand Assets — approved logos, images, templates, brand-locked visuals
export const brandAssets = pgTable("brand_assets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  description: text("description"),
  url: text("url"),
  fileUrl: text("file_url"),
  fileType: text("file_type"),
  fileSize: integer("file_size"),
  categoryId: varchar("category_id").references(() => brandAssetCategories.id, { onDelete: "set null" }),
  assetType: text("asset_type").notNull().default("other"),
  // For logo assets: which colour/orientation variant this file represents.
  // Values: color_horizontal | color_vertical | color_square |
  //         white_horizontal | white_vertical | white_square |
  //         black_horizontal | black_vertical | black_square
  logoVariant: text("logo_variant"),
  // For font assets: metadata used to load/preview the typeface
  fontFamily: text("font_family"),       // CSS font-family name, e.g. "Inter"
  fontWeight: text("font_weight"),       // 100–900 or named (regular, bold, …)
  fontStyle: text("font_style"),         // normal | italic | oblique
  fontUsage: text("font_usage"),         // heading | body | accent | display | mono
  productIds: text("product_ids").array(),
  tags: jsonb("tags").$type<{ seasons?: string[]; locations?: string[]; topics?: string[] }>(),
  sourceContentAssetId: varchar("source_content_asset_id").references(() => contentAssets.id, { onDelete: "set null" }),
  status: text("status").notNull().default("active"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketStatusIdx: index("brand_assets_tenant_market_status_idx").on(table.tenantDomain, table.marketId, table.status),
}));

export const brandAssetsRelations = relations(brandAssets, ({ one, many }) => ({
  category: one(brandAssetCategories, {
    fields: [brandAssets.categoryId],
    references: [brandAssetCategories.id],
  }),
  createdByUser: one(users, {
    fields: [brandAssets.createdBy],
    references: [users.id],
  }),
  productTagLinks: many(brandAssetProductTags),
  solutionAreaLinks: many(brandAssetSolutionAreas),
}));

export const insertBrandAssetSchema = createInsertSchema(brandAssets).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type BrandAsset = typeof brandAssets.$inferSelect;
export type InsertBrandAsset = z.infer<typeof insertBrandAssetSchema>;

// Brand Asset ↔ Product Tag join
export const brandAssetProductTags = pgTable("brand_asset_product_tags", {
  assetId: varchar("asset_id").notNull().references(() => brandAssets.id, { onDelete: "cascade" }),
  tagId: varchar("tag_id").notNull().references(() => marketingProductTags.id, { onDelete: "cascade" }),
});

// Brand Asset ↔ Solution Area join
export const brandAssetSolutionAreas = pgTable("brand_asset_solution_areas", {
  assetId: varchar("asset_id").notNull().references(() => brandAssets.id, { onDelete: "cascade" }),
  solutionAreaId: varchar("solution_area_id").notNull().references(() => solutionAreas.id, { onDelete: "cascade" }),
}, (t) => ({
  pk: primaryKey({ columns: [t.assetId, t.solutionAreaId] }),
}));

// Tenant Fonts — tenant-wide custom typefaces (heading / body / accent defaults)
export const tenantFonts = pgTable("tenant_fonts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  name: text("name").notNull(),           // Display name, e.g. "Brand Heading"
  fontFamily: text("font_family"),         // CSS font-family value
  fontWeight: text("font_weight"),         // 400, 700, etc.
  fontStyle: text("font_style"),           // normal | italic
  fontUsage: text("font_usage").notNull(), // heading | body | accent | display | mono
  fileUrl: text("file_url").notNull(),
  fileType: text("file_type"),             // font/ttf, font/otf, font/woff2, etc.
  fileSize: integer("file_size"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantDomainIdx: index("tenant_fonts_tenant_domain_idx").on(table.tenantDomain),
}));

export const insertTenantFontSchema = createInsertSchema(tenantFonts).omit({
  id: true, createdAt: true,
});
export type TenantFont = typeof tenantFonts.$inferSelect;
export type InsertTenantFont = z.infer<typeof insertTenantFontSchema>;

// Social Accounts — connected social media accounts for publishing
export const socialAccounts = pgTable("social_accounts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  platform: text("platform").notNull(), // linkedin, twitter, instagram, facebook
  accountName: text("account_name").notNull(), // Display name / handle
  // OAuth-derived provider identity. This is system-managed after a connection
  // succeeds and is used for reconnect, deduplication, and direct publishing.
  accountId: text("account_id"),
  // External scheduler destination. Kept independent from accountId so changing
  // a SocialPilot CSV target can never change the connected provider identity.
  socialPilotAccountId: text("socialpilot_account_id"),
  profileUrl: text("profile_url"),
  notes: text("notes"),
  status: text("status").notNull().default("active"), // active, inactive
  // Direct publishing (Task #97) — encrypted OAuth tokens stored as ciphertext
  // blobs from server/utils/encryption.ts. authorMode/authorUrn capture the
  // LinkedIn (or other-platform) identity we will publish as.
  encryptedAccessToken: text("encrypted_access_token"),
  encryptedRefreshToken: text("encrypted_refresh_token"),
  tokenExpiresAt: timestamp("token_expires_at"),
  tokenScope: text("token_scope"),
  authorMode: text("author_mode"), // 'person' | 'organization'
  authorUrn: text("author_urn"),   // e.g. urn:li:person:xxx or urn:li:organization:xxx
  // Available author identities the user can publish as (e.g. their personal
  // URN plus any organizations they administer on LinkedIn). Used by the
  // author-picker UI in social-accounts.tsx.
  availableAuthors: jsonb("available_authors").$type<Array<{
    mode: "person" | "organization";
    urn: string;
    name: string;
    vanityName?: string | null;
  }>>(),
  connectedAt: timestamp("connected_at"),
  connectedBy: varchar("connected_by").references(() => users.id, { onDelete: "set null" }),
  lastPublishError: text("last_publish_error"),
  // When true the auto-publish worker skips all posts on this account.
  // Lets users pause a runaway account without disconnecting it.
  publishingPaused: boolean("publishing_paused").notNull().default(false),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketPlatformStatusIdx: index("social_accounts_tenant_market_platform_status_idx").on(table.tenantDomain, table.marketId, table.platform, table.status),
}));

export const insertSocialAccountSchema = createInsertSchema(socialAccounts).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type SocialAccount = typeof socialAccounts.$inferSelect;
export type InsertSocialAccount = z.infer<typeof insertSocialAccountSchema>;

// ─── Tenant-Owned Platform OAuth Credentials (DEPRECATED) ────────────────────
// DEPRECATED: the per-tenant "bring your own OAuth app" model has been retired.
// Expecting every tenant to register and get review-approval for their own X /
// Facebook / Instagram app is a SaaS antipattern that doesn't happen in
// practice. Social platforms now use a single Synozur-owned OAuth app each (see
// `globalPlatformCredentials` below; LinkedIn uses its own shared app via env
// vars). This table and constant are retained only so existing rows/migrations
// don't break — nothing reads or writes them anymore.
export const PLATFORM_CREDENTIAL_PLATFORMS = [
  "twitter",
  "facebook",
  "instagram",
] as const;
export type PlatformCredentialPlatform = (typeof PLATFORM_CREDENTIAL_PLATFORMS)[number];

export const tenantPlatformCredentials = pgTable("tenant_platform_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  platform: text("platform").notNull(),
  // Encrypted ciphertext blobs. The clientId is encrypted too — it's not
  // strictly secret but treating both alike keeps the ciphertext schema
  // uniform and prevents accidental log leakage of the client_id.
  encryptedClientId: text("encrypted_client_id").notNull(),
  encryptedClientSecret: text("encrypted_client_secret"),
  // Free-form notes the admin can leave for their team (e.g., "Production
  // app — review approved 2026-01"). Never sent to the OAuth provider.
  notes: text("notes"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantPlatformUnique: uniqueIndex("tenant_platform_credentials_tenant_platform_idx")
    .on(table.tenantDomain, table.platform),
}));

export const tenantPlatformCredentialsRelations = relations(tenantPlatformCredentials, ({ one }) => ({
  createdByUser: one(users, {
    fields: [tenantPlatformCredentials.createdBy],
    references: [users.id],
  }),
}));

export const insertTenantPlatformCredentialSchema = createInsertSchema(tenantPlatformCredentials).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type TenantPlatformCredential = typeof tenantPlatformCredentials.$inferSelect;
export type InsertTenantPlatformCredential = z.infer<typeof insertTenantPlatformCredentialSchema>;

// ─── Global (platform-wide) social OAuth credentials ─────────────────────────
// Synozur owns ONE OAuth app per social platform (the Buffer/Hootsuite model):
// every tenant connects one-click from the Social Accounts page and never
// registers their own app. These credentials are managed by a Global Admin in
// the UI (Admin → Platform Credentials) and stored encrypted at rest — NOT in
// per-tenant rows and NOT in environment variables.
//
// Platforms:
//   - "twitter"  → X / Twitter OAuth 2.0 app (client_id, optional client_secret)
//   - "facebook" → Meta app; ALSO powers Instagram (Instagram rides on the same
//                  Meta app, so there is no separate "instagram" row — the
//                  Instagram publisher resolves the "facebook" credentials).
// LinkedIn is not stored here: it resolves from the existing shared Synozur app
// (LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET) and its own one-click flow.
export const GLOBAL_CREDENTIAL_PLATFORMS = [
  "twitter",
  "facebook",
] as const;
export type GlobalCredentialPlatform = (typeof GLOBAL_CREDENTIAL_PLATFORMS)[number];

export const globalPlatformCredentials = pgTable("global_platform_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  // Unique per platform — this is a singleton-per-platform table (no tenant).
  platform: text("platform").notNull().unique(),
  // Encrypted ciphertext blobs (same scheme as tenant_platform_credentials).
  encryptedClientId: text("encrypted_client_id").notNull(),
  encryptedClientSecret: text("encrypted_client_secret"),
  notes: text("notes"),
  // Safety switch. Posting scopes on Meta/X require platform app review, so
  // direct publishing stays OFF until the shared app is approved. A Global
  // Admin flips this on from the UI — no env var, no redeploy.
  directPublishEnabled: boolean("direct_publish_enabled").notNull().default(false),
  updatedBy: varchar("updated_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertGlobalPlatformCredentialSchema = createInsertSchema(globalPlatformCredentials).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type GlobalPlatformCredential = typeof globalPlatformCredentials.$inferSelect;
export type InsertGlobalPlatformCredential = z.infer<typeof insertGlobalPlatformCredentialSchema>;

// ─── Account Voice Profiles ──────────────────────────────────────────────────
// Per-social-account personalization layer. Drives AI rewrites and direct-
// composed posts so content reads in the right voice for each account
// (1st vs 3rd person, tone, hashtag/emoji policy, sample snippets, defaults
// for ICP persona and grounding-doc messaging frameworks).
//
// One row per social_account. The polymorphic `defaultFrameworkRefs` is an
// ordered list of references to messaging-framework-like sources:
//   - { kind: 'long_form', id }    → longFormRecommendations (type='messaging_framework')
//   - { kind: 'grounding', id }    → groundingDocuments where 'marketing_content' ∈ contexts
//   - { kind: 'global', id }       → globalGroundingDocuments (brand_voice/marketing_guidelines)
// We don't FK these because they span three tables; resolution + permission
// checks happen at read time.

export const VOICE_PERSON_OPTIONS = ["first", "third"] as const;
export type VoicePerson = (typeof VOICE_PERSON_OPTIONS)[number];

export const VOICE_AUTHOR_PERSPECTIVES = ["individual", "brand"] as const;
export type VoiceAuthorPerspective = (typeof VOICE_AUTHOR_PERSPECTIVES)[number];

export const VOICE_EMOJI_POLICIES = ["none", "sparing", "liberal"] as const;
export type VoiceEmojiPolicy = (typeof VOICE_EMOJI_POLICIES)[number];

export const VOICE_HASHTAG_POLICIES = ["none", "minimal", "standard", "heavy"] as const;
export type VoiceHashtagPolicy = (typeof VOICE_HASHTAG_POLICIES)[number];

export const VOICE_FRAMEWORK_REF_KINDS = ["long_form", "grounding", "global"] as const;
export type VoiceFrameworkRefKind = (typeof VOICE_FRAMEWORK_REF_KINDS)[number];

export interface VoiceFrameworkRef {
  kind: VoiceFrameworkRefKind;
  id: string;
}

// Tone vector: every dimension 0..1. Treated as guidance, not a hard control.
export interface VoiceToneAttributes {
  formal?: number;
  playful?: number;
  technical?: number;
  warm?: number;
  bold?: number;
}

// Few-shot exemplars the rewrite prompt shows the model.
export interface VoiceSampleSnippet {
  label?: string;
  content: string;
}

// Compact snapshot persisted onto generatedPosts at schedule/publish time so
// later edits to a profile don't retroactively change what shipped.
export interface VoiceProfileSnapshot {
  profileId: string;
  capturedAt: string; // ISO
  person: VoicePerson;
  authorPerspective: VoiceAuthorPerspective;
  toneAttributes?: VoiceToneAttributes | null;
  styleGuidance?: string | null;
  editorialApproach?: "auto" | "general" | "artist";
  editorialGuidance?: string | null;
  soundLikeMeInstructions?: string | null;
  forbiddenPhrases?: string[] | null;
  preferredPhrases?: string[] | null;
  emojiPolicy: VoiceEmojiPolicy;
  hashtagPolicy: VoiceHashtagPolicy;
  maxLength?: number | null;
  defaultPersonaId?: string | null;
  defaultFrameworkRefs?: VoiceFrameworkRef[] | null;
}

export const socialAccountVoiceProfiles = pgTable("social_account_voice_profiles", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  // Nullable for per-seller "personal" outbound voice profiles (sales outreach),
  // which have an ownerUserId instead. Postgres UNIQUE ignores NULLs, so the
  // one-profile-per-social-account guarantee still holds for real accounts.
  socialAccountId: varchar("social_account_id")
    .references(() => socialAccounts.id, { onDelete: "cascade" })
    .unique(),
  // Set for a seller's personal outbound voice (extracted from their Sent Items).
  ownerUserId: varchar("owner_user_id").references(() => users.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  // Voice fundamentals
  person: text("person").notNull().default("first"), // 'first' | 'third'
  authorPerspective: text("author_perspective").notNull().default("individual"), // 'individual' | 'brand'
  // Existing saved profiles remain explicit; new unsaved profiles can inherit.
  useBrandWritingPerspective: boolean("use_brand_writing_perspective").notNull().default(false),
  // Tone + style
  toneAttributes: jsonb("tone_attributes").$type<VoiceToneAttributes>(),
  styleGuidance: text("style_guidance"),
  editorialApproach: text("editorial_approach").$type<"auto" | "general" | "artist">().notNull().default("auto"),
  editorialGuidance: text("editorial_guidance"),
  soundLikeMeInstructions: text("sound_like_me_instructions"),
  forbiddenPhrases: text("forbidden_phrases").array(),
  preferredPhrases: text("preferred_phrases").array(),
  // Policies
  emojiPolicy: text("emoji_policy").notNull().default("sparing"),
  hashtagPolicy: text("hashtag_policy").notNull().default("standard"),
  maxLength: integer("max_length"),
  // Few-shot exemplars
  sampleSnippets: jsonb("sample_snippets").$type<VoiceSampleSnippet[]>().default([]),
  // Default targeting for rewrites (always optional at the call-site)
  defaultPersonaId: varchar("default_persona_id").references(() => personas.id, { onDelete: "set null" }),
  defaultFrameworkRefs: jsonb("default_framework_refs").$type<VoiceFrameworkRef[]>().default([]),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  // At most one personal (no social account) voice profile per seller. The
  // existing UNIQUE(social_account_id) ignores NULLs, so this partial index
  // enforces the "one personal voice per seller" guarantee.
  onePersonalVoicePerUser: uniqueIndex("voice_profiles_personal_owner_idx")
    .on(table.ownerUserId)
    .where(sql`social_account_id IS NULL AND owner_user_id IS NOT NULL`),
  // Mirrors the DB index created in migration 0016 (tenant-scoped profile lists).
  tenantIdx: index("social_account_voice_profiles_tenant_idx").on(table.tenantDomain),
}));

export const socialAccountVoiceProfilesRelations = relations(socialAccountVoiceProfiles, ({ one }) => ({
  socialAccount: one(socialAccounts, {
    fields: [socialAccountVoiceProfiles.socialAccountId],
    references: [socialAccounts.id],
  }),
  defaultPersona: one(personas, {
    fields: [socialAccountVoiceProfiles.defaultPersonaId],
    references: [personas.id],
  }),
  createdByUser: one(users, {
    fields: [socialAccountVoiceProfiles.createdBy],
    references: [users.id],
  }),
}));

export const insertSocialAccountVoiceProfileSchema = createInsertSchema(socialAccountVoiceProfiles, {
  editorialApproach: z.enum(["auto", "general", "artist"]).optional(),
}).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type SocialAccountVoiceProfile = typeof socialAccountVoiceProfiles.$inferSelect;
export type InsertSocialAccountVoiceProfile = z.infer<typeof insertSocialAccountVoiceProfileSchema>;

// Categories of globalGroundingDocuments that count as messaging-framework
// grounding sources for the voice/rewrite picker. Kept here so frontend and
// backend stay in sync.
export const MESSAGING_FRAMEWORK_GLOBAL_CATEGORIES = [
  "brand_voice",
  "marketing_guidelines",
] as const;

// Campaign types — the intent that anchors a campaign. Drives brief generation
// grounding and the recommended asset mix. Kept here so frontend and backend
// stay in sync. "event" campaigns subsume the conference-promotion flow.
// "product_release" campaigns anchor to a release date with a ramp-up window
// before it and an amplification window (≥30 days) after it.
export const CAMPAIGN_TYPES = ["theme", "event", "offering", "product_release"] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];

// Frozen "founding signals" snapshot captured onto a campaign at planning time:
// the news stories + intelligence action items that informed it. Mirrors the
// VoiceProfileSnapshot pattern (a snapshot, not FKs) so later briefing
// regeneration never changes what a campaign was founded on. Display-only, and
// surfaced to the copywriter as supporting facts it may cite.
export interface FoundingSignalNews {
  title: string;
  source: string;
  url: string;
  publishedAt: string; // ISO date, or "" when unknown (e.g. scanned headlines)
  description: string;
}
export interface FoundingSignalActionItem {
  title: string;
  description: string;
  urgency: string; // immediate | this_week | this_month | watch
  category?: string;
}
export interface FoundingSignals {
  capturedAt: string; // ISO timestamp of capture
  origin: "ideation" | "briefing"; // how the campaign was founded
  briefingAsOf?: string | null; // the intelligence briefing this drew from
  newsArticles: FoundingSignalNews[];
  actionItems: FoundingSignalActionItem[];
  ideaSignals?: string[]; // free-text signal citations from an adopted idea
}

// Campaigns — the orchestrating umbrella for a coordinated push: intent
// (theme/event/offering) + audience + timeline, under which content briefs,
// assets, emails, and social posts are produced and rolled up.
export const campaigns = pgTable("campaigns", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  description: text("description"),
  status: text("status").notNull().default("draft"), // draft, active, completed, archived, deleted
  // Intent: what kind of push this is. Anchors brief generation + asset mix.
  campaignType: text("campaign_type").notNull().default("theme"), // CampaignType
  // The strategic objective in the user's words (what we're promoting + why).
  objective: text("objective"),
  // The measurable goal (e.g. "200 webinar registrations").
  goal: text("goal"),
  // ICP personas this campaign targets (FK ids into personas; array, no cascade).
  audiencePersonaIds: text("audience_persona_ids").array(),
  startDate: timestamp("start_date"),
  endDate: timestamp("end_date"),
  numberOfDays: integer("number_of_days"),
  includeSaturday: boolean("include_saturday").notNull().default(false),
  includeSunday: boolean("include_sunday").notNull().default(false),
  productIds: text("product_ids").array(),
  alwaysHashtags: jsonb("always_hashtags").$type<string[]>().default([]),
  // Frozen news + intelligence action items that founded this campaign (see
  // FoundingSignals). Captured at creation; never mutated by later briefings.
  foundingSignals: jsonb("founding_signals").$type<FoundingSignals>(),
  // Interview answers captured when the campaign was created through the
  // content interview flow (themes, release windows, tempo, news items).
  interview: jsonb("interview").$type<CampaignInterview>(),
  thematicBrief: text("thematic_brief"),
  thematicUrl: text("thematic_url"),
  // When true, post generation uses ONLY the campaign brief/content as source
  // material — market positioning, competitive intelligence, and founding-signal
  // news are excluded from the AI prompt. Use for content-specific campaigns
  // (e.g. promoting a blog post) where broad GTM context would dilute the message.
  briefOnlyMode: boolean("brief_only_mode").notNull().default(false),
  rotationPlan: jsonb("rotation_plan").$type<RotationPlan>(),
  rotationRunToken: text("rotation_run_token"),
  rotationRunExpiresAt: timestamp("rotation_run_expires_at"),
  postGenerationJobId: varchar("post_generation_job_id").references(() => scheduledJobRuns.id, { onDelete: "set null" }),
  // Parent/child hierarchy: a mainline campaign can own child social campaigns.
  // NULL means standalone. On delete set null so archiving the parent does not
  // cascade-delete children.
  parentCampaignId: varchar("parent_campaign_id").references((): AnyPgColumn => campaigns.id, { onDelete: "set null" }),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketStatusIdx: index("campaigns_tenant_market_status_idx").on(table.tenantDomain, table.marketId, table.status),
}));

export const contentTopicTags = pgTable("content_topic_tags", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").notNull().references(() => markets.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
}, t => ({ scope: uniqueIndex("content_topic_tags_scope_idx").on(t.tenantDomain, t.marketId, t.normalizedName) }));

export interface CatalogImportRowData {
  title?: string; description?: string; content?: string; leadImageUrl?: string | null; imageWarning?: string;
}
export const catalogImports = pgTable("catalog_imports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").notNull().references(() => markets.id, { onDelete: "cascade" }),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
export const catalogImportRows = pgTable("catalog_import_rows", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  importId: varchar("import_id").notNull().references(() => catalogImports.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  canonicalUrl: text("canonical_url").notNull(),
  status: text("status").notNull().default("pending"),
  error: text("error"),
  data: jsonb("data").$type<CatalogImportRowData>(),
  assetId: varchar("asset_id").references(() => contentAssets.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => ({ url: uniqueIndex("catalog_import_rows_url_idx").on(t.importId, t.canonicalUrl) }));

export const campaignRotationSlots = pgTable("campaign_rotation_slots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  planId: text("plan_id").notNull(),
  date: text("date").notNull(),
  assetId: varchar("asset_id").notNull().references(() => contentAssets.id, { onDelete: "restrict" }),
  socialAccountId: varchar("social_account_id").notNull().references(() => socialAccounts.id, { onDelete: "restrict" }),
  scheduledAt: timestamp("scheduled_at").notNull(),
  status: text("status").notNull().default("pending"),
  postId: varchar("post_id").references((): AnyPgColumn => generatedPosts.id, { onDelete: "set null" }),
  error: text("error"),
}, t => ({ slot: uniqueIndex("campaign_rotation_slots_identity_idx").on(t.campaignId, t.planId, t.date, t.socialAccountId) }));

export const campaignsRelations = relations(campaigns, ({ one, many }) => ({
  createdByUser: one(users, {
    fields: [campaigns.createdBy],
    references: [users.id],
  }),
  parentCampaign: one(campaigns, {
    fields: [campaigns.parentCampaignId],
    references: [campaigns.id],
    relationName: "campaignChildren",
  }),
  childCampaigns: many(campaigns, { relationName: "campaignChildren" }),
  campaignAssets: many(campaignAssets),
  campaignSocialAccounts: many(campaignSocialAccounts),
  campaignSolutionAreas: many(campaignSolutionAreas),
  generatedPosts: many(generatedPosts),
}));

export const insertCampaignSchema = createInsertSchema(campaigns).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type Campaign = typeof campaigns.$inferSelect;
export type InsertCampaign = z.infer<typeof insertCampaignSchema>;

// Campaign ↔ Content Asset join (with optional overrides)
export const campaignAssets = pgTable("campaign_assets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  assetId: varchar("asset_id").notNull().references(() => contentAssets.id, { onDelete: "cascade" }),
  overrideTitle: text("override_title"), // Optional per-campaign title override
  overrideContent: text("override_content"), // Optional per-campaign content override
  sortOrder: integer("sort_order").notNull().default(0),
  addedAt: timestamp("added_at").notNull().defaultNow(),
});

export const campaignAssetsRelations = relations(campaignAssets, ({ one }) => ({
  campaign: one(campaigns, {
    fields: [campaignAssets.campaignId],
    references: [campaigns.id],
  }),
  asset: one(contentAssets, {
    fields: [campaignAssets.assetId],
    references: [contentAssets.id],
  }),
}));

export const insertCampaignAssetSchema = createInsertSchema(campaignAssets).omit({
  id: true, addedAt: true,
});
export type CampaignAsset = typeof campaignAssets.$inferSelect;
export type InsertCampaignAsset = z.infer<typeof insertCampaignAssetSchema>;

// Campaign ↔ Brand Asset (visual library) join
export const campaignBrandAssets = pgTable("campaign_brand_assets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  brandAssetId: varchar("brand_asset_id").notNull().references(() => brandAssets.id, { onDelete: "cascade" }),
  sortOrder: integer("sort_order").notNull().default(0),
  addedAt: timestamp("added_at").notNull().defaultNow(),
});

export const campaignBrandAssetsRelations = relations(campaignBrandAssets, ({ one }) => ({
  campaign: one(campaigns, {
    fields: [campaignBrandAssets.campaignId],
    references: [campaigns.id],
  }),
  brandAsset: one(brandAssets, {
    fields: [campaignBrandAssets.brandAssetId],
    references: [brandAssets.id],
  }),
}));

export const insertCampaignBrandAssetSchema = createInsertSchema(campaignBrandAssets).omit({
  id: true, addedAt: true,
});
export type CampaignBrandAsset = typeof campaignBrandAssets.$inferSelect;
export type InsertCampaignBrandAsset = z.infer<typeof insertCampaignBrandAssetSchema>;

// Campaign ↔ Social Account join
export const campaignSocialAccounts = pgTable("campaign_social_accounts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  socialAccountId: varchar("social_account_id").notNull().references(() => socialAccounts.id, { onDelete: "cascade" }),
  // Task #97: when true, approved+scheduled posts on this account auto-publish via SocialPublisher
  autoPublish: boolean("auto_publish").notNull().default(false),
  addedAt: timestamp("added_at").notNull().defaultNow(),
}, (t) => [
  unique("campaign_social_accounts_campaign_account_unique").on(t.campaignId, t.socialAccountId),
]);

export const campaignSocialAccountsRelations = relations(campaignSocialAccounts, ({ one }) => ({
  campaign: one(campaigns, {
    fields: [campaignSocialAccounts.campaignId],
    references: [campaigns.id],
  }),
  socialAccount: one(socialAccounts, {
    fields: [campaignSocialAccounts.socialAccountId],
    references: [socialAccounts.id],
  }),
}));

export const insertCampaignSocialAccountSchema = createInsertSchema(campaignSocialAccounts).omit({
  id: true, addedAt: true,
});
export type CampaignSocialAccount = typeof campaignSocialAccounts.$inferSelect;
export type InsertCampaignSocialAccount = z.infer<typeof insertCampaignSocialAccountSchema>;

// Campaign ↔ Solution Area join
export const campaignSolutionAreas = pgTable("campaign_solution_areas", {
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  solutionAreaId: varchar("solution_area_id").notNull().references(() => solutionAreas.id, { onDelete: "cascade" }),
}, (t) => ({
  pk: primaryKey({ columns: [t.campaignId, t.solutionAreaId] }),
}));

// Generated Posts — AI-generated social posts per campaign × social account
// campaignId is nullable: standalone composer posts have no campaign and
// auto-publish purely on schedule + status='approved'.
export const generatedPosts = pgTable("generated_posts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  socialAccountId: varchar("social_account_id").references(() => socialAccounts.id, { onDelete: "set null" }),
  tenantDomain: text("tenant_domain").notNull(),
  platform: text("platform").notNull(), // linkedin, twitter, instagram, facebook
  content: text("content").notNull(), // Generated post copy
  hashtags: jsonb("hashtags").$type<string[]>().default([]),
  imagePrompt: text("image_prompt"), // Suggested image generation prompt
  sourceUrl: text("source_url"),
  // FK back to the content asset this post was drafted from. Lets us
  // resolve the asset's lead image at CSV-export time even after manual
  // edits, and survive renames/URL changes that would break sourceUrl
  // lookups.
  sourceAssetId: varchar("source_asset_id").references(() => contentAssets.id, { onDelete: "set null" }),
  overrideImageUrl: text("override_image_url"),
  overrideBrandAssetId: varchar("override_brand_asset_id").references(() => brandAssets.id, { onDelete: "set null" }),
  variantGroup: text("variant_group"),
  // Multi-format repurposer: a single LinkedIn post vs. a 5-slide carousel.
  // postFormat distinguishes the two; carouselSlides holds the slide set (cover,
  // 3 body, close) with each slide's branded graphic URL once composited.
  postFormat: text("post_format"), // single | carousel
  carouselSlides: jsonb("carousel_slides").$type<CarouselSlide[]>(),
  repurposeMeta: jsonb("repurpose_meta").$type<RepurposeMeta>(),
  // Conference social promotion linkage (nullable: most posts aren't conference posts).
  // conferenceSessionId gives the 1:1 session→post relationship; conferenceImageId is
  // the matched graphic. postRole distinguishes anchor (overall presence) vs session posts.
  conferenceId: varchar("conference_id").references((): AnyPgColumn => conferences.id, { onDelete: "cascade" }),
  conferenceSessionId: varchar("conference_session_id").references((): AnyPgColumn => conferenceSessions.id, { onDelete: "cascade" }),
  conferenceImageId: varchar("conference_image_id").references((): AnyPgColumn => conferenceImages.id, { onDelete: "set null" }),
  postRole: text("post_role"), // anchor | session
  // Unified Marketing Calendar: optional theme (solution area) assignment.
  solutionAreaId: varchar("solution_area_id").references((): AnyPgColumn => solutionAreas.id, { onDelete: "set null" }),
  scheduledDate: timestamp("scheduled_date"),
  status: text("status").notNull().default("draft"), // draft, approved, exported, deleted, rejected, published, publish_failed
  editedContent: text("edited_content"), // User-edited version of the post
  // Saved per-draft writing perspective; NULL inherits account/brand defaults.
  writingPerspective: text("writing_perspective").$type<import("./writing-perspective").WritingPerspective>(),
  generationJobId: varchar("generation_job_id").references(() => scheduledJobRuns.id, { onDelete: "set null" }),
  // Task #97: direct social publishing
  publishedAt: timestamp("published_at"),
  publishedUrl: text("published_url"),
  publishError: text("publish_error"),
  publishAttemptCount: integer("publish_attempt_count").notNull().default(0),
  publishNextAttemptAt: timestamp("publish_next_attempt_at"),
  // Durable publish ownership. A provider call may begin only after an atomic
  // claim is stored. Expired claims are recovered to publish_failed for manual
  // review instead of being stolen and automatically reposted.
  publishClaimToken: varchar("publish_claim_token"),
  publishClaimOwner: text("publish_claim_owner"),
  publishClaimExpiresAt: timestamp("publish_claim_expires_at"),
  // Task #777: image pre-flight / publish-time image failures.
  // imageIssue holds a typed image error code (image_not_found /
  // image_forbidden / image_fetch_failed) when the post's image is known to
  // be broken; null = no known problem. Cleared on successful publish or a
  // passing pre-flight check. imageCheckedAt = last pre-flight verification.
  imageIssue: text("image_issue"),
  imageCheckedAt: timestamp("image_checked_at"),
  // Per-post delivery mode override. null = follow campaign autoPublish setting
  // (or standalone auto); "csv" = reserved for CSV export only — the
  // auto-publish worker will never touch this post even if autoPublish is on.
  deliveryMode: text("delivery_mode"),
  // Voice profile applied at schedule/publish time. Snapshot (not FK) so
  // later edits to the voice profile don't retroactively change history.
  voiceProfileSnapshot: jsonb("voice_profile_snapshot").$type<VoiceProfileSnapshot>(),
  // Audit trail of AI rewrites: [{ at, by, prompt, model, frameworkRefs }, ...]
  rewriteLineage: jsonb("rewrite_lineage").$type<Array<{
    at: string;
    by?: string | null;
    prompt?: string | null;
    model?: string | null;
    personaId?: string | null;
    frameworkRefs?: VoiceFrameworkRef[] | null;
  }>>().default([]),
  // Post-level link URL + label editors can attach for Facebook, LinkedIn, X.
  linkUrl: text("link_url"),
  linkLabel: text("link_label"),
  // Brief-origin traceability: the content brief that triggered this post run.
  sourceBriefId: varchar("source_brief_id").references((): AnyPgColumn => contentBriefs.id, { onDelete: "set null" }),
  // Naturalistic posting delay: when false (default) the worker may add a
  // random 0–600 s jitter before publishing. Set true to publish at the exact
  // scheduled time (e.g. news announcements, blog launch posts).
  exactSchedule: boolean("exact_schedule").notNull().default(false),
  // Set by the worker when jitter is applied. Post is held until this time.
  // Null = not yet jittered (or jitter disabled / exact_schedule = true).
  publishNotBefore: timestamp("publish_not_before"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantCampaignStatusIdx: index("generated_posts_tenant_campaign_status_idx").on(table.tenantDomain, table.campaignId, table.status),
  tenantScheduledStatusIdx: index("generated_posts_tenant_scheduled_status_idx").on(table.tenantDomain, table.scheduledDate, table.status),
}));

export const generatedPostsRelations = relations(generatedPosts, ({ one }) => ({
  campaign: one(campaigns, {
    fields: [generatedPosts.campaignId],
    references: [campaigns.id],
  }),
  socialAccount: one(socialAccounts, {
    fields: [generatedPosts.socialAccountId],
    references: [socialAccounts.id],
  }),
  sourceAsset: one(contentAssets, {
    fields: [generatedPosts.sourceAssetId],
    references: [contentAssets.id],
  }),
}));

export const insertGeneratedPostSchema = createInsertSchema(generatedPosts).omit({
  id: true, createdAt: true, updatedAt: true,
  // Saved only through the explicit draft writing-perspective route.
  writingPerspective: true,
});
export type GeneratedPost = typeof generatedPosts.$inferSelect;
export type InsertGeneratedPost = z.infer<typeof insertGeneratedPostSchema>;

// Generated Emails — AI-generated promotional emails per campaign
export const generatedEmails = pgTable("generated_emails", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  platform: text("platform").notNull().default("outlook"),
  tone: text("tone").notNull().default("professional"),
  callToAction: text("call_to_action"),
  recipientContext: text("recipient_context"),
  subject: text("subject").notNull(),
  previewText: text("preview_text"),
  htmlBody: text("html_body").notNull(),
  textBody: text("text_body"),
  subjectLineSuggestions: text("subject_line_suggestions").array(),
  coachingTips: text("coaching_tips").array(),
  label: text("label"),
  status: text("status").notNull().default("draft"), // draft, approved, sent
  // Unified Marketing Calendar: planned/scheduled date + theme/event assignment.
  scheduledAt: timestamp("scheduled_at"),
  solutionAreaId: varchar("solution_area_id").references((): AnyPgColumn => solutionAreas.id, { onDelete: "set null" }),
  conferenceId: varchar("conference_id").references((): AnyPgColumn => conferences.id, { onDelete: "set null" }),
  sentAt: timestamp("sent_at"),
  // Link to the HubSpot marketing email this was sent as (external send).
  // Stable key for a future metrics sync + one-click jump to HubSpot's report.
  hubspotEmailId: text("hubspot_email_id"),
  hubspotEmailUrl: text("hubspot_email_url"),
  // Explicit provenance flag: true only when a user marked this email as sent
  // outside Orbit (e.g. via HubSpot). Distinguishes external sends from other
  // status='sent' paths (SendGrid delivery, calendar handoff) so the Sends
  // history page can list external sends without duplicating direct sends.
  sentExternally: boolean("sent_externally").notNull().default(false),
  sourceAssetIds: text("source_asset_ids").array(),
  // Structured optional sections rendered server-side after the main message:
  // case study card, upcoming events, recent blog updates. `sections` stores
  // the user's selections; `sectionsHtml` is the deterministic rendered HTML
  // appended to htmlBody at send/export time.
  sections: jsonb("sections").$type<{
    caseStudyAssetId?: string | null;
    eventIds?: string[];
    blogAssetIds?: string[];
    // Ordered reusable content blocks (heading / gallery / featured items).
    blocks?: import("./email-blocks").EmailBlock[];
  }>(),
  sectionsHtml: text("sections_html"),
  // A/B test configuration
  abTestEnabled: boolean("ab_test_enabled").notNull().default(false),
  abTestSplit: integer("ab_test_split").notNull().default(20), // % of list each variant gets; remainder is holdback
  abWinnerMetric: text("ab_winner_metric"), // "open_rate" | "click_rate"
  abEvaluationHours: integer("ab_evaluation_hours").notNull().default(24),
  abWinnerVariantLabel: text("ab_winner_variant_label"), // "A" | "B" once declared
  abWinnerDeclaredAt: timestamp("ab_winner_declared_at"),
  // Per-email body font chosen in the composer. Stores the curated font value key
  // (e.g. "MetroNova", "AvenirNextLTPro", "Arial"). NULL = default Arial stack.
  fontFamily: text("font_family"),
  // Saved per-draft writing perspective; NULL inherits account/brand defaults.
  writingPerspective: text("writing_perspective").$type<import("./writing-perspective").WritingPerspective>(),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantCampaignIdx: index("generated_emails_tenant_campaign_idx").on(table.tenantDomain, table.campaignId, table.marketId),
  managementIdx: index("generated_emails_management_idx").on(table.tenantDomain, table.marketId, table.createdAt, table.id),
}));

// Named, reusable arrangements of email content blocks. Stores structure and
// asset selections only (never rendered HTML); scoped to tenant + market.
export const emailBlockTemplates = pgTable("email_block_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").notNull().references(() => markets.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  blocks: jsonb("blocks").$type<import("./email-blocks").EmailBlock[]>().notNull(),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  scopeNameIdx: uniqueIndex("email_block_templates_scope_name_idx").on(table.tenantDomain, table.marketId, table.name),
}));
export type EmailBlockTemplate = typeof emailBlockTemplates.$inferSelect;

export const generatedEmailsRelations = relations(generatedEmails, ({ one }) => ({
  campaign: one(campaigns, {
    fields: [generatedEmails.campaignId],
    references: [campaigns.id],
  }),
  market: one(markets, {
    fields: [generatedEmails.marketId],
    references: [markets.id],
  }),
  createdByUser: one(users, {
    fields: [generatedEmails.createdBy],
    references: [users.id],
  }),
}));

export const insertGeneratedEmailSchema = createInsertSchema(generatedEmails).omit({
  id: true, createdAt: true, updatedAt: true,
  // Saved only through the explicit draft writing-perspective route.
  writingPerspective: true,
});
export type GeneratedEmail = typeof generatedEmails.$inferSelect;
export type InsertGeneratedEmail = z.infer<typeof insertGeneratedEmailSchema>;
export type InsertScheduledJobRun = z.infer<typeof insertScheduledJobRunSchema>;

export const emailCampaignVariants = pgTable("email_campaign_variants", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  generatedEmailId: varchar("generated_email_id").notNull().references(() => generatedEmails.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  variantLabel: text("variant_label").notNull(), // 'B' (only B is stored; A = original email)
  subject: text("subject").notNull(),
  htmlBody: text("html_body").notNull().default(""),
  textBody: text("text_body"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantEmailIdx: index("email_campaign_variants_tenant_email_idx").on(table.tenantDomain, table.generatedEmailId),
}));
export const CONFERENCE_IMAGE_SOURCES = ["ai_generated", "template_composite", "uploaded", "logo_composite"] as const;
export type ConferenceImageSource = (typeof CONFERENCE_IMAGE_SOURCES)[number];

export const CONFERENCE_IMAGE_ROLES = ["anchor", "session"] as const;
export type ConferenceImageRole = (typeof CONFERENCE_IMAGE_ROLES)[number];

// Optional categorisation of a session. The subsystem is presented as "Event
// Promotion" in the UI (it's used for conferences, webinars, receptions, etc.).
export const CONFERENCE_SESSION_TYPES = ["BREAKOUT", "WORKSHOP", "KEYNOTE", "MEETUP"] as const;
export type ConferenceSessionType = (typeof CONFERENCE_SESSION_TYPES)[number];

// A session speaker. isStaff flags our own people (not all speakers are staff).
export interface ConferenceSpeaker {
  name: string;
  isStaff: boolean;
}

export const conferences = pgTable("conferences", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  // Optional parent campaign: an "event" campaign can own a conference, so its
  // promotion posts roll up into the campaign's master view. Forward-ref FK
  // because campaigns is declared later. NULL for standalone conferences.
  campaignId: varchar("campaign_id").references((): AnyPgColumn => campaigns.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  // Namespaced website origin + source ID; retained across title/URL changes.
  websiteEventId: text("website_event_id"),
  selectedImageIds: text("selected_image_ids").array(),
  description: text("description"),
  location: text("location"),
  website: text("website"),
  eventHashtag: text("event_hashtag"), // official conference hashtag, e.g. "#MSIgnite"
  // Conference dates (when the event runs)
  startDate: timestamp("start_date"),
  endDate: timestamp("end_date"),
  // Promotion window + cadence (the "time range" and "posts per day" the user configures)
  promoStartDate: timestamp("promo_start_date"),
  promoEndDate: timestamp("promo_end_date"),
  postsPerDay: integer("posts_per_day").notNull().default(2),
  includeSaturday: boolean("include_saturday").notNull().default(false),
  includeSunday: boolean("include_sunday").notNull().default(false),
  // Number of anchor (overall presence) posts: typically 1-2
  anchorPostCount: integer("anchor_post_count").notNull().default(2),
  // How many copy variations to generate per post (2-3)
  variantsPerPost: integer("variants_per_post").notNull().default(3),
  // Theming/context fed to AI copy + image generation
  thematicBrief: text("thematic_brief"),
  // Optional registration offer woven into copy, e.g. "Save $200 with registration code SYNOZUR200".
  discountStatement: text("discount_statement"),
  // Explicit confirmation of a booth; blank means copy must not claim one.
  boothDetails: text("booth_details"),
  presence: jsonb("presence").$type<EventPresence>(),
  alwaysHashtags: jsonb("always_hashtags").$type<string[]>().default([]),
  productIds: text("product_ids").array(),
  // Event media for hero image composition (logo_composite source)
  eventLogoFileUrl: text("event_logo_file_url"),  // uploaded event/conference logo
  eventLogoFileType: text("event_logo_file_type"),
  status: text("status").notNull().default("active"), // active, archived, deleted
  archivedAt: timestamp("archived_at"),
  postGenerationJobId: varchar("post_generation_job_id").references(() => scheduledJobRuns.id, { onDelete: "set null" }),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketStatusIdx: index("conferences_tenant_market_status_idx").on(table.tenantDomain, table.marketId, table.status, table.startDate),
}));

export const insertConferenceSchema = createInsertSchema(conferences).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type Conference = typeof conferences.$inferSelect;
export type InsertConference = z.infer<typeof insertConferenceSchema>;

// One row per delivered session. Each session gets a 1:1 matched graphic
// (conferenceImages.sessionId) and a dedicated post (generatedPosts.conferenceSessionId).
export const conferenceSessions = pgTable("conference_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  conferenceId: varchar("conference_id").notNull().references(() => conferences.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  title: text("title").notNull(),
  websiteSessionId: text("website_session_id"),
  // Legacy single-speaker display string, kept in sync with `speakers` (joined names).
  speaker: text("speaker"),
  // Structured multi-speaker list; each may be flagged as our own staff.
  speakers: jsonb("speakers").$type<ConferenceSpeaker[]>().default([]),
  // Optional: BREAKOUT | WORKSHOP | KEYNOTE | MEETUP
  sessionType: text("session_type"),
  track: text("track"),
  room: text("room"),
  sessionStart: timestamp("session_start"),
  sessionEnd: timestamp("session_end"),
  abstract: text("abstract"),
  url: text("url"),
  sortOrder: integer("sort_order").notNull().default(0),
  status: text("status").notNull().default("active"), // active, deleted
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantConferenceIdx: index("conference_sessions_tenant_conference_idx").on(table.tenantDomain, table.conferenceId, table.sessionStart),
}));

export const insertConferenceSessionSchema = createInsertSchema(conferenceSessions).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type ConferenceSession = typeof conferenceSessions.$inferSelect;
export type InsertConferenceSession = z.infer<typeof insertConferenceSessionSchema>;

// Location/background photos uploaded for a conference; used by the
// logo_composite hero-image compositor as background layers.
export const conferenceBackgrounds = pgTable("conference_backgrounds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  conferenceId: varchar("conference_id").notNull().references(() => conferences.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  brandAssetId: varchar("brand_asset_id").references(() => brandAssets.id, { onDelete: "restrict" }),
  name: text("name"),
  fileUrl: text("file_url").notNull(),
  fileType: text("file_type"),
  fileSize: integer("file_size"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantConferenceIdx: index("conference_backgrounds_tenant_conference_idx").on(table.tenantDomain, table.conferenceId),
  brandAssetIdx: index("conference_backgrounds_brand_asset_idx").on(table.brandAssetId),
}));

export const insertConferenceBackgroundSchema = createInsertSchema(conferenceBackgrounds).omit({
  id: true, createdAt: true,
});
export type ConferenceBackground = typeof conferenceBackgrounds.$inferSelect;
export type InsertConferenceBackground = z.infer<typeof insertConferenceBackgroundSchema>;

// Event-specific selections and render recipes. Completed files are canonical
// Visual Assets; these rows retain event/session roles and existing post links.
export const conferenceImages = pgTable("conference_images", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  conferenceId: varchar("conference_id").notNull().references(() => conferences.id, { onDelete: "cascade" }),
  sessionId: varchar("session_id").references(() => conferenceSessions.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  brandAssetId: varchar("brand_asset_id").references(() => brandAssets.id, { onDelete: "restrict" }),
  role: text("role").notNull().default("session"), // anchor | session
  source: text("source").notNull().default("ai_generated"), // ai_generated | template_composite | uploaded | logo_composite
  name: text("name"),
  imagePrompt: text("image_prompt"), // used for ai_generated and as overlay seed
  overlayHeadline: text("overlay_headline"),
  overlaySupportingText: text("overlay_supporting_text"),
  sourceImageId: varchar("source_image_id"),
  renderDirty: boolean("render_dirty").notNull().default(false),
  renderError: text("render_error"),
  renderRevision: integer("render_revision").notNull().default(0),
  artworkContext: text("artwork_context"),
  sourceRequired: boolean("source_required").notNull().default(false),
  templateAssetId: varchar("template_asset_id").references(() => brandAssets.id, { onDelete: "set null" }), // background for template_composite
  // For logo_composite: which background photo to use (null = brand-colour gradient)
  backgroundId: varchar("background_id").references(() => conferenceBackgrounds.id, { onDelete: "set null" }),
  fileUrl: text("file_url"), // object-storage path, e.g. /objects/...
  fileType: text("file_type"),
  fileSize: integer("file_size"),
  status: text("status").notNull().default("active"), // active, archived
  archivedAt: timestamp("archived_at"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  // Enforce 1:1 — at most one image per session.
  sessionUnique: uniqueIndex("conference_images_session_unique").on(t.sessionId),
  tenantConferenceRoleIdx: index("conference_images_tenant_conference_role_idx").on(t.tenantDomain, t.conferenceId, t.role),
  brandAssetIdx: index("conference_images_brand_asset_idx").on(t.brandAssetId),
}));

export const insertConferenceImageSchema = createInsertSchema(conferenceImages).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type ConferenceImage = typeof conferenceImages.$inferSelect;
export type InsertConferenceImage = z.infer<typeof insertConferenceImageSchema>;

export const conferencesRelations = relations(conferences, ({ one, many }) => ({
  createdByUser: one(users, {
    fields: [conferences.createdBy],
    references: [users.id],
  }),
  sessions: many(conferenceSessions),
  images: many(conferenceImages),
  backgrounds: many(conferenceBackgrounds),
  posts: many(generatedPosts),
}));

export const conferenceSessionsRelations = relations(conferenceSessions, ({ one, many }) => ({
  conference: one(conferences, {
    fields: [conferenceSessions.conferenceId],
    references: [conferences.id],
  }),
  images: many(conferenceImages),
}));

export const conferenceBackgroundsRelations = relations(conferenceBackgrounds, ({ one }) => ({
  conference: one(conferences, {
    fields: [conferenceBackgrounds.conferenceId],
    references: [conferences.id],
  }),
}));

export const conferenceImagesRelations = relations(conferenceImages, ({ one }) => ({
  conference: one(conferences, {
    fields: [conferenceImages.conferenceId],
    references: [conferences.id],
  }),
  session: one(conferenceSessions, {
    fields: [conferenceImages.sessionId],
    references: [conferenceSessions.id],
  }),
  templateAsset: one(brandAssets, {
    fields: [conferenceImages.templateAssetId],
    references: [brandAssets.id],
  }),
  background: one(conferenceBackgrounds, {
    fields: [conferenceImages.backgroundId],
    references: [conferenceBackgrounds.id],
  }),
}));

// Marketing Links — UTM-tagged short links with click tracking. Slug is
// globally unique so the redirect handler can resolve a slug to a destination
// without ambiguity, but ownership is enforced through tenantDomain on every
// CRUD/read path.
export const marketingLinks = pgTable("marketing_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  campaignId: varchar("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  slug: text("slug").notNull().unique(),
  destinationUrl: text("destination_url").notNull(),
  label: text("label"),
  utmSource: text("utm_source"),
  utmMedium: text("utm_medium"),
  utmCampaign: text("utm_campaign"),
  utmContent: text("utm_content"),
  utmTerm: text("utm_term"),
  clickCount: integer("click_count").notNull().default(0),
  lastClickedAt: timestamp("last_clicked_at"),
  status: text("status").notNull().default("active"), // active | archived
  source: text("source").notNull().default("manual"), // manual | post-wrap | email-wrap
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantCampaignStatusIdx: index("marketing_links_tenant_campaign_status_idx").on(table.tenantDomain, table.campaignId, table.status),
}));

export const marketingLinksRelations = relations(marketingLinks, ({ one, many }) => ({
  campaign: one(campaigns, {
    fields: [marketingLinks.campaignId],
    references: [campaigns.id],
  }),
  market: one(markets, {
    fields: [marketingLinks.marketId],
    references: [markets.id],
  }),
  clicks: many(marketingLinkClicks),
}));

export const insertMarketingLinkSchema = createInsertSchema(marketingLinks).omit({
  id: true, createdAt: true, updatedAt: true, clickCount: true, lastClickedAt: true,
});
export type MarketingLink = typeof marketingLinks.$inferSelect;
export type InsertMarketingLink = z.infer<typeof insertMarketingLinkSchema>;

// Marketing Link Clicks — append-only log of redirect events. Bots are flagged
// rather than dropped so analytics can be re-aggregated if filtering rules
// change. Raw IPs are never stored; instead we hash with a daily-rotating salt
// to provide rough uniqueness while preserving privacy.
export const marketingLinkClicks = pgTable("marketing_link_clicks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  linkId: varchar("link_id").notNull().references(() => marketingLinks.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  clickedAt: timestamp("clicked_at").notNull().defaultNow(),
  referrer: text("referrer"),
  userAgent: text("user_agent"),
  ipHash: text("ip_hash"),
  isBot: boolean("is_bot").notNull().default(false),
}, (table) => ({
  tenantLinkClickedIdx: index("marketing_link_clicks_tenant_link_clicked_idx").on(table.tenantDomain, table.linkId, table.clickedAt),
}));

export const marketingLinkClicksRelations = relations(marketingLinkClicks, ({ one }) => ({
  link: one(marketingLinks, {
    fields: [marketingLinkClicks.linkId],
    references: [marketingLinks.id],
  }),
}));

export type MarketingLinkClick = typeof marketingLinkClicks.$inferSelect;

export const supportTickets = pgTable("support_tickets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  ticketNumber: serial("ticket_number").notNull(),
  userId: varchar("user_id").notNull().references(() => users.id),
  tenantDomain: text("tenant_domain").notNull(),
  category: text("category").notNull().default("question"),
  priority: text("priority").notNull().default("medium"),
  status: text("status").notNull().default("open"),
  subject: text("subject").notNull(),
  description: text("description").notNull(),
  assignedTo: varchar("assigned_to").references(() => users.id),
  metadata: jsonb("metadata"),
  applicationSource: text("application_source").notNull().default("Orbit"),
  resolvedAt: timestamp("resolved_at"),
  resolvedBy: varchar("resolved_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantStatusCreatedIdx: index("support_tickets_tenant_status_created_idx").on(table.tenantDomain, table.status, table.createdAt),
}));

export const supportTicketReplies = pgTable("support_ticket_replies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  ticketId: varchar("ticket_id").notNull().references(() => supportTickets.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id),
  message: text("message").notNull(),
  isInternal: boolean("is_internal").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const supportTicketAttachments = pgTable("support_ticket_attachments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  ticketId: varchar("ticket_id").notNull().references(() => supportTickets.id, { onDelete: "cascade" }),
  replyId: varchar("reply_id").references(() => supportTicketReplies.id, { onDelete: "cascade" }),
  uploadedBy: varchar("uploaded_by").notNull().references(() => users.id),
  fileName: text("file_name").notNull(),
  fileSize: integer("file_size").notNull(),
  contentType: text("content_type").notNull(),
  objectPath: text("object_path").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const supportTicketsRelations = relations(supportTickets, ({ one, many }) => ({
  user: one(users, { fields: [supportTickets.userId], references: [users.id] }),
  assignedUser: one(users, { fields: [supportTickets.assignedTo], references: [users.id] }),
  replies: many(supportTicketReplies),
  attachments: many(supportTicketAttachments),
}));

export const supportTicketRepliesRelations = relations(supportTicketReplies, ({ one, many }) => ({
  ticket: one(supportTickets, { fields: [supportTicketReplies.ticketId], references: [supportTickets.id] }),
  user: one(users, { fields: [supportTicketReplies.userId], references: [users.id] }),
  attachments: many(supportTicketAttachments),
}));

export const supportTicketAttachmentsRelations = relations(supportTicketAttachments, ({ one }) => ({
  ticket: one(supportTickets, { fields: [supportTicketAttachments.ticketId], references: [supportTickets.id] }),
  reply: one(supportTicketReplies, { fields: [supportTicketAttachments.replyId], references: [supportTicketReplies.id] }),
  uploader: one(users, { fields: [supportTicketAttachments.uploadedBy], references: [users.id] }),
}));

export const insertSupportTicketSchema = createInsertSchema(supportTickets).omit({
  id: true, ticketNumber: true, createdAt: true, updatedAt: true,
});
export type SupportTicket = typeof supportTickets.$inferSelect;
export type InsertSupportTicket = z.infer<typeof insertSupportTicketSchema>;

export const insertSupportTicketReplySchema = createInsertSchema(supportTicketReplies).omit({
  id: true, createdAt: true,
});
export type SupportTicketReply = typeof supportTicketReplies.$inferSelect;
export type InsertSupportTicketReply = z.infer<typeof insertSupportTicketReplySchema>;

export const insertSupportTicketAttachmentSchema = createInsertSchema(supportTicketAttachments).omit({
  id: true, createdAt: true,
});
export type SupportTicketAttachment = typeof supportTicketAttachments.$inferSelect;
export type InsertSupportTicketAttachment = z.infer<typeof insertSupportTicketAttachmentSchema>;

export const TICKET_CATEGORIES = ["question", "bug", "feature_request", "feedback", "account", "billing", "other"] as const;
export const TICKET_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const TICKET_STATUSES = ["open", "in_progress", "waiting", "resolved", "closed"] as const;

// ═══════════════════════════════════════════════════════════════════════════
// Notification Centre
// Persistent in-app notifications for job completions, competitor changes,
// data freshness warnings, and other system events.
// ═══════════════════════════════════════════════════════════════════════════

export const notifications = pgTable("notifications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  type: text("type").notNull(), // "job_complete" | "job_failed" | "competitor_change" | "freshness_warning" | "trial"
  title: text("title").notNull(),
  message: text("message").notNull(),
  link: text("link"), // deep-link path, e.g. "/app/competitors/abc123"
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantUserCreatedIdx: index("notifications_tenant_user_created_idx").on(table.tenantDomain, table.userId, table.createdAt),
}));

export const insertNotificationSchema = createInsertSchema(notifications).omit({
  id: true,
  createdAt: true,
});

export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = z.infer<typeof insertNotificationSchema>;

// ═══════════════════════════════════════════════════════════════════════════
// Personas & ICP Builder
// Structured buyer personas for audience-specific AI content generation.
// ═══════════════════════════════════════════════════════════════════════════

export const personas = pgTable("personas", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  role: text("role"),
  industry: text("industry"),
  companySize: text("company_size"),
  painPoints: text("pain_points").array(),
  goals: text("goals").array(),
  objections: text("objections").array(),
  preferredChannels: text("preferred_channels").array(),
  notes: text("notes"),
  isIcp: boolean("is_icp").notNull().default(false),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("personas_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const personasRelations = relations(personas, ({ one }) => ({
  market: one(markets, {
    fields: [personas.marketId],
    references: [markets.id],
  }),
  createdByUser: one(users, {
    fields: [personas.createdBy],
    references: [users.id],
  }),
}));

export const insertPersonaSchema = createInsertSchema(personas).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type Persona = typeof personas.$inferSelect;
export type InsertPersona = z.infer<typeof insertPersonaSchema>;

// ═══════════════════════════════════════════════════════════════════════════
// Strategic Intelligence Stack — Task #543 (Segment Sizing & Needs Maps)
//
// Promotes qualitative personas into first-class, quantified market segments:
// TAM/SAM estimates (stored as low/mid/high ranges with a cited rationale and
// an optional user override), a 1–10 priority score, and a structured Needs
// Map. Additive to `personas` (soft-linked via personaId) so persona-grounded
// flows (brief-interview, editorial-calendar, sales outreach) are untouched.
//
// All rows are tenantDomain + marketId scoped, mirroring `personas`. Downstream
// flows read these tables regardless of whether a row was built by hand (#543)
// or produced by the Market Study Wizard (#547) — the wizard writes here too,
// so data origin is invisible to consumers (the output-compatibility rule).
// ═══════════════════════════════════════════════════════════════════════════

export const marketSegments = pgTable("market_segments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  // Provenance link: the persona this segment was seeded from (nullable — a
  // segment can be authored directly). Soft link so deleting a persona never
  // destroys the quantified segment built on top of it.
  personaId: varchar("persona_id").references(() => personas.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  description: text("description"),

  // ── Sizing ────────────────────────────────────────────────────────────────
  // Money is stored as whole units of `sizingCurrency` (default USD) in bigint
  // so multi-billion TAM figures never overflow int4. Each figure is an AI
  // estimate; the *UserOverride columns hold a manual correction without
  // clobbering the model's number (both retained for provenance).
  tamLow: bigint("tam_low", { mode: "number" }),
  tamMid: bigint("tam_mid", { mode: "number" }),
  tamHigh: bigint("tam_high", { mode: "number" }),
  samLow: bigint("sam_low", { mode: "number" }),
  samMid: bigint("sam_mid", { mode: "number" }),
  samHigh: bigint("sam_high", { mode: "number" }),
  tamUserOverride: bigint("tam_user_override", { mode: "number" }),
  samUserOverride: bigint("sam_user_override", { mode: "number" }),
  sizingCurrency: text("sizing_currency").notNull().default("USD"),
  sizingMethod: text("sizing_method"), // top_down | bottom_up | triangulated
  sizingConfidence: text("sizing_confidence"), // low | medium | high
  sizingRationale: text("sizing_rationale"), // cited narrative
  lastEstimatedAt: timestamp("last_estimated_at"),

  // ── Ranking ─────────────────────────────────────────────────────────────
  priorityScore: integer("priority_score"), // 1..10
  priorityScoreSource: text("priority_score_source"), // ai | user
  priorityRationale: text("priority_rationale"),

  // ── Needs Map + firmographics ───────────────────────────────────────────
  // needsMap: { pains[], triggers[], barriers[], buyingCriteria[] }
  needsMap: jsonb("needs_map").notNull().default({}),
  needsMapSource: text("needs_map_source"), // ai | user | mixed
  // firmographics: { industry, companySize, geography, ... } — drives bottom-up sizing
  firmographics: jsonb("firmographics").notNull().default({}),

  status: text("status").notNull().default("active"), // active | archived
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("market_segments_tenant_market_idx").on(table.tenantDomain, table.marketId),
  // Segments view ranks by priority within a market.
  priorityIdx: index("market_segments_priority_idx").on(table.tenantDomain, table.marketId, table.priorityScore.desc()),
  personaIdx: index("market_segments_persona_idx").on(table.personaId),
  // 1..10 priority guard (nullable until first estimate).
  priorityRange: check(
    "market_segments_priority_range",
    sql`${table.priorityScore} IS NULL OR (${table.priorityScore} >= 1 AND ${table.priorityScore} <= 10)`,
  ),
}));

export const marketSegmentsRelations = relations(marketSegments, ({ one }) => ({
  market: one(markets, { fields: [marketSegments.marketId], references: [markets.id] }),
  persona: one(personas, { fields: [marketSegments.personaId], references: [personas.id] }),
  createdByUser: one(users, { fields: [marketSegments.createdBy], references: [users.id] }),
}));

export const insertMarketSegmentSchema = createInsertSchema(marketSegments).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type MarketSegment = typeof marketSegments.$inferSelect;
export type InsertMarketSegment = z.infer<typeof insertMarketSegmentSchema>;

// Shared provenance store for every AI-derived market figure and narrative.
// Polymorphic by (scopeType, scopeId) so segment sizing (#543), needs maps,
// matrix cells (#544), and study runs (#547) all cite into one table — this is
// the data behind the Study "Source library" panel. Deliberately not a hard FK
// because it spans multiple parent tables; the writing service handles cleanup.
export const marketIntelligenceSources = pgTable("market_intelligence_sources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  scopeType: text("scope_type").notNull(), // segment_sizing | needs_map | matrix_cell | study
  scopeId: varchar("scope_id").notNull(), // id of the segment / cell / study cited
  usedForField: text("used_for_field"), // tam | sam | pains | ...
  url: text("url"),
  title: text("title"),
  publisher: text("publisher"),
  excerpt: text("excerpt"),
  retrievedAt: timestamp("retrieved_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  scopeIdx: index("market_intelligence_sources_scope_idx").on(table.tenantDomain, table.scopeType, table.scopeId),
  marketIdx: index("market_intelligence_sources_market_idx").on(table.tenantDomain, table.marketId),
}));

export const insertMarketIntelligenceSourceSchema = createInsertSchema(marketIntelligenceSources).omit({
  id: true, createdAt: true,
});
export type MarketIntelligenceSource = typeof marketIntelligenceSources.$inferSelect;
export type InsertMarketIntelligenceSource = z.infer<typeof insertMarketIntelligenceSourceSchema>;

// ═══════════════════════════════════════════════════════════════════════════
// GTM Opportunity Matrix — Task #544
//
// A ranked, combinatorial grid crossing market segments (#543) × buyer needs ×
// GTM channels. Each cell scores revenue potential and execution effort; ROI is
// derived and used to rank. Written by the same MarketModelProvider seam #543
// uses, so wizard (#547) and hand-built matrices are indistinguishable.
// tenantDomain + marketId scoped; cells cascade-delete with their segment.
// ═══════════════════════════════════════════════════════════════════════════

export const opportunityMatrixCells = pgTable(
  "opportunity_matrix_cells",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    tenantDomain: text("tenant_domain").notNull(),
    marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
    segmentId: varchar("segment_id")
      .notNull()
      .references(() => marketSegments.id, { onDelete: "cascade" }),
    // needKey is a stable slug of the need; needLabel is its display text.
    needKey: text("need_key").notNull(),
    needLabel: text("need_label").notNull(),
    channelKey: text("channel_key").notNull(),
    // 0..100 relative scores; roiScore is derived (see market-matrix-core.ts).
    revenuePotential: real("revenue_potential"),
    executionEffort: real("execution_effort"),
    roiScore: real("roi_score"),
    scoreRationale: text("score_rationale"),
    // 0..100 competitor presence in this segment×need×channel cell, assessed
    // from Research-area competitor intelligence (Task #749). Null = unassessed
    // (no competitors tracked or assessment failed) → whitespace falls back to
    // the top-ROI proxy for that cell.
    competitorPresence: real("competitor_presence"),
    presenceRationale: text("presence_rationale"),
    // High ROI + low competitor presence — computed across the batch.
    isWhitespace: boolean("is_whitespace").notNull().default(false),
    source: text("source").notNull().default("ai"), // ai | user
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    cellUnique: uniqueIndex("opportunity_matrix_cell_unique").on(
      table.segmentId,
      table.needKey,
      table.channelKey,
    ),
    rankIdx: index("opportunity_matrix_rank_idx").on(
      table.tenantDomain,
      table.marketId,
      table.roiScore.desc(),
    ),
    segmentIdx: index("opportunity_matrix_segment_idx").on(table.segmentId),
  }),
);

export const opportunityMatrixCellsRelations = relations(opportunityMatrixCells, ({ one }) => ({
  segment: one(marketSegments, {
    fields: [opportunityMatrixCells.segmentId],
    references: [marketSegments.id],
  }),
}));

export const insertOpportunityMatrixCellSchema = createInsertSchema(opportunityMatrixCells).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type OpportunityMatrixCell = typeof opportunityMatrixCells.$inferSelect;
export type InsertOpportunityMatrixCell = z.infer<typeof insertOpportunityMatrixCellSchema>;

// ═══════════════════════════════════════════════════════════════════════════
// Market Study Wizard — Task #547
//
// An end-to-end run that sequences #543 (segment modeling + sizing) and #544
// (opportunity matrix) into one workflow from a brief/URL. Output-compatible:
// the pipeline writes into market_segments / opportunity_matrix_cells /
// market_intelligence_sources like hand-built data — this row is the durable
// record + provenance of a run. Live stage detail is held in-memory by the
// orchestrator; `stages` mirrors it for the detail page and after restarts.
// ═══════════════════════════════════════════════════════════════════════════

export const marketStudies = pgTable(
  "market_studies",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    tenantDomain: text("tenant_domain").notNull(),
    marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
    inputType: text("input_type").notNull().default("brief"), // brief | url
    inputValue: text("input_value"),
    depth: text("depth").notNull().default("focus"), // explore | focus | dominate
    status: text("status").notNull().default("pending"), // pending | running | completed | failed
    currentStage: text("current_stage"),
    // StudyStage[] — { key, label, status, detail? }
    stages: jsonb("stages").notNull().default(sql`'[]'::jsonb`),
    executiveSummary: text("executive_summary"),
    // { segmentIds: string[], cellCount, sourceCount, whitespaceCount }
    resultRefs: jsonb("result_refs").notNull().default({}),
    error: text("error"),
    // Refresh lineage: a re-run points back at the study it refreshed.
    parentStudyId: varchar("parent_study_id").references((): AnyPgColumn => marketStudies.id, { onDelete: "set null" }),
    createdBy: varchar("created_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
  },
  (table) => ({
    tenantMarketIdx: index("market_studies_tenant_market_idx").on(
      table.tenantDomain,
      table.marketId,
      table.createdAt.desc(),
    ),
  }),
);

export const insertMarketStudySchema = createInsertSchema(marketStudies).omit({
  id: true, createdAt: true,
});
export type MarketStudy = typeof marketStudies.$inferSelect;
export type InsertMarketStudy = z.infer<typeof insertMarketStudySchema>;

// ═══════════════════════════════════════════════════════════════════════════
// Webhook integrations (Slack & Teams) — Task #71
// ═══════════════════════════════════════════════════════════════════════════

export const INTEGRATION_KINDS = ["slack", "teams"] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];

export const WEBHOOK_EVENT_CATEGORIES = [
  "competitor_change",
  "briefing_ready",
  "weekly_digest",
  "job_failed",
  "seo_movement",
  "competitor_tone_shift",
  "comment_mention",
  "action_item_assigned",
] as const;
export type WebhookEventCategory = (typeof WEBHOOK_EVENT_CATEGORIES)[number];

export const integrationConfigs = pgTable("integration_configs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  encryptedWebhookUrl: text("encrypted_webhook_url").notNull(),
  webhookHostHint: text("webhook_host_hint"),
  eventCategories: text("event_categories").array().notNull().default(sql`ARRAY[]::text[]`),
  enabled: boolean("enabled").notNull().default(true),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
  lastError: text("last_error"),
}, (table) => ({
  tenantDomainIdx: index("integration_configs_tenant_idx").on(table.tenantDomain),
}));

export const integrationConfigsRelations = relations(integrationConfigs, ({ one }) => ({
  createdByUser: one(users, {
    fields: [integrationConfigs.createdBy],
    references: [users.id],
  }),
}));

export const insertIntegrationConfigSchema = createInsertSchema(integrationConfigs).omit({
  id: true, createdAt: true, updatedAt: true, lastUsedAt: true, lastError: true,
});
export type IntegrationConfig = typeof integrationConfigs.$inferSelect;
export type InsertIntegrationConfig = z.infer<typeof insertIntegrationConfigSchema>;

// ═══════════════════════════════════════════════════════════════════════════
// HubSpot CRM connections (Task #100) — per-tenant OAuth
// ═══════════════════════════════════════════════════════════════════════════

// hint: Logic changed on both sides. Requires understanding intent of each change.
export const HUBSPOT_OAUTH_SCOPES = [
  "oauth",
  "crm.objects.companies.read",
  "crm.objects.companies.write",
  "crm.objects.deals.read",
  "crm.objects.contacts.read",
  "crm.objects.contacts.write",
  "crm.objects.owners.read",
  // Marketing-email sync (Phase 1+): write engagement to contact timelines and
  // read/write subscription (consent) state. Adding these forces already-
  // connected tenants to re-authorize before sync can run — see the
  // re-consent banner. `hasHubspotEmailScopes()` gates sync paths so the rest
  // of the integration keeps working until a tenant re-consents.
  "timeline",
  "communication_preferences.read",
  "communication_preferences.read_write",
  // CRM Lists API (v3): required to fetch contact lists and their members.
  // Connections created before this scope was added will need to re-authorize;
  // `hasHubspotListScopes()` gates the browse-by-list path gracefully.
  "crm.lists.read",
  "crm.lists.write",
  // marketing-email (Marketing Email API v3) is intentionally excluded from
  // this list. HubSpot restricts it to marketplace-approved apps — requesting
  // it blocks the OAuth consent screen for all other tenants. Stats are gated
  // by `hasHubspotMarketingEmailScopes()` and degrade gracefully when absent.
] as const;

// The subset of scopes required for the marketing-email sync layer. A
// connection authorized before these were added will be missing them; sync
// paths no-op until the tenant re-authorizes.
export const HUBSPOT_EMAIL_SYNC_SCOPES = [
  "communication_preferences.read",
  "communication_preferences.read_write",
  "timeline",
] as const;

// Scope required to read marketing email objects + statistics via the v3 API.
export const HUBSPOT_MARKETING_EMAIL_SCOPES = ["marketing-email"] as const;

// Per-tenant connection to the Synozur Insights website ("www") MCP server.
// Stores the MCP endpoint and an encrypted mcp.write key so Orbit can post
// blog drafts directly to the site. One row per tenant.
export const websiteConnections = pgTable("website_connections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull().unique(),
  endpoint: text("endpoint").notNull(),
  encryptedApiKey: text("encrypted_api_key").notNull(),
  defaultAuthorId: text("default_author_id"),
  enabled: boolean("enabled").notNull().default(true),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
  lastError: text("last_error"),
});
export type WebsiteConnection = typeof websiteConnections.$inferSelect;

export const hubspotConnections = pgTable("hubspot_connections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull().unique(), // one connection per tenant
  hubspotPortalId: text("hubspot_portal_id"), // HubSpot Hub ID
  hubspotPortalName: text("hubspot_portal_name"),
  encryptedAccessToken: text("encrypted_access_token").notNull(),
  encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  scopes: text("scopes").array().notNull().default(sql`ARRAY[]::text[]`),
  autoPushEnabled: boolean("auto_push_enabled").notNull().default(false),
  // Marketing-email sync (Phase 1). When a recipient has no matching HubSpot
  // contact, auto-create one so engagement/consent can be tracked. Defaults
  // on; admins can opt out (e.g. tenants that don't want Orbit creating CRM
  // contacts). Independent of whether the connection has the email-sync scopes.
  autoCreateHubspotContacts: boolean("auto_create_hubspot_contacts").notNull().default(true),
  // Marketing-email sync (Phase 3). The HubSpot subscription type id that
  // marketing email maps to (single default "Marketing" type in v1). When an
  // unsubscribe is synced back to HubSpot it opts the contact out of this
  // subscription. Null ⇒ write-back is skipped (local suppression still
  // applies; the pre-send consent pull keeps HubSpot authoritative).
  defaultSubscriptionId: text("default_subscription_id"),
  defaultOwnerId: text("default_owner_id"), // HubSpot owner ID for pushed Tasks
  // Prospect-aware marketing suppression. When a send would reach an active
  // sales prospect, the UI warns the operator. This setting controls the
  // pre-selected action: "warn" (let the operator decide) or "always_exclude"
  // (exclude active prospects without prompting, but still surface the count).
  activeProspectSuppressionDefault: text("active_prospect_suppression_default").notNull().default("warn"),
  connectedByUserId: varchar("connected_by_user_id").references(() => users.id, { onDelete: "set null" }),
  connectedAt: timestamp("connected_at").notNull().defaultNow(),
  lastSyncAt: timestamp("last_sync_at"),
  lastSyncError: text("last_sync_error"),
  lastSyncStats: jsonb("last_sync_stats"), // { matched, enriched, dealsAggregated, suggestedCount }
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertHubspotConnectionSchema = createInsertSchema(hubspotConnections).omit({
  id: true, createdAt: true, updatedAt: true, connectedAt: true,
});
export type HubspotConnection = typeof hubspotConnections.$inferSelect;
export type InsertHubspotConnection = z.infer<typeof insertHubspotConnectionSchema>;

// ═══════════════════════════════════════════════════════════════════════════
// SEO & Share-of-Voice Tracking
export const trackedKeywords = pgTable("tracked_keywords", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  keyword: text("keyword").notNull(),
  country: text("country").notNull().default("us"),
  locale: text("locale").notNull().default("en"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("tracked_keywords_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const trackedKeywordsRelations = relations(trackedKeywords, ({ one, many }) => ({
  market: one(markets, {
    fields: [trackedKeywords.marketId],
    references: [markets.id],
  }),
  createdByUser: one(users, {
    fields: [trackedKeywords.createdBy],
    references: [users.id],
  }),
  metrics: many(seoMetrics),
}));

export const insertTrackedKeywordSchema = createInsertSchema(trackedKeywords).omit({
  id: true, createdAt: true,
});
export type TrackedKeyword = typeof trackedKeywords.$inferSelect;
export type InsertTrackedKeyword = z.infer<typeof insertTrackedKeywordSchema>;

export const seoMetrics = pgTable("seo_metrics", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  keywordId: varchar("keyword_id").notNull().references(() => trackedKeywords.id, { onDelete: "cascade" }),
  entityType: text("entity_type").notNull(), // 'baseline' | 'competitor'
  entityId: varchar("entity_id"), // companyProfileId or competitorId; null only when the entity has been deleted
  entityName: text("entity_name").notNull(),
  entityDomain: text("entity_domain"),
  rank: integer("rank"),
  estimatedTraffic: integer("estimated_traffic").notNull().default(0),
  shareOfVoice: integer("share_of_voice").notNull().default(0),
  capturedAt: timestamp("captured_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("seo_metrics_tenant_market_idx").on(table.tenantDomain, table.marketId, table.capturedAt),
  keywordIdx: index("seo_metrics_keyword_idx").on(table.keywordId, table.capturedAt),
  entityIdx: index("seo_metrics_entity_idx").on(table.entityId, table.capturedAt),
}));

export const seoMetricsRelations = relations(seoMetrics, ({ one }) => ({
  keyword: one(trackedKeywords, {
    fields: [seoMetrics.keywordId],
    references: [trackedKeywords.id],
  }),
  market: one(markets, {
    fields: [seoMetrics.marketId],
    references: [markets.id],
  }),
}));

export const insertSeoMetricSchema = createInsertSchema(seoMetrics).omit({
  id: true, capturedAt: true,
});
export type SeoMetric = typeof seoMetrics.$inferSelect;
export type InsertSeoMetric = z.infer<typeof insertSeoMetricSchema>;

// ═══════════════════════════════════════════════════════════════════════════
// Direct social publishing & email campaign delivery — Task #97
// ═══════════════════════════════════════════════════════════════════════════

// Per-attempt log for SocialPublisher.publish() calls. We record every attempt
// (success or failure) so the UI can show "last 5 attempts" and operators can
// debug platform errors without grepping logs.
export const socialPublishAttempts = pgTable("social_publish_attempts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  postId: varchar("post_id").notNull().references(() => generatedPosts.id, { onDelete: "cascade" }),
  socialAccountId: varchar("social_account_id").references(() => socialAccounts.id, { onDelete: "set null" }),
  tenantDomain: text("tenant_domain").notNull(),
  platform: text("platform").notNull(),
  status: text("status").notNull(), // 'success' | 'error'
  publishedUrl: text("published_url"),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  responsePayload: jsonb("response_payload"),
  attemptedAt: timestamp("attempted_at").notNull().defaultNow(),
  attemptedBy: varchar("attempted_by").references(() => users.id, { onDelete: "set null" }),
}, (table) => ({
  tenantPostStatusIdx: index("social_publish_attempts_tenant_post_status_idx").on(table.tenantDomain, table.postId, table.status, table.attemptedAt),
}));

export const insertSocialPublishAttemptSchema = createInsertSchema(socialPublishAttempts).omit({
  id: true, attemptedAt: true,
});
export type SocialPublishAttempt = typeof socialPublishAttempts.$inferSelect;
export type InsertSocialPublishAttempt = z.infer<typeof insertSocialPublishAttemptSchema>;

// Email recipient lists — tenant-managed audiences for email campaigns.
// recipientCount is denormalized for fast UI rendering; it is recomputed
// whenever recipients are added/removed.
export const emailRecipientLists = pgTable("email_recipient_lists", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  description: text("description"),
  recipientCount: integer("recipient_count").notNull().default(0),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketIdx: index("email_recipient_lists_tenant_market_idx").on(table.tenantDomain, table.marketId),
}));

export const insertEmailRecipientListSchema = createInsertSchema(emailRecipientLists).omit({
  id: true, createdAt: true, updatedAt: true, recipientCount: true,
});
export type EmailRecipientList = typeof emailRecipientLists.$inferSelect;
export type InsertEmailRecipientList = z.infer<typeof insertEmailRecipientListSchema>;

export const emailRecipients = pgTable("email_recipients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  listId: varchar("list_id").notNull().references(() => emailRecipientLists.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  email: text("email").notNull(),
  name: text("name"),
  status: text("status").notNull().default("active"), // active | unsubscribed | bounced | manual_remove
  // HubSpot contact link (Phase 1 marketing-email sync). Durable cache of the
  // resolved CRM contact so we don't re-search HubSpot on every send. Stays
  // null until resolved, and also when no contact exists and auto-create is
  // off — in that case hsSyncStatus is set to 'skipped' (hubspotContactId is
  // never a sentinel string).
  hubspotContactId: text("hubspot_contact_id"),
  hsSyncStatus: text("hs_sync_status"), // null | pending | resolved | skipped | error
  hsLastSyncedAt: timestamp("hs_last_synced_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  listEmailUniq: index("email_recipients_list_email_uniq").on(table.listId, table.email),
  tenantListStatusIdx: index("email_recipients_tenant_list_status_idx").on(table.tenantDomain, table.listId, table.status),
}));

export const insertEmailRecipientSchema = createInsertSchema(emailRecipients).omit({
  id: true, createdAt: true,
});
export type EmailRecipient = typeof emailRecipients.$inferSelect;
export type InsertEmailRecipient = z.infer<typeof insertEmailRecipientSchema>;

// Tenant-scoped suppression list — any address here is excluded from sends
// regardless of which list it appears on. Sources: explicit unsubscribe (via
// /u/:token), SendGrid bounce/spam events, manual operator add.
export const emailSuppressions = pgTable("email_suppressions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  email: text("email").notNull(),
  reason: text("reason").notNull(), // 'unsubscribe' | 'bounce' | 'spam' | 'manual' | 'invalid'
  source: text("source"),           // free-form: 'public_unsub' | 'sendgrid_event' | 'admin_ui'
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantEmailUniq: index("email_suppressions_tenant_email_uniq").on(table.tenantDomain, table.email),
}));

export const insertEmailSuppressionSchema = createInsertSchema(emailSuppressions).omit({
  id: true, createdAt: true,
});
export type EmailSuppression = typeof emailSuppressions.$inferSelect;
export type InsertEmailSuppression = z.infer<typeof insertEmailSuppressionSchema>;

// Email subscription types — tenant-defined categories (e.g. "Newsletter",
// "Product Updates", "Event Invitations"). Contacts opt out per category.
// is_transactional marks types that are never suppressed by preferences
// (e.g. account receipts, security alerts).
export const emailSubscriptionTypes = pgTable("email_subscription_types", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  isTransactional: boolean("is_transactional").notNull().default(false),
  // When set, opt-out changes are propagated to HubSpot's communication
  // preferences API for this subscription type id.
  hubspotTypeId: text("hubspot_type_id"),
  isEnabled: boolean("is_enabled").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantNameUniq: uniqueIndex("email_subscription_types_tenant_name_uniq").on(table.tenantDomain, table.name),
}));

export const insertEmailSubscriptionTypeSchema = createInsertSchema(emailSubscriptionTypes).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type EmailSubscriptionType = typeof emailSubscriptionTypes.$inferSelect;
export type InsertEmailSubscriptionType = z.infer<typeof insertEmailSubscriptionTypeSchema>;

// Per-contact subscription preferences — tracks explicit opt-outs per type.
// Absent row = opted in by default (opt-out model).
// optedOutAt IS NULL on an existing row = contact explicitly opted back in.
export const emailSubscriptionPreferences = pgTable("email_subscription_preferences", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  email: text("email").notNull(),
  subscriptionTypeId: varchar("subscription_type_id").notNull()
    .references(() => emailSubscriptionTypes.id, { onDelete: "cascade" }),
  optedOutAt: timestamp("opted_out_at"), // null = opted in; set = opted out
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantEmailTypeUniq: uniqueIndex("email_sub_prefs_tenant_email_type_uniq")
    .on(table.tenantDomain, table.email, table.subscriptionTypeId),
}));

export const insertEmailSubscriptionPreferenceSchema = createInsertSchema(emailSubscriptionPreferences).omit({
  id: true, updatedAt: true,
});
export type EmailSubscriptionPreference = typeof emailSubscriptionPreferences.$inferSelect;
export type InsertEmailSubscriptionPreference = z.infer<typeof insertEmailSubscriptionPreferenceSchema>;

// Shared cross-system HubSpot contact ID cache. Keyed on (tenantDomain, email)
// with no FK to email_recipients (list-scoped) so both the sales-outreach
// path and the marketing-email path can upsert freely. Resolution priority:
//   1. prospects.hubspotContactId  (sales already looked this up)
//   2. hubspotContactIdCache        (this table — cross-system cache)
//   3. HubSpot search by email
//   4. auto-create (if enabled) → associates with company when possible
export const hubspotContactIdCache = pgTable("hubspot_contact_id_cache", {
  tenantDomain: text("tenant_domain").notNull(),
  email: text("email").notNull(),
  hubspotContactId: text("hubspot_contact_id").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.tenantDomain, table.email] }),
}));

export type HubspotContactIdCacheEntry = typeof hubspotContactIdCache.$inferSelect;

// Per-tenant verified sender identities used when dispatching email campaigns.
// Multiple identities may exist per tenant; exactly one can be marked default.
export const emailSenderIdentities = pgTable("email_sender_identities", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  name: text("name").notNull(),           // display name, e.g. "Synozur Marketing"
  email: text("email").notNull(),         // must be verified in SendGrid
  replyToEmail: text("reply_to_email"),   // optional reply-to override
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantDefaultIdx: index("email_sender_identities_tenant_default_idx").on(table.tenantDomain, table.isDefault),
}));
export const insertEmailSenderIdentitySchema = createInsertSchema(emailSenderIdentities).omit({ id: true, createdAt: true });
export type EmailSenderIdentity = typeof emailSenderIdentities.$inferSelect;
export type InsertEmailSenderIdentity = z.infer<typeof insertEmailSenderIdentitySchema>;

// One row per "Send" action — links a generatedEmail to the audience and
// records aggregate counters for the UI Sends tab.
export const emailSends = pgTable("email_sends", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  generatedEmailId: varchar("generated_email_id").notNull().references(() => generatedEmails.id, { onDelete: "cascade" }),
  listId: varchar("list_id").references(() => emailRecipientLists.id, { onDelete: "set null" }),
  // Keep the deployed legacy reference intact; IDs in the two audience tables
  // are not interchangeable. New materialised/static audiences use their own FK.
  segmentId: varchar("segment_id").references((): AnyPgColumn => marketingContactSegments.id, { onDelete: "set null" }),
  marketingSegmentId: varchar("marketing_segment_id").references((): AnyPgColumn => marketingSegments.id, { onDelete: "set null" }),
  testRecipient: text("test_recipient"), // when set, this was a "send to me" test send
  status: text("status").notNull().default("pending"), // pending | queued | sending | sent | failed | partial
  scheduledAt: timestamp("scheduled_at"), // when set, dispatch is deferred to the email-send worker
  // Per-send analytics toggles. The 1×1 open-tracking pixel is optional per
  // task spec — operators may want to disable it for privacy-conscious sends.
  // Click tracking is also togglable but defaults on so the link-redirect
  // wrapping continues to attribute conversions.
  trackOpens: boolean("track_opens").notNull().default(true),
  trackClicks: boolean("track_clicks").notNull().default(true),
  // When true, the server will suppress recipients who are active outreach
  // prospects (prospect status not 'replied' or 'dormant') before sending.
  excludeActiveProspects: boolean("exclude_active_prospects").notNull().default(false),
  recipientCount: integer("recipient_count").notNull().default(0),
  sentCount: integer("sent_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  bounceCount: integer("bounce_count").notNull().default(0),
  unsubscribeCount: integer("unsubscribe_count").notNull().default(0),
  spamCount: integer("spam_count").notNull().default(0),
  openCount: integer("open_count").notNull().default(0),
  clickCount: integer("click_count").notNull().default(0),
  deliveredCount: integer("delivered_count").notNull().default(0),
  senderIdentityId: varchar("sender_identity_id").references(() => emailSenderIdentities.id, { onDelete: "set null" }),
  // Empty array = no per-type filtering (falls back to global suppression only).
  subscriptionTypeIds: text("subscription_type_ids").array().notNull().default(sql`ARRAY[]::text[]`),
  // A/B test tracking
  abVariantLabel: text("ab_variant_label"), // "A" | "B" | null for non-A/B sends
  isAbHoldback: boolean("is_ab_holdback").notNull().default(false), // holdback cohort waiting for winner
  // Groups all three send rows from one dispatch (A + B + holdback) so winner
  // evaluation and holdback release are scoped to the correct test run.
  abTestRunId: text("ab_test_run_id"),
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantEmailStatusCreatedIdx: index("email_sends_tenant_email_status_created_idx").on(table.tenantDomain, table.generatedEmailId, table.status, table.createdAt),
}));

export const insertEmailSendSchema = createInsertSchema(emailSends).omit({
  id: true, createdAt: true,
});
export type EmailSend = typeof emailSends.$inferSelect;
export type InsertEmailSend = z.infer<typeof insertEmailSendSchema>;

// Per-recipient row for a send — used for unsubscribe-token lookup and to
// aggregate SendGrid event webhook callbacks (delivered/bounced/etc).
export const emailSendRecipients = pgTable("email_send_recipients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sendId: varchar("send_id").notNull().references(() => emailSends.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  email: text("email").notNull(),
  name: text("name"),
  unsubscribeToken: text("unsubscribe_token").notNull().unique(),
  status: text("status").notNull().default("queued"), // queued | sent | delivered | bounced | dropped | spam | unsubscribed | failed
  sgMessageId: text("sg_message_id"),
  errorMessage: text("error_message"),
  sentAt: timestamp("sent_at"),
  deliveredAt: timestamp("delivered_at"),
  bouncedAt: timestamp("bounced_at"),
  unsubscribedAt: timestamp("unsubscribed_at"),
  openedAt: timestamp("opened_at"),
  clickedAt: timestamp("clicked_at"),
  openCount: integer("open_count").notNull().default(0),
  clickCount: integer("click_count").notNull().default(0),
  // HubSpot sync state (Phase 1 marketing-email sync). hubspotContactId is the
  // resolved CRM contact this recipient maps to; hsSyncStatus tracks resolution
  // (and, in later phases, timeline-event push). Sync is best-effort and never
  // blocks the SendGrid send.
  hubspotContactId: text("hubspot_contact_id"),
  hsSyncStatus: text("hs_sync_status"), // null | pending | resolved | skipped | error
  hsLastEventSyncedAt: timestamp("hs_last_event_synced_at"),
  hsSyncError: text("hs_sync_error"),
  // Set when a recipient was intentionally suppressed before send (not a
  // bounce/unsubscribe). Values: "active_prospect" | "hubspot_optout" | others.
  suppressionReason: text("suppression_reason"),
}, (table) => ({
  sendEmailIdx: index("email_send_recipients_send_email_idx").on(table.sendId, table.email),
  tenantSendStatusIdx: index("email_send_recipients_tenant_send_status_idx").on(table.tenantDomain, table.sendId, table.status),
}));

export const insertEmailSendRecipientSchema = createInsertSchema(emailSendRecipients).omit({
  id: true,
});
export type EmailSendRecipient = typeof emailSendRecipients.$inferSelect;
export type InsertEmailSendRecipient = z.infer<typeof insertEmailSendRecipientSchema>;

// Marketing-delivery audit log — append-only record of who did what and when.
// Visible to admins; also useful for incident response and abuse triage.
export const hubspotConsentOutbox = pgTable("hubspot_consent_outbox", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  email: text("email").notNull(),
  scope: text("scope").notNull(),
  category: text("category").notNull().default(""),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  nextAttemptAt: timestamp("next_attempt_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  identity: uniqueIndex("hubspot_consent_outbox_identity").on(table.tenantDomain, table.email, table.scope, table.category),
}));

export const hubspotRolloutChecks = pgTable("hubspot_rollout_checks", {
  tenantDomain: text("tenant_domain").notNull(),
  key: text("key").notNull(),
  verified: boolean("verified").notNull().default(false),
  evidence: text("evidence"),
  verifiedAt: timestamp("verified_at"),
  verifiedBy: text("verified_by"),
}, table => ({
  identity: primaryKey({ columns: [table.tenantDomain, table.key] }),
}));

export const hubspotConsentEvidence = pgTable("hubspot_consent_evidence", {
  tenantDomain: text("tenant_domain").notNull(),
  email: text("email").notNull(),
  category: text("category").notNull(),
  subscriptionId: text("subscription_id").notNull(),
  state: text("state").notNull(),
  checkedAt: timestamp("checked_at").notNull().defaultNow(),
}, table => ({
  identity: primaryKey({ columns: [table.tenantDomain, table.email, table.category] }),
}));

export const marketingAuditLog = pgTable("marketing_audit_log", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id"),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(), // social_publish | social_oauth_connect | email_send | email_unsubscribe | email_bounce | rate_limited
  entityType: text("entity_type"),
  entityId: varchar("entity_id"),
  status: text("status").notNull().default("ok"), // ok | error | warning
  message: text("message"),
  details: jsonb("details"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantCreatedIdx: index("marketing_audit_log_tenant_created_idx").on(table.tenantDomain, table.createdAt),
}));

export const insertMarketingAuditLogSchema = createInsertSchema(marketingAuditLog).omit({
  id: true, createdAt: true,
});
export type MarketingAuditLog = typeof marketingAuditLog.$inferSelect;
export type InsertMarketingAuditLog = z.infer<typeof insertMarketingAuditLogSchema>;

// ═══════════════════════════════════════════════════════════════════════════
// OAuth 2.0 provider — Task #96 (Galaxy partner API)
// ═══════════════════════════════════════════════════════════════════════════

export const PARTNER_API_SCOPES = [
  "read:battlecards",
  "read:briefings",
  "read:personas",
  "read:roadmap",
  "read:content-library",
  "read:brand-library",
  "read:campaigns",
  "read:reports",
  "read:posts",
] as const;
export type PartnerApiScope = (typeof PARTNER_API_SCOPES)[number];

export const PARTNER_API_SCOPE_LABELS: Record<PartnerApiScope, string> = {
  "read:battlecards": "View your sales battlecards",
  "read:briefings": "View your intelligence briefings",
  "read:personas": "View your buyer personas",
  "read:roadmap": "View your product roadmap items",
  "read:content-library": "View your content library entries",
  "read:brand-library": "View your brand library assets",
  "read:campaigns": "View your marketing campaigns",
  "read:reports": "View your generated reports",
  "read:posts": "View your AI-generated social posts",
};

export const oauthClients = pgTable("oauth_clients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  logoUrl: text("logo_url"),
  contactEmail: text("contact_email"),
  redirectUris: text("redirect_uris").array().notNull(),
  allowedScopes: text("allowed_scopes").array().notNull(),
  clientSecretHash: text("client_secret_hash"),
  status: text("status").notNull().default("active"),
  createdBy: varchar("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const oauthAuthorizationCodes = pgTable("oauth_authorization_codes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  codeHash: text("code_hash").notNull().unique(),
  clientId: varchar("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id"),
  redirectUri: text("redirect_uri").notNull(),
  scopes: text("scopes").array().notNull(),
  codeChallenge: text("code_challenge").notNull(),
  codeChallengeMethod: text("code_challenge_method").notNull().default("S256"),
  expiresAt: timestamp("expires_at").notNull(),
  used: boolean("used").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantUserExpiresIdx: index("oauth_authorization_codes_tenant_user_expires_idx").on(table.tenantDomain, table.userId, table.expiresAt),
}));

export const oauthAccessTokens = pgTable("oauth_access_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tokenHash: text("token_hash").notNull().unique(),
  clientId: varchar("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id"),
  scopes: text("scopes").array().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  revokedAt: timestamp("revoked_at"),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantUserExpiresIdx: index("oauth_access_tokens_tenant_user_expires_idx").on(table.tenantDomain, table.userId, table.expiresAt),
}));

export const oauthRefreshTokens = pgTable("oauth_refresh_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tokenHash: text("token_hash").notNull().unique(),
  accessTokenId: varchar("access_token_id"),
  clientId: varchar("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id"),
  scopes: text("scopes").array().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  revokedAt: timestamp("revoked_at"),
  rotatedToId: varchar("rotated_to_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantUserExpiresIdx: index("oauth_refresh_tokens_tenant_user_expires_idx").on(table.tenantDomain, table.userId, table.expiresAt),
}));

export const oauthApiAudit = pgTable("oauth_api_audit", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tokenId: varchar("token_id"),
  clientId: varchar("client_id"),
  userId: varchar("user_id"),
  tenantDomain: text("tenant_domain"),
  route: text("route").notNull(),
  method: text("method").notNull(),
  status: integer("status").notNull(),
  scope: text("scope"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantIdx: index("oauth_api_audit_tenant_idx").on(table.tenantDomain, table.createdAt),
  clientIdx: index("oauth_api_audit_client_idx").on(table.clientId, table.createdAt),
}));

export const insertOauthClientSchema = createInsertSchema(oauthClients).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type OauthClient = typeof oauthClients.$inferSelect;
export type InsertOauthClient = z.infer<typeof insertOauthClientSchema>;
export type OauthAccessToken = typeof oauthAccessTokens.$inferSelect;
export type OauthRefreshToken = typeof oauthRefreshTokens.$inferSelect;
export type OauthAuthorizationCode = typeof oauthAuthorizationCodes.$inferSelect;
export type OauthApiAudit = typeof oauthApiAudit.$inferSelect;

// ─────────────────────────────────────────────────────────────────────────
// Task #101 — Outcome Metrics, Orbit Score & ROI
// ─────────────────────────────────────────────────────────────────────────

// GA4 (and future provider) connections per tenant/market. Tokens are stored
// AES-256-GCM encrypted via server/utils/encryption.ts.
export const analyticsConnections = pgTable("analytics_connections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  provider: text("provider").notNull().default("ga4"), // ga4 only for now
  propertyId: text("property_id"), // GA4 property id ("properties/123456")
  propertyName: text("property_name"),
  accessTokenEnc: text("access_token_enc"),
  refreshTokenEnc: text("refresh_token_enc"),
  tokenExpiresAt: timestamp("token_expires_at"),
  scope: text("scope"),
  status: text("status").notNull().default("connected"), // connected | error | suspended | disconnected
  lastError: text("last_error"),
  consecutiveErrors: integer("consecutive_errors").notNull().default(0),
  lastSyncAt: timestamp("last_sync_at"),
  connectedBy: varchar("connected_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketProviderIdx: index("analytics_connections_tenant_market_provider_idx").on(table.tenantDomain, table.marketId, table.provider, table.status),
}));

export const insertAnalyticsConnectionSchema = createInsertSchema(analyticsConnections).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type AnalyticsConnection = typeof analyticsConnections.$inferSelect;
export type InsertAnalyticsConnection = z.infer<typeof insertAnalyticsConnectionSchema>;

// Daily aggregated analytics keyed by (tenant, market, date, source/medium/campaign).
export const analyticsDaily = pgTable("analytics_daily", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  date: text("date").notNull(), // YYYY-MM-DD
  source: text("source").notNull().default("(direct)"),
  medium: text("medium").notNull().default("(none)"),
  campaign: text("campaign"),
  sessions: integer("sessions").notNull().default(0),
  users: integer("users").notNull().default(0),
  conversions: integer("conversions").notNull().default(0),
  revenue: integer("revenue").notNull().default(0), // cents
  // Joined Orbit-attributed metrics (from marketing_link_clicks)
  orbitClicks: integer("orbit_clicks").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketDateIdx: index("analytics_daily_tenant_market_date_idx").on(table.tenantDomain, table.marketId, table.date),
}));

export type AnalyticsDaily = typeof analyticsDaily.$inferSelect;

// Weekly Orbit Score (0-100) per tenant/market with components breakdown.
export const orbitScores = pgTable("orbit_scores", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  weekStart: text("week_start").notNull(), // ISO date of Monday
  score: integer("score").notNull(), // 0-100
  components: jsonb("components").notNull().$type<{
    sovTrend: number;
    publishRate: number;
    actionCompletion: number;
    socialEngagement: number;
    competitorFreshness: number;
    weights: Record<string, number>;
  }>(),
  businessType: text("business_type").notNull().default("b2b"),
  sicCode: text("sic_code"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tenantMarketWeekIdx: index("orbit_scores_tenant_market_week_idx").on(table.tenantDomain, table.marketId, table.weekStart),
}));

export type OrbitScore = typeof orbitScores.$inferSelect;

// Industry benchmark cohort (per-SIC), only published when sampleSize ≥ 5.
export const orbitScoreBenchmarks = pgTable("orbit_score_benchmarks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sicCode: text("sic_code").notNull(),
  weekStart: text("week_start").notNull(),
  p50: integer("p50").notNull(),
  p75: integer("p75").notNull(),
  sampleSize: integer("sample_size").notNull(),
  componentP50: jsonb("component_p50").$type<Record<string, number>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type OrbitScoreBenchmark = typeof orbitScoreBenchmarks.$inferSelect;


// ═══════════════════════════════════════════════════════════════════════════
// Collaboration — Task #103
// Threaded comments + @mentions, shared annotations on artifacts, action item
// assignments. Plan-gated by `collaboration` feature key.
// ═══════════════════════════════════════════════════════════════════════════

export const COLLAB_TARGET_KINDS = [
  "battlecard",
  "product_battlecard",
  "briefing",
  "gtm_plan",
  "messaging_framework",
  "competitor",
  "recommendation",
  "feature_recommendation",
  "gap",
  "annotation",
] as const;
export type CollabTargetKind = (typeof COLLAB_TARGET_KINDS)[number];

export const collaborationThreads = pgTable("collaboration_threads", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  targetKind: text("target_kind").notNull(),
  targetId: text("target_id").notNull(),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  targetIdx: index("collab_threads_target_idx").on(table.tenantDomain, table.targetKind, table.targetId),
}));

export const collaborationComments = pgTable("collaboration_comments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  threadId: varchar("thread_id").notNull().references(() => collaborationThreads.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  authorUserId: varchar("author_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  mentions: jsonb("mentions").notNull().default(sql`'[]'::jsonb`), // string[] of user ids
  editedAt: timestamp("edited_at"),
  deletedAt: timestamp("deleted_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  threadIdx: index("collab_comments_thread_idx").on(table.threadId, table.createdAt),
  tenantIdx: index("collab_comments_tenant_idx").on(table.tenantDomain, table.createdAt),
}));

export const annotations = pgTable("annotations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  targetKind: text("target_kind").notNull(),
  targetId: text("target_id").notNull(),
  fieldPath: text("field_path"), // optional dotted path for nested artifact fields
  rangeStart: integer("range_start"),
  rangeEnd: integer("range_end"),
  selectedText: text("selected_text"),
  threadId: varchar("thread_id").notNull().references(() => collaborationThreads.id, { onDelete: "cascade" }),
  createdByUserId: varchar("created_by_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  resolvedAt: timestamp("resolved_at"),
  resolvedByUserId: varchar("resolved_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  targetIdx: index("annotations_target_idx").on(table.tenantDomain, table.targetKind, table.targetId),
}));

export const insertCollaborationThreadSchema = createInsertSchema(collaborationThreads).omit({
  id: true, createdAt: true,
});
export const insertCollaborationCommentSchema = createInsertSchema(collaborationComments).omit({
  id: true, createdAt: true, editedAt: true, deletedAt: true,
});
export const insertAnnotationSchema = createInsertSchema(annotations).omit({
  id: true, createdAt: true, resolvedAt: true, resolvedByUserId: true,
});

export type CollaborationThread = typeof collaborationThreads.$inferSelect;
export type CollaborationComment = typeof collaborationComments.$inferSelect;
export type Annotation = typeof annotations.$inferSelect;
export type InsertCollaborationThread = z.infer<typeof insertCollaborationThreadSchema>;
export type InsertCollaborationComment = z.infer<typeof insertCollaborationCommentSchema>;
export type InsertAnnotation = z.infer<typeof insertAnnotationSchema>;

export { CURRENT_APP_VERSION, WHATS_NEW_HIGHLIGHTS, WHATS_NEW_SUMMARY } from "./release";

export const DEFAULT_CONTENT_CATEGORIES = [
  "Blog Post", "White Paper", "Case Study", "eBook", "Infographic",
  "Webinar", "Video", "Podcast", "Press Release", "Newsletter",
  "Product Brief", "Datasheet", "Landing Page", "Social Media Post",
];

export const DEFAULT_BRAND_ASSET_CATEGORIES = [
  "Logo", "Icon", "Hero Image", "Banner", "Social Media Graphic",
  "Product Screenshot", "Headshot", "Illustration", "Template", "Brand Kit",
];

export const CONTENT_SEASON_OPTIONS = [
  "Spring", "Summer", "Fall", "Winter", "Q1", "Q2", "Q3", "Q4",
  "Holiday", "Back to School", "Year End",
];

export const CONTENT_TOPIC_OPTIONS = [
  "Modern Workplace", "Digital Transformation", "Cloud", "Security",
  "AI & Machine Learning", "Collaboration", "Productivity", "Remote Work",
  "Sustainability", "Innovation", "Leadership", "Customer Success",
];

// ===== Manual Action Quotas (Task #99) =====
// Tracks each cost-driving manual action invocation for per-tenant monthly quota enforcement.
export const manualActionUsage = pgTable("manual_action_usage", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  userId: varchar("user_id"),
  action: text("action").notNull(),
  costTier: text("cost_tier").notNull().default("medium"),
  succeeded: boolean("succeeded"),
  occurredAt: timestamp("occurred_at").notNull().defaultNow(),
}, (table) => ({
  tenantActionMonthIdx: index("manual_action_usage_tenant_action_idx").on(
    table.tenantDomain,
    table.action,
    table.occurredAt,
  ),
}));

export const insertManualActionUsageSchema = createInsertSchema(manualActionUsage).omit({
  id: true,
  occurredAt: true,
});
export type InsertManualActionUsage = z.infer<typeof insertManualActionUsageSchema>;
export type ManualActionUsage = typeof manualActionUsage.$inferSelect;

// Admin-granted bonus quota for current-month rollover. Reset at month boundary.
export const manualActionBonuses = pgTable("manual_action_bonuses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  action: text("action").notNull(),
  delta: integer("delta").notNull().default(0),
  periodStart: timestamp("period_start").notNull(),
  reason: text("reason"),
  grantedBy: varchar("granted_by"),
  grantedAt: timestamp("granted_at").notNull().defaultNow(),
}, (table) => ({
  tenantActionPeriodIdx: index("manual_action_bonuses_tenant_action_period_idx").on(
    table.tenantDomain,
    table.action,
    table.periodStart,
  ),
}));

export const insertManualActionBonusSchema = createInsertSchema(manualActionBonuses).omit({
  id: true,
  grantedAt: true,
});
export type InsertManualActionBonus = z.infer<typeof insertManualActionBonusSchema>;
export type ManualActionBonus = typeof manualActionBonuses.$inferSelect;

// ────────────────────────────────────────────────────────────────────────────
// Sales Outreach Campaigns (Phase 0 — schema foundation)
//
// A goal-driven 1:1 outbound system: prospect -> score -> draft in the
// seller's voice -> sequence follow-ups -> manage, with a human approving
// every send in Outlook. Translates the Cowork sales-harness-bundle (where
// "the MD file is the prospect") into relational tables + a state machine.
// See docs/sales-outreach-campaign-plan.md.
// ────────────────────────────────────────────────────────────────────────────

/** The campaign brief captured by the onboarding interview wizard. */
export interface OutreachInterview {
  /** The outcome in the user's words ("book 10 discovery calls"). */
  goal?: string;
  /** Core message / offering this campaign is about. */
  message?: string;
  /** The concrete ask + its mechanism (scheduler link, event RSVP, resource). */
  callToAction?: string;
  /** Free-text notes captured across the wizard turns. */
  notes?: string;
  /** Raw question/answer pairs, for replay + regeneration grounding. */
  answers?: { question: string; answer: string }[];
}

/** Refinements that narrow prospecting (drives the HubSpot/LinkedIn query). */
export interface OutreachTargetingFilter {
  /** City / region — also used for event-proximity targeting. */
  geographies?: string[];
  industries?: string[];
  /** Company-size bands or segment labels (e.g. "mid-market"). */
  segments?: string[];
  /** Named-account allow-list (company names or domains). */
  namedAccounts?: string[];
  /** Free-text titles/roles to target ("PE CIOs", "IT directors"). */
  targetRoles?: string[];
}

export type OutreachGoalType = "meeting" | "event_invite" | "intro" | "nurture";
export type OutreachChannel = "email" | "linkedin";
export type OutreachCampaignStatus = "draft" | "active" | "paused" | "completed" | "archived" | "deleted";

// The campaign container — created via the §5.0 interview wizard.
export const outreachCampaigns = pgTable("outreach_campaigns", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  // What kind of campaign this is — selects the default cadence archetype.
  goalType: text("goal_type").notNull().default("meeting"), // OutreachGoalType
  // The goal in the user's words ("book 10 discovery calls for Polaris").
  salesGoal: text("sales_goal"),
  meetingBrief: jsonb("meeting_brief").$type<MeetingBrief>(),
  messagingBriefs: jsonb("messaging_briefs").$type<import("./outreach-context").SegmentBrief[]>(),
  // The captured interview brief (mirrors campaigns.interview).
  interview: jsonb("interview").$type<OutreachInterview>(),
  // The product/service this campaign is about (optional).
  productId: varchar("product_id").references((): AnyPgColumn => products.id, { onDelete: "set null" }),
  // ICP personas this campaign targets (FK ids into personas; array, no cascade).
  targetPersonaIds: text("target_persona_ids").array(),
  // Geography/industry/segment/named-account refinements (the prospecting filter).
  targetingFilter: jsonb("targeting_filter").$type<OutreachTargetingFilter>(),
  // Channels this campaign uses (email / linkedin).
  channels: text("channels").array(),
  // Optional event anchor — when set, event-invite cadences back-date from eventDate.
  conferenceId: varchar("conference_id").references((): AnyPgColumn => conferences.id, { onDelete: "set null" }),
  eventDate: timestamp("event_date"),
  // The cadence template that drives follow-up sequencing.
  cadenceTemplateId: varchar("cadence_template_id").references((): AnyPgColumn => cadenceTemplates.id, { onDelete: "set null" }),
  // The voice profile drafts are written in — the seller's PERSONAL profile.
  voiceProfileId: varchar("voice_profile_id").references((): AnyPgColumn => socialAccountVoiceProfiles.id, { onDelete: "set null" }),
  status: text("status").notNull().default("draft"), // OutreachCampaignStatus
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantIdx: index("outreach_campaigns_tenant_idx").on(table.tenantDomain),
  tenantStatusIdx: index("outreach_campaigns_tenant_status_idx").on(table.tenantDomain, table.status),
}));

export type CadenceArchetype = "meeting_drive" | "event_invite" | "nurture";
export type CadenceAnchor = "start_date" | "event_date";

// Reusable follow-up sequences. A template carries an archetype + an anchor
// (event-invite steps are back-dated from the campaign's eventDate).
export const cadenceTemplates = pgTable("cadence_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  name: text("name").notNull(),
  archetype: text("archetype").notNull().default("meeting_drive"), // CadenceArchetype
  anchor: text("anchor").notNull().default("start_date"), // CadenceAnchor
  // System-provided default templates are seeded per tenant and not deletable.
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantIdx: index("cadence_templates_tenant_idx").on(table.tenantDomain),
}));

export type CadenceStepPurpose = "intro" | "value" | "case_study" | "invite" | "breakup";

// Individual touches within a cadence template.
export const cadenceSteps = pgTable("cadence_steps", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  templateId: varchar("template_id").notNull().references(() => cadenceTemplates.id, { onDelete: "cascade" }),
  stepNumber: integer("step_number").notNull(),
  channel: text("channel").notNull().default("email"), // OutreachChannel
  // Days from the anchor. Negative offsets allowed when anchored to an event.
  dayOffset: integer("day_offset").notNull().default(0),
  businessHoursOnly: boolean("business_hours_only").notNull().default(true),
  purpose: text("purpose").notNull().default("intro"), // CadenceStepPurpose
  // Guidance fed to the composer for this step.
  templateHint: text("template_hint"),
  // Which attached campaign resource (if any) this step surfaces.
  resourceType: text("resource_type"), // OutreachResourceType
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  templateStepIdx: index("cadence_steps_template_step_idx").on(table.templateId, table.stepNumber),
}));

/** Per-signal contribution to a prospect's ICP score. */
export interface ProspectScoreBreakdown {
  signals: {
    key: string;
    label: string;
    weight: number;
    matched: boolean;
    note?: string;
    /**
     * True when the prospect has no data for this signal AND criteria exist to
     * match against. Distinguishes "unknown" (absent data) from "mismatch"
     * (data present but didn't match). Both count as 0 points but mean
     * different things for follow-up.
     */
    absent?: boolean;
  }[];
  total: number;
  /** Threshold the total was compared against. */
  threshold: number;
  /**
   * When the campaign targets multiple personas, the name/role of the persona
   * that produced the best score for this prospect.
   */
  matchedPersonaName?: string;
  /**
   * True when the prospect is at a consulting / systems-integrator / agency
   * firm — indicates a potential partner/channel opportunity rather than a
   * direct end-user buyer.
   */
  partnerFit?: boolean;
  /** Human-readable reason the partnerFit flag was set. */
  partnerFitNote?: string;
  /**
   * True when the role signal was awarded via semantic / synonym-map matching
   * after literal substring matching failed.
   */
  semanticRoleMatch?: boolean;
}

/** Raw research signals gathered about a prospect (sourced, never fabricated). */
export interface ProspectSignals {
  [key: string]: unknown;
  sources?: string[];
}

// The prospect state machine. Replaces the harness "MD file is the prospect".
export type ProspectStatus =
  | "new"
  | "researched"
  | "draft_pending_approval"
  | "sent"
  | "awaiting_reply"
  | "replied"
  | "cadence_step_due"
  | "dormant";

// Campaign membership row. Person identity (name, email, title, company,
// LinkedIn, HubSpot ids) lives on marketing_contacts — the single shared
// contact table. A "prospect" is a contact's participation in one outreach
// campaign: status, ICP score, dossier, cadence state.
export const prospects = pgTable("prospects", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => outreachCampaigns.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  marketId: varchar("market_id").references(() => markets.id, { onDelete: "set null" }),
  // The person this membership belongs to (single contact spine).
  contactId: varchar("contact_id").notNull().references((): AnyPgColumn => marketingContacts.id, { onDelete: "cascade" }),
  source: text("source").notNull().default("manual"), // hubspot | manual | linkedin | import
  classification: jsonb("classification").$type<import("./campaign-classification").CampaignClassification>(),
  messagingGroup: text("messaging_group"),
  removedAt: timestamp("removed_at"),
  familiarity: text("familiarity").$type<import("./outreach-context").ContactFamiliarity>().notNull().default("unknown"),
  // ICP qualification.
  icpScore: integer("icp_score"),
  scoreBreakdown: jsonb("score_breakdown").$type<ProspectScoreBreakdown>(),
  disqualifiedReason: text("disqualified_reason"),
  // The AI research summary (markdown) — the "dossier".
  researchDossier: text("research_dossier"),
  // The seller's own note on why they're reaching out to this person.
  // Authoritative sender-provided context for drafts in this campaign.
  sellerNote: text("seller_note"),
  meeting: jsonb("meeting").$type<MeetingContact>(),
  signals: jsonb("signals").$type<ProspectSignals>(),
  status: text("status").notNull().default("new"), // ProspectStatus
  // Seller who owns this prospect (drives whose mailbox/voice is used).
  ownerUserId: varchar("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  // When the next cadence action is due (computed by the cadence engine).
  nextActionAt: timestamp("next_action_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  campaignIdx: index("prospects_campaign_idx").on(table.campaignId),
  tenantStatusIdx: index("prospects_tenant_status_idx").on(table.tenantDomain, table.status),
  nextActionIdx: index("prospects_next_action_idx").on(table.nextActionAt),
  contactIdx: index("prospects_contact_idx").on(table.contactId),
  // One membership per contact per campaign — imports/manual adds upsert.
  campaignContactUniq: uniqueIndex("prospects_campaign_contact_uniq").on(table.campaignId, table.contactId),
}));

/** Compliance / AI-cliché scan result attached to a generated draft. */
export interface OutreachComplianceFlags {
  pass: boolean;
  flags: { kind: "cliche" | "banned_phrase" | "suppression" | "self_email" | "can_spam" | "collateral_link" | "writing"; detail: string }[];
  suggestedFixes?: string[];
}

export type OutreachTouchStatus =
  | "draft_pending_approval"
  | "approved"
  | "sent"
  | "skipped"
  | "bounced"
  | "replied";

// One generated draft / touch in a prospect's history.
export const externalOutreachActivities = pgTable("external_outreach_activities", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  contactId: varchar("contact_id").notNull().references((): AnyPgColumn => marketingContacts.id, { onDelete: "cascade" }),
  campaignId: varchar("campaign_id").references(() => outreachCampaigns.id, { onDelete: "set null" }),
  channel: text("channel").notNull(),
  direction: text("direction").notNull().default("outbound"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  sender: text("sender").notNull(),
  message: text("message").notNull(),
  outcome: text("outcome").notNull(),
  reply: text("reply").notNull().default(""),
  followUpAt: timestamp("follow_up_at", { withTimezone: true }),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [index("external_outreach_contact_idx").on(table.tenantDomain, table.contactId, table.occurredAt)]);

export const outreachTouches = pgTable("outreach_touches", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  prospectId: varchar("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }),
  campaignId: varchar("campaign_id").notNull().references(() => outreachCampaigns.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  meetingContext: jsonb("meeting_context").$type<MeetingDraftContext>(),
  outreachContext: jsonb("outreach_context").$type<import("./outreach-context").OutreachContextSnapshot>(),
  channel: text("channel").notNull().default("email"), // OutreachChannel
  // LinkedIn message shape (null for email): connect_request | direct_message.
  // Drives the char limit and which deep link / paste flow the seller gets.
  linkedinFormat: text("linkedin_format"), // LinkedInFormat | null
  // Draft intent: outreach (an ask) vs engagement (warm, no hard ask).
  intent: text("intent"), // OutreachIntent | null
  stepNumber: integer("step_number").notNull().default(1),
  subject: text("subject"),
  body: text("body"),
  status: text("status").notNull().default("draft_pending_approval"), // OutreachTouchStatus
  // Graph message id of the draft created in the seller's Outlook.
  outlookDraftId: text("outlook_draft_id"),
  // LinkedIn thread / conversation reference (via the LinkedIn provider).
  linkedinThreadRef: text("linkedin_thread_ref"),
  complianceFlags: jsonb("compliance_flags").$type<OutreachComplianceFlags>(),
  voiceProfileId: varchar("voice_profile_id").references((): AnyPgColumn => socialAccountVoiceProfiles.id, { onDelete: "set null" }),
  // The collateral-pack item this draft features (null = none).
  resourceId: varchar("resource_id").references((): AnyPgColumn => outreachCampaignResources.id, { onDelete: "set null" }),
  generatedAt: timestamp("generated_at").notNull().defaultNow(),
  approvedBy: varchar("approved_by").references(() => users.id, { onDelete: "set null" }),
  sentAt: timestamp("sent_at"),
  // The batch this draft was written in, from one base message (null = single draft).
  batchId: varchar("batch_id").references((): AnyPgColumn => outreachBatches.id, { onDelete: "set null" }),
}, (table) => ({
  prospectIdx: index("outreach_touches_prospect_idx").on(table.prospectId),
  batchIdx: index("outreach_touches_batch_idx").on(table.batchId),
  campaignStatusIdx: index("outreach_touches_campaign_status_idx").on(table.campaignId, table.status),
  tenantCampaignStatusIdx: index("outreach_touches_tenant_campaign_status_idx").on(table.tenantDomain, table.campaignId, table.status),
}));

// One base message adapted for several people in a campaign. Each person's
// version is an ordinary pending draft (outreach_touches.batch_id); nothing is
// approved or sent by the batch itself.
export type OutreachBatchItemStatus = "queued" | "drafting" | "drafted" | "failed" | "skipped";
export interface OutreachBatchItem {
  prospectId: string;
  name: string;
  status: OutreachBatchItemStatus;
  /** The context snapshot the seller confirmed for this person, if any. */
  contextFingerprint?: string | null;
  touchId?: string | null;
  /** Why the person wasn't drafted; for the seller only, never a recipient draft. */
  error?: string | null;
  code?: string | null;
}
export const outreachBatches = pgTable("outreach_batches", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  campaignId: varchar("campaign_id").notNull().references(() => outreachCampaigns.id, { onDelete: "cascade" }),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "set null" }),
  channel: text("channel").notNull().default("email"), // OutreachChannel
  linkedinFormat: text("linkedin_format"), // LinkedInFormat | null
  intent: text("intent"), // OutreachIntent | null
  baseSubject: text("base_subject"),
  baseBody: text("base_body").notNull(),
  // Optional seller direction on how much and what to personalize.
  guidance: text("guidance"),
  items: jsonb("items").$type<OutreachBatchItem[]>().notNull().default(sql`'[]'::jsonb`),
  status: text("status").notNull().default("running"), // running | completed
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
}, (table) => ({
  tenantCampaignIdx: index("outreach_batches_tenant_campaign_idx").on(table.tenantDomain, table.campaignId, table.createdAt),
}));
export type OutreachBatch = typeof outreachBatches.$inferSelect;

export type OutreachResourceType = "product_info" | "scheduler" | "event_details" | "case_study" | "other";

// Digital assets attached to a campaign, injected at the right cadence step.
export const outreachCampaignResources = pgTable("outreach_campaign_resources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => outreachCampaigns.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  resourceType: text("resource_type").notNull().default("other"), // OutreachResourceType
  label: text("label"),
  // Either an inventory asset or a trackable link (or both).
  contentAssetId: varchar("content_asset_id").references((): AnyPgColumn => contentAssets.id, { onDelete: "set null" }),
  marketingLinkId: varchar("marketing_link_id").references((): AnyPgColumn => marketingLinks.id, { onDelete: "set null" }),
  // Which cadence step surfaces this resource (null = composer decides).
  injectAtStep: integer("inject_at_step"),
  // What the asset says, in points drafts may draw on (seller-editable).
  keyPoints: text("key_points").array(),
  // Pack order: unpinned items are featured one per step in this order.
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  campaignIdx: index("outreach_campaign_resources_campaign_idx").on(table.campaignId),
  tenantCampaignIdx: index("outreach_campaign_resources_tenant_campaign_idx").on(table.tenantDomain, table.campaignId),
  // One pack entry per asset per campaign.
  campaignAssetUniq: uniqueIndex("outreach_campaign_resources_campaign_asset_uniq").on(table.campaignId, table.contentAssetId),
}));

// A person's own link to a collateral-pack asset. Opening it redirects to the
// asset (or streams an uploaded file through Orbit) and counts the open.
export const outreachAssetLinks = pgTable("outreach_asset_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  // Unguessable public token (the only credential for /d/:token).
  token: text("token").notNull(),
  tenantDomain: text("tenant_domain").notNull(),
  campaignId: varchar("campaign_id").notNull().references(() => outreachCampaigns.id, { onDelete: "cascade" }),
  prospectId: varchar("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }),
  // The pack item; cleared if it leaves the pack (the link keeps working).
  resourceId: varchar("resource_id").references((): AnyPgColumn => outreachCampaignResources.id, { onDelete: "set null" }),
  contentAssetId: varchar("content_asset_id").references((): AnyPgColumn => contentAssets.id, { onDelete: "set null" }),
  openCount: integer("open_count").notNull().default(0),
  firstOpenedAt: timestamp("first_opened_at"),
  lastOpenedAt: timestamp("last_opened_at"),
  // When an open last went on the contact timeline (at most daily per link).
  lastTimelineAt: timestamp("last_timeline_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  tokenUniq: uniqueIndex("outreach_asset_links_token_uniq").on(table.token),
  prospectResourceUniq: uniqueIndex("outreach_asset_links_prospect_resource_uniq").on(table.prospectId, table.resourceId),
  campaignIdx: index("outreach_asset_links_campaign_idx").on(table.campaignId),
}));
export type OutreachAssetLink = typeof outreachAssetLinks.$inferSelect;

// Per-tenant circuit breakers + caps (§5.6). Defaults ship conservative.
export const outreachSettings = pgTable("outreach_settings", {
  tenantDomain: text("tenant_domain").primaryKey(),
  // Global kill switch — when true, all outreach is halted.
  globalPause: boolean("global_pause").notNull().default(false),
  // Master breaker: hard ceiling on total approvals/sends per day.
  masterDailyCap: integer("master_daily_cap").notNull().default(100),
  // Per-channel daily/weekly caps. LinkedIn ships far stricter than email.
  emailDailyCap: integer("email_daily_cap").notNull().default(50),
  emailWeeklyCap: integer("email_weekly_cap").notNull().default(200),
  linkedinDailyCap: integer("linkedin_daily_cap").notNull().default(15),
  linkedinWeeklyCap: integer("linkedin_weekly_cap").notNull().default(50),
  // No more than N touches into one company's domain per week.
  weeklyPerDomainCap: integer("weekly_per_domain_cap").notNull().default(3),
  // Campaigns auto-pause if reply rate falls below this floor (0–1). 0 = off.
  minReplyRateFloor: real("min_reply_rate_floor").notNull().default(0),
  defaultVoiceProfileId: varchar("default_voice_profile_id").references((): AnyPgColumn => socialAccountVoiceProfiles.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Append-only ledger of every send/approval — the authoritative source the
// circuit breakers count against (never in-memory counters alone).
export const outreachSendLedger = pgTable("outreach_send_ledger", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  touchId: varchar("touch_id").references(() => outreachTouches.id, { onDelete: "set null" }),
  channel: text("channel").notNull(), // OutreachChannel
  // Recipient domain — for the per-domain weekly cap.
  recipientDomain: text("recipient_domain"),
  ownerUserId: varchar("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  occurredAt: timestamp("occurred_at").notNull().defaultNow(),
}, (table) => ({
  tenantChannelTimeIdx: index("outreach_send_ledger_tenant_channel_time_idx").on(table.tenantDomain, table.channel, table.occurredAt),
  tenantDomainTimeIdx: index("outreach_send_ledger_domain_time_idx").on(table.tenantDomain, table.recipientDomain, table.occurredAt),
}));

// ── Relations ───────────────────────────────────────────────────────────────
export const outreachCampaignsRelations = relations(outreachCampaigns, ({ one, many }) => ({
  product: one(products, { fields: [outreachCampaigns.productId], references: [products.id] }),
  conference: one(conferences, { fields: [outreachCampaigns.conferenceId], references: [conferences.id] }),
  prospects: many(prospects),
  resources: many(outreachCampaignResources),
  touches: many(outreachTouches),
}));

export const cadenceTemplatesRelations = relations(cadenceTemplates, ({ many }) => ({
  steps: many(cadenceSteps),
}));

export const cadenceStepsRelations = relations(cadenceSteps, ({ one }) => ({
  template: one(cadenceTemplates, { fields: [cadenceSteps.templateId], references: [cadenceTemplates.id] }),
}));

// NOTE: prospects.contactId → marketingContacts relation is declared after the
// marketingContacts table definition below (tables must precede relations).

export const outreachTouchesRelations = relations(outreachTouches, ({ one }) => ({
  prospect: one(prospects, { fields: [outreachTouches.prospectId], references: [prospects.id] }),
  campaign: one(outreachCampaigns, { fields: [outreachTouches.campaignId], references: [outreachCampaigns.id] }),
}));

export const outreachCampaignResourcesRelations = relations(outreachCampaignResources, ({ one }) => ({
  campaign: one(outreachCampaigns, { fields: [outreachCampaignResources.campaignId], references: [outreachCampaigns.id] }),
}));

// ── Insert schemas + types ──────────────────────────────────────────────────
export const insertOutreachCampaignSchema = createInsertSchema(outreachCampaigns).omit({ id: true, createdAt: true, updatedAt: true });
export type OutreachCampaign = typeof outreachCampaigns.$inferSelect;
export type InsertOutreachCampaign = z.infer<typeof insertOutreachCampaignSchema>;

export const insertCadenceTemplateSchema = createInsertSchema(cadenceTemplates).omit({ id: true, createdAt: true, updatedAt: true });
export type CadenceTemplate = typeof cadenceTemplates.$inferSelect;
export type InsertCadenceTemplate = z.infer<typeof insertCadenceTemplateSchema>;

export const insertCadenceStepSchema = createInsertSchema(cadenceSteps).omit({ id: true, createdAt: true });
export type CadenceStep = typeof cadenceSteps.$inferSelect;
export type InsertCadenceStep = z.infer<typeof insertCadenceStepSchema>;

export const insertProspectSchema = createInsertSchema(prospects).omit({ id: true, createdAt: true, updatedAt: true });
export type Prospect = typeof prospects.$inferSelect;
export type InsertProspect = z.infer<typeof insertProspectSchema>;

/**
 * Membership row flattened with its contact's person fields — the shape the
 * outreach API and UI render (identical to the pre-consolidation prospect
 * shape, plus contactId). Person fields are owned by marketing_contacts.
 */
export type ProspectWithContact = Prospect & {
  messagingGroupAutomatic?: boolean;
  name: string;
  /** The contact's own name parts, so editors can show the same First/Last
   *  fields Marketing uses instead of re-splitting the display name. */
  firstName?: string | null;
  lastName?: string | null;
  title: string | null;
  companyName: string | null;
  email: string | null;
  linkedinUrl: string | null;
  hubspotContactId: string | null;
  hubspotCompanyId: string | null;
};

export const insertOutreachTouchSchema = createInsertSchema(outreachTouches).omit({ id: true, generatedAt: true });
export type OutreachTouch = typeof outreachTouches.$inferSelect;
export type InsertOutreachTouch = z.infer<typeof insertOutreachTouchSchema>;

export const insertOutreachCampaignResourceSchema = createInsertSchema(outreachCampaignResources).omit({ id: true, createdAt: true });
export type OutreachCampaignResource = typeof outreachCampaignResources.$inferSelect;
export type InsertOutreachCampaignResource = z.infer<typeof insertOutreachCampaignResourceSchema>;

export const insertOutreachSettingsSchema = createInsertSchema(outreachSettings).omit({ updatedAt: true });
export type OutreachSettings = typeof outreachSettings.$inferSelect;
export type InsertOutreachSettings = z.infer<typeof insertOutreachSettingsSchema>;

export const insertOutreachSendLedgerSchema = createInsertSchema(outreachSendLedger).omit({ id: true, occurredAt: true });
export type OutreachSendLedgerEntry = typeof outreachSendLedger.$inferSelect;
export type InsertOutreachSendLedgerEntry = z.infer<typeof insertOutreachSendLedgerSchema>;

// ── Marketing Contact Spine ──────────────────────────────────────────────────
// First-party contact record that spans email recipients, link clicks, social
// signals, and website events. Serves as the shared spine for segmentation,
// nurture, scoring, and attribution features.

export const MARKETING_CONTACT_LIFECYCLE_STAGES = [
  "subscriber",
  "lead",
  "mql",
  "sql",
  "opportunity",
  "customer",
  "evangelist",
] as const;
export type MarketingContactLifecycleStage = (typeof MARKETING_CONTACT_LIFECYCLE_STAGES)[number];

export const MARKETING_CONTACT_EVENT_TYPES = [
  "form_submit",
  "page_view",
  "email_sent",
  "email_open",
  "email_click",
  "link_click",
  "social_engage",
  "unsubscribe",
  "lifecycle_stage_changed",
] as const;
export type MarketingContactEventType = (typeof MARKETING_CONTACT_EVENT_TYPES)[number];

export const marketingContacts = pgTable(
  "marketing_contacts",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    tenantDomain: text("tenant_domain").notNull(),
    // Nullable: contacts sourced from outreach imports may not have an email
    // yet (LinkedIn-only prospects). Uniqueness is enforced only when set.
    email: text("email"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    company: text("company"),
    jobTitle: text("job_title"),
    linkedinUrl: text("linkedin_url"),
    // Lifecycle stage: subscriber | lead | mql | sql | opportunity | customer | evangelist
    lifecycleStage: text("lifecycle_stage").notNull().default("subscriber"),
    // Lead score — computed by lead-scoring-service on every event ingest
    score: integer("score").notNull().default(0),
    // HubSpot contact ID for read-enrichment sync
    hubspotContactId: text("hubspot_contact_id"),
    // HubSpot company ID (carried from CRM imports; used for associations).
    hubspotCompanyId: text("hubspot_company_id"),
    // Source that first created this contact
    source: text("source").notNull().default("manual"),
    // Set when this contact was promoted from a sales-outreach prospect —
    // links back to the originating prospects row for attribution.
    sourceProspectId: varchar("source_prospect_id"),
    metadata: jsonb("metadata"),
    outreachHold: boolean("outreach_hold").notNull().default(false),
    lastEventAt: timestamp("last_event_at"),
    // Cross-channel opt-out: set true when a contact opts out via any channel
    // (SendGrid unsubscribe event, HubSpot opt-out, webbase form, etc.).
    // The email sender checks this flag before every delivery.
    emailOptOut: boolean("email_opt_out").notNull().default(false),
    emailOptOutAt: timestamp("email_opt_out_at"),
    emailOptOutSource: text("email_opt_out_source"), // e.g. 'sendgrid_event' | 'hubspot' | 'ingest_event' | 'backfill'
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    tenantEmailUniq: uniqueIndex("marketing_contacts_tenant_email_uniq")
      .on(table.tenantDomain, table.email)
      .where(sql`${table.email} IS NOT NULL`),
    // One contact per (tenant, linkedin_url) — mirrors the email partial-unique
    // constraint so LinkedIn-only imports never create duplicate contacts.
    tenantLinkedinUniq: uniqueIndex("marketing_contacts_tenant_linkedin_uniq")
      .on(table.tenantDomain, table.linkedinUrl)
      .where(sql`${table.linkedinUrl} IS NOT NULL`),
    tenantDomainIdx: index("marketing_contacts_tenant_domain_idx").on(table.tenantDomain),
    lifecycleIdx: index("marketing_contacts_lifecycle_idx").on(
      table.tenantDomain,
      table.lifecycleStage,
    ),
    sourceProspectIdx: index("marketing_contacts_source_prospect_idx").on(
      table.sourceProspectId,
    ),
  }),
);

export const contactRelationshipNotes = pgTable("contact_relationship_notes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  contactId: varchar("contact_id").notNull().references(() => marketingContacts.id),
  body: text("body").notNull(),
  authorId: text("author_id").notNull(),
  authorName: text("author_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  contactIdx: index("contact_relationship_notes_contact").on(table.tenantDomain, table.contactId),
}));

export const audienceContactExclusions = pgTable("audience_contact_exclusions", {
  tenantDomain: text("tenant_domain").notNull(),
  audienceType: text("audience_type").notNull(),
  audienceId: varchar("audience_id").notNull(),
  contactId: varchar("contact_id").notNull().references(() => marketingContacts.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => ({
  pk: primaryKey({ columns: [table.tenantDomain, table.audienceType, table.audienceId, table.contactId] }),
}));

export const contactImportProtections = pgTable("contact_import_protections", {
  id: text("id").primaryKey(),
  tenantDomain: text("tenant_domain").notNull(),
  email: text("email").notNull(),
  contactId: varchar("contact_id").notNull(),
  subscription: text("subscription").notNull(),
  evidence: jsonb("evidence").notNull(),
  holds: jsonb("holds").notNull().default(sql`'[]'::jsonb`),
  unsubscribed: boolean("unsubscribed").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => ({
  tenantEmailIdx: index("contact_import_protections_tenant_email").on(table.tenantDomain, table.email),
  contactIdx: index("contact_import_protections_contact").on(table.tenantDomain, table.contactId),
}));

export const contactImportHoldReviews = pgTable("contact_import_hold_reviews", {
  id: text("id").primaryKey(),
  tenantDomain: text("tenant_domain").notNull(),
  contactId: varchar("contact_id").notNull(),
  protectionId: text("protection_id").notNull(),
  hold: text("hold").notNull(),
  decision: text("decision").notNull(),
  reviewerId: text("reviewer_id").notNull(),
  reviewerRole: text("reviewer_role").notNull(),
  reason: text("reason").notNull(),
  evidenceType: text("evidence_type").notNull(),
  evidenceReference: text("evidence_reference").notNull(),
  evidenceSummary: text("evidence_summary").notNull(),
  evidenceObservedAt: timestamp("evidence_observed_at", { withTimezone: true }).notNull(),
  reviewedEmail: text("reviewed_email").notNull(),
  protectionSnapshot: jsonb("protection_snapshot").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertMarketingContactSchema = createInsertSchema(marketingContacts).omit({
  createdAt: true,
  updatedAt: true,
});
export type MarketingContact = typeof marketingContacts.$inferSelect;
export type InsertMarketingContact = z.infer<typeof insertMarketingContactSchema>;

export const marketingContactEvents = pgTable(
  "marketing_contact_events",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    contactId: varchar("contact_id")
      .notNull()
      .references(() => marketingContacts.id, { onDelete: "cascade" }),
    tenantDomain: text("tenant_domain").notNull(),
    // event_type: form_submit | page_view | email_sent | email_open | email_click | link_click | social_engage
    eventType: text("event_type").notNull(),
    source: text("source"),
    occurredAt: timestamp("occurred_at").notNull().defaultNow(),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    contactIdx: index("marketing_contact_events_contact_idx").on(table.contactId),
    tenantOccurredIdx: index("marketing_contact_events_tenant_occurred_idx").on(
      table.tenantDomain,
      table.occurredAt,
    ),
    eventTypeIdx: index("marketing_contact_events_type_idx").on(
      table.tenantDomain,
      table.eventType,
    ),
  }),
);

export const insertMarketingContactEventSchema = createInsertSchema(marketingContactEvents).omit({
  createdAt: true,
});
export type MarketingContactEvent = typeof marketingContactEvents.$inferSelect;
export type InsertMarketingContactEvent = z.infer<typeof insertMarketingContactEventSchema>;

/** A weighted scoring rule evaluated against a contact's properties or timeline. */
export const marketingScoringRules = pgTable(
  "marketing_scoring_rules",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    tenantDomain: text("tenant_domain").notNull(),
    name: text("name").notNull(),
    // 'property' — check a contact field value
    // 'event'    — count matching timeline events
    ruleType: text("rule_type").notNull(),
    // property rule: { field, operator, value? }
    // event rule:    { eventType, minCount }
    conditionJson: jsonb("condition_json").notNull().default({}),
    points: integer("points").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    tenantIdx: index("marketing_scoring_rules_tenant_idx").on(table.tenantDomain),
  }),
);
export const marketingContactsRelations = relations(marketingContacts, ({ many }) => ({
  events: many(marketingContactEvents),
  segmentMembers: many(marketingSegmentMembers),
  campaignMemberships: many(prospects),
}));

// Declared here (not next to the prospects table) because marketingContacts
// must be defined before relations() references it.
export const prospectsRelations = relations(prospects, ({ one, many }) => ({
  campaign: one(outreachCampaigns, { fields: [prospects.campaignId], references: [outreachCampaigns.id] }),
  owner: one(users, { fields: [prospects.ownerUserId], references: [users.id] }),
  contact: one(marketingContacts, { fields: [prospects.contactId], references: [marketingContacts.id] }),
  touches: many(outreachTouches),
}));

export const marketingContactEventsRelations = relations(marketingContactEvents, ({ one }) => ({
  contact: one(marketingContacts, {
    fields: [marketingContactEvents.contactId],
    references: [marketingContacts.id],
  }),
}));

/**
 * rule_json shape:
 * {
 *   logic: "AND" | "OR",
 *   conditions: Array<FieldCondition | EventCondition>
 * }
 *
 * FieldCondition  — filter on a contact property:
 *   { type:"field", field:"lifecycleStage"|"company"|"jobTitle"|"email"|"source",
 *     operator:"eq"|"neq"|"contains"|"not_contains"|"starts_with"|"ends_with"|"is_null"|"is_not_null",
 *     value?:string }
 *
 * EventCondition  — filter on whether a contact has/hasn't done an event:
 *   { type:"event", eventType:string,
 *     operator:"has_done"|"has_not_done",
 *     withinDays?:number }
 */
export const marketingSegments = pgTable(
  "marketing_segments",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    tenantDomain: text("tenant_domain").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    // Serialised rule tree — see JSDoc above for the shape.
    ruleJson: jsonb("rule_json").notNull().default({}),
    // How often (in minutes) the member set is recomputed. 0 = manual only.
    refreshIntervalMinutes: integer("refresh_interval_minutes").notNull().default(60),
    // When the member set was last recomputed.
    lastRefreshedAt: timestamp("last_refreshed_at"),
    // Optional HubSpot list ID.
    //  - source='rules':        membership is mirrored TO that list (outbound).
    //  - source='hubspot_list': membership is imported FROM that list (inbound).
    hubspotListId: text("hubspot_list_id"),
    // 'rules' (dynamic rule evaluation) | 'static' (manually edited membership)
    // | 'hubspot_list' (membership imported from the linked HubSpot list).
    source: text("source").notNull().default("rules"),
    // Display name of the linked HubSpot list (source='hubspot_list' only).
    hubspotListName: text("hubspot_list_name"),
    // null | 'pending' | 'syncing' | 'synced' | 'error' (source='hubspot_list' only).
    hubspotSyncStatus: text("hubspot_sync_status"),
    hubspotSyncError: text("hubspot_sync_error"),
    // When membership was last successfully imported from HubSpot.
    lastHubspotSyncAt: timestamp("last_hubspot_sync_at"),
    // Whether this segment is active and should be refreshed by the scheduler.
    isActive: boolean("is_active").notNull().default(true),
    createdBy: varchar("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    tenantDomainIdx: index("marketing_segments_tenant_idx").on(table.tenantDomain),
    activeIdx: index("marketing_segments_active_idx").on(table.tenantDomain, table.isActive),
  }),
);
export type EmailCampaignVariant = typeof emailCampaignVariants.$inferSelect;
export const hubspotAudienceImports = pgTable("hubspot_audience_imports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  // Origin context only: contacts and marketing audiences remain tenant-wide.
  marketId: varchar("market_id"),
  requestKey: text("request_key").notNull(),
  listId: text("list_id").notNull(),
  listName: text("list_name").notNull(),
  mode: text("mode").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  status: text("status").notNull().default("queued"),
  segmentId: varchar("segment_id").references(() => marketingSegments.id, { onDelete: "set null" }),
  created: integer("created").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  failed: integer("failed").notNull().default(0),
  processed: integer("processed").notNull().default(0),
  total: integer("total").notNull().default(0),
  error: text("error"),
  claimToken: text("claim_token"),
  leaseUntil: timestamp("lease_until"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => ({
  request: uniqueIndex("hubspot_audience_imports_tenant_domain_request_key_key").on(t.tenantDomain, t.requestKey),
  scope: index("hubspot_audience_imports_scope_idx").on(t.tenantDomain, t.createdAt),
  mirror: uniqueIndex("hubspot_audience_imports_active_mirror_idx").on(t.tenantDomain, t.listId)
    .where(sql`${t.mode}='mirror' AND ${t.status} IN ('queued','running')`),
}));
export type HubspotAudienceImport = typeof hubspotAudienceImports.$inferSelect;

export type MarketingLifecycleThreshold = typeof marketingLifecycleThresholds.$inferSelect;

/**
 * A segment is a named, saved set of filter rules that resolves to a dynamic
 * list of marketing_contacts rows at evaluation time. Rules are stored as
 * JSON so new filter types can be added without schema changes.
 *
 * Rule shape (SegmentRule[] in marketing-contact-service.ts):
 *   { field: "lifecycleStage", op: "eq"|"in", value: string|string[] }
 *   { field: "source",         op: "eq"|"in", value: string|string[] }
 *   { field: "company",        op: "contains"|"eq", value: string }
 *   { field: "domain",         op: "eq"|"in", value: string|string[] }  (email domain)
 *   { field: "eventType",      op: "seen"|"not_seen", value: string }
 *   { field: "lastEventAt",    op: "within_days"|"older_than_days", value: number }
 */
export const marketingContactSegments = pgTable(
  "marketing_contact_segments",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    tenantDomain: text("tenant_domain").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    /** JSON array of SegmentRule objects */
    rules: jsonb("rules").notNull().default(sql`'[]'::jsonb`),
    /** Cached contact count from last evaluation — null until first preview */
    previewCount: integer("preview_count"),
    previewedAt: timestamp("previewed_at"),
    createdBy: varchar("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    tenantIdx: index("marketing_contact_segments_tenant_idx").on(table.tenantDomain),
  }),
);

export type InsertMarketingContactSegment = z.infer<typeof insertMarketingContactSegmentSchema>;

export const insertMarketingContactSegmentSchema = createInsertSchema(marketingContactSegments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  previewCount: true,
  previewedAt: true,
});

export type MarketingContactSegment = typeof marketingContactSegments.$inferSelect;

export type MarketingSegment = typeof marketingSegments.$inferSelect;
export const insertEmailCampaignVariantSchema = createInsertSchema(emailCampaignVariants).omit({
  id: true, createdAt: true, updatedAt: true,
});

/** Per-tenant configurable score thresholds that drive lifecycle stage transitions. */
export const marketingLifecycleThresholds = pgTable(
  "marketing_lifecycle_thresholds",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    tenantDomain: text("tenant_domain").notNull(),
    // 'lead' | 'mql' | 'sql' | 'opportunity' | 'customer'
    stage: text("stage").notNull(),
    minScore: integer("min_score").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    tenantStageUniq: uniqueIndex("marketing_lifecycle_thresholds_tenant_stage_uniq").on(
      table.tenantDomain,
      table.stage,
    ),
  }),
);

export type MarketingScoringRule = typeof marketingScoringRules.$inferSelect;

export const insertMarketingLifecycleThresholdSchema = createInsertSchema(marketingLifecycleThresholds).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertMarketingScoringRuleSchema = createInsertSchema(marketingScoringRules).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertMarketingSegmentSchema = createInsertSchema(marketingSegments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastRefreshedAt: true,
});

export type HubspotSubscriptionMapping = typeof hubspotSubscriptionMappings.$inferSelect;

export type InsertMarketingScoringRule = z.infer<typeof insertMarketingScoringRuleSchema>;

export type InsertMarketingLifecycleThreshold = z.infer<typeof insertMarketingLifecycleThresholdSchema>;

export type InsertEmailCampaignVariant = z.infer<typeof insertEmailCampaignVariantSchema>;

export const marketingSegmentMembers = pgTable(
  "marketing_segment_members",
  {
    segmentId: varchar("segment_id")
      .notNull()
      .references(() => marketingSegments.id, { onDelete: "cascade" }),
    contactId: varchar("contact_id")
      .notNull()
      .references(() => marketingContacts.id, { onDelete: "cascade" }),
    tenantDomain: text("tenant_domain").notNull(),
    addedAt: timestamp("added_at").notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.segmentId, table.contactId] }),
    segmentIdx: index("marketing_segment_members_segment_idx").on(table.segmentId),
    contactIdx: index("marketing_segment_members_contact_idx").on(table.contactId),
    tenantIdx: index("marketing_segment_members_tenant_idx").on(table.tenantDomain),
  }),
);

export const hubspotSubscriptionMappings = pgTable("hubspot_subscription_mappings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  /** Orbit subscription type name (e.g. "Newsletter"). */
  emailCategory: text("email_category").notNull(),
  /** HubSpot subscription type ID to use for this category. */
  hubspotSubscriptionId: text("hubspot_subscription_id").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantCategoryUniq: uniqueIndex("hubspot_subscription_mappings_tenant_category_uniq").on(
    table.tenantDomain,
    table.emailCategory,
  ),
}));

export type InsertHubspotSubscriptionMapping = z.infer<typeof insertHubspotSubscriptionMappingSchema>;

export const insertHubspotSubscriptionMappingSchema = createInsertSchema(hubspotSubscriptionMappings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const marketingSegmentMembersRelations = relations(marketingSegmentMembers, ({ one }) => ({
  segment: one(marketingSegments, {
    fields: [marketingSegmentMembers.segmentId],
    references: [marketingSegments.id],
  }),
  contact: one(marketingContacts, {
    fields: [marketingSegmentMembers.contactId],
    references: [marketingContacts.id],
  }),
}));

export const marketingSegmentsRelations = relations(marketingSegments, ({ many }) => ({
  members: many(marketingSegmentMembers),
}));


export type MarketingSegmentMember = typeof marketingSegmentMembers.$inferSelect;

// ─── Marketing Workflow Engine ────────────────────────────────────────────────

/**
 * marketing_workflows — a named automation workflow with a trigger and a list of steps.
 *
 * trigger_json shape:
 *   { type: "segment_membership", segmentId: string }
 *   { type: "contact_event", eventType: "form_submit" | "link_click" | "email_open" | ... }
 *   { type: "lead_score_threshold", threshold: number, direction: "above" | "below" }
 *   { type: "manual" }
 *
 * re_enroll_policy:
 *   "never"         — a contact can only enroll once, ever.
 *   "always"        — re-enroll every time the trigger fires.
 *   "once_per_days" — re-enroll when re_enroll_days have passed since last enrollment.
 */
export const marketingWorkflows = pgTable("marketing_workflows", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  triggerJson: jsonb("trigger_json").notNull().default({}),
  status: text("status").notNull().default("draft"), // draft | active | paused
  reEnrollPolicy: text("re_enroll_policy").notNull().default("never"),
  reEnrollDays: integer("re_enroll_days"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tenantIdx: index("marketing_workflows_tenant_idx").on(table.tenantDomain),
  statusIdx: index("marketing_workflows_status_idx").on(table.tenantDomain, table.status),
}));

export const insertMarketingWorkflowSchema = createInsertSchema(marketingWorkflows).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type MarketingWorkflow = typeof marketingWorkflows.$inferSelect;
export type InsertMarketingWorkflow = z.infer<typeof insertMarketingWorkflowSchema>;

/**
 * marketing_workflow_steps — ordered steps inside a workflow.
 *
 * step_type values and their config_json shapes:
 *   "send_email"    — { generatedEmailId: string, subjectOverride?: string }
 *   "wait"          — { amount: number, unit: "hours" | "days" }
 *   "branch"        — { condition: SegmentRuleExpr, yesNextStepId?: string, noNextStepId?: string }
 *   "set_property"  — { field: string, value: string }
 *   "create_task"   — { title: string, description?: string, assigneeUserId?: string }
 *   "notify"        — { message: string, targetUserIds?: string[] }
 */
export const marketingWorkflowSteps = pgTable("marketing_workflow_steps", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  workflowId: varchar("workflow_id").notNull().references(() => marketingWorkflows.id, { onDelete: "cascade" }),
  stepType: text("step_type").notNull(),
  configJson: jsonb("config_json").notNull().default({}),
  stepOrder: integer("step_order").notNull().default(0),
  /** Branch steps point to a specific next step id for the yes branch; no-branch falls through to stepOrder+1. */
  nextStepId: varchar("next_step_id"),
  branchNoStepId: varchar("branch_no_step_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  workflowOrderIdx: index("marketing_workflow_steps_workflow_order_idx").on(table.workflowId, table.stepOrder),
}));

export const insertMarketingWorkflowStepSchema = createInsertSchema(marketingWorkflowSteps).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type MarketingWorkflowStep = typeof marketingWorkflowSteps.$inferSelect;
export type InsertMarketingWorkflowStep = z.infer<typeof insertMarketingWorkflowStepSchema>;

/**
 * marketing_workflow_enrollments — a contact's position in a running workflow.
 * status: active | completed | exited | paused
 */
export const marketingWorkflowEnrollments = pgTable("marketing_workflow_enrollments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  workflowId: varchar("workflow_id").notNull().references(() => marketingWorkflows.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => marketingContacts.id, { onDelete: "cascade" }),
  tenantDomain: text("tenant_domain").notNull(),
  currentStepId: varchar("current_step_id"),
  status: text("status").notNull().default("active"),
  enrolledAt: timestamp("enrolled_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
  exitedAt: timestamp("exited_at"),
  exitReason: text("exit_reason"),
  /** When the next advance should be scheduled (used for wait steps). */
  nextRunAt: timestamp("next_run_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  workflowContactIdx: index("marketing_workflow_enrollments_workflow_contact_idx").on(table.workflowId, table.contactId),
  tenantStatusIdx: index("marketing_workflow_enrollments_tenant_status_idx").on(table.tenantDomain, table.status),
  nextRunIdx: index("marketing_workflow_enrollments_next_run_idx").on(table.nextRunAt),
}));

export const insertMarketingWorkflowEnrollmentSchema = createInsertSchema(marketingWorkflowEnrollments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type MarketingWorkflowEnrollment = typeof marketingWorkflowEnrollments.$inferSelect;
export type InsertMarketingWorkflowEnrollment = z.infer<typeof insertMarketingWorkflowEnrollmentSchema>;

/**
 * marketing_workflow_step_runs — audit log of every step execution for an enrollment.
 */
export const marketingWorkflowStepRuns = pgTable("marketing_workflow_step_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  enrollmentId: varchar("enrollment_id").notNull().references(() => marketingWorkflowEnrollments.id, { onDelete: "cascade" }),
  stepId: varchar("step_id").notNull().references(() => marketingWorkflowSteps.id, { onDelete: "cascade" }),
  ranAt: timestamp("ran_at").notNull().defaultNow(),
  outcomeJson: jsonb("outcome_json"),
  error: text("error"),
}, (table) => ({
  enrollmentIdx: index("marketing_workflow_step_runs_enrollment_idx").on(table.enrollmentId),
}));

export const insertMarketingWorkflowStepRunSchema = createInsertSchema(marketingWorkflowStepRuns).omit({
  id: true,
});
export type MarketingWorkflowStepRun = typeof marketingWorkflowStepRuns.$inferSelect;

// Relations
export const marketingWorkflowsRelations = relations(marketingWorkflows, ({ many }) => ({
  steps: many(marketingWorkflowSteps),
  enrollments: many(marketingWorkflowEnrollments),
}));

export const marketingWorkflowStepsRelations = relations(marketingWorkflowSteps, ({ one }) => ({
  workflow: one(marketingWorkflows, {
    fields: [marketingWorkflowSteps.workflowId],
    references: [marketingWorkflows.id],
  }),
}));

export const marketingWorkflowEnrollmentsRelations = relations(marketingWorkflowEnrollments, ({ one, many }) => ({
  workflow: one(marketingWorkflows, {
    fields: [marketingWorkflowEnrollments.workflowId],
    references: [marketingWorkflows.id],
  }),
  contact: one(marketingContacts, {
    fields: [marketingWorkflowEnrollments.contactId],
    references: [marketingContacts.id],
  }),
  stepRuns: many(marketingWorkflowStepRuns),
}));

export const marketingWorkflowStepRunsRelations = relations(marketingWorkflowStepRuns, ({ one }) => ({
  enrollment: one(marketingWorkflowEnrollments, {
    fields: [marketingWorkflowStepRuns.enrollmentId],
    references: [marketingWorkflowEnrollments.id],
  }),
  step: one(marketingWorkflowSteps, {
    fields: [marketingWorkflowStepRuns.stepId],
    references: [marketingWorkflowSteps.id],
  }),
}));

// ═══════════════════════════════════════════════════════════════════════════
// Unified Executive Summary ("Briefing Room") — one cross-area, tenant-level
// AI-synthesized report spanning Research, Strategy, Marketing, and Sales.
// Runs are persisted so summaries can be compared period-over-period.
// ═══════════════════════════════════════════════════════════════════════════

export interface UnifiedExecSummarySection {
  key: string;    // market_position | where_to_play | marketing_execution | sales_development | executive_actions
  title: string;
  body: string;   // markdown
  /** Short bullet highlights surfaced above the narrative. */
  highlights?: string[];
}

export interface UnifiedExecSummaryData {
  /** Missing on legacy account-wide reports, which must not be shown in a market. */
  scope?: { marketId: string; marketName: string; companyName: string; websiteUrl: string };
  headline: string;
  sections: UnifiedExecSummarySection[];
  /** Raw collector facts the synthesis saw — kept for transparency/debugging. */
  facts?: Record<string, unknown>;
}

export const unifiedExecSummaries = pgTable("unified_exec_summaries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantDomain: text("tenant_domain").notNull(),
  status: text("status").notNull().default("generating"), // generating | completed | failed
  trigger: text("trigger").notNull().default("manual"), // manual | scheduled
  summaryData: jsonb("summary_data").$type<UnifiedExecSummaryData>(),
  error: text("error"),
  generatedBy: varchar("generated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
}, (table) => ({
  tenantCreatedIdx: index("unified_exec_summaries_tenant_created_idx").on(table.tenantDomain, table.createdAt.desc()),
}));

export const insertUnifiedExecSummarySchema = createInsertSchema(unifiedExecSummaries).omit({
  id: true,
  createdAt: true,
});
export type UnifiedExecSummary = typeof unifiedExecSummaries.$inferSelect;
export type InsertUnifiedExecSummary = z.infer<typeof insertUnifiedExecSummarySchema>;

// Per-tenant auto-run preference for the unified executive summary.
export const unifiedExecSummarySettings = pgTable("unified_exec_summary_settings", {
  tenantDomain: text("tenant_domain").primaryKey(),
  autoEnabled: boolean("auto_enabled").notNull().default(false),
  frequency: text("frequency").notNull().default("weekly"), // weekly
  lastAutoRunAt: timestamp("last_auto_run_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type UnifiedExecSummarySettings = typeof unifiedExecSummarySettings.$inferSelect;

// Ask Orbit keeps private conversations separate from the generic chat scaffold.
export const askOrbitConversations = pgTable("ask_orbit_conversations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  marketId: varchar("market_id").notNull().references(() => markets.id, { onDelete: "cascade" }),
  ownerId: varchar("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("ask_orbit_conversations_scope").on(t.tenantId, t.marketId, t.ownerId, t.updatedAt)]);

export const askOrbitTurns = pgTable("ask_orbit_turns", {
  id: varchar("id").primaryKey(),
  conversationId: varchar("conversation_id").notNull().references(() => askOrbitConversations.id, { onDelete: "cascade" }),
  question: text("question").notNull(),
  status: text("status").notNull().default("processing"),
  answer: jsonb("answer").$type<import("./ask-orbit").OrbitAnswer>(),
  error: text("error"),
  providerStarted: boolean("provider_started").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, t => [
  index("ask_orbit_turns_conversation").on(t.conversationId, t.createdAt),
  uniqueIndex("ask_orbit_one_processing").on(t.conversationId).where(sql`${t.status} = 'processing'`),
]);

export const askOrbitMonthlyUsage = pgTable("ask_orbit_monthly_usage", {
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  month: date("month").notNull(),
  used: integer("used").notNull().default(0),
}, t => [primaryKey({ columns: [t.tenantId, t.month] })]);
