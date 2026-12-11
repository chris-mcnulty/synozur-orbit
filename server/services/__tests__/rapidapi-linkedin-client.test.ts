import { describe, expect, it, vi } from "vitest";
import { createRapidApiLinkedInClient, LINKEDIN_BUSY_MESSAGE, LINKEDIN_MONTHLY_LIMIT_MESSAGE } from "../rapidapi-linkedin-client";

function harness(responses: Array<{ status: number; body: string }>) {
  let clock = 1_000_000;
  const sleeps: number[] = [];
  const fetchImpl = vi.fn(async () => {
    const next = responses.shift() ?? { status: 200, body: '{"success":true,"data":{}}' };
    return new Response(next.body, { status: next.status });
  }) as unknown as typeof fetch;
  const client = createRapidApiLinkedInClient({
    apiKey: () => "key",
    fetchImpl,
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    minGapMs: 2000,
    retryDelayMs: 30000,
    monthlyPauseMs: 60_000,
  });
  return { client, fetchImpl, sleeps, advance: (ms: number) => { clock += ms; } };
}

const throttled = { status: 202, body: '{"success":false,"message":"Request failed with status 429: Too Many Requests","cost":1}' };
const monthly = { status: 429, body: '{"message":"You have exceeded the MONTHLY quota for Requests on your current plan, BASIC."}' };
const ok = { status: 200, body: '{"success":true,"data":{"follower_count":150}}' };

describe("RapidAPI LinkedIn gateway", () => {
  it("retries a throttled request once after a pause", async () => {
    const h = harness([throttled, ok]);
    const result = await h.client.get("/company/profile?company=jls");
    expect(result).toMatchObject({ ok: true, body: { data: { follower_count: 150 } } });
    expect(h.fetchImpl).toHaveBeenCalledTimes(2);
    expect(h.sleeps).toContain(30000);
  });

  it("gives a clear busy message when the retry is throttled too", async () => {
    const h = harness([throttled, throttled]);
    expect(await h.client.get("/company/profile?company=jls")).toEqual({ ok: false, code: "THROTTLED", error: LINKEDIN_BUSY_MESSAGE });
    expect(h.fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("stops sending requests once the monthly quota is reported, until the pause ends", async () => {
    const h = harness([monthly, ok]);
    expect(await h.client.get("/company/profile?company=a")).toMatchObject({ code: "MONTHLY_LIMIT", error: LINKEDIN_MONTHLY_LIMIT_MESSAGE });
    expect(await h.client.get("/company/profile?company=b")).toMatchObject({ code: "MONTHLY_LIMIT" });
    expect(h.fetchImpl).toHaveBeenCalledTimes(1);
    h.advance(61_000);
    expect(await h.client.get("/company/profile?company=c")).toMatchObject({ ok: true });
    expect(h.fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("spaces back-to-back requests and sends them one at a time", async () => {
    const h = harness([ok, ok]);
    await Promise.all([h.client.get("/a"), h.client.get("/b")]);
    expect(h.fetchImpl).toHaveBeenCalledTimes(2);
    expect(h.sleeps).toEqual([2000]);
  });

  it("does not call the provider without a key", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const client = createRapidApiLinkedInClient({ apiKey: () => undefined, fetchImpl });
    expect(await client.get("/a")).toMatchObject({ ok: false, code: "NO_KEY" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
