/** Operator-only outcomes must never become recipient-facing outreach touches. */
export type OutreachComposeCode = "OUTREACH_NEEDS_INPUT" | "OUTREACH_REFUSED" | "OUTREACH_INVALID_DRAFT";

export class OutreachComposeError extends Error {
  constructor(
    public readonly code: OutreachComposeCode,
    message: string,
    public readonly questions: string[] = [],
  ) {
    super(message);
    this.name = "OutreachComposeError";
  }
}

// Assistant refusals and drafting notes, phrased the way a model talks to the
// operator. Deliberately narrow: ordinary sales copy such as "I can't help but
// notice", "we can't provide value if…", "we won't create another dashboard" or
// "I'm not able to make Tuesday" is recipient-facing and must not match.
const refusingSelf = String.raw`\bI\s+(?:can(?:not|'t)|am\s+unable\s+to|won't|will\s+not)`;
const draftingNoun = String.raw`(?:\w+\s+){0,3}?(?:email|message|draft|outreach|note|content)\b`;
const assistantMeta = [
  // "I can't help with that.", "I cannot assist with this request", "I can't help you write…",
  // "I cannot help draft this email" (a scoped object, so "I can't help but notice" stays copy).
  new RegExp(`${refusingSelf}\\s+(?:help|assist)\\s+(?:with\\s+(?:this|that)(?:\\s+(?:request|task|one))?\\s*(?:[.!]|$)|with\\s+(?:this|that|your|such\\s+an?)\\s+request\\b|you\\s+(?:write|draft|compose|create|with\\s+(?:this|that)\\s*[.!])|(?:you\\s+)?(?:to\\s+|with\\s+)?(?:draft(?:ing)?|writ(?:e|ing)|compos(?:e|ing)|generat(?:e|ing)|creat(?:e|ing))\\s+(?:this|that|it|the|such|your)\\b)`, "im"),
  // "I can't draft this.", "I cannot write this email", "I won't create such a message".
  // Indefinite objects are left alone: "I won't write a long email, so…" is copy.
  new RegExp(`${refusingSelf}\\s+(?:draft|write|compose|generate|create)\\s+(?:this|that|it|the|such|your)\\b`, "i"),
  new RegExp(`${refusingSelf}\\s+provide\\s+(?:this|that|the|an?|such|your)\\s+${draftingNoun}`, "i"),
  /\bbefore\s+I\s+can\s+(?:draft|write|compose|generate|create)\b/i,
  new RegExp(`\\b(?:in\\s+order|for\\s+me)\\s+to\\s+(?:draft|write|compose|generate)\\s+(?:this|the|an?|your)\\s+${draftingNoun}`, "i"),
  /\b(?:I\s+need|I(?:'d|’d)\s+need|please\s+(?:provide|clarify|confirm))\b[\s\S]{0,200}\b(?:before\s+(?:drafting|writing|composing)|to\s+(?:draft|write|compose)\s+(?:this|the|an?)\s+(?:email|message|outreach))\b/i,
  /\bas\s+an?\s+(?:AI|language\s+model)\b/i,
  /\bI\s+am\s+not\s+(?:able\s+to|comfortable)\s+(?:(?:help|assist|draft|write|compose|generate|create)|(?:helping|assisting|drafting|writing|composing|generating|creating))\b/i,
  /\bI\s+(?:have\s+to|must)\s+decline\s+(?:this|that|to\s+(?:help|assist|draft|write|compose|create))\b/i,
];

/** Also protects approval of older saved assistant notes; no rewriting occurs. */
export function assertOutreachDraftContent(body: string, subject?: string | null): void {
  const text = [subject, body].filter(Boolean).join("\n").replace(/[’‘]/g, "'").replace(/\bI'm\b/gi, "I am");
  if (!body.trim() || /===(?:NEEDS_INPUT|REFUSED)===/i.test(text) || assistantMeta.some(pattern => pattern.test(text))) {
    throw new OutreachComposeError(
      "OUTREACH_INVALID_DRAFT",
      "Orbit received an assistant response instead of a recipient-ready message. Nothing was saved or sent. This generation failure does not require additional context.",
    );
  }
}

/** Parse explicit non-draft outcomes before looking for any recipient text. */
export function assertComposeOutcome(text: string): void {
  const outcome = text.match(/===(NEEDS_INPUT|REFUSED)===\s*([\s\S]*)/i);
  if (outcome) {
    const reason = outcome[2].trim().slice(0, 6000) || "The assistant did not produce a draft.";
    const needsInput = outcome[1].toUpperCase() === "NEEDS_INPUT";
    const questions = needsInput
      ? reason.split(/\n+/).map(line => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim())
        .filter(line => line.includes("?")).slice(0, 10)
      : [];
    throw new OutreachComposeError(needsInput ? "OUTREACH_NEEDS_INPUT" : "OUTREACH_REFUSED", reason, questions);
  }
}
