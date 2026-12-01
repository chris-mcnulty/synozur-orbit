// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { scheduleHref } from "@/lib/schedule";

vi.mock("@/components/layout/AppLayout", () => ({
  default: ({ children }: any) => <div>{children}</div>,
  NestedLayoutProvider: ({ children }: any) => <>{children}</>,
}));
vi.mock("@/components/UpgradePrompt", () => ({ PageFeatureGate: ({ children }: any) => <>{children}</> }));
vi.mock("@/pages/app/marketing/marketing-calendar", () => ({ default: () => <div data-testid="view-calendar" /> }));
vi.mock("@/pages/app/marketing/pipeline", () => ({ default: () => <div data-testid="view-board" /> }));
vi.mock("@/pages/app/marketing/calendar", () => ({ default: () => <div data-testid="view-social" /> }));
vi.mock("@/pages/app/marketing/queue", () => ({ default: () => <div data-testid="view-queue" /> }));
vi.mock("@/pages/app/marketing/editorial-calendar", () => ({ default: () => <div data-testid="view-briefs" /> }));
import SchedulePage from "../schedule";

const query = () => new URLSearchParams(window.location.search);

beforeEach(() => window.history.replaceState(null, "", "/app/marketing/schedule"));
afterEach(() => cleanup());

describe("scheduleHref", () => {
  it("builds canonical view URLs, omitting the default view and empty params", () => {
    expect(scheduleHref()).toBe("/app/marketing/schedule");
    expect(scheduleHref("calendar", { campaignId: "c1" })).toBe("/app/marketing/schedule?campaignId=c1");
    expect(scheduleHref("queue", { postId: "p 1", campaignId: null, date: "" })).toBe("/app/marketing/schedule?view=queue&postId=p+1");
  });
});

describe("Schedule page", () => {
  it("opens the Calendar view by default and mounts only the active view", () => {
    render(<SchedulePage />);
    expect(screen.getByTestId("view-calendar")).toBeTruthy();
    expect(screen.queryByTestId("view-board")).toBeNull();
    expect(screen.getByRole("tab", { name: /Calendar/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("opens Calendar for the old Content Calendar's own ?view=backlog, leaving it in place", () => {
    window.history.replaceState(null, "", "/app/marketing/schedule?view=backlog");
    render(<SchedulePage />);
    expect(screen.getByTestId("view-calendar")).toBeTruthy();
    expect(window.location.search).toBe("?view=backlog");
  });

  it("opens the view named in ?view= (old URLs redirect here with it)", () => {
    window.history.replaceState(null, "", "/app/marketing/schedule?view=briefs&brief=b1");
    render(<SchedulePage />);
    expect(screen.getByTestId("view-briefs")).toBeTruthy();
    expect(screen.getByRole("tabpanel").getAttribute("data-testid")).toBe("schedule-panel-briefs");
  });

  it("keeps the campaign filter but drops item links when switching views", () => {
    window.history.replaceState(null, "", "/app/marketing/schedule?view=social&campaignId=c1&post=p9&date=2026-07-03");
    render(<SchedulePage />);
    expect(screen.getByTestId("view-social")).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Board/ }));
    expect(screen.getByTestId("view-board")).toBeTruthy();
    expect(window.location.pathname).toBe("/app/marketing/schedule");
    expect(query().get("view")).toBe("board");
    expect(query().get("campaignId")).toBe("c1");
    expect(query().has("post")).toBe(false);
    expect(query().has("date")).toBe(false);
  });
});
