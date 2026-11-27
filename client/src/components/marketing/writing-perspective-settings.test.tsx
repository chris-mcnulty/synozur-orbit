// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WritingPerspectiveSettingsCard, type WritingPerspectiveSettings } from "./writing-perspective";

const response = (body: unknown, ok = true) => ({ ok, json: async () => body });
const workspace = () => sessionStorage.getItem("orbit.activeTenantId");
const settings = (brandName: string, canEdit = true, writingPerspective: WritingPerspectiveSettings["writingPerspective"] = null) => ({
  brandName, canEdit, writingPerspective,
});
const switchWorkspace = (id: string) => {
  sessionStorage.setItem("orbit.activeTenantId", id);
  window.dispatchEvent(new Event("orbit:tab-context"));
};

let queryClient: QueryClient;
function renderCard() {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <WritingPerspectiveSettingsCard />
    </QueryClientProvider>,
  );
}
function selectPerspective(label: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Writing perspective" }));
  fireEvent.click(screen.getByRole("option", { name: label }));
}

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem("orbit.activeTenantId", "workspace-a");
});
afterEach(() => {
  cleanup();
  queryClient?.clear();
  vi.unstubAllGlobals();
});

describe("workspace writing perspective settings", () => {
  it("saves a selected default and reports success", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(settings("Studio A")))
      .mockResolvedValueOnce(response(settings("Studio A", true, "first_person_company")));
    vi.stubGlobal("fetch", fetchMock);
    renderCard();
    await screen.findByText("Studio A");
    selectPerspective("First person (we / our)");
    fireEvent.click(screen.getByRole("button", { name: "Save default" }));
    await screen.findByRole("status");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/marketing/writing-perspective");
    expect(fetchMock.mock.calls[1][1].method).toBe("PUT");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ writingPerspective: "first_person_company" });
  });

  it("clears the shared default with null", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(settings("Studio A", true, "first_person_individual")))
      .mockResolvedValueOnce(response(settings("Studio A")));
    vi.stubGlobal("fetch", fetchMock);
    renderCard();
    await screen.findByText("Studio A");
    selectPerspective("No shared default (keep existing guidance)");
    fireEvent.click(screen.getByRole("button", { name: "Save default" }));
    await screen.findByRole("status");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ writingPerspective: null });
    expect(screen.getByText("No explicit shared default. Existing guidance remains in effect.")).toBeTruthy();
  });

  it("keeps the control read-only when the active user cannot edit", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(settings("Studio A", false)));
    vi.stubGlobal("fetch", fetchMock);
    renderCard();
    const trigger = await screen.findByRole("combobox", { name: "Writing perspective" });
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save default" })).toBeNull();
    expect(screen.getByText("Only workspace admins can change this default.")).toBeTruthy();
  });

  it("shows the initial GET error and retries successfully", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: "offline" }, false))
      .mockResolvedValueOnce(response(settings("Studio A")));
    vi.stubGlobal("fetch", fetchMock);
    renderCard();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Studio A");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps a failed PUT retryable", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(settings("Studio A")))
      .mockResolvedValueOnce(response({ error: "temporarily unavailable" }, false))
      .mockResolvedValueOnce(response(settings("Studio A", true, "third_person")));
    vi.stubGlobal("fetch", fetchMock);
    renderCard();
    await screen.findByText("Studio A");
    selectPerspective("Third person (brand name)");
    fireEvent.click(screen.getByRole("button", { name: "Save default" }));
    await screen.findByText("temporarily unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Save default" }));
    await screen.findByRole("status");
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "PUT")).toHaveLength(2);
  });

  it("does not send a queued save after the active workspace changes", async () => {
    const fetchMock = vi.fn().mockImplementation((_url, init) => {
      if (init?.method === "PUT") return Promise.resolve(response(settings("Studio A", true, "third_person")));
      return Promise.resolve(response(settings(workspace() === "workspace-b" ? "Studio B" : "Studio A")));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderCard();
    await screen.findByText("Studio A");
    selectPerspective("Third person (brand name)");
    const oldSaveButton = screen.getByRole("button", { name: "Save default" });
    act(() => {
      switchWorkspace("workspace-b");
      fireEvent.click(oldSaveButton);
    });
    await screen.findByText("Studio B");
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "PUT")).toHaveLength(0);
  });

  it("discards a save response from the previous workspace", async () => {
    let resolvePut!: (value: unknown) => void;
    const fetchMock = vi.fn().mockImplementation((url, init) => {
      if (init?.method === "PUT") return new Promise((resolve) => { resolvePut = resolve; });
      return Promise.resolve(response(settings(workspace() === "workspace-b" ? "Studio B" : "Studio A")));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderCard();
    await screen.findByText("Studio A");
    selectPerspective("First person (I / my)");
    fireEvent.click(screen.getByRole("button", { name: "Save default" }));
    await waitFor(() => expect(resolvePut).toBeTypeOf("function"));
    act(() => switchWorkspace("workspace-b"));
    await screen.findByText("Studio B");
    await act(async () => {
      resolvePut(response(settings("Studio A", true, "first_person_individual")));
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Studio B")).toBeTruthy();
  });
});
