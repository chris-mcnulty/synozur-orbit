import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  outreachCampaigns, outreachDraftBatches, outreachTouches, prospects,
  type OutreachChannel, type OutreachDraftBatch, type OutreachDraftBatchItem,
} from "@shared/schema";
import {
  DRAFT_BATCH_MAX, isDraftBatchStale, normalizeBatchSelection, requeueInterrupted, stopRemaining,
} from "@shared/outreach-draft-batch";
import { storage } from "../storage";
import { reserveManualAction } from "./manual-action-quota";
import { listCampaignProspects } from "./prospect-contact-service";
import { composeTouch } from "./outreach-composer-service";
import { OutreachComposeError } from "./outreach-draft-outcome";
import { OutreachContextError } from "./outreach-context-service";
import { MeetingError } from "./conference-meetings-service";

export class DraftBatchError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Per-run settings that come from the request, not the database. */
export interface DraftBatchRunOptions {
  userId: string;
  isDefaultMarket?: boolean;
  publicBaseUrl?: string;
}

const HEARTBEAT_MS = 30_000;
const runners = new Set<string>();

type ItemOutcome = { item: Partial<OutreachDraftBatchItem>; stop?: string };

/** Turn a single-draft failure into a status the seller can act on. */
export function classifyDraftFailure(err: unknown): Partial<OutreachDraftBatchItem> {
  if (err instanceof OutreachComposeError) {
    if (err.code === "OUTREACH_NEEDS_INPUT") {
      return { status: "needs_input", message: err.message, questions: err.questions.slice(0, 6) };
    }
    return {
      status: "failed",
      message: err.code === "OUTREACH_INVALID_DRAFT"
        ? "Orbit's draft failed its own checks. Retry this contact."
        : err.message,
    };
  }
  if (err instanceof OutreachContextError) {
    if (err.code === "OUTREACH_REMOVED" || err.code === "OUTREACH_ON_HOLD") return { status: "skipped", message: err.message };
    return { status: "needs_review", message: "Has past emails, notes or a messaging group. Review this contact, then draft." };
  }
  if (err instanceof MeetingError) return { status: "needs_review", message: err.message };
  const message = err instanceof Error ? err.message : "Drafting failed.";
  if (/no email address/i.test(message)) return { status: "skipped", message: "No email address. Enrich the contact or draft a LinkedIn message." };
  return { status: "failed", message: message.slice(0, 300) };
}

async function loadBatch(id: string) {
  const [row] = await db.select().from(outreachDraftBatches).where(eq(outreachDraftBatches.id, id));
  return row;
}

/** Atomic item update. Never changes the batch status. */
async function updateItem(batchId: string, prospectId: string, patch: Partial<OutreachDraftBatchItem>) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(outreachDraftBatches).where(eq(outreachDraftBatches.id, batchId)).for("update");
    if (!row) return;
    const items = row.items.map(item => item.prospectId === prospectId ? { ...item, ...patch } : item);
    await tx.update(outreachDraftBatches).set({ items, heartbeatAt: new Date(), updatedAt: new Date() })
      .where(eq(outreachDraftBatches.id, batchId));
  });
}

async function finishBatch(batchId: string, stopMessage?: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(outreachDraftBatches).where(eq(outreachDraftBatches.id, batchId)).for("update");
    if (!row || row.status !== "running") return;
    const items = stopMessage ? stopRemaining(row.items, stopMessage) : row.items;
    await tx.update(outreachDraftBatches).set({ status: "done", items, updatedAt: new Date() })
      .where(eq(outreachDraftBatches.id, batchId));
  });
}

async function draftOne(batch: OutreachDraftBatch, item: OutreachDraftBatchItem, opts: DraftBatchRunOptions): Promise<ItemOutcome> {
  // Never stack a second pending draft on someone already waiting for review.
  const [pending] = await db.select({ id: outreachTouches.id }).from(outreachTouches).where(and(
    eq(outreachTouches.prospectId, item.prospectId), eq(outreachTouches.campaignId, batch.campaignId),
    eq(outreachTouches.tenantDomain, batch.tenantDomain), eq(outreachTouches.status, "draft_pending_approval"),
  )).limit(1);
  if (pending) return { item: { status: "drafted", touchId: pending.id, message: "Already had a draft waiting for review." } };

  const tenant = await storage.getTenantByDomain(batch.tenantDomain);
  const reservation = await reserveManualAction(batch.tenantDomain, tenant?.plan ?? "free", "generateOutreachDraft", opts.userId);
  if (!reservation.ok) {
    return { item: { status: "skipped", message: reservation.reason }, stop: "Not drafted: the monthly drafting limit was reached." };
  }
  try {
    const result = await composeTouch(batch.tenantDomain, item.prospectId, {
      userId: opts.userId,
      channel: batch.channel as OutreachChannel,
      intent: "outreach",
      isDefaultMarket: opts.isDefaultMarket,
      publicBaseUrl: opts.publicBaseUrl,
    });
    await reservation.commit(true);
    try {
      const { logAiUsage } = await import("../routes/helpers");
      await logAiUsage(
        { tenantDomain: batch.tenantDomain, marketId: batch.marketId ?? "", userId: opts.userId },
        "generateOutreachDraft", result.provider, result.model,
        { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens },
      );
    } catch (logErr) { console.error("[draft-batch] usage logging failed", logErr); }
    return { item: { status: "drafted", touchId: result.touch.id, message: undefined, questions: undefined } };
  } catch (err) {
    await reservation.commit(false);
    if (!(err instanceof OutreachComposeError || err instanceof OutreachContextError || err instanceof MeetingError)) {
      console.error("[draft-batch] draft failed", item.prospectId, err);
    }
    return { item: classifyDraftFailure(err) };
  }
}

async function runBatch(batchId: string, opts: DraftBatchRunOptions) {
  if (runners.has(batchId)) return;
  runners.add(batchId);
  const beat = setInterval(() => {
    void db.update(outreachDraftBatches).set({ heartbeatAt: new Date() })
      .where(and(eq(outreachDraftBatches.id, batchId), eq(outreachDraftBatches.status, "running")))
      .catch(err => console.error("[draft-batch] heartbeat failed", err));
  }, HEARTBEAT_MS);
  try {
    for (;;) {
      const batch = await loadBatch(batchId);
      if (!batch || batch.status !== "running") return;
      const next = batch.items.find(item => item.status === "queued");
      if (!next) { await finishBatch(batchId); return; }
      await updateItem(batchId, next.prospectId, { status: "drafting" });
      let outcome: ItemOutcome;
      try { outcome = await draftOne(batch, next, opts); }
      catch (err) { outcome = { item: classifyDraftFailure(err) }; }
      await updateItem(batchId, next.prospectId, outcome.item);
      if (outcome.stop) { await finishBatch(batchId, outcome.stop); return; }
    }
  } catch (err) {
    console.error("[draft-batch] runner stopped", batchId, err);
    // Leave the batch "running"; its heartbeat goes stale and the next status
    // check resumes it from the first unfinished contact.
  } finally {
    clearInterval(beat);
    runners.delete(batchId);
  }
}

export async function startDraftBatch(input: {
  tenantDomain: string; marketId?: string | null; campaignId: string; prospectIds: string[];
  channel: OutreachChannel; note?: string;
} & DraftBatchRunOptions): Promise<OutreachDraftBatch> {
  const ids = normalizeBatchSelection(input.prospectIds);
  if (!ids.length) throw new DraftBatchError("Select at least one contact.");
  if (ids.length > DRAFT_BATCH_MAX) throw new DraftBatchError(`Select up to ${DRAFT_BATCH_MAX} contacts at a time.`);
  const [campaign] = await db.select().from(outreachCampaigns).where(and(
    eq(outreachCampaigns.id, input.campaignId), eq(outreachCampaigns.tenantDomain, input.tenantDomain)));
  if (!campaign || (input.marketId && campaign.marketId && campaign.marketId !== input.marketId)) {
    throw new DraftBatchError("Campaign not found", 404);
  }
  const members = new Map((await listCampaignProspects(campaign.id))
    .filter(p => p.tenantDomain === input.tenantDomain).map(p => [p.id, p]));
  const missing = ids.filter(id => !members.has(id));
  if (missing.length) throw new DraftBatchError("Some selected contacts are no longer in this campaign. Refresh and select again.", 409);

  if (input.note?.trim()) {
    const { appendCampaignDraftingNote } = await import("./outreach-composer-service");
    await appendCampaignDraftingNote(input.tenantDomain, campaign.id, input.note);
  }

  const batch = await db.transaction(async (tx) => {
    // One run per campaign at a time keeps drafts, quota and order predictable.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`draft-batch:${campaign.id}`}))`);
    const [active] = await tx.select().from(outreachDraftBatches).where(and(
      eq(outreachDraftBatches.campaignId, campaign.id), eq(outreachDraftBatches.status, "running")));
    if (active && !isDraftBatchStale(active.heartbeatAt)) {
      throw new DraftBatchError("Orbit is already drafting for this campaign. Wait for it to finish or stop it first.", 409);
    }
    if (active) {
      await tx.update(outreachDraftBatches).set({
        status: "cancelled", items: stopRemaining(active.items, "Replaced by a newer run."), updatedAt: new Date(),
      }).where(eq(outreachDraftBatches.id, active.id));
    }
    const items: OutreachDraftBatchItem[] = ids.map(id => ({ prospectId: id, name: members.get(id)!.name, status: "queued" }));
    const [row] = await tx.insert(outreachDraftBatches).values({
      tenantDomain: input.tenantDomain, marketId: input.marketId ?? campaign.marketId ?? null, campaignId: campaign.id,
      createdBy: input.userId, channel: input.channel, status: "running", items, heartbeatAt: new Date(),
    }).returning();
    return row;
  });
  void runBatch(batch.id, input);
  return batch;
}

/** Latest run for the campaign. Resumes a run whose worker was lost (e.g. restart). */
export async function latestDraftBatch(tenantDomain: string, campaignId: string, opts: DraftBatchRunOptions) {
  const [batch] = await db.select().from(outreachDraftBatches).where(and(
    eq(outreachDraftBatches.tenantDomain, tenantDomain), eq(outreachDraftBatches.campaignId, campaignId),
  )).orderBy(desc(outreachDraftBatches.createdAt)).limit(1);
  if (!batch || batch.status !== "running" || runners.has(batch.id) || !isDraftBatchStale(batch.heartbeatAt)) return batch ?? null;
  const [claimed] = await db.update(outreachDraftBatches).set({
    items: requeueInterrupted(batch.items), heartbeatAt: new Date(), updatedAt: new Date(),
  }).where(and(
    eq(outreachDraftBatches.id, batch.id), eq(outreachDraftBatches.status, "running"),
    // Claim only if nobody refreshed the heartbeat since we read it.
    batch.heartbeatAt ? eq(outreachDraftBatches.heartbeatAt, batch.heartbeatAt) : sql`${outreachDraftBatches.heartbeatAt} IS NULL`,
  )).returning();
  if (!claimed) return (await loadBatch(batch.id)) ?? null;
  // Resume as the original requester so drafts keep the same author.
  void runBatch(claimed.id, { ...opts, userId: claimed.createdBy ?? opts.userId });
  return claimed;
}

export async function cancelDraftBatch(tenantDomain: string, batchId: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(outreachDraftBatches).where(and(
      eq(outreachDraftBatches.id, batchId), eq(outreachDraftBatches.tenantDomain, tenantDomain))).for("update");
    if (!row) throw new DraftBatchError("Draft run not found", 404);
    if (row.status !== "running") return row;
    // The contact being drafted right now finishes; everyone still queued is skipped.
    const items = row.items.map(item => item.status === "queued" ? { ...item, status: "skipped" as const, message: "Stopped before drafting." } : item);
    const [updated] = await tx.update(outreachDraftBatches).set({ status: "cancelled", items, updatedAt: new Date() })
      .where(eq(outreachDraftBatches.id, batchId)).returning();
    return updated;
  });
}

/** Every pending draft in the campaign, oldest first, for the review queue. */
export async function campaignPendingDrafts(tenantDomain: string, campaignId: string) {
  const people = new Map((await listCampaignProspects(campaignId)).filter(p => p.tenantDomain === tenantDomain).map(p => [p.id, p]));
  const rows = await db.select().from(outreachTouches).where(and(
    eq(outreachTouches.tenantDomain, tenantDomain), eq(outreachTouches.campaignId, campaignId),
    eq(outreachTouches.status, "draft_pending_approval"),
  )).orderBy(outreachTouches.generatedAt);
  return rows.filter(t => people.has(t.prospectId)).map(t => {
    const person = people.get(t.prospectId)!;
    return {
      ...t,
      prospectName: person.name,
      prospectTitle: person.title ?? null,
      prospectCompany: person.companyName ?? null,
      prospectEmail: person.email ?? null,
      prospectLinkedinUrl: person.linkedinUrl ?? null,
    };
  });
}

export const DISCARD_DRAFTS_MAX = 500;

/**
 * Discard pending drafts in one campaign. Drafts are closed as "skipped" (kept
 * in history, never approvable again), not deleted. A person whose last pending
 * draft is discarded goes back to the state they were in before drafting:
 * "cadence_step_due" if Orbit already reached them, otherwise "researched".
 */
export async function discardPendingDrafts(tenantDomain: string, campaignId: string, touchIds: string[]) {
  const ids = [...new Set(touchIds)].slice(0, DISCARD_DRAFTS_MAX);
  if (!ids.length) return { discarded: 0 };
  return db.transaction(async (tx) => {
    const closed = await tx.update(outreachTouches).set({ status: "skipped" }).where(and(
      eq(outreachTouches.tenantDomain, tenantDomain),
      eq(outreachTouches.campaignId, campaignId),
      eq(outreachTouches.status, "draft_pending_approval"),
      inArray(outreachTouches.id, ids),
    )).returning({ prospectId: outreachTouches.prospectId });
    const affected = [...new Set(closed.map(c => c.prospectId))];
    for (const prospectId of affected) {
      const others = await tx.select({ status: outreachTouches.status }).from(outreachTouches).where(and(
        eq(outreachTouches.tenantDomain, tenantDomain),
        eq(outreachTouches.campaignId, campaignId),
        eq(outreachTouches.prospectId, prospectId),
      ));
      if (others.some(t => t.status === "draft_pending_approval")) continue;
      const reached = others.some(t => t.status === "approved" || t.status === "sent" || t.status === "replied" || t.status === "bounced");
      await tx.update(prospects).set({ status: reached ? "cadence_step_due" : "researched", updatedAt: new Date() }).where(and(
        eq(prospects.id, prospectId),
        eq(prospects.campaignId, campaignId),
        eq(prospects.status, "draft_pending_approval"),
      ));
    }
    return { discarded: closed.length };
  });
}

export { DRAFT_BATCH_MAX };
