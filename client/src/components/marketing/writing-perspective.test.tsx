// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isRewriteRequestCurrent } from "./AIRewritePanel";
import { WritingPerspectiveSelect, useGenerationWritingPerspective } from "./writing-perspective";

function SelectionHarness({ resetKey = "asset-a" }: { resetKey?: string }) {
  const perspective = useGenerationWritingPerspective(resetKey);
  return (
    <div>
      <WritingPerspectiveSelect id="test-perspective" value={perspective.value} onChange={perspective.setValue} />
      <output data-testid="selection">{perspective.value}</output>
    </div>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem("orbit.activeTenantId", "workspace-a");
});
afterEach(cleanup);

describe("writing perspective controls", () => {
  it("offers an explicit inherit choice and resets a transient choice when workspace context changes", () => {
    const view = render(<SelectionHarness />);
    fireEvent.click(screen.getByRole("combobox", { name: "Writing perspective" }));
    fireEvent.click(screen.getByRole("option", { name: "First person (I / my)" }));
    expect(screen.getByTestId("selection").textContent).toBe("first_person_individual");

    view.rerender(<SelectionHarness resetKey="asset-b" />);
    expect(screen.getByTestId("selection").textContent).toBe("brand_default");
    view.rerender(<SelectionHarness resetKey="asset-a" />);
    expect(screen.getByTestId("selection").textContent).toBe("brand_default");
    fireEvent.click(screen.getByRole("combobox", { name: "Writing perspective" }));
    expect(screen.getByRole("option", { name: "Use brand default" })).toBeTruthy();

    act(() => {
      sessionStorage.setItem("orbit.activeTenantId", "workspace-b");
      window.dispatchEvent(new Event("orbit:tab-context"));
    });
    expect(screen.getByTestId("selection").textContent).toBe("brand_default");
  });

  it("rejects rewrite results for a different post or account in the same workspace", () => {
    const currentWorkspace = '["workspace-a",null]';
    expect(isRewriteRequestCurrent(currentWorkspace, "account-a:post-a:draft", currentWorkspace, "account-a:post-a:draft")).toBe(true);
    expect(isRewriteRequestCurrent(currentWorkspace, "account-a:post-a:draft", currentWorkspace, "account-a:post-b:draft")).toBe(false);
    expect(isRewriteRequestCurrent(currentWorkspace, "account-a:preview:draft", currentWorkspace, "account-b:preview:draft")).toBe(false);
    expect(isRewriteRequestCurrent(currentWorkspace, "account-a:preview:draft", '["workspace-b",null]', "account-a:preview:draft")).toBe(false);
  });
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { vi } from "vitest";
import { DraftWritingPerspectiveControl } from "./writing-perspective";

function DraftHarness({ draftId }: { draftId: string }) {
  const perspective = useGenerationWritingPerspective(draftId);
  return (
    <div>
      <DraftWritingPerspectiveControl kind="asset" draftId={draftId} id="draft" value={perspective.value} onChange={perspective.setValue} />
      <output data-testid="local">{perspective.value}</output>
    </div>
  );
}

describe("saved draft writing perspective", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("restores only the reopened draft's saved choice, saves explicitly and clears back to inheritance", async () => {
    const store: Record<string, string | null> = { "asset-a": "third_person", "asset-b": null };
    const calls: { method: string; url: string; body?: any }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const id = decodeURIComponent(url.split("/")[5]);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ method, url, body });
      if (method === "PUT") store[id] = body.writingPerspective;
      return new Response(JSON.stringify({ writingPerspective: store[id] }), { status: 200 });
    }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={queryClient}><DraftHarness draftId="asset-a" /></QueryClientProvider>);
    await screen.findByText("Third person (brand name)");
    expect(screen.getByTestId("local").textContent).toBe("brand_default");

    // Choosing a one-off value does not save it.
    fireEvent.click(screen.getByRole("combobox", { name: "Writing perspective" }));
    fireEvent.click(screen.getByRole("option", { name: "First person (we / our)" }));
    expect(calls.filter(c => c.method === "PUT")).toHaveLength(0);

    // Switching to another draft forgets the one-off and shows that draft's own state.
    view.rerender(<QueryClientProvider client={queryClient}><DraftHarness draftId="asset-b" /></QueryClientProvider>);
    await screen.findByText(/No saved choice for this draft/);
    expect(screen.getByTestId("local").textContent).toBe("brand_default");

    fireEvent.click(screen.getByRole("combobox", { name: "Writing perspective" }));
    fireEvent.click(screen.getByRole("option", { name: "First person (I / my)" }));
    fireEvent.click(screen.getByTestId("draft-save"));
    await screen.findByText("Saved for this draft");
    expect(calls.at(-1)).toMatchObject({ method: "PUT", body: { writingPerspective: "first_person_individual" } });
    expect(calls.at(-1)!.url).toContain("/api/marketing/drafts/asset/asset-b/");
    await waitFor(() => expect(screen.getByTestId("local").textContent).toBe("brand_default"));

    fireEvent.click(screen.getByTestId("draft-clear"));
    await screen.findByText(/inherits the defaults again/);
    expect(store["asset-b"]).toBeNull();
    expect(store["asset-a"]).toBe("third_person");
  });
});
