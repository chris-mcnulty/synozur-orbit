// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTabTenantId } from "@/lib/tabContext";
const m = vi.hoisted(() => ({
  api: vi.fn(), mutations: [] as any[], submitted: vi.fn(),
  row: {} as any, error: false,
}));
vi.mock("@/lib/queryClient", () => ({ apiRequest: m.api }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ data: [m.row], isError: m.error }),
  useMutation: (options: any) => {
    m.mutations.push(options);
    return { mutate: m.submitted, isPending: false, isSuccess: false, isError: false };
  },
}));
import ContactImportEvidence from "./ContactImportEvidence";
beforeEach(() => {
  sessionStorage.clear(); setTabTenantId("first");
  m.api.mockReset(); m.submitted.mockReset(); m.mutations = []; m.error = false;
  m.row = {
    id: "protection", subscription: "never_subscribed", evidence: { validationStatus: "catch-all" },
    holds: ["no_affirmative_permission", "catch-all"], activeHolds: ["no_affirmative_permission", "catch-all"],
    unsubscribed: false, createdAt: "2026-11-20T12:00:00Z",
    currentEmail: "person@example.test", canReview: true, reviews: [],
  };
});
afterEach(cleanup);
const open = () => fireEvent.click(screen.getByRole("button", { name: "Review imported hold" }));
describe("explicit imported hold review", () => {
  it("shows evidence read-only for non-admins", () => {
    m.row.canReview = false;
    render(<ContactImportEvidence contactId="contact" />);
    expect(screen.queryByRole("button", { name: "Review imported hold" })).toBeNull();
    expect(screen.getByText(/Only a domain or global admin/)).toBeTruthy();
  });
  it("requires reason, reference, fresh evidence and a specific hold", async () => {
    render(<ContactImportEvidence contactId="contact" />); open();
    const release = screen.getByRole("button", { name: "Record and release selected hold" }) as HTMLButtonElement;
    expect(release.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Review reason"), { target: { value: "Reviewed new permission evidence" } });
    fireEvent.change(screen.getByLabelText("Supporting evidence reference"), { target: { value: "Consent record 12345" } });
    fireEvent.change(screen.getByLabelText("How the evidence resolves this hold"), { target: { value: "Recipient provided new category-specific affirmative permission." } });
    fireEvent.change(screen.getByLabelText("Evidence collected at"), { target: { value: "2026-11-24T10:00" } });
    expect(release.disabled).toBe(false);
    fireEvent.click(release);
    expect(m.submitted).toHaveBeenCalledWith("release");
    await m.mutations.at(-1).mutationFn("release");
    expect(m.api).toHaveBeenCalledWith("POST", "/api/marketing-contacts/contact/import-protections/protection/reviews",
      expect.objectContaining({hold:"no_affirmative_permission",decision:"release",evidenceType:"affirmative_permission",expectedEmail:"person@example.test"}));
    fireEvent.change(screen.getByLabelText("Hold to review"), {target:{value:"catch-all"}});
    await m.mutations.at(-1).mutationFn("retain");
    expect(m.api.mock.calls.at(-1)?.[2]).toMatchObject({hold:"catch-all",decision:"retain",evidenceType:"delivery_risk_resolution"});
  });
  it("discards drafts on workspace and contact changes, and rejects queued old-workspace reviews", async () => {
    const view = render(<ContactImportEvidence contactId="contact" />); open();
    fireEvent.change(screen.getByLabelText("Review reason"), {target:{value:"Old workspace reason"}});
    const queued = m.mutations.at(-1);
    act(() => setTabTenantId("second"));
    expect(screen.queryByLabelText("Review reason")).toBeNull();
    await expect(queued.mutationFn("release")).rejects.toThrow("Workspace changed");
    expect(m.api).not.toHaveBeenCalled();
    open();
    expect((screen.getByLabelText("Review reason") as HTMLTextAreaElement).value).toBe("");
    view.rerender(<ContactImportEvidence contactId="another-contact" />);
    expect(screen.queryByLabelText("Review reason")).toBeNull();
  });
  it("shows permanent decisions with reviewer, reason and supporting evidence", () => {
    m.row.reviews = [{
      id:"review", hold:"catch-all", decision:"retain", reviewerId:"reviewer-123",
      reason:"Risk is still unresolved", evidenceType:"delivery_risk_resolution",
      evidenceReference:"Validation record 456", evidenceSummary:"This risk remains unresolved after manual investigation.",
      evidenceObservedAt:"2026-11-24T12:00:00Z", reviewedEmail:"person@example.test", createdAt:"2026-11-24T13:00:00Z",
    }];
    render(<ContactImportEvidence contactId="contact" />);
    expect(screen.getByText(/Immutable review history/)).toBeTruthy();
    expect(screen.getByText(/reviewer-123/)).toBeTruthy();
    expect(screen.getByText("Reason: Risk is still unresolved")).toBeTruthy();
    expect(screen.getByText("Reference: Validation record 456")).toBeTruthy();
    expect(screen.queryByRole("button", {name:/Delete|Edit/})).toBeNull();
  });
  it("does not suggest a contact is sendable when evidence fails to load", () => {
    m.error = true;
    render(<ContactImportEvidence contactId="contact" />);
    expect(screen.getByText(/Do not assume this contact is sendable/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
