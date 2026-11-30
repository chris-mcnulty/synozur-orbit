import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ validate: vi.fn(), complete: vi.fn() }));
vi.mock("../../db", () => ({ db: {} }));
vi.mock("../../utils/url-validator", () => ({ validateUrlWithDnsCheck: mocks.validate }));
vi.mock("../ai-provider", () => ({ completeForFeature: mocks.complete }));
vi.mock("../headless-crawler", () => ({ fetchPageHeadless: vi.fn(), isHeadlessAvailable: () => false }));
import { extractContentFromUrl } from "../content-extraction";
describe("catalog page fetching", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.validate.mockImplementation(async (url: string) => ({ isValid: true, normalizedUrl: url })); });
  afterEach(() => vi.unstubAllGlobals());
  it("rejects a private redirect before making the private network request", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: "http://127.0.0.1/private" } }));
    vi.stubGlobal("fetch", fetcher);
    mocks.validate.mockImplementation(async (url: string) => ({ isValid: !url.includes("127.0.0.1"), normalizedUrl: url, error: "Private target blocked" }));
    await expect(extractContentFromUrl("https://prints.example/a", undefined, { artwork: true, skipSummary: true })).rejects.toThrow("Private target blocked");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1].redirect).toBe("manual");
  });
  it("imports original page metadata without inventing an AI summary", async () => {
    const html = `<html><head><title>Gas station artwork</title><meta name="description" content="A documented artwork description"><script type="application/ld+json">{"@type":"Product","image":"/artwork.jpg"}</script></head><body><main>${"Documented artwork source text. ".repeat(8)}</main></body></html>`;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(html, { status: 200 })));
    const result = await extractContentFromUrl("https://prints.example/a", undefined, { artwork: true, skipSummary: true });
    expect(result.title).toBe("Gas station artwork");
    expect(result.leadImageUrl).toBe("https://prints.example/artwork.jpg");
    expect(result.aiSummary).toBeNull();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(result.extractionWarning).toBeUndefined();
  });
  it("leaves thin or non-page-specific extraction visibly unconfirmed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<title>Store</title>")));
    const result = await extractContentFromUrl("https://prints.example/a", undefined, { artwork: true, skipSummary: true });
    expect(result.extractionWarning).toBe(true);
    expect(result.leadImageUrl).toBeNull();
  });
  it("rejects a thin source refresh rather than replacing saved text with an SPA shell", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<title>Store</title>")));
    await expect(extractContentFromUrl("https://prints.example/a", undefined, {
      skipSummary: true, requirePageContent: true,
    })).rejects.toThrow("Source refresh stopped");
    expect(mocks.complete).not.toHaveBeenCalled();
  });
  it("revalidates cached page text and extracts the current event without an AI summary", async () => {
    const html = `<title>Renamed event with current speakers</title><meta name="description" content="The current event details"><main>${"Current speakers and the new December date. ".repeat(8)}</main>`;
    const fetcher = vi.fn().mockResolvedValue(new Response(html));
    vi.stubGlobal("fetch", fetcher);
    const result = await extractContentFromUrl("https://prints.example/event", undefined, {
      skipSummary: true, requirePageContent: true,
    });
    expect(result.title).toBe("Renamed event with current speakers");
    expect(result.content).toContain("Current speakers");
    expect(fetcher.mock.calls[0][1].headers["Cache-Control"]).toBe("no-cache");
    expect(mocks.complete).not.toHaveBeenCalled();
  });
});
