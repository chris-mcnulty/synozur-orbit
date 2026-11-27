import { describe, expect, it } from "vitest";
import { repairEmailVisuals } from "../email-visual-safety";

describe("email visual safety", () => {
  it("repairs the reported black-on-green CTA without changing its tracked URL or copy", () => {
    const html = '<table><tr><td bgcolor="#174A2E"><a href="https://example.com/r/test" style="display:inline-block;color:#000000;font-weight:bold">Order &amp; Use Code MERRYMERRY26</a></td></tr></table>';
    const out = repairEmailVisuals(html);
    expect(out).toContain("color:#ffffff");
    expect(out).toContain("background-color:#174A2E");
    expect(out).toContain('href="https://example.com/r/test"');
    expect(out).toContain("MERRYMERRY26");
  });
  it("also repairs text when the anchor already has a background", () => {
    expect(repairEmailVisuals('<td bgcolor="#174A2E"><a style="background-color:#174A2E;color:#333333">Order</a></td>')).toContain("color:#ffffff");
  });
  it("uses black on a light button instead of always forcing white", () => {
    expect(repairEmailVisuals('<td bgcolor="#ffffff"><a style="color:#fff">Order</a></td>')).toContain("color:#000000");
  });
  it("keeps accessible existing foreground and background styling unchanged", () => {
    const html = '<td bgcolor="#174A2E"><a style="background-color:#174A2E;color:#ffffff">Order</a></td>';
    expect(repairEmailVisuals(html)).toBe(html);
  });
  it("leaves ordinary links and unknown backgrounds alone", () => {
    const html = '<p><a style="color:#333">Read</a></p><td bgcolor="transparent"><a>Go</a></td>';
    expect(repairEmailVisuals(html)).toBe(html);
  });
  it("repairs explicit low-contrast child text too", () => {
    const out = repairEmailVisuals('<td bgcolor="#174A2E"><a style="color:#fff"><strong style="color:#000">Order</strong></a></td>');
    expect(out).not.toContain("color:#000");
  });
  it("removes only the redundant generated logo following a prebuilt header", () => {
    const out = repairEmailVisuals('<table><tr><td><img alt="Header" src="/header"><img alt="Logo" src="/broken"><h1>Holiday gift</h1><img alt="Product" src="/product"></td></tr></table>');
    expect(out).not.toContain("/broken");
    expect(out).toContain('src="/header"');
    expect(out).toContain('src="/product"');
    expect(out).toContain("Holiday gift");
  });
  it("keeps standalone logos without a prebuilt header", () => {
    const html = '<img alt="Logo" src="/logo"><p>Text</p>';
    expect(repairEmailVisuals(html)).toBe(html);
  });
  it("is idempotent for repaired drafts", () => {
    const first = repairEmailVisuals('<table><tr><td bgcolor="#174A2E"><a style="color:#000">Buy</a></td></tr></table>');
    expect(repairEmailVisuals(first)).toBe(first);
  });
  it("preserves complete document metadata and styles when repairing a button", () => {
    const html = '<!DOCTYPE html><html><head><meta name="color-scheme" content="light"><style>p{font-family:Arial}</style></head><body><table><tr><td bgcolor="#174A2E"><a style="color:rgb(0, 0, 0)">Buy</a></td></tr></table></body></html>';
    const out = repairEmailVisuals(html);
    expect(out).toContain("<!DOCTYPE html>");
    expect(out).toContain("<head>");
    expect(out).toContain('<meta name="color-scheme" content="light">');
    expect(out).toContain("<body>");
    expect(out).toContain("color:#ffffff");
  });
});
