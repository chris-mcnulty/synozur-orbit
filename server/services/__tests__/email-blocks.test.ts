/**
 * Reusable email content blocks: rendering, live re-resolution at send/export,
 * archived-asset handling, ordering relative to legacy sections, and input
 * validation. All DB I/O is mocked (one queue entry per db.select()).
 */
import { strict as assert } from "node:assert";
import { describe, it, vi, beforeEach } from "vitest";

const { dbQ, makeMockDb, selectCalls } = vi.hoisted(() => {
  const dbQ: any[][] = [];
  const selectCalls: number[] = [0];
  function terminal(): any {
    const val = dbQ.shift() ?? [];
    return {
      then: (resolve: any, reject?: any) => Promise.resolve(val).then(resolve, reject),
      orderBy: () => Promise.resolve(val),
      limit: () => Promise.resolve(val),
    };
  }
  function mkChain(): any {
    return { from: () => mkChain(), where: terminal, leftJoin: () => mkChain(), limit: () => mkChain() };
  }
  function makeMockDb() {
    return { select: () => { selectCalls[0]++; return mkChain(); } };
  }
  return { dbQ, makeMockDb, selectCalls };
});

vi.mock("../../db", () => ({ db: makeMockDb() }));

import { appendSectionsToBody, reRenderSectionsHtml, renderEmailBlocks, renderEmailSections, renderSectionsPreviewHtml, stripDuplicateAboutSection } from "../email-sections-renderer";
import { defaultFeaturedButtonLabel, emailBlocksSchema, emailBlockTemplateInputSchema, emailBlockTemplateBlocksSchema, cloneBlocksWithNewIds } from "@shared/email-blocks";

const CTX = { tenantDomain: "acme.example.com", marketId: "market-1" };
const TENANT_ROW = [{ primaryColor: "#0A7C59" }];

beforeEach(() => { dbQ.length = 0; selectCalls[0] = 0; });

const smallFonts = (html: string) =>
  Array.from(html.matchAll(/font-size:(\d+)px/g)).map(m => Number(m[1])).filter(px => px > 0 && px < 16);

describe("renderEmailBlocks", () => {
  it("renders an escaped heading with intro in the brand color", () => {
    const html = renderEmailBlocks([{ type: "heading", text: "Fall <Collection>", intro: "New & noteworthy" }], "#0A7C59");
    assert.ok(html.includes("Fall &lt;Collection&gt;"));
    assert.ok(html.includes("New &amp; noteworthy"));
    assert.ok(html.includes("color:#0A7C59"));
  });

  it("renders a 3-per-row gallery with captions and links, and keeps text ≥16px", () => {
    const html = renderEmailBlocks([{
      type: "gallery", title: "Studio", columns: 3,
      images: [
        { url: "/objects/a.png", alt: "A", caption: "First", linkUrl: "https://acme.example.com/a" },
        { url: "/objects/b.png", alt: "B", caption: null, linkUrl: null },
        { url: "/objects/c.png", alt: "C" },
        { url: "/objects/d.png", alt: "D" },
      ],
    }]);
    assert.equal((html.match(/<img /g) ?? []).length, 4);
    assert.ok(html.includes('href="https://acme.example.com/a"'));
    assert.ok(html.includes("max-width:186px"), "three fluid columns");
    // Outlook ghost table: two rows for four images.
    assert.equal((html.match(/<!--\[if mso\]><tr>/g) ?? []).length, 2);
    assert.deepEqual(smallFonts(html), []);
  });

  it("rejects unsafe brand colors instead of injecting them into styles", () => {
    const html = renderEmailBlocks([{ type: "heading", text: "Hi" }], "red;background:url(x)");
    assert.ok(!html.includes("url(x)"));
  });

  it("renders featured items as cards with image, title, description and button in both layouts", () => {
    const item = { title: "Blue Heron Print", description: "Archival giclée.", imageUrl: "/objects/heron.png", url: "https://shop.example/products/heron", buttonLabel: "Shop now" };
    for (const layout of ["list", "grid"] as const) {
      const html = renderEmailBlocks([{ type: "featured", title: "Featured", layout, items: [item, { ...item, title: "Second" }] }]);
      assert.ok(html.includes("Blue Heron Print"));
      assert.ok(html.includes("Archival giclée."));
      assert.ok(html.includes(">Shop now</a>"));
      assert.ok(html.includes('src="/objects/heron.png"'));
      assert.deepEqual(smallFonts(html), [], `${layout} keeps 16px minimum`);
    }
  });
});

describe("renderEmailSections ordering", () => {
  it("places blocks after events/blog and before the sign-off/About block", () => {
    const html = renderEmailSections({
      posts: [{ title: "Blog post one", url: "https://acme.example.com/b" }],
      blocks: [{ type: "heading", text: "BLOCK HEADING" }],
      generalInfo: { senderName: "Pat Sender", aboutTitle: "About Acme", aboutText: "We make things." },
    });
    const blog = html.indexOf("Blog post one");
    const block = html.indexOf("BLOCK HEADING");
    const signoff = html.indexOf("Pat Sender");
    assert.ok(blog >= 0 && block > blog && signoff > block);
    assert.ok(html.includes("orbit:sections:start") && html.includes("orbit:sections:end"));
  });

  it("leaves legacy output unchanged when no blocks are configured", () => {
    const input = { posts: [{ title: "Post", url: "https://acme.example.com/p" }], generalInfo: { senderName: "Pat" } };
    assert.equal(renderEmailSections({ ...input, blocks: [] }), renderEmailSections(input));
  });
});

describe("reRenderSectionsHtml with blocks", () => {
  const blocks = [
    { id: "b1", type: "heading", text: "This season" },
    { id: "b2", type: "gallery", columns: 2, images: [{ brandAssetId: "img-1", caption: "Kept" }, { brandAssetId: "img-archived", caption: "Gone" }] },
    { id: "b3", type: "featured", layout: "list", items: [
      { contentAssetId: "ca-1", buttonLabel: null },
      { contentAssetId: "ca-archived", title: "Should vanish" },
      { contentAssetId: "ca-2", title: "Custom title", description: "Custom desc", imageBrandAssetId: "img-1", buttonLabel: "Get it" },
    ] },
  ];

  it("re-reads current assets, drops archived ones, and applies overrides", async () => {
    dbQ.push(
      TENANT_ROW,
      // brand assets (tenant + market scoped, archived excluded by the query)
      [{ id: "img-1", name: "Heron", url: null, fileUrl: "/objects/uploads/heron.png" }],
      // content assets
      [
        { id: "ca-1", title: "Current Title", url: "https://shop.example/store/heron", assetType: "landing_page", leadImageUrl: "https://cdn.example/lead.png", aiSummary: "Current summary.", description: null, overview: null },
        { id: "ca-2", title: "Original", url: "https://acme.example.com/whitepaper", assetType: "whitepaper", leadImageUrl: null, aiSummary: "x", description: null, overview: null },
      ],
    );
    const html = await reRenderSectionsHtml({ blocks } as any, CTX);
    assert.ok(html);
    assert.ok(html!.includes("This season"));
    assert.ok(html!.includes("Kept") && !html!.includes("Gone"));
    assert.ok(html!.includes("Current Title") && html!.includes("Current summary."));
    assert.ok(html!.includes(">Shop now</a>"), "store URL defaults to Shop now");
    assert.ok(!html!.includes("Should vanish"));
    assert.ok(html!.includes("Custom title") && html!.includes("Custom desc") && html!.includes(">Get it</a>"));
    assert.ok(html!.includes('src="/objects/uploads/heron.png"'), "brand image override used");
    assert.ok(html!.includes("color:#0A7C59"), "tenant brand color applied");
    assert.ok(html!.indexOf("This season") < html!.indexOf("Kept"), "block order preserved");
  });

  it("returns an empty string (not the stale snapshot) when every block asset is gone", async () => {
    dbQ.push(TENANT_ROW, [], []);
    const html = await reRenderSectionsHtml({ blocks: [blocks[1], blocks[2]] } as any, CTX);
    assert.equal(html, "");
  });

  it("issues no extra queries for legacy configs without blocks", async () => {
    dbQ.push([{ id: "p1", title: "Post", url: "https://acme.example.com/p", assetDate: null, createdAt: new Date() }], TENANT_ROW);
    await reRenderSectionsHtml({ blogAssetIds: ["p1"] }, CTX);
    assert.equal(selectCalls[0], 2);
  });

  it("preview mode marks archived/deleted items in place without changing send output", async () => {
    const rows = () => [
      TENANT_ROW,
      [{ id: "img-1", name: "Heron", url: null, fileUrl: "/objects/uploads/heron.png" }],
      [{ id: "ca-1", title: "Current Title", url: "https://shop.example/store/heron", assetType: "landing_page", leadImageUrl: null, aiSummary: "S", description: null, overview: null }],
    ];
    dbQ.push(...rows());
    const preview = (await reRenderSectionsHtml({ blocks } as any, CTX, { markUnavailable: true }))!;
    // gallery: one placeholder for the archived image, labelled with its caption
    // featured: placeholders for "Should vanish" (ca-archived) and ca-2 (missing here)
    assert.equal((preview.match(/data-orbit-unavailable="true"/g) ?? []).length, 3);
    assert.ok(preview.includes("Image “Gone”"));
    assert.ok(preview.includes("Item “Should vanish”"));
    assert.ok(preview.indexOf("Kept") < preview.indexOf("Image “Gone”"), "placeholder stays in position");

    dbQ.push(...rows());
    const send = (await reRenderSectionsHtml({ blocks } as any, CTX))!;
    assert.ok(!send.includes("data-orbit-unavailable") && !send.includes("Gone"));
  });

  it("preview mode keeps an all-gone block visible, placed before the sign-off", async () => {
    dbQ.push(TENANT_ROW, [], []);
    const html = (await reRenderSectionsHtml({
      blocks: [blocks[1], blocks[2]],
      generalInfo: { senderName: "Pat Signer" },
    } as any, CTX, { markUnavailable: true }))!;
    assert.ok(html.includes("data-orbit-unavailable"));
    assert.ok(html.lastIndexOf("data-orbit-unavailable") < html.indexOf("Pat Signer"));
  });

  it("preview renders a sign-off/About-only config and replaces a duplicate About in the body", async () => {
    const generalInfo = { senderSignoff: "Cheers,", senderName: "Pat Signer", aboutTitle: "About Acme", aboutText: "New about copy." };
    const html = await renderSectionsPreviewHtml({ generalInfo } as any, CTX);
    assert.equal(selectCalls[0], 0, "no queries for an info-only config");
    assert.ok(html.includes("orbit:sections:start"));
    assert.ok(html.includes("Pat Signer") && html.includes("New about copy."));
    const body = `<table><tr><td><p>Hello</p></td></tr><tr><td><h2>About Acme</h2><p>Old about copy.</p></td></tr></table>`;
    const doc = appendSectionsToBody(stripDuplicateAboutSection(body, generalInfo.aboutTitle, "Acme"), html);
    assert.ok(!doc.includes("Old about copy.") && doc.includes("New about copy."));
    assert.equal((doc.match(/About Acme/g) ?? []).length, 1);
  });

  it("skips malformed stored blocks rather than failing the whole render", async () => {
    dbQ.push(TENANT_ROW);
    const html = await reRenderSectionsHtml({ blocks: [{ id: "x", type: "bogus" }, { id: "h", type: "heading", text: "Still here" }] } as any, CTX);
    assert.ok(html!.includes("Still here"));
  });
});

describe("block validation and helpers", () => {
  it("rejects non-http links and galleries over six images", () => {
    assert.equal(emailBlocksSchema.safeParse([{ id: "g", type: "gallery", images: [{ brandAssetId: "a", linkUrl: "javascript:alert(1)" }] }]).success, false);
    const seven = Array.from({ length: 7 }, (_, i) => ({ brandAssetId: `a${i}` }));
    assert.equal(emailBlocksSchema.safeParse([{ id: "g", type: "gallery", images: seven }]).success, false);
    assert.equal(emailBlocksSchema.safeParse([{ id: "h", type: "heading", text: "  " }]).success, false);
  });

  it("templates store structure only and require a name", () => {
    assert.equal(emailBlockTemplateInputSchema.safeParse({ name: "", blocks: [{ id: "h", type: "heading", text: "Hi" }] }).success, false);
    const parsed = emailBlockTemplateInputSchema.parse({ name: "Seasonal", blocks: [{ id: "h", type: "heading", text: "Hi", html: "<b>x</b>" }] });
    assert.ok(!("html" in parsed.blocks[0]), "unknown keys such as rendered HTML are stripped");
  });

  it("template updates replace blocks only and reject empty layouts", () => {
    assert.equal(emailBlockTemplateBlocksSchema.safeParse({ blocks: [] }).success, false);
    const parsed = emailBlockTemplateBlocksSchema.parse({ name: "Renamed", blocks: [{ id: "h", type: "heading", text: "Hi", html: "<b>x</b>" }] });
    assert.ok(!("name" in parsed), "an update never renames the template");
    assert.ok(!("html" in parsed.blocks[0]), "unknown keys such as rendered HTML are stripped");
  });

  it("chooses button labels by asset kind", () => {
    assert.equal(defaultFeaturedButtonLabel({ assetType: "landing_page", url: "https://x.example/shop/print" }), "Shop now");
    assert.equal(defaultFeaturedButtonLabel({ assetType: "landing_page", url: "https://x.example/about" }), "Learn more");
    assert.equal(defaultFeaturedButtonLabel({ assetType: "workshop", url: null }), "Register");
  });

  it("gives inserted template blocks fresh ids", () => {
    let n = 0;
    const copy = cloneBlocksWithNewIds([{ id: "same", type: "heading", text: "Hi" }], () => `new-${++n}`);
    assert.equal(copy[0].id, "new-1");
  });
});
