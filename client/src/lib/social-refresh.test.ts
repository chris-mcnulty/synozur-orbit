import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SocialRefreshContextChangedError,
  SocialRefreshError,
  captureSocialRefreshContext,
  competitorSocialRefreshUrl,
  describeSocialRefresh,
  refreshCompetitorSocial,
  refreshCompetitorsSocial,
} from "./social-refresh";

const context = vi.hoisted(() => ({
  epoch: 0, tenant: "tenant-a", market: "market-a", headerReads: 0,
}));
vi.mock("./tabContext", () => ({
  getTabContextEpoch: () => context.epoch,
  getTabContextSnapshot: () => JSON.stringify([context.tenant, context.market]),
  getTabContextHeaders: () => {
    context.headerReads++;
    return { "X-Active-Tenant-Id": context.tenant, "X-Active-Market-Id": context.market };
  },
}));

const successfulBody = { success: true, results: [{ platform: "linkedin", status: "success", hasChanges: false }] };

function respond(status: number, body: unknown = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

beforeEach(() => Object.assign(context, { epoch: 0, tenant: "tenant-a", market: "market-a", headerReads: 0 }));
afterEach(() => vi.unstubAllGlobals());

describe("competitor social refresh", () => {
  it("posts to the registered monitor-social route, not the missing refresh-social one", async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(200, successfulBody));
    vi.stubGlobal("fetch", fetchMock);

    await refreshCompetitorSocial("comp-1");

    expect(competitorSocialRefreshUrl("comp-1")).toBe("/api/competitors/comp-1/monitor-social");
    expect(fetchMock).toHaveBeenCalledWith("/api/competitors/comp-1/monitor-social", {
      method: "POST", credentials: "include",
      headers: { "X-Active-Tenant-Id": "tenant-a", "X-Active-Market-Id": "market-a" },
    });
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("refresh-social");
  });

  it("throws the server's message with its status when rejected", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(400, { error: "No social media URLs configured for this competitor" })));

    const error = await refreshCompetitorSocial("comp-1").catch((e) => e);

    expect(error).toBeInstanceOf(SocialRefreshError);
    expect(error.message).toBe("No social media URLs configured for this competitor");
    expect(error.status).toBe(400);
    expect(error.blocksBatch).toBe(false);
  });

  it("skips competitors without a social URL and continues past one competitor's failure", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(respond(500, { error: "LinkedIn timed out" }))
      .mockResolvedValueOnce(respond(200, successfulBody));
    vi.stubGlobal("fetch", fetchMock);

    const summary = await refreshCompetitorsSocial([
      { id: "a", linkedInUrl: "https://www.linkedin.com/company/a" },
      { id: "b", linkedInUrl: null, instagramUrl: null },
      { id: "c", instagramUrl: "https://instagram.com/c" },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(summary).toEqual({ eligible: 2, refreshed: 1, failed: 1, skipped: 1, stoppedEarly: false, error: "LinkedIn timed out" });
  });

  it("stops at the first plan or quota rejection instead of repeating a metered request", async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(403, { error: "Monthly LinkedIn refresh limit reached", upgradeRequired: true }));
    vi.stubGlobal("fetch", fetchMock);

    const summary = await refreshCompetitorsSocial([
      { id: "a", linkedInUrl: "https://www.linkedin.com/company/a" },
      { id: "b", linkedInUrl: "https://www.linkedin.com/company/b" },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(summary.stoppedEarly).toBe(true);
    expect(describeSocialRefresh(summary)).toMatchObject({
      title: "Social refresh stopped",
      description: "Updated 0 of 2 competitors. Monthly LinkedIn refresh limit reached",
      variant: "destructive",
    });
  });

  it("describes successful and empty batches", () => {
    expect(describeSocialRefresh({ eligible: 2, refreshed: 2, failed: 0, skipped: 1, stoppedEarly: false })).toEqual({
      title: "Social data refreshed",
      description: "Updated 2 competitors. Skipped 1 competitor without a LinkedIn or Instagram URL.",
    });
    expect(describeSocialRefresh({ eligible: 0, refreshed: 0, failed: 0, skipped: 3, stoppedEarly: false }).title)
      .toBe("No social profiles to refresh");
  });

  it("counts HTTP-200 platform errors as failed competitors, then continues", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(respond(200, { success: true, results: [
        { platform: "linkedin", status: "error", message: "Could not fetch LinkedIn content" },
      ] }))
      .mockResolvedValueOnce(respond(200, successfulBody));
    vi.stubGlobal("fetch", fetchMock);
    const summary = await refreshCompetitorsSocial([
      { id: "a", linkedInUrl: "https://linkedin.com/company/a" },
      { id: "b", linkedInUrl: "https://linkedin.com/company/b" },
    ]);
    expect(summary).toMatchObject({ refreshed: 1, failed: 1, stoppedEarly: false });
    expect(summary.error).toContain("Could not fetch LinkedIn content");
    expect(describeSocialRefresh(summary).title).toBe("Some social refreshes failed");
  });

  it("reports partial platform success without claiming that every profile is current", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(200, { success: true, results: [
      { platform: "linkedin", status: "success" },
      { platform: "instagram", status: "error", message: "Instagram timed out" },
    ] })));
    await expect(refreshCompetitorSocial("a")).rejects.toThrow(
      "Updated 1 of 2 social profiles. instagram: Instagram timed out",
    );
  });

  it("does not treat a blocked platform as a successful refresh", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(200, { success: true, results: [
      { platform: "instagram", status: "blocked", message: "Provider blocked the request" },
    ] })));
    await expect(refreshCompetitorSocial("a")).rejects.toThrow("Provider blocked the request");
  });

  it.each([null, {}, { success: false }, { success: true }, { success: true, results: [] },
    { success: true, results: [null] }])("rejects a malformed or empty successful response: %j", async body => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(200, body)));
    await expect(refreshCompetitorSocial("a")).rejects.toBeInstanceOf(SocialRefreshError);
  });

  it("stops an in-flight batch before any old competitor gets new workspace headers", async () => {
    let finish!: (value: ReturnType<typeof respond>) => void;
    const fetchMock = vi.fn().mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    const pending = refreshCompetitorsSocial([
      { id: "a", linkedInUrl: "https://linkedin.com/company/a" },
      { id: "b", linkedInUrl: "https://linkedin.com/company/b" },
    ]);
    context.tenant = "tenant-b";
    context.epoch++;
    finish(respond(200, successfulBody));
    await expect(pending).rejects.toBeInstanceOf(SocialRefreshContextChangedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(context.headerReads).toBe(1);
    expect(fetchMock.mock.calls[0][1].headers["X-Active-Tenant-Id"]).toBe("tenant-a");
  });

  it("rejects queued old-workspace batches before capturing headers", async () => {
    const scope = captureSocialRefreshContext();
    context.market = "market-b";
    context.epoch++;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(refreshCompetitorsSocial([
      { id: "a", linkedInUrl: "https://linkedin.com/company/a" },
    ], scope)).rejects.toBeInstanceOf(SocialRefreshContextChangedError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(context.headerReads).toBe(0);
  });

  it("also cancels if the user switches away and back to the same workspace", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => {
      context.epoch += 2;
      return respond(200, successfulBody);
    }));
    await expect(refreshCompetitorSocial("a")).rejects.toBeInstanceOf(SocialRefreshContextChangedError);
  });

  it("ignores results whose JSON finishes after a workspace switch", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ...respond(200),
      json: async () => {
        context.market = "market-b";
        context.epoch++;
        return successfulBody;
      },
    }));
    await expect(refreshCompetitorSocial("a")).rejects.toBeInstanceOf(SocialRefreshContextChangedError);
  });

  it("does not show an old network failure in the newly selected workspace", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => {
      context.epoch++;
      throw new Error("Old request disconnected");
    }));
    await expect(refreshCompetitorSocial("a")).rejects.toBeInstanceOf(SocialRefreshContextChangedError);
  });
});
