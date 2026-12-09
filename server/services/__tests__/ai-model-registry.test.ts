import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  anthropicCreate: vi.fn(),
  anthropicCtor: vi.fn(),
  openaiCreate: vi.fn(),
  openaiCtor: vi.fn(),
  configRows: { global: [] as any[], features: [] as any[] },
}));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: mocks.anthropicCreate };
    constructor(opts: unknown) { mocks.anthropicCtor(opts); }
  },
}));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: mocks.openaiCreate } };
    constructor(opts: unknown) { mocks.openaiCtor(opts); }
  },
}));
vi.mock("../../db", async () => {
  const schema = await import("@shared/schema");
  return {
    db: {
      select: () => ({
        from: (table: unknown) => {
          const rows = table === schema.aiConfiguration ? mocks.configRows.global : mocks.configRows.features;
          return Object.assign(Promise.resolve(rows), { limit: () => Promise.resolve(rows) });
        },
      }),
    },
  };
});

import {
  AI_MODELS,
  AI_MODEL_INFO,
  AI_MODEL_ROLES,
  AZURE_FOUNDRY_MODEL_ENDPOINT,
  buildModelFallbackChain,
  resolveModelAlias,
  supportsSamplingParams,
} from "@shared/ai-models";
import { calculateEstimatedCost } from "../ai-pricing";
import {
  completeForFeature,
  foundryEndpointTypeFor,
  getAllProviderStatuses,
  invalidateAIConfigCache,
  isModelNotFoundError,
  resolveFoundryAnthropicEndpoint,
} from "../ai-provider";

const RETIRED = ["claude-sonnet-4-5", "claude-haiku-4-5", "gpt-4o-mini", "mistral-large", "cohere-command-r-plus", "meta-llama-3.1-405b", "gpt-5-5"];

function anthropicReply(text = "ok") {
  return { content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 } };
}
function openaiReply(text = "ok") {
  return { choices: [{ message: { content: text } }], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } };
}
function notFound(message = "model not found") {
  return Object.assign(new Error(message), { status: 404 });
}

const ENV_KEYS = [
  "AI_INTEGRATIONS_ANTHROPIC_API_KEY", "AI_INTEGRATIONS_ANTHROPIC_BASE_URL",
  "AI_INTEGRATIONS_OPENAI_API_KEY", "AI_INTEGRATIONS_OPENAI_BASE_URL",
  "AZURE_FOUNDRY_API_KEY", "AZURE_FOUNDRY_OPENAI_ENDPOINT", "AZURE_FOUNDRY_ANTHROPIC_ENDPOINT", "AZURE_FOUNDRY_PROJECT_ENDPOINT",
];
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of ENV_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k]; }
  mocks.configRows.global = [];
  mocks.configRows.features = [];
  invalidateAIConfigCache();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k];
  }
  vi.restoreAllMocks();
});

function enableReplit() {
  process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY = "a";
  process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL = "https://anthropic.test";
  process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "o";
  process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = "https://openai.test";
}
function enableFoundry() {
  process.env.AZURE_FOUNDRY_API_KEY = "f";
  process.env.AZURE_FOUNDRY_OPENAI_ENDPOINT = "https://orbit-res.openai.azure.com/openai/v1";
}

describe("model registry", () => {
  it("lists only current models for Replit and the target catalog for Foundry", () => {
    expect(AI_MODELS.replit_anthropic).toEqual(["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"]);
    expect(AI_MODELS.replit_openai).toEqual(["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"]);
    for (const retired of ["mistral-large", "cohere-command-r-plus", "meta-llama-3.1-405b", "gpt-5-5"]) {
      expect(AI_MODELS.azure_foundry).not.toContain(retired);
    }
    expect(AI_MODELS.azure_foundry).toContain("gpt-5.5");
    for (const legacy of ["claude-sonnet-4-6", "gpt-5.5", "gpt-5.4", "gpt-5.2", "gpt-4o"]) {
      expect(AI_MODEL_INFO[legacy]?.legacy).toBe(true);
    }
    for (const m of AI_MODELS.azure_foundry) expect(AZURE_FOUNDRY_MODEL_ENDPOINT[m]).toBeDefined();
  });

  it("resolves retired IDs per provider and passes unknown IDs through", () => {
    expect(resolveModelAlias("replit_anthropic", "claude-sonnet-4-5")).toBe("claude-sonnet-5-5");
    expect(resolveModelAlias("replit_openai", "gpt-4o")).toBe("gpt-6.1-sol");
    expect(resolveModelAlias("replit_openai", "gpt-4o-mini")).toBe("gpt-6-luna");
    expect(resolveModelAlias("azure_foundry", "gpt-5-5")).toBe("gpt-5.5");
    expect(resolveModelAlias("azure_foundry", "mistral-large")).toBe("gpt-6.1-sol");
    // gpt-4o is still a selectable legacy deployment on Foundry.
    expect(resolveModelAlias("azure_foundry", "gpt-4o")).toBe("gpt-4o");
    expect(resolveModelAlias("replit_anthropic", "something-new")).toBe("something-new");
  });

  it("every alias target is a catalog model for that provider", () => {
    for (const provider of Object.keys(AI_MODEL_ROLES)) {
      for (const retired of RETIRED) {
        const target = resolveModelAlias(provider, retired);
        if (target !== retired) expect(AI_MODELS[provider]).toContain(target);
      }
      for (const m of Object.values(AI_MODEL_ROLES[provider as keyof typeof AI_MODEL_ROLES])) {
        if (provider !== "azure_foundry" || m !== "gpt-6-luna") expect(AI_MODELS[provider]).toContain(m);
      }
    }
  });

  it("disables sampling params for Claude 5.x and GPT-5+", () => {
    expect(supportsSamplingParams("claude-sonnet-5-5")).toBe(false);
    expect(supportsSamplingParams("claude-haiku-5-5")).toBe(false);
    expect(supportsSamplingParams("gpt-6.1-sol")).toBe(false);
    expect(supportsSamplingParams("gpt-4o")).toBe(true);
  });

  it("builds a fallback chain of current models only", () => {
    const chain = buildModelFallbackChain("azure_foundry", "gpt-6.1-sol");
    expect(chain).toEqual([
      { providerKey: "azure_foundry", model: "claude-haiku-5-5" },
      { providerKey: "replit_anthropic", model: "claude-sonnet-5-5" },
      { providerKey: "replit_anthropic", model: "claude-haiku-5-5" },
    ]);
    const claudeChain = buildModelFallbackChain("azure_foundry", "claude-opus-5-5");
    expect(claudeChain[0]).toEqual({ providerKey: "azure_foundry", model: "claude-sonnet-5-5" });
    for (const step of [...chain, ...claudeChain]) expect(AI_MODEL_INFO[step.model]?.legacy).toBeFalsy();
  });

  it("prices new models and keeps legacy pricing for historical rows", () => {
    expect(calculateEstimatedCost("claude-sonnet-5-5", 1_000_000, 0, "replit_anthropic")).toBe("3.000000");
    expect(calculateEstimatedCost("claude-haiku-5-5", 0, 1_000_000, "replit_anthropic")).toBe("5.000000");
    expect(calculateEstimatedCost("gpt-6-luna", 1_000_000, 0, "replit_openai")).toBe("0.250000");
    expect(calculateEstimatedCost("claude-sonnet-4-5", 1_000_000, 0, "anthropic")).toBe("3.000000");
    expect(calculateEstimatedCost("claude-sonnet-5-5-20260101", 1_000_000, 0)).toBe("3.000000");
    expect(calculateEstimatedCost("gpt-6.1-sol", 1_000_000, 1_000_000, "azure_foundry")).toBe("0.000000");
  });
});

describe("Foundry endpoint routing", () => {
  it("derives the Anthropic endpoint from the Azure OpenAI resource, or uses the explicit one", () => {
    expect(resolveFoundryAnthropicEndpoint({ AZURE_FOUNDRY_OPENAI_ENDPOINT: "https://orbit-res.openai.azure.com/openai/v1" } as any))
      .toBe("https://orbit-res.services.ai.azure.com/anthropic");
    expect(resolveFoundryAnthropicEndpoint({ AZURE_FOUNDRY_ANTHROPIC_ENDPOINT: "https://x.services.ai.azure.com/anthropic/v1/" } as any))
      .toBe("https://x.services.ai.azure.com/anthropic");
    expect(resolveFoundryAnthropicEndpoint({ AZURE_FOUNDRY_OPENAI_ENDPOINT: "https://example.com/v1" } as any)).toBeNull();
    expect(foundryEndpointTypeFor("claude-sonnet-5-5")).toBe("anthropic");
    expect(foundryEndpointTypeFor("gpt-6.1-sol")).toBe("aoai");
  });

  it("only lists Foundry models whose endpoint is configured", () => {
    process.env.AZURE_FOUNDRY_API_KEY = "f";
    process.env.AZURE_FOUNDRY_OPENAI_ENDPOINT = "https://example.com/custom"; // not derivable
    const foundry = getAllProviderStatuses().find(s => s.key === "azure_foundry")!;
    expect(foundry.aoaiAvailable).toBe(true);
    expect(foundry.anthropicAvailable).toBe(false);
    expect(foundry.models).toContain("gpt-6.1-sol");
    expect(foundry.models).not.toContain("claude-sonnet-5-5");
    expect(foundry.catalogModels).toContain("claude-sonnet-5-5");
  });

  it("sends Foundry Claude to the Anthropic Messages endpoint without sampling params", async () => {
    enableFoundry();
    mocks.configRows.global = [{ defaultProvider: "azure_foundry", defaultModel: "claude-sonnet-5-5", maxTokensPerRequest: null }];
    mocks.anthropicCreate.mockResolvedValue(anthropicReply("hello"));
    const result = await completeForFeature("battlecard", "prompt", { temperature: 0.2 });
    expect(result).toMatchObject({ text: "hello", provider: "azure_foundry", model: "claude-sonnet-5-5" });
    expect(mocks.anthropicCtor).toHaveBeenCalledWith(expect.objectContaining({ baseURL: "https://orbit-res.services.ai.azure.com/anthropic" }));
    const params = mocks.anthropicCreate.mock.calls[0][0];
    expect(params.model).toBe("claude-sonnet-5-5");
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("top_p");
    expect(params).not.toHaveProperty("top_k");
    expect(mocks.openaiCreate).not.toHaveBeenCalled();
  });

  it("sends Foundry GPT to the Azure OpenAI chat endpoint and resolves the gpt-5-5 rename", async () => {
    enableFoundry();
    mocks.configRows.features = [{ feature: "gtm_plan", provider: "azure_foundry", model: "gpt-5-5", maxTokens: null }];
    mocks.openaiCreate.mockResolvedValue(openaiReply("plan"));
    const result = await completeForFeature("gtm_plan", "prompt");
    expect(result).toMatchObject({ text: "plan", provider: "azure_foundry", model: "gpt-5.5" });
    expect(mocks.openaiCreate.mock.calls[0][0].model).toBe("gpt-5.5");
  });
});

describe("provider-layer configuration and fallback", () => {
  it("resolves a saved retired default to its replacement", async () => {
    enableReplit();
    mocks.configRows.global = [{ defaultProvider: "replit_anthropic", defaultModel: "claude-sonnet-4-5", maxTokensPerRequest: null }];
    mocks.anthropicCreate.mockResolvedValue(anthropicReply());
    const result = await completeForFeature("sentiment_analysis", "p", { temperature: 0 });
    expect(result.model).toBe("claude-sonnet-5-5");
    expect(mocks.anthropicCreate.mock.calls[0][0].model).toBe("claude-sonnet-5-5");
    expect(mocks.anthropicCreate.mock.calls[0][0]).not.toHaveProperty("temperature");
  });

  it("applies a Replit OpenAI default to features", async () => {
    enableReplit();
    mocks.configRows.global = [{ defaultProvider: "replit_openai", defaultModel: "gpt-4o", maxTokensPerRequest: null }];
    mocks.openaiCreate.mockResolvedValue(openaiReply("x"));
    const result = await completeForFeature("news_analysis", "p");
    expect(result).toMatchObject({ provider: "replit_openai", model: "gpt-6.1-sol" });
  });

  it("walks the fallback chain on not-found and logs the feature", async () => {
    enableReplit();
    enableFoundry();
    mocks.configRows.global = [{ defaultProvider: "azure_foundry", defaultModel: "gpt-6-astra", maxTokensPerRequest: null }];
    mocks.openaiCreate.mockRejectedValue(notFound("The API deployment for this resource does not exist (DeploymentNotFound)"));
    mocks.anthropicCreate
      .mockRejectedValueOnce(notFound()) // Foundry claude-haiku-5-5
      .mockResolvedValueOnce(anthropicReply("rescued")); // Replit sonnet 5.5
    const result = await completeForFeature("battlecard", "p");
    expect(result).toMatchObject({ text: "rescued", provider: "replit_anthropic", model: "claude-sonnet-5-5" });
    // Foundry gpt-6.1-sol (aoai) was tried after gpt-6-astra.
    expect(mocks.openaiCreate.mock.calls.map(c => c[0].model)).toEqual(["gpt-6-astra", "gpt-6.1-sol"]);
    expect(mocks.anthropicCreate.mock.calls.map(c => c[0].model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    const warnings = (console.warn as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(warnings.some((w: string) => w.includes("battlecard") && w.includes("falling back"))).toBe(true);
  });

  it("does not retry or fall back for single-attempt calls", async () => {
    enableReplit();
    mocks.anthropicCreate.mockRejectedValue(notFound());
    await expect(completeForFeature("ask_orbit", "p", { singleAttempt: true })).rejects.toThrow();
    expect(mocks.anthropicCreate).toHaveBeenCalledTimes(1);
    expect(mocks.anthropicCreate.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
  });

  it("classifies not-found and not-deployed errors", () => {
    expect(isModelNotFoundError(notFound())).toBe(true);
    expect(isModelNotFoundError(new Error("model claude-sonnet-4-5 is not supported"))).toBe(true);
    expect(isModelNotFoundError(Object.assign(new Error("x"), { code: "DeploymentNotFound" }))).toBe(true);
    expect(isModelNotFoundError(Object.assign(new Error("400"), { status: 400, error: { error: { code: "UNSUPPORTED_MODEL" } } }))).toBe(true);
    expect(isModelNotFoundError(Object.assign(new Error("rate limited"), { status: 429 }))).toBe(false);
  });
});
