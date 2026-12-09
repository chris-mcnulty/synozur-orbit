import type { RequestContext } from "../../context";
import type { OrbitAnswer, OrbitSource } from "@shared/ask-orbit";
import { AI_FEATURES } from "@shared/schema";
import { logAiUsage } from "../ai-usage-logger";
import { getProviderForFeature } from "../ai-provider";
import { SYSTEM_PROMPT, validateAnswer } from "./grounding";

const ASK_ORBIT_TIMEOUT_MS = 120_000;
const ASK_ORBIT_MAX_TOKENS = 2400;

/** Uses the model configured for `ask_orbit` (Admin → AI Settings), without
 * retries, model fallback or caches: one reservation authorizes at most one
 * provider attempt. */
export async function generateAnswer(
  ctx: RequestContext,
  question: string,
  history: string[],
  sources: OrbitSource[],
  signal: AbortSignal,
  attemptId: string,
): Promise<OrbitAnswer> {
  const start = Date.now();
  let input = 0, output = 0, outcome = "failed";
  let providerKey = "unknown", model = "unknown";
  try {
    signal.throwIfAborted();
    const resolved = await getProviderForFeature(AI_FEATURES.ASK_ORBIT);
    providerKey = resolved.providerKey;
    model = resolved.model;
    signal.throwIfAborted();
    const result = await resolved.provider.complete(resolved.model, JSON.stringify({
      priorQuestions: history.slice(-6).map(q => q.slice(0, 2000)),
      question,
      evidence: sources.map(s => ({ sourceId: s.sourceId, title: s.title, date: s.date, stale: s.stale, text: s.text })),
    }), {
      systemPrompt: SYSTEM_PROMPT,
      maxTokens: ASK_ORBIT_MAX_TOKENS,
      signal,
      timeoutMs: ASK_ORBIT_TIMEOUT_MS,
      singleAttempt: true,
    });
    input = result.usage.inputTokens;
    output = result.usage.outputTokens;
    signal.throwIfAborted();
    const raw = result.text;
    if (raw.length > 24_000) throw new Error("Answer exceeded its safety limit.");
    const answer = validateAnswer(raw.trim(), sources);
    outcome = "completed";
    return answer;
  } finally {
    if (signal.aborted) outcome = "cancelled";
    await logAiUsage(ctx, "ask_orbit", providerKey, model,
      { input_tokens: input, output_tokens: output }, Date.now() - start,
      { attemptId, outcome, tokensMayBeIncomplete: outcome !== "completed" });
  }
}
