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
