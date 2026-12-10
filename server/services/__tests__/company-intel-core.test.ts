import { strict as assert } from "node:assert";
import { describe, it } from "vitest";
import {
  buildCompanyIntelBlock,
  buildCompanyIntelSummary,
  COMPANY_INTEL_STALE_DAYS,
  companyIntelFingerprint,
  emailDomain,
  fresherTimestamp,
  isCompanyIntelStale,
  matchTrackedCompany,
  normalizeCompanyName,
  type TrackedCompanyCandidate,
} from "../company-intel-core";
import { buildComposePrompt } from "../outreach-composer-core";

const TENANT = "seller.com";
const candidates: TrackedCompanyCandidate[] = [
  { kind: "competitor", id: "c-acme", name: "Acme Corporation, Inc.", url: "https://www.acme.com/en", tenantDomain: TENANT },
  { kind: "competitor", id: "c-org", name: "Globex", url: "https://globex-marketing.io", orgDomain: "globex.com", tenantDomain: TENANT },
  { kind: "company_profile", id: "p-own", name: "Seller Co", url: "https://seller.com", tenantDomain: TENANT },
  // Another tenant tracks the same company: must never match.
  { kind: "competitor", id: "c-foreign", name: "Initech", url: "https://initech.com", tenantDomain: "other.com" },
];

describe("company intel matching", () => {
  it("matches by email domain against the company URL, including subdomains", () => {
    assert.equal(matchTrackedCompany({ email: "jane@acme.com" }, candidates, TENANT)?.company.id, "c-acme");
    assert.equal(matchTrackedCompany({ email: "jane@eu.acme.com" }, candidates, TENANT)?.basis, "domain");
  });

  it("matches by the organization canonical domain and by a contact website", () => {
    assert.equal(matchTrackedCompany({ email: "a@globex.com" }, candidates, TENANT)?.company.id, "c-org");
    assert.equal(matchTrackedCompany({ website: "https://www.globex.com/about" }, candidates, TENANT)?.company.id, "c-org");
  });

  it("falls back to a normalized company name", () => {
    const m = matchTrackedCompany({ email: "jane@gmail.com", companyName: "ACME Corp." }, candidates, TENANT);
    assert.equal(m?.company.id, "c-acme");
    assert.equal(m?.basis, "name");
    assert.equal(normalizeCompanyName("The Acme Corporation, Inc."), "acme");
  });

  it("ignores free-mail domains and returns null without a match", () => {
    assert.equal(emailDomain("someone@gmail.com"), null);
    assert.equal(matchTrackedCompany({ email: "x@gmail.com", companyName: "Unknown Ltd" }, candidates, TENANT), null);
    assert.equal(matchTrackedCompany({}, candidates, TENANT), null);
  });

  it("never crosses tenant boundaries, by domain or by name", () => {
    assert.equal(matchTrackedCompany({ email: "bob@initech.com" }, candidates, TENANT), null);
    assert.equal(matchTrackedCompany({ companyName: "Initech" }, candidates, TENANT), null);
    assert.equal(matchTrackedCompany({ email: "bob@initech.com" }, candidates, "other.com")?.company.id, "c-foreign");
    assert.equal(matchTrackedCompany({ email: "x@acme.com" }, [{ ...candidates[0], tenantDomain: null }], TENANT), null);
  });
});

describe("company intel freshness", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

  it(`is recent within ${COMPANY_INTEL_STALE_DAYS} days and stale beyond, or when never crawled`, () => {
    assert.equal(isCompanyIntelStale(daysAgo(3), now), false);
    assert.equal(isCompanyIntelStale(daysAgo(COMPANY_INTEL_STALE_DAYS), now), false);
    assert.equal(isCompanyIntelStale(daysAgo(COMPANY_INTEL_STALE_DAYS + 1), now), true);
    assert.equal(isCompanyIntelStale(null, now), true);
  });

  it("uses the fresher of the competitor and organization timestamps", () => {
    assert.deepEqual(fresherTimestamp(daysAgo(40), daysAgo(2)), daysAgo(2));
    assert.deepEqual(fresherTimestamp(daysAgo(1), null), daysAgo(1));
    assert.equal(fresherTimestamp(null, undefined), null);
  });

  it("changes the fingerprint when freshness or content changes", () => {
    const base = { kind: "competitor" as const, id: "c", freshAt: daysAgo(40), summary: "s" };
    assert.notEqual(companyIntelFingerprint(base), companyIntelFingerprint({ ...base, freshAt: daysAgo(0) }));
    assert.notEqual(companyIntelFingerprint(base), companyIntelFingerprint({ ...base, summary: "t" }));
    assert.match(companyIntelFingerprint(base), /^[a-f0-9]{64}$/);
  });
});

describe("company intel in the compose prompt", () => {
  const summary = buildCompanyIntelSummary({
    name: "Acme", kind: "competitor", positioning: "Workflow automation for mid-market finance teams",
    recentChanges: ["Launched an AI invoice matching feature"], news: ["Acme raises Series C"],
    weaknesses: ["Slow onboarding"], talkingPoints: ["Faster time to value"], marketContext: "Mid-market leader",
  });
  const block = buildCompanyIntelBlock({ name: "Acme", summary, freshAt: new Date("2026-12-07T00:00:00Z") });
  const base = { channel: "email" as const, stepNumber: 1, purpose: "intro", prospect: { name: "Jane", companyName: "Acme" }, dossier: "DOSSIER-TEXT" };

  it("adds a labelled, relevance-only background block below the dossier when included", () => {
    const prompt = buildComposePrompt({ ...base, companyIntelBlock: block, additionalContext: "We met at the summit." });
    assert.ok(prompt.includes("## Company background"));
    assert.ok(prompt.includes("only where they are relevant"));
    assert.ok(prompt.includes("Launched an AI invoice matching feature"));
    assert.ok(prompt.indexOf("DOSSIER-TEXT") < prompt.indexOf("## Company background"));
    // Sender clarification and fact-priority rules still follow and govern.
    assert.ok(prompt.indexOf("## Company background") < prompt.indexOf("## Sender clarification"));
    assert.ok(prompt.includes("## Factual context and clarification rules"));
  });

  it("includes nothing from the company summary when the flag is off", () => {
    for (const prompt of [buildComposePrompt(base), buildComposePrompt({ ...base, companyIntelBlock: null })]) {
      assert.ok(!prompt.includes("## Company background"));
      assert.ok(!prompt.includes("invoice matching"));
      assert.ok(!prompt.includes("Slow onboarding"));
    }
  });

  it("produces no block for an empty summary", () => {
    assert.equal(buildCompanyIntelBlock({ name: "Acme", summary: "", freshAt: null }), "");
  });
});
