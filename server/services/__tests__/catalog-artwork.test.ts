import { describe, expect, it, vi } from "vitest";
vi.mock("../../db", () => ({ db: {} }));
vi.mock("../ai-provider", () => ({ completeForFeature: vi.fn() }));
vi.mock("../headless-crawler", () => ({ fetchPageHeadless: vi.fn(), isHeadlessAvailable: () => false }));
import { extractArtworkImage } from "../content-extraction";

describe("catalog artwork extraction", () => {
  it("prefers the actual product image over a generic social/logo image", () => {
    const html = `<meta property="og:image" content="/site-logo.png"><script type="application/ld+json">${JSON.stringify({
      "@graph": [{ "@type": "Organization", image: "/logo.png" }, { "@type": ["Product"], image: [{ url: "/artworks/gas-station.jpg" }] }],
    })}</script>`;
    expect(extractArtworkImage(html, "https://prints.example/gas")).toBe("https://prints.example/artworks/gas-station.jpg");
  });
  it("does not confirm or silently substitute a logo, favicon or unsupported URL", () => {
    expect(extractArtworkImage(`<meta property="og:image" content="/logo.png">`, "https://prints.example/p")).toBeNull();
    expect(extractArtworkImage(`<meta property="og:image" content="javascript:alert(1)">`, "https://prints.example/p")).toBeNull();
    expect(extractArtworkImage(`<script type="application/ld+json">{bad}</script>`, "https://prints.example/p")).toBeNull();
  });
  it("uses a relative page artwork image when structured data is absent", () => {
    expect(extractArtworkImage(`<meta property="og:image" content="/artwork.jpg">`, "https://prints.example/p")).toBe("https://prints.example/artwork.jpg");
  });
});
