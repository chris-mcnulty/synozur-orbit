// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BulkDeliveryConfirmationDialog, NewsletterApprovalDialog } from "./newsletter-action-dialogs";

describe("newsletter action confirmations", () => {
  it("approval confirmation is explicit and does not invoke delivery", () => {
    const approve = vi.fn();
    const send = vi.fn();
    render(
      <>
        <NewsletterApprovalDialog
          open
          subject="Quarterly signals"
          onOpenChange={() => {}}
          onConfirm={approve}
        />
        <button type="button" onClick={send}>Send</button>
      </>,
    );

    expect(screen.getByText(/This does not send it/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(approve).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("canceling bulk delivery confirmation performs no send or audience write", () => {
    const confirmSend = vi.fn();
    const writeAudience = vi.fn();
    render(
      <>
        <BulkDeliveryConfirmationDialog
          open
          description="Deliver to the selected audience?"
          onOpenChange={() => {}}
          onConfirm={confirmSend}
        />
        <button type="button" onClick={writeAudience}>Save audience</button>
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirmSend).not.toHaveBeenCalled();
    expect(writeAudience).not.toHaveBeenCalled();
  });
});
