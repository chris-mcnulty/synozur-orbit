// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const io = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: io.toast }) }));
vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({ checked, onCheckedChange, ...props }: any) => <input type="checkbox" checked={checked}
    onChange={event => onCheckedChange(event.target.checked)} {...props} />,
}));
// Preserve dialog visibility for interaction tests without browser layout APIs.
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: any) => <div>{children}</div>,
  DialogHeader: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h2>{children}</h2>,
}));
import { EventArtworkScope, EventPostArtworkRepair, orderEventArtwork, type EventArtwork } from "./EventArtworkScope";
import { ArtworkChoicePicker } from "./ArtworkChoicePicker";

const image = (id: string, extra: Partial<EventArtwork> = {}): EventArtwork => ({
  id, name: "Webinar", role: "anchor", source: "uploaded", status: "active",
  fileUrl: `/public-objects/${id}.png`, contextToken: `context-${id}`, createdAt: "2026-11-01", ...extra,
});
beforeEach(() => {
  vi.clearAllMocks();
  io.fetch.mockResolvedValue({ ok: true, json: async () => ({ updated: 1 }) });
  vi.stubGlobal("fetch", io.fetch);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("event artwork selection and inspection", () => {
  it("does not assume legacy choices, distinguishes repeated names and saves only the chosen image", async () => {
    const saved = vi.fn();
    const props = { conferenceId: "event", images: [image("october"), image("december9")], selectedImageIds: null, onSaved: saved };
    const { rerender } = render(<EventArtworkScope {...props} mode="generate" />);
    expect(screen.getByText(/No selection is saved yet/)).toBeTruthy();
    expect(screen.getAllByRole("checkbox").every(input => !(input as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Use Webinar (december9)" }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(JSON.parse(io.fetch.mock.calls[0][1].body)).toEqual({ selectedImageIds: ["december9"] });
    // Display and Generate follow the same refreshed server scope.
    rerender(<EventArtworkScope {...props} selectedImageIds={["december9"]} mode="generate" />);
    expect((screen.getByRole("checkbox", { name: "Use Webinar (december9)" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Use Webinar (october)" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/Ready: the selected rendered previews/)).toBeTruthy();
    expect(screen.getAllByAltText("Webinar").every(img => img.className.includes("object-contain"))).toBe(true);
  });

  it("opens the exact enlarged preview without selecting or mutating it", () => {
    render(<EventArtworkScope conferenceId="event" images={[image("old"), image("current")]} selectedImageIds={["current"]} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Inspect Event anchor current" }));
    expect(within(screen.getByRole("dialog")).getByRole("img").getAttribute("src")).toBe("/public-objects/current.png");
    expect(io.fetch).not.toHaveBeenCalled();
  });

  it("shows current event facts and sends exact evidence only after explicit visual confirmation", async () => {
    render(<EventArtworkScope conferenceId="event" images={[image("current", { reviewRequired: true })]}
      context={{ eventName: "Getting AI Right", startDate: "2026-12-09T10:00:00Z", website: "https://example.org/register" }}
      selectedImageIds={["current"]} onSaved={vi.fn()} mode="generate" />);
    expect(screen.getByText(/Generation is blocked/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review artwork" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("Getting AI Right")).toBeTruthy();
    expect(dialog.getByText(/Dec 9, 2026/)).toBeTruthy();
    expect(io.fetch).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "I checked the printed details" }));
    await waitFor(() => expect(io.fetch).toHaveBeenCalledOnce());
    expect(io.fetch.mock.calls[0][0]).toBe("/api/conference-images/current/review-artwork");
    expect(JSON.parse(io.fetch.mock.calls[0][1].body)).toEqual({ fileUrl: "/public-objects/current.png", contextToken: "context-current" });
  });

  it("keeps failed or unrendered images visible with repair action and blocks readiness", () => {
    const repair = vi.fn();
    render(<EventArtworkScope conferenceId="event" images={[image("unrendered", { fileUrl: null, renderDirty: true })]}
      selectedImageIds={["unrendered"]} onSaved={vi.fn()} mode="generate" onOpenGraphics={repair} />);
    expect(screen.getByText(/Generation is blocked/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Graphics" }));
    expect(repair).toHaveBeenCalledWith(expect.objectContaining({ id: "unrendered" }));
    expect(screen.queryByText("Reviewed for current event details")).toBeNull();
  });

  it("sorts same-date anchors with the same ID tie-breaker as generation", () => {
    expect(orderEventArtwork([image("z"), image("a")]).map(item => item.id)).toEqual(["a", "z"]);
  });
});

describe("Visual Asset choice picker", () => {
  it("requires enlarged inspection before applying one of several same-name assets", () => {
    const select = vi.fn();
    render(<ArtworkChoicePicker label="Visual Assets" selectedId="old" onSelect={select} options={[
      { id: "old", name: "Webinar", url: "/public-objects/old.png" },
      { id: "corrected", name: "Webinar", url: "/public-objects/dec9.png" },
    ]} />);
    fireEvent.click(screen.getByRole("button", { name: /Visual Assets/ }));
    expect(screen.getByText("Current choice")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Webinar.*corrected/ }));
    expect(select).not.toHaveBeenCalled();
    expect(within(screen.getByRole("dialog")).getByRole("img").getAttribute("src")).toBe("/public-objects/dec9.png");
    fireEvent.click(screen.getByRole("button", { name: "Use this image" }));
    expect(select).toHaveBeenCalledWith("corrected");
  });
});

describe("reviewed draft artwork repair", () => {
  it("shows only eligible drafts and submits the exact reviewed replacement and post IDs", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const onRepaired = vi.fn();
    render(<EventPostArtworkRepair conferenceId="event" images={[image("dec9")]} onRepaired={onRepaired} posts={[
      { id: "draft", content: "Original copy", platform: "linkedin", status: "draft" },
      { id: "scheduled", content: "Do not change", platform: "linkedin", status: "approved", scheduledDate: "2026-12-01" },
      { id: "exported", content: "Do not change", platform: "linkedin", status: "exported" },
      { id: "claimed", content: "Do not change", platform: "linkedin", status: "draft", publishClaimToken: "claim" },
    ]} />);
    fireEvent.click(screen.getByRole("button", { name: "Repair artwork on existing drafts" }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.queryByText("scheduled")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Webinar.*dec9/ }));
    fireEvent.click(screen.getByRole("button", { name: "Enlarge selected replacement" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Replace artwork on 1 selected post" }));
    await waitFor(() => expect(onRepaired).toHaveBeenCalledOnce());
    expect(JSON.parse(io.fetch.mock.calls[0][1].body)).toEqual({
      postIds: ["draft"], imageId: "dec9", fileUrl: "/public-objects/dec9.png", contextToken: "context-dec9",
    });
    expect(io.fetch.mock.calls[0][0]).toBe("/api/conferences/event/replace-post-artwork");
  });
});
