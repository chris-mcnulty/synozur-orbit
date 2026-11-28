import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  recipient: null as any,
  updateReturns: [{ id: "r1" }] as any[],
  updates: [] as any[],
  inserts: [] as any[],
  timeline: vi.fn(async () => "pushed"),
}));

vi.mock("../../db", () => {
  const chain = (result: any) => {
    const c: any = {
      from: () => c, where: () => c, limit: () => Promise.resolve(result()),
      returning: () => Promise.resolve(state.updateReturns),
      then: (res: any, rej: any) => Promise.resolve(undefined).then(res, rej),
    };
    return c;
  };
  return {
    db: {
      select: () => chain(() => (state.recipient ? [state.recipient] : [])),
      update: () => ({ set: (v: any) => { state.updates.push(v); return chain(() => []); } }),
      insert: () => ({ values: (v: any) => { state.inserts.push(v); return Promise.resolve(); } }),
    },
  };
});
vi.mock("../hubspot-timeline", () => ({ pushEmailTimelineEvent: state.timeline }));

import { recordRedirectClick, recordRecipientFirstClick, tagRecipientLinks } from "../email-recipient-clicks";

const BASE = "https://orbit.example.com";

describe("tagRecipientLinks", () => {
  it("tags only Orbit redirect links on the send origin, in HTML and text", () => {
    const html = `<a href="https://orbit.example.com/r/abc123">A</a> <a href="https://other.example.com/r/abc123">B</a> <a href="https://orbit.example.com/u/tok">U</a>`;
    expect(tagRecipientLinks(html, BASE, "tok-1")).toBe(
      `<a href="https://orbit.example.com/r/abc123?e=tok-1">A</a> <a href="https://other.example.com/r/abc123">B</a> <a href="https://orbit.example.com/u/tok">U</a>`,
    );
    expect(tagRecipientLinks("Read: https://orbit.example.com/r/xyz789\nEnd", `${BASE}/`, "t"))
      .toBe("Read: https://orbit.example.com/r/xyz789?e=t\nEnd");
  });

  it("preserves existing query strings, encoding style and fragments, and is idempotent", () => {
    expect(tagRecipientLinks(`href="${BASE}/r/abc123?x=1&amp;y=2#top"`, BASE, "t"))
      .toBe(`href="${BASE}/r/abc123?x=1&amp;y=2&amp;e=t#top"`);
    expect(tagRecipientLinks(`${BASE}/r/abc123?x=1`, BASE, "t")).toBe(`${BASE}/r/abc123?x=1&e=t`);
    const once = tagRecipientLinks(`${BASE}/r/abc123`, BASE, "a b");
    expect(once).toBe(`${BASE}/r/abc123?e=a%20b`);
    expect(tagRecipientLinks(once, BASE, "other")).toBe(once);
  });

  it("returns content unchanged without a token or valid base URL", () => {
    expect(tagRecipientLinks(`${BASE}/r/abc123`, BASE, "")).toBe(`${BASE}/r/abc123`);
    expect(tagRecipientLinks(`${BASE}/r/abc123`, "not a url", "t")).toBe(`${BASE}/r/abc123`);
  });
});

describe("recipient click recording", () => {
  const recipient = {
    id: "r1", sendId: "s1", tenantDomain: "tenant.test", email: "a@b.test",
    clickedAt: null, hubspotContactId: "hs1",
  };
  beforeEach(() => {
    state.recipient = { ...recipient };
    state.updateReturns = [{ id: "r1" }];
    state.updates = [];
    state.inserts = [];
    state.timeline.mockClear();
  });

  it("records a first click for a recipient of the link's tenant", async () => {
    await expect(recordRedirectClick({ token: "tok", linkTenantDomain: "tenant.test", destinationUrl: "https://dest.test" }))
      .resolves.toBe(true);
    expect(state.updates[0]).toMatchObject({ clickCount: 1 });
    expect(state.inserts[0]).toMatchObject({ action: "email_click", tenantDomain: "tenant.test", message: "Clicked https://dest.test" });
    expect(state.timeline).toHaveBeenCalledOnce();
  });

  it("ignores tokens that belong to another tenant or no recipient", async () => {
    await expect(recordRedirectClick({ token: "tok", linkTenantDomain: "other.test", destinationUrl: "x" })).resolves.toBe(false);
    state.recipient = null;
    await expect(recordRedirectClick({ token: "tok", linkTenantDomain: "tenant.test", destinationUrl: "x" })).resolves.toBe(false);
    expect(state.updates).toHaveLength(0);
  });

  it("never double-counts an already clicked or concurrently claimed recipient", async () => {
    await expect(recordRecipientFirstClick({ ...recipient, clickedAt: new Date() } as any, "x")).resolves.toBe(false);
    state.updateReturns = [];
    await expect(recordRecipientFirstClick(recipient as any, "x")).resolves.toBe(false);
    expect(state.updates).toHaveLength(1);
    expect(state.inserts).toHaveLength(0);
  });
});
