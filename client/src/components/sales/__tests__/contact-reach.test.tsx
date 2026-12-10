// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MissingReachBadges, roleLine } from "../contact-reach";
import { DraftBatchPanel } from "../batch-drafting";

afterEach(cleanup);

describe("MissingReachBadges", () => {
  it("flags only the missing details for channels the campaign uses", () => {
    const { rerender } = render(<MissingReachBadges person={{ email: "", linkedinUrl: null }} channels={["email", "linkedin"]} />);
    expect(screen.getByText("No email")).toBeTruthy();
    expect(screen.getByText("No LinkedIn")).toBeTruthy();
    rerender(<MissingReachBadges person={{ email: null, linkedinUrl: null }} channels={["linkedin"]} />);
    expect(screen.queryByText("No email")).toBeNull();
    rerender(<MissingReachBadges person={{ email: "a@b.com", linkedinUrl: "https://www.linkedin.com/in/someone" }} channels={["email", "linkedin"]} />);
    expect(screen.queryByText("No email")).toBeNull();
    expect(screen.queryByText("No LinkedIn")).toBeNull();
  });

  it("builds a title and company line from what is known", () => {
    expect(roleLine({ title: "VP Sales", companyName: "Acme" })).toBe("VP Sales · Acme");
    expect(roleLine({ title: null, companyName: "Acme" })).toBe("Acme");
    expect(roleLine(undefined)).toBe("");
  });
});

describe("DraftBatchPanel", () => {
  it("shows title and company next to people in the run", () => {
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><DraftBatchPanel campaignId="c1" pendingCount={1} canEdit onReview={vi.fn()} onReviewContact={vi.fn()}
      people={new Map([["p1", { title: "CFO", companyName: "Acme" }]])}
      batch={{ id: "b1", campaignId: "c1", channel: "email", status: "done", createdAt: "", items: [{ prospectId: "p1", name: "Pat Lee", status: "drafted" }] }} /></QueryClientProvider>);
    expect(screen.getByText("Pat Lee")).toBeTruthy();
    expect(screen.getByText(/CFO · Acme/)).toBeTruthy();
  });
});
