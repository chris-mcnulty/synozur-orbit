// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ApolloRevealPreview as Preview } from "@shared/apollo-reveal";
import ApolloRevealPreview, { apolloPreviewPlacement } from "../apollo-reveal-preview";
import { apiRequest } from "@/lib/queryClient";
vi.mock("@/lib/queryClient", () => ({ apiRequest: vi.fn() }));
const request = vi.mocked(apiRequest);
const candidate = { candidate: { name: "Alice Chen", title: "Director", companyName: "Acme", email: null, linkedinUrl: null, geography: null, industry: null, segment: null, sourceUrl: null, source: "apollo" as const }, scored: { score: 80, qualified: true, disqualified: false } };
function preview(id = "person-1"): Preview {
  return { id, displayName: `Alice ${id} C***n`, title: "Director", companyName: "Acme", companyDomain: "acme.com", token: `token-${id}`, expiresAt: new Date(Date.now() + 1_800_000).toISOString() };
}
function mount(previews: Preview[] = [preview()], broadenedLabel?: string) {
  const onRevealed = vi.fn(), onBusyChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><ApolloRevealPreview campaignId="campaign" previews={previews} onRevealed={onRevealed} onBusyChange={onBusyChange} broadenedLabel={broadenedLabel} /></QueryClientProvider>);
  return { onRevealed, onBusyChange };
}
beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(Response.json({ candidates: [candidate], outcomes: [{ previewId: "person-1", status: "revealed", message: "Revealed" }], attemptedCount: 1 }));
});
afterEach(cleanup);
describe("explicit paid Apollo reveal review", () => {
  it("starts unselected and never calls Apollo from preview, selection or first review", () => {
    mount();
    expect((screen.getByRole("checkbox") as HTMLInputElement).getAttribute("data-state")).toBe("unchecked");
    expect((screen.getByRole("button", { name: "Review paid reveal" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Review paid reveal" }));
    expect(screen.getByText(/may use up to 1 Apollo credits/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm paid reveal" })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });
  it("reveals only confirmed tokens and returns candidates for separate import review", async () => {
    const { onRevealed, onBusyChange } = mount();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Review paid reveal" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm paid reveal" }));
    await waitFor(() => expect(onRevealed).toHaveBeenCalledWith([candidate]));
    expect(request).toHaveBeenCalledExactlyOnceWith("POST", "/api/sales-outreach/campaigns/campaign/discover/reveal", { tokens: ["token-person-1"], confirmCredits: true });
    expect(onBusyChange).toHaveBeenCalledWith(true);
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
  });
  it("lets the user go back without spending credits", () => {
    mount(); fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Review paid reveal" }));
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect(screen.queryByRole("button", { name: "Confirm paid reveal" })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
  it("blocks expired previews and a selection larger than ten", () => {
    mount([ { ...preview("expired"), expiresAt: new Date(Date.now() - 1).toISOString() }, ...Array.from({ length: 11 }, (_, i) => preview(String(i))) ]);
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes[0].disabled).toBe(true);
    for (const box of boxes.slice(1, 11)) fireEvent.click(box);
    expect(boxes[11].disabled).toBe(true);
    expect(screen.getByText("10 selected · up to 10 Apollo credits")).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });
  it("shows partial failures while retaining successes for import review", async () => {
    request.mockResolvedValueOnce(Response.json({ candidates: [candidate], attemptedCount: 2, outcomes: [
      { previewId: "person-1", status: "revealed", message: "Revealed" },
      { previewId: "person-2", status: "failed", message: "Credits may have been used; no retry." },
    ] }));
    const { onRevealed } = mount([preview(), preview("person-2")]);
    screen.getAllByRole("checkbox").forEach(box => fireEvent.click(box));
    fireEvent.click(screen.getByRole("button", { name: "Review paid reveal" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm paid reveal" }));
    expect(await screen.findByText(/Credits may have been used/)).toBeTruthy();
    expect(onRevealed).toHaveBeenCalledWith([candidate]);
  });
  it("does not retry an uncertain paid request and locks attempted previews", async () => {
    request.mockRejectedValueOnce(new Error("Network disconnected"));
    const { onRevealed } = mount();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Review paid reveal" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm paid reveal" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
    expect(onRevealed).not.toHaveBeenCalled();
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
  });
  it("labels broadened previews at the top and never calls them matches", () => {
    mount([preview()], "company-size filter removed");
    const label = screen.getByTestId("apollo-preview-broadened-label");
    expect(label.textContent).toContain("Broadened search, not exact matches.");
    expect(label.textContent).toContain("company-size filter removed");
    expect(screen.queryByText(/masked matches/)).toBeNull();
  });
  it("shows no broadening label for exact-filter previews", () => {
    mount();
    expect(screen.queryByTestId("apollo-preview-broadened-label")).toBeNull();
    expect(screen.getByText(/masked matches/)).toBeTruthy();
  });
  it("keeps broadened previews in one place and preserves reveal state when revealed people join an empty list", async () => {
    expect(apolloPreviewPlacement("broadened")).toBe("below");
    expect(apolloPreviewPlacement("exact")).toBe("above");
    expect(apolloPreviewPlacement(undefined)).toBe("above");
    // Mirrors the discovery dialog: candidates table, previews placed by scope.
    function Dialog() {
      const [rows, setRows] = React.useState<string[]>([]);
      const section = <ApolloRevealPreview key="generation-1" campaignId="campaign" previews={[preview()]} broadenedLabel="company-size filter removed"
        onRevealed={(revealed) => setRows(current => [...current, ...revealed.map(r => r.candidate.name)])} />;
      const placement = apolloPreviewPlacement("broadened");
      return <>{placement === "above" && section}<ul>{rows.map(name => <li key={name}>{name}</li>)}</ul>{placement === "below" && section}</>;
    }
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><Dialog /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Review paid reveal" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm paid reveal" }));
    expect(await screen.findByText("Alice Chen")).toBeTruthy();
    expect(screen.getByTestId("apollo-reveal-outcomes")).toBeTruthy();
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
