import {
  Radar, Megaphone, Send, Handshake, GitBranch,
  type LucideIcon,
} from "lucide-react";

export type AreaId = "intelligence" | "campaigns" | "automation" | "outreach" | "product";

export interface ProductArea {
  id: AreaId;
  icon: LucideIcon;
  /** Short name used in navigation and the hero orbit. */
  name: string;
  headline: string;
  summary: string;
  groups: { title: string; items: string[] }[];
}

/**
 * What Orbit does today, area by area. Keep this list honest: only describe
 * capabilities that ship, and mark anything gated as "coming soon".
 */
export const PRODUCT_AREAS: ProductArea[] = [
  {
    id: "intelligence",
    icon: Radar,
    name: "Market intelligence",
    headline: "Know your market before you make a move",
    summary:
      "Orbit watches your competitors' websites, news coverage and search rankings, then tells you what changed, what it means for your positioning, and where the openings are.",
    groups: [
      {
        title: "Watch",
        items: [
          "Automatic monitoring of competitor websites, with change alerts",
          "Competitor news mentions and market signals",
          "SEO keyword rankings and share-of-voice tracking",
        ],
      },
      {
        title: "Understand",
        items: [
          "Positioning and messaging gap analysis against each competitor",
          "Battlecards with Harvey Ball scoring and objection handling",
          "Win/loss analysis by competitor and segment, including HubSpot deals",
        ],
      },
      {
        title: "Decide",
        items: [
          "Market segment sizing, ranking and opportunity matrix",
          "Weekly intelligence briefings and a Briefing Room summary for leadership",
          "Ask Orbit: plain-language questions answered with cited, dated sources",
        ],
      },
    ],
  },
  {
    id: "campaigns",
    icon: Megaphone,
    name: "Campaign development",
    headline: "Turn a campaign brief into a complete plan and content",
    summary:
      "Upload a brief and Orbit fills in the campaign for you to confirm. From there it plans the work, drafts the content in your brand voice, and keeps every piece tied to the campaign it belongs to.",
    groups: [
      {
        title: "Start",
        items: [
          "Upload a campaign brief: Orbit pulls out the details and shows you where each came from",
          "Revise a live campaign from an updated brief, confirming each change and addition",
          "A guided Content Interview for goals, audience and message",
        ],
      },
      {
        title: "Plan",
        items: [
          "A Planning Hub for every campaign and theme",
          "Content briefs that turn into on-brand drafts",
          "Marketing plans with suggested tasks, synced to Microsoft Planner once you approve them",
        ],
      },
      {
        title: "Create",
        items: [
          "Social posts, carousels, newsletters, blog posts, whitepapers, case studies, video scripts and podcast outlines",
          "Repurpose one asset into many formats, with branded graphics",
          "Event and conference promotion with matching graphics, plus product catalog rotations",
        ],
      },
    ],
  },
  {
    id: "automation",
    icon: Send,
    name: "Marketing automation",
    headline: "Schedule once, publish everywhere, and keep your audience clean",
    summary:
      "One calendar holds every post, email and content piece. Orbit publishes on schedule, sends newsletters to the right segments, and keeps contacts and consent in sync with HubSpot.",
    groups: [
      {
        title: "Schedule",
        items: [
          "A master marketing calendar across social, email and content",
          "A Content Advisor that suggests what to schedule next, down to the time of day",
          "Saved personal views for the calendar, campaigns and prospect lists",
        ],
      },
      {
        title: "Publish",
        items: [
          "Direct publishing to X, Facebook and Instagram (LinkedIn coming soon)",
          "SocialPilot bulk export for teams that already use it",
          "Blog drafts sent straight to your website, with hero images and scheduling",
        ],
      },
      {
        title: "Email & contacts",
        items: [
          "Responsive newsletters with A/B testing, sent to lists and segments",
          "HubSpot contact, list and subscription sync",
          "Consent checks, unsubscribe handling and a full contact change history",
        ],
      },
    ],
  },
  {
    id: "outreach",
    icon: Handshake,
    name: "Sales outreach",
    headline: "Go from target account to booked meeting",
    summary:
      "Sales outreach campaigns find the right people, research them, and draft personal email and LinkedIn messages in your voice. You review every message before it goes out.",
    groups: [
      {
        title: "Find",
        items: [
          "Outreach campaigns targeted by persona, role, industry and location",
          "Prospect search with previews first: you choose who to reveal",
          "HubSpot contact sync so sales and marketing work from one list",
        ],
      },
      {
        title: "Prepare",
        items: [
          "Research on each prospect and their company",
          "Messaging briefs for each audience segment",
          "Clear meeting goals and next steps for every campaign",
        ],
      },
      {
        title: "Engage",
        items: [
          "Email and LinkedIn drafts in your voice, sent from your Outlook mailbox",
          "Follow-up cadences with a clear list of what to send next",
          "Conference meeting planning, with calendar invites sent only after you review them",
        ],
      },
    ],
  },
  {
    id: "product",
    icon: GitBranch,
    name: "Product management",
    headline: "Build what the market is actually asking for",
    summary:
      "Connect your roadmap to what competitors ship and what customers ask for, so priorities come from evidence rather than the loudest voice in the room.",
    groups: [
      {
        title: "Plan",
        items: [
          "Product roadmap and release planning",
          "Feature catalog with competitive feature tracking",
        ],
      },
      {
        title: "Prioritize",
        items: [
          "Roadmap recommendations based on market intelligence",
          "Customer feedback collection and voting",
        ],
      },
      {
        title: "Share",
        items: [
          "Product-scoped reports and PDF exports",
          "Roadmap and feature CSV exports",
        ],
      },
    ],
  },
];

/** The end-to-end loop shown under the hero. */
export const GTM_LOOP = [
  { title: "Understand", desc: "Monitor competitors and size your market" },
  { title: "Plan", desc: "Turn a brief into a campaign plan" },
  { title: "Create", desc: "Draft on-brand content in every format" },
  { title: "Publish", desc: "Schedule social, email and web content" },
  { title: "Engage", desc: "Reach prospects and book meetings" },
  { title: "Learn", desc: "Track results and feed them back in" },
];

export const INTEGRATIONS = [
  "HubSpot",
  "Microsoft Entra ID",
  "Outlook mail & calendar",
  "Microsoft Planner",
  "SharePoint Embedded",
  "LinkedIn",
  "X",
  "Facebook",
  "Instagram",
  "SocialPilot",
  "SendGrid",
  "Apollo",
  "Google Analytics",
  "Your website",
];
