import { useState, useRef, KeyboardEvent, useCallback, useMemo, useEffect } from "react";
import { PersonalViewControls } from "@/components/personal-view-controls";
import { usePersonalViews } from "@/hooks/use-personal-views";
import { prospectViewSchema, prospectViewDefaults } from "@/lib/personal-view-schemas";
import { Link, useParams, useLocation, useSearch } from "wouter";
import SavedOutreachDrafts from "@/components/sales/saved-outreach-drafts";
import NewProspectClassification, { newProspectClassificationPayload, type NewProspectClassificationValue } from "@/components/sales/new-prospect-classification";
import CampaignNextSteps, { CampaignSummary, useCampaignSnapshotInvalidation, type CampaignNextStep } from "@/components/sales/campaign-next-steps";
import CampaignOverview from "@/components/sales/campaign-overview";
import CampaignMarketNotice from "@/components/sales/campaign-market-notice";
import CampaignMoveMarketDialog from "@/components/sales/campaign-move-market-dialog";
import CampaignWorkspaceTabs, { type CampaignWorkspaceTab } from "@/components/sales/campaign-workspace-tabs";
import CampaignContactActions from "@/components/sales/campaign-contact-actions";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Plus,
  Sparkles,
  Loader2,
  CalendarDays,
  UserPlus,
  PenLine,
  Mail,
  Linkedin,
  ShieldAlert,
  ShieldCheck,
  Send,
  ExternalLink,
  Download,
  TrendingUp,
  Radar,
  Pencil,
  X,
  Search,
  Upload,
  Copy,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  UserSearch,
  Scissors,
  MoreHorizontal,
  Archive,
  Trash2,
  Pause,
  Play,
  Megaphone,
  ArrowRightLeft,
} from "lucide-react";
import AppLayout from "@/components/layout/AppLayout";
import ConferenceMeetings from "@/components/sales/conference-meetings";
import OutreachContactContext from "@/components/sales/outreach-contact-context";
import NewProspectDialog from "@/components/sales/new-prospect-dialog";
import QuickCommunicationLog, { ExternalCommunicationBadge, type ExternalActivitySummary } from "@/components/sales/quick-communication-log";
import BulkMessagingEditor from "@/components/sales/bulk-messaging-editor";
import BulkCampaignRemoval from "@/components/sales/bulk-campaign-removal";
import RemovedCampaignContacts from "@/components/sales/removed-campaign-contacts";
import CampaignMessagingBriefs from "@/components/sales/campaign-messaging-briefs";
import { OutreachPreflightCancelled, useOutreachPreflight } from "@/components/sales/outreach-preflight";
import { fetchOutreachContext, matchesAssignedMessagingGroup, matchesContactFamiliarity, useOutreachContext } from "@/components/sales/use-outreach-context";
import { generateWithOutreachReview, isOutreachContextError } from "@/components/sales/outreach-generation";
import { messagingGroups, messagingGroupLabels, contactFamiliarities, familiarityLabels, type ContactFamiliarity } from "@shared/outreach-context";
import type { MessagingGroup } from "@/components/sales/use-outreach-context";
import { useCampaignClassification } from "@/components/sales/use-campaign-classification";
import { classificationSearchText, meetingPriorityRank } from "@/components/sales/campaign-classification-helpers";
import ProspectScoreDialog, { ProspectScoreButton } from "@/components/sales/prospect-score-dialog";
import { ClassificationToolbar, ClassificationRows, ClassificationSelect, ClassificationBadges, ClassificationSource, ClassificationEditor } from "@/components/sales/campaign-classification";
import { campaignSourceLabel, type CampaignClassification } from "@shared/campaign-classification";
import ComposeClarificationDialog from "@/components/sales/compose-clarification";
import { CompanyIntelComposeControl, companyIntelKey, effectiveIncludeCompanyIntel, type CompanyIntelResponse } from "@/components/sales/company-intel-compose-control";
import { useComposeClarifications } from "@/hooks/use-compose-clarifications";
import PasteContactsDialog, { type ParsedContact } from "@/components/sales/paste-contacts-dialog";
import EmailThreadDialog from "@/components/sales/email-thread-dialog";
import ContactEditDialog from "@/components/sales/contact-edit-dialog";
import ContactMeetingIndicator, { type DirectoryMeeting } from "@/components/sales/contact-meeting-indicator";
import ApolloRevealPreview, { apolloPreviewPlacement } from "@/components/sales/apollo-reveal-preview";
import HubspotCompanySearch, { DiscoveryHubspotCheck } from "@/components/sales/hubspot-company-search";
import DiscoveryImportSettings from "@/components/sales/discovery-import-settings";
import { useHubspotPreview, type InterpretedProspectRequest } from "@/components/sales/use-hubspot-preview";
import ProspectRequestSummary from "@/components/sales/prospect-request-summary";
import CampaignDraftingBrief from "@/components/sales/campaign-drafting-brief";
import { MissingReachBadges, roleLine } from "@/components/sales/contact-reach";
import { PendingDraftsDialog } from "@/components/sales/pending-drafts-dialog";
import { BatchDraftButton, DraftBatchPanel, pendingDraftsKey, useLatestDraftBatch, usePendingDrafts, type PendingDraft } from "@/components/sales/batch-drafting";
import { SharpenDiffPanel } from "@/components/SharpenDiffPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { CollateralPackCard, collateralTitle, useCollateralPack } from "@/components/sales/collateral-pack";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, ApiError } from "@/lib/queryClient";
import { getTabMarketId, getTabTenantId } from "@/lib/tabContext";
import { useUser } from "@/lib/userContext";
import { parseCSV } from "@/lib/csv-export";
import {
  buildLinkedInDeepLinks,
  linkedinCharLimit,
  isValidLinkedInProfileUrl,
  LINKEDIN_FORMAT_LABELS,
  type LinkedInFormat,
  type OutreachIntent,
} from "@shared/linkedin-outreach";
import type { ApolloRevealPreview as ApolloRevealPreviewType } from "@shared/apollo-reveal";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { CampaignBriefUpdate, replaceProposal, addProposal, appendProposal, type BriefProposal, type AcceptedBriefChanges } from "@/components/campaigns/CampaignBriefUpdate";
import { matchPersonaIds } from "@/components/campaigns/CampaignBriefImport";
import type { ExtractedCampaignBrief } from "@shared/campaign-brief";

interface OutreachCampaign {
  id: string;
  marketId?: string | null;
  name: string;
  goalType: string;
  salesGoal: string | null;
  status: string;
  channels: string[] | null;
  eventDate: string | null;
  productId: string | null;
  conferenceId: string | null;
  marketingCampaignId?: string | null;
  targetPersonaIds: string[] | null;
  targetingFilter: {
    geographies?: string[];
    industries?: string[];
    segments?: string[];
    namedAccounts?: string[];
    targetRoles?: string[];
  } | null;
  interview?: { goal?: string; message?: string; callToAction?: string; notes?: string } | null;
  draftingNotes?: string | null;
  createdBy: string;
}

interface ConferenceSummary {
  id: string;
  name: string;
  startDate: string | null;
  location: string | null;
  status: string;
}

interface Product {
  id: string;
  name: string;
  isBaseline: boolean;
}

interface Persona {
  id: string;
  name: string;
  role: string | null;
  isIcp?: boolean;
}

/** Simple chip/tag input: press Enter or comma to add, X to remove. */
function TagInput({
  value,
  onChange,
  placeholder,
  testId,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  testId?: string;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  function commit() {
    const trimmed = draft.trim().replace(/,$/, "").trim();
    if (trimmed && !value.includes(trimmed)) {
      onChange([...value, trimmed]);
    }
    setDraft("");
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commit();
    } else if (e.key === "Backspace" && !draft && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  }

  return (
    <div
      className="flex flex-wrap gap-1.5 min-h-9 border rounded-md px-2.5 py-1.5 focus-within:ring-1 focus-within:ring-ring cursor-text"
      onClick={() => inputRef.current?.focus()}
    >
      {value.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 bg-secondary text-secondary-foreground text-xs rounded px-1.5 py-0.5"
        >
          {tag}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onChange(value.filter((t) => t !== tag)); }}
            className="hover:text-destructive"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}
      <input
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={commit}
        placeholder={value.length === 0 ? placeholder : ""}
        className="flex-1 min-w-[120px] bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        data-testid={testId}
      />
    </div>
  );
}

interface Prospect {
  id: string;
  /** Shared marketing contact this campaign membership points at. */
  contactId?: string;
  firstName?: string | null;
  lastName?: string | null;
  externalActivitySummary?: ExternalActivitySummary;
  messagingGroup?: MessagingGroup | null;
  messagingGroupAutomatic?: boolean;
  familiarity?: ContactFamiliarity;
  classification?: CampaignClassification | null;
  meeting?: DirectoryMeeting | null;
  meetingTimezone?: string | null;
  calendarInvitation?: { status: string } | null;
  name: string;
  title: string | null;
  companyName: string | null;
  email: string | null;
  linkedinUrl: string | null;
  icpScore: number | null;
  status: string;
  source: string | null;
  hubspotContactId: string | null;
  disqualifiedReason: string | null;
  researchDossier: string | null;
  signals?: { discoveryConfidence?: "verified" | "reconfirm" | null; industry?: string; geography?: string; segment?: string; [key: string]: unknown } | null;
  scoreBreakdown?: {
    signals?: {
      key: string;
      label: string;
      weight: number;
      matched: boolean;
      note?: string;
      /** True when the prospect has no data for this signal (unknown, not a mismatch). */
      absent?: boolean;
    }[];
    total?: number;
    threshold?: number;
    matchedPersonaName?: string | null;
    /** Prospect appears to be at a consulting/SI/agency firm — possible partner/channel. */
    partnerFit?: boolean;
    partnerFitNote?: string;
    /** Role was matched via AI/semantic fallback, not literal substring. */
    semanticRoleMatch?: boolean;
  } | null;
}

interface HubspotContact {
  hubspotContactId: string;
  name: string;
  email: string | null;
  jobTitle: string | null;
  company: string | null;
  alreadyOnCampaign: boolean;
}

interface MarketingTouch {
  sendId: string;
  subject: string | null;
  sentAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  status: string;
}

interface ComplianceFlag {
  kind: "cliche" | "banned_phrase" | "suppression" | "self_email" | "can_spam" | "collateral_link";
  detail: string;
}
interface Compliance {
  pass: boolean;
  flags: ComplianceFlag[];
  suggestedFixes: string[];
}
export interface Touch {
  id: string;
  channel: "email" | "linkedin";
  linkedinFormat?: LinkedInFormat | null;
  intent?: OutreachIntent | null;
  stepNumber: number;
  subject: string | null;
  body: string | null;
  status: string;
  complianceFlags: Compliance | null;
  /** The collateral-pack item this draft features, if any. */
  resourceId?: string | null;
}

interface DiscoveryCandidate {
  name: string;
  title: string | null;
  companyName: string | null;
  email: string | null;
  linkedinUrl: string | null;
  geography: string | null;
  industry: string | null;
  segment: string | null;
  sourceUrl: string | null;
  confidence?: "verified" | "reconfirm" | null;
  source: "web" | "salesnav" | "apollo";
}
interface ScoredDiscoveryCandidate {
  candidate: DiscoveryCandidate;
  scored: { score: number; qualified: boolean; disqualified: boolean };
}
interface ApolloDiagnostics {
  personTitles: string[];
  locations: string[];
  industries: string[];
  employeeRanges: string[];
  namedAccounts: string[];
  skippedSegments: string[];
}
interface DiscoverResult {
  backend: "web" | "salesnav" | "apollo";
  interpretedRequest?: InterpretedProspectRequest | null;
  candidates: ScoredDiscoveryCandidate[];
  apolloPreviews?: ApolloRevealPreviewType[];
  /** "broadened" when the previews came from a relaxed (same-industry) retry. */
  apolloPreviewScope?: "exact" | "broadened";
  apolloOffTopicWithheldCount?: number;
  foundCount: number;
  droppedCount: number;
  /** Set when the primary backend returned 0 results and was retried with a fallback. */
  fallbackReason?: string;
  /** Filters actually sent to Apollo when it returned 0 results. */
  apolloDiagnostics?: ApolloDiagnostics;
  expansionSummary?: { seedCompanies: string[]; expandedCount: number };
  /** Set when the strict query returned 0 and a broader retry produced results. */
  relaxationApplied?: string;
  /** What the intent-expansion pass added to the targeting before searching. */
  intentExpansion?: { addedGeographies: string[]; addedIndustries: string[]; addedRoles: string[]; method: "ai" | "static" | "none" };
  /** Companies-first (event campaigns): the fitting orgs that seeded the people lookup. */
  accountCluster?: string[];
}
interface DiscoveryBackend {
  id: "web" | "salesnav" | "apollo";
  label: string;
  available: boolean;
  reason: string;
}

const STATE_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  new: "outline",
  researched: "secondary",
  draft_pending_approval: "secondary",
  sent: "default",
  awaiting_reply: "default",
  replied: "default",
  cadence_step_due: "secondary",
  dormant: "destructive",
};

function scoreColor(score: number | null): string {
  if (score == null) return "text-muted-foreground";
  if (score >= 70) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 50) return "text-amber-600 dark:text-amber-400";
  return "text-muted-foreground";
}

const FLAG_HARD = new Set(["suppression", "self_email"]);

const STATUS_GROUPS: Record<string, string[]> = {
  all: [],
  new: ["new"],
  researched: ["researched", "draft_pending_approval", "sent"],
  action: ["awaiting_reply", "cadence_step_due"],
  replied: ["replied"],
  dormant: ["dormant"],
  disqualified: ["disqualified"],
};

const STATUS_TAB_LABELS: Record<string, string> = {
  all: "All",
  new: "New",
  researched: "In progress",
  action: "Action needed",
  replied: "Replied",
  dormant: "Dormant",
  disqualified: "Disqualified",
};

type ProspectSortKey = "name" | "company" | "score" | "status" | "source" | "priority";

function SortIcon({ col, sortKey, sortDir }: { col: ProspectSortKey; sortKey: ProspectSortKey; sortDir: "asc" | "desc" }) {
  if (sortKey !== col) return <ChevronsUpDown className="ml-1 inline h-3 w-3 opacity-30" />;
  return sortDir === "asc"
    ? <ChevronUp className="ml-1 inline h-3 w-3" />
    : <ChevronDown className="ml-1 inline h-3 w-3" />;
}

/** Small badge shown when a web-discovered prospect has a confidence flag. */
function DiscoveryConfidenceBadge({ confidence }: { confidence?: "verified" | "reconfirm" | null }) {
  if (!confidence) return null;
  if (confidence === "verified") {
    return (
      <span
        className="inline-flex items-center gap-0.5 rounded px-1 py-0 text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800"
        data-testid="badge-discovery-verified"
        title="Title and company verified via public sources"
      >
        <ShieldCheck className="w-2.5 h-2.5" /> Verified
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-0.5 rounded px-1 py-0 text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800"
      data-testid="badge-discovery-reconfirm"
      title="Title or company may need re-checking before outreach"
    >
      <ShieldAlert className="w-2.5 h-2.5" /> Re-confirm
    </span>
  );
}

function initEditForm(c: OutreachCampaign) {
  return {
    name: c.name,
    goalType: c.goalType,
    status: c.status,
    salesGoal: c.salesGoal ?? "",
    productId: c.productId ?? "",
    conferenceId: c.conferenceId ?? "",
    marketingCampaignId: c.marketingCampaignId ?? "",
    targetPersonaIds: c.targetPersonaIds ?? [],
    channels: c.channels ?? [],
    geographies: c.targetingFilter?.geographies ?? [],
    industries: c.targetingFilter?.industries ?? [],
    segments: c.targetingFilter?.segments ?? [],
    namedAccounts: c.targetingFilter?.namedAccounts ?? [],
    targetRoles: c.targetingFilter?.targetRoles ?? [],
  };
}

type EditForm = ReturnType<typeof initEditForm>;

// ---------------------------------------------------------------------------
// ApolloFallbackNotice — shown when Apollo returned 0 and we fell back to web
// ---------------------------------------------------------------------------

function ApolloFallbackNotice({
  reason,
  diagnostics,
}: {
  reason: string;
  diagnostics?: ApolloDiagnostics;
}) {
  const [expanded, setExpanded] = useState(false);

  const hints: string[] = [];
  if (diagnostics) {
    if (diagnostics.personTitles.length > 0) {
      hints.push(
        `Roles searched: ${diagnostics.personTitles.join(", ")} — try fewer or broader titles in your ICP persona.`,
      );
    }
    if (diagnostics.industries.length > 0) {
      hints.push(
        `Industries searched: ${diagnostics.industries.join(", ")} — try removing or simplifying the industry keywords.`,
      );
    }
    if (diagnostics.employeeRanges.length > 0) {
      hints.push(
        `Company size filter applied (${diagnostics.employeeRanges.join(", ")} employees) — try broadening the segment labels in your ICP.`,
      );
    }
    if (diagnostics.skippedSegments.length > 0) {
      hints.push(
        `Company size segments not sent to Apollo: ${diagnostics.skippedSegments.join(", ")} — Apollo filters by headcount, not AUM or revenue.`,
      );
    }
    if (diagnostics.locations.length > 0) {
      hints.push(
        `Location filter: ${diagnostics.locations.join(", ")} — try broadening or removing the geography filter.`,
      );
    }
    if (diagnostics.namedAccounts.length > 0) {
      hints.push(
        `Named accounts filter active (${diagnostics.namedAccounts.length} companies) — Apollo may not have contacts on file for all of them.`,
      );
    }
    if (hints.length === 0) {
      hints.push("No filters were sent — Apollo may simply have no contacts for this combination.");
    }
  }

  return (
    <div
      className="rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
      data-testid="discovery-fallback-notice"
    >
      <div className="flex items-start justify-between gap-2">
        <span>{reason}</span>
        {diagnostics && (
          <button
            onClick={() => setExpanded((v) => !v)}
            className="shrink-0 underline underline-offset-2 hover:no-underline font-medium"
            data-testid="discovery-fallback-why-toggle"
          >
            {expanded ? "Hide hints" : "Why?"}
          </button>
        )}
      </div>
      {expanded && hints.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-amber-200 dark:border-amber-700 pt-2 list-none" data-testid="discovery-fallback-hints">
          {hints.map((h, i) => (
            <li key={i} className="flex gap-1.5">
              <span className="shrink-0 mt-0.5">•</span>
              <span>{h}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function OutreachCampaignDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useUser();
  const [adding, setAdding] = useState(false);
  const [campaignTab, setCampaignTab] = useState<CampaignWorkspaceTab>("prospects");
  const [newClassification, setNewClassification] = useState<NewProspectClassificationValue>({});
  const [meetingContact, setMeetingContact] = useState<{ campaignId: string; contactId: string } | null>(null);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [moveMarketOpen, setMoveMarketOpen] = useState(false);
  const [dossier, setDossier] = useState<Prospect | null>(null);
  const [scoreContact, setScoreContact] = useState<{ scope: string; person: Prospect } | null>(null);
  const scoreScope = JSON.stringify([getTabTenantId(), user?.id, id]);
  const [marketingTouchesExpanded, setMarketingTouchesExpanded] = useState(true);
  const [form, setForm] = useState({ name: "", title: "", companyName: "", email: "", linkedinUrl: "" });

  // Edit campaign dialog state.
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<EditForm | null>(null);

  // Edit prospect dialog state.
  const [editingProspect, setEditingProspect] = useState<Prospect | null>(null);
  const [editContactScope, setEditContactScope] = useState("");

  // Draft review dialog state.
  const [draft, setDraft] = useState<Touch | null>(null);
  const [draftProspect, setDraftProspect] = useState<Prospect | null>(null);
  // One-after-another review of every pending draft in the campaign.
  const [reviewQueue, setReviewQueue] = useState<{ drafts: PendingDraft[]; index: number } | null>(null);
  const [allDraftsOpen, setAllDraftsOpen] = useState(false);
  const [savedDraftContact, setSavedDraftContact] = useState<{ person: Prospect; scope: string; draftId?: string } | null>(null);
  const draftSearch = useSearch();
  const handledDraftLink = useRef("");
  const [historyContact, setHistoryContact] = useState<Prospect | null>(null);
  const draftOutreachContext = useOutreachContext(draftProspect?.id ?? null);
  const canEditOutreach = ["Analyst", "Domain Admin", "Global Admin"].includes(user?.role ?? "");
  // Sales and Marketing edit the same contact record; link to Marketing's full
  // view (timeline, lifecycle, HubSpot) when this tenant has Contacts.
  const marketingContactsEnabled = useFeatureFlag("marketingContacts");
  // Contacts search matches email, first name, last name or company — not a
  // joined full name — so search by email, else one stored name part, else
  // the first word of an older display name.
  const contactRecordHref = (p: Pick<Prospect, "email" | "name" | "firstName" | "lastName">) => {
    const query = p.email?.trim() || p.lastName?.trim() || p.firstName?.trim() || p.name?.trim().split(/\s+/)[0];
    return marketingContactsEnabled && query ? `/app/marketing/contacts?search=${encodeURIComponent(query)}` : undefined;
  };
  // Which collateral-pack item the next draft features ("auto" = next in pack).
  const collateralQuery = useCollateralPack(id);
  const collateralPack = collateralQuery.data ?? [];
  const [composeCollateral, setComposeCollateral] = useState("auto");
  useEffect(() => {
    // A chosen item that left the pack falls back to the next in pack.
    if (composeCollateral !== "auto" && composeCollateral !== "none" && collateralQuery.data && !collateralQuery.data.some((item) => item.id === composeCollateral)) {
      setComposeCollateral("auto");
    }
  }, [collateralQuery.data, composeCollateral]);
  const featuredCollateral = (resourceId?: string | null) => resourceId ? collateralPack.find((item) => item.id === resourceId) ?? null : null;
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [sharpenResult, setSharpenResult] = useState<{ body: string; subject: string | null; changelog: string[] } | null>(null);
  const [sharpenOriginal, setSharpenOriginal] = useState<{ body: string; subject: string }>({ body: "", subject: "" });
  type ComposeVars = { prospect: Prospect; channel?: "email" | "linkedin"; linkedinFormat?: LinkedInFormat; intent?: OutreachIntent; additionalContext?: string; rememberContext?: boolean; contextFingerprint?: string; collateral?: string; includeCompanyIntel?: boolean; companyIntelFingerprint?: string };
  const composeScope = JSON.stringify([getTabTenantId(), user?.id, id]);
  useCampaignSnapshotInvalidation(id, composeScope);
  useEffect(() => { setEditingProspect(null); }, [composeScope, canEditOutreach]);
  useEffect(() => { setNewClassification({}); setAdding(false); }, [composeScope]);
  const composeScopeRef = useRef(composeScope);
  composeScopeRef.current = composeScope;
  const clarifications = useComposeClarifications<ComposeVars>(composeScope);
  const outreachPreflight = useOutreachPreflight(composeScope);
  const composeRecovery = clarifications.recovery;
  // Save clarification answers for every later draft in this campaign.
  const [rememberClarification, setRememberClarification] = useState(true);
  const [outreachBlocked, setOutreachBlocked] = useState<{ vars: ComposeVars; message: string } | null>(null);

  // Discovery dialog state.
  const [discovering, setDiscovering] = useState(false);
  const [discoverResult, setDiscoverResult] = useState<DiscoverResult | null>(null);
  const [discoverResultGeneration, setDiscoverResultGeneration] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [discoverCompany, setDiscoverCompany] = useState("");
  const [discoverRequest, setDiscoverRequest] = useState("");
  const [discoverResultCompany, setDiscoverResultCompany] = useState("");
  const [apolloRevealBusy, setApolloRevealBusy] = useState(false);
  const discoveryGeneration = useRef(0);
  const [discoveryClassification, setDiscoveryClassification] = useState<NewProspectClassificationValue>({});
  const importScope = JSON.stringify([getTabTenantId(), getTabMarketId(), user?.id, id]);
  const importScopeRef = useRef(importScope);
  importScopeRef.current = importScope;
  useEffect(() => {
    discoveryGeneration.current += 1;
    setDiscovering(false); setDiscoverResult(null); setSelected(new Set());
    setDiscoveryClassification({});
  }, [importScope]);

  // HubSpot import dialog state.
  const [hubspotOpen, setHubspotOpen] = useState(false);
  const [hubspotMode, setHubspotMode] = useState<"search" | "list">("search");
  const hubspotPreview = useHubspotPreview(id, importScope);
  const { contacts: hubspotContacts, searching: hubspotSearching, selected: hubspotSelected, setSelected: setHubspotSelected } = hubspotPreview;
  const [hubspotNotConnected, setHubspotNotConnected] = useState(false);
  const [hubspotNeedsReconnect, setHubspotNeedsReconnect] = useState(false);
  const [hubspotLists, setHubspotLists] = useState<{ listId: string; name: string; memberCount: number }[] | null>(null);
  const [hubspotListsLoading, setHubspotListsLoading] = useState(false);
  const [hubspotSelectedList, setHubspotSelectedList] = useState<string | null>(null);
  useEffect(() => {
    setHubspotOpen(false); setHubspotLists(null); setHubspotSelectedList(null);
    setHubspotNotConnected(false); setHubspotNeedsReconnect(false);
  }, [importScope]);

  // Apollo / CSV import dialog state.
  interface CsvProspectRow {
    name: string;
    title: string;
    companyName: string;
    email: string;
    linkedinUrl: string;
  }
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvRows, setCsvRows] = useState<CsvProspectRow[]>([]);
  const [csvSelected, setCsvSelected] = useState<Set<number>>(new Set());
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvResult, setCsvResult] = useState<{ imported: number; skipped: number } | null>(null);
  const [csvClassification, setCsvClassification] = useState<NewProspectClassificationValue>({});
  useEffect(() => { setCsvClassification({}); setCsvOpen(false); setCsvRows([]); }, [importScope]);
  const [pasteContactsOpen, setPasteContactsOpen] = useState(false);
  const [emailThreadEntry, setEmailThreadEntry] = useState<{ scope: string; target?: Prospect } | null>(null);
  useEffect(() => { setEmailThreadEntry(null); }, [composeScope, canEditOutreach]);
  const csvFileRef = useRef<HTMLInputElement>(null);

  const parseApolloCSV = useCallback((text: string): CsvProspectRow[] => {
    const parsed = parseCSV(text);
    return parsed
      .map((row) => {
        // Apollo export uses "First Name" / "Last Name".
        // Also support generic exports with a "Name" column.
        const firstName = (row["First Name"] || "").trim();
        const lastName = (row["Last Name"] || "").trim();
        const name = firstName || lastName
          ? [firstName, lastName].filter(Boolean).join(" ")
          : (row["Name"] || "").trim();

        // Email: blank out if Apollo marks it as Unavailable.
        const emailStatus = (row["Email Status"] || "").trim();
        const rawEmail = (row["Email"] || row["email"] || "").trim();
        const email = emailStatus === "Unavailable" ? "" : rawEmail;

        return {
          name,
          title: (row["Title"] || row["title"] || "").trim(),
          companyName: (row["Company Name"] || row["Company"] || row["company"] || "").trim(),
          email,
          linkedinUrl: (row["Person Linkedin Url"] || row["LinkedIn URL"] || row["linkedin_url"] || "").trim(),
        };
      })
      .filter((r) => r.name.length > 0);
  }, []);

  const onCsvFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      const rows = parseApolloCSV(text);
      if (rows.length === 0) {
        toast({ title: "No contacts found", description: "The CSV had no rows with a name. Check the file and try again.", variant: "destructive" });
        return;
      }
      setCsvRows(rows);
      setCsvClassification({});
      setCsvSelected(new Set(rows.map((_, i) => i)));
      setCsvResult(null);
      setCsvOpen(true);
    };
    reader.readAsText(file);
    e.target.value = "";
  }, [parseApolloCSV, toast]);

  const importCsvProspects = useCallback(async () => {
    const rows = csvRows.filter((_, i) => csvSelected.has(i));
    if (rows.length === 0) return;
    setCsvImporting(true);
    try {
      const res = await fetch(`/api/sales-outreach/campaigns/${id}/import-csv`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, ...newProspectClassificationPayload(csvClassification) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Import failed");
      setCsvResult({ imported: data.imported, skipped: data.skipped });
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/campaigns", id, "prospects"] });
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setCsvImporting(false);
    }
  }, [csvRows, csvSelected, csvClassification, id, queryClient, toast]);

  const importPastedProspects = useCallback(async (rows: ParsedContact[]) => {
    const res = await apiRequest("POST", `/api/sales-outreach/campaigns/${id}/import-csv`, { rows });
    const data = await res.json();
    queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/campaigns", id, "prospects"] });
    toast({ title: "Contacts added", description: `${data.imported} imported, ${data.skipped} already on this campaign.` });
  }, [id, queryClient, toast]);

  const prospectsKey = ["/api/sales-outreach/campaigns", id, "prospects", getTabTenantId(), getTabMarketId()];
  const campaignKey = ["/api/sales-outreach/campaigns", id];

  const { data: campaign, isLoading } = useQuery<OutreachCampaign>({
    queryKey: campaignKey,
    queryFn: async () => {
      const r = await fetch(`/api/sales-outreach/campaigns/${id}`, { credentials: "include" });
      if (!r.ok) throw new Error("Campaign not found");
      return r.json();
    },
  });

  const { data: products = [] } = useQuery<Product[]>({
    queryKey: ["/api/products", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/products", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  const { data: personas = [] } = useQuery<Persona[]>({
    queryKey: ["/api/personas", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/personas", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  const { data: marketingCampaignList = [] } = useQuery<Array<{ id: string; name: string; status: string }>>({
    queryKey: ["/api/campaigns", getTabMarketId(), "outreach-link-options"],
    queryFn: async () => {
      const r = await fetch("/api/campaigns", { credentials: "include" });
      if (!r.ok) return [];
      const data = await r.json();
      return Array.isArray(data) ? data : [];
    },
  });
  const linkedMarketingCampaign = campaign?.marketingCampaignId
    ? marketingCampaignList.find(c => c.id === campaign.marketingCampaignId) ?? null
    : null;

  const { data: conferenceList = [] } = useQuery<ConferenceSummary[]>({
    queryKey: ["/api/conferences", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/conferences", { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  const { data: marketingTouches = [] } = useQuery<MarketingTouch[]>({
    queryKey: ["/api/sales-outreach/prospects", getTabMarketId(), dossier?.id, "marketing-touches"],
    enabled: !!dossier?.id,
    queryFn: async () => {
      const r = await fetch(`/api/sales-outreach/prospects/${dossier!.id}/marketing-touches`, { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });

  const editCampaign = useMutation({
    mutationFn: async (payload: object) => {
      const res = await apiRequest("PATCH", `/api/sales-outreach/campaigns/${id}`, payload);
      return res.json();
    },
    onSuccess: (updated: OutreachCampaign) => {
      queryClient.setQueryData(campaignKey, updated);
      setEditing(false);
      setEditForm(null);
      toast({ title: "Campaign updated" });
    },
    onError: (err: any) => toast({ title: "Couldn't save changes", description: err?.message, variant: "destructive" }),
  });

  // ── Update from a brief: compare a new/revised brief with this campaign ──
  const buildBriefProposals = (f: ExtractedCampaignBrief): BriefProposal[] => {
    if (!campaign) return [];
    const val = (k: keyof ExtractedCampaignBrief) => f[k]?.value;
    const ev = (k: keyof ExtractedCampaignBrief) => f[k]?.evidence;
    const tf = campaign.targetingFilter ?? {};
    const personaIds = matchPersonaIds(personas, Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v!.value])));
    const channels = Array.isArray(val("channels"))
      ? (val("channels") as string[]).map(c => c.toLowerCase()).flatMap(c => c.includes("linkedin") ? ["linkedin"] : c.includes("email") || c.includes("e-mail") ? ["email"] : [])
      : undefined;
    const eventName = typeof val("eventName") === "string" ? (val("eventName") as string).toLowerCase() : "";
    const event = eventName ? conferenceList.find(c => c.name.toLowerCase().includes(eventName) || eventName.includes(c.name.toLowerCase())) : undefined;
    const currentEvent = conferenceList.find(c => c.id === campaign.conferenceId);
    const out = [
      replaceProposal("name", "Campaign name", campaign.name, val("name"), ev("name")),
      replaceProposal("salesGoal", "Sales goal", campaign.salesGoal, val("goal") ?? val("objective"), ev("goal") ?? ev("objective"), "long"),
      replaceProposal("message", "Key message", campaign.interview?.message, val("message"), ev("message"), "long"),
      replaceProposal("callToAction", "Call to action", campaign.interview?.callToAction, val("callToAction"), ev("callToAction")),
      addProposal("targetPersonaIds", "Target personas", campaign.targetPersonaIds ?? [], personaIds, ev("audience") ?? ev("targetRoles"),
        Object.fromEntries(personas.map(p => [p.id, p.name]))),
      addProposal("targetRoles", "Target roles", tf.targetRoles, val("targetRoles"), ev("targetRoles")),
      addProposal("industries", "Industries", tf.industries, val("industries"), ev("industries")),
      addProposal("geographies", "Locations", tf.geographies, val("geographies"), ev("geographies")),
      addProposal("channels", "Channels", campaign.channels ?? [], channels ? Array.from(new Set(channels)) : undefined, ev("channels"),
        { email: "Email", linkedin: "LinkedIn" }),
      event && event.id !== campaign.conferenceId
        ? { key: "conferenceId", label: "Event", kind: "replace" as const, current: currentEvent?.name ?? "", proposed: event.name, evidence: ev("eventName")! }
        : null,
      replaceProposal("eventDate", "Event date", campaign.eventDate ? new Date(campaign.eventDate).toISOString().split("T")[0] : "", val("eventDate"), ev("eventDate"), "date"),
      appendProposal("notes", "Other requirements", campaign.interview?.notes, [
        typeof val("notes") === "string" ? (val("notes") as string) : null,
        Array.isArray(val("companySize")) ? `Company size: ${(val("companySize") as string[]).join(", ")}` : typeof val("companySize") === "string" ? `Company size: ${val("companySize")}` : null,
      ], ev("notes") ?? ev("companySize") ?? ""),
    ];
    return out.filter((p): p is BriefProposal => !!p && !!p.evidence);
  };
  const briefUpdate = useMutation({
    mutationFn: async (changes: AcceptedBriefChanges) => {
      if (!campaign) throw new Error("Campaign not loaded");
      const str = (k: string) => (typeof changes[k] === "string" ? (changes[k] as string) : undefined);
      const merge = (cur: string[] | null | undefined, k: string) =>
        Array.isArray(changes[k]) ? Array.from(new Set([...(cur ?? []), ...(changes[k] as string[])])) : undefined;
      const payload: Record<string, unknown> = {};
      if (str("name")) payload.name = str("name");
      if (str("salesGoal")) payload.salesGoal = str("salesGoal");
      if (str("eventDate")) payload.eventDate = str("eventDate");
      if (str("conferenceId")) {
        const ev = conferenceList.find(c => c.name === str("conferenceId"));
        if (ev) payload.conferenceId = ev.id;
      }
      const personasMerged = merge(campaign.targetPersonaIds, "targetPersonaIds");
      if (personasMerged) payload.targetPersonaIds = personasMerged;
      const channelsMerged = merge(campaign.channels, "channels");
      if (channelsMerged) payload.channels = channelsMerged;
      const tf = campaign.targetingFilter ?? {};
      const roles = merge(tf.targetRoles, "targetRoles"), inds = merge(tf.industries, "industries"), geos = merge(tf.geographies, "geographies");
      if (roles || inds || geos) {
        payload.targetingFilter = { ...tf, ...(roles && { targetRoles: roles }), ...(inds && { industries: inds }), ...(geos && { geographies: geos }) };
      }
      const interview: Record<string, string> = {};
      if (str("message")) interview.message = str("message")!;
      if (str("callToAction")) interview.callToAction = str("callToAction")!;
      if (str("notes")) interview.notes = [campaign.interview?.notes?.trim(), str("notes")].filter(Boolean).join("\n\n");
      if (Object.keys(interview).length) payload.interview = interview;
      const res = await apiRequest("PATCH", `/api/sales-outreach/campaigns/${id}`, payload);
      return res.json();
    },
    onSuccess: (updated: OutreachCampaign) => {
      queryClient.setQueryData(campaignKey, updated);
      toast({ title: "Campaign updated from the brief" });
    },
    onError: (err: any) => toast({ title: "Couldn't save the changes", description: err?.message, variant: "destructive" }),
  });

  const archiveCampaign = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", `/api/sales-outreach/campaigns/${id}`, { status: "archived" });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Campaign archived" });
      navigate("/app/sales/outreach");
    },
    onError: (err: any) => toast({ title: "Couldn't archive campaign", description: err?.message, variant: "destructive" }),
  });

  const updateCampaignStatus = useMutation({
    mutationFn: async (status: "draft" | "active" | "paused" | "completed") => {
      const res = await apiRequest("PATCH", `/api/sales-outreach/campaigns/${id}`, { status });
      return res.json() as Promise<OutreachCampaign>;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(campaignKey, updated);
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/campaigns"] });
      const label = updated.status === "active"
        ? "Campaign activated"
        : updated.status === "paused"
          ? "Campaign paused"
          : updated.status === "completed"
            ? "Campaign completed"
            : "Campaign moved to draft";
      toast({ title: label });
    },
    onError: (err: any) => toast({ title: "Couldn't update campaign status", description: err?.message, variant: "destructive" }),
  });

  const deleteCampaign = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/sales-outreach/campaigns/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to delete campaign");
      }
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Campaign deleted" });
      navigate("/app/sales/outreach");
    },
    onError: (err: any) => {
      setConfirmDeleteOpen(false);
      toast({ title: "Couldn't delete campaign", description: err?.message, variant: "destructive" });
    },
  });

  function openEdit() {
    if (!campaign) return;
    setEditForm(initEditForm(campaign));
    setEditing(true);
  }

  function submitEdit() {
    if (!editForm) return;
    editCampaign.mutate({
      name: editForm.name,
      goalType: editForm.goalType,
      salesGoal: editForm.salesGoal,
      productId: editForm.productId || null,
      conferenceId: editForm.conferenceId || null,
      marketingCampaignId: editForm.marketingCampaignId || null,
      targetPersonaIds: editForm.targetPersonaIds,
      channels: editForm.channels,
      status: editForm.status,
      targetingFilter: {
        geographies: editForm.geographies,
        industries: editForm.industries,
        segments: editForm.segments,
        namedAccounts: editForm.namedAccounts,
        targetRoles: editForm.targetRoles,
      },
    });
  }

  const { data: prospects = [], isSuccess: prospectsLoaded } = useQuery<Prospect[]>({
    queryKey: prospectsKey,
    queryFn: async () => {
      const r = await fetch(`/api/sales-outreach/campaigns/${id}/prospects`, { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
  });
  const pendingDrafts = usePendingDrafts(id);
  const latestBatch = useLatestDraftBatch(id, canEditOutreach);
  const batchPeople = useMemo(() => new Map(prospects.map(p => [p.id, { title: p.title, companyName: p.companyName, email: p.email, linkedinUrl: p.linkedinUrl }])), [prospects]);
  const batchDraftedCount = (latestBatch.data?.items ?? []).filter(item => item.status === "drafted").length ?? 0;
  const batchStatus = latestBatch.data?.status;
  useEffect(() => {
    // New drafts landed (or the run ended): refresh the review count and statuses.
    queryClient.invalidateQueries({ queryKey: pendingDraftsKey(id) });
    queryClient.invalidateQueries({ queryKey: prospectsKey });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, batchDraftedCount, batchStatus]);

  const uniqueSources = useMemo(() => {
    const s = new Set(prospects.map((p) => p.source).filter(Boolean) as string[]);
    return Array.from(s).sort();
  }, [prospects]);

  const personalViews = usePersonalViews({
    surface: "outreach-prospects", campaignId: id,
    schema: prospectViewSchema(prospectsLoaded ? prospects : undefined), defaults: prospectViewDefaults,
  });
  const [searchQ, setSearchQ] = personalViews.field("searchQ");
  const [statusTab, setStatusTab] = personalViews.field("statusTab");
  const [sourceFilter, setSourceFilter] = personalViews.field("sourceFilter");
  const [messagingGroupFilter, setMessagingGroupFilter] = personalViews.field("messagingGroupFilter");
  const [familiarityFilter, setFamiliarityFilter] = personalViews.field("familiarityFilter");
  const [scoreFilter, setScoreFilter] = personalViews.field("scoreFilter");
  const [sortKey, setSortKey] = personalViews.field("sortKey");
  const [sortDir, setSortDir] = personalViews.field("sortDir");
  const [classificationFilters, setClassificationFilters] = personalViews.field("classification");
  const [classificationGroupBy, setClassificationGroupBy] = personalViews.field("classificationGroupBy");
  function toggleSort(key: ProspectSortKey) {
    if (sortKey === key) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir(key === "score" || key === "priority" ? "desc" : "asc"); }
  }

  useEffect(() => {
    const params = new URLSearchParams(draftSearch);
    const touchId = params.get("draft");
    const prospectId = params.get("prospect");
    const key = JSON.stringify([composeScope, touchId, prospectId]);
    if (!touchId || !prospectId || !canEditOutreach || handledDraftLink.current === key) return;
    const person = prospects.find(p => p.id === prospectId);
    if (!person) return;
    handledDraftLink.current = key;
    setSavedDraftContact({ person, scope: composeScope, draftId: touchId });
  }, [draftSearch, prospects, composeScope, canEditOutreach]);

  // ?prospect=<id> without a draft (e.g. a Marketing contact's campaign
  // membership link) opens that person's contact view — the same view as
  // clicking their name. Looked up in the full list, so saved filters can't
  // hide them; handled once per scope and person.
  const handledProspectLink = useRef("");
  useEffect(() => {
    const params = new URLSearchParams(draftSearch);
    const prospectId = params.get("prospect");
    if (!prospectId || params.get("draft")) return;
    const key = JSON.stringify([composeScope, prospectId]);
    if (handledProspectLink.current === key) return;
    const person = prospects.find(p => p.id === prospectId);
    if (!person) return;
    handledProspectLink.current = key;
    setHistoryContact(person);
  }, [draftSearch, prospects, composeScope]);

  const tabCounts = useMemo(() => {
    const counts: Record<string, number> = { all: prospects.length };
    for (const [tab, statuses] of Object.entries(STATUS_GROUPS)) {
      if (tab === "all") continue;
      counts[tab] = prospects.filter((p) => statuses.includes(p.status)).length;
    }
    return counts;
  }, [prospects]);

  const visibleProspects = useMemo(() => {
    let list = [...prospects];
    const q = searchQ.toLowerCase().trim();
    if (q) list = list.filter((p) => (p.name ?? "").toLowerCase().includes(q) || (p.email?.toLowerCase() ?? "").includes(q) || (p.companyName?.toLowerCase() ?? "").includes(q) || (p.title?.toLowerCase() ?? "").includes(q) || classificationSearchText(p).includes(q));
    const statuses = STATUS_GROUPS[statusTab] ?? [];
    if (statuses.length) list = list.filter((p) => statuses.includes(p.status));
    if (sourceFilter !== "all") list = list.filter((p) => p.source === sourceFilter);
    list = list.filter((p) => matchesAssignedMessagingGroup(p, messagingGroupFilter));
    list = list.filter((p) => matchesContactFamiliarity(p, familiarityFilter));
    // Score buckets mirror the scoreColor thresholds (70+ / 50–69 / <50).
    if (scoreFilter !== "all") {
      list = list.filter((p) => {
        const s = p.icpScore;
        if (scoreFilter === "unscored") return s == null;
        if (s == null) return false;
        if (scoreFilter === "high") return s >= 70;
        if (scoreFilter === "medium") return s >= 50 && s < 70;
        return s < 50; // low
      });
    }
    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === "score") cmp = (a.icpScore ?? -1) - (b.icpScore ?? -1);
      else if (sortKey === "priority") cmp = meetingPriorityRank(a) - meetingPriorityRank(b) || (a.icpScore ?? -1) - (b.icpScore ?? -1);
      else if (sortKey === "name") cmp = (a.name || a.email || "").localeCompare(b.name || b.email || "");
      else if (sortKey === "company") cmp = (a.companyName ?? "").localeCompare(b.companyName ?? "");
      else if (sortKey === "status") cmp = a.status.localeCompare(b.status);
      else if (sortKey === "source") cmp = (a.source ?? "").localeCompare(b.source ?? "");
      return sortDir === "asc" ? cmp : -cmp;
    });
    return list;
  }, [prospects, searchQ, statusTab, sourceFilter, messagingGroupFilter, familiarityFilter, scoreFilter, sortKey, sortDir]);
  const classification = useCampaignClassification({
    campaignId: id, people: visibleProspects, role: user?.role,
    viewState: { filters: classificationFilters, setFilters: setClassificationFilters, groupBy: classificationGroupBy, setGroupBy: setClassificationGroupBy },
    filterScope: JSON.stringify([getTabTenantId(), searchQ, statusTab, sourceFilter, messagingGroupFilter, familiarityFilter, scoreFilter]),
  });
  function clearPeopleFilters() {
    classification.clearFilters();
    setSearchQ(""); setStatusTab("all"); setSourceFilter("all"); setScoreFilter("all");
    setMessagingGroupFilter("all");
    setFamiliarityFilter("all");
  }

  const { data: performance } = useQuery<{
    total: number;
    contacted: number;
    replied: number;
    replyRate: number;
    funnel: Record<string, number>;
    signals: { key: string; label: string; matched: number; lift: number | null }[];
    recommendations: string[];
  }>({
    queryKey: ["/api/sales-outreach/campaigns", getTabMarketId(), id, "performance"],
    queryFn: async () => {
      const r = await fetch(`/api/sales-outreach/campaigns/${id}/performance`, { credentials: "include" });
      if (!r.ok) return null as any;
      return r.json();
    },
  });

  function openQueuedDraft(drafts: PendingDraft[], index: number) {
    const next = drafts[index];
    if (!next) {
      setReviewQueue(null);
      setDraft(null);
      toast({ title: "All drafts reviewed", description: "There are no more drafts in this review list." });
      return;
    }
    setReviewQueue({ drafts, index });
    openDraft(next as unknown as Touch, prospects.find(p => p.id === next.prospectId) ?? null);
  }

  async function startReviewQueue() {
    const result = await pendingDrafts.refetch();
    const drafts = result.data ?? [];
    if (!drafts.length) { toast({ title: "No drafts waiting for review" }); return; }
    openQueuedDraft(drafts, 0);
  }

  async function moveInQueue(step: 1 | -1) {
    if (!reviewQueue || !draft) return;
    // Keep edits: save the current draft before moving on.
    if (draftBody !== (draft.body ?? "") || draftSubject !== (draft.subject ?? "")) {
      try { await saveDraft.mutateAsync(); } catch { return; }
    }
    openQueuedDraft(reviewQueue.drafts, reviewQueue.index + step);
  }

  function openDraft(t: Touch, p?: Prospect | null) {
    setSharpenResult(null);
    setDraft(t);
    setDraftProspect(p ?? null);
    setDraftSubject(t.subject ?? "");
    setDraftBody(t.body ?? "");
  }

  async function copyToClipboard(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: "Copied", description: "Paste it into LinkedIn." });
    } catch {
      toast({ title: "Couldn't copy", description: "Select the text and copy manually.", variant: "destructive" });
    }
  }

  const addProspect = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/sales-outreach/campaigns/${id}/prospects`, {
        name: form.name.trim(),
        title: form.title.trim(),
        companyName: form.companyName.trim(),
        email: form.email.trim(),
        linkedinUrl: form.linkedinUrl.trim(),
        ...newProspectClassificationPayload(newClassification),
      });
      return { prospect: await res.json(), duplicate: res.status === 200 };
    },
    onSuccess: ({ duplicate }) => {
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      setForm({ name: "", title: "", companyName: "", email: "", linkedinUrl: "" });
      setNewClassification({});
      setAdding(false);
      toast({ title: duplicate ? "Contact already on this campaign" : "Prospect added", description: duplicate ? "Existing classification and messaging settings were kept unchanged. Use Edit contact to review them together." : undefined });
    },
    onError: (err: any) => toast({ title: "Couldn't add prospect", description: err?.message, variant: "destructive" }),
  });

  function openAddProspect() {
    addProspect.reset();
    setAdding(true);
  }

  const research = useMutation({
    mutationFn: async (prospectId: string) => {
      const res = await apiRequest("POST", `/api/sales-outreach/prospects/${prospectId}/research`, {});
      return res.json();
    },
    onSuccess: (data: { scored: { score: number; disqualified: boolean } }) => {
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      toast({
        title: data.scored.disqualified ? "Prospect disqualified" : `Scored ${data.scored.score}/100`,
        description: "Dossier ready.",
      });
    },
    onError: (err: any) => toast({ title: "Research failed", description: err?.message, variant: "destructive" }),
  });

  // Per-person "Include company intelligence" choice; unset follows freshness.
  const [companyIntelChoice, setCompanyIntelChoice] = useState<Record<string, boolean>>({});
  const companyIntelVars = (person: Prospect): Pick<ComposeVars, "includeCompanyIntel" | "companyIntelFingerprint"> => {
    const company = queryClient.getQueryData<CompanyIntelResponse>(companyIntelKey(person.id))?.company;
    return company && effectiveIncludeCompanyIntel(company, companyIntelChoice[person.id])
      ? { includeCompanyIntel: true, companyIntelFingerprint: company.fingerprint }
      : {};
  };

  const compose = useMutation({
    onMutate: () => ({ scope: composeScope }),
    mutationFn: async (vars: ComposeVars) => {
      // Private clarification records remain intact while relationship review is open.
      clarifications.setOpen(false);
      setOutreachBlocked(null);
      return generateWithOutreachReview({
        fingerprint: vars.contextFingerprint,
        confirm: (fingerprint) => outreachPreflight.confirm(vars.prospect, fingerprint),
        generate: async (fingerprint) => {
          vars.contextFingerprint = fingerprint;
          const res = await apiRequest("POST", `/api/sales-outreach/prospects/${vars.prospect.id}/compose`, {
            channel: vars.channel,
            linkedinFormat: vars.linkedinFormat,
            intent: vars.intent,
            contextFingerprint: vars.contextFingerprint,
            ...(vars.collateral && vars.collateral !== "auto" ? { collateral: vars.collateral } : {}),
            ...(vars.additionalContext !== undefined ? { additionalContext: vars.additionalContext } : {}),
            ...(vars.rememberContext ? { rememberContext: true } : {}),
            ...(vars.includeCompanyIntel ? { includeCompanyIntel: true, companyIntelFingerprint: vars.companyIntelFingerprint } : {}),
          });
          return await res.json();
        },
      });
    },
    onSuccess: (data: { touch: Touch; rememberedContext?: boolean }, vars, request) => {
      if (request?.scope !== composeScopeRef.current) return;
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      if (data.rememberedContext) queryClient.invalidateQueries({ queryKey: campaignKey });
      queryClient.invalidateQueries({ queryKey: pendingDraftsKey(id) });
      clarifications.succeeded(vars, request.scope);
      openDraft(data.touch, vars.prospect);
      toast({
        title: "Draft composed",
        description: vars.channel === "linkedin"
          ? "Review, then copy it into LinkedIn."
          : "Review and approve to send to Outlook.",
      });
    },
    onError: (err: unknown, vars, request) => {
      if (request?.scope !== composeScopeRef.current) return;
      if (err instanceof OutreachPreflightCancelled) return;
      if (err instanceof ApiError && err.code === "COMPANY_INTEL_CHANGED") {
        queryClient.invalidateQueries({ queryKey: companyIntelKey(vars.prospect.id) });
        toast({ title: "Company intelligence changed", description: "The company data was updated. Check its freshness and compose again." });
        return;
      }
      if (isOutreachContextError(err)) {
        setOutreachBlocked({ vars, message: err.code === "OUTREACH_ON_HOLD" ? "Outreach is on hold across campaigns. Review contact settings before drafting again." : "The contact’s outreach context changed again. Drafting stopped. Review the latest history before trying again." });
        return;
      }
      setDraft(null);
      setSharpenResult(null);
      // Every failure gets a persistent response area, not a disappearing toast.
      clarifications.reportFailure(err, vars, request.scope);
    },
  });

  // Backfill a prospect's missing LinkedIn URL / email from the public web.
  const enrich = useMutation({
    mutationFn: async (prospectId: string) => {
      const res = await apiRequest("POST", `/api/sales-outreach/prospects/${prospectId}/enrich`, {});
      return res.json();
    },
    onSuccess: (data: { prospect: Prospect; found: { linkedinUrl: boolean; email: boolean } }) => {
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      // Keep the open draft dialog's prospect in sync so deep links light up.
      if (draftProspect && data.prospect.id === draftProspect.id) setDraftProspect(data.prospect);
      const found = [data.found.linkedinUrl && "LinkedIn", data.found.email && "email"].filter(Boolean) as string[];
      toast({
        title: found.length ? `Found ${found.join(" + ")}` : "No verified details found",
        description: found.length ? undefined : "Add the LinkedIn URL or email manually.",
      });
    },
    onError: (err: any) => toast({ title: "Enrichment failed", description: err?.message, variant: "destructive" }),
  });

  const saveDraft = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", `/api/sales-outreach/touches/${draft!.id}`, {
        subject: draftSubject,
        body: draftBody,
      });
      return res.json();
    },
    onSuccess: (data: { touch: Touch }) => {
      setDraft(data.touch);
      queryClient.invalidateQueries({ queryKey: ["saved-outreach-drafts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/pending-approvals"] });
      toast({ title: "Saved in Orbit", description: "Compliance re-scanned. No Outlook connection needed." });
    },
    onError: (err: any) => toast({ title: "Save failed", description: err?.message, variant: "destructive" }),
  });

  const sharpenTouch = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/sales-outreach/touches/${draft!.id}/sharpen`, {
        body: draftBody,
        subject: draftSubject || undefined,
      });
      return res.json() as Promise<{ body: string; subject: string | null; changelog: string[] }>;
    },
    onSuccess: (data) => {
      setSharpenResult(data);
    },
    onError: (err: any) => toast({ title: "Sharpen failed", description: err?.message, variant: "destructive" }),
  });

  const tick = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/sales-outreach/cadence/tick", {});
      return res.json();
    },
    onSuccess: (data: { prospectsAdvanced: number }) => {
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      toast({ title: "Cadence refreshed", description: `${data.prospectsAdvanced} step(s) now due.` });
    },
    onError: (err: any) => toast({ title: "Cadence refresh failed", description: err?.message, variant: "destructive" }),
  });

  async function loadHubspotLists() {
    if (hubspotLists !== null) return; // already loaded
    const scope = importScope;
    setHubspotListsLoading(true);
    try {
      const res = await fetch(`/api/sales-outreach/campaigns/${id}/hubspot-lists`, { credentials: "include" });
      const data = await res.json();
      if (scope !== importScopeRef.current) return;
      if (!res.ok) {
        if (data.code === "no_hubspot") { setHubspotNotConnected(true); return; }
        if (data.code === "no_list_scopes") { setHubspotNeedsReconnect(true); return; }
        throw new Error(data.error || "Failed to load lists");
      }
      setHubspotNeedsReconnect(false);
      setHubspotLists(data.lists ?? []);
    } catch (err: any) {
      if (scope !== importScopeRef.current) return;
      toast({ title: "Couldn't load HubSpot lists", description: err?.message, variant: "destructive" });
    } finally {
      if (scope === importScopeRef.current) setHubspotListsLoading(false);
    }
  }

  async function loadContactsFromList(listId: string) {
    await hubspotPreview.searchList(listId);
  }

  function openHubspotDialog() {
    openHubspotCompany("");
  }

  function openHubspotCompany(company: string) {
    hubspotPreview.reset(company);
    setHubspotNotConnected(false);
    setHubspotMode("search");
    setHubspotSelectedList(null);
    setHubspotOpen(true);
    void hubspotPreview.search(company, "");
  }

  /** "Check HubSpot first": use the plain-language description when there is one. */
  function checkHubspotFirst(company: string) {
    const description = discoverRequest.trim();
    if (!description) return openHubspotCompany(company);
    hubspotPreview.reset("");
    setHubspotNotConnected(false);
    setHubspotMode("search");
    setHubspotSelectedList(null);
    setHubspotOpen(true);
    void hubspotPreview.searchDescription(description);
  }

  const importHubspotSelected = useMutation({
    mutationFn: async () => {
      const toImport = (hubspotContacts ?? []).filter((c) => hubspotSelected.has(c.hubspotContactId));
      const res = await apiRequest("POST", `/api/sales-outreach/campaigns/${id}/import-hubspot`, {
        contactIds: toImport.map((c) => c.hubspotContactId),
        contacts: toImport,
      });
      return res.json();
    },
    onSuccess: (data: { imported: number; skipped: number }) => {
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      setHubspotOpen(false);
      toast({ title: `Imported ${data.imported} contact(s)`, description: data.skipped ? `${data.skipped} already on this campaign.` : "Ready to research." });
    },
    onError: (err: any) => toast({ title: "HubSpot import failed", description: err?.message, variant: "destructive" }),
  });

  const syncHubspot = useMutation({
    mutationFn: async (prospectId: string) => {
      const res = await apiRequest("POST", `/api/sales-outreach/prospects/${prospectId}/sync-hubspot`, {});
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      toast({ title: "Synced to HubSpot" });
    },
    onError: (err: any) => toast({ title: "HubSpot sync failed", description: err?.message, variant: "destructive" }),
  });

  const deleteProspect = useMutation({
    mutationFn: async (prospectId: string) => {
      const res = await apiRequest("DELETE", `/api/sales-outreach/prospects/${prospectId}`);
      if (!res.ok && res.status !== 204) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to remove prospect");
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      toast({ title: "Prospect removed" });
    },
    onError: (err: any) => toast({ title: "Could not remove prospect", description: err?.message, variant: "destructive" }),
  });

  const editProspectMutation = useMutation({
    mutationFn: async (vars: { id: string; payload: object; scope: string }) => {
      const res = await apiRequest("PATCH", `/api/sales-outreach/prospects/${vars.id}`, vars.payload);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to update prospect");
      }
      return res.json() as Promise<Prospect>;
    },
    onSuccess: (updated, vars) => {
      if (vars.scope !== composeScopeRef.current) return;
      queryClient.setQueryData<Prospect[]>(prospectsKey, (old) =>
        old ? old.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)) : old,
      );
      void queryClient.invalidateQueries({ queryKey: prospectsKey });
      void queryClient.invalidateQueries({ predicate: query => query.queryKey.some(key => typeof key === "string" && (key.includes("outreach-context") || key.includes("meetings") || key.includes("next-steps"))) });
      setEditingProspect(null);
      toast({ title: "Contact updated" });
    },
    onError: (err: any) => toast({ title: "Couldn't save changes", description: err?.message, variant: "destructive" }),
  });

  function openEditProspect(p: Prospect) {
    if (!canEditOutreach) return;
    setEditContactScope(composeScope);
    setEditingProspect(p);
  }

  const { data: discoveryStatus } = useQuery<{ backends: DiscoveryBackend[] }>({
    queryKey: ["/api/sales-outreach/discovery/status", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/sales-outreach/discovery/status", { credentials: "include" });
      if (!r.ok) return { backends: [] };
      return r.json();
    },
  });
  const webBackend = discoveryStatus?.backends.find((b) => b.id === "web");
  const salesNavBackend = discoveryStatus?.backends.find((b) => b.id === "salesnav");
  const apolloBackend = discoveryStatus?.backends.find((b) => b.id === "apollo");

  const discover = useMutation({
    mutationFn: async ({ company, request }: { company: string; request: string; generation: number }) => {
      // Event-linked campaigns prioritize Apollo; Wiza and Sales Navigator remain external-only research sources.
      const backend = campaign?.conferenceId
        ? apolloBackend?.available ? "apollo" : "web"
        : salesNavBackend?.available ? "salesnav" : apolloBackend?.available ? "apollo" : "web";
      const res = await apiRequest("POST", `/api/sales-outreach/campaigns/${id}/discover`, {
        limit: 25,
        backend,
        ...(company ? { company } : {}),
        ...(request ? { request } : {}),
      });
      return res.json();
    },
    onSuccess: (data: DiscoverResult, variables) => {
      if (variables.generation !== discoveryGeneration.current) return;
      setDiscoverResult(data);
      setDiscoverResultGeneration(variables.generation);
      setDiscoverResultCompany(variables.company);
      // Pre-select the candidates that clear the ICP threshold.
      setSelected(new Set(data.candidates.map((c, i) => (c.scored.qualified ? i : -1)).filter((i) => i >= 0)));
      if (data.candidates.length === 0 && !(data.apolloPreviews?.length)) {
        toast({
          title: "No new prospects found",
          description: campaign?.conferenceId && data.foundCount === 0
            ? "For event contacts, research in Wiza or Sales Navigator outside Orbit, then import reviewed rows above."
            : data.foundCount > 0
            ? "Everyone found is already on this campaign."
            : "Try widening the campaign's roles, industries, or geographies.",
        });
      }
    },
    onError: (err: any, variables) => {
      if (variables.generation !== discoveryGeneration.current) return;
      toast({ title: "Discovery failed", description: err?.message, variant: "destructive" });
    },
  });

  const importDiscovered = useMutation({
    mutationFn: async () => {
      const scope = importScope;
      const generation = discoveryGeneration.current;
      const candidates = (discoverResult?.candidates ?? [])
        .filter((_, i) => selected.has(i))
        .map((c) => c.candidate);
      const res = await apiRequest("POST", `/api/sales-outreach/campaigns/${id}/discover/import`, {
        candidates, ...newProspectClassificationPayload(discoveryClassification),
      });
      return { ...(await res.json()), scope, generation };
    },
    onSuccess: (data: { imported: number; skipped: number; scope: string; generation: number }) => {
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      if (data.scope !== importScopeRef.current || data.generation !== discoveryGeneration.current) return;
      setDiscovering(false);
      setDiscoverResult(null);
      setSelected(new Set());
      toast({
        title: `Imported ${data.imported} prospect(s)`,
        description: data.skipped ? `${data.skipped} already on this campaign.` : "Ready to research.",
      });
    },
    onError: (err: any) => toast({ title: "Import failed", description: err?.message, variant: "destructive" }),
  });

  function openDiscovery() {
    setDiscoveryClassification({});
    discoveryGeneration.current += 1;
    setDiscoverResult(null);
    setDiscoverResultGeneration(discoveryGeneration.current);
    setSelected(new Set());
    setDiscoverCompany("");
    setDiscoverRequest("");
    setDiscoverResultCompany("");
    setDiscovering(true);
  }

  function runDiscovery() {
    if (discover.isPending || apolloRevealBusy || importDiscovered.isPending) return;
    const company = discoverCompany.trim();
    const generation = ++discoveryGeneration.current;
    setDiscoverResult(null);
    setDiscoverResultGeneration(generation);
    setDiscoverResultCompany("");
    setSelected(new Set());
    discover.mutate({ company, request: discoverRequest.trim(), generation });
  }

  function mergeRevealedCandidates(revealed: ScoredDiscoveryCandidate[]) {
    if (!discoverResult || !revealed.length) return;
    const candidateKey = (candidate: DiscoveryCandidate) => {
      const normalized = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();
      const email = normalized(candidate.email);
      if (email) return `email:${email}`;
      return `person:${normalized(candidate.name)}|${normalized(candidate.companyName)}|${normalized(candidate.title)}`;
    };
    const original = discoverResult.candidates;
    const selectedKeys = new Set(original.filter((_, index) => selected.has(index)).map((item) => candidateKey(item.candidate)));
    const seen = new Set(original.map((item) => candidateKey(item.candidate)));
    const additions = revealed.filter((item) => {
      const key = candidateKey(item.candidate);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const merged = [...original, ...additions];
    setDiscoverResult({ ...discoverResult, candidates: merged });
    setSelected(new Set(merged.flatMap((item, index) => selectedKeys.has(candidateKey(item.candidate)) ? [index] : [])));
  }

  function toggleSelected(i: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });
  }

  const approve = useMutation({
    mutationFn: async () => {
      if (!draftProspect) throw new Error("Select a contact before approving.");
      const currentContext = await fetchOutreachContext(draftProspect.id);
      if (currentContext.hold) throw new Error("Outreach is on hold for this contact across all campaigns. Release the hold before approval.");
      // Sharpen acceptance changes local text. Persist it before approval so
      // Outlook cannot receive an older version of the message.
      if (draftBody !== (draft!.body ?? "") || draftSubject !== (draft!.subject ?? "")) {
        await saveDraft.mutateAsync();
      }
      const res = await apiRequest("POST", `/api/sales-outreach/touches/${draft!.id}/approve`, {});
      return res.json();
    },
    onSuccess: (data: { webLink?: string; deliveryNote?: string; closedDrafts?: number }) => {
      queryClient.invalidateQueries({ queryKey: prospectsKey });
      queryClient.invalidateQueries({ queryKey: ["saved-outreach-drafts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/sales-outreach/pending-approvals"] });
      queryClient.invalidateQueries({ queryKey: pendingDraftsKey(id) });
      if (reviewQueue) {
        // Approving in the review list moves straight to the next draft.
        // The server closed this person's other drafts of the same step too.
        const approvedDraft = reviewQueue.drafts[reviewQueue.index];
        const remaining = reviewQueue.drafts.filter((d, i) => i !== reviewQueue.index && !(approvedDraft
          && d.prospectId === approvedDraft.prospectId && d.channel === approvedDraft.channel && d.stepNumber === approvedDraft.stepNumber));
        const before = reviewQueue.drafts.slice(0, reviewQueue.index).filter(d => remaining.includes(d)).length;
        if (remaining.length) openQueuedDraft(remaining, Math.min(before, remaining.length - 1));
        else { setReviewQueue(null); setDraft(null); }
      } else setDraft(null);
      toast({
        title: "Approved",
        description: data.deliveryNote
          ? data.deliveryNote
          : data.webLink
            ? "Draft created in your Outlook — review and send."
            : "Draft approved.",
      });
      if (data.closedDrafts) {
        toast({ title: `Closed ${data.closedDrafts} older ${data.closedDrafts === 1 ? "draft" : "drafts"} for this step`, description: "They were replaced by the draft you approved, so they can't be sent by mistake." });
      }
    },
    onError: (err: any) => toast({ title: "Approval blocked", description: err?.message, variant: "destructive" }),
  });

  if (isLoading) {
    return <AppLayout><p className="text-sm text-muted-foreground">Loading…</p></AppLayout>;
  }
  if (!campaign) {
    return <AppLayout><p className="text-sm text-muted-foreground">Campaign not found.</p></AppLayout>;
  }

  const isAdmin = user?.role === "Domain Admin" || user?.role === "Global Admin";
  const canEdit = isAdmin || campaign.createdBy === user?.id;
  // Channels offered in the compose menu — the campaign's, or both when unset.
  const composeChannels = campaign.channels?.length ? campaign.channels : ["email", "linkedin"];

  const draftFlags = draft?.complianceFlags;
  const draftHardBlocked = (draftFlags?.flags ?? []).some((f) => FLAG_HARD.has(f.kind));

  // LinkedIn paste-assist: char limit for the message shape, deep links into
  // LinkedIn, and whether we have a verified profile to act on.
  const isLinkedInDraft = draft?.channel === "linkedin";
  const draftLimit = isLinkedInDraft ? linkedinCharLimit(draft?.linkedinFormat) : null;
  const draftOverLimit = draftLimit != null && draftBody.length > draftLimit;
  const draftHasProfile = isValidLinkedInProfileUrl(draftProspect?.linkedinUrl);
  const draftDeepLinks = isLinkedInDraft
    ? buildLinkedInDeepLinks({
        profileUrl: draftProspect?.linkedinUrl,
        name: draftProspect?.name,
        companyName: draftProspect?.companyName,
      })
    : null;
  const addEmailValue = form.email.trim();
  const addEmailValid = !addEmailValue || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addEmailValue);
  const canAddProspect = !!(form.name.trim() || addEmailValue) && addEmailValid;

  // Broadened Apollo previews are secondary and always sit below the
  // candidates area; placement is fixed per result (see apolloPreviewPlacement).
  const previewsBroadened = discoverResult?.apolloPreviewScope === "broadened";
  const previewsAfterCandidates = apolloPreviewPlacement(discoverResult?.apolloPreviewScope) === "below";
  const apolloPreviewSection = discoverResult?.apolloPreviews && discoverResult.apolloPreviews.length > 0 ? (
    <ApolloRevealPreview
      key={discoverResultGeneration}
      campaignId={id}
      previews={discoverResult.apolloPreviews}
      broadenedLabel={previewsBroadened ? discoverResult.relaxationApplied ?? "filters relaxed" : undefined}
      disabled={importDiscovered.isPending || discover.isPending}
      onBusyChange={setApolloRevealBusy}
      onRevealed={(candidates) => {
        if (discoverResultGeneration !== discoveryGeneration.current || !discovering) return;
        mergeRevealedCandidates(candidates);
      }}
    />
  ) : null;

  return (
    <AppLayout>
      <div className="min-w-0 space-y-4" data-testid="page-outreach-campaign-detail">
        <Button variant="ghost" size="sm" asChild className="-ml-2">
          <Link href="/app/sales/outreach"><ArrowLeft className="w-4 h-4 mr-1" /> Campaigns</Link>
        </Button>
        <CampaignMarketNotice campaignMarketId={campaign.marketId} />

        <div className="flex min-w-0 flex-col items-stretch gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="text-[11px] capitalize">{campaign.goalType.replace("_", " ")}</Badge>
              <Badge variant="secondary" className="text-[11px] capitalize">{campaign.status}</Badge>
              {campaign.eventDate && (
                <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                  <CalendarDays className="w-3.5 h-3.5" /> {new Date(campaign.eventDate).toLocaleDateString()}
                </span>
              )}
              {linkedMarketingCampaign && (
                <Link href={`/app/marketing/campaigns/${linkedMarketingCampaign.id}`} data-testid="badge-linked-marketing-campaign">
                  <Badge variant="outline" className="text-[11px] gap-1 hover:bg-muted/50">
                    <Megaphone className="w-3 h-3" />
                    {linkedMarketingCampaign.name}
                  </Badge>
                </Link>
              )}
              {campaign.conferenceId && conferenceList.length > 0 && (() => {
                const conf = conferenceList.find((c) => c.id === campaign.conferenceId);
                if (!conf) return null;
                const dateStr = conf.startDate
                  ? new Date(conf.startDate).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
                  : null;
                return (
                  <Badge variant="outline" className="text-[11px] gap-1" data-testid="badge-linked-event">
                    <CalendarDays className="w-3 h-3" />
                    {conf.name}{dateStr ? ` · ${dateStr}` : ""}
                  </Badge>
                );
              })()}
            </div>
            <h1 className="text-2xl font-bold tracking-tight mt-1.5 break-words">{campaign.name}</h1>
            {campaign.salesGoal && <div className="mt-1 max-w-5xl">
              <p id="outreach-campaign-description" className={`whitespace-pre-wrap break-words text-sm text-muted-foreground ${descriptionExpanded ? "" : "line-clamp-2"}`}>{campaign.salesGoal}</p>
              <button type="button" className="mt-1 text-xs font-medium text-primary hover:underline" aria-expanded={descriptionExpanded} aria-controls="outreach-campaign-description" onClick={() => setDescriptionExpanded((value) => !value)}>{descriptionExpanded ? "Show less" : "Read full campaign brief"}</button>
            </div>}
            {campaign.status === "draft" && canEdit && (
              <p className="text-xs text-muted-foreground mt-2">
                This campaign is in setup. Activate it when you are ready for cadence follow-ups to advance; every outreach message still requires approval.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && campaign.status === "draft" && (
              <Button
                size="sm"
                onClick={() => updateCampaignStatus.mutate("active")}
                disabled={updateCampaignStatus.isPending}
                data-testid="button-activate-campaign"
              >
                {updateCampaignStatus.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Play className="w-4 h-4 mr-1.5" />}
                Activate campaign
              </Button>
            )}
            {canEdit && campaign.status === "paused" && (
              <Button
                size="sm"
                onClick={() => updateCampaignStatus.mutate("active")}
                disabled={updateCampaignStatus.isPending}
                data-testid="button-resume-campaign"
              >
                {updateCampaignStatus.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Play className="w-4 h-4 mr-1.5" />}
                Resume campaign
              </Button>
            )}
            {canEdit && campaign.status === "active" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => updateCampaignStatus.mutate("paused")}
                disabled={updateCampaignStatus.isPending}
                data-testid="button-pause-campaign"
              >
                {updateCampaignStatus.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Pause className="w-4 h-4 mr-1.5" />}
                Pause campaign
              </Button>
            )}
            {canEdit && (
              <CampaignBriefUpdate
                purpose="sales"
                buildProposals={buildBriefProposals}
                onApply={async changes => { await briefUpdate.mutateAsync(changes); }}
                saving={briefUpdate.isPending}
              />
            )}
            {canEdit && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" data-testid="button-campaign-detail-menu">
                    <MoreHorizontal className="w-4 h-4" />
                    <span className="sr-only">Campaign actions</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Campaign actions</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setMoveMarketOpen(true)} data-testid="button-move-campaign-market">
                    <ArrowRightLeft className="w-4 h-4 mr-2" />
                    Move to another market
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => archiveCampaign.mutate()}
                    disabled={archiveCampaign.isPending}
                    data-testid="button-archive-campaign"
                  >
                    <Archive className="w-4 h-4 mr-2" />
                    Archive campaign
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => setConfirmDeleteOpen(true)}
                    data-testid="button-delete-campaign"
                  >
                    <Trash2 className="w-4 h-4 mr-2" />
                    Delete campaign
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button variant="ghost" size="sm" hidden={campaignTab !== "prospects"} onClick={() => tick.mutate()} disabled={tick.isPending} data-testid="button-refresh-cadence">
              {tick.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Sparkles className="w-4 h-4 mr-1.5" />}
              Refresh cadence
            </Button>
            {discoveryStatus?.backends?.some((b: DiscoveryBackend) => b.available) && (
              <Button size="sm" variant="outline" hidden={campaignTab !== "prospects"} onClick={openDiscovery} disabled={discover.isPending} data-testid="button-discover-prospects">
                {discover.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Radar className="w-4 h-4 mr-1.5" />}
                Discover prospects
              </Button>
            )}
            <Button size="sm" variant="outline" hidden={campaignTab !== "prospects"} onClick={openHubspotDialog} data-testid="button-import-hubspot">
              <Download className="w-4 h-4 mr-1.5" />
              Import from HubSpot
            </Button>
            <input
              ref={csvFileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={onCsvFileChange}
              data-testid="input-import-csv-prospects"
            />
            <Button size="sm" variant="outline" hidden={campaignTab !== "prospects"} onClick={() => csvFileRef.current?.click()} data-testid="button-import-csv-prospects">
              <Upload className="w-4 h-4 mr-1.5" />
              Import from CSV
            </Button>
            <Button size="sm" variant="outline" hidden={campaignTab !== "prospects"} onClick={() => setPasteContactsOpen(true)} data-testid="button-paste-contacts">
              <Sparkles className="w-4 h-4 mr-1.5" />
              Paste contacts
            </Button>
            <Button size="sm" disabled={!canEditOutreach} onClick={openAddProspect} data-testid="button-add-prospect">
              <UserPlus className="w-4 h-4 mr-1.5" /> Add prospect
            </Button>
            {canEditOutreach && <Button size="sm" variant="outline" hidden={campaignTab !== "prospects"} onClick={() => setEmailThreadEntry({ scope: composeScope })} data-testid="button-paste-email-thread"><Mail className="mr-1.5 h-4 w-4" />Paste email thread</Button>}
          </div>
        </div>

        {campaignTab === "prospects" && clarifications.records.length > 0 && (
          <section className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3" aria-label="Drafts waiting for your input" data-testid="compose-clarification-reminders">
            <p className="text-sm font-medium">Drafting needs your input</p>
            {clarifications.records.map(([key, recovery]) => (
              <div key={key} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{recovery.vars.prospect.name} · {recovery.vars.channel === "linkedin" ? "LinkedIn" : "Email"}</span>
                <Button size="sm" variant="outline" disabled={compose.isPending} onClick={() => clarifications.resume(key)}>Answer questions / resume</Button>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">Questions and answers are kept on this page until you finish the draft or explicitly discard them.</p>
          </section>
        )}

        {campaignTab === "prospects" && outreachBlocked && <section role="alert" className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
          <p className="text-sm font-medium">{outreachBlocked.vars.prospect.name}: {outreachBlocked.message}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setHistoryContact(outreachBlocked.vars.prospect)}>History & hold</Button>
            <Button size="sm" disabled={compose.isPending} onClick={() => compose.mutate({ ...outreachBlocked.vars, contextFingerprint: undefined })}>Review context & retry</Button>
            <Button size="sm" variant="ghost" onClick={() => setOutreachBlocked(null)}>Dismiss</Button>
          </div>
        </section>}
        <CampaignWorkspaceTabs value={campaignTab} onChange={setCampaignTab} />
        <section id="campaign-panel-overview" role="tabpanel" aria-labelledby="campaign-tab-overview" hidden={campaignTab !== "overview"} className="space-y-4">
        <CampaignOverview key={`overview:${composeScope}`} campaignId={id} scope={composeScope} view="metrics"
          onOpenMeeting={prospectId => {
            const person = prospects.find(contact => contact.id === prospectId);
            if (!person) { toast({ title: "Contact no longer available", description: "Refresh the campaign to see the latest contacts." }); return; }
            if (campaign.conferenceId) {
              setCampaignTab("meetings");
              setMeetingContact({ campaignId: campaign.id, contactId: person.id });
            }
            else setHistoryContact(person);
          }} />
        <CampaignSummary key={composeScope} campaignId={id} scope={composeScope} canGenerate={canEditOutreach || canEdit} />
        </section>
        <section id="campaign-panel-next-steps" role="tabpanel" aria-labelledby="campaign-tab-next-steps" hidden={campaignTab !== "next-steps"} className="space-y-4">
        <CampaignNextSteps key={composeScope} campaignId={id} scope={composeScope} canEdit={canEditOutreach}
          busy={compose.isPending || research.isPending} onAction={(item: CampaignNextStep) => {
            const person = prospects.find(p => p.id === item.prospectId);
            if (!person) { toast({ title: "Contact no longer available", description: "Refresh the campaign to see the latest contacts." }); return; }
            if (item.action === "review_history") { setHistoryContact(person); return; }
            if (item.action === "meeting") {
              setCampaignTab("meetings");
              setMeetingContact({ campaignId: campaign.id, contactId: person.id });
              return;
            }
            if (!canEditOutreach) return;
            if (item.action === "review_draft") setSavedDraftContact({ person, scope: composeScope, draftId: item.touchId });
            else if (item.action === "research") research.mutate(person.id);
            else if (item.action === "compose") compose.mutate({ prospect: person, ...companyIntelVars(person), channel: composeChannels.includes("email") ? "email" : "linkedin", intent: "outreach" });
          }} />
        </section>
        <section id="campaign-panel-setup" role="tabpanel" aria-labelledby="campaign-tab-setup" hidden={campaignTab !== "setup"} className="space-y-4">
        {canEdit && <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={openEdit} data-testid="button-edit-campaign"><Pencil className="mr-1.5 h-4 w-4" />Edit campaign configuration</Button>
        </div>}
        <CampaignDraftingBrief campaignId={campaign.id} queryKey={campaignKey} canEdit={canEdit}
          goal={campaign.salesGoal || campaign.interview?.goal || null} message={campaign.interview?.message}
          callToAction={campaign.interview?.callToAction} notes={campaign.interview?.notes}
          draftingNotes={campaign.draftingNotes ?? null} />
        <CampaignMessagingBriefs campaignId={campaign.id} canEdit={canEditOutreach} />
        <CollateralPackCard campaignId={campaign.id} canEdit={canEditOutreach} />
        {!campaign.conferenceId && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed bg-muted/30 px-4 py-3 text-sm">
            <p className="text-muted-foreground">Link an event to this campaign to prepare shared presence, relationship notes, and meeting briefs here.</p>
            {canEdit && <Button variant="outline" size="sm" onClick={openEdit}><CalendarDays className="mr-2 h-4 w-4" />Link an event</Button>}
          </div>
        )}
        </section>
        <section id="campaign-panel-meetings" role="tabpanel" aria-labelledby="campaign-tab-meetings" hidden={campaignTab !== "meetings"} className="space-y-4">
          <CampaignOverview key={`meetings:${composeScope}`} campaignId={id} scope={composeScope} view="meetings"
            onOpenMeeting={prospectId => {
              const person = prospects.find(contact => contact.id === prospectId);
              if (!person) { toast({ title: "Contact no longer available", description: "Refresh the campaign to see the latest contacts." }); return; }
              if (campaign.conferenceId) setMeetingContact({ campaignId: campaign.id, contactId: person.id });
              else setHistoryContact(person);
            }} />
          {!campaign.conferenceId && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed bg-muted/30 px-4 py-3 text-sm">
              <p className="text-muted-foreground">Meeting prep and event contacts appear here after an event is linked.</p>
              <Button variant="outline" size="sm" onClick={() => setCampaignTab("setup")}><CalendarDays className="mr-2 h-4 w-4" />Go to Setup</Button>
            </div>
          )}
        </section>
        {campaign.conferenceId && <section
          id="conference-meeting-workspace"
          aria-labelledby={campaignTab === "setup" ? "campaign-tab-setup" : "campaign-tab-meetings"}
          hidden={campaignTab !== "setup" && campaignTab !== "meetings"}
          className="space-y-4"
        >
          <ConferenceMeetings
            key={campaign.id}
            campaignId={campaign.id}
            presentation={campaignTab === "setup" ? "setup" : "meetings"}
            canEditOutreach={canEditOutreach}
            selectedContactId={meetingContact?.campaignId === campaign.id ? meetingContact.contactId : null}
            onSelectedContactChange={(contactId) => {
              if (contactId) setCampaignTab("meetings");
              setMeetingContact(contactId ? { campaignId: campaign.id, contactId } : null);
            }}
            onDraftCreated={(result) => {
              const composed = result as { touch: Touch; prospect: Prospect };
              setMeetingContact(null);
              queryClient.invalidateQueries({ queryKey: prospectsKey });
              openDraft(composed.touch, composed.prospect);
              toast({ title: "Pending draft created", description: "Review it before any approval or send." });
            }}
          />
        </section>}
        <section id="campaign-panel-prospects" role="tabpanel" aria-labelledby="campaign-tab-prospects" hidden={campaignTab !== "prospects"} className="space-y-4">
        <PendingDraftsDialog campaignId={id} drafts={pendingDrafts.data ?? []} open={allDraftsOpen} canEdit={canEditOutreach}
          onOpenChange={setAllDraftsOpen}
          onOpenDraft={index => { setAllDraftsOpen(false); openQueuedDraft(pendingDrafts.data ?? [], index); }}
          onChanged={() => queryClient.invalidateQueries({ queryKey: prospectsKey })} />
        <DraftBatchPanel campaignId={id} people={batchPeople} batch={latestBatch.data} pendingCount={pendingDrafts.data?.length ?? 0} canEdit={canEditOutreach}
          onReview={startReviewQueue} onSeeAll={() => { void pendingDrafts.refetch(); setAllDraftsOpen(true); }}
          onReviewContact={prospectId => {
            const person = prospects.find(p => p.id === prospectId);
            if (!person) { toast({ title: "Contact no longer available", description: "Refresh the campaign to see the latest contacts." }); return; }
            compose.mutate({ prospect: person, channel: latestBatch.data?.channel ?? (composeChannels.includes("email") ? "email" : "linkedin"), intent: "outreach" });
          }} />
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              Prospects ({classification.filteredPeople.length}{classification.filteredPeople.length !== prospects.length ? ` of ${prospects.length}` : ""})
            </CardTitle>
            {campaign.conferenceId && <p className="text-xs text-muted-foreground">Your campaign contacts · Choose Meeting prep for relationship history, conversation angles, and calendar invitations.</p>}
          </CardHeader>
          <CardContent>
            <div className="mb-3"><PersonalViewControls model={personalViews} /></div>
            {prospects.length === 0 ? (
              <div className="py-8 text-center space-y-3">
                <RemovedCampaignContacts campaignId={id} scope={classification.selectionScope} />
                <p className="text-sm text-muted-foreground">No prospects yet.</p>
                <div className="flex justify-center gap-2 flex-wrap">
                  <Button size="sm" variant="outline" onClick={openHubspotDialog} data-testid="button-import-hubspot-empty">
                    <Download className="w-3.5 h-3.5 mr-1.5" /> Import from HubSpot
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => csvFileRef.current?.click()} data-testid="button-import-csv-prospects-empty">
                    <Upload className="w-3.5 h-3.5 mr-1.5" /> Import from CSV
                  </Button>
                  <Button size="sm" variant="ghost" onClick={openAddProspect} data-testid="button-add-prospect-empty">
                    <UserPlus className="w-3.5 h-3.5 mr-1.5" /> Add manually
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {/* ── Filter bar ── */}
                <div className="mb-3 space-y-2">
                  <div className="flex flex-wrap gap-1">
                    {Object.keys(STATUS_GROUPS).map((tab) => {
                      const count = tabCounts[tab] ?? 0;
                      if (tab !== "all" && count === 0) return null;
                      return (
                        <button
                          key={tab}
                          onClick={() => setStatusTab(tab as typeof statusTab)}
                          data-testid={`tab-status-${tab}`}
                          className={`rounded-full px-3 py-0.5 text-xs font-medium transition-colors ${
                            statusTab === tab
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground hover:bg-muted/80"
                          }`}
                        >
                          {STATUS_TAB_LABELS[tab]}
                          <span className={`ml-1.5 ${statusTab === tab ? "opacity-80" : "opacity-60"}`}>{count}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <div className="relative flex-1 min-w-[180px]">
                      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                      <input
                        type="text"
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder="Search name, company, title…"
                        data-testid="input-prospect-search"
                        maxLength={300}
                        className="w-full rounded-md border border-input bg-background pl-8 pr-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                    <select
                      aria-label="Filter contacts by assigned messaging group"
                      value={messagingGroupFilter}
                      onChange={(e) => setMessagingGroupFilter(e.target.value as typeof messagingGroupFilter)}
                      data-testid="select-messaging-group-filter"
                      className="rounded-md border border-input bg-background px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                    >
                      <option value="all">All messaging groups</option>
                      <option value="unassigned">Shared brief / unassigned</option>
                      {messagingGroups.map((group) => <option key={group} value={group}>{messagingGroupLabels[group]}</option>)}
                    </select>
                    <select aria-label="Filter contacts by familiarity with campaign sender" value={familiarityFilter}
                      onChange={e => setFamiliarityFilter(e.target.value as typeof familiarityFilter)} data-testid="select-familiarity-filter"
                      className="rounded-md border border-input bg-background px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring">
                      <option value="all">All familiarities</option>
                      {contactFamiliarities.map(value => <option key={value} value={value}>{familiarityLabels[value]}</option>)}
                    </select>
                    {uniqueSources.length > 1 && (
                      <select
                        value={sourceFilter}
                        onChange={(e) => setSourceFilter(e.target.value)}
                        data-testid="select-source-filter"
                        className="rounded-md border border-input bg-background px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring capitalize"
                      >
                        <option value="all">All sources</option>
                        {uniqueSources.map((s) => (
                          <option key={s} value={s} className="capitalize">{campaignSourceLabel(s)}</option>
                        ))}
                      </select>
                    )}
                    <select
                      value={scoreFilter}
                      onChange={(e) => setScoreFilter(e.target.value as typeof scoreFilter)}
                      data-testid="select-score-filter"
                      className="rounded-md border border-input bg-background px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                    >
                      <option value="all">All scores</option>
                      <option value="high">High (70+)</option>
                      <option value="medium">Medium (50–69)</option>
                      <option value="low">Low (&lt;50)</option>
                      <option value="unscored">Unscored</option>
                    </select>
                    <select aria-label="Sort contacts" data-testid="select-prospect-sort" value={`${sortKey}:${sortDir}`} onChange={event => { const [key, direction] = event.target.value.split(":"); setSortKey(key as ProspectSortKey); setSortDir(direction as "asc" | "desc"); }} className="rounded-md border border-input bg-background px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring">
                      <option value={`${sortKey}:${sortDir}`}>Sort: {sortKey === "priority" ? "meeting priority" : sortKey} ({sortDir === "asc" ? "ascending" : "descending"})</option>
                      <option value="priority:desc">Requested meetings first</option>
                      <option value="score:desc">Highest score first</option>
                      <option value="name:asc">Name A–Z</option>
                    </select>
                  </div>
                </div>
              <ClassificationToolbar people={visibleProspects} filters={classification.filters}
                onFiltersChange={classification.setFilters} groupBy={classification.groupBy}
                onGroupByChange={classification.setGroupBy} selectedCount={classification.selectedIds.length}
                canEdit={classification.canEdit} onEdit={() => {
                  if (classification.selectedIds.length === 1) {
                    const person = prospects.find(p => p.id === classification.selectedIds[0]);
                    if (person) openEditProspect(person);
                  } else classification.openEditor(classification.selectedIds);
                }}
                onClear={clearPeopleFilters} uniqueCount={classification.filteredPeople.length}
                membershipCount={classification.membershipCount} />
              {canEditOutreach && <BatchDraftButton campaignId={id} people={batchPeople} selectedIds={classification.selectedIds} channels={composeChannels}
                canEdit={canEditOutreach} running={latestBatch.data?.status === "running"} onStarted={classification.clearSelection} />}
              {classification.canEdit && <BulkMessagingEditor key={JSON.stringify([classification.selectionScope, classification.selectedIds])}
                campaignId={id} selectedIds={classification.selectedIds} canEdit={classification.canEdit} onSaved={classification.clearSelection} />}
              <BulkCampaignRemoval campaignId={id} selectedIds={classification.selectedIds}
                selectionScope={classification.selectionScope} canEdit={classification.canEdit} onRemoved={classification.clearSelection} />
              <RemovedCampaignContacts campaignId={id} scope={classification.selectionScope} />
              <Table>
                <TableHeader>
                  <TableRow>
                    {classification.canEdit && <TableHead className="w-9"><ClassificationSelect
                      label="Select visible contacts (up to 200)"
                      checked={classification.selectedIds.length > 0 ? classification.selectedIds.length === new Set(classification.filteredPeople.map(person => person.id)).size ? true : "indeterminate" : false}
                      disabled={!classification.filteredPeople.length} onChange={classification.toggleAll}
                      testId="classification-select-all" /></TableHead>}
                    <TableHead
                      className="cursor-pointer select-none whitespace-nowrap"
                      onClick={() => toggleSort("name")}
                      data-testid="th-sort-name"
                    >
                      Name <SortIcon col="name" sortKey={sortKey} sortDir={sortDir} />
                    </TableHead>
                    <TableHead
                      className="cursor-pointer select-none whitespace-nowrap"
                      onClick={() => toggleSort("company")}
                      data-testid="th-sort-company"
                    >
                      Company <SortIcon col="company" sortKey={sortKey} sortDir={sortDir} />
                    </TableHead>
                    <TableHead
                      className="cursor-pointer select-none text-center whitespace-nowrap"
                      onClick={() => toggleSort("score")}
                      data-testid="th-sort-score"
                    >
                      Score <SortIcon col="score" sortKey={sortKey} sortDir={sortDir} />
                    </TableHead>
                    <TableHead
                      className="cursor-pointer select-none whitespace-nowrap"
                      onClick={() => toggleSort("status")}
                      data-testid="th-sort-status"
                    >
                      State <SortIcon col="status" sortKey={sortKey} sortDir={sortDir} />
                    </TableHead>
                    <TableHead
                      className="cursor-pointer select-none whitespace-nowrap"
                      onClick={() => toggleSort("source")}
                      data-testid="th-sort-source"
                    >
                      Source <SortIcon col="source" sortKey={sortKey} sortDir={sortDir} />
                    </TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {classification.filteredPeople.length === 0 ? (
                    <TableRow>
                      <td colSpan={classification.canEdit ? 7 : 6} className="py-8 text-center text-sm text-muted-foreground">
                        No prospects match this filter.{" "}
                        <button className="underline" onClick={clearPeopleFilters}>Clear filters</button>
                      </td>
                    </TableRow>
                  ) : null}
                  <ClassificationRows groups={classification.groups} grouped={classification.groupBy !== "none"}
                    colSpan={classification.canEdit ? 7 : 6} renderPerson={(p, rowKey) => (
                    <TableRow key={rowKey} className="[&>td]:py-2" data-testid={`prospect-${p.id}`}>
                      {classification.canEdit && <TableCell><ClassificationSelect
                        checked={classification.selectedIds.includes(p.id)}
                        disabled={!classification.selectedIds.includes(p.id) && classification.selectedIds.length >= 200}
                        onChange={checked => classification.togglePerson(p.id, checked)}
                        label={`Select ${p.name || p.email || "contact"}`} testId={`classification-select-${p.id}`} /></TableCell>}
                      <TableCell>
                        <div className="flex max-w-sm items-baseline gap-2"><button className="shrink-0 font-medium hover:underline" onClick={() => setHistoryContact(p)}>{p.name || p.email || "—"}</button>
                        {p.title && <span className="truncate text-xs text-muted-foreground" title={p.title}>{p.title}</span>}</div>
                        <div className="flex max-w-sm items-center gap-2 overflow-hidden whitespace-nowrap">
                        <Button variant="link" size="sm" className="h-auto shrink-0 px-0 py-0 text-[10px] text-muted-foreground" onClick={() => canEditOutreach ? openEditProspect(p) : setHistoryContact(p)} aria-label={`Messaging group for ${p.name || p.email || "contact"}: ${p.messagingGroup ? messagingGroupLabels[p.messagingGroup] : "Shared brief, unassigned"}`} data-testid={`messaging-group-${p.id}`}>
                          {p.messagingGroup ? messagingGroupLabels[p.messagingGroup] : "Shared brief · unassigned"}
                        </Button>
                        <span className="text-[10px] text-muted-foreground" title="Familiarity with this campaign’s sender. Does not imply consent or communication status." data-testid={`familiarity-${p.id}`}>{familiarityLabels[p.familiarity ?? "unknown"]}</span>
                        </div>
                        <ClassificationBadges person={p} compact />
                        <ContactMeetingIndicator meeting={p.meeting} timezone={p.meetingTimezone} calendarStatus={p.calendarInvitation?.status} onOpen={() => {
                          if (campaign.conferenceId) {
                            setCampaignTab("meetings");
                            setMeetingContact({ campaignId: campaign.id, contactId: p.id });
                            void queryClient.invalidateQueries({ queryKey: [`/api/sales-outreach/campaigns/${campaign.id}/meetings`] });
                          } else setHistoryContact(p);
                        }} />
                        <DiscoveryConfidenceBadge confidence={p.signals?.discoveryConfidence} />
                        <MissingReachBadges person={p} channels={composeChannels} testId={`missing-reach-${p.id}`} />
                      </TableCell>
                      <TableCell className="text-sm">{p.companyName ?? "—"}</TableCell>
                      <TableCell className={`text-center font-semibold ${scoreColor(p.icpScore)}`}>
                        <ProspectScoreButton person={p} criteria={campaign.targetingFilter} onClick={() => setScoreContact({ scope: scoreScope, person: p })} />
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATE_VARIANT[p.status] ?? "outline"} className="text-[10px] capitalize">
                          {p.status.replace(/_/g, " ")}
                        </Badge>
                        <ExternalCommunicationBadge summary={p.externalActivitySummary} />
                      </TableCell>
                      <TableCell>
                        <ClassificationSource person={p} />
                      </TableCell>
                      <TableCell className="w-[120px]">
                        <div className="flex flex-nowrap items-center justify-end gap-1">
                        {canEditOutreach && <Button
                          variant="outline"
                          size="sm"
                          className="h-8 shrink-0"
                          onClick={() => openEditProspect(p)}
                          data-testid={`edit-prospect-${p.id}`}
                          title="Edit contact details and campaign settings"
                          aria-label={`Edit contact for ${p.name || p.email || "contact"}`}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" />Edit
                        </Button>}
                        {canEditOutreach && <QuickCommunicationLog compact contact={p} senderName={user?.name ?? ""} />}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className="h-8 w-8 p-0" aria-label={`Actions for ${p.name || p.email || "contact"}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                          <DropdownMenuContent align="end" onCloseAutoFocus={event => event.preventDefault()} className="max-h-[75dvh] w-64 overflow-y-auto">
                          <DropdownMenuLabel>{p.name || p.email || "Contact actions"}</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <ClassificationBadges person={p} />
                          <CampaignContactActions>
                        {canEditOutreach && <Button variant="ghost" size="sm" onClick={() => setEmailThreadEntry({ scope: composeScope, target: p })} data-testid={`paste-email-thread-${p.id}`}><Mail className="mr-1 h-3 w-3" />Paste email thread</Button>}
                        {campaign.conferenceId && <Button variant="ghost" size="sm" onClick={() => {
                          setCampaignTab("meetings");
                          setMeetingContact({ campaignId: campaign.id, contactId: p.id });
                          void queryClient.invalidateQueries({ queryKey: [`/api/sales-outreach/campaigns/${campaign.id}/meetings`] });
                        }} data-testid={`meeting-prep-${p.id}`} aria-label={`Open meeting prep for ${p.name || p.email || "contact"}`}><CalendarDays className="mr-1 h-3 w-3" />Meeting prep</Button>}
                        <Button variant="ghost" size="sm" onClick={() => setHistoryContact(p)} data-testid={`outreach-history-${p.id}`}>History & hold</Button>
                        {canEditOutreach && <Button variant="ghost" size="sm" onClick={() => setSavedDraftContact({ person: p, scope: composeScope })} data-testid={`open-saved-drafts-${p.id}`}>Saved drafts</Button>}
                        {p.researchDossier && (
                          <Button variant="ghost" size="sm" onClick={() => setDossier(p)} data-testid={`view-dossier-${p.id}`}>Dossier</Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => research.mutate(p.id)}
                          disabled={research.isPending && research.variables === p.id}
                          hidden={!canEditOutreach}
                          data-testid={`research-${p.id}`}
                        >
                          {research.isPending && research.variables === p.id ? (
                            <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5 mr-1" />
                          )}
                          {p.researchDossier ? "Re-score" : "Research"}
                        </Button>
                        {canEditOutreach && p.status !== "dormant" && p.status !== "replied" && (
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger asChild>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={compose.isPending && compose.variables?.prospect.id === p.id}
                                data-testid={`compose-${p.id}`}
                              >
                                {compose.isPending && compose.variables?.prospect.id === p.id ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                                ) : (
                                  <PenLine className="w-3.5 h-3.5 mr-1" />
                                )}
                                Compose
                                <ChevronDown className="w-3 h-3 ml-1 opacity-60" />
                              </Button>
                            </DropdownMenuSubTrigger>
                            <DropdownMenuSubContent className="w-64">
                              <CompanyIntelComposeControl
                                prospectId={p.id}
                                choice={companyIntelChoice[p.id]}
                                onChoiceChange={(include) => setCompanyIntelChoice((prev) => ({ ...prev, [p.id]: include }))}
                                canManage={canEditOutreach}
                              />
                              {collateralPack.length > 0 && (
                                <>
                                  <DropdownMenuLabel className="text-xs text-muted-foreground">Collateral to feature</DropdownMenuLabel>
                                  <DropdownMenuRadioGroup value={composeCollateral} onValueChange={setComposeCollateral}>
                                    <DropdownMenuRadioItem value="auto" onSelect={(e) => e.preventDefault()} data-testid={`compose-${p.id}-collateral-auto`}>Next in pack</DropdownMenuRadioItem>
                                    {collateralPack.map((item) => (
                                      <DropdownMenuRadioItem key={item.id} value={item.id} onSelect={(e) => e.preventDefault()} className="truncate">{collateralTitle(item)}</DropdownMenuRadioItem>
                                    ))}
                                    <DropdownMenuRadioItem value="none" onSelect={(e) => e.preventDefault()}>None</DropdownMenuRadioItem>
                                  </DropdownMenuRadioGroup>
                                  <DropdownMenuSeparator />
                                </>
                              )}
                              {composeChannels.includes("email") && (
                                <>
                                  <DropdownMenuLabel className="flex items-center gap-1.5"><Mail className="w-3.5 h-3.5" /> Email</DropdownMenuLabel>
                                  <DropdownMenuItem onClick={() => compose.mutate({ prospect: p, ...companyIntelVars(p), collateral: composeCollateral, channel: "email", intent: "outreach" })} data-testid={`compose-${p.id}-email-outreach`}>Outreach</DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => compose.mutate({ prospect: p, ...companyIntelVars(p), collateral: composeCollateral, channel: "email", intent: "engagement" })}>Engagement</DropdownMenuItem>
                                </>
                              )}
                              {composeChannels.includes("linkedin") && (
                                <>
                                  {composeChannels.includes("email") && <DropdownMenuSeparator />}
                                  <DropdownMenuLabel className="flex items-center gap-1.5"><Linkedin className="w-3.5 h-3.5" /> Connect request</DropdownMenuLabel>
                                  <DropdownMenuItem onClick={() => compose.mutate({ prospect: p, ...companyIntelVars(p), collateral: composeCollateral, channel: "linkedin", linkedinFormat: "connect_request", intent: "outreach" })} data-testid={`compose-${p.id}-connect-outreach`}>Outreach</DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => compose.mutate({ prospect: p, ...companyIntelVars(p), collateral: composeCollateral, channel: "linkedin", linkedinFormat: "connect_request", intent: "engagement" })}>Engagement</DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuLabel className="flex items-center gap-1.5"><Linkedin className="w-3.5 h-3.5" /> Direct message</DropdownMenuLabel>
                                  <DropdownMenuItem onClick={() => compose.mutate({ prospect: p, ...companyIntelVars(p), collateral: composeCollateral, channel: "linkedin", linkedinFormat: "direct_message", intent: "outreach" })} data-testid={`compose-${p.id}-dm-outreach`}>Outreach</DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => compose.mutate({ prospect: p, ...companyIntelVars(p), collateral: composeCollateral, channel: "linkedin", linkedinFormat: "direct_message", intent: "engagement" })}>Engagement</DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuSubContent>
                          </DropdownMenuSub>
                        )}
                        {(!p.email || !p.linkedinUrl) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => enrich.mutate(p.id)}
                            disabled={enrich.isPending && enrich.variables === p.id}
                            data-testid={`enrich-${p.id}`}
                            title="Find LinkedIn profile / email"
                            aria-label={`Find LinkedIn profile or email for ${p.name || p.email || "prospect"}`}
                            hidden={!canEditOutreach}
                          >
                            {enrich.isPending && enrich.variables === p.id
                              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              : <UserSearch className="w-3.5 h-3.5" />}
                          </Button>
                        )}
                        {p.hubspotContactId ? (
                          <Badge
                            variant="outline"
                            className="text-[10px] border-orange-400 text-orange-600 dark:text-orange-400 cursor-default select-none"
                            data-testid={`badge-hubspot-linked-${p.id}`}
                            title={`HubSpot contact ID: ${p.hubspotContactId}`}
                          >
                            ✓ HubSpot
                          </Badge>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => syncHubspot.mutate(p.id)}
                            disabled={syncHubspot.isPending && syncHubspot.variables === p.id}
                            data-testid={`push-hubspot-${p.id}`}
                            title="Create or update this contact in HubSpot"
                            hidden={!canEditOutreach}
                            className="text-orange-600 border-orange-300 hover:bg-orange-50 dark:text-orange-400 dark:border-orange-700 dark:hover:bg-orange-950"
                          >
                            {syncHubspot.isPending && syncHubspot.variables === p.id
                              ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                              : <Upload className="w-3.5 h-3.5 mr-1" />}
                            Add to HubSpot
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            if (confirm(`Remove ${p.name || p.email || "this prospect"} from this campaign?`)) {
                              deleteProspect.mutate(p.id);
                            }
                          }}
                          disabled={deleteProspect.isPending && deleteProspect.variables === p.id}
                          data-testid={`delete-prospect-${p.id}`}
                          title="Remove prospect"
                          hidden={!canEditOutreach}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          {deleteProspect.isPending && deleteProspect.variables === p.id
                            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            : <X className="w-3.5 h-3.5" />}
                        </Button>
                          </CampaignContactActions>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  )} />
                </TableBody>
              </Table>
              </>
            )}
          </CardContent>
        </Card>

        </section>
        <section id="campaign-overview-performance" hidden={campaignTab !== "overview"} className="space-y-4">
        {performance && (
          <Card data-testid="campaign-performance">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-primary" /> Performance
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
                <div><span className="text-2xl font-bold tabular-nums">{performance.total}</span><div className="text-xs text-muted-foreground">prospects</div></div>
                <div><span className="text-2xl font-bold tabular-nums">{performance.contacted}</span><div className="text-xs text-muted-foreground">worked</div></div>
                <div><span className="text-2xl font-bold tabular-nums">{performance.replied}</span><div className="text-xs text-muted-foreground">replied</div></div>
                <div><span className="text-2xl font-bold tabular-nums">{Math.round(performance.replyRate * 100)}%</span><div className="text-xs text-muted-foreground">reply rate</div></div>
              </div>
              {performance.total === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Add or import prospects to start tracking campaign results. Metrics update as prospects are researched, contacted, and replied.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(performance.funnel).map(([status, count]) => (
                      <Badge key={status} variant="outline" className="text-[10px] capitalize">
                        {status.replace(/_/g, " ")} {count}
                      </Badge>
                    ))}
                  </div>
                  {performance.signals.filter((s) => s.lift != null && s.matched >= 3 && s.lift > 0.05).length > 0 && (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1.5">What's working</p>
                      <div className="space-y-1">
                        {performance.signals
                          .filter((s) => s.lift != null && s.matched >= 3 && s.lift > 0.05)
                          .slice(0, 4)
                          .map((s) => (
                            <div key={s.key} className="flex items-center justify-between text-sm">
                              <span>{s.label}</span>
                              <span className="tabular-nums text-emerald-600 dark:text-emerald-400">
                                +{Math.round((s.lift ?? 0) * 100)} pts
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                  {performance.signals.filter((s) => s.lift != null && s.matched >= 3 && s.lift < -0.05).length > 0 && (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-1.5">Needs attention</p>
                      <div className="space-y-1">
                        {performance.signals
                          .filter((s) => s.lift != null && s.matched >= 3 && s.lift < -0.05)
                          .slice(0, 4)
                          .map((s) => (
                            <div key={s.key} className="flex items-center justify-between text-sm">
                              <span>{s.label}</span>
                              <span className="tabular-nums text-amber-600 dark:text-amber-400">
                                {Math.round((s.lift ?? 0) * 100)} pts
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </>
              )}
              {performance.recommendations.length > 0 && (
                <ul className="space-y-1 text-sm text-muted-foreground border-l-2 pl-3">
                  {performance.recommendations.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
        </section>
        {adding && (
          <NewProspectDialog
            canSubmit={canEditOutreach && canAddProspect}
            saving={addProspect.isPending}
            error={addProspect.isError ? addProspect.error.message : undefined}
            onSubmit={() => addProspect.mutate()}
            onClose={() => setAdding(false)}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="p-name">Name <span className="text-muted-foreground">(optional)</span></Label><Input id="p-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="input-prospect-name" /></div>
              <div className="space-y-1"><Label htmlFor="p-title">Title <span className="text-muted-foreground">(optional)</span></Label><Input id="p-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="p-company">Company <span className="text-muted-foreground">(optional)</span></Label><Input id="p-company" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="p-email">Email <span className="text-muted-foreground">(optional)</span></Label><Input id="p-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} data-testid="input-prospect-email" /></div>
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="p-li">LinkedIn URL <span className="text-muted-foreground">(optional)</span></Label><Input id="p-li" value={form.linkedinUrl} onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })} /></div>
            </div>
            {!form.name.trim() && !addEmailValue && <p className="text-xs text-muted-foreground">Enter a name or email to add this prospect.</p>}
            <NewProspectClassification value={newClassification} onChange={setNewClassification} />
            {!addEmailValid && <p className="text-xs text-destructive" role="alert">Enter a valid email address, or leave the email field blank.</p>}
          </NewProspectDialog>
        )}

      {/* Edit campaign dialog */}
      <Dialog open={editing} onOpenChange={(o) => { if (!o) { setEditing(false); setEditForm(null); } }}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit campaign</DialogTitle>
            <DialogDescription>Update campaign details, goal, targeting, and channels.</DialogDescription>
          </DialogHeader>

          {editForm && (
            <div className="space-y-4">
              {/* Name */}
              <div className="space-y-1.5">
                <Label htmlFor="ec-name">Campaign name</Label>
                <Input
                  id="ec-name"
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  data-testid="input-edit-campaign-name"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ec-status">Campaign status</Label>
                <Select
                  value={editForm.status}
                  onValueChange={(v) => setEditForm({ ...editForm, status: v })}
                >
                  <SelectTrigger id="ec-status" data-testid="select-edit-campaign-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">Draft — setup only</SelectItem>
                    <SelectItem value="active">Active — cadence follow-ups can advance</SelectItem>
                    <SelectItem value="paused">Paused — hold follow-ups</SelectItem>
                    <SelectItem value="completed">Completed — campaign finished</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Only Active campaigns advance their cadence. Individual messages still require approval before they are sent.
                </p>
              </div>

              {/* Goal type */}
              <div className="space-y-1.5">
                <Label htmlFor="ec-goal-type">Goal type</Label>
                <Select
                  value={editForm.goalType}
                  onValueChange={(v) => setEditForm({ ...editForm, goalType: v })}
                >
                  <SelectTrigger id="ec-goal-type" data-testid="select-edit-goal-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="meeting">Meeting</SelectItem>
                    <SelectItem value="event_invite">Event invite</SelectItem>
                    <SelectItem value="intro">Intro</SelectItem>
                    <SelectItem value="nurture">Nurture</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Sales goal */}
              <div className="space-y-1.5">
                <Label htmlFor="ec-sales-goal">Sales goal</Label>
                <Textarea
                  id="ec-sales-goal"
                  value={editForm.salesGoal}
                  onChange={(e) => setEditForm({ ...editForm, salesGoal: e.target.value })}
                  rows={2}
                  placeholder="e.g. Book 10 discovery calls for Polaris"
                  data-testid="input-edit-sales-goal"
                />
              </div>

              {/* Linked event */}
              <div className="space-y-1.5">
                <Label htmlFor="ec-conference">Linked event</Label>
                <Select
                  value={editForm.conferenceId || "__none__"}
                  onValueChange={(v) => setEditForm({ ...editForm, conferenceId: v === "__none__" ? "" : v })}
                >
                  <SelectTrigger id="ec-conference" data-testid="select-edit-conference">
                    <SelectValue placeholder="No event linked" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No event linked</SelectItem>
                    {conferenceList.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                        {c.startDate && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            {new Date(c.startDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}
                          </span>
                        )}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  When an event is linked, generated messages use the real event name, date, and location — no invented details.
                </p>
              </div>

              {/* Linked marketing campaign */}
              <div className="space-y-1.5">
                <Label htmlFor="ec-marketing-campaign">Marketing campaign</Label>
                <Select
                  value={editForm.marketingCampaignId || "__none__"}
                  onValueChange={(v) => setEditForm({ ...editForm, marketingCampaignId: v === "__none__" ? "" : v })}
                >
                  <SelectTrigger id="ec-marketing-campaign" data-testid="select-edit-marketing-campaign">
                    <SelectValue placeholder="Not linked" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Not linked</SelectItem>
                    {marketingCampaignList.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                        <span className="ml-2 text-xs capitalize text-muted-foreground">{c.status}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  The marketing campaign's Hub tab then shows this outreach and its results next to its posts and newsletters.
                </p>
              </div>

              {/* Product */}
              <div className="space-y-1.5">
                <Label htmlFor="ec-product">Product</Label>
                <Select
                  value={editForm.productId || "__none__"}
                  onValueChange={(v) => setEditForm({ ...editForm, productId: v === "__none__" ? "" : v })}
                >
                  <SelectTrigger id="ec-product" data-testid="select-edit-product">
                    <SelectValue placeholder="No product" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No product</SelectItem>
                    {products.filter((p) => p.isBaseline).map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Target personas */}
              {personas.length > 0 && (
                <div className="space-y-1.5">
                  <Label>Target personas</Label>
                  <div className="max-h-36 overflow-y-auto border rounded-md divide-y">
                    {personas.map((p) => (
                      <label
                        key={p.id}
                        className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-accent/40 text-sm"
                      >
                        <Checkbox
                          checked={editForm?.targetPersonaIds.includes(p.id) ?? false}
                          onCheckedChange={(checked) => {
                            if (!editForm) return;
                            const next = checked
                              ? [...editForm.targetPersonaIds, p.id]
                              : editForm.targetPersonaIds.filter((pid) => pid !== p.id);
                            setEditForm({ ...editForm, targetPersonaIds: next });
                          }}
                          data-testid={`checkbox-edit-persona-${p.id}`}
                        />
                        <span>
                          {p.name}
                          {p.role && <span className="text-muted-foreground ml-1">· {p.role}</span>}
                          {p.isIcp && <span className="ml-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400 uppercase tracking-wide">ICP</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Channels */}
              <div className="space-y-1.5">
                <Label>Channels</Label>
                <div className="flex items-center gap-4">
                  {(["email", "linkedin"] as const).map((ch) => (
                    <label key={ch} className="flex items-center gap-2 text-sm cursor-pointer">
                      <Checkbox
                        checked={editForm.channels.includes(ch)}
                        onCheckedChange={(checked) => {
                          const next = checked
                            ? [...editForm.channels, ch]
                            : editForm.channels.filter((c) => c !== ch);
                          setEditForm({ ...editForm, channels: next });
                        }}
                        data-testid={`checkbox-edit-channel-${ch}`}
                      />
                      <span className="capitalize">{ch}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Targeting filter */}
              <div className="space-y-3 border rounded-md p-3">
                <div>
                  <p className="text-sm font-medium">Targeting</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Used for both Apollo prospect discovery and ICP fit scoring. Named accounts and target roles are the most impactful for scoring newly imported contacts.</p>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground uppercase tracking-wider">Geographies</Label>
                  <TagInput
                    value={editForm.geographies}
                    onChange={(v) => setEditForm({ ...editForm, geographies: v })}
                    placeholder="e.g. Toronto, New York… (Enter to add)"
                    testId="tag-input-geographies"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground uppercase tracking-wider">Industries</Label>
                  <TagInput
                    value={editForm.industries}
                    onChange={(v) => setEditForm({ ...editForm, industries: v })}
                    placeholder="e.g. Financial Services, Healthcare…"
                    testId="tag-input-industries"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground uppercase tracking-wider">Segments</Label>
                  <TagInput
                    value={editForm.segments}
                    onChange={(v) => setEditForm({ ...editForm, segments: v })}
                    placeholder="e.g. Mid-market, Enterprise…"
                    testId="tag-input-segments"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground uppercase tracking-wider">Named accounts</Label>
                  <TagInput
                    value={editForm.namedAccounts}
                    onChange={(v) => setEditForm({ ...editForm, namedAccounts: v })}
                    placeholder="e.g. Acme Corp, acme.com…"
                    testId="tag-input-named-accounts"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground uppercase tracking-wider">Target roles</Label>
                  <TagInput
                    value={editForm.targetRoles}
                    onChange={(v) => setEditForm({ ...editForm, targetRoles: v })}
                    placeholder="e.g. CIO, VP Engineering…"
                    testId="tag-input-target-roles"
                  />
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              variant="ghost"
              onClick={() => { setEditing(false); setEditForm(null); }}
              disabled={editCampaign.isPending}
              data-testid="button-edit-campaign-cancel"
            >
              Cancel
            </Button>
            <Button
              onClick={submitEdit}
              disabled={!editForm?.name.trim() || editCampaign.isPending}
              data-testid="button-edit-campaign-save"
            >
              {editCampaign.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {editingProspect && editContactScope === composeScope && canEditOutreach && <ContactEditDialog
        key={`${composeScope}:${editingProspect.id}`}
        contact={editingProspect}
        contactRecordHref={contactRecordHref(editingProspect)}
        onClose={() => setEditingProspect(null)}
        onSave={payload => editProspectMutation.mutateAsync({ id: editingProspect.id, payload, scope: composeScope })}
      />}

      {/* Dossier dialog */}
      <Dialog open={!!dossier} onOpenChange={(o) => !o && setDossier(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{dossier?.name || dossier?.email || "Prospect details"}</DialogTitle>
            <DialogDescription>
              {dossier?.title}{dossier?.companyName ? ` · ${dossier.companyName}` : ""}
              {dossier?.icpScore != null ? ` · ICP ${dossier.icpScore}/100` : ""}
            </DialogDescription>
            {dossier?.scoreBreakdown?.matchedPersonaName && (
              <p className="text-xs text-primary font-medium mt-0.5">
                Best-match ICP: {dossier.scoreBreakdown.matchedPersonaName}
              </p>
            )}
          </DialogHeader>

          {/* Partner / channel fit banner */}
          {dossier?.scoreBreakdown?.partnerFit && (
            <div className="rounded-md bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 px-3 py-2 text-xs text-violet-800 dark:text-violet-300" data-testid="partner-fit-banner">
              <p className="font-semibold mb-0.5">Possible partner / channel fit</p>
              <p>{dossier.scoreBreakdown.partnerFitNote ?? "This prospect appears to be at a consulting or systems-integrator firm. Consider a partner engagement angle rather than a direct end-user pitch."}</p>
            </div>
          )}

          {/* Score breakdown — unknown vs mismatch vs match */}
          {dossier?.scoreBreakdown?.signals && dossier.scoreBreakdown.signals.length > 0 && (
            <div className="rounded-md border border-border p-2.5 space-y-1.5" data-testid="score-breakdown">
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">Score breakdown</p>
              {(() => {
                const signals = dossier.scoreBreakdown!.signals!;
                const contactInfoOnly =
                  dossier.icpScore != null &&
                  signals.filter((s) => !["email", "linkedin"].includes(s.key) && s.matched).length === 0 &&
                  signals.some((s) => (s.key === "email" || s.key === "linkedin") && s.matched);
                return (
                  <>
                    {contactInfoOnly && (
                      <div className="rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300 mb-1.5" data-testid="contact-info-only-callout">
                        Only contact-presence points scored — no ICP fit signals matched. This may mean key data (title, industry, geography) is missing rather than a definitive pass.
                      </div>
                    )}
                    {signals.map((s) => {
                      let stateLabel: string;
                      let stateClass: string;
                      if (s.matched) {
                        stateLabel = `+${s.weight}`;
                        stateClass = "text-emerald-600 dark:text-emerald-400 font-semibold";
                      } else if (s.absent) {
                        stateLabel = "unknown";
                        stateClass = "text-muted-foreground italic";
                      } else {
                        stateLabel = "no match";
                        stateClass = "text-muted-foreground";
                      }
                      return (
                        <div key={s.key} className="flex items-start gap-2 text-xs" data-testid={`signal-row-${s.key}`}>
                          <span className="flex-1 text-foreground">{s.label}</span>
                          <span className={stateClass}>{stateLabel}</span>
                          {s.note && (
                            <span className="w-full text-[10px] text-muted-foreground mt-0.5 col-span-2 pl-0">{s.note}</span>
                          )}
                        </div>
                      );
                    })}
                    {dossier.scoreBreakdown?.semanticRoleMatch && (
                      <p className="text-[10px] text-muted-foreground mt-1 pt-1 border-t border-border">
                        ✦ Role matched via semantic analysis (not an exact keyword match).
                      </p>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {dossier?.signals?.discoveryConfidence && (
            <div className="mb-1">
              <DiscoveryConfidenceBadge confidence={dossier.signals.discoveryConfidence} />
            </div>
          )}
          {dossier?.disqualifiedReason && <p className="text-sm text-destructive">{dossier.disqualifiedReason}</p>}
          <p className="text-sm whitespace-pre-wrap leading-relaxed">{dossier?.researchDossier}</p>
          {marketingTouches.length > 0 && (
            <div className="border-t pt-3">
              <button
                className="flex items-center gap-1.5 text-sm font-medium w-full text-left mb-2"
                onClick={() => setMarketingTouchesExpanded(v => !v)}
                data-testid="button-marketing-touches-toggle"
              >
                <Mail className="w-3.5 h-3.5 text-muted-foreground" />
                Marketing touches ({marketingTouches.length})
                <ChevronDown className={`w-3.5 h-3.5 ml-auto text-muted-foreground transition-transform ${marketingTouchesExpanded ? "" : "-rotate-90"}`} />
              </button>
              {marketingTouchesExpanded && (
                <div className="space-y-1.5" data-testid="marketing-touches-list">
                  {marketingTouches.map((t) => (
                    <div key={t.sendId} className="flex items-center gap-2 text-xs" data-testid={`marketing-touch-${t.sendId}`}>
                      <span className="flex-1 truncate text-muted-foreground">{t.subject ?? "(no subject)"}</span>
                      <span className="text-muted-foreground shrink-0">
                        {t.sentAt ? new Date(t.sentAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "—"}
                      </span>
                      {t.openedAt && <Badge variant="outline" className="text-[10px] text-blue-600 border-blue-300 shrink-0">opened</Badge>}
                      {t.clickedAt && <Badge variant="outline" className="text-[10px] text-indigo-600 border-indigo-300 shrink-0">clicked</Badge>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* HubSpot import dialog — search or browse by list, preview, select, import */}
      <Dialog open={hubspotOpen} onOpenChange={(o) => { if (!o) { setHubspotOpen(false); hubspotPreview.clear(); } }}>
        <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Download className="w-4 h-4" /> Import from HubSpot
            </DialogTitle>
            <DialogDescription>
              Search contacts or pick a HubSpot list, choose who to add, then click Import. Contacts already on this campaign are shown greyed-out.
            </DialogDescription>
          </DialogHeader>

          {/* Not connected — inline prompt */}
          {hubspotNotConnected || hubspotPreview.notConnected ? (
            <div className="rounded-md border border-amber-400/50 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-2" data-testid="hubspot-not-connected">
              <p className="text-sm font-medium text-amber-800 dark:text-amber-300">HubSpot isn't connected</p>
              <p className="text-xs text-amber-700 dark:text-amber-400">Connect your HubSpot account in Settings to import contacts from your CRM.</p>
              <Button size="sm" variant="outline" asChild>
                <a href="/app/settings?tab=connections" data-testid="link-connect-hubspot">Go to Integrations →</a>
              </Button>
            </div>
          ) : (
            <>
              {/* Mode toggle: Search contacts | Browse by list */}
              <div className="flex items-center rounded-lg border border-border p-0.5 w-fit">
                <Button
                  variant={hubspotMode === "search" ? "default" : "ghost"}
                  size="sm"
                  className="h-7 px-3 text-xs"
                  onClick={() => { hubspotPreview.clear(); setHubspotMode("search"); }}
                  data-testid="hubspot-tab-search"
                >
                  <Search className="w-3.5 h-3.5 mr-1.5" /> Search contacts
                </Button>
                <Button
                  variant={hubspotMode === "list" ? "default" : "ghost"}
                  size="sm"
                  className="h-7 px-3 text-xs"
                  onClick={() => {
                    hubspotPreview.clear();
                    setHubspotMode("list");
                    loadHubspotLists();
                  }}
                  data-testid="hubspot-tab-list"
                >
                  <ChevronDown className="w-3.5 h-3.5 mr-1.5" /> Browse by list
                </Button>
              </div>

              {/* Search mode */}
              {hubspotMode === "search" && (
                <HubspotCompanySearch company={hubspotPreview.company} query={hubspotPreview.query}
                  onCompanyChange={hubspotPreview.setCompany} onQueryChange={hubspotPreview.setQuery}
                  onSearch={() => void hubspotPreview.search()} searching={hubspotSearching} />
              )}
              {hubspotPreview.error && <p role="alert" className="text-sm text-destructive">{hubspotPreview.error}</p>}
              {hubspotMode === "search" && hubspotPreview.interpreted && (
                <ProspectRequestSummary source="HubSpot"
                  interpreted={hubspotPreview.interpreted.company
                    ? { ...hubspotPreview.interpreted, roles: [], industries: [], geographies: [], segments: [] }
                    : { ...hubspotPreview.interpreted, industries: [], segments: [] }} />
              )}
              {hubspotMode === "search" && <p className="text-xs text-muted-foreground">Preview shows up to 50 contacts. Refine the company or person search to narrow the results.</p>}

              {/* List mode — picker */}
              {hubspotMode === "list" && (
                <div className="flex gap-2 items-center">
                  {hubspotNeedsReconnect ? (
                    <p className="text-sm text-amber-600 dark:text-amber-400 py-1">
                      HubSpot needs to be reconnected to enable list browsing — the{" "}
                      <strong>crm.lists.read</strong> permission wasn't granted when it was first connected.
                      Go to <strong>Settings → Connections</strong> and reconnect HubSpot to grant it.
                    </p>
                  ) : hubspotListsLoading ? (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground py-1">
                      <Loader2 className="w-4 h-4 animate-spin" /> Loading lists…
                    </div>
                  ) : (
                    <Select
                      value={hubspotSelectedList ?? ""}
                      onValueChange={(v) => {
                        setHubspotSelectedList(v);
                        loadContactsFromList(v);
                      }}
                    >
                      <SelectTrigger className="flex-1" data-testid="hubspot-list-picker">
                        <SelectValue placeholder="Choose a HubSpot list…" />
                      </SelectTrigger>
                      <SelectContent>
                        {(hubspotLists ?? []).map((l) => (
                          <SelectItem key={l.listId} value={l.listId}>
                            {l.name}
                            {l.memberCount > 0 && (
                              <span className="ml-2 text-xs text-muted-foreground">({l.memberCount})</span>
                            )}
                          </SelectItem>
                        ))}
                        {hubspotLists?.length === 0 && (
                          <div className="px-3 py-4 text-center text-xs text-muted-foreground">No contact lists found in HubSpot.</div>
                        )}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              )}

              {/* Contact list */}
              {hubspotSearching ? (
                <div className="py-10 flex flex-col items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="w-5 h-5 animate-spin" /> Searching HubSpot…
                </div>
              ) : hubspotContacts && hubspotContacts.length > 0 ? (
                <>
                  <div className="max-h-[50vh] overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-8">
                            <Checkbox
                              checked={hubspotContacts.filter((c) => !c.alreadyOnCampaign).length > 0 &&
                                hubspotContacts.filter((c) => !c.alreadyOnCampaign).every((c) => hubspotSelected.has(c.hubspotContactId))}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  setHubspotSelected(new Set(hubspotContacts.filter((c) => !c.alreadyOnCampaign).map((c) => c.hubspotContactId)));
                                } else {
                                  setHubspotSelected(new Set());
                                }
                              }}
                              data-testid="hubspot-select-all"
                            />
                          </TableHead>
                          <TableHead>Name / Title</TableHead>
                          <TableHead>Company</TableHead>
                          <TableHead>Email</TableHead>
                          <TableHead></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {hubspotContacts.map((c) => (
                          <TableRow
                            key={c.hubspotContactId}
                            className={c.alreadyOnCampaign ? "bg-muted/40" : ""}
                            data-testid={`hubspot-contact-${c.hubspotContactId}`}
                          >
                            <TableCell>
                              <Checkbox
                                checked={hubspotSelected.has(c.hubspotContactId)}
                                disabled={c.alreadyOnCampaign}
                                onCheckedChange={() => {
                                  if (c.alreadyOnCampaign) return;
                                  setHubspotSelected((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(c.hubspotContactId)) next.delete(c.hubspotContactId);
                                    else next.add(c.hubspotContactId);
                                    return next;
                                  });
                                }}
                                data-testid={`hubspot-select-${c.hubspotContactId}`}
                              />
                            </TableCell>
                            <TableCell>
                              <div className={`font-medium ${c.alreadyOnCampaign ? "text-muted-foreground" : ""}`}>{c.name}</div>
                              {c.jobTitle && <div className="text-xs text-muted-foreground">{c.jobTitle}</div>}
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {c.company ?? "—"}
                              {c.location && <span className="block text-xs">{c.location}</span>}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">{c.email ?? "—"}</TableCell>
                            <TableCell>
                              {c.alreadyOnCampaign && (
                                <Badge variant="secondary" className="text-[10px] whitespace-nowrap" data-testid={`hubspot-already-${c.hubspotContactId}`}>
                                  Already added
                                </Badge>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <DialogFooter className="gap-2 items-center sm:justify-between">
                    <span className="text-xs text-muted-foreground">{hubspotSelected.size} selected</span>
                    <Button
                      onClick={() => importHubspotSelected.mutate()}
                      disabled={hubspotSelected.size === 0 || importHubspotSelected.isPending}
                      data-testid="button-import-hubspot-selected"
                    >
                      {importHubspotSelected.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}
                      Import {hubspotSelected.size > 0 ? `${hubspotSelected.size} ` : ""}selected
                    </Button>
                  </DialogFooter>
                </>
              ) : hubspotContacts !== null ? (
                <div className="py-10 text-center text-sm text-muted-foreground">
                  No contacts found. Try a different search term.
                </div>
              ) : null}
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Apollo / CSV import dialog — preview parsed rows, select, import */}
      <Dialog open={csvOpen} onOpenChange={(o) => { if (!o) { setCsvOpen(false); setCsvResult(null); } }}>
        <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="w-4 h-4" /> Import from CSV
            </DialogTitle>
            <DialogDescription>
              {csvResult
                ? `Done — imported ${csvResult.imported} prospect${csvResult.imported !== 1 ? "s" : ""}, skipped ${csvResult.skipped} already on this campaign.`
                : `${csvRows.length} contact${csvRows.length !== 1 ? "s" : ""} found. Select which to import — contacts without an email address are still imported using their LinkedIn URL.`}
            </DialogDescription>
          </DialogHeader>

          {csvResult ? (
            <div className="py-6 text-center space-y-4">
              <p className="text-2xl font-semibold">{csvResult.imported} imported</p>
              {csvResult.skipped > 0 && (
                <p className="text-sm text-muted-foreground">{csvResult.skipped} skipped (already on campaign)</p>
              )}
              <Button onClick={() => { setCsvOpen(false); setCsvResult(null); }} data-testid="button-csv-done">Done</Button>
            </div>
          ) : (
            <>
              <div className="max-h-[55vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
                        <Checkbox
                          checked={csvSelected.size === csvRows.length && csvRows.length > 0}
                          onCheckedChange={(v) => setCsvSelected(v ? new Set(csvRows.map((_, i) => i)) : new Set())}
                          data-testid="checkbox-csv-select-all"
                        />
                      </TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Title</TableHead>
                      <TableHead>Company</TableHead>
                      <TableHead>Email</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {csvRows.map((row, i) => (
                      <TableRow key={i} className={!csvSelected.has(i) ? "opacity-50" : ""} data-testid={`csv-row-${i}`}>
                        <TableCell>
                          <Checkbox
                            checked={csvSelected.has(i)}
                            onCheckedChange={(v) => {
                              const s = new Set(csvSelected);
                              v ? s.add(i) : s.delete(i);
                              setCsvSelected(s);
                            }}
                            data-testid={`checkbox-csv-row-${i}`}
                          />
                        </TableCell>
                        <TableCell className="font-medium">{row.name}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{row.title || "—"}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{row.companyName || "—"}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {row.email ? row.email : (
                            <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                              <Linkedin className="w-3 h-3" /> LinkedIn only
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <DiscoveryImportSettings selectedCount={csvSelected.size}
                companyNames={csvRows.filter((_, index) => csvSelected.has(index)).map(row => row.companyName)}
                value={csvClassification} onChange={setCsvClassification} disabled={csvImporting} />
              <DialogFooter className="gap-2 items-center sm:justify-between">
                <span className="text-xs text-muted-foreground">{csvSelected.size} of {csvRows.length} selected</span>
                <Button
                  onClick={importCsvProspects}
                  disabled={csvSelected.size === 0 || csvImporting}
                  data-testid="button-import-csv-confirm"
                >
                  {csvImporting ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}
                  Import {csvSelected.size > 0 ? `${csvSelected.size} ` : ""}prospect{csvSelected.size !== 1 ? "s" : ""}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <PasteContactsDialog
        open={pasteContactsOpen}
        onOpenChange={setPasteContactsOpen}
        campaignId={id}
        onImport={importPastedProspects}
      />
      {emailThreadEntry?.scope === composeScope && canEditOutreach && <EmailThreadDialog
        key={`${composeScope}:${emailThreadEntry.target?.id ?? "campaign"}`}
        open
        onOpenChange={open => { if (!open) setEmailThreadEntry(null); }}
        campaignId={id}
        scope={composeScope}
        canEdit={canEditOutreach}
        contacts={prospects}
        target={emailThreadEntry.target}
      />}

      {/* Discovery dialog — review web-discovered candidates, then import selected */}
      <Dialog open={discovering} onOpenChange={(o) => {
        if (!o) {
          if (apolloRevealBusy) return;
          discoveryGeneration.current += 1;
          setDiscovering(false);
          setDiscoverResult(null);
          setDiscoverResultGeneration(discoveryGeneration.current);
          setDiscoverResultCompany("");
          setSelected(new Set());
        }
      }}>
        <DialogContent
          className="max-w-2xl"
          onEscapeKeyDown={(event) => { if (apolloRevealBusy) event.preventDefault(); }}
          onPointerDownOutside={(event) => { if (apolloRevealBusy) event.preventDefault(); }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Radar className="w-4 h-4" /> Discover prospects
              {discoverResult && (
                <Badge
                  variant="secondary"
                  className="text-[10px] font-normal ml-1"
                  data-testid="discovery-backend-badge"
                >
                  {discoverResult.backend === "apollo"
                    ? "Results via Apollo"
                    : discoverResult.backend === "salesnav"
                      ? "Results via Sales Navigator"
                      : "Results via web discovery"}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              Net-new people matching this campaign's ICP, scored against your criteria. Pick who to add.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 rounded-md border p-3">
            <div className="space-y-1">
              <Label htmlFor="discovery-request">Who are you looking for? <span className="text-muted-foreground">(optional)</span></Label>
              <p className="text-xs text-muted-foreground">Describe them in your own words. Orbit turns this into job titles, industries and places for Apollo and HubSpot. Leave it blank to use this campaign's targeting. This search does not change the campaign.</p>
            </div>
            <Textarea
              id="discovery-request"
              value={discoverRequest}
              rows={2}
              maxLength={500}
              disabled={discover.isPending || apolloRevealBusy}
              onChange={(e) => {
                discoveryGeneration.current += 1;
                setDiscoverRequest(e.target.value.slice(0, 500));
                setDiscoverResult(null);
                setDiscoverResultGeneration(discoveryGeneration.current);
                setDiscoverResultCompany("");
                setSelected(new Set());
              }}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) runDiscovery(); }}
              placeholder="For example: private equity portfolio operations leaders in the New York area"
              data-testid="input-discovery-request"
            />
            <DiscoveryHubspotCheck company={discoverCompany} onCheck={checkHubspotFirst}
              disabled={discover.isPending || apolloRevealBusy || importDiscovered.isPending} />
            <div className="space-y-1">
              <Label htmlFor="discovery-company">Company name or domain <span className="text-muted-foreground">(optional)</span></Label>
              <p className="text-xs text-muted-foreground">Limit this search to one company. This does not change the campaign's targeting.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="discovery-company"
                value={discoverCompany}
                disabled={discover.isPending || apolloRevealBusy}
                onChange={(e) => {
                  discoveryGeneration.current += 1;
                  setDiscoverCompany(e.target.value.slice(0, 200));
                  setDiscoverResult(null);
                  setDiscoverResultGeneration(discoveryGeneration.current);
                  setDiscoverResultCompany("");
                  setSelected(new Set());
                }}
                onKeyDown={(e) => { if (e.key === "Enter") runDiscovery(); }}
                placeholder="For example, northstar.com"
                maxLength={200}
                data-testid="input-discovery-company"
                className="flex-1"
              />
              <Button onClick={runDiscovery} disabled={discover.isPending || apolloRevealBusy} data-testid="button-run-discovery">
                {discover.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Search className="w-4 h-4 mr-1.5" />}
                {discover.isPending ? "Searching" : "Search prospects"}
              </Button>
            </div>
            {discoverResult?.interpretedRequest && (
              <ProspectRequestSummary interpreted={discoverResult.interpretedRequest}
                source={discoverResult.backend === "apollo" ? "Apollo" : discoverResult.backend === "salesnav" ? "Sales Navigator" : "the web"} />
            )}
            {discoverResult && !discoverResult.interpretedRequest && (
              <p className="text-xs text-muted-foreground" data-testid="discovery-company-used">
                {discoverResultCompany
                  ? <>Results searched for <span className="font-medium text-foreground">{discoverResultCompany}</span>.</>
                  : "Results searched without a company filter, using this campaign's targeting."}
              </p>
            )}
          </div>

          {/* Fallback notice — shown when Apollo returned 0 and we retried with web */}
          {discoverResult?.fallbackReason && (
            <ApolloFallbackNotice
              reason={discoverResult.fallbackReason}
              diagnostics={discoverResult.apolloDiagnostics}
            />
          )}
          {campaign.conferenceId && discoverResult && !discoverResult.apolloPreviews?.length && discoverResult.foundCount === 0 && (discoverResult.backend !== "apollo" || !!discoverResult.fallbackReason) && (
            <div className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              No matching contacts were returned by the available discovery sources. This does not mean the company has no relevant people or that anyone's event attendance was checked. You can also research externally in Wiza or Sales Navigator, then paste or import reviewed contacts.
            </div>
          )}

          {apolloPreviewSection && !previewsAfterCandidates && apolloPreviewSection}

          {/* Sales Navigator availability notice */}
          {salesNavBackend && !salesNavBackend.available && (
            <div className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs text-muted-foreground" data-testid="salesnav-unavailable-notice">
              <span className="inline-flex items-center gap-1 shrink-0">
                <Linkedin className="w-3 h-3" />
                <span className="font-medium">Sales Navigator</span>
              </span>
              <span className="mx-1 text-border">·</span>
              <Badge variant="outline" className="text-[10px] shrink-0">Coming soon</Badge>
              <span className="text-muted-foreground/70">LinkedIn's API doesn't support direct access yet.</span>
            </div>
          )}

          {discover.isPending ? (
            <div className="py-10 flex flex-col items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin" />
              Searching{apolloBackend?.available ? " Apollo" : " public sources"}…
            </div>
          ) : discoverResult && discoverResult.candidates.length > 0 ? (
            <>
              <div className="max-h-[50vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8"></TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Company</TableHead>
                      <TableHead className="text-center">Score</TableHead>
                      <TableHead>Source</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {discoverResult.candidates.map((c, i) => (
                      <TableRow key={i} data-testid={`discovery-candidate-${i}`}>
                        <TableCell>
                          <Checkbox checked={selected.has(i)} disabled={apolloRevealBusy} onCheckedChange={() => toggleSelected(i)} data-testid={`discovery-select-${i}`} />
                        </TableCell>
                        <TableCell>
                          <div className="font-medium">{c.candidate.name}</div>
                          {c.candidate.title && <div className="text-xs text-muted-foreground">{c.candidate.title}</div>}
                        </TableCell>
                        <TableCell className="text-sm">{c.candidate.companyName ?? "—"}</TableCell>
                        <TableCell className={`text-center font-semibold ${scoreColor(c.scored.score)}`}>
                          {c.scored.disqualified ? "DQ" : c.scored.score}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            {c.candidate.sourceUrl ? (
                              <a href={c.candidate.sourceUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline text-xs inline-flex items-center gap-1">
                                source <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                            {c.candidate.confidence === "verified" && (
                              <Badge variant="secondary" className="text-[10px] px-1.5 py-0 bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400 border-0" data-testid={`discovery-confidence-${i}`}>
                                verified
                              </Badge>
                            )}
                            {c.candidate.confidence === "reconfirm" && (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-700" data-testid={`discovery-confidence-${i}`}>
                                re-confirm
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <DiscoveryImportSettings selectedCount={selected.size}
                companyNames={discoverResult.candidates.filter((_, index) => selected.has(index)).map(row => row.candidate.companyName)}
                value={discoveryClassification} onChange={setDiscoveryClassification}
                disabled={importDiscovered.isPending || discover.isPending || apolloRevealBusy} />
              <DialogFooter className="gap-2 items-center sm:justify-between">
                <span className="text-xs text-muted-foreground">{selected.size} of {discoverResult.candidates.length} selected</span>
                <Button onClick={() => importDiscovered.mutate()} disabled={selected.size === 0 || importDiscovered.isPending || discover.isPending || apolloRevealBusy} data-testid="button-import-discovered">
                  {importDiscovered.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}
                  Import selected
                </Button>
              </DialogFooter>
            </>
          ) : discoverResult ? (
            <div className="py-8 text-center space-y-1.5" data-testid="discovery-empty-state">
              <p className="text-sm font-medium">{discoverResult.apolloPreviews?.length ? "Apollo previews are ready to review" : "No new prospects found"}</p>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                {discoverResult.apolloPreviews?.length
                  ? discoverResult.apolloPreviewScope === "broadened"
                    ? "Apollo found masked people from a broadened search, not exact matches. Select any you want to reveal below; they will appear here for manual import review only after a separate paid confirmation."
                    : "Apollo found masked matches. Select any you want to reveal above; they will appear here for manual import review only after a separate paid confirmation."
                  : campaign.conferenceId && discoverResult.foundCount === 0
                  ? "No Orbit discovery results for this event. Research in Wiza or Sales Navigator outside Orbit, then import reviewed contacts above."
                  : discoverResult.fallbackReason
                  ? "Apollo returned no matches and web discovery also found no results. Try a different company filter or widen the campaign's roles, industries, or geographies."
                  : "Everyone found is already on this campaign, or no matches were found. Try a different company filter or widen the campaign's roles, industries, or geographies."}
              </p>
            </div>
          ) : (
            <div className="py-8 text-center space-y-1.5" data-testid="discovery-initial-state">
              <p className="text-sm font-medium">Ready when you are</p>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">Choose an optional company filter, then search to find prospects for this campaign.</p>
            </div>
          )}
          {apolloPreviewSection && previewsAfterCandidates && apolloPreviewSection}
          {discoverResult?.relaxationApplied && (
            <p className="text-[11px] text-muted-foreground border-t pt-2" data-testid="discovery-relaxation-notice">
              The exact filters returned no one, so the search was automatically broadened: {discoverResult.relaxationApplied}.
            </p>
          )}
          {discoverResult?.intentExpansion && (
            <p className="text-[11px] text-muted-foreground border-t pt-2" data-testid="discovery-intent-expansion-notice">
              Targeting interpreted broadly
              {discoverResult.intentExpansion.addedGeographies.length > 0 && <> — nearby areas: {discoverResult.intentExpansion.addedGeographies.slice(0, 4).join(", ")}{discoverResult.intentExpansion.addedGeographies.length > 4 ? "…" : ""}</>}
              {discoverResult.intentExpansion.addedIndustries.length > 0 && <> — adjacent industries: {discoverResult.intentExpansion.addedIndustries.slice(0, 4).join(", ")}{discoverResult.intentExpansion.addedIndustries.length > 4 ? "…" : ""}</>}
              {discoverResult.intentExpansion.addedRoles.length > 0 && <> — title variants: {discoverResult.intentExpansion.addedRoles.slice(0, 4).join(", ")}{discoverResult.intentExpansion.addedRoles.length > 4 ? "…" : ""}</>}
            </p>
          )}
          {discoverResult?.accountCluster && discoverResult.accountCluster.length > 0 && (
            <p className="text-[11px] text-muted-foreground border-t pt-2" data-testid="discovery-account-cluster-notice">
              Included decision-makers from {discoverResult.accountCluster.length} fitting compan{discoverResult.accountCluster.length === 1 ? "y" : "ies"} in your target area (companies-first search for event invites).
            </p>
          )}
          {discoverResult?.expansionSummary && (
            <p className="text-[11px] text-muted-foreground border-t pt-2 flex items-center gap-1" data-testid="discovery-expansion-notice">
              <Search className="w-3 h-3 shrink-0" />
              Searched {discoverResult.expansionSummary.expandedCount} companies similar to{" "}
              {discoverResult.expansionSummary.seedCompanies.length === 1
                ? discoverResult.expansionSummary.seedCompanies[0]
                : discoverResult.expansionSummary.seedCompanies.slice(0, -1).join(", ") +
                  " & " +
                  discoverResult.expansionSummary.seedCompanies.at(-1)}
            </p>
          )}
          {discoverResult && discoverResult.droppedCount > 0 && (
            <p className="text-[11px] text-muted-foreground border-t pt-2" data-testid="discovery-dropped-notice">
              {discoverResult.droppedCount} candidate{discoverResult.droppedCount === 1 ? " was" : "s were"} filtered out — they appeared to be company names, role labels, or incomplete names rather than real people.
            </p>
          )}
        </DialogContent>
      </Dialog>

      <OutreachContactContext contact={historyContact} canEdit={canEditOutreach} onClose={() => setHistoryContact(null)}
        onEditContact={historyContact && canEditOutreach ? () => { openEditProspect(historyContact); setHistoryContact(null); } : undefined} />
      {canEditOutreach && savedDraftContact?.scope === composeScope && <SavedOutreachDrafts
        key={JSON.stringify([composeScope, savedDraftContact.person.id, savedDraftContact.draftId])}
        prospectId={savedDraftContact.person.id} prospectName={savedDraftContact.person.name || savedDraftContact.person.email || "Contact"}
        campaignId={id} scope={composeScope} requestedDraftId={savedDraftContact.draftId}
        onClose={() => setSavedDraftContact(null)}
        onOpen={touch => { openDraft(touch, savedDraftContact.person); setSavedDraftContact(null); }}
      />}
      {outreachPreflight.dialog(canEditOutreach)}
      {/* Operator-only compose clarification; blocked model output is never shown as a recipient draft. */}
      {classification.editingPeople.length > 0 && <ClassificationEditor key={classification.editorKey}
        people={classification.editingPeople} onClose={classification.closeEditor}
        onSave={classification.save} isSaving={classification.isSaving} error={classification.error} />}
      {scoreContact?.scope === scoreScope && <ProspectScoreDialog key={`${scoreScope}:${scoreContact.person.id}`} person={scoreContact.person} campaignId={id} criteria={campaign.targetingFilter} role={user?.role} onClose={() => setScoreContact(null)} />}
      {composeRecovery && <ComposeClarificationDialog
        open={clarifications.open}
        onOpenChange={clarifications.setOpen}
        recipientName={composeRecovery.vars.prospect.name}
        channelLabel={composeRecovery.vars.channel === "linkedin" ? "LinkedIn" : "Email"}
        code={composeRecovery.code}
        explanation={composeRecovery.explanation}
        questions={composeRecovery.questions}
        additionalContext={composeRecovery.additionalContext}
        onContextChange={clarifications.updateContext}
        retryError={composeRecovery.retryError}
        isPending={compose.isPending}
        onDiscard={clarifications.discard}
        rememberForCampaign={rememberClarification}
        onRememberChange={setRememberClarification}
        onRetry={() => compose.mutate({
          ...composeRecovery.vars, additionalContext: composeRecovery.additionalContext,
          rememberContext: rememberClarification,
        })}
      />}

      {/* Draft review dialog */}
      <Dialog open={!!draft} onOpenChange={(o) => { if (!o) { setDraft(null); setSharpenResult(null); setReviewQueue(null); queryClient.invalidateQueries({ queryKey: pendingDraftsKey(id) }); } }}>
        <DialogContent className="max-w-xl max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            {reviewQueue && <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground" data-testid="review-queue-nav">
              <span>Draft {reviewQueue.index + 1} of {reviewQueue.drafts.length}{draftProspect ? ` · ${draftProspect.name}${roleLine(draftProspect) ? ` (${roleLine(draftProspect)})` : ""}` : ""}</span>
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={reviewQueue.index === 0 || saveDraft.isPending || approve.isPending} onClick={() => moveInQueue(-1)} data-testid="button-review-prev">Previous</Button>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={saveDraft.isPending || approve.isPending} onClick={() => moveInQueue(1)} data-testid="button-review-next">
                  {reviewQueue.index + 1 >= reviewQueue.drafts.length ? "Finish" : "Skip to next"}
                </Button>
              </span>
            </div>}
            <DialogTitle className="flex items-center gap-2">
              {isLinkedInDraft ? <Linkedin className="w-4 h-4" /> : <Mail className="w-4 h-4" />}
              Review draft — step {draft?.stepNumber}
              {isLinkedInDraft && draft?.linkedinFormat && (
                <Badge variant="secondary" className="text-[10px]">{LINKEDIN_FORMAT_LABELS[draft.linkedinFormat]}</Badge>
              )}
              {isLinkedInDraft && draft?.intent === "engagement" && (
                <Badge variant="outline" className="text-[10px]">Engagement</Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {isLinkedInDraft
                ? "You send LinkedIn messages by hand: review, copy, then paste into LinkedIn. LinkedIn can't pre-fill the message for you."
                : "Save and edit this draft in Orbit without Outlook. Approve → Outlook creates an Outlook draft; you click Send there."}
            </DialogDescription>
          </DialogHeader>

          {featuredCollateral(draft?.resourceId) && (
            <p className="text-xs text-muted-foreground" data-testid="text-draft-collateral">
              Features <strong className="font-medium text-foreground">{collateralTitle(featuredCollateral(draft?.resourceId)!)}</strong>, as a link. Check that what the draft says about it matches the key points.
            </p>
          )}
          {draftOutreachContext.data?.hold && <div role="alert" className="rounded-lg border border-amber-400/60 bg-amber-500/10 p-3 text-sm">This contact is on hold across all campaigns. Approval is blocked until the hold is released.</div>}
          {draftOutreachContext.isError && <div role="alert" className="text-sm text-destructive">Contact hold could not be checked. <Button size="sm" variant="outline" onClick={() => draftOutreachContext.refetch()}>Retry context</Button></div>}
          {draft?.channel === "email" && (
            <div className="space-y-1.5">
              <Label htmlFor="d-subject">Subject</Label>
              <Input id="d-subject" value={draftSubject} onChange={(e) => setDraftSubject(e.target.value)} data-testid="input-draft-subject" />
            </div>
          )}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="d-body">Body</Label>
              {draftLimit != null && (
                <span className={`text-[11px] tabular-nums ${draftOverLimit ? "text-destructive font-medium" : "text-muted-foreground"}`} data-testid="draft-char-count">
                  {draftBody.length}/{draftLimit}
                </span>
              )}
            </div>
            <Textarea id="d-body" value={draftBody} onChange={(e) => setDraftBody(e.target.value)} rows={9} data-testid="input-draft-body" />
            {draftOverLimit && (
              <p className="text-[11px] text-destructive">
                Over LinkedIn's {draftLimit}-character limit for a {draft?.linkedinFormat === "connect_request" ? "connection note" : "message"} — trim before sending.
              </p>
            )}
          </div>

          {/* LinkedIn paste-assist: copy + open the right LinkedIn screen. */}
          {isLinkedInDraft && (
            <div className="rounded-md border p-2.5 space-y-2">
              {!draftHasProfile ? (
                <div className="flex items-start justify-between gap-3">
                  <div className="text-sm">
                    <p className="font-medium">No LinkedIn profile on file</p>
                    <p className="text-xs text-muted-foreground">Find it to open the right screen, or add it on the prospect.</p>
                  </div>
                  {draftProspect && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0"
                      onClick={() => enrich.mutate(draftProspect.id)}
                      disabled={enrich.isPending && enrich.variables === draftProspect.id}
                      data-testid="draft-find-linkedin"
                    >
                      {enrich.isPending && enrich.variables === draftProspect.id
                        ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                        : <UserSearch className="w-3.5 h-3.5 mr-1" />}
                      Find LinkedIn
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="default" onClick={() => copyToClipboard(draftBody)} data-testid="draft-copy">
                    <Copy className="w-3.5 h-3.5 mr-1" /> Copy message
                  </Button>
                  {draft?.linkedinFormat === "direct_message" && draftDeepLinks?.messaging && (
                    <Button size="sm" variant="outline" asChild data-testid="draft-open-messaging">
                      <a href={draftDeepLinks.messaging} target="_blank" rel="noreferrer">
                        <Send className="w-3.5 h-3.5 mr-1" /> Open message <ExternalLink className="w-3 h-3 ml-1" />
                      </a>
                    </Button>
                  )}
                  {draftDeepLinks?.profile && (
                    <Button size="sm" variant="outline" asChild data-testid="draft-open-profile">
                      <a href={draftDeepLinks.profile} target="_blank" rel="noreferrer">
                        <Linkedin className="w-3.5 h-3.5 mr-1" /> Open profile <ExternalLink className="w-3 h-3 ml-1" />
                      </a>
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          {draftFlags && (
            <div className={`rounded-md border p-2.5 text-sm ${draftFlags.flags.length === 0 ? "border-emerald-500/40" : draftHardBlocked ? "border-destructive/50" : "border-amber-500/40"}`}>
              <div className="flex items-center gap-1.5 font-medium mb-1">
                {draftFlags.flags.length === 0 ? (
                  <><ShieldCheck className="w-4 h-4 text-emerald-500" /> Compliance clean</>
                ) : (
                  <><ShieldAlert className={`w-4 h-4 ${draftHardBlocked ? "text-destructive" : "text-amber-500"}`} /> {draftFlags.flags.length} flag(s)</>
                )}
              </div>
              <ul className="space-y-0.5 text-muted-foreground">
                {draftFlags.flags.map((f, i) => (
                  <li key={i}>
                    <span className="font-mono text-[11px] uppercase mr-1.5">{f.kind.replace("_", " ")}</span>
                    {f.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {sharpenResult && (
            <div className="rounded-md border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 p-3 space-y-3">
              {sharpenResult.subject && sharpenOriginal.subject && sharpenResult.subject !== sharpenOriginal.subject && (
                <SharpenDiffPanel
                  before={sharpenOriginal.subject}
                  after={sharpenResult.subject}
                  beforeLabel="Subject — before"
                  afterLabel="Subject — after"
                  maxHeight="max-h-16"
                />
              )}
              <SharpenDiffPanel
                before={sharpenOriginal.body}
                after={sharpenResult.body}
                beforeLabel="Body — before"
                afterLabel="Body — after"
                maxHeight="max-h-40"
              />
              <div>
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 mb-1">What changed</p>
                <ul className="space-y-0.5">
                  {sharpenResult.changelog.map((item, i) => (
                    <li key={i} className="text-xs text-amber-700 dark:text-amber-400">• {item}</li>
                  ))}
                </ul>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    setDraftBody(sharpenResult.body);
                    if (sharpenResult.subject) setDraftSubject(sharpenResult.subject);
                    setSharpenResult(null);
                  }}
                  data-testid="button-sharpen-accept"
                >
                  Accept changes
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSharpenResult(null)} data-testid="button-sharpen-reject">
                  Discard
                </Button>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 flex-wrap">
            <Button variant="outline" size="sm" onClick={() => { setSharpenOriginal({ body: draftBody, subject: draftSubject }); setSharpenResult(null); sharpenTouch.mutate(); }} disabled={sharpenTouch.isPending} data-testid="button-sharpen-touch">
              {sharpenTouch.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Scissors className="w-4 h-4 mr-1" />}
              Sharpen writing
            </Button>
            <div className="flex-1" />
            <Button variant="outline" onClick={() => saveDraft.mutate()} disabled={saveDraft.isPending || approve.isPending} data-testid="button-save-draft">
              {saveDraft.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <PenLine className="w-4 h-4 mr-1" />}
              Save in Orbit & re-scan
            </Button>
            <Button onClick={() => approve.mutate()} disabled={approve.isPending || saveDraft.isPending || sharpenTouch.isPending || !!sharpenResult || draftHardBlocked || !draftOutreachContext.data || draftOutreachContext.isError || draftOutreachContext.data.hold} data-testid="button-approve-draft">
              {approve.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : draft?.channel === "email" ? <Send className="w-4 h-4 mr-1" /> : <ExternalLink className="w-4 h-4 mr-1" />}
              {draft?.channel === "email" ? "Approve → Outlook" : "Approve"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete campaign confirmation */}
      <CampaignMoveMarketDialog open={moveMarketOpen} onOpenChange={setMoveMarketOpen} campaignId={campaign.id} campaignName={campaign.name} campaignMarketId={campaign.marketId} />
      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete campaign?</AlertDialogTitle>
            <AlertDialogDescription>
              <strong>{campaign?.name}</strong> will be permanently removed. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deleteCampaign.mutate()}
              data-testid="confirm-delete-campaign"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </div>
    </AppLayout>
  );
}
