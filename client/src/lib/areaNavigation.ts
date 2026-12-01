// hint: Logic changed on both sides. Requires understanding intent of each change.
import type { ComponentType } from "react";
import {
  Home,
  Inbox,
  Rocket,
  LayoutDashboard,
  Building2,
  Target,
  BarChart2,
  Lightbulb,
  Activity,
  Brain,
  Map,
  Database,
  RefreshCw,
  BookOpen,
  Package,
  FolderOpen,
  Telescope,
  Megaphone,
  CalendarRange,
  MessageCircle,
  UserCircle,
  Layers,
  Gem,
  LayoutList,
  PencilLine,
  ClipboardList,
  Mail,
  TicketIcon,
  Library,
  Image,
  LineChart,
  Swords,
  FileText,
  Send,
  Gauge,
  Grid3x3,
  Code,
  Handshake,
  Settings,
  Plug,
  AtSign,
  KeyRound,
  Puzzle,
  Users,
  HardDrive,
  Crown,
  Radar,
  AppWindow,
  GitBranch,
  ShieldCheck,
  Palette,
  AlertTriangle,
  Archive,
  BookMarked,
  Eye,
  Crosshair,
  Network,
  Lock,
  Newspaper,
} from "lucide-react";
import { companyWorkspaceHref } from "@/lib/company-workspace";

export interface AreaNavItem {
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  href: string;
  enterprise?: boolean;
  comingSoon?: boolean;
  /** Renders as a subordinate/nested item beneath the preceding primary entry. */
  indent?: boolean;
  description?: string;
  /** Optional section heading rendered above this item when it differs from the previous item's section. */
  section?: string;
}

export type AreaId = "home" | "research" | "product" | "marketing" | "sales" | "settings";

export interface AppArea {
  id: AreaId;
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  /** Landing page for the area — what the header tab links to. */
  hubHref: string;
  /** Areas shown as labeled tabs in the header. Settings is reached via the gear instead. */
  inHeader: boolean;
  items: AreaNavItem[];
}

export interface BuildAreasOptions {
  isEnterprise: boolean;
  isAdminUser: boolean;
  isGlobalAdmin: boolean;
}

/**
 * The app's top-level information architecture: the value chain
 * Home → Research → Product → Marketing → Sales, plus Admin & Settings
 * behind the header gear. Each area owns a short contextual sidebar;
 * the header switches between areas.
 */
export function buildAreas({ isEnterprise, isAdminUser, isGlobalAdmin }: BuildAreasOptions): AppArea[] {
  return [
    {
      id: "home",
      label: "Home",
      icon: Home,
      hubHref: "/app",
      inHeader: true,
      items: [
        { label: "Home", icon: Home, href: "/app", description: "Your company at a glance: signals, summary, and what needs attention." },
        { label: "Briefings", icon: Newspaper, href: "/app/briefings", description: "Executive and market intelligence briefings, with one schedule for every recurring report and digest." },
        { label: "Ask Orbit", icon: Brain, href: "/app/ask-orbit", enterprise: true, description: "Question your existing intelligence records and verify every answer against its sources." },
        { label: "Needs Attention", icon: Inbox, href: "/app/inbox", description: "One queue for approvals, failures, stale data, signals, and action items across every area." },
        { label: "Getting Started", icon: Rocket, href: "/app/getting-started" },
      ],
    },
    {
      id: "research",
      label: "Research",
      icon: Telescope,
      hubHref: "/app/dashboard",
      inHeader: true,
      // Grouped into scannable sections (Workspace / Analysis / Signals /
      // Insights / Sources) so the long Research surface reads as a handful
      // of clusters rather than a flat 16-item list.
      items: [
        { label: "Overview", icon: LayoutDashboard, href: "/app/dashboard", section: "Workspace" },
        { label: "Company Profile", icon: Building2, href: "/app/company-profile", section: "Workspace", description: "Your company workspace: profile, analysis, recommendations, summary, GTM plan, and messaging as tabs." },
        { label: "Competitors", icon: Target, href: "/app/competitors", section: "Workspace" },
        { label: "Action Items", icon: Lightbulb, href: "/app/action-items", section: "Analysis", description: "AI recommendations, gaps, and roadmap suggestions in one list." },
        { label: "Activity", icon: Activity, href: "/app/activity", section: "Signals" },
        { label: "SEO & Share of Voice", icon: LineChart, href: "/app/seo-dashboard", section: "Signals", description: "Keyword rankings (SERP) and competitive share-of-voice tracking." },
        { label: "Positioning Map", icon: Map, href: "/app/positioning-map", section: "Insights" },
        { label: "Visualizations", icon: BarChart2, href: "/app/insights/visualizations", section: "Insights" },
        { label: "Outcomes & Orbit Score", icon: Gauge, href: "/app/insights/outcomes", section: "Insights", description: "ROI dashboard: Orbit Score, GA4 analytics, and outcome trends." },
        // Data Sources and Intelligence Health are one page now (old URLs redirect).
        { label: "Sources & Freshness", icon: Database, href: "/app/sources", section: "Sources", description: "What feeds your intelligence and how fresh it is; refresh sources and follow jobs." },
        { label: "Documents", icon: BookOpen, href: "/app/documents", section: "Sources" },
      ],
    },
    {
      id: "product",
      label: "Product",
      icon: Package,
      hubHref: "/app/products",
      inHeader: true,
      items: [
        {
          label: "Products",
          icon: Package,
          href: "/app/products",
          description: "Portfolio of products — each generates battlecards, one-sheets, GTM plans, roadmaps, and exec summaries.",
        },
        {
          label: "Collateral",
          icon: FolderOpen,
          href: "/app/products/collateral",
          description: "Every product's generated strategy and go-to-market artifacts in one view.",
        },
      ],
    },
    {
      id: "marketing",
      label: "Marketing",
      icon: Megaphone,
      hubHref: "/app/marketing",
      inHeader: true,
      items: [
        { label: "Marketing Home", icon: Megaphone, href: "/app/marketing" },
        // Schedule: one page whose views (Calendar, Board, Social, Queue,
        // Briefs) replace the four separate scheduling pages; the campaign
        // filter carries across views. Old URLs redirect.
        { label: "Schedule", icon: CalendarRange, href: "/app/marketing/schedule", enterprise: true, section: "Calendar", description: "Every scheduled post, email and brief: Calendar, Board, Social, Queue and Briefs views with one campaign filter." },
        // GTM Plan and Messaging Framework live as tabs in the company
        // workspace (Research → Company Profile); these are shortcuts to them.
        { label: "Messaging Framework", icon: MessageCircle, href: companyWorkspaceHref("messaging"), section: "Plan", description: "AI-generated messaging and positioning built from your competitive gaps. Opens in the company workspace." },
        { label: "GTM Plan", icon: Rocket, href: companyWorkspaceHref("gtm-plan"), section: "Plan", description: "A strategic go-to-market plan derived from your competitive analysis. Opens in the company workspace." },
        { label: "Personas", icon: UserCircle, href: "/app/marketing/personas", section: "Plan", description: "Define buyer personas and ICPs to ground content in your audience." },
        { label: "Market Segments", icon: Gauge, href: "/app/marketing/market-segments", enterprise: true, section: "Plan", description: "Quantified market segments: AI-estimated TAM/SAM, priority ranking, and Needs Maps." },
        { label: "Opportunity Matrix", icon: Grid3x3, href: "/app/marketing/opportunity-matrix", enterprise: true, section: "Plan", description: "Rank GTM focus: segments × needs × channels scored on ROI, with whitespace detection." },
        { label: "Market Study Wizard", icon: Telescope, href: "/app/marketing/market-studies", enterprise: true, section: "Plan", description: "Brief or URL → segments, TAM/SAM, opportunity matrix, and executive summary in one run." },
        { label: "Solution Areas", icon: Layers, href: "/app/marketing/solution-areas", enterprise: true, section: "Plan", description: "Organize messaging and content around your core solution themes." },
        ...(isEnterprise
          ? [{ label: "Marketing Projects", icon: Gem, href: "/app/marketing/projects", enterprise: true, section: "Plan", description: "Strategic, multi-activity marketing plans across 14 categories." }]
          : []),
        { label: "Campaigns", icon: LayoutList, href: "/app/marketing/campaigns", enterprise: true, section: "Create", description: "Coordinate multi-channel campaigns and generate their content." },
        { label: "Content Briefs", icon: FileText, href: "/app/marketing/schedule?view=briefs", enterprise: true, section: "Create", indent: true, description: "Browse and manage all content briefs across calendars, including LinkedIn Digest briefs. Opens the Schedule's Briefs view." },
        { label: "Composer", icon: PencilLine, href: "/app/marketing/composer", enterprise: true, section: "Create", description: "Draft and refine individual social posts with AI assistance." },
        { label: "Email Newsletters", icon: Mail, href: "/app/marketing/email-newsletters", enterprise: true, section: "Create", description: "AI-generated newsletter content grounded in your intelligence." },
        { label: "Email Sends", icon: Send, href: "/app/marketing/sends", enterprise: true, section: "Create", indent: true, description: "Delivery tracking: send status and sender addresses." },
        { label: "Event Promotion", icon: TicketIcon, href: "/app/marketing/conferences", enterprise: true, section: "Create", description: "Coordinated social promotion for an event: anchor posts plus a post and graphic per session." },
        { label: "Themes Hub", icon: Target, href: "/app/marketing/planning-hub", enterprise: true, section: "Create", description: "Plan every piece of marketing for a solution-area theme or campaign in one view." },
        { label: "Brand & Voice", icon: Palette, href: "/app/marketing/brand-voice", section: "Libraries", description: "Company, personal and social account voices, plus brand colors and fonts." },
        { label: "Digital/Web Assets", icon: Library, href: "/app/marketing/content-library", enterprise: true, section: "Libraries", description: "Central repository for URLs, articles, and web-based content." },
        { label: "Visual/Brand Assets", icon: Image, href: "/app/marketing/brand-library", enterprise: true, section: "Libraries", description: "Manage approved images, logos, and visual brand identity." },
        { label: "Performance", icon: LineChart, href: "/app/marketing/performance", enterprise: true, section: "Measure", description: "Track link clicks and content performance across channels." },
        { label: "Contacts", icon: Users, href: "/app/marketing/contacts", enterprise: true, section: "Contacts", description: "First-party contacts with lifecycle stage and activity timeline." },
        { label: "Audiences & Consent", icon: ShieldCheck, href: "/app/marketing/audiences", enterprise: true, section: "Contacts", indent: true, description: "Audiences, recipient lists, subscription preferences (with HubSpot sync) and suppressions." },
        { label: "Lead Scoring", icon: Target, href: "/app/marketing/lead-scoring", enterprise: true, section: "Contacts", indent: true, description: "Rule-based lead scoring with AI-suggested rules and lifecycle stage transitions." },
        { label: "Workflows", icon: GitBranch, href: "/app/marketing/workflows", enterprise: true, section: "Contacts", indent: true, description: "Automated contact workflows triggered by events, audiences, or lead scores." },
      ],
    },
    {
      id: "sales",
      label: "Sales",
      icon: Handshake,
      hubHref: "/app/sales",
      inHeader: true,
      items: [
        { label: "Sales Home", icon: Handshake, href: "/app/sales" },
        { label: "Win / Loss", icon: BarChart2, href: "/app/sales/win-loss", description: "Evidence-based outcome logging, HubSpot review, and cited competitive themes." },
        { label: "Outreach", icon: Send, href: "/app/sales/outreach", description: "Goal-driven outbound campaigns: prospect, score, draft in your voice, and sequence follow-ups — you approve every send." },
        { label: "Battle Cards", icon: Swords, href: "/app/battlecards", description: "Competitive one-pagers for sellers — generated per product in the Product area." },
        { label: "Reports", icon: FileText, href: "/app/reports" },
        { label: "Relationship Plans", icon: Handshake, href: "/app/relationship-reports" },
        { label: "Assessments", icon: ClipboardList, href: "/app/assessments" },
      ],
    },
    {
      id: "settings",
      label: "Admin & Settings",
      icon: Settings,
      hubHref: "/app/settings",
      inHeader: false,
      items: [
        { label: "Settings", icon: Settings, href: "/app/settings" },
        // Integrations and User Management are Settings tabs (old URLs redirect).
        ...(isAdminUser
          ? [{ label: "Connections", icon: Plug, href: "/app/settings?tab=connections", description: "Every integration in one place: analytics, website, HubSpot, webhooks and more." }]
          : []),
        { label: "Developer Portal", icon: Code, href: "/app/developer", description: "OAuth 2.0 Partner API for third-party integrations." },
        // One-time setup surfaces moved out of the daily-work Marketing menu.
        { label: "Social Accounts", icon: AtSign, href: "/app/marketing/social-accounts", section: "Connections" },
        { label: "Browser Extension", icon: Puzzle, href: "/app/marketing/browser-extension", section: "Connections" },
        ...(isAdminUser
          ? [
              { label: "Team & sign-in", icon: Users, href: "/app/settings?tab=team", section: "Administration", description: "Members, roles, invitations and single sign-on." },
              { label: "Usage & Traffic", icon: LineChart, href: "/app/usage", section: "Administration" },
              { label: "Company Roster", icon: Building2, href: "/app/company-roster", section: "Administration" },
              { label: "Document Storage", icon: HardDrive, href: "/app/admin/spe-storage", section: "Administration" },
            ]
          : []),
        ...(isGlobalAdmin
          ? [
              { label: "Admin Dashboard", icon: Crown, href: "/app/admin", section: "Administration" },
              { label: "Organizations", icon: Building2, href: "/app/admin/organizations", section: "Administration" },
              { label: "OAuth Clients", icon: KeyRound, href: "/app/admin/oauth-clients", section: "Administration" },
              { label: "Platform Credentials", icon: KeyRound, href: "/app/admin/platform-credentials", section: "Administration", description: "Synozur-owned social OAuth apps (X, Meta) used by all tenants." },
              { label: "AI Settings", icon: Brain, href: "/app/admin/ai-settings", section: "Administration" },
            ]
          : []),
      ],
    },
  ];
}

// Route → area classification. Order matters: more specific prefixes are
// checked before broader ones (the Connections pages live under
// /app/marketing/* but belong to Settings).
const SETTINGS_PREFIXES = [
  "/app/settings",
  "/app/users",
  "/app/usage",
  "/app/company-roster",
  "/app/admin",
  "/app/developer",
  "/app/marketing/social-accounts",
  "/app/marketing/browser-extension",
];

const SALES_PREFIXES = ["/app/sales", "/app/sales/outreach", "/app/battlecards", "/app/reports", "/app/relationship-reports", "/app/assessments"];

const PRODUCT_PREFIXES = ["/app/products"];

// "/app/marketing-planner" is the legacy path for Marketing Projects (now
// "/app/marketing/projects"); kept here so the redirect still classifies as
// Marketing.
const MARKETING_PREFIXES = ["/app/marketing", "/app/marketing-planner"];

const RESEARCH_PREFIXES = [
  "/app/dashboard",
  "/app/overview",
  "/app/company-profile",
  "/app/competitors",
  "/app/analysis",
  "/app/recommendations",
  "/app/action-items",
  "/app/activity",
  "/app/intelligence",
  "/app/positioning-map",
  "/app/sources",
  "/app/data-sources",
  "/app/refresh-center",
  "/app/insights",
  "/app/seo-dashboard",
  "/app/executive-summary",
  "/app/documents",
];

function matchesPrefix(path: string, prefixes: string[]): boolean {
  return prefixes.some((p) => path === p || path.startsWith(p + "/") || path.startsWith(p + "?"));
}

export function getActiveAreaId(path: string): AreaId {
  if (matchesPrefix(path, SETTINGS_PREFIXES)) return "settings";
  if (matchesPrefix(path, SALES_PREFIXES)) return "sales";
  if (matchesPrefix(path, PRODUCT_PREFIXES)) return "product";
  if (matchesPrefix(path, MARKETING_PREFIXES)) return "marketing";
  if (matchesPrefix(path, RESEARCH_PREFIXES)) return "research";
  return "home";
}

export function getActiveArea(areas: AppArea[], path: string): AppArea {
  const id = getActiveAreaId(path);
  return areas.find((a) => a.id === id) ?? areas[0];
}
