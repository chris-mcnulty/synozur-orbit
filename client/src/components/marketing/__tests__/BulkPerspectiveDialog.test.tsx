// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

let activeContext = "workspace-a";
let epoch = 0;
const listeners = new Set<() => void>();
vi.mock("@/lib/tabContext", () => ({
  getTabContextSnapshot: () => activeContext,
  getTabContextEpoch: () => epoch,
  getTabContextHeaders: () => ({ "X-Active-Tenant-Id": activeContext }),
  subscribeTabContext: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: any) => <div>{children}</div>,
  DialogContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  DialogDescription: ({ children }: any) => <p>{children}</p>,
  DialogFooter: ({ children }: any) => <div>{children}</div>,
  DialogHeader: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h2>{children}</h2>,
}));
vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({ checked, onCheckedChange, ...props }: any) => <input type="checkbox" checked={checked} onChange={event => onCheckedChange(event.target.checked)} {...props} />,
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: any) => <div>{children}</div>,
  SelectTrigger: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ children, value }: any) => <option value={value}>{children}</option>,
  SelectValue: () => null,
}));

import BulkPerspectiveDialog, { type BulkPerspectivePost } from "../BulkPerspectiveDialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  activeContext = "workspace-a";
  epoch = 0;
  listeners.clear();
});

const posts: BulkPerspectivePost[] = [
  { id: "draft-a", status: "draft", content: "A", platform: "linkedin" },
  { id: "draft-b", status: "draft", content: "B", platform: "instagram" },
  { id: "published", status: "published", content: "C", platform: "x", publishedAt: "today" },
];
const previewResponse = (id: string, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => status === 200 ? { id, before: `before ${id}`, after: `after ${id}`, token: `token-${id}`, platform: "social" } : { error: "Could not preview." },
});
function mount(onApplied = vi.fn()) {
  render(<BulkPerspectiveDialog campaignId="campaign-1" selectedIds={["draft-a", "draft-b", "published"]} posts={posts} open onOpenChange={vi.fn()} onApplied={onApplied} />);
  return onApplied;
}

describe("BulkPerspectiveDialog", () => {
  it("previews and applies 100 drafts with one batch confirmation", async () => {
    const hundred = Array.from({ length: 100 }, (_, index) => ({
      id: `batch-${index}`, status: "draft", content: `Original ${index}`, platform: "facebook",
    }));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url: any) => {
      const id = String(url).split("/")[3];
      return String(url).endsWith("perspective-preview")
        ? previewResponse(id) as any
        : { ok: true, status: 200, json: async () => ({ id, status: "applied" }) } as any;
    });
    const onApplied = vi.fn();
    render(<BulkPerspectiveDialog campaignId="campaign-1" selectedIds={hundred.map(p => p.id)}
      posts={hundred} open onOpenChange={vi.fn()} onApplied={onApplied} />);
    await act(async () => { fireEvent.click(screen.getByTestId("bulk-perspective-preview")); });
    expect(screen.getByText("Preview progress: 100 of 100")).toBeTruthy();
    expect(screen.getByTestId("bulk-perspective-apply").textContent).toContain("Apply 100 selected drafts");
    await act(async () => { fireEvent.click(screen.getByTestId("bulk-perspective-apply")); });
    expect(onApplied).toHaveBeenCalledWith(100);
    expect(fetchMock).toHaveBeenCalledTimes(200);
    expect(screen.getByRole("status").textContent).toContain("100 drafts applied");
    expect(screen.queryByTestId("bulk-perspective-apply")).toBeNull();
  });

  it("stops queued preview requests when the dialog unmounts", async () => {
    let finish!: (result: Response) => void;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => { finish = resolve as (result: Response) => void; }));
    const view = render(<BulkPerspectiveDialog campaignId="campaign-1" selectedIds={["draft-a", "draft-b"]}
      posts={posts} open onOpenChange={vi.fn()} onApplied={vi.fn()} />);
    fireEvent.click(screen.getByTestId("bulk-perspective-preview"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => { finish(previewResponse("draft-a") as any); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports progress while processing previews sequentially and makes all results reviewable", async () => {
    let callCount = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => previewResponse(++callCount === 1 ? "draft-a" : "draft-b") as any);
    mount();
    expect(screen.getByTestId("bulk-perspective-dialog").textContent).toContain("2 eligible of 3 selected");
    fireEvent.click(screen.getByTestId("bulk-perspective-preview"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[0][0]).toContain("draft-a/perspective-preview");
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({ "X-Active-Tenant-Id": "workspace-a" });
    expect(await screen.findByText("after draft-a")).toBeTruthy();
    expect(screen.getByText("after draft-b")).toBeTruthy();
    expect(screen.getByText("Preview progress: 2 of 2")).toBeTruthy();
  });

  it("applies only checked successful previews and keeps applied results visible", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url: any) => {
      const id = String(url).includes("draft-a") ? "draft-a" : "draft-b";
      return String(url).endsWith("perspective-preview")
        ? previewResponse(id) as any
        : { ok: true, status: 200, json: async () => ({ id, status: "applied" }) } as any;
    });
    const onApplied = mount();
    fireEvent.click(screen.getByTestId("bulk-perspective-preview"));
    await screen.findByText("after draft-b");
    fireEvent.click(screen.getByTestId("perspective-select-draft-b"));
    fireEvent.click(screen.getByTestId("bulk-perspective-apply"));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("perspective-apply"))).toHaveLength(1));
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("draft-a/perspective-apply");
    expect(onApplied).toHaveBeenCalledWith(1);
    expect(screen.getByText("after draft-a")).toBeTruthy();
    expect(screen.getByTestId("bulk-perspective-dialog").textContent).toContain("1 draft applied");
    expect(screen.queryByTestId("bulk-perspective-apply")).toBeNull();
  });

  it("shows a row failure and retries only that row without regenerating a successful preview", async () => {
    let failedOnce = false;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url: any) => {
      const id = String(url).includes("draft-a") ? "draft-a" : "draft-b";
      if (id === "draft-a" && !failedOnce) { failedOnce = true; return previewResponse(id, 500) as any; }
      return previewResponse(id) as any;
    });
    mount();
    fireEvent.click(screen.getByTestId("bulk-perspective-preview"));
    expect(await screen.findByText("Could not preview.")).toBeTruthy();
    await screen.findByText("after draft-b");
    fireEvent.click(screen.getByTestId("bulk-perspective-retry"));
    await screen.findByText("after draft-a");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[2][0])).toContain("draft-a/perspective-preview");
    expect(screen.getByText("after draft-b")).toBeTruthy();
  });

  it("cancels queued previews on workspace switch and never submits them with the new context", async () => {
    let finish!: (result: Response) => void;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(resolve => { finish = resolve as (result: Response) => void; }));
    mount();
    fireEvent.click(screen.getByTestId("bulk-perspective-preview"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    activeContext = "workspace-b";
    epoch++;
    listeners.forEach(listener => listener());
    finish(previewResponse("draft-a") as any);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Workspace changed"));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({ "X-Active-Tenant-Id": "workspace-a" });
  });
});
