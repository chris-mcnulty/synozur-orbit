/**
 * A one-off (manual) refresh of a PAUSED competitor must refresh data without
 * touching the pause: failures never count toward auto-pause, success does not
 * clear the failure/flag state (which would drop it from the paused list), and
 * excludeFromCrawl is never written. Active competitors keep normal counting.
 */
import { describe, it, vi, beforeEach, afterEach, expect } from "vitest";

vi.mock("../../storage", () => ({
  storage: {
    getCompetitor: vi.fn(),
    updateCompetitor: vi.fn().mockResolvedValue(undefined),
    updateCompetitorLastCrawl: vi.fn().mockResolvedValue(undefined),
    createActivity: vi.fn().mockResolvedValue(undefined),
    resetCompetitorCrawlFailures: vi.fn().mockResolvedValue(undefined),
    incrementCompetitorCrawlFailures: vi.fn().mockResolvedValue(undefined),
    updateOrganization: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock("../web-crawler", () => ({
  crawlCompetitorWebsite: vi.fn(),
  getCombinedContent: vi.fn(),
  buildCrawlData: vi.fn(() => ({ pagesCrawled: [], totalWordCount: 300, crawledAt: new Date().toISOString() })),
}));
vi.mock("../visual-capture", () => ({ captureVisualAssets: vi.fn().mockResolvedValue({}) }));
vi.mock("../social-monitoring", () => ({ monitorCompetitorSocialMedia: vi.fn() }));
vi.mock("../notifications", () => ({ notifications: { dispatch: vi.fn().mockResolvedValue(undefined) } }));
vi.mock("@anthropic-ai/sdk", () => {
  function MockAnthropic(this: any) { this.messages = { create: vi.fn() }; }
  return { default: MockAnthropic };
});

import { runCompetitorManualRefresh } from "../competitor-refresh-service";
import { storage } from "../../storage";
import { crawlCompetitorWebsite, getCombinedContent } from "../web-crawler";

const COMPETITOR = {
  id: "comp-1", name: "Acme", url: "https://acme.example.com", crawlData: null, organizationId: null,
  tenantDomain: "tenant.example.com", marketId: "m-1", linkedInUrl: null, instagramUrl: null, twitterUrl: null, facebookUrl: null,
  previousWebsiteContent: "", consecutiveCrawlFailures: 6, crawlFlaggedAt: new Date("2026-11-01"),
};
const CRAWL = {
  pages: [{ url: "https://acme.example.com", pageType: "homepage", title: "Home", wordCount: 300 }],
  totalWordCount: 300, crawledAt: new Date().toISOString(), blogSnapshot: null,
  socialLinks: { linkedIn: null, instagram: null, twitter: null, facebook: null },
};

async function refresh() {
  const p = runCompetitorManualRefresh("comp-1", { userId: "u-1", tenantDomain: "tenant.example.com" });
  await vi.runAllTimersAsync();
  return p;
}
const writesExclude = () => vi.mocked(storage.updateCompetitor).mock.calls.some(([, data]) => "excludeFromCrawl" in (data as object));

describe("one-off competitor refresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.mocked(getCombinedContent).mockReturnValue("word ".repeat(300));
  });
  afterEach(() => vi.useRealTimers());

  it("a failed refresh of a paused competitor does not count toward auto-pause or change the pause", async () => {
    vi.mocked(storage.getCompetitor).mockResolvedValue({ ...COMPETITOR, excludeFromCrawl: true } as any);
    vi.mocked(crawlCompetitorWebsite).mockResolvedValue({ ...CRAWL, pages: [], totalWordCount: 0 } as any);
    const result = await refresh();
    expect(result.success).toBe(false);
    expect(storage.incrementCompetitorCrawlFailures).not.toHaveBeenCalled();
    expect(storage.resetCompetitorCrawlFailures).not.toHaveBeenCalled();
    expect(writesExclude()).toBe(false);
  });

  it("a successful refresh of a paused competitor stamps freshness but keeps it paused and listed", async () => {
    vi.mocked(storage.getCompetitor).mockResolvedValue({ ...COMPETITOR, excludeFromCrawl: true } as any);
    vi.mocked(crawlCompetitorWebsite).mockResolvedValue(CRAWL as any);
    const result = await refresh();
    expect(result.success).toBe(true);
    const stamped = vi.mocked(storage.updateCompetitor).mock.calls.map(([, d]) => d as Record<string, unknown>);
    expect(stamped.some((d) => d.lastFullCrawl instanceof Date && d.lastWebsiteMonitor instanceof Date && typeof d.previousWebsiteContent === "string")).toBe(true);
    expect(storage.updateCompetitorLastCrawl).toHaveBeenCalled();
    expect(storage.resetCompetitorCrawlFailures).not.toHaveBeenCalled();
    expect(writesExclude()).toBe(false);
  });

  it("an active competitor keeps normal failure counting", async () => {
    vi.mocked(storage.getCompetitor).mockResolvedValue({ ...COMPETITOR, excludeFromCrawl: false } as any);
    vi.mocked(crawlCompetitorWebsite).mockResolvedValue({ ...CRAWL, pages: [], totalWordCount: 0 } as any);
    await refresh();
    expect(storage.incrementCompetitorCrawlFailures).toHaveBeenCalledWith("comp-1");
  });
});
