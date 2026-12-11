/**
 * Single gateway for every call to the RapidAPI "Fresh LinkedIn Scraper API".
 *
 * - Requests run one at a time with a short gap, because the provider throttles
 *   bursts ("Too Many Requests") and still charges for each throttled request.
 * - A throttled request is retried once after a pause.
 * - When the provider says the monthly quota is used up, further calls are
 *   refused locally for a while instead of being sent (they cannot succeed).
 */

export const RAPIDAPI_LINKEDIN_HOST = "fresh-linkedin-scraper-api.p.rapidapi.com";
const BASE = `https://${RAPIDAPI_LINKEDIN_HOST}/api/v1`;

export const LINKEDIN_MONTHLY_LIMIT_MESSAGE =
  "Monthly LinkedIn data limit reached on the RapidAPI plan. Upgrade the plan or wait for the monthly reset, then refresh again.";
export const LINKEDIN_BUSY_MESSAGE =
  "The LinkedIn data service is busy right now. Wait a minute, then refresh this company again.";

export type RapidApiErrorCode = "MONTHLY_LIMIT" | "THROTTLED" | "HTTP" | "NETWORK" | "NO_KEY";

export type RapidApiResult =
  | { ok: true; body: any }
  | { ok: false; code: RapidApiErrorCode; error: string };

interface ClientOptions {
  apiKey: () => string | undefined;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  minGapMs?: number;
  retryDelayMs?: number;
  monthlyPauseMs?: number;
}

const isMonthlyQuota = (text: string) => /monthly quota/i.test(text);
const isThrottle = (status: number, text: string) => status === 429 || /too many requests/i.test(text);

export function createRapidApiLinkedInClient(opts: ClientOptions) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const minGapMs = opts.minGapMs ?? 2_000;
  const retryDelayMs = opts.retryDelayMs ?? 30_000;
  const monthlyPauseMs = opts.monthlyPauseMs ?? 6 * 60 * 60 * 1000;

  let queue: Promise<unknown> = Promise.resolve();
  let lastCallAt = 0;
  let monthlyLimitUntil = 0;

  async function sendOnce(path: string): Promise<{ status: number; text: string } | { networkError: string }> {
    const wait = lastCallAt + minGapMs - now();
    if (wait > 0) await sleep(wait);
    lastCallAt = now();
    try {
      const response = await fetchImpl(`${BASE}${path}`, {
        method: "GET",
        headers: { "x-rapidapi-key": opts.apiKey() as string, "x-rapidapi-host": RAPIDAPI_LINKEDIN_HOST },
      });
      return { status: response.status, text: await response.text() };
    } catch (error) {
      return { networkError: error instanceof Error ? error.message : "Network error" };
    }
  }

  function classify(status: number, text: string): RapidApiResult {
    if (isMonthlyQuota(text)) {
      monthlyLimitUntil = now() + monthlyPauseMs;
      return { ok: false, code: "MONTHLY_LIMIT", error: LINKEDIN_MONTHLY_LIMIT_MESSAGE };
    }
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* non-JSON */ }
    // The provider reports its own upstream throttling as HTTP 202 with success:false.
    if (isThrottle(status, body?.success === false ? String(body?.message ?? "") : status === 429 ? text : "")) {
      return { ok: false, code: "THROTTLED", error: LINKEDIN_BUSY_MESSAGE };
    }
    if (status < 200 || status >= 300) return { ok: false, code: "HTTP", error: `API returned ${status}: ${text.slice(0, 300)}` };
    if (body === null) return { ok: false, code: "HTTP", error: "LinkedIn data service returned an unreadable response" };
    return { ok: true, body };
  }

  async function run(path: string): Promise<RapidApiResult> {
    if (!opts.apiKey()) return { ok: false, code: "NO_KEY", error: "RapidAPI key not configured" };
    if (monthlyLimitUntil > now()) return { ok: false, code: "MONTHLY_LIMIT", error: LINKEDIN_MONTHLY_LIMIT_MESSAGE };
    for (let attempt = 0; attempt < 2; attempt++) {
      const sent = await sendOnce(path);
      if ("networkError" in sent) return { ok: false, code: "NETWORK", error: sent.networkError };
      const result = classify(sent.status, sent.text);
      if (!result.ok) console.warn(`[LinkedIn API] ${result.code} on ${path.split("?")[0]}${attempt === 0 && result.code === "THROTTLED" ? " — retrying after a pause" : ""}`);
      if (result.ok || result.code !== "THROTTLED" || attempt === 1) return result;
      await sleep(retryDelayMs);
    }
    return { ok: false, code: "THROTTLED", error: LINKEDIN_BUSY_MESSAGE };
  }

  return {
    /** Queue a GET to the provider; requests are sent one at a time. */
    get(path: string): Promise<RapidApiResult> {
      const next = queue.then(() => run(path));
      queue = next.catch(() => undefined);
      return next;
    },
    isMonthlyLimitActive: () => monthlyLimitUntil > now(),
  };
}

export const rapidApiLinkedIn = createRapidApiLinkedInClient({ apiKey: () => process.env.RAPIDAPI_KEY });
