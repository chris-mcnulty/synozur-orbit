// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";

vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) => <select aria-label="Category" value={value}
    onChange={event => onValueChange(event.target.value)}>{children}</select>,
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
}));
import { VisualAssetBrowser, type VisualAssetBrowserItem } from "../VisualAssetBrowser";

const library: VisualAssetBrowserItem[] = Array.from({ length: 173 }, (_, index) => ({
  id: `asset-${index}`, name: index === 172 ? "Current December artwork" : `Event artwork ${index}`,
  url: `/public-objects/${index}.png`,
  categoryName: index % 2 ? "Photography" : "Event graphics",
  createdAt: "2026-11-30T12:00:00Z",
}));
afterEach(cleanup);

describe("shared campaign and event asset browser", () => {
  it("is the actual shared browser used by both campaign selection and the event adapter", () => {
    const campaign = readFileSync("client/src/pages/app/marketing/campaign-detail.tsx", "utf8");
    const event = readFileSync("client/src/components/marketing/ArtworkChoicePicker.tsx", "utf8");
    expect(campaign).toContain("<VisualAssetBrowser");
    expect(event).toContain("<VisualAssetBrowser");
    expect(event).not.toContain("grid-cols-");
  });

  it("pages a 173-image library instead of mounting an unbounded collapsed grid", () => {
    render(<VisualAssetBrowser options={library} onInspect={vi.fn()} />);
    expect(screen.getAllByRole("img")).toHaveLength(12);
    expect(screen.getByText("Page 1 of 15")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Previous" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.queryByAltText("Event artwork 0")).toBeNull();
    expect(screen.getByAltText("Event artwork 12")).toBeTruthy();
    expect(screen.getByText("Page 2 of 15")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByAltText("Event artwork 0")).toBeTruthy();
  });

  it("searches the entire library, not just the displayed page", () => {
    render(<VisualAssetBrowser options={library} onInspect={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "current december" } });
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByAltText("Current December artwork")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "asset-171" } });
    expect(screen.getByAltText("Event artwork 171")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "not an asset" } });
    expect(screen.queryAllByRole("img")).toHaveLength(0);
  });

  it("combines category filtering with search and returns to the first page", () => {
    render(<VisualAssetBrowser options={library} onInspect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Photography" } });
    expect(screen.getByText("Page 1 of 8")).toBeTruthy();
    expect(screen.getByAltText("Event artwork 1")).toBeTruthy();
    expect(screen.queryByAltText("Event artwork 0")).toBeNull();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "asset-171" } });
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByAltText("Event artwork 171")).toBeTruthy();
  });

  it("keeps campaign pins as the default and lets editors browse the full library", () => {
    render(<VisualAssetBrowser options={library} pinnedIds={new Set(["asset-172"])}
      pinnedScope onInspect={vi.fn()} selectedId="asset-172" />);
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByText("Current choice")).toBeTruthy();
    fireEvent.click(screen.getByTestId("button-picker-show-all-brand"));
    expect(screen.getAllByRole("img")).toHaveLength(12);
    fireEvent.click(screen.getByTestId("button-picker-show-all-brand"));
    expect(screen.getByAltText("Current December artwork")).toBeTruthy();
  });

  it("preserves the exact asset ID when inspecting identically named images", () => {
    const inspect = vi.fn();
    render(<VisualAssetBrowser options={library.slice(0, 2).map(a => ({ ...a, name: "Webinar" }))}
      onInspect={inspect} onItemClick={inspect} />);
    fireEvent.click(screen.getByTestId("visual-asset-item-asset-1"));
    expect(inspect).toHaveBeenCalledWith(expect.objectContaining({ id: "asset-1", url: "/public-objects/1.png" }));
  });

  it("requires explicit confirmation after inspection and does not select while browsing", () => {
    const choose = vi.fn();
    render(<VisualAssetBrowser options={library} selectAfterInspect onSelect={choose} />);
    fireEvent.click(screen.getByTestId("visual-asset-item-asset-1"));
    expect(choose).not.toHaveBeenCalled();
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByRole("img").getAttribute("src")).toBe("/public-objects/1.png");
    fireEvent.click(screen.getByRole("button", { name: /Use this image/i }));
    expect(choose).toHaveBeenCalledWith(expect.objectContaining({ id: "asset-1" }));
  });

  it("discards an inspected image when the source list changes", () => {
    const choose = vi.fn();
    const { rerender } = render(<VisualAssetBrowser options={library} selectAfterInspect onSelect={choose} />);
    fireEvent.click(screen.getByTestId("visual-asset-item-asset-1"));
    rerender(<VisualAssetBrowser options={library.filter(a => a.id !== "asset-1")} selectAfterInspect onSelect={choose} />);
    expect(screen.queryByRole("button", { name: /Use this image/i })).toBeNull();
    expect(choose).not.toHaveBeenCalled();
  });

  it("clamps pagination when a filtered library shrinks", () => {
    const { rerender } = render(<VisualAssetBrowser options={library} onInspect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    rerender(<VisualAssetBrowser options={library.slice(0, 1)} onInspect={vi.fn()} />);
    expect(screen.getByAltText("Event artwork 0")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });
});
