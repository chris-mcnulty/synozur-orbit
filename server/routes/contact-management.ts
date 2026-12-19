import type { Express, Request, Response } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { getRequestContext } from "../context";
import { storage } from "../storage";
import { marketingContacts, marketingContactSegments, hubspotConnections } from "@shared/schema";
import { activeContact, savePerson, restorePerson, withContactIdentityLock, bulkUpdateMarketingContactStatus } from "../services/contact-management";
import { contactChangeActor, setContactChangeActor } from "../services/contact-change-history";
import { cleanAudience, previewAudience, previewPeople, type AudienceKind } from "../services/audience-cleanup";
import { evaluateSegmentRules, type SegmentRule } from "../services/marketing-contact-service";
import { editStaticSegmentMembers } from "../services/static-segment-service";

export function registerContactManagement(app: Express, guard: (req: Request, res: Response) => Promise<boolean>) {
  const route = (fn: (req: Request, res: Response, ctx: Awaited<ReturnType<typeof getRequestContext>>) => Promise<any>) =>
    async (req: Request, res: Response) => {
      if (!await guard(req, res)) return;
      try { await fn(req, res, await getRequestContext(req)); }
      catch (e: any) {
        if (!e.status && !e.statusCode) console.error("[Contact management]", e.cause?.message ?? e.message);
        res.status(e.statusCode ?? e.status ?? 500).json({ error: e.status || e.statusCode ? e.message : "Contact management request failed." });
      }
    };
  async function person(tenant: string, id: string) {
    const [contact] = await db.select().from(marketingContacts).where(and(
      eq(marketingContacts.id, id), eq(marketingContacts.tenantDomain, tenant), activeContact,
    ));
    if (!contact) throw Object.assign(new Error("Contact not found"), { status: 404 });
    return contact;
  }
  async function admin(userId: string) {
    const user = await storage.getUser(userId);
    if (!user || !["Domain Admin", "Global Admin"].includes(user.role)) throw Object.assign(new Error("Domain Admin access required to manage audience membership."), { status: 403 });
  }
  // Registered before the generic contact detail route.
  app.get("/api/marketing-contacts/deleted", route(async (req, res, ctx) => {
    await admin(ctx.userId);
    const page = Math.max(1, Math.min(100000, Number.parseInt(String(req.query.page), 10) || 1));
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 200) : "";
    const where = sql`tenant_domain=${ctx.tenantDomain} AND metadata->>'deletedAt' IS NOT NULL
      ${q ? sql`AND strpos(lower(concat_ws(' ',first_name,last_name,email,company)),lower(${q})) > 0` : sql``}`;
    const result = await db.execute(sql`SELECT id,email,first_name AS "firstName",last_name AS "lastName",company,
      metadata->>'deletedAt' AS "deletedAt" FROM marketing_contacts WHERE ${where}
      ORDER BY metadata->>'deletedAt' DESC,id LIMIT 25 OFFSET ${(page - 1) * 25}`);
    const total = await db.execute(sql`SELECT count(*)::int AS total FROM marketing_contacts WHERE ${where}`);
    res.json({ contacts: result.rows, total: total.rows[0].total, page, pageSize: 25 });
  }));
  app.post("/api/marketing-contacts/:id/restore", route(async (req, res, ctx) => {
    await admin(ctx.userId);
    const contact = await restorePerson(ctx.tenantDomain, req.params.id, req.body?.confirmName, await contactChangeActor(ctx.userId));
    res.json({ restored: true, contactId: contact.id });
  }));
  app.post("/api/marketing-contacts/bulk-marketing-status", route(async (req, res, ctx) => {
    const ids = req.body?.contactIds;
    const isMarketingContact = req.body?.isMarketingContact;
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== "string")) {
      return res.status(400).json({ error: "Select between 1 and 500 contacts." });
    }
    if (typeof isMarketingContact !== "boolean") {
      return res.status(400).json({ error: "Choose whether to mark contacts as marketing or non-marketing." });
    }
    const result = await bulkUpdateMarketingContactStatus(
      ctx.tenantDomain,
      ids,
      isMarketingContact,
      await contactChangeActor(ctx.userId),
    );
    res.json({ ok: true, isMarketingContact, ...result });
  }));
  const parseBoolParam = (value: unknown): boolean =>
    value === true || value === "1" || (typeof value === "string" && value.toLowerCase() === "true");
  app.post("/api/marketing-contacts/selected-email-preview", route(async (req, res, ctx) => {
    const ids = req.body?.contactIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== "string")) {
      return res.status(400).json({ error: "Select between 1 and 500 contacts." });
    }
    const contacts = await db.select().from(marketingContacts).where(and(
      eq(marketingContacts.tenantDomain, ctx.tenantDomain), inArray(marketingContacts.id, ids), activeContact,
    ));
    if (contacts.length !== new Set(ids).size) return res.status(409).json({ error: "Some selected contacts are no longer available. Choose the audience again." });
    const categories = Array.isArray(req.body?.categories) ? req.body.categories.filter((id: unknown) => typeof id === "string").slice(0, 20) : [];
    const excludeUnengaged = parseBoolParam(req.query.excludeUnengaged) || parseBoolParam(req.body?.excludeUnengaged);
    const marketingContactsOnly = parseBoolParam(req.query.marketingContactsOnly) || parseBoolParam(req.body?.marketingContactsOnly);
    res.json(await previewPeople(ctx.tenantDomain, contacts.map(c => ({
      id: c.id, contactId: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(" "), email: c.email, reasons: [],
    })), categories, undefined, true, { excludeUnengaged, marketingContactsOnly }));
  }));
  app.delete("/api/marketing-contacts/:id", route(async (req, res, ctx) => {
    if (req.body?.confirmName !== req.params.id) return res.status(400).json({ error: "Confirm the selected contact before deleting." });
    const contact = await person(ctx.tenantDomain, req.params.id);
    await savePerson(ctx.tenantDomain, contact.id, contact, true, undefined, await contactChangeActor(ctx.userId));
    res.json({ deleted: true });
  }));
  app.get("/api/marketing-contacts/:id/history", route(async (req, res, ctx) => {
    // Include soft-deleted people: history must survive deletion.
    const [contact] = await db.select({ id: marketingContacts.id }).from(marketingContacts).where(and(
      eq(marketingContacts.id, req.params.id), eq(marketingContacts.tenantDomain, ctx.tenantDomain),
    ));
    if (!contact) return res.status(404).json({ error: "Contact not found" });
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return res.status(400).json({ error: "Invalid history page." });
    const result = await db.execute(sql`SELECT id, actor_id AS "actorId", actor_name AS "actorName", origin, action,
      changed_fields AS "changedFields", audience_kind AS "audienceKind", audience_id AS "audienceId",
      audience_name AS "audienceName", created_at AS "createdAt" FROM contact_change_history
      WHERE tenant_domain=${ctx.tenantDomain} AND contact_id=${contact.id}
      ORDER BY created_at DESC,id DESC LIMIT 51 OFFSET ${offset}`);
    res.json({ entries: result.rows.slice(0, 50), nextOffset: result.rows.length > 50 ? offset + 50 : null });
  }));
  app.get("/api/marketing-contacts/:id/email-status", route(async (req, res, ctx) => {
    const contact = await person(ctx.tenantDomain, req.params.id);
    const email = contact.email?.trim().toLowerCase() ?? null;
    const suppressionsResult = email
      ? await db.execute(sql`SELECT id, email, reason, source, notes, created_at AS "createdAt"
          FROM email_suppressions
          WHERE tenant_domain=${ctx.tenantDomain} AND lower(email)=${email}
          ORDER BY created_at DESC`)
      : { rows: [] };
    const subsResult = await db.execute(sql`SELECT t.id, t.name, t.is_transactional AS "isTransactional",
        p.opted_out_at AS "optedOutAt", p.source
      FROM email_subscription_types t
      LEFT JOIN email_subscription_preferences p
        ON p.subscription_type_id = t.id
        AND p.tenant_domain = t.tenant_domain
        AND ${email ? sql`lower(p.email) = ${email}` : sql`false`}
      WHERE t.tenant_domain=${ctx.tenantDomain} AND t.is_enabled = true
      ORDER BY t.sort_order ASC, t.name ASC`);
    res.json({
      email,
      emailOptOut: Boolean(contact.emailOptOut),
      emailOptOutSource: contact.emailOptOutSource ?? null,
      emailOptOutAt: contact.emailOptOutAt ?? null,
      suppressions: suppressionsResult.rows,
      subscriptions: (subsResult.rows as any[]).map(r => ({
        id: r.id,
        name: r.name,
        isTransactional: Boolean(r.isTransactional),
        status: r.optedOutAt ? "opted_out" : "subscribed",
        optedOutAt: r.optedOutAt ?? null,
      })),
    });
  }));
  app.delete("/api/marketing-contacts/:id/suppressions/:suppressionId", route(async (req, res, ctx) => {
    await admin(ctx.userId);
    const contact = await person(ctx.tenantDomain, req.params.id);
    const email = contact.email?.trim().toLowerCase();
    if (!email) return res.status(400).json({ error: "Contact has no email address." });
    const removed = await db.transaction(async tx => {
      const deleted = await tx.execute(sql`DELETE FROM email_suppressions
        WHERE id=${req.params.suppressionId} AND tenant_domain=${ctx.tenantDomain} AND lower(email)=${email}
        RETURNING id, reason, source`);
      if (!deleted.rows.length) return null;
      const row = deleted.rows[0] as { id: string; reason: string; source: string | null };
      const actor = await contactChangeActor(ctx.userId);
      await tx.execute(sql`INSERT INTO contact_change_history(tenant_domain, contact_id, actor_id, actor_name, origin, action, changed_fields)
        VALUES (${ctx.tenantDomain}, ${contact.id}, ${actor.id}, ${actor.name}, 'ui', 'suppression_removed',
          ${JSON.stringify({ suppressionId: row.id, reason: row.reason, source: row.source })}::jsonb)`);
      await tx.execute(sql`INSERT INTO marketing_audit_log(tenant_domain, user_id, action, entity_type, entity_id, status, message, details)
        VALUES (${ctx.tenantDomain}, ${ctx.userId}, 'email_suppression_removed', 'marketing_contact', ${contact.id}, 'ok',
          ${`Removed ${row.reason} send block for ${email}`},
          ${JSON.stringify({ email, suppressionId: row.id, reason: row.reason, source: row.source })}::jsonb)`);
      return row;
    });
    if (!removed) return res.status(404).json({ error: "Send block not found for this contact." });
    res.json({ removed: true, id: removed.id });
  }));
  app.get("/api/marketing-contacts/:id/notes", route(async (req, res, ctx) => {
    await person(ctx.tenantDomain, req.params.id);
    const result = await db.execute(sql`SELECT id,body,author_name AS "authorName",author_id AS "authorId",
      created_at AS "createdAt",updated_at AS "updatedAt" FROM contact_relationship_notes
      WHERE tenant_domain=${ctx.tenantDomain} AND contact_id=${req.params.id} ORDER BY created_at DESC,id`);
    res.json(result.rows);
  }));
  for (const method of ["post", "patch", "delete"] as const) {
    app[method](`/api/marketing-contacts/:id/notes${method === "post" ? "" : "/:noteId"}`, route(async (req, res, ctx) => {
      await person(ctx.tenantDomain, req.params.id);
      const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
      if (method !== "delete" && (!body || body.length > 10000)) return res.status(400).json({ error: "Write a note between 1 and 10,000 characters." });
      const user = await storage.getUser(req.session.userId!);
      if (method === "post") {
        const result = await db.execute(sql`INSERT INTO contact_relationship_notes(tenant_domain,contact_id,body,author_id,author_name)
          VALUES (${ctx.tenantDomain},${req.params.id},${body},${ctx.userId},${user?.name || "Workspace member"}) RETURNING id`);
        return res.status(201).json(result.rows[0]);
      }
      const result = method === "patch"
        ? await db.execute(sql`UPDATE contact_relationship_notes SET body=${body},updated_at=now()
          WHERE tenant_domain=${ctx.tenantDomain} AND contact_id=${req.params.id} AND id=${req.params.noteId} RETURNING id`)
        : await db.execute(sql`DELETE FROM contact_relationship_notes
          WHERE tenant_domain=${ctx.tenantDomain} AND contact_id=${req.params.id} AND id=${req.params.noteId} RETURNING id`);
      if (!result.rows.length) return res.status(404).json({ error: "Note not found" });
      res.json({ ok: true });
    }));
  }
  app.get("/api/marketing-contacts/:id/audiences", route(async (req, res, ctx) => {
    const contact = await person(ctx.tenantDomain, req.params.id);
    const modern = await db.execute(sql`SELECT s.id,s.name,s.source AS type,s.rule_json AS rules,s.hubspot_list_id AS "sourceId",
      h.hubspot_portal_id AS "portalId",
      EXISTS (SELECT 1 FROM marketing_segment_members m WHERE m.segment_id=s.id AND m.contact_id=${contact.id}
        AND m.tenant_domain=${ctx.tenantDomain}) AS member
      FROM marketing_segments s LEFT JOIN hubspot_connections h ON h.tenant_domain=s.tenant_domain
      WHERE s.tenant_domain=${ctx.tenantDomain} ORDER BY s.name`);
    const legacy = await db.select().from(marketingContactSegments).where(eq(marketingContactSegments.tenantDomain, ctx.tenantDomain));
    const memberships: any[] = modern.rows.map((r: any) => ({ ...r, kind: "marketing",
      sourceUrl: r.type === "hubspot_list" && r.portalId && r.sourceId
        ? `https://app.hubspot.com/contacts/${encodeURIComponent(r.portalId)}/lists/${encodeURIComponent(r.sourceId)}` : null }));
    for (const segment of legacy) {
      const matches = await evaluateSegmentRules(ctx.tenantDomain, segment.rules as SegmentRule[], 1, contact.id);
      const exclusions = await db.execute(sql`SELECT 1 FROM audience_contact_exclusions WHERE tenant_domain=${ctx.tenantDomain}
        AND audience_type='legacy' AND audience_id=${segment.id} AND contact_id=${contact.id}`);
      memberships.push({ id: segment.id, name: segment.name, kind: "legacy", type: "Legacy rules",
        rules: segment.rules, member: !exclusions.rows.length && matches.some(c => c.id === contact.id) });
    }
    const addresses = [...new Set([contact.email, ...((contact.metadata as any)?.previousEmails ?? [])].filter(Boolean))] as string[];
    const lists = await db.execute(sql`SELECT l.id,l.name,r.id AS "entryId",r.email,r.status
      FROM email_recipient_lists l LEFT JOIN email_recipients r ON r.list_id=l.id AND r.tenant_domain=l.tenant_domain
        AND lower(r.email) IN (${addresses.length ? sql.join(addresses.map(e => sql`${e}`), sql`,`) : sql`NULL`})
      WHERE l.tenant_domain=${ctx.tenantDomain} AND l.market_id=${ctx.marketId} ORDER BY l.name,r.id`);
    memberships.push(...lists.rows.map((r: any) => ({ ...r, kind: "list", type: "Recipient list", member: !!r.entryId && r.status !== "manual_remove" })));
    res.json(memberships);
  }));
  app.post("/api/marketing-contacts/:id/audiences", route(async (req, res, ctx) => {
    await admin(req.session.userId!);
    const contact = await person(ctx.tenantDomain, req.params.id);
    const { kind, audienceId, action, entryId } = req.body ?? {};
    if (!["add", "remove"].includes(action) || typeof audienceId !== "string") return res.status(400).json({ error: "Choose an audience and action." });
    if (kind === "marketing") {
      res.json(await editStaticSegmentMembers(ctx.tenantDomain, audienceId, [contact.id], action, await contactChangeActor(ctx.userId)));
    } else if (kind === "list") {
      const { audienceDefinition } = await import("../services/audience-cleanup");
      await audienceDefinition(ctx.tenantDomain, ctx.marketId, "list", audienceId);
      const addresses = [contact.email, ...((contact.metadata as any)?.previousEmails ?? [])].filter(Boolean);
      if (action === "add" && !contact.email) return res.status(409).json({ error: "Add an email address before adding this person to a recipient list." });
      if (action === "remove" && (!addresses.length || typeof entryId !== "string")) return res.status(400).json({ error: "Select the list entry to remove." });
      const actor = await contactChangeActor(ctx.userId);
      await withContactIdentityLock(ctx.tenantDomain, async tx => {
        await setContactChangeActor(tx, actor);
        const [current] = await tx.select().from(marketingContacts).where(and(
          eq(marketingContacts.tenantDomain, ctx.tenantDomain), eq(marketingContacts.id, contact.id), activeContact,
        )).for("update");
        if (!current || current.email !== contact.email) throw Object.assign(new Error("Contact changed. Refresh before editing membership."), { status: 409 });
        const locked = await tx.execute(sql`SELECT id FROM email_recipient_lists WHERE id=${audienceId}
          AND tenant_domain=${ctx.tenantDomain} AND market_id=${ctx.marketId} FOR UPDATE`);
        if (!locked.rows.length) throw Object.assign(new Error("Audience not found"), { status: 404 });
      if (action === "add") {
        // Reuse the list entry model without altering consent or subscription state.
          await tx.execute(sql`UPDATE email_recipients SET status='active' WHERE list_id=${audienceId}
            AND tenant_domain=${ctx.tenantDomain} AND lower(email)=${contact.email} AND status='manual_remove'`);
          await tx.execute(sql`INSERT INTO email_recipients(list_id,tenant_domain,email,name)
            SELECT ${audienceId},${ctx.tenantDomain},${contact.email},${[contact.firstName,contact.lastName].filter(Boolean).join(" ")}
            WHERE NOT EXISTS (SELECT 1 FROM email_recipients WHERE list_id=${audienceId} AND tenant_domain=${ctx.tenantDomain}
              AND lower(email)=${contact.email}) ON CONFLICT DO NOTHING`);
      } else {
        await tx.execute(sql`INSERT INTO email_suppressions(tenant_domain,email,reason,source)
          SELECT tenant_domain,lower(email),CASE WHEN status='unsubscribed' THEN 'unsubscribe' ELSE 'bounce' END,'audience_membership'
          FROM email_recipients r WHERE list_id=${audienceId} AND tenant_domain=${ctx.tenantDomain}
            AND id=${entryId} AND status IN ('unsubscribed','bounced')
            AND lower(email) IN (${sql.join(addresses.map(e => sql`${e}`), sql`,`)})
            AND NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE s.tenant_domain=r.tenant_domain AND lower(s.email)=lower(r.email))`);
        await tx.execute(sql`UPDATE email_recipients SET status='manual_remove' WHERE list_id=${audienceId}
          AND tenant_domain=${ctx.tenantDomain} AND id=${entryId} AND lower(email) IN (${sql.join(addresses.map(e => sql`${e}`), sql`,`)})`);
      }
      await tx.execute(sql`UPDATE email_recipient_lists SET recipient_count=(SELECT count(*) FROM email_recipients
        WHERE list_id=${audienceId} AND tenant_domain=${ctx.tenantDomain} AND status='active'),updated_at=now()
        WHERE id=${audienceId} AND tenant_domain=${ctx.tenantDomain} AND market_id=${ctx.marketId}`);
      });
      res.json({ ok: true });
    } else res.status(409).json({ error: "Edit the audience rules or manage its source instead." });
  }));
  app.get("/api/audience-cleanup/:kind/:id", route(async (req, res, ctx) => {
    if (!["marketing", "legacy", "list"].includes(req.params.kind)) return res.status(400).json({ error: "Unknown audience type" });
    const categories = typeof req.query.categories === "string" ? req.query.categories.split(",").filter(Boolean).slice(0, 20) : [];
    const excludeUnengaged = parseBoolParam(req.query.excludeUnengaged);
    const marketingContactsOnly = parseBoolParam(req.query.marketingContactsOnly);
    res.json(await previewAudience(
      ctx.tenantDomain,
      ctx.marketId,
      req.params.kind as AudienceKind,
      req.params.id,
      categories,
      undefined,
      req.query.forSend === "1",
      { excludeUnengaged, marketingContactsOnly },
    ));
  }));
  app.post("/api/audience-cleanup/:kind/:id", route(async (req, res, ctx) => {
    await admin(req.session.userId!);
    const ids = req.body?.ids;
    if (!["marketing", "legacy", "list"].includes(req.params.kind) || !Array.isArray(ids) || !ids.length ||
      ids.length > 10000 || ids.some(id => typeof id !== "string") || new Set(ids).size !== ids.length || req.body?.confirmed !== true) {
      return res.status(400).json({ error: "Review and confirm the selected members." });
    }
    res.json(await cleanAudience(ctx.tenantDomain, ctx.marketId, req.params.kind as AudienceKind, req.params.id, ids, await contactChangeActor(ctx.userId)));
  }));
}
