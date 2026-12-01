// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { sourcesHref } from "@/lib/sources";

vi.mock("@/components/layout/AppLayout", () => ({
  default: ({ children }: any) => <div>{children}</div>,
  NestedLayoutProvider: ({ children }: any) => <>{children}</>,
}));
vi.mock("@/pages/app/data-sources", () => ({ default: () => <div data-testid="view-sources" /> }));
vi.mock("@/pages/app/refresh-center", () => ({ default: () => <div data-testid="view-refresh" /> }));
import SourcesPage from "./sources";

beforeEach(() => window.history.replaceState(null, "", "/app/sources"));
afterEach(() => cleanup());

describe("Sources & Freshness", () => {
  it("builds canonical tab URLs", () => {
    expect(sourcesHref()).toBe("/app/sources");
    expect(sourcesHref("refresh")).toBe("/app/sources?tab=refresh");
  });

  it("opens Sources by default and mounts only the active tab", () => {
    render(<SourcesPage />);
    expect(screen.getByTestId("view-sources")).toBeTruthy();
    expect(screen.queryByTestId("view-refresh")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Sources & Freshness");
  });

  it("opens Refresh & jobs from ?tab=refresh (where /app/refresh-center redirects)", () => {
    window.history.replaceState(null, "", "/app/sources?tab=refresh");
    render(<SourcesPage />);
    expect(screen.getByTestId("view-refresh")).toBeTruthy();
    expect(screen.getByRole("tabpanel").getAttribute("data-testid")).toBe("sources-panel-refresh");
  });

  it("switches tabs through the URL", () => {
    render(<SourcesPage />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Refresh & jobs/ }));
    expect(screen.getByTestId("view-refresh")).toBeTruthy();
    expect(window.location.search).toBe("?tab=refresh");
  });
});
