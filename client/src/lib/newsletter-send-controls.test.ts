import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { selectedContactIdsSchema, testRecipientsSchema } from "@shared/audience-selection";
import { isCurrentDeliveryConfirmation } from "../pages/app/marketing/email-newsletters-core";
import { uniqueRecipientEmails } from "./email-recipients";

// Execute the actual button expressions without mounting the entire newsletter
// workspace and its unrelated network queries.
const source = readFileSync(new URL("../pages/app/marketing/email-newsletters.tsx", import.meta.url), "utf8");
const file = ts.createSourceFile("email-newsletters.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function sendButton(): ts.JsxOpeningElement {
  let button: ts.JsxOpeningElement | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(file) === "Button"
      && node.attributes.properties.some(p => ts.isJsxAttribute(p) && p.name.getText(file) === "onClick"
        && p.initializer?.getText(file).includes("selectedContactIdsSchema.safeParse"))) button = node;
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (!button) throw new Error("Campaign send button not found");
  return button;
}
function evaluate(attribute: string, context: Record<string, unknown>): any {
  const prop = sendButton().attributes.properties.find(
    p => ts.isJsxAttribute(p) && p.name.getText(file) === attribute,
  ) as ts.JsxAttribute;
  const expression = (prop.initializer as ts.JsxExpression).expression!;
  const js = ts.transpileModule(`const value = (${expression.getText(file)});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function(...Object.keys(context), `${js}\nreturn value;`)(...Object.values(context));
}

function setup(status = "approved") {
  const dispatch = vi.fn(async (_payload: unknown) => ({}));
  return {
    preparingSend: false,
    preparingSendRef: { current: false },
    preparingSendGenerationRef: { current: 0 },
    setPreparingSend: vi.fn(),
    sendResultRows: [],
    sendDialogEmail: { id: "email-1", subject: "Review", status },
    sendMode: "contacts",
    pickedRecipientIds: ["contact-1", "contact-2"],
    selectedContactIdsSchema, testRecipientsSchema, uniqueRecipientEmails,
    getTabContextSnapshot: () => "tenant-context",
    captureActionContext: () => "tenant-context",
    isActionContextCurrent: (context: string) => context === "tenant-context",
    getBulkSendFingerprint: () => "selection-fingerprint",
    isCurrentDeliveryConfirmation,
    bulkSendApprovedRef: { current: {
      emailId: "email-1", context: "tenant-context", mode: "contacts", fingerprint: "selection-fingerprint",
    } as null | { emailId: string; context: string; mode: string; fingerprint: string } },
    setBulkSendConfirmation: vi.fn(),
    toast: vi.fn(),
    sendScheduleAt: "",
    fetchJsonForContext: vi.fn(async (url: string) => url === "/api/marketing-segments" ? { id: "audience-1" } : { added: 2 }),
    queryClient: { invalidateQueries: vi.fn() },
    sendEmailMutation: { isPending: false, mutate: dispatch, mutateAsync: dispatch },
    importHubspotListMutation: { isPending: false },
    hasMailingAddress: true,
    sendTestRecipient: "",
    pickedTestContacts: [],
    pickedTestAddresses: [],
    sendListId: "",
    sendSegmentId: "",
    sendHubspotListId: "",
    sendTrackOpens: true,
    sendTrackClicks: true,
    sendExcludeActiveProspects: true,
    sendExcludeUnengaged: false,
    sendMarketingContactsOnly: false,
    sendSenderIdentityId: "",
    defaultSenderIdentity: undefined,
    sendSubscriptionTypeIds: [],
  };
}

describe("newsletter campaign send controls", () => {
  const mixedContacts = [
    { email: null }, { email: "" }, { email: "   " },
    { email: " One@Example.com " }, { email: "one@example.com" },
  ];

  it("submits only usable, normalized test recipients from mixed saved contacts", async () => {
    const context = { ...setup(), sendMode: "test", pickedTestContacts: mixedContacts, pickedTestAddresses: [" TWO@example.com ", "one@EXAMPLE.com"] };
    expect(evaluate("disabled", context)).toBe(false);
    await evaluate("onClick", context)();
    expect(context.sendEmailMutation.mutate).toHaveBeenCalledWith(expect.objectContaining({
      testRecipients: ["one@example.com", "two@example.com"],
    }));
    expect(context.fetchJsonForContext).not.toHaveBeenCalled();
    expect(context.toast).not.toHaveBeenCalled();
  });

  it.each([null, "", "   "])("rejects a test selection containing only %j emails", async email => {
    const context = { ...setup(), sendMode: "test", pickedTestContacts: [{ email }] };
    expect(evaluate("disabled", context)).toBe(true);
    await evaluate("onClick", context)();
    expect(context.sendEmailMutation.mutate).not.toHaveBeenCalled();
    expect(context.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Test recipients need attention" }));
  });

  it.each([10, 11])("enforces the test limit on %i unique addresses rather than contact rows", async count => {
    const emails = Array.from({ length: count }, (_, i) => `test${i}@example.com`);
    const context = {
      ...setup(), sendMode: "test", pickedTestAddresses: emails,
      pickedTestContacts: [{ email: " TEST0@example.com " }, { email: null }],
    };
    expect(evaluate("disabled", context)).toBe(count > 10);
    await evaluate("onClick", context)();
    if (count === 10) {
      expect(context.sendEmailMutation.mutate).toHaveBeenCalledWith(expect.objectContaining({ testRecipients: emails }));
    } else {
      expect(context.sendEmailMutation.mutate).not.toHaveBeenCalled();
    }
  });

  it("requires the shared confirmation before any audience preparation or delivery", async () => {
    const context = setup();
    context.bulkSendApprovedRef.current = null;
    await evaluate("onClick", context)();
    expect(context.setBulkSendConfirmation).toHaveBeenCalledWith({
      emailId: "email-1", context: "tenant-context", mode: "contacts", fingerprint: "selection-fingerprint",
    });
    expect(context.fetchJsonForContext).not.toHaveBeenCalled();
    expect(context.sendEmailMutation.mutateAsync).not.toHaveBeenCalled();
  });

  it("requires confirmation again if the selected audience changed", async () => {
    const context = setup();
    context.bulkSendApprovedRef.current!.fingerprint = "previous-audience";
    await evaluate("onClick", context)();
    expect(context.setBulkSendConfirmation).toHaveBeenCalledOnce();
    expect(context.fetchJsonForContext).not.toHaveBeenCalled();
    expect(context.sendEmailMutation.mutateAsync).not.toHaveBeenCalled();
  });

  it("parses the entire newsletter page without syntax errors", () => {
    const result = ts.transpileModule(source, {
      fileName: "email-newsletters.tsx",
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX },
      reportDiagnostics: true,
    });
    expect(result.diagnostics).toEqual([]);
  });

  it("saves selected contacts and submits the resulting campaign audience", async () => {
    const context = setup();
    await evaluate("onClick", context)();
    expect(context.toast).not.toHaveBeenCalled();
    expect(context.fetchJsonForContext).toHaveBeenCalledTimes(2);
    const memberRequest = context.fetchJsonForContext.mock.calls[1] as unknown as [string, { body: string }];
    expect(JSON.parse(memberRequest[1].body)).toEqual({ contactIds: ["contact-1", "contact-2"] });
    expect(context.sendEmailMutation.mutate).toHaveBeenCalledWith(expect.objectContaining({
      emailId: "email-1", segmentId: "audience-1",
    }));
  });

  it.each(["approved", "sent"])("allows campaign sending for %s emails", async status => {
    const context = setup(status);
    expect(evaluate("disabled", context)).toBe(false);
    await evaluate("onClick", context)();
    expect(context.sendEmailMutation.mutate).toHaveBeenCalledTimes(1);
  });

  it.each(["draft", "archived"])("keeps %s emails disabled", status => {
    expect(evaluate("disabled", setup(status))).toBe(true);
  });

  it("rejects oversized selected audiences before any persistence or sending", async () => {
    const context = { ...setup(), pickedRecipientIds: Array.from({ length: 501 }, (_, i) => `contact-${i}`) };
    await evaluate("onClick", context)();
    expect(context.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Selection limit" }));
    expect(context.fetchJsonForContext).not.toHaveBeenCalled();
    expect(context.sendEmailMutation.mutate).not.toHaveBeenCalled();
  });

  it("prevents duplicate sends while a selected audience is being prepared", async () => {
    const context = setup();
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    context.fetchJsonForContext.mockImplementation(async url => {
      if (url === "/api/marketing-segments") {
        await waiting;
        return { id: "audience-1" };
      }
      return { added: 2 };
    });
    const submit = evaluate("onClick", context);
    const first = submit();
    await submit();
    expect(context.fetchJsonForContext).toHaveBeenCalledTimes(1);
    expect(context.sendEmailMutation.mutateAsync).not.toHaveBeenCalled();
    release();
    await first;
    expect(context.fetchJsonForContext).toHaveBeenCalledTimes(2);
    expect(context.sendEmailMutation.mutateAsync).toHaveBeenCalledTimes(1);
    expect(context.preparingSendRef.current).toBe(false);
  });
});
