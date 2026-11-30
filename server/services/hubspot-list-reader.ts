import { getTenantAccessToken, withHubspotRetry, type HubspotContactLite, type HubspotListSummary } from "./hubspot-integration";

/** Namespace v3 IDs: legacy list IDs are not interchangeable with CRM v3 IDs. */
export const v3ListId = (id: string) => `v3:${id}`;
async function reader(tenant: string, beforeRead?: () => Promise<void>) {
  const { accessToken } = await getTenantAccessToken(tenant);
  const deadline = AbortSignal.timeout(45 * 60_000);
  return async (path: string, body?: unknown) => withHubspotRetry(async () => {
    await beforeRead?.();
    const response = await fetch(`https://api.hubapi.com${path}`, {
      method: body === undefined ? "GET" : "POST", signal: AbortSignal.any([deadline, AbortSignal.timeout(30_000)]),
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw Object.assign(new Error(`HubSpot could not read this segment (${response.status}). Check the connection and crm.lists.read/contact read permissions in Settings → Connections.`), { status: response.status === 429 ? 429 : 502 });
    return response.json();
  }, { label: "HubSpot segment read" });
}

export async function canonicalHubspotListId(tenant: string, id: string): Promise<string> {
  if (id.startsWith("v3:")) return id;
  const read = await reader(tenant);
  const data = await read(`/crm/v3/lists/idmapping?legacyListId=${encodeURIComponent(id)}`);
  if (!data.listId) throw new Error("The legacy HubSpot segment could not be resolved. Refresh the source choices.");
  return v3ListId(String(data.listId));
}

export async function browseHubspotSegments(tenant: string): Promise<HubspotListSummary[]> {
  const read = await reader(tenant);
  const lists = new Map<string, HubspotListSummary>();
  let offset = 0;
  for (let page = 0; page < 1000; page++) {
    const data = await read("/crm/v3/lists/search", { offset, count: 100, additionalProperties: ["hs_list_size"] });
    if (!Array.isArray(data.lists) || typeof data.hasMore !== "boolean") throw new Error("HubSpot returned incomplete segment choices. Retry loading sources.");
    for (const list of data.lists) {
      if (list.objectTypeId !== "0-1" || list.deletedAt) continue;
      if (!list.listId || typeof list.name !== "string") throw new Error("HubSpot returned an invalid segment.");
      lists.set(v3ListId(String(list.listId)), { listId: v3ListId(String(list.listId)), name: list.name,
        memberCount: Number(list.additionalProperties?.hs_list_size ?? list.size ?? 0) || 0 });
    }
    if (!data.hasMore) return [...lists.values()].sort((a, b) => a.name.localeCompare(b.name));
    const next = Number(data.offset);
    if (!Number.isFinite(next) || next <= offset) throw new Error("HubSpot segment pagination did not advance. Retry loading sources.");
    offset = next;
  }
  throw new Error("HubSpot returned too many source pages. No partial choices were loaded.");
}

export async function readHubspotSegmentMembers(tenant: string, sourceId: string, max: number, beforeRead?: () => Promise<void>): Promise<HubspotContactLite[]> {
  const id = (await canonicalHubspotListId(tenant, sourceId)).slice(3);
  const read = await reader(tenant, beforeRead);
  // A removed/non-contact list must not masquerade as an empty membership snapshot.
  const source = await read(`/crm/v3/lists/${encodeURIComponent(id)}`);
  if (source.list?.objectTypeId !== "0-1" || source.list.deletedAt) throw new Error("The source HubSpot contact segment was removed or is inaccessible.");
  if (typeof source.list.size === "number" && source.list.size > max) throw new Error(`HubSpot segment exceeds the supported import size (${max}).`);
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let after = "";
  for (let page = 0; ; page++) {
    if (page > Math.ceil(max / 100) + 1) throw new Error("HubSpot pagination did not terminate; refusing partial membership.");
    const data = await read(`/crm/v3/lists/${encodeURIComponent(id)}/memberships?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`);
    if (!Array.isArray(data.results)) throw new Error("HubSpot returned incomplete membership; refusing partial membership.");
    for (const row of data.results) {
      if (!row.recordId) throw new Error("HubSpot returned a member without an identity; refusing partial membership.");
      ids.add(String(row.recordId));
    }
    const next = data.paging?.next?.after;
    if (data.paging?.next && next == null) throw new Error("HubSpot returned an incomplete pagination cursor; refusing partial membership.");
    if (ids.size > max || (ids.size >= max && next != null)) throw new Error(`HubSpot segment exceeds the supported import size (${max}).`);
    if (next == null) break;
    if (!String(next) || cursors.has(String(next))) throw new Error("HubSpot pagination repeated a cursor; refusing partial membership.");
    cursors.add(String(next)); after = String(next);
  }
  if (typeof source.list.size === "number" && source.list.size !== ids.size) {
    throw new Error("HubSpot membership changed or was truncated during import. Retry for a complete snapshot.");
  }
  const out: HubspotContactLite[] = [];
  const allIds = [...ids];
  for (let i = 0; i < allIds.length; i += 100) {
    const batch = allIds.slice(i, i + 100);
    const data = await read("/crm/v3/objects/contacts/batch/read", {
      properties: ["email", "firstname", "lastname", "company", "jobtitle", "hs_linkedin_url"],
      inputs: batch.map(id => ({ id })),
    });
    if (!Array.isArray(data.results) || data.errors?.length || (data.numErrors ?? 0) > 0 ||
      (data.status && data.status !== "COMPLETE")) throw new Error("HubSpot could not read every member. No audience was finalized; retry the import.");
    const found = new Map<string, any>(data.results.map((c: any) => [String(c.id), c]));
    if (batch.some(id => !found.has(id))) throw new Error("HubSpot omitted source contacts. No audience was finalized; retry the import.");
    for (const id of batch) {
      const c = found.get(id);
      if (c.archived) throw new Error("A HubSpot member was removed during import. Retry with a current snapshot.");
      const p = c.properties || {};
      out.push({ hubspotContactId: id, email: p.email || null, firstName: p.firstname || null,
        lastName: p.lastname || null, company: p.company || null, jobTitle: p.jobtitle || null,
        linkedinUrl: p.hs_linkedin_url || null, name: [p.firstname, p.lastname].filter(Boolean).join(" ") || p.email || "No email address" });
    }
  }
  return out;
}
