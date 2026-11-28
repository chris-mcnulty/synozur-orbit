// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: any) => <div>{children}</div>,
  DialogContent: ({ children }: any) => <div>{children}</div>,
  DialogDescription: ({ children }: any) => <p>{children}</p>,
  DialogFooter: ({ children }: any) => <div>{children}</div>,
  DialogHeader: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h2>{children}</h2>,
}));
vi.mock("@/components/ui/switch", () => ({
  Switch: ({ checked, onCheckedChange, ...props }: any) => <input type="checkbox" checked={checked}
    onChange={e => onCheckedChange(e.target.checked)} {...props} />,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { RotationScheduleDialog } from "../RotationScheduleDialog";

const preview = {
  fingerprint: "reviewed", missing: 2, protectedCount: 0, timeZone: "America/Los_Angeles",
  rows: [{ slotId: "s", postId: "p", previousDate: "2026-11-27", date: "2027-03-15", scheduledAt: "2027-03-15T16:30:00.000Z" }],
};
afterEach(cleanup);
function mount(expired = true) {
  const send = vi.fn(async (path: string, _body: unknown) => path === "/schedule-preview" ? preview : { scheduledCount: 1 });
  const onClose = vi.fn();
  const onScheduled = vi.fn(async () => {});
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
    <RotationScheduleDialog
      plan={{ postingTime: "09:30", timeZone: "America/Los_Angeles", days: [{ scheduledAt: expired ? "2020-01-01T00:00:00Z" : "2099-01-01T00:00:00Z" }] }}
      slots={[{ id: "s", assetId: "a", socialAccountId: "ig" }]}
      assets={[{ id: "a", title: "Artwork" }]} accounts={[{ id: "ig", platform: "instagram", accountName: "Cascadia" }]}
      send={send} onClose={onClose} onScheduled={onScheduled}
    />
  </QueryClientProvider>);
  return { send, onClose, onScheduled };
}
describe("rotation schedule review", () => {
  it("requires a replacement date for expired plans and explicit preview before applying", async () => {
    const io = mount();
    expect(screen.queryByRole("button", { name: /Apply dates/ })).toBeNull();
    expect((screen.getByRole("button", { name: "Preview dates" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("First posting date"), { target: { value: "2027-03-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview dates" }));
    await screen.findByRole("button", { name: "Apply dates to 1 posts" });
    expect(io.send).toHaveBeenCalledWith("/schedule-preview", {
      startDate: "2027-03-15", postingTime: "09:30", timeZone: "America/Los_Angeles",
    });
    expect(screen.getByText(/2 failed \/ missing slots/)).toBeTruthy();
    expect(screen.getByText("Artwork")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply dates to 1 posts" }));
    await waitFor(() => expect(io.onScheduled).toHaveBeenCalledOnce());
    expect(io.send).toHaveBeenCalledWith("/schedule", {
      startDate: "2027-03-15", postingTime: "09:30", timeZone: "America/Los_Angeles", fingerprint: "reviewed",
    });
    expect(io.onClose).toHaveBeenCalledOnce();
  });
  it("discards a preview if the user changes a scheduling input", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("First posting date"), { target: { value: "2027-03-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview dates" }));
    await screen.findByRole("button", { name: /Apply dates/ });
    fireEvent.change(screen.getByLabelText("Posting time"), { target: { value: "10:30" } });
    expect(screen.queryByRole("button", { name: /Apply dates/ })).toBeNull();
  });
  it("can keep future planned dates without replacing the plan", async () => {
    const io = mount(false);
    expect(screen.queryByLabelText("First posting date")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Preview dates" }));
    await screen.findByRole("button", { name: /Apply dates/ });
    expect(io.send).toHaveBeenCalledWith("/schedule-preview", {});
  });
  it("shows a stale-preview error and requires another review", async () => {
    const io = mount(false);
    fireEvent.click(screen.getByRole("button", { name: "Preview dates" }));
    await screen.findByRole("button", { name: /Apply dates/ });
    io.send.mockRejectedValueOnce(new Error("The rotation changed after preview. Review the dates again before applying."));
    fireEvent.click(screen.getByRole("button", { name: /Apply dates/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("changed after preview");
    expect(screen.queryByRole("button", { name: /Apply dates/ })).toBeNull();
    expect(io.onScheduled).not.toHaveBeenCalled();
    expect(io.onClose).not.toHaveBeenCalled();
  });
});
