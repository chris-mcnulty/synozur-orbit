import { getTabContextHeaders, getTabContextSnapshot, getTabContextEpoch } from "./tabContext";

export const getContactManagementScope = () => `${getTabContextSnapshot()}:${getTabContextEpoch()}`;

export async function contactManagementRequest(context: string, url: string, method = "GET", body?: unknown) {
  const assertScope = () => {
    if (getContactManagementScope() !== context) throw new Error("Workspace changed. This action was cancelled.");
  };
  // Check before headers are captured, including queued mutations.
  assertScope();
  const response = await fetch(url, { method, credentials: "include",
    headers: { ...getTabContextHeaders(), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  assertScope();
  if (!response.ok) throw Object.assign(new Error(result.error || "Request failed. Please retry."), { status: response.status });
  return result;
}

export const contactManagementQueryPrefixes = [
  "/api/marketing-contacts", "/api/marketing-contacts/deleted", "/api/marketing-segments", "/api/email-recipient-lists", "/api/audience-cleanup",
];
