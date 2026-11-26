// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTabContextSnapshot } from "@/lib/tabContext";
import { RegenerateSelectedSummaries } from "./RegenerateSelectedSummaries";

const mocks = vi.hoisted(() => ({ toast: vi.fn(), invalidate: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: mocks.invalidate }) }));
const request = vi.fn();
const response = (body: unknown, ok = true) => ({ ok, json: async () => body });
const select = () => ({
  assetIds: ["asset-on-page", "asset-other-page"],
  selectionContext: getTabContextSnapshot(),
});
const open = () => fireEvent.click(screen.getByTestId("button-regenerate-selected-summaries"));
const confirm = () => fireEvent.click(screen.getByRole("button", { name: "Regenerate summaries" }));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  sessionStorage.setItem("orbit.activeTenantId", "tenant-a");
  sessionStorage.setItem("orbit.activeMarketId", "market-a");
  vi.stubGlobal("fetch", request);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("selected AI summary regeneration", () => {
  it("cancels without generating or overwriting anything", () => {
    render(<RegenerateSelectedSummaries {...select()} />);
    open();
    expect(screen.getByRole("alertdialog").textContent).toContain("2 selected assets");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(request).not.toHaveBeenCalled();
  });

  it("queues exactly the confirmed cross-page IDs and reports the actual queued count", async () => {
    request.mockResolvedValue(response({ queued: 2 }));
    render(<RegenerateSelectedSummaries {...select()} />);
    open();
    confirm();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(request).toHaveBeenCalledOnce();
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ assetIds: ["asset-on-page", "asset-other-page"] });
    expect(mocks.toast.mock.calls[0][0].description).toContain("2 selected assets queued");
    expect(mocks.invalidate).toHaveBeenCalled();
  });

  it("rejects selection changes after confirmation opens", async () => {
    const props = select();
    const view = render(<RegenerateSelectedSummaries {...props} />);
    open();
    view.rerender(<RegenerateSelectedSummaries {...props} assetIds={["another-asset"]} />);
    confirm();
    expect(request).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Selection changed" }));
  });

  it("closes stale confirmation on a workspace switch", () => {
    render(<RegenerateSelectedSummaries {...select()} />);
    open();
    act(() => {
      sessionStorage.setItem("orbit.activeMarketId", "market-b");
      window.dispatchEvent(new Event("orbit:tab-context"));
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect((screen.getByTestId("button-regenerate-selected-summaries") as HTMLButtonElement).disabled).toBe(true);
  });

  it("prevents duplicate requests and discards an old-workspace response", async () => {
    let release!: (value: unknown) => void;
    request.mockReturnValue(new Promise(resolve => { release = resolve; }));
    render(<RegenerateSelectedSummaries {...select()} />);
    open();
    const submit = screen.getByRole("button", { name: "Regenerate summaries" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(request).toHaveBeenCalledOnce();
    await act(async () => {
      sessionStorage.setItem("orbit.activeMarketId", "market-b");
      window.dispatchEvent(new Event("orbit:tab-context"));
      release(response({ queued: 2 }));
    });
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it("keeps a failed request retryable and does not report success", async () => {
    request.mockResolvedValue(response({ error: "AI limit reached" }, false));
    render(<RegenerateSelectedSummaries {...select()} />);
    open();
    confirm();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Summaries not queued", description: "AI limit reached",
    })));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });
});
