// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WritingPerspectiveSelect, useBrandDefaultLabel } from "../writing-perspective";

function Harness({ social = false }: { social?: boolean }) {
  const label = useBrandDefaultLabel(social);
  return <WritingPerspectiveSelect id="gen" social={social} value="brand_default" onChange={() => {}} defaultLabel={label} />;
}
function mount(social = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Harness social={social} /></QueryClientProvider>);
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ writingPerspective: "first_person_company", brandName: "Acme", canEdit: false }) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("generators show which voice they'll use", () => {
  it("names the brand default and links to Brand & Voice in a new tab", async () => {
    mount();
    // The picker's visible value names the default it stands for.
    await waitFor(() => expect(screen.getByTestId("gen-select").textContent).toBe("Use brand default (First person (we / our))"));
    const link = screen.getByTestId("gen-source-link");
    expect(link.getAttribute("href")).toBe("/app/marketing/brand-voice");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("points social generators at account voices", async () => {
    mount(true);
    await waitFor(() => expect(screen.getByTestId("gen-select").textContent).toBe("Use account or brand default (brand: First person (we / our))"));
    expect(screen.getByTestId("gen-source-link").getAttribute("href")).toBe("/app/marketing/brand-voice?tab=accounts");
  });
});
