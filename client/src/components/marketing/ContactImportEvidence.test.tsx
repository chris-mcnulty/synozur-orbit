// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTabContextSnapshot, setTabTenantId } from "@/lib/tabContext";
import type { ContactImportEvidenceRow } from "@shared/contact-import-review";
const m = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/queryClient", () => ({ apiRequest: m.api }));
import ContactImportEvidence from "./ContactImportEvidence";

let row: ContactImportEvidenceRow;
let client: QueryClient;
let fetchMock: ReturnType<typeof vi.fn>;
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json" },
});
const success = (remainingBlockers: unknown = []) => response({ok:true, decision:"release", remainingBlockers});
const localDate = (time: number) => {
  const date = new Date(time);
  return new Date(time - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
};
beforeEach(() => {
  sessionStorage.clear();
  setTabTenantId("first");
  client = new QueryClient({defaultOptions:{
    queries:{retry:false, gcTime:0}, mutations:{retry:false},
  }});
  row = {
    id:"protection", subscription:"never_subscribed", evidence:{validationStatus:"catch-all"},
    holds:["no_affirmative_permission","catch-all"], activeHolds:["no_affirmative_permission","catch-all"],
    unsubscribed:false, createdAt:new Date(Date.now()-2*86400000).toISOString(),
    currentEmail:"person@example.test", canReview:true, reviews:[],
    remainingBlockers:["Existing email permission needs confirmation","Address verification needed: catch-all domain"],
  };
  fetchMock = vi.fn(async () => response([row]));
  vi.stubGlobal("fetch", fetchMock);
  m.api.mockReset().mockImplementation(async () => success());
});
afterEach(() => {cleanup(); client.clear(); vi.unstubAllGlobals();});
async function show(contactId = "contact") {
  const view = render(<QueryClientProvider client={client}><ContactImportEvidence contactId={contactId} /></QueryClientProvider>);
  await screen.findByText("Imported contact status");
  return view;
}
async function openCorrection() {
  await show();
  fireEvent.click(screen.getByRole("button", {name:"Correct imported email permission"}));
}
function confirm() {
  fireEvent.click(screen.getByRole("checkbox", {name:/I confirm this person already gave permission/}));
}
function submit() {
  fireEvent.click(screen.getByRole("button", {name:"Confirm existing permission"}));
}
function openAdvanced() {
  fireEvent.click(screen.getByText("More import details and review history"));
  fireEvent.click(screen.getByRole("button", {name:"Review imported hold"}));
}
function fillEvidence() {
  fireEvent.change(screen.getByLabelText("Review reason"), {target:{value:"Reviewed new permission evidence"}});
  fireEvent.change(screen.getByLabelText("Supporting evidence reference"), {target:{value:"Consent record 12345"}});
  fireEvent.change(screen.getByLabelText("How the evidence resolves this hold"), {target:{value:"Recipient provided new category-specific affirmative permission."}});
  fireEvent.change(screen.getByLabelText("Evidence collected at"), {target:{value:localDate(Date.now()-3600000)}});
}

describe("known mailbox confirmation", () => {
  async function openMailbox() {
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Confirm known mailbox" }));
  }
  function confirmMailbox() {
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm person@example.test is a known, working mailbox/ }));
  }
  const submitMailbox = () => fireEvent.click(screen.getByRole("button", { name: "Confirm mailbox and clear catch-all hold" }));
  it("needs one explicit checkbox and no evidence document or historical date", async () => {
    await openMailbox();
    expect((screen.getByRole("button", { name: "Confirm mailbox and clear catch-all hold" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByLabelText("Supporting evidence reference")).toBeNull();
    expect(screen.queryByLabelText("Evidence collected at")).toBeNull();
    confirmMailbox();
    fireEvent.change(screen.getByLabelText("Note (optional)"), { target: { value: " My mailbox " } });
    submitMailbox();
    await screen.findByText("Catch-all hold cleared");
    expect(m.api).toHaveBeenCalledExactlyOnceWith("POST",
      "/api/marketing-contacts/contact/import-protections/protection/reviews",
      { mode: "confirm_known_mailbox", expectedEmail: "person@example.test", confirmed: true, note: "My mailbox" });
    expect(screen.getByRole("button", { name: "Correct imported email permission" })).toBeTruthy();
  });
  it.each(["unsubscribe", "non-admin", "no catch-all"])("does not offer simplified release for %s", async scenario => {
    if (scenario === "unsubscribe") row.unsubscribed = true;
    if (scenario === "non-admin") row.canReview = false;
    if (scenario === "no catch-all") row.activeHolds = ["no_affirmative_permission"];
    await show();
    expect(screen.queryByRole("button", { name: "Confirm known mailbox" })).toBeNull();
  });
  it("preserves errors and requires an explicit retry", async () => {
    m.api.mockRejectedValueOnce(new Error("Contact email changed. Reload evidence before reviewing."));
    await openMailbox(); confirmMailbox(); submitMailbox();
    expect((await screen.findByRole("alert")).textContent).toContain("Contact email changed");
    expect(screen.queryByText("Catch-all hold cleared")).toBeNull();
  });
  it("discards an unsubmitted confirmation on a workspace change", async () => {
    await openMailbox(); confirmMailbox();
    await act(async () => { submitMailbox(); setTabTenantId("second"); });
    await screen.findByText("Imported contact status");
    expect(m.api).not.toHaveBeenCalled();
    expect(screen.queryByText("Catch-all hold cleared")).toBeNull();
    expect(screen.queryByLabelText("Note (optional)")).toBeNull();
  });
  it("prevents duplicate mailbox confirmations while the first request is pending", async () => {
    let finish!: (value: Response) => void;
    m.api.mockImplementation(() => new Promise<Response>(resolve => { finish = resolve; }));
    await openMailbox(); confirmMailbox();
    const button = screen.getByRole("button", { name: "Confirm mailbox and clear catch-all hold" });
    fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(m.api).toHaveBeenCalledTimes(1));
    await act(async () => finish(success()));
    await screen.findByText("Catch-all hold cleared");
  });
});

describe("simple administrator permission correction", () => {
  it("uses one checkbox, an optional note and a clear action without legacy evidence fields", async () => {
    await openCorrection();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByLabelText("Note (optional)")).toBeTruthy();
    expect(screen.queryByLabelText("Review reason")).toBeNull();
    expect(screen.queryByLabelText("Supporting evidence reference")).toBeNull();
    expect(screen.queryByLabelText("Existing permission dated")).toBeNull();
    expect(screen.queryByLabelText("Permission review basis")).toBeNull();
    expect((screen.getByRole("button", {name:"Confirm existing permission"}) as HTMLButtonElement).disabled).toBe(true);
    confirm();
    expect((screen.getByRole("button", {name:"Confirm existing permission"}) as HTMLButtonElement).disabled).toBe(false);
    submit();
    await screen.findByText("Permission hold cleared");
    expect(m.api).toHaveBeenCalledExactlyOnceWith("POST",
      "/api/marketing-contacts/contact/import-protections/protection/reviews",
      {mode:"confirm_existing_permission",expectedEmail:"person@example.test",confirmed:true});
    expect(screen.getByText("No other local restrictions found.")).toBeTruthy();
    expect(screen.queryByRole("button", {name:"Correct imported email permission"})).toBeNull();
    expect(screen.getByText(/Eligibility is checked again when sending. No email was sent/)).toBeTruthy();
  });
  it("accepts short optional notes without minimum lengths", async () => {
    await openCorrection(); confirm();
    fireEvent.change(screen.getByLabelText("Note (optional)"), {target:{value:" CFM "}});
    submit();
    await screen.findByText("Permission hold cleared");
    expect(m.api.mock.calls[0][2]).toMatchObject({note:"CFM"});
    expect(m.api.mock.calls[0][2]).not.toHaveProperty("evidenceObservedAt");
    expect(m.api.mock.calls[0][2]).not.toHaveProperty("evidenceReference");
  });
  it("resets confirmation and note when cancelled and reopened", async () => {
    await openCorrection(); confirm();
    fireEvent.change(screen.getByLabelText("Note (optional)"), {target:{value:"Draft note"}});
    fireEvent.click(screen.getByRole("button", {name:"Cancel"}));
    fireEvent.click(screen.getByRole("button", {name:"Correct imported email permission"}));
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("Note (optional)") as HTMLTextAreaElement).value).toBe("");
    expect(m.api).not.toHaveBeenCalled();
  });
  it("shows specific remaining restrictions after confirmation", async () => {
    m.api.mockImplementation(async () => success(["A previous bounce blocks sending","Unsubscribed from marketing email"]));
    await openCorrection(); confirm(); submit();
    await screen.findByText("Permission hold cleared");
    expect(screen.getByText("A previous bounce blocks sending")).toBeTruthy();
    expect(screen.getByText("Unsubscribed from marketing email")).toBeTruthy();
    expect(screen.queryByText("No other local restrictions found.")).toBeNull();
  });
  it.each([undefined, [{code:"invalid"}]])("never treats missing or malformed restriction status as send readiness: %j", async blockers => {
    m.api.mockImplementation(async () => blockers === undefined
      ? response({ok:true,decision:"release"}) : success(blockers));
    await openCorrection(); confirm(); submit();
    await screen.findByText("Permission hold cleared");
    expect(screen.getByText(/Other restriction status could not be confirmed/)).toBeTruthy();
    expect(screen.queryByText("No other local restrictions found.")).toBeNull();
  });
  it("shows server errors and lets an administrator retry", async () => {
    m.api.mockRejectedValueOnce(new Error("Contact email changed. Reload evidence before reviewing."));
    await openCorrection(); confirm(); submit();
    expect(await screen.findByRole("alert")).toHaveProperty("textContent","Contact email changed. Reload evidence before reviewing.");
    expect(screen.queryByText("Permission hold cleared")).toBeNull();
    await waitFor(() => expect((screen.getByRole("button", {name:"Confirm existing permission"}) as HTMLButtonElement).disabled).toBe(false));
    submit();
    await screen.findByText("Permission hold cleared");
    expect(m.api).toHaveBeenCalledTimes(2);
  });
  it.each([
    () => response({error:"Only admins may confirm"},403),
    () => response({ok:false,decision:"release"}),
    () => new Response("not-json",{status:200}),
  ])("does not report a failed or unconfirmed response as cleared", async makeResponse => {
    m.api.mockImplementation(async () => makeResponse());
    await openCorrection(); confirm(); submit();
    await screen.findByRole("alert");
    expect(screen.queryByText("Permission hold cleared")).toBeNull();
  });
  it("prevents double submission while a confirmation is pending", async () => {
    let finish!: (res: Response) => void;
    m.api.mockImplementation(() => new Promise<Response>(resolve => {finish=resolve;}));
    await openCorrection(); confirm(); submit();
    fireEvent.click(screen.getByRole("button", {name:/^(Confirm existing permission|Confirming…)$/}));
    await waitFor(() => expect(m.api).toHaveBeenCalledTimes(1));
    await act(async () => finish(success()));
    await screen.findByText("Permission hold cleared");
  });
  it("discards drafts and rejects a queued submission on a workspace switch", async () => {
    await openCorrection(); confirm();
    await act(async () => {
      submit();
      setTabTenantId("second");
    });
    await screen.findByText("Imported contact status");
    expect(screen.queryByLabelText("Note (optional)")).toBeNull();
    expect(screen.queryByText("Permission hold cleared")).toBeNull();
    expect(m.api).not.toHaveBeenCalled();
  });
  it("discards confirmation on an email change and ignores the old pending result", async () => {
    let finish!: (res: Response) => void;
    m.api.mockImplementation(() => new Promise<Response>(resolve => {finish=resolve;}));
    await openCorrection(); confirm(); submit();
    await waitFor(() => expect(m.api).toHaveBeenCalledTimes(1));
    row = {...row,currentEmail:"changed@example.test"};
    await act(async () => {
      client.setQueryData(["/api/marketing-contacts","contact","import-protections",getTabContextSnapshot()],[row]);
    });
    await waitFor(() => expect(screen.queryByLabelText("Note (optional)")).toBeNull());
    await act(async () => finish(success()));
    expect(screen.queryByText("Permission hold cleared")).toBeNull();
    fireEvent.click(screen.getByRole("button", {name:"Correct imported email permission"}));
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });
  it("discards drafts when switching contacts", async () => {
    const view = await show();
    fireEvent.click(screen.getByRole("button", {name:"Correct imported email permission"}));
    confirm();
    view.rerender(<QueryClientProvider client={client}><ContactImportEvidence contactId="another" /></QueryClientProvider>);
    await screen.findByText("Imported contact status");
    expect(screen.queryByLabelText("Note (optional)")).toBeNull();
    expect(m.api).not.toHaveBeenCalled();
  });
  it.each(["unsubscribed","unknown","subscribed"])("does not offer a source correction for %s", async subscription => {
    row.subscription=subscription;
    await show();
    expect(screen.queryByRole("button", {name:"Correct imported email permission"})).toBeNull();
  });
  it("does not offer a correction for imported unsubscribe evidence", async () => {
    row.unsubscribed=true;
    await show();
    expect(screen.queryByRole("button", {name:"Correct imported email permission"})).toBeNull();
    expect(screen.getByText(/has an unsubscribe on record/)).toBeTruthy();
  });
  it("keeps the correction read-only for non-admins", async () => {
    row.canReview=false;
    await show();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/A domain or global admin can review/)).toBeTruthy();
  });
  it("shows current local restrictions in plain language after reopening the contact", async () => {
    row.activeHolds=[]; row.remainingBlockers=["Unsubscribed from marketing email"];
    await show();
    expect(screen.getByText("Unsubscribed from marketing email")).toBeTruthy();
    expect(screen.queryByText("No other local restrictions found.")).toBeNull();
  });
  it("keeps notes and administrator attribution visible in permanent history", async () => {
    row.activeHolds=[]; row.remainingBlockers=[];
    row.reviews=[{
      id:"review",hold:"no_affirmative_permission",decision:"release",reviewerId:"admin",
      reason:"Administrator confirmed existing permission. Note: CFM",evidenceType:"affirmative_permission",
      evidenceReference:"Administrator confirmation by admin",evidenceSummary:"Administrator attestation.",
      evidenceObservedAt:new Date().toISOString(),reviewedEmail:row.currentEmail,
      createdAt:new Date().toISOString(),permissionBasis:"wix_admin_confirmation",
    }];
    await show();
    fireEvent.click(screen.getByText("More import details and review history"));
    fireEvent.click(screen.getByText("Immutable review history (1)"));
    expect(screen.getByText(/Administrator confirmed existing permission ·/)).toBeTruthy();
    expect(screen.getByText(/Reason \/ note:.*CFM/)).toBeTruthy();
    expect(screen.getByText(/Reviewer: admin/)).toBeTruthy();
    expect(screen.queryByText(/Evidence: affirmative permission/)).toBeNull();
  });
  it("never assumes send eligibility when evidence cannot load", async () => {
    fetchMock.mockRejectedValue(new Error("Unavailable"));
    render(<QueryClientProvider client={client}><ContactImportEvidence contactId="contact" /></QueryClientProvider>);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent",
      "Import protection status could not be confirmed. Do not assume this contact is ready to email.");
    expect(screen.queryByRole("button",{name:"Confirm existing permission"})).toBeNull();
  });
});

describe("advanced review for independent delivery risks or new consent", () => {
  it("preserves evidence review and explains its requirements", async () => {
    await show(); openAdvanced();
    const release = screen.getByRole("button",{name:"Record and release selected hold"}) as HTMLButtonElement;
    expect(release.disabled).toBe(true);
    expect(screen.getAllByText("At least 10 characters.")).toHaveLength(2);
    expect(screen.getByText("At least 20 characters.")).toBeTruthy();
    fillEvidence();
    expect(release.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Hold to review"),{target:{value:"catch-all"}});
    fireEvent.change(screen.getByLabelText("Evidence collected at"),{target:{value:localDate(Date.now()-3600000)}});
    fireEvent.click(release);
    await waitFor(() => expect(m.api).toHaveBeenCalledWith("POST",
      "/api/marketing-contacts/contact/import-protections/protection/reviews",
      expect.objectContaining({hold:"catch-all",decision:"release",evidenceType:"delivery_risk_resolution",permissionBasis:"new_permission"})));
  });
  it.each([-40*86400000,86400000,-3*86400000])("disables release for evidence outside the allowed date window %j", async offset => {
    await show(); openAdvanced(); fillEvidence();
    fireEvent.change(screen.getByLabelText("Evidence collected at"),{target:{value:localDate(Date.now()+offset)}});
    expect((screen.getByRole("button",{name:"Record and release selected hold"}) as HTMLButtonElement).disabled).toBe(true);
    expect(m.api).not.toHaveBeenCalled();
  });
});
