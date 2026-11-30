import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SocialRefreshError,
  competitorSocialRefreshUrl,
  describeSocialRefresh,
  refreshCompetitorSocial,
  refreshCompetitorsSocial,
} from "./social-refresh";

function respond(status: number, body: unknown = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe("competitor social refresh", () => {
  it("posts to the registered monitor-social route, not the missing refresh-social one", async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(200, { success: true, results: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await refreshCompetitorSocial("comp-1");

    expect(competitorSocialRefreshUrl("comp-1")).toBe("/api/competitors/comp-1/monitor-social");
    expect(fetchMock).toHaveBeenCalledWith("/api/competitors/comp-1/monitor-social", { method: "POST", credentials: "include" });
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
      .mockResolvedValueOnce(respond(200, { success: true }));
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
});
