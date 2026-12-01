// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CollateralPackCard } from "../collateral-pack";
import { CollateralOpens, SellerNoteField } from "../outreach-contact-context";

const item = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id, label: null, injectAtStep: null, sortOrder: 0, keyPoints: [`${title} point`],
  asset: { id: `asset-${id}`, title, url: `https://example.com/${id}`, isExternal: false, assetType: "whitepaper" },
  link: `https://example.com/${id}`, ...over,
});
let pack: any[];
const calls: Array<{ method: string; url: string; body?: any }> = [];

function mount(canEdit = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><CollateralPackCard campaignId="c1" canEdit={canEdit} /></QueryClientProvider>);
}

beforeEach(() => {
  pack = [item("a", "AI FinOps playbook"), item("b", "Measuring AI ROI", { asset: { id: "asset-b", title: "Measuring AI ROI", url: "https://hbr.org/x", isExternal: true, assetType: "article" }, link: "https://hbr.org/x" })];
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ method, url, body });
    let data: unknown = pack;
    if (url.includes("/candidates")) data = [
      { id: "asset-c", title: "Cost of inference", url: "https://example.com/c", isExternal: false, assetType: "whitepaper", summary: "Inference dominates.", topics: ["AI FinOps"], shareable: true, inPack: false },
      { id: "asset-d", title: "Unpublished paper", url: null, isExternal: false, assetType: "whitepaper", summary: null, topics: [], shareable: true, hosted: true, inPack: false },
      { id: "asset-e", title: "Draft with nothing attached", url: null, isExternal: false, assetType: "other", summary: null, topics: [], shareable: false, inPack: false },
    ];
    else if (method === "POST") { pack = [...pack, item("c", "Cost of inference")]; data = pack; }
    else if (method === "PUT") { pack = body.itemIds.map((id: string) => pack.find((p) => p.id === id)); data = pack; }
    else if (method === "PATCH") { pack = pack.map((p) => (url.endsWith(`/${p.id}`) ? { ...p, ...body } : p)); data = pack; }
    return new Response(JSON.stringify(data), { status: method === "POST" ? 201 : 200, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("CollateralPackCard", () => {
  it("lists the pack in order, crediting external articles", async () => {
    mount();
    const items = await screen.findAllByTestId(/^collateral-item-/);
    expect(items.map((li) => li.textContent)).toEqual([expect.stringContaining("1.AI FinOps playbook"), expect.stringContaining("2.Measuring AI ROI")]);
    expect(within(items[1]).getByText("External, credited")).toBeTruthy();
  });

  it("adds sendable assets, including uploaded files sent as private links", async () => {
    mount();
    fireEvent.click(await screen.findByTestId("button-add-collateral"));
    expect(((await screen.findByTestId("button-add-collateral-asset-e")) as HTMLButtonElement).disabled).toBe(true);
    expect(((screen.getByTestId("button-add-collateral-asset-d")) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText(/sent as each person's private Orbit link, not published/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("button-add-collateral-asset-c"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ contentAssetId: "asset-c" });
    expect(await screen.findByTestId("collateral-item-c")).toBeTruthy();
  });

  it("reorders, pins to a step and saves edited key points", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Move AI FinOps playbook down" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ itemIds: ["b", "a"] }));
    fireEvent.change(screen.getByTestId("select-collateral-step-a"), { target: { value: "2" } });
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ injectAtStep: 2 }));
    fireEvent.change(screen.getByTestId("textarea-key-points-b"), { target: { value: "Baselines first\nThen measure" } });
    fireEvent.click(screen.getByTestId("button-save-key-points-b"));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH").at(-1)?.body).toEqual({ keyPoints: ["Baselines first", "Then measure"] }));
  });

  it("is read-only for people who can't edit outreach", async () => {
    mount(false);
    await screen.findByTestId("collateral-item-a");
    expect(screen.queryByTestId("button-add-collateral")).toBeNull();
    expect(screen.queryByTestId("textarea-key-points-a")).toBeNull();
    expect(screen.getByText("AI FinOps playbook point")).toBeTruthy();
  });
});

describe("engagement", () => {
  it("shows how many people opened each item and marks hosted files", async () => {
    pack = [
      item("a", "AI FinOps playbook", { opens: { sent: 3, opened: 2 } }),
      item("h", "Unpublished paper", { link: null, hosted: true, asset: { id: "asset-h", title: "Unpublished paper", url: null, isExternal: false, assetType: "whitepaper" } }),
    ];
    mount();
    expect((await screen.findByTestId("text-collateral-opens-a")).textContent).toContain("Opened by 2 of 3 people");
    expect(screen.queryByTestId("text-collateral-opens-h")).toBeNull();
    expect(within(screen.getByTestId("collateral-item-h")).getByText("Uploaded file, sent as each person's private link")).toBeTruthy();
  });

  it("lists what a person opened, without implying drafts will mention it", () => {
    render(<CollateralOpens opens={[{ title: "AI FinOps playbook", openCount: 3, firstOpenedAt: "2026-11-20T10:00:00Z", lastOpenedAt: "2026-11-28T10:00:00Z" }]} />);
    const list = screen.getByTestId("list-collateral-opens");
    expect(list.textContent).toContain("AI FinOps playbook");
    expect(list.textContent).toContain("3 times");
    expect(list.textContent).toContain("never mention that opens are seen");
  });
});

describe("SellerNoteField", () => {
  it("keeps the seller's text and Save button when a save fails", () => {
    const onSave = vi.fn();
    const { rerender } = render(<SellerNoteField value="Met at Money20/20" onSave={onSave} />);
    fireEvent.change(screen.getByTestId("textarea-seller-note"), { target: { value: "Worried about GPU spend" } });
    fireEvent.click(screen.getByTestId("button-save-seller-note"));
    // The save failed: the saved value is unchanged.
    rerender(<SellerNoteField value="Met at Money20/20" onSave={onSave} />);
    expect((screen.getByTestId("textarea-seller-note") as HTMLTextAreaElement).value).toBe("Worried about GPU spend");
    expect(screen.getByTestId("button-save-seller-note")).toBeTruthy();
    // It succeeded on retry: the field shows the saved note with nothing to save.
    rerender(<SellerNoteField value="Worried about GPU spend" onSave={onSave} />);
    expect((screen.getByTestId("textarea-seller-note") as HTMLTextAreaElement).value).toBe("Worried about GPU spend");
    expect(screen.queryByTestId("button-save-seller-note")).toBeNull();
  });

  it("takes a note saved elsewhere unless the seller is mid-edit", () => {
    const { rerender } = render(<SellerNoteField value="First" onSave={vi.fn()} />);
    rerender(<SellerNoteField value="Updated elsewhere" onSave={vi.fn()} />);
    expect((screen.getByTestId("textarea-seller-note") as HTMLTextAreaElement).value).toBe("Updated elsewhere");
    fireEvent.change(screen.getByTestId("textarea-seller-note"), { target: { value: "My draft" } });
    rerender(<SellerNoteField value="Changed again elsewhere" onSave={vi.fn()} />);
    expect((screen.getByTestId("textarea-seller-note") as HTMLTextAreaElement).value).toBe("My draft");
  });

  it("offers Save only after a change, and saves the trimmed note or clears it", () => {
    const onSave = vi.fn();
    const { rerender } = render(<SellerNoteField value="Met at Money20/20" onSave={onSave} />);
    expect(screen.queryByTestId("button-save-seller-note")).toBeNull();
    fireEvent.change(screen.getByTestId("textarea-seller-note"), { target: { value: "  Worried about GPU spend  " } });
    fireEvent.click(screen.getByTestId("button-save-seller-note"));
    expect(onSave).toHaveBeenLastCalledWith("Worried about GPU spend");
    rerender(<SellerNoteField value="Worried about GPU spend" onSave={onSave} />);
    fireEvent.change(screen.getByTestId("textarea-seller-note"), { target: { value: "  " } });
    fireEvent.click(screen.getByTestId("button-save-seller-note"));
    expect(onSave).toHaveBeenLastCalledWith(null);
  });
});
