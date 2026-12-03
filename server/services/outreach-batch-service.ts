/**
 * Batch drafting — service.
 *
 * Starts a batch, runs it in the background (bounded concurrency, each person
 * through `composeTouch` with every normal check), and reports progress and the
 * resulting drafts for review. Quota is reserved per draft exactly like the
 * single compose route. Nothing is approved or sent here.
 */

import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import {
  outreachBatches, outreachTouches,
  type OutreachBatch, type OutreachBatchItem, type OutreachChannel,
} from "@shared/schema";
import type { LinkedInFormat, OutreachIntent } from "@shared/linkedin-outreach";
import { composeTouch, type ComposeCache } from "./outreach-composer-service";
import { getOutreachContext, OutreachContextError } from "./outreach-context-service";
import { getProspectsWithContacts } from "./prospect-contact-service";
import { reserveManualAction } from "./manual-action-quota";
import {
  BATCH_CONCURRENCY, batchCounts, batchFailure, batchFinished, batchReadiness, initialBatchItems, interruptItems, reconcileDrafted, skipRemaining,
  type StartBatchInput,
} from "./outreach-batch-core";

export interface BatchActor {
  tenantDomain: string;
  marketId: string;
  userId: string;
  isDefaultMarket: boolean;
}

/** Records the AI usage of one draft (the route supplies its usage logger). */
export type BatchUsageLogger = (draft: { provider: string; model: string; inputTokens: number; outputTokens: number; batchId: string }) => Promise<void>;

export class OutreachBatchError extends Error {
  constructor(message: string, public status = 400, public code = "OUTREACH_BATCH_INVALID") { super(message); }
}

/** Batches with a live runner in this process. Anything else unfinished was interrupted. */
const activeBatches = new Set<string>();

async function campaignFor(actor: BatchActor, campaignId: string) {
  const { getCampaign } = await import("./outreach-interview-service");
  const campaign = await getCampaign(actor.tenantDomain, campaignId);
  if (!campaign || (actor.marketId && campaign.marketId && campaign.marketId !== actor.marketId)) {
    throw new OutreachBatchError("Campaign not found.", 404, "OUTREACH_BATCH_NOT_FOUND");
  }
  return campaign;
}

/** Load the selected people, in selection order, confirming each belongs to the campaign. */
async function campaignPeople(actor: BatchActor, campaignId: string, prospectIds: string[]) {
  const people = await getProspectsWithContacts(prospectIds);
  const byId = new Map(people.map((p) => [p.id, p]));
  const ordered = prospectIds.map((id) => byId.get(id));
  if (ordered.some((p) => !p || p.tenantDomain !== actor.tenantDomain || p.campaignId !== campaignId)) {
    throw new OutreachBatchError("Some selected people are no longer in this campaign. Refresh and select again.", 409, "OUTREACH_BATCH_STALE");
  }
  return ordered as NonNullable<(typeof ordered)[number]>[];
}

/**
 * What the seller needs to see before drafting: who is ready, who has
 * correspondence to review first, and who can't be drafted and why.
 */
export async function previewBatch(actor: BatchActor, campaignId: string, prospectIds: string[], channel: OutreachChannel) {
  await campaignFor(actor, campaignId);
  const people = await campaignPeople(actor, campaignId, prospectIds);
  return Promise.all(people.map(async (p) => {
    const ctx = await getOutreachContext(actor.tenantDomain, p.id, actor.marketId);
    const meeting = p.meeting;
    const { readiness, reason } = batchReadiness({
      removed: ctx.removed, hold: ctx.hold, hasEmail: !!p.email, activityCount: ctx.activities.length,
      excludedFromEvent: !!meeting && (["do_not_contact", "declined", "unavailable"].includes(meeting.stage ?? "") || meeting.attendance === "not_attending"),
    }, channel);
    const last = ctx.activities[0];
    return {
      prospectId: p.id, name: p.name, email: p.email, title: p.title, companyName: p.companyName,
      readiness, reason, fingerprint: ctx.fingerprint, messagingGroup: ctx.messagingGroup,
      activityCount: ctx.activities.length,
      lastActivity: last ? {
        direction: last.direction, channel: last.channel, outcome: last.outcome, occurredAt: last.occurredAt,
        sender: last.sender, message: (last.message ?? "").slice(0, 280), reply: (last.reply ?? "").slice(0, 280),
      } : null,
    };
  }));
}

export async function startBatch(
  actor: BatchActor, campaignId: string, input: StartBatchInput,
  options: { publicBaseUrl?: string; logUsage?: BatchUsageLogger } = {},
): Promise<OutreachBatch> {
  const campaign = await campaignFor(actor, campaignId);
  const channels = campaign.channels?.length ? campaign.channels : ["email", "linkedin"];
  if (!channels.includes(input.channel)) throw new OutreachBatchError("This campaign doesn't use that channel.");
  const people = await campaignPeople(actor, campaignId, input.prospectIds);
  const items = initialBatchItems(people.map((p) => ({ id: p.id, name: p.name || p.email || "Contact" })), input.fingerprints);
  const linkedinFormat = input.channel === "linkedin" ? (input.linkedinFormat as LinkedInFormat | null | undefined) ?? "direct_message" : null;
  const [batch] = await db.insert(outreachBatches).values({
    tenantDomain: actor.tenantDomain, campaignId, createdBy: actor.userId,
    channel: input.channel, linkedinFormat, intent: (input.intent as OutreachIntent | null | undefined) ?? "outreach",
    baseSubject: input.channel === "email" ? input.baseSubject?.trim() || null : null,
    baseBody: input.baseBody.trim(), guidance: input.guidance?.trim() || null,
    items, status: "running",
  }).returning();
  activeBatches.add(batch.id);
  void runBatch(batch, actor, options)
    .catch((error) => console.error("[outreach-batch] run failed", batch.id, error?.message))
    .finally(() => activeBatches.delete(batch.id));
  return batch;
}

async function runBatch(batch: OutreachBatch, actor: BatchActor, { publicBaseUrl, logUsage }: { publicBaseUrl?: string; logUsage?: BatchUsageLogger }) {
  let items: OutreachBatchItem[] = [...batch.items];
  // One writer: every progress update is persisted in order.
  let saving: Promise<unknown> = Promise.resolve();
  const save = (finished = false) => {
    const snapshot = [...items];
    saving = saving.then(() => db.update(outreachBatches).set({
      items: snapshot, updatedAt: new Date(), ...(finished ? { status: "completed", completedAt: new Date() } : {}),
    }).where(eq(outreachBatches.id, batch.id))).catch((error) => console.error("[outreach-batch] save failed", batch.id, error?.message));
    return saving;
  };
  const update = (prospectId: string, patch: Partial<OutreachBatchItem>) => {
    items = items.map((item) => item.prospectId === prospectId ? { ...item, ...patch } : item);
    return save();
  };

  const tenant = await storage.getTenantByDomain(actor.tenantDomain);
  const plan = tenant?.plan ?? "free";
  const cache: ComposeCache = new Map();
  const base = { subject: batch.baseSubject, body: batch.baseBody, guidance: batch.guidance };
  // Set by a worker (quota reached); a cast keeps TS from narrowing it to null.
  let stopped = null as { reason: string; code: string } | null;

  const failed = (item: OutreachBatchItem, error: unknown) => update(item.prospectId, { status: "failed", ...batchFailure(error) });

  // Every failure stays with its own person: a draft never rejects the run.
  const draftOne = async (item: OutreachBatchItem) => {
    let reservation: Awaited<ReturnType<typeof reserveManualAction>>;
    try {
      reservation = await reserveManualAction(actor.tenantDomain, plan, "generateOutreachDraft", actor.userId);
    } catch (error) {
      console.error("[outreach-batch] allowance check failed", batch.id, item.prospectId, (error as Error)?.message);
      await failed(item, Object.assign(new Error("Couldn't check the monthly draft allowance. Draft this person again."), { code: "QUOTA_CHECK_FAILED" }));
      return;
    }
    if (!reservation.ok) {
      stopped ??= { reason: `${reservation.reason} The remaining people weren't drafted.`, code: "QUOTA_REACHED" };
      await update(item.prospectId, { status: "skipped", code: stopped.code, error: reservation.reason });
      return;
    }
    await update(item.prospectId, { status: "drafting" });
    let result: Awaited<ReturnType<typeof composeTouch>>;
    try {
      result = await composeTouch(actor.tenantDomain, item.prospectId, {
        userId: actor.userId,
        contextFingerprint: item.contextFingerprint ?? undefined,
        channel: batch.channel as OutreachChannel,
        linkedinFormat: batch.linkedinFormat as LinkedInFormat | null,
        intent: batch.intent as OutreachIntent | null,
        isDefaultMarket: actor.isDefaultMarket,
        // The base message carries its own links; no pack item is added.
        collateral: "none",
        publicBaseUrl,
        baseMessage: base,
        batchId: batch.id,
        cache,
      });
    } catch (error) {
      await reservation.commit(false).catch(() => {});
      if (!(error instanceof OutreachContextError) && !(error as { code?: string })?.code) {
        console.error("[outreach-batch] draft failed", batch.id, item.prospectId, (error as Error)?.message);
      }
      await failed(item, error);
      return;
    }
    // The draft is saved: record it before anything else can fail.
    await update(item.prospectId, { status: "drafted", touchId: result.touch.id, code: null, error: null });
    await reservation.commit(true).catch((error) => console.error("[outreach-batch] allowance commit failed", batch.id, (error as Error)?.message));
    await logUsage?.({ provider: result.provider, model: result.model, ...result.usage, batchId: batch.id }).catch(() => {});
  };

  const queue = items.filter((item) => item.status === "queued");
  let next = 0;
  const worker = async () => {
    while (!stopped && next < queue.length) {
      const item = queue[next++];
      await draftOne(item).catch((error) => failed(item, error));
    }
  };
  // Wait for every worker, so the batch stays marked live until all have finished.
  await Promise.allSettled(Array.from({ length: Math.min(BATCH_CONCURRENCY, queue.length) }, worker));
  if (stopped) items = skipRemaining(items, stopped.reason, stopped.code);
  await save(true);
}

/** Close out a batch whose runner is gone (restart), so nothing shows as running forever. */
async function settled(batch: OutreachBatch): Promise<OutreachBatch> {
  if (batch.status !== "running" || activeBatches.has(batch.id)) return batch;
  let items = batch.items;
  if (!batchFinished(items)) {
    // A draft saved just before the restart still counts: link it, so the
    // person isn't offered for drafting again (which would duplicate it).
    const saved = await db.select({ id: outreachTouches.id, prospectId: outreachTouches.prospectId }).from(outreachTouches)
      .where(and(eq(outreachTouches.batchId, batch.id), eq(outreachTouches.tenantDomain, batch.tenantDomain)));
    items = interruptItems(reconcileDrafted(items, saved));
  }
  const [row] = await db.update(outreachBatches)
    .set({ items, status: "completed", completedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(outreachBatches.id, batch.id), eq(outreachBatches.status, "running")))
    .returning();
  return row ?? batch;
}

function summary(batch: OutreachBatch) {
  return {
    id: batch.id, campaignId: batch.campaignId, channel: batch.channel, linkedinFormat: batch.linkedinFormat, intent: batch.intent,
    baseSubject: batch.baseSubject, baseBody: batch.baseBody, guidance: batch.guidance,
    status: batch.status, running: activeBatches.has(batch.id),
    createdAt: batch.createdAt, completedAt: batch.completedAt, counts: batchCounts(batch.items),
  };
}

async function loadBatch(actor: BatchActor, batchId: string) {
  const [row] = await db.select().from(outreachBatches)
    .where(and(eq(outreachBatches.id, batchId), eq(outreachBatches.tenantDomain, actor.tenantDomain)));
  if (!row) throw new OutreachBatchError("Batch not found.", 404, "OUTREACH_BATCH_NOT_FOUND");
  await campaignFor(actor, row.campaignId);
  return settled(row);
}

/** The batch, each person's outcome, and the drafts it produced for review. */
export async function getBatch(actor: BatchActor, batchId: string) {
  const batch = await loadBatch(actor, batchId);
  const touches = await db.select().from(outreachTouches)
    .where(and(eq(outreachTouches.batchId, batch.id), eq(outreachTouches.tenantDomain, actor.tenantDomain)));
  const people = await getProspectsWithContacts([...new Set<string>(touches.map((t) => t.prospectId))]);
  const byId = new Map(people.map((p) => [p.id, p]));
  return {
    ...summary(batch),
    items: batch.items,
    drafts: touches.map((t) => {
      const p = byId.get(t.prospectId);
      return {
        ...t,
        prospect: p ? { id: p.id, name: p.name, email: p.email, title: p.title, companyName: p.companyName, linkedinUrl: p.linkedinUrl } : null,
      };
    }),
  };
}

export async function listBatches(actor: BatchActor, campaignId: string) {
  await campaignFor(actor, campaignId);
  const rows = await db.select().from(outreachBatches)
    .where(and(eq(outreachBatches.tenantDomain, actor.tenantDomain), eq(outreachBatches.campaignId, campaignId)))
    .orderBy(desc(outreachBatches.createdAt)).limit(10);
  const batches = await Promise.all(rows.map(settled));
  const ids = batches.map((b) => b.id);
  const pending = ids.length ? await db.select({ batchId: outreachTouches.batchId, status: outreachTouches.status })
    .from(outreachTouches).where(and(inArray(outreachTouches.batchId, ids), eq(outreachTouches.tenantDomain, actor.tenantDomain))) : [];
  return batches.map((b) => ({
    ...summary(b),
    awaitingApproval: pending.filter((t) => t.batchId === b.id && t.status === "draft_pending_approval").length,
  }));
}
