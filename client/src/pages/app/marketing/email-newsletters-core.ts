export interface SavedNewsletterFilters {
  page: number;
  pageSize?: number;
  q?: string;
  status: string;
  label: string;
  campaignId: string;
  from?: string;
  to?: string;
}

export function buildSavedNewsletterSearchParams(filters: SavedNewsletterFilters): string {
  const params = new URLSearchParams({
    page: String(filters.page),
    pageSize: String(filters.pageSize ?? 25),
    status: filters.status,
    label: filters.label,
    campaignId: filters.campaignId,
  });
  if (filters.q?.trim()) params.set("q", filters.q.trim());
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  return params.toString();
}

export interface DeliveryConfirmation {
  emailId: string;
  context: string;
  mode: string;
  fingerprint: string;
}

export function isCurrentDeliveryConfirmation(
  confirmation: DeliveryConfirmation | null | undefined,
  current: DeliveryConfirmation,
): boolean {
  return !!confirmation &&
    confirmation.emailId === current.emailId &&
    confirmation.context === current.context &&
    confirmation.mode === current.mode &&
    confirmation.fingerprint === current.fingerprint;
}

export async function fetchSavedNewsletterDetailForContext<T = unknown>(
  emailId: string,
  expectedContext: string,
  getCurrentContext: () => string,
  request: typeof fetch = fetch,
): Promise<T> {
  if (getCurrentContext() !== expectedContext) {
    throw new Error("Workspace context changed. This action was cancelled.");
  }
  const response = await request(`/api/email/saved/${encodeURIComponent(emailId)}`, {
    credentials: "include",
  });
  const result = await response.json().catch(() => ({}));
  if (getCurrentContext() !== expectedContext) {
    throw new Error("Workspace context changed. This action was cancelled.");
  }
  if (!response.ok) {
    throw new Error((result as { error?: string }).error || "Could not load newsletter details.");
  }
  return result as T;
}

export interface DraftDeliveryFields {
  senderIdentityId?: string | null;
  marketingSegmentId?: string | null;
  recipientListId?: string | null;
  scheduledAt?: string | null;
}

export interface SendDialogDefaults {
  sendMode: "list" | "segment" | "test";
  sendSegmentId: string;
  sendListId: string;
  sendSenderIdentityId: string;
  sendScheduleAt: string;
}

export function formatDateTimeLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function deriveSendDialogDefaults(
  email: DraftDeliveryFields,
  now: Date = new Date(),
): SendDialogDefaults {
  const sendSegmentId = email.marketingSegmentId?.trim() || "";
  const sendListId = !sendSegmentId ? (email.recipientListId?.trim() || "") : "";
  const sendMode: "list" | "segment" | "test" = sendSegmentId
    ? "segment"
    : sendListId
      ? "list"
      : "test";

  let sendScheduleAt = "";
  if (email.scheduledAt) {
    const parsed = new Date(email.scheduledAt);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > now.getTime()) {
      sendScheduleAt = formatDateTimeLocalInput(parsed);
    }
  }

  return {
    sendMode,
    sendSegmentId,
    sendListId,
    sendSenderIdentityId: email.senderIdentityId?.trim() || "",
    sendScheduleAt,
  };
}

export interface SendExclusionDefaults {
  sendExcludeUnengaged: boolean;
  sendMarketingContactsOnly: boolean;
}

export function deriveSendExclusionDefaults(
  tenantInfo?: {
    defaultExcludeUnengaged?: boolean | null;
    defaultMarketingContactsOnly?: boolean | null;
  } | null,
): SendExclusionDefaults {
  return {
    sendExcludeUnengaged: tenantInfo?.defaultExcludeUnengaged === true,
    sendMarketingContactsOnly: tenantInfo?.defaultMarketingContactsOnly === true,
  };
}

export interface EditDeliveryDefaults {
  senderIdentityId: string;
  audienceType: "none" | "segment" | "list";
  marketingSegmentId: string;
  recipientListId: string;
}

export function deriveEditDeliveryDefaults(email: DraftDeliveryFields): EditDeliveryDefaults {
  const marketingSegmentId = email.marketingSegmentId?.trim() || "";
  const recipientListId = !marketingSegmentId ? (email.recipientListId?.trim() || "") : "";
  const audienceType: "none" | "segment" | "list" = marketingSegmentId
    ? "segment"
    : recipientListId
      ? "list"
      : "none";
  return {
    senderIdentityId: email.senderIdentityId?.trim() || "",
    audienceType,
    marketingSegmentId,
    recipientListId,
  };
}

export interface CloneableSavedNewsletter extends DraftDeliveryFields {
  subject: string;
  htmlBody: string;
  textBody?: string | null;
  platform?: string | null;
  tone?: string | null;
  label?: string | null;
  subjectLineSuggestions?: string[] | null;
  coachingTips?: string[] | null;
  sourceAssetIds?: string[] | null;
  fontFamily?: string | null;
}

function deriveCarriedDeliveryTargets(email: DraftDeliveryFields) {
  const senderIdentityId = email.senderIdentityId?.trim() || null;
  const marketingSegmentId = email.marketingSegmentId?.trim() || null;
  const recipientListId = !marketingSegmentId ? (email.recipientListId?.trim() || null) : null;
  return {
    senderIdentityId,
    marketingSegmentId,
    recipientListId,
  };
}

export function buildDuplicateNewsletterPayload(email: CloneableSavedNewsletter) {
  return {
    subject: `${email.subject} (copy)`,
    htmlBody: email.htmlBody,
    textBody: email.textBody,
    platform: email.platform,
    tone: email.tone,
    subjectLineSuggestions: email.subjectLineSuggestions,
    coachingTips: email.coachingTips,
    sourceAssetIds: Array.isArray(email.sourceAssetIds) && email.sourceAssetIds.length > 0 ? email.sourceAssetIds : undefined,
    fontFamily: email.fontFamily || undefined,
    ...deriveCarriedDeliveryTargets(email),
  };
}

export function buildRescheduleNewsletterPayload(email: CloneableSavedNewsletter, scheduledAt: string) {
  return {
    subject: email.subject,
    htmlBody: email.htmlBody,
    textBody: email.textBody,
    platform: email.platform,
    tone: email.tone,
    label: email.label,
    subjectLineSuggestions: email.subjectLineSuggestions,
    coachingTips: email.coachingTips,
    sourceAssetIds: Array.isArray(email.sourceAssetIds) && email.sourceAssetIds.length > 0 ? email.sourceAssetIds : undefined,
    fontFamily: email.fontFamily || undefined,
    ...deriveCarriedDeliveryTargets(email),
    scheduledAt,
  };
}

export interface DraftDeliveryPayload {
  senderIdentityId: string | null;
  marketingSegmentId: string | null;
  recipientListId: string | null;
}

export function buildDraftDeliveryPayload(delivery: EditDeliveryDefaults): DraftDeliveryPayload {
  const senderIdentityId = delivery.senderIdentityId.trim() || null;
  if (delivery.audienceType === "segment") {
    return {
      senderIdentityId,
      marketingSegmentId: delivery.marketingSegmentId.trim() || null,
      recipientListId: null,
    };
  }
  if (delivery.audienceType === "list") {
    return {
      senderIdentityId,
      marketingSegmentId: null,
      recipientListId: delivery.recipientListId.trim() || null,
    };
  }
  return {
    senderIdentityId,
    marketingSegmentId: null,
    recipientListId: null,
  };
}
