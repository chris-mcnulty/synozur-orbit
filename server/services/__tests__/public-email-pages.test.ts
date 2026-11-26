// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { preferenceCenterHtml, renderPublicEmailPage } from "../public-email-pages";
import { secureEmailBaseUrl } from "../email-public-origin";

const brand = { name: "Cascadia Oceanic", primaryColor: "#174A2E", secondaryColor: "#717478", logoUrl: "/public-objects/logo.png" };
const categories = [
  { id: "news", name: "News & events", description: "Occasional updates", optedOut: false, isTransactional: false },
  { id: "offers", name: "Offers", description: null, optedOut: true, isTransactional: false },
  { id: "receipts", name: "Receipts", description: null, optedOut: false, isTransactional: true },
];
const page = (html: string) => new DOMParser().parseFromString(html, "text/html");
afterEach(() => vi.unstubAllEnvs());

describe("branded recipient email pages", () => {
  it("uses the sender identity, safe logo and configured palette", () => {
    const doc = page(preferenceCenterHtml("token", "reader@example.test", [], false, false, false, brand));
    expect(doc.querySelector("img")?.getAttribute("src")).toBe(brand.logoUrl);
    expect(doc.querySelector("img")?.getAttribute("alt")).toBe(brand.name);
    expect(doc.querySelector("style")?.textContent).toContain("--brand-primary: #174a2e");
    expect(doc.querySelector("meta[name=viewport]")).not.toBeNull();
    expect(doc.body.textContent).toContain(brand.name);
    expect(doc.body.textContent).not.toContain("No subscription categories");
    expect(doc.querySelector("button")).toBeNull();
    expect(doc.querySelector("a")?.getAttribute("href")).toBe("/u/token");
  });

  it("preserves category checkbox values, enabled states and form submission", () => {
    const doc = page(preferenceCenterHtml("token", "reader@example.test", categories, true, false, false, brand));
    expect(doc.querySelector("form")?.getAttribute("action")).toBe("/p/token");
    expect(doc.querySelector("form")?.getAttribute("method")).toBe("POST");
    expect(doc.querySelector<HTMLInputElement>("[name=optedin_news]")?.checked).toBe(true);
    expect(doc.querySelector<HTMLInputElement>("[name=optedin_offers]")?.checked).toBe(false);
    expect(doc.querySelector<HTMLInputElement>("[name=optedin_receipts]")?.disabled).toBe(true);
    expect(doc.querySelector("[role=status]")?.textContent).toContain("saved");
  });

  it("never exposes category toggles or resubscribe-all to governed global opt-outs", () => {
    const doc = page(preferenceCenterHtml("token", "reader@example.test", categories, false, true, false, brand));
    expect(doc.querySelector("input")).toBeNull();
    expect(doc.body.textContent).toContain("unsubscribed");
    expect(doc.body.textContent).toContain("cannot clear recovery holds");
  });

  it("retains the existing standalone resubscription form only when explicitly allowed", () => {
    const doc = page(preferenceCenterHtml("token", "reader@example.test", categories, false, true, true, brand));
    expect(doc.querySelector("input")?.getAttribute("value")).toBe("resubscribe_all");
    expect(doc.querySelector("form")?.getAttribute("action")).toBe("/p/token");
  });

  it.each(["http://unsafe.test/logo.png", "//unsafe.test/logo.png", "javascript:alert(1)", "data:image/svg+xml,x", "/\\unsafe.test", "/\n/unsafe.test"])("rejects unsafe or mixed-content logo %s", logoUrl => {
    const doc = page(preferenceCenterHtml("token", "reader@example.test", [], false, false, false, { ...brand, logoUrl }));
    expect(doc.querySelector("img")).toBeNull();
    expect(doc.querySelector(".brand-name")?.textContent).toBe(brand.name);
  });

  it("escapes brand, recipient and category strings, and rejects injected CSS", () => {
    const malicious = '"><script>alert(1)</script>';
    const doc = page(preferenceCenterHtml("x/\"<>", malicious, [{ ...categories[0], name: malicious, description: malicious }], false, false, false,
      { name: malicious, primaryColor: "red;}body{display:none", logoUrl: "https://safe.test/logo?a=\"onerror=alert(1)" }));
    expect(doc.querySelector("script")).toBeNull();
    expect(doc.querySelector("[onerror]")).toBeNull();
    expect(doc.querySelector("style")?.textContent).not.toContain("display:none");
    expect(doc.querySelector("form")?.getAttribute("action")).toBe("/p/x%2F%22%3C%3E");
    expect(doc.querySelector(".recipient")?.textContent).toBe(malicious);
  });

  it("does not leak bearer URLs in referrers or search indexes", () => {
    const doc = page(renderPublicEmailPage({ title: "Preferences", heading: "Your preferences", bodyHtml: "" }));
    expect(doc.querySelector("meta[name=referrer]")?.getAttribute("content")).toBe("no-referrer");
    expect(doc.querySelector("meta[name=robots]")?.getAttribute("content")).toContain("noindex");
  });
});

describe("recipient-facing email origins", () => {
  it("upgrades public HTTP to HTTPS and discards stray paths", () => {
    expect(secureEmailBaseUrl("http://sender.example/")).toBe("https://sender.example");
    expect(secureEmailBaseUrl("https://sender.example/path?ignored=true")).toBe("https://sender.example");
  });
  it("allows local HTTP only outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(secureEmailBaseUrl("http://localhost:5000")).toBe("http://localhost:5000");
    vi.stubEnv("NODE_ENV", "production");
    expect(secureEmailBaseUrl("http://localhost:5000")).toBe("https://localhost:5000");
  });
  it.each(["javascript:alert(1)", "ftp://sender.example", "https://user:password@sender.example"])("rejects invalid email origin %s", origin => {
    expect(() => secureEmailBaseUrl(origin)).toThrow();
  });
});
