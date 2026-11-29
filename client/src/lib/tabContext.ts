const TENANT_KEY = "orbit.activeTenantId";
const MARKET_KEY = "orbit.activeMarketId";
let contextEpoch = 0;
/** Distinguishes a context switch away and back from an unchanged scope. */
export function getTabContextEpoch(): number { return contextEpoch; }

function safeGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string | null) {
  if (safeGet(key) !== (value || null)) contextEpoch++;
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("orbit:tab-context"));
}

/** React consumers can observe same-tab switches without waiting for API refetches. */
export function subscribeTabContext(listener: () => void) {
  window.addEventListener("orbit:tab-context", listener);
  return () => window.removeEventListener("orbit:tab-context", listener);
}

export function getTabContextSnapshot(): string {
  return JSON.stringify([getTabTenantId(), getTabMarketId()]);
}

export function getTabTenantId(): string | null {
  return safeGet(TENANT_KEY);
}

/**
 * Returns the active market ID for the current browser tab, or null when no
 * market is selected (i.e. the tenant's own baseline market is active).
 *
 * CONVENTION — market-scoped useQuery cache keys:
 * Any useQuery that calls a market-scoped API endpoint (e.g. /api/competitors,
 * /api/company-profile, /api/recommendations, /api/analysis, /api/battlecards,
 * /api/personas, /api/baseline/*, /api/dashboard/scores, etc.) MUST include
 * getTabMarketId() as the second element of its queryKey array so that React
 * Query maintains separate caches per market and re-fetches automatically when
 * the user switches markets:
 *
 *   useQuery({
 *     queryKey: ["/api/competitors", getTabMarketId()],
 *     queryFn: () => fetch("/api/competitors", ...).then(r => r.json()),
 *   })
 *
 * Tenant-wide endpoints (e.g. /api/users, /api/tenant, /api/jobs/*) that
 * return the same data regardless of market do NOT need this discriminator.
 */
export function getTabMarketId(): string | null {
  return safeGet(MARKET_KEY);
}

export function setTabTenantId(id: string | null) {
  const changed = getTabTenantId() !== id;
  safeSet(TENANT_KEY, id);
  if (changed && typeof window !== "undefined") window.dispatchEvent(new Event("tab-context-changed"));
}

export function setTabMarketId(id: string | null) {
  const changed = getTabMarketId() !== id;
  safeSet(MARKET_KEY, id);
  if (changed && typeof window !== "undefined") window.dispatchEvent(new Event("tab-context-changed"));
}

export function getTabContextHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const t = getTabTenantId();
  const m = getTabMarketId();
  if (t) headers["X-Active-Tenant-Id"] = t;
  if (m) headers["X-Active-Market-Id"] = m;
  return headers;
}

export function clearTabContext() {
  safeSet(TENANT_KEY, null);
  safeSet(MARKET_KEY, null);
  if (typeof window !== "undefined") window.dispatchEvent(new Event("tab-context-changed"));
}

let fetchPatched = false;

/**
 * Monkey-patches window.fetch to inject per-tab context headers
 * (X-Active-Tenant-Id, X-Active-Market-Id) on every same-origin /api request.
 * This guarantees that ALL fetch callers — not just our apiRequest helper —
 * carry this tab's active tenant/market, so the server never falls back to the
 * shared session value when we have a per-tab choice. Without this, opening
 * the app in two tabs would let one tab's market context leak into the other.
 */
export function installTabContextFetchInterceptor() {
  if (fetchPatched || typeof window === "undefined") return;
  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url = "";
    if (typeof input === "string") url = input;
    else if (input instanceof URL) url = input.toString();
    else if (input instanceof Request) url = input.url;

    const isApi = url.startsWith("/api/") || url.startsWith("/api?") ||
      (typeof window !== "undefined" && url.startsWith(window.location.origin + "/api"));

    if (!isApi) return originalFetch(input as any, init);

    const ctxHeaders = getTabContextHeaders();
    if (Object.keys(ctxHeaders).length === 0) return originalFetch(input as any, init);

    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    for (const [k, v] of Object.entries(ctxHeaders)) {
      if (!headers.has(k)) headers.set(k, v);
    }
    return originalFetch(input as any, { ...init, headers });
  };
  fetchPatched = true;
}

