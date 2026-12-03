import { strict as assert } from "node:assert";
import { describe, it } from "vitest";
import {
  buildComposePrompt,
  eventSessionsForSender,
  parseComposeResponse,
  enforceLength,
  purposeGuidance,
  CHANNEL_LIMITS,
} from "../outreach-composer-core";


describe("outreach-composer-core", () => {
  it("identifies only the sender's confirmed staff sessions without rewriting titles or co-speakers", () => {
    const sessions = [{ title: "Chris McNulty: AI breakout", url: "https://example.invalid/chris",
      speakers: [{ name: "  CHRIS   McNulty ", isStaff: true }, { name: "Alex Lee", isStaff: true },
        { name: "Chris McNulty", isStaff: false }, { name: "Chris", isStaff: true }] }];
    const result = eventSessionsForSender(sessions, "Chris McNulty");
    assert.deepEqual(result[0].speakers.map(speaker => speaker.isSender), [true, false, false, false]);
    assert.equal(result[0].title, sessions[0].title);
    assert.equal(result[0].url, sessions[0].url);
    assert.equal("isSender" in sessions[0].speakers[0], false);
    assert.ok(eventSessionsForSender(sessions)[0].speakers.every(speaker => !speaker.isSender));
    assert.ok(eventSessionsForSender(sessions, "Other Sender")[0].speakers.every(speaker => !speaker.isSender));
  });
  it.each(["email", "linkedin"] as const)("gives %s an explicit first-person sender identity rather than a third-person style instruction", channel => {
    const prompt = buildComposePrompt({
      channel, stepNumber: 1, purpose: "intro", prospect: { name: "Recipient" },
      sender: { name: "Chris McNulty", source: "signed_in_user" },
      voiceBlock: "Person: third", eventBlock: "Confirmed staff session with speaker isSender=true.",
    });
    assert.ok(prompt.includes('Sender: "Chris McNulty" (signed-in user)'));
    assert.ok(prompt.includes("use I/my"));
    assert.ok(prompt.includes("overrides generic third-person voice style"));
    assert.ok(prompt.includes("Do not turn other staff, co-speakers or recipients into the sender"));
  });
  it("email prompt asks for subject + body and includes dossier", () => {
    const p = buildComposePrompt({
      channel: "email",
      stepNumber: 1,
      purpose: "intro",
      prospect: { name: "Jane Doe", title: "CIO", companyName: "Acme PE" },
      dossier: "Jane runs IT for a mid-market PE firm.",
      salesGoal: "Book a discovery call",
      callToAction: "20-minute call",
    });
    assert.ok(p.includes("===SUBJECT==="));
    assert.ok(p.includes("===BODY==="));
    assert.ok(p.includes("Jane Doe"));
    assert.ok(p.includes("mid-market PE firm"));
    assert.ok(p.includes("Book a discovery call"));
  });

  it("linkedin prompt omits subject and uses the shorter limit", () => {
    const p = buildComposePrompt({
      channel: "linkedin",
      stepNumber: 2,
      purpose: "value",
      prospect: { name: "Sam" },
    });
    assert.equal(p.includes("===SUBJECT==="), false);
    assert.ok(p.includes("===BODY==="));
    assert.ok(p.includes(String(CHANNEL_LIMITS.linkedin.maxChars)));
  });

  it("resource is woven into the prompt when present", () => {
    const p = buildComposePrompt({
      channel: "email",
      stepNumber: 1,
      purpose: "invite",
      prospect: { name: "Jane" },
      resource: { label: "Seattle dinner details", resourceType: "event_details", url: "https://x.co/rsvp" },
    });
    assert.ok(p.includes("Seattle dinner details"));
    assert.ok(p.includes("https://x.co/rsvp"));
  });

  it("features a collateral-pack item, without its link in a connection request", () => {
    const collateral = { id: "i", label: null, injectAtStep: null, sortOrder: 0, keyPoints: ["Inference dominates AI cost."], title: "AI FinOps", link: "https://example.com/p", isExternal: false };
    const email = buildComposePrompt({ channel: "email", stepNumber: 1, purpose: "value", prospect: { name: "Jane" }, collateral });
    assert.ok(email.includes("## Collateral to feature"));
    assert.ok(email.includes("Link: https://example.com/p"));
    assert.ok(email.includes("- Inference dominates AI cost."));
    const connect = buildComposePrompt({ channel: "linkedin", linkedinFormat: "connect_request", stepNumber: 1, purpose: "intro", prospect: { name: "Jane" }, collateral });
    assert.ok(connect.includes("Mention it by name only"));
    assert.equal(connect.includes("https://example.com/p"), false);
  });

  it("parseComposeResponse splits subject/body for email", () => {
    const r = parseComposeResponse("===SUBJECT===\nQuick question\n===BODY===\nHi Jane — worth a call?", "email");
    assert.equal(r.subject, "Quick question");
    assert.equal(r.body, "Hi Jane — worth a call?");
  });

  it("parseComposeResponse forces null subject for linkedin", () => {
    const r = parseComposeResponse("===BODY===\nHey Sam, saw your post.", "linkedin");
    assert.equal(r.subject, null);
    assert.equal(r.body, "Hey Sam, saw your post.");
  });
  it("accepts a complete draft in a single text fence but never extracts it from commentary", () => {
    const draft = "===SUBJECT===\nCatch up\n===BODY===\nHi Alex, can we meet?";
    assert.equal(parseComposeResponse(`\`\`\`text\n${draft}\n\`\`\``, "email").body, "Hi Alex, can we meet?");
    assert.throws(() => parseComposeResponse(`Here is my explanation.\n${draft}`, "email"));
  });
  it("treats a recipient question without the required envelope as a format error, not missing facts", () => {
    assert.throws(() => parseComposeResponse("Hi Alex, can we meet?", "email"), (error: any) => {
      assert.equal(error.code, "OUTREACH_INVALID_DRAFT");
      assert.deepEqual(error.questions, []);
      assert.ok(!error.message.includes("Add any missing facts"));
      return true;
    });
  });

  it("rejects unformatted text rather than saving it as a recipient email", () => {
    assert.throws(() => parseComposeResponse("Just a plain draft.", "email"));
  });

  it.each([
    "I can't draft this. Could you confirm the event date?",
    "===SUBJECT===\nDraft\n===BODY===\nI cannot write this email. What is the event date?",
    "===NEEDS_INPUT===\nPlease clarify:\n1. What is the event date?\n2. Who is the sender?",
    "===REFUSED===\nI cannot help with this request.",
    "===SUBJECT===\nDraft\n===BODY===\nI cannot help draft this email.",
    "===SUBJECT===\nDraft\n===BODY===\nI can't assist with writing that message for you.",
    "===SUBJECT===\nDraft\n===BODY===\nI'm unable to help you create the outreach you asked for.",
    "===SUBJECT===\nOnly a subject",
    "===SUBJECT===\n\n===BODY===\nHi Jane",
    "===BODY===\n",
    "",
  ])("rejects assistant/non-draft output: %s", (text) => {
    assert.throws(() => parseComposeResponse(text, "email"));
  });

  it("returns operator questions without any recipient draft", () => {
    try {
      parseComposeResponse("===NEEDS_INPUT===\n1. What is the event date?\n2. Who is the sender?", "email");
      assert.fail("Expected operator-only outcome");
    } catch (err: any) {
      assert.equal(err.code, "OUTREACH_NEEDS_INPUT");
      assert.deepEqual(err.questions, ["What is the event date?", "Who is the sender?"]);
    }
  });

  it("does not mistake a real recipient question or scheduling decline for a refusal", () => {
    const text = "===SUBJECT===\nTuesday\n===BODY===\nHi Jane, I can't make Tuesday. Would Thursday work?";
    assert.equal(parseComposeResponse(text, "email").body, "Hi Jane, I can't make Tuesday. Would Thursday work?");
  });

  it.each([
    "Hi Dana, I can't help but notice your team rolled out Copilot to 4,000 seats.",
    "Most partners promise adoption, but we can't provide value if nobody uses the licenses.",
    "We won't create another dashboard for your team to ignore.",
    "I'm not able to make the dinner, but I'd love to catch up after.",
    "I can't help with the migration itself, but my colleague Sam runs those.",
    "I won't write a long email, so here's the short version.",
    "I can't help but write this down: your Q3 launch was remarkable.",
  ])("does not mistake ordinary sales phrasing for a refusal: %s", (body) => {
    assert.equal(parseComposeResponse(`===SUBJECT===\nQuick note\n===BODY===\n${body}`, "email").body, body);
  });

  it("does not display rejected draft sections or recipient questions as operator clarification", () => {
    try {
      parseComposeResponse("===SUBJECT===\nIncomplete\n===BODY===\nI cannot draft this email. Would Tuesday work?", "email");
      assert.fail("Expected invalid draft outcome");
    } catch (err: any) {
      assert.equal(err.code, "OUTREACH_INVALID_DRAFT");
      assert.ok(!err.message.includes("===SUBJECT==="));
      assert.ok(!err.message.includes("Would Tuesday work?"));
      assert.deepEqual(err.questions, []);
    }
  });

  it("includes sender answers separately from recipient copy and offers operator-only outcomes", () => {
    const prompt = buildComposePrompt({
      channel: "email", stepNumber: 1, purpose: "invite", prospect: { name: "Jane" },
      additionalContext: "The event is November 18.",
    });
    assert.ok(prompt.includes("Sender clarification"));
    assert.ok(prompt.includes("November 18"));
    assert.ok(prompt.includes("===NEEDS_INPUT==="));
    assert.ok(prompt.includes("===REFUSED==="));
  });

  it("adapts a seller's base message as quoted source text, keeping its ask and filling placeholders", () => {
    const baseMessage = { subject: "Quick idea for {{company}}", body: "Hi [First name], our workshop is on May 4: https://example.invalid/w", guidance: "Mention their role" };
    const email = buildComposePrompt({ channel: "email", stepNumber: 1, purpose: "intro", prospect: { name: "Jane", title: "CIO" }, baseMessage });
    assert.ok(email.includes("Seller's base message"));
    assert.ok(email.includes("Add no claims, offers, figures, links or meeting asks it doesn't contain"));
    assert.ok(email.includes("Remove a placeholder you can't fill rather than guessing"));
    assert.ok(email.includes(JSON.stringify("Mention their role")));
    assert.ok(email.includes(JSON.stringify({ subject: baseMessage.subject, body: baseMessage.body })));
    const linkedin = buildComposePrompt({ channel: "linkedin", linkedinFormat: "direct_message", stepNumber: 1, purpose: "intro", prospect: { name: "Jane" }, baseMessage });
    assert.ok(linkedin.includes(JSON.stringify({ body: baseMessage.body })));
    assert.ok(!linkedin.includes("Keep the base subject"));
    assert.ok(!buildComposePrompt({ channel: "email", stepNumber: 1, purpose: "intro", prospect: { name: "Jane" } }).includes("Seller's base message"));
  });

  it("prioritizes supplied relationship facts without inventing vendor credentials or blocking exploratory asks", () => {
    const prompt = buildComposePrompt({
      channel: "email", stepNumber: 1, purpose: "intro",
      prospect: { name: "Example Contact", companyName: "Example Reseller" },
      dossier: "Partnership, Microsoft certification and Copilot practice unconfirmed.",
      additionalContext: "This is our key contact and an active reseller. Ask about any Microsoft work they are doing.",
    });
    for (const rule of [
      "Missing public evidence is not contrary evidence",
      "Do not ask the sender to reconfirm facts they already supplied",
      "An exploratory ask is not an assertion",
      "does not establish a Microsoft certification",
      "ask the RECIPIENT",
      "Do not assume event attendance",
      "never override opt-outs",
      "Recipient-facing discovery questions ARE valid draft content",
    ]) assert.ok(prompt.includes(rule), rule);
    assert.ok(prompt.includes("This is our key contact and an active reseller"));
    assert.ok(prompt.includes("Microsoft certification and Copilot practice unconfirmed"));
  });

  it("accepts a discovery question in a recipient draft without turning it into operator clarification", () => {
    const draft = parseComposeResponse("===SUBJECT===\nMicrosoft work\n===BODY===\nHi Alex,\nCould we catch up on any Microsoft work your team is doing and where we might collaborate?\nThanks,\nSam", "email");
    assert.ok(draft.body.includes("any Microsoft work"));
  });

  it("enforceLength trims linkedin body to the cap on a word boundary", () => {
    const long = "word ".repeat(300); // 1500 chars
    const out = enforceLength(long, "linkedin");
    assert.ok(out.length <= CHANNEL_LIMITS.linkedin.maxChars + 1);
    assert.ok(out.endsWith("…"));
  });

  it("enforceLength leaves short bodies untouched", () => {
    assert.equal(enforceLength("short", "email"), "short");
  });

  it("purposeGuidance returns intro guidance for unknown purpose", () => {
    assert.equal(purposeGuidance("mystery"), purposeGuidance("intro"));
  });

});
