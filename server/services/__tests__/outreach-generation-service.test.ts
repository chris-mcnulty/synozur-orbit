import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../ai-provider", () => ({ completeForFeature: vi.fn() }));
import { completeForFeature } from "../ai-provider";
import { generateVerifiedOutreachDraft } from "../outreach-generation-service";

const opts = { tenantDomain: "example.com", channel: "email" as const, prompt: "Original saved brief with confirmed event facts." };
const body = "Hi Alex,\nCan we meet at 10 on Tuesday?\nChris";
function completion(text: string) {
  return { text, usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
    model: "test-model", provider: "test-provider", durationMs: 1 };
}
const valid = completion(`===SUBJECT===\nMeet Tuesday?\n===BODY===\n${body}`);
beforeEach(() => { vi.resetAllMocks(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe("bounded fresh outreach generation", () => {
  it("uses a fresh uncached response and leaves valid copy unchanged", async () => {
    vi.mocked(completeForFeature).mockResolvedValue(valid);
    const result = await generateVerifiedOutreachDraft(opts);
    expect(result.draft.body).toBe(body);
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 20 });
    expect(completeForFeature).toHaveBeenCalledOnce();
    expect(completeForFeature).toHaveBeenCalledWith("outreach_composer", opts.prompt,
      expect.objectContaining({ skipCache: true, maxTokens: 4096 }));
  });
  it.each(["", "===SUBJECT===\nMissing body", "Hi Alex, can we meet Tuesday?"])("recovers an incomplete or malformed response without requesting facts: %s", async text => {
    vi.mocked(completeForFeature).mockResolvedValueOnce(completion(text)).mockResolvedValueOnce(valid);
    const result = await generateVerifiedOutreachDraft(opts);
    expect(result.draft.body).toBe(body);
    expect(completeForFeature).toHaveBeenCalledTimes(2);
    expect(vi.mocked(completeForFeature).mock.calls[1][1]).toContain(opts.prompt);
    expect(vi.mocked(completeForFeature).mock.calls[1][1]).not.toContain("Hi Alex, can we meet Tuesday?");
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 40 });
  });
  it("recovers a still-overlong repaired draft with one fresh generation, without truncating it", async () => {
    const overlong = completion(`===SUBJECT===\nMeet Tuesday?\n===BODY===\n${body}\n${"Long filler wording. ".repeat(100)}`);
    vi.mocked(completeForFeature).mockResolvedValueOnce(overlong).mockResolvedValueOnce(overlong).mockResolvedValueOnce(valid);
    const result = await generateVerifiedOutreachDraft(opts);
    expect(result.draft.body).toBe(body);
    expect(completeForFeature).toHaveBeenCalledTimes(3);
    expect(result.usage).toEqual({ inputTokens: 30, outputTokens: 60 });
    for (const call of vi.mocked(completeForFeature).mock.calls) expect(call[2]?.skipCache).toBe(true);
    const recoveryPrompt = vi.mocked(completeForFeature).mock.calls[2][1];
    expect(recoveryPrompt).toContain(opts.prompt);
    expect(recoveryPrompt).not.toContain("Long filler wording.");
  });
  it("can repair writing after recovering malformed formatting, within the same three-call bound", async () => {
    vi.mocked(completeForFeature).mockResolvedValueOnce(completion("Missing envelope"))
      .mockResolvedValueOnce(completion(`===SUBJECT===\nMeet Tuesday?\n===BODY===\nI hope this finds you well.\n${body}`))
      .mockResolvedValueOnce(valid);
    expect((await generateVerifiedOutreachDraft(opts)).draft.body).toBe(body);
    expect(completeForFeature).toHaveBeenCalledTimes(3);
  });
  it("returns the best draft with a length warning at its attempt limit instead of failing", async () => {
    const overlong = completion(`===SUBJECT===\nMeet Tuesday?\n===BODY===\n${body}\n${"Too much filler. ".repeat(150)}`);
    vi.mocked(completeForFeature).mockResolvedValue(overlong);
    const result = await generateVerifiedOutreachDraft(opts);
    expect(result.draft.body).toContain(body);
    expect(result.warnings).toEqual([expect.stringMatching(/^body is \d+ characters; the email limit is 1500$/)]);
    expect(completeForFeature).toHaveBeenCalledTimes(3);
  });
  it("keeps the best draft, with its length warning, when the optional fresh attempt fails", async () => {
    const overlong = completion(`===SUBJECT===\nMeet Tuesday?\n===BODY===\n${body}\n${"Too much filler. ".repeat(150)}`);
    vi.mocked(completeForFeature).mockResolvedValueOnce(overlong).mockResolvedValueOnce(overlong)
      .mockRejectedValueOnce(new Error("provider timeout"));
    const result = await generateVerifiedOutreachDraft(opts);
    expect(result.draft.body).toContain(body);
    expect(result.warnings).toEqual([expect.stringMatching(/the email limit is 1500$/)]);
    expect(completeForFeature).toHaveBeenCalledTimes(3);
  });
  it("still reports a provider failure when there is no draft to keep", async () => {
    vi.mocked(completeForFeature).mockRejectedValueOnce(new Error("provider timeout"));
    await expect(generateVerifiedOutreachDraft(opts)).rejects.toThrow("provider timeout");
  });
  it("sends style problems the repair couldn't fix to review without regenerating", async () => {
    const opener = completion(`===SUBJECT===\nMeet Tuesday?\n===BODY===\nI hope this finds you well.\n${body}`);
    vi.mocked(completeForFeature).mockResolvedValue(opener);
    const result = await generateVerifiedOutreachDraft(opts);
    expect(result.draft.body).toBe(`I hope this finds you well.\n${body}`);
    expect(result.warnings).toEqual(["generic outreach opener"]);
    expect(completeForFeature).toHaveBeenCalledTimes(2);
  });
  it("does not mistake ordinary sales phrasing for an assistant refusal", async () => {
    const copy = "Hi Alex,\nI can't help but notice the 4,000-seat rollout. We won't create another dashboard; we can't provide value if nobody uses it.\nChris";
    vi.mocked(completeForFeature).mockResolvedValue(completion(`===SUBJECT===\nYour rollout\n===BODY===\n${copy}`));
    const result = await generateVerifiedOutreachDraft(opts);
    expect(result.draft.body).toBe(copy);
    expect(result.warnings).toEqual([]);
    expect(completeForFeature).toHaveBeenCalledOnce();
  });
  it("fails closed with a diagnostic reference when no complete draft is produced", async () => {
    vi.mocked(completeForFeature).mockResolvedValue(completion("Missing envelope"));
    const error = await generateVerifiedOutreachDraft(opts).catch(error => error);
    expect(error.code).toBe("OUTREACH_INVALID_DRAFT");
    expect(error.questions).toEqual([]);
    expect(error.message).toContain("no additional facts are required");
    expect(error.message).toMatch(/diagnostic reference: [a-f0-9-]{36}/);
    expect(error.message).not.toContain("Add any missing facts");
    expect(completeForFeature).toHaveBeenCalledTimes(2);
  });
  it.each([
    "===NEEDS_INPUT===\nWhich of the two conflicting event dates is correct?",
    "===REFUSED===\nI cannot fulfill this request.",
    "===SUBJECT===\nNot a draft\n===BODY===\nI cannot draft this email.",
    "I cannot write this message.",
  ])("does not regenerate refusals, assistant notes, or genuine clarification requests", async text => {
    vi.mocked(completeForFeature).mockResolvedValue(completion(text));
    await expect(generateVerifiedOutreachDraft(opts)).rejects.toMatchObject({
      code: expect.stringMatching(/^OUTREACH_(NEEDS_INPUT|REFUSED|INVALID_DRAFT)$/),
    });
    expect(completeForFeature).toHaveBeenCalledOnce();
  });
});
