// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { normalizeFontFamily } from "./email-font-normalization";

const stack = '"Avenir Next LT Pro","Avenir Next","Century Gothic",Arial,sans-serif';
const parse = (html: string) => {
  const root = document.createElement("div");
  root.innerHTML = html;
  return root;
};

describe("email editor and delivery font normalization", () => {
  it.each([
    '<font color="#333333" face="Arial, Helvetica, sans-serif"><span style="font-size:16px">Edited paragraph</span></font>',
    "<FONT FACE='Arial' style='color:red'>Edited paragraph</FONT>",
    "<font face=Arial size=3>Edited paragraph</font>",
    '<font color="red">Edited paragraph</font>',
    '<font face="Arial" style="font-family:Georgia;color:red">Edited paragraph</font>',
  ])("normalizes legacy font tags without losing copy or formatting: %s", html => {
    const before = parse(html);
    const normalized = normalizeFontFamily(html, stack);
    const after = parse(normalized);
    expect(after.textContent).toBe(before.textContent);
    expect(after.querySelector("font")?.style.fontFamily).toContain("Avenir Next LT Pro");
    expect(after.querySelector("font")?.getAttribute("color")).toBe(before.querySelector("font")?.getAttribute("color"));
    expect(after.querySelector("font")?.getAttribute("size")).toBe(before.querySelector("font")?.getAttribute("size"));
    expect(normalizeFontFamily(normalized, stack)).toBe(normalized);
  });

  it("keeps all surrounding and nested sections on the selected font, preserving links and images", () => {
    const html = '<table style="font-family:Arial"><tr><td><p style="font-family:Georgia">Before</p><font face="Arial"><span style="font-size:16px">Edited</span></font><a href="https://example.com" style="font-family:Arial;color:white">After</a><img src="/objects/keep"></td></tr></table>';
    const normalized = parse(normalizeFontFamily(html, stack));
    for (const el of normalized.querySelectorAll<HTMLElement>("[style*='font-family']")) {
      expect(el.style.fontFamily).toContain("Avenir Next LT Pro");
    }
    expect(normalized.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
    expect(normalized.querySelector("img")?.getAttribute("src")).toBe("/objects/keep");
    expect(normalized.querySelector("span")?.style.fontSize).toBe("16px");
  });

  it("safely supports apostrophes and ampersands in selected font names", () => {
    const normalized = normalizeFontFamily("<font face='Arial' style='color:red'>Copy</font>", '"Reader\'s & Writer\'s",Arial');
    expect(parse(normalized).querySelector("font")?.style.fontFamily).toContain("Reader");
    expect(parse(normalized).textContent).toBe("Copy");
  });

  it("does not rewrite mentions of face or font-family in the message text", () => {
    const html = '<p>The face="Arial" and font-family:Georgia examples remain literal text.</p>';
    expect(normalizeFontFamily(html, stack)).toBe(html);
  });
});
