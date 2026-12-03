import { Switch, Route, useParams, Redirect, useSearch, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UserProvider, useUser } from "@/lib/userContext";
import { UpgradeModalProvider, PageFeatureGate } from "@/components/UpgradePrompt";
import { ThemeProvider } from "next-themes";
import { HelmetProvider } from "react-helmet-async";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import NotFound from "@/pages/not-found";

import Landing from "@/pages/landing";
import About from "@/pages/about";
import Changelog from "@/pages/changelog";
import Roadmap from "@/pages/roadmap";
import AuthPage from "@/pages/auth";
import VerifyPending from "@/pages/auth/verify-pending";
import ForgotPassword from "@/pages/auth/forgot-password";
import ResetPassword from "@/pages/auth/reset-password";
import SetNewPasswordPage from "@/pages/auth/set-new-password";
import { PASSWORD_CHANGE_REQUIRED_PATH } from "@shared/password-policy";
import Dashboard from "@/pages/app/dashboard";
import HomePage from "@/pages/app/home";
import AskOrbitPage from "@/pages/app/ask-orbit";
import SalesHubPage from "@/pages/app/sales";
import WinLossPage from "@/pages/app/sales/win-loss";
import OutreachCampaignsPage from "@/pages/app/sales/outreach-campaigns";
import OutreachInterviewPage from "@/pages/app/sales/outreach-interview";
import OutreachCampaignDetailPage from "@/pages/app/sales/campaign-detail";
import OutreachSettingsPage from "@/pages/app/sales/outreach-settings";
import Activity from "@/pages/app/activity";
import Reports from "@/pages/app/reports";
import RelationshipReportsPage from "@/pages/app/relationship-reports";
import RelationshipReportDetailPage from "@/pages/app/relationship-report-detail";
import Competitors from "@/pages/app/competitors";
import CompetitorDetail from "@/pages/app/competitor-detail";
import Documents from "@/pages/app/documents";
import Assessments from "@/pages/app/assessments";
import Settings from "@/pages/app/settings";
import AdminPage from "@/pages/app/admin";
import ProductsPage from "@/pages/app/products";
import ProductCollateralPage from "@/pages/app/products/collateral";
import ProductDetail from "@/pages/app/product-detail";
import UserGuidePage from "@/pages/app/user-guide";
import BattleCardsPage from "@/pages/app/battlecards";
import UsagePage from "@/pages/app/usage";
import AppAbout from "@/pages/app/about";
import SupportPage from "@/pages/app/support";
import AppChangelogPage from "@/pages/app/changelog";
import AppRoadmapPage from "@/pages/app/roadmap";
import SourcesPage from "@/pages/app/sources";
import MarketingPlannerPage from "@/pages/app/marketing-planner";
import MarketingPlanDetail from "@/pages/app/marketing-plan-detail";
import EmailNewslettersPage from "@/pages/app/marketing/email-newsletters";
import SchedulePage from "@/pages/app/marketing/schedule";
import MarketingPerformancePage from "@/pages/app/marketing/performance";
import MarketingLandingPage from "@/pages/app/marketing/index";
import ContentLibraryPage from "@/pages/app/marketing/content-library";
import BrandLibraryPage from "@/pages/app/marketing/brand-library";
import BrandVoicePage from "@/pages/app/marketing/brand-voice";
import SolutionAreasPage from "@/pages/app/marketing/solution-areas";
import CampaignsPage from "@/pages/app/marketing/campaigns";
import CampaignInterviewPage from "@/pages/app/marketing/campaign-interview";
import ConferencePromotionPage from "@/pages/app/marketing/conference-promotion";
import ConferenceDetailPage from "@/pages/app/marketing/conference-detail";
import CampaignDetailPage from "@/pages/app/marketing/campaign-detail";
import PlanningHubPage from "@/pages/app/marketing/planning-hub";
import SocialAccountsPage from "@/pages/app/marketing/social-accounts";
import ComposerPage from "@/pages/app/marketing/composer";
import SendsPage from "@/pages/app/marketing/sends";
import AudiencesPage from "@/pages/app/marketing/audiences";
import { AUDIENCES_PATH } from "@/lib/audiences";
import BrowserExtensionPage from "@/pages/app/marketing/browser-extension";
import PersonasPage from "@/pages/app/marketing/personas";
import MarketSegmentsPage from "@/pages/app/marketing/market-segments";
import OpportunityMatrixPage from "@/pages/app/marketing/opportunity-matrix";
import MarketStudiesPage from "@/pages/app/marketing/market-studies";
import MarketStudyDetailPage from "@/pages/app/marketing/market-study-detail";
import ContactsPage from "@/pages/app/marketing/contacts";
import ActionItems from "@/pages/app/action-items";
import GettingStartedPage from "@/pages/app/getting-started";
import BriefingsPage from "@/pages/app/briefings";
import InboxPage from "@/pages/app/inbox";
import Pricing from "@/pages/pricing";
import AdminOrganizationsPage from "@/pages/app/admin/organizations";
import AISettingsPage from "@/pages/app/admin/ai-settings";
import SpeStoragePage from "@/pages/app/admin/spe-storage";
import CompanyRosterPage from "@/pages/app/company-roster";
import CompanyWorkspacePage from "@/pages/app/company-workspace";
import { companyWorkspaceHref } from "@/lib/company-workspace";
import PositioningMapPage from "@/pages/app/positioning-map";
import PublicFeedbackPage from "@/pages/feedback-public";
import SeoDashboard from "@/pages/app/seo-dashboard";
import InsightsOutcomesPage from "@/pages/app/insights-outcomes";
import InsightsVisualizationsPage from "@/pages/app/insights-visualizations";
import OAuthClientsAdminPage from "@/pages/app/admin/oauth-clients";
import GlobalPlatformCredentialsPage from "@/pages/app/admin/platform-credentials";
import DeveloperPortalPage from "@/pages/app/developer";
import LeadScoringPage from "@/pages/app/marketing/lead-scoring";
import WorkflowsPage from "@/pages/app/marketing/workflows";

function GlobalAdminOnly({ children }: { children: React.ReactNode }) {
  const { user, loading } = useUser();
  if (loading) return null;
  if (!user || user.role !== "Global Admin") return <NotFound />;
  return <>{children}</>;
}

/**
 * For a page whose ?tab= values moved elsewhere: redirect those tabs to their
 * new page (keeping the rest of the query) and render the page otherwise.
 */
function MovedTabs({ moved, children }: { moved: Record<string, { to: string; tab?: string }>; children: React.ReactNode }) {
  const params = new URLSearchParams(useSearch());
  const target = moved[params.get("tab") ?? ""];
  if (!target) return <>{children}</>;
  if (target.tab) params.set("tab", target.tab);
  else params.delete("tab");
  const qs = params.toString();
  return <Redirect to={qs ? `${target.to}?${qs}` : target.to} />;
}

/** Redirect that carries the current query string over, plus/overriding `set`. */
function RedirectKeepingQuery({ to, set = {} }: { to: string; set?: Record<string, string> }) {
  const params = new URLSearchParams(useSearch());
  for (const [key, value] of Object.entries(set)) params.set(key, value);
  const qs = params.toString();
  return <Redirect to={qs ? `${to}?${qs}` : to} />;
}

function ProductFeaturesRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Redirect to={`/app/products/${id}?tab=features`} />;
}

// The product executive summary is part of Product Detail's Summary tab.
function ProductExecutiveSummaryRedirect() {
  const { productId } = useParams<{ productId: string }>();
  return <Redirect to={`/app/products/${productId}?tab=summary`} />;
}

function ProductRoadmapRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Redirect to={`/app/products/${id}?tab=roadmap`} />;
}

// Marketing Projects was renamed from "Marketing Planner" and moved from
// /app/marketing-planner into the /app/marketing/* namespace. Redirect the
// legacy detail path, preserving the plan id.
function MarketingProjectsDetailRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Redirect to={`/app/marketing/projects/${id}`} />;
}

/**
 * While an admin requires a password change, the only usable screen is
 * "Set a new password" (the server enforces the same rule on every API).
 */
function PasswordChangeRedirect() {
  const { user } = useUser();
  const [location] = useLocation();
  if (user?.passwordChangeRequired && location !== PASSWORD_CHANGE_REQUIRED_PATH) {
    return <Redirect to={PASSWORD_CHANGE_REQUIRED_PATH} />;
  }
  return null;
}

function Router() {
  return (
    <>
    <PasswordChangeRedirect />
    <Switch>
      <Route path="/" component={Landing} />
      <Route path="/about" component={About} />
      <Route path="/changelog" component={Changelog} />
      <Route path="/roadmap" component={Roadmap} />
      <Route path="/pricing" component={Pricing} />
      <Route path="/auth/signin" component={AuthPage} />
      <Route path="/auth/signup" component={AuthPage} />
      <Route path="/auth/verify-pending" component={VerifyPending} />
      <Route path="/auth/forgot-password" component={ForgotPassword} />
      <Route path="/auth/reset-password" component={ResetPassword} />
      <Route path={PASSWORD_CHANGE_REQUIRED_PATH} component={SetNewPasswordPage} />
      <Route path="/auth" component={AuthPage} />
      <Route path="/feedback/:token" component={PublicFeedbackPage} />

      {/* App Routes */}
      {/* Global Home (company at a glance); the research dashboard keeps its
          /app/dashboard and /app/overview URLs under the Research area. */}
      <Route path="/app" component={HomePage} />
      <Route path="/app/ask-orbit" component={AskOrbitPage} />
      <Route path="/app/overview" component={Dashboard} />
      <Route path="/app/dashboard" component={Dashboard} />
      <Route path="/app/competitors" component={Competitors} />
      {/* Company workspace: profile + analysis, recommendations, summary, GTM
          plan and messaging as tabs (mirrors Product Detail). The old
          per-artifact pages redirect to their tab. */}
      <Route path="/app/company-profile" component={CompanyWorkspacePage} />
      <Route path="/app/competitors/:id" component={CompetitorDetail} />
      <Route path="/app/analysis"><Redirect to={companyWorkspaceHref("analysis")} /></Route>
      {/* AI Recommendations was folded into Action Items (source filter). */}
      <Route path="/app/recommendations"><Redirect to="/app/action-items?source=recommendations" /></Route>
      <Route path="/app/activity" component={Activity} />
      <Route path="/app/reports">{() => <PageFeatureGate featureKey="pdfReports" label="PDF Reports" description="Generate branded PDF competitive reports. Upgrade to unlock this feature."><Reports /></PageFeatureGate>}</Route>
      <Route path="/app/relationship-reports">{() => <PageFeatureGate featureKey="relationshipReports" label="Relationship Reports" description="On-demand 12-month engagement plans for competitors and market peers. Upgrade to unlock this feature."><RelationshipReportsPage /></PageFeatureGate>}</Route>
      <Route path="/app/relationship-reports/:id">{() => <PageFeatureGate featureKey="relationshipReports" label="Relationship Reports" description="On-demand 12-month engagement plans for competitors and market peers. Upgrade to unlock this feature."><RelationshipReportDetailPage /></PageFeatureGate>}</Route>
      <Route path="/app/documents" component={Documents} />
      <Route path="/app/assessments" component={Assessments} />
      <Route path="/app/settings" component={Settings} />
      {/* Settings is tabbed: Integrations and User Management are its
          Connections and Team tabs now (query kept, e.g. ?ga=connected). */}
      <Route path="/app/settings/integrations">{() => <RedirectKeepingQuery to="/app/settings" set={{ tab: "connections" }} />}</Route>
      <Route path="/app/users">{() => <RedirectKeepingQuery to="/app/settings" set={{ tab: "team" }} />}</Route>
      <Route path="/app/admin/organizations" component={AdminOrganizationsPage} />
      <Route path="/app/admin/ai-settings" component={AISettingsPage} />
      <Route path="/app/admin/spe-storage" component={SpeStoragePage} />
      <Route path="/app/admin/oauth-clients">{() => <GlobalAdminOnly><PageFeatureGate featureKey="partnerApi" label="Partner API" description="Manage OAuth client apps and access tokens. Available on Enterprise and Unlimited plans."><OAuthClientsAdminPage /></PageFeatureGate></GlobalAdminOnly>}</Route>
      <Route path="/app/admin/platform-credentials">{() => <GlobalAdminOnly><GlobalPlatformCredentialsPage /></GlobalAdminOnly>}</Route>
      <Route path="/app/developer">{() => <PageFeatureGate featureKey="partnerApi" label="Developer Portal" description="Build third-party integrations using Orbit's OAuth 2.0 Partner API. Available on Enterprise and Unlimited plans."><DeveloperPortalPage /></PageFeatureGate>}</Route>
      <Route path="/app/company-roster" component={CompanyRosterPage} />
      <Route path="/app/admin" component={AdminPage} />
      <Route path="/app/products">{() => <PageFeatureGate featureKey="productManagement" label="Product Management" description="Roadmap prioritization and feature tracking. Upgrade to unlock this feature."><ProductsPage /></PageFeatureGate>}</Route>
      {/* Literal /collateral must precede the /:id route so it isn't captured as a product id.
          Gated on clientProjects to match the server guard on /api/projects[/artifact-summary]. */}
      <Route path="/app/products/collateral">{() => <PageFeatureGate featureKey="clientProjects" label="Product Collateral" description="Generated strategy and go-to-market artifacts across your products. Upgrade to unlock this feature."><ProductCollateralPage /></PageFeatureGate>}</Route>
      <Route path="/app/products/:id/features" component={ProductFeaturesRedirect} />
      <Route path="/app/products/:id/roadmap" component={ProductRoadmapRedirect} />
      <Route path="/app/products/:productId/executive-summary" component={ProductExecutiveSummaryRedirect} />
      <Route path="/app/executive-summary"><Redirect to={companyWorkspaceHref("summary")} /></Route>
      <Route path="/app/products/:id" component={ProductDetail} />
      <Route path="/app/guide" component={UserGuidePage} />
      <Route path="/app/support" component={SupportPage} />
      <Route path="/app/changelog" component={AppChangelogPage} />
      <Route path="/app/roadmap" component={AppRoadmapPage} />
      <Route path="/app/about" component={AppAbout} />
      {/* Sources & Freshness: Data Sources + Intelligence Health as tabs.
          The old URLs redirect (keeping their query). */}
      <Route path="/app/sources" component={SourcesPage} />
      <Route path="/app/data-sources">{() => <RedirectKeepingQuery to="/app/sources" set={{ tab: "sources" }} />}</Route>
      <Route path="/app/sales" component={SalesHubPage} />
      <Route path="/app/sales/win-loss">{() => <PageFeatureGate featureKey="battlecards" label="Win / Loss Analysis" description="Connect reviewed deal outcomes to your competitive intelligence."><WinLossPage /></PageFeatureGate>}</Route>
      <Route path="/app/sales/outreach">{() => <PageFeatureGate featureKey="salesOutreachCampaigns" label="Sales Outreach" description="Goal-driven outbound: prospect, score, draft in your voice, and sequence follow-ups — you approve every send. Upgrade to unlock this feature."><OutreachCampaignsPage /></PageFeatureGate>}</Route>
      <Route path="/app/sales/outreach/new">{() => <PageFeatureGate featureKey="salesOutreachCampaigns" label="Sales Outreach" description="Goal-driven outbound: prospect, score, draft in your voice, and sequence follow-ups — you approve every send. Upgrade to unlock this feature."><OutreachInterviewPage /></PageFeatureGate>}</Route>
      <Route path="/app/sales/outreach/settings">{() => <PageFeatureGate featureKey="salesOutreachCampaigns" label="Sales Outreach" description="Goal-driven outbound: prospect, score, draft in your voice, and sequence follow-ups — you approve every send. Upgrade to unlock this feature."><OutreachSettingsPage /></PageFeatureGate>}</Route>
      <Route path="/app/sales/outreach/:id">{() => <PageFeatureGate featureKey="salesOutreachCampaigns" label="Sales Outreach" description="Goal-driven outbound: prospect, score, draft in your voice, and sequence follow-ups — you approve every send. Upgrade to unlock this feature."><OutreachCampaignDetailPage /></PageFeatureGate>}</Route>
      <Route path="/app/battlecards">{() => <PageFeatureGate featureKey="battlecards" label="Sales Battlecards" description="Generate competitive battlecards for sales teams. Upgrade to unlock this feature."><BattleCardsPage /></PageFeatureGate>}</Route>
      <Route path="/app/usage" component={UsagePage} />
      <Route path="/app/marketing" component={MarketingLandingPage} />
      {/* Schedule: Calendar, Board, Social, Queue and Briefs as views of one
          page with a shared campaign filter. The five old pages redirect and
          keep their query, so deep links (?post=, ?date=, ?campaignId=…) work. */}
      <Route path="/app/marketing/schedule" component={SchedulePage} />
      <Route path="/app/marketing/pipeline">{() => <RedirectKeepingQuery to="/app/marketing/schedule" set={{ view: "board" }} />}</Route>
      <Route path="/app/marketing/queue">{() => <RedirectKeepingQuery to="/app/marketing/schedule" set={{ view: "queue" }} />}</Route>
      <Route path="/app/marketing/gtm-plan"><Redirect to={companyWorkspaceHref("gtm-plan")} /></Route>
      <Route path="/app/marketing/messaging-framework"><Redirect to={companyWorkspaceHref("messaging")} /></Route>
      <Route path="/app/marketing/social-posts"><Redirect to="/app/marketing/campaigns" /></Route>
      <Route path="/app/marketing/email-newsletters" component={EmailNewslettersPage} />
      {/* Audiences & Consent: audiences, subscriptions and suppressions, which were
          split across Contacts, Email Sends, Subscription Types and Settings. */}
      {/* Gated per tab: audiences need Marketing Contacts; subscriptions and
          suppressions need only email delivery, as before. */}
      <Route path="/app/marketing/audiences" component={AudiencesPage} />
      <Route path="/app/marketing/subscription-types">{() => <RedirectKeepingQuery to={AUDIENCES_PATH} set={{ tab: "subscriptions" }} />}</Route>
      <Route path="/app/marketing/editorial-calendar">{() => <RedirectKeepingQuery to="/app/marketing/schedule" set={{ view: "briefs" }} />}</Route>
      {/* Calendar is Schedule's default view, and this page's own ?view=calendar|backlog
          must survive the redirect, so no view is set here. */}
      <Route path="/app/marketing/marketing-calendar">{() => <RedirectKeepingQuery to="/app/marketing/schedule" />}</Route>
      <Route path="/app/marketing/performance" component={MarketingPerformancePage} />
      <Route path="/app/marketing/content-library">{() => <PageFeatureGate featureKey="contentLibrary" label="Digital/Web Assets" description="Manage URLs, articles, and web-based content assets. Upgrade to unlock this feature."><ContentLibraryPage /></PageFeatureGate>}</Route>
      {/* Brand & Voice: company, personal and social account voices, brand colors and fonts. */}
      <Route path="/app/marketing/brand-voice" component={BrandVoicePage} />
      <Route path="/app/marketing/brand-library">{() => <PageFeatureGate featureKey="brandLibrary" label="Visual/Brand Assets" description="Manage approved images, logos, and visual brand identity. Upgrade to unlock this feature."><BrandLibraryPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/solution-areas" component={SolutionAreasPage} />
      <Route path="/app/marketing/campaigns">{() => <PageFeatureGate featureKey="campaigns" label="Campaigns" description="Campaign management with asset coordination. Upgrade to unlock this feature."><CampaignsPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/campaign-interview">{() => <PageFeatureGate featureKey="editorialCalendar" label="Content Interview" description="Answer a few questions to generate, curate, and schedule a full content plan. Upgrade to unlock this feature."><CampaignInterviewPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/campaigns/:id" component={CampaignDetailPage} />
      <Route path="/app/marketing/planning-hub">{() => <PageFeatureGate featureKey="campaigns" label="Themes Hub" description="Plan all marketing for a solution-area theme or campaign in one view. Upgrade to unlock this feature."><PlanningHubPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/conferences">{() => <PageFeatureGate featureKey="conferencePromotion" label="Event Promotion" description="Drive coordinated social promotion for an event: anchor posts plus a matched post and graphic for every session. Upgrade to unlock this feature."><ConferencePromotionPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/conferences/:id">{() => <PageFeatureGate featureKey="conferencePromotion" label="Event Promotion" description="Drive coordinated social promotion for an event: anchor posts plus a matched post and graphic for every session. Upgrade to unlock this feature."><ConferenceDetailPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/social-accounts" component={SocialAccountsPage} />
      <Route path="/app/marketing/composer" component={ComposerPage} />
      <Route path="/app/marketing/calendar">{() => <RedirectKeepingQuery to="/app/marketing/schedule" set={{ view: "social" }} />}</Route>
      <Route path="/app/marketing/sends">{() => <MovedTabs moved={{ lists: { to: AUDIENCES_PATH }, suppressions: { to: AUDIENCES_PATH, tab: "suppressions" } }}><SendsPage /></MovedTabs>}</Route>
      <Route path="/app/marketing/browser-extension" component={BrowserExtensionPage} />
      <Route path="/app/marketing/personas">{() => <PageFeatureGate featureKey="personaBuilder" label="Persona & ICP Builder" description="Define buyer personas and inject audience context. Upgrade to unlock this feature."><PersonasPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/market-segments">{() => <PageFeatureGate featureKey="marketSegments" label="Market Segments" description="Quantified market segments with AI-estimated TAM/SAM, priority ranking, and Needs Maps. Upgrade to unlock this feature."><MarketSegmentsPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/opportunity-matrix">{() => <PageFeatureGate featureKey="opportunityMatrix" label="GTM Opportunity Matrix" description="Rank where to focus GTM first: segments × needs × channels scored on ROI, with whitespace detection. Upgrade to unlock this feature."><OpportunityMatrixPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/market-studies/:id">{() => <PageFeatureGate featureKey="marketStudyWizard" label="Market Study Wizard" description="End-to-end market study from a brief or URL: segments, TAM/SAM, opportunity matrix, and executive summary. Upgrade to unlock this feature."><MarketStudyDetailPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/market-studies">{() => <PageFeatureGate featureKey="marketStudyWizard" label="Market Study Wizard" description="End-to-end market study from a brief or URL: segments, TAM/SAM, opportunity matrix, and executive summary. Upgrade to unlock this feature."><MarketStudiesPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/contacts">{() => <MovedTabs moved={{ audiences: { to: AUDIENCES_PATH } }}><PageFeatureGate featureKey="marketingContacts" label="Marketing Contacts" description="First-party contact database with lifecycle stages and activity timeline. Upgrade to unlock this feature."><ContactsPage /></PageFeatureGate></MovedTabs>}</Route>
      <Route path="/app/marketing/lead-scoring">{() => <PageFeatureGate featureKey="marketingContacts" label="Lead Scoring" description="Rule-based lead scoring with lifecycle stage transitions. Upgrade to unlock this feature."><LeadScoringPage /></PageFeatureGate>}</Route>
      <Route path="/app/marketing/segments">{() => <Redirect to={AUDIENCES_PATH} />}</Route>
      <Route path="/app/marketing/workflows">{() => <PageFeatureGate featureKey="marketingWorkflows" label="Marketing Workflows" description="Multi-step automation sequences with enrollment triggers, email sends, waits, and branches. Upgrade to unlock this feature."><WorkflowsPage /></PageFeatureGate>}</Route>
      {/* Marketing Projects (formerly "Marketing Planner" at /app/marketing-planner). */}
      <Route path="/app/marketing/projects" component={MarketingPlannerPage} />
      <Route path="/app/marketing/projects/:id" component={MarketingPlanDetail} />
      <Route path="/app/marketing-planner"><Redirect to="/app/marketing/projects" /></Route>
      <Route path="/app/marketing-planner/:id" component={MarketingProjectsDetailRedirect} />
      <Route path="/app/refresh-center">{() => <RedirectKeepingQuery to="/app/sources" set={{ tab: "refresh" }} />}</Route>
      {/* Render function (not component=) because ActionItems takes optional props. */}
      <Route path="/app/action-items">{() => <ActionItems />}</Route>
      {/* Briefings: Executive + Market intelligence + one Schedule & delivery
          panel. Old URLs redirect, keeping their query (emails link to
          /app/intelligence?id=…). Feature gates are applied per view. */}
      <Route path="/app/briefings" component={BriefingsPage} />
      <Route path="/app/intelligence">{() => <RedirectKeepingQuery to="/app/briefings" set={{ view: "market" }} />}</Route>
      <Route path="/app/getting-started" component={GettingStartedPage} />
      <Route path="/app/executive-briefing">{() => <RedirectKeepingQuery to="/app/briefings" set={{ view: "executive" }} />}</Route>
      <Route path="/app/inbox" component={InboxPage} />
      <Route path="/app/positioning-map" component={PositioningMapPage} />
      <Route path="/app/seo-dashboard">{() => <PageFeatureGate featureKey="seoTracking" label="SEO &amp; Share of Voice" description="Track keyword rankings and competitive share-of-voice. Upgrade to unlock this feature."><SeoDashboard /></PageFeatureGate>}</Route>
      <Route path="/app/insights/outcomes">{() => <PageFeatureGate featureKey="outcomeMetrics" label="Outcome Metrics & Orbit Score" description="ROI dashboard with Orbit Score, GA4 analytics, and outcome trend charts. Upgrade to unlock this feature."><InsightsOutcomesPage /></PageFeatureGate>}</Route>
      <Route path="/app/insights/visualizations">{() => <PageFeatureGate featureKey="visualizationDashboard" label="Visualization Dashboard" description="Interactive engagement, posting, sentiment, and pricing trends. Upgrade to Enterprise to unlock this feature."><InsightsVisualizationsPage /></PageFeatureGate>}</Route>

      {/* Fallback to 404 */}
      <Route component={NotFound} />
    </Switch>
    </>
  );
}
function App() {
  return (
    <HelmetProvider>
      <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
        <ErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <UserProvider>
              <UpgradeModalProvider>
                <TooltipProvider>
                  <Toaster />
                  <Router />
                </TooltipProvider>
              </UpgradeModalProvider>
            </UserProvider>
          </QueryClientProvider>
        </ErrorBoundary>
      </ThemeProvider>
    </HelmetProvider>
  );
}

export default App;
