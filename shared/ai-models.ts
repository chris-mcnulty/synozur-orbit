/**
 * Central AI text-model registry.
 *
 * Single source of truth for which models each provider offers, which
 * model fills each role (default / premium / fast), how Azure AI Foundry
 * reaches each deployment, and how retired model IDs map to their current
 * replacements. Every server call site resolves models through this module
 * so retiring a model is a one-line change here instead of a codebase hunt.
 *
 * Image, audio and transcription models are intentionally NOT listed here.
 */

export type AIModelProviderKey = "replit_anthropic" | "replit_openai" | "azure_foundry";

/** Named model roles. */
export type AIModelRole = "default" | "premium" | "fast";

/**
 * How an Azure AI Foundry deployment is reached:
 *  - `aoai`      — Azure OpenAI chat-completions endpoint (OpenAI SDK)
 *  - `anthropic` — Anthropic Messages-compatible endpoint (Anthropic SDK)
 *  - `inference` — Azure AI model-inference endpoint (kept for future use)
 */
export type AzureFoundryEndpointType = "aoai" | "anthropic" | "inference";

export const AI_MODEL_ROLES: Record<AIModelProviderKey, Record<AIModelRole, string>> = {
  replit_anthropic: { default: "claude-sonnet-5-5", premium: "claude-opus-5-5", fast: "claude-haiku-5-5" },
  replit_openai: { default: "gpt-6.1-sol", premium: "gpt-6-astra", fast: "gpt-6-luna" },
  // gpt-6-luna is not deployed on Foundry; claude-haiku-5-5 is Foundry's fast tier.
  azure_foundry: { default: "gpt-6.1-sol", premium: "gpt-6-astra", fast: "claude-haiku-5-5" },
};

/** The provider/model used when no configuration exists at all. */
export const DEFAULT_AI_PROVIDER: AIModelProviderKey = "replit_anthropic";
export const DEFAULT_AI_MODEL = AI_MODEL_ROLES.replit_anthropic.default;

/** Provider model lists, current models first, previous generation after. */
export const AI_MODELS: Record<string, readonly string[]> = {
  replit_anthropic: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
  replit_openai: ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"],
  azure_foundry: [
    "gpt-6.1-sol", "gpt-6-astra", "claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5",
    // Previous generation — still deployed and selectable.
    "claude-sonnet-4-6", "gpt-5.5", "gpt-5.4", "gpt-5.2", "gpt-4o",
  ],
};

export const AZURE_FOUNDRY_MODEL_ENDPOINT: Record<string, AzureFoundryEndpointType> = {
  "gpt-6.1-sol": "aoai",
  "gpt-6-astra": "aoai",
  "claude-sonnet-5-5": "anthropic",
  "claude-opus-5-5": "anthropic",
  "claude-haiku-5-5": "anthropic",
  "claude-sonnet-4-6": "anthropic",
  "gpt-5.5": "aoai",
  "gpt-5.4": "aoai",
  "gpt-5.2": "aoai",
  "gpt-4o": "aoai",
};

export interface AIModelInfo {
  name: string;
  description: string;
  costTier: "free" | "low" | "medium" | "high";
  providers: string[];
  contextWindow: number;
  costPer1kPrompt: number;
  costPer1kCompletion: number;
  endpointType?: AzureFoundryEndpointType;
  /** Previous-generation model: still selectable, but not recommended. */
  legacy?: boolean;
}

export const AI_MODEL_INFO: Record<string, AIModelInfo> = {
  "claude-sonnet-5-5": { name: "Claude Sonnet 5.5", description: "Balanced intelligence and speed — recommended default", costTier: "medium", providers: ["replit_anthropic", "azure_foundry"], contextWindow: 200000, costPer1kPrompt: 0.003, costPer1kCompletion: 0.015, endpointType: "anthropic" },
  "claude-opus-5-5": { name: "Claude Opus 5.5", description: "Most capable Claude model for the hardest tasks", costTier: "high", providers: ["replit_anthropic", "azure_foundry"], contextWindow: 200000, costPer1kPrompt: 0.005, costPer1kCompletion: 0.025, endpointType: "anthropic" },
  "claude-haiku-5-5": { name: "Claude Haiku 5.5", description: "Fast, low-cost Claude for high-volume work", costTier: "low", providers: ["replit_anthropic", "azure_foundry"], contextWindow: 200000, costPer1kPrompt: 0.001, costPer1kCompletion: 0.005, endpointType: "anthropic" },
  "gpt-6.1-sol": { name: "GPT-6.1 Sol", description: "Current OpenAI general-purpose model", costTier: "medium", providers: ["replit_openai", "azure_foundry"], contextWindow: 400000, costPer1kPrompt: 0.0025, costPer1kCompletion: 0.015, endpointType: "aoai" },
  "gpt-6-astra": { name: "GPT-6 Astra", description: "Most capable OpenAI model for the hardest tasks", costTier: "high", providers: ["replit_openai", "azure_foundry"], contextWindow: 400000, costPer1kPrompt: 0.01, costPer1kCompletion: 0.04, endpointType: "aoai" },
  "gpt-6-luna": { name: "GPT-6 Luna", description: "Fast, low-cost OpenAI model for high-volume work", costTier: "low", providers: ["replit_openai"], contextWindow: 400000, costPer1kPrompt: 0.00025, costPer1kCompletion: 0.002 },
  "claude-sonnet-4-6": { name: "Claude Sonnet 4.6", description: "Previous-generation Claude Sonnet", costTier: "medium", providers: ["azure_foundry"], contextWindow: 200000, costPer1kPrompt: 0.003, costPer1kCompletion: 0.015, endpointType: "anthropic", legacy: true },
  "gpt-5.5": { name: "GPT-5.5", description: "Previous-generation OpenAI flagship", costTier: "high", providers: ["azure_foundry"], contextWindow: 128000, costPer1kPrompt: 0.005, costPer1kCompletion: 0.015, endpointType: "aoai", legacy: true },
  "gpt-5.4": { name: "GPT-5.4", description: "Previous-generation OpenAI model", costTier: "high", providers: ["azure_foundry"], contextWindow: 128000, costPer1kPrompt: 0.005, costPer1kCompletion: 0.015, endpointType: "aoai", legacy: true },
  "gpt-5.2": { name: "GPT-5.2", description: "Previous-generation OpenAI reasoning model", costTier: "high", providers: ["azure_foundry"], contextWindow: 128000, costPer1kPrompt: 0.005, costPer1kCompletion: 0.015, endpointType: "aoai", legacy: true },
  "gpt-4o": { name: "GPT-4o", description: "Previous-generation multimodal model", costTier: "medium", providers: ["azure_foundry"], contextWindow: 128000, costPer1kPrompt: 0.0025, costPer1kCompletion: 0.01, endpointType: "aoai", legacy: true },
};

/**
 * Retired model IDs → current replacement, per provider. Applied to saved
 * configuration and to any literal model reaching the provider layer.
 * The same ID can be retired on one provider but still valid on another
 * (e.g. `gpt-4o` is legacy-selectable on Foundry but retired on Replit).
 */
export const LEGACY_MODEL_ALIASES: Record<AIModelProviderKey, Record<string, string>> = {
  replit_anthropic: {
    "claude-sonnet-4-5": "claude-sonnet-5-5",
    "claude-sonnet-4-5-20250514": "claude-sonnet-5-5",
    "claude-sonnet-4-6": "claude-sonnet-5-5",
    "claude-sonnet-4": "claude-sonnet-5-5",
    "claude-3-5-sonnet": "claude-sonnet-5-5",
    "claude-3-5-sonnet-20241022": "claude-sonnet-5-5",
    "claude-haiku-4-5": "claude-haiku-5-5",
    "claude-3-haiku": "claude-haiku-5-5",
    "claude-opus-4": "claude-opus-5-5",
    "claude-opus-4-5": "claude-opus-5-5",
    "claude-opus-4-6": "claude-opus-5-5",
    "claude-3-opus": "claude-opus-5-5",
  },
  replit_openai: {
    "gpt-4o": "gpt-6.1-sol",
    "gpt-4o-mini": "gpt-6-luna",
    "gpt-4-turbo": "gpt-6.1-sol",
    "gpt-4": "gpt-6.1-sol",
    "gpt-3.5-turbo": "gpt-6-luna",
    "gpt-5.2": "gpt-6.1-sol",
    "gpt-5.4": "gpt-6.1-sol",
    "gpt-5.5": "gpt-6.1-sol",
    "gpt-5-5": "gpt-6.1-sol",
  },
  azure_foundry: {
    // Catalog listed this deployment with the wrong name; the real one is gpt-5.5.
    "gpt-5-5": "gpt-5.5",
    // Removed — never deployed in the Foundry project.
    "mistral-large": "gpt-6.1-sol",
    "cohere-command-r-plus": "gpt-6.1-sol",
    "meta-llama-3.1-405b": "gpt-6.1-sol",
    "claude-sonnet-4-5": "claude-sonnet-5-5",
    "claude-haiku-4-5": "claude-haiku-5-5",
    "claude-opus-4": "claude-opus-5-5",
    "gpt-4o-mini": "claude-haiku-5-5",
  },
};

/** Apply the legacy-alias map for a provider. Unknown models pass through. */
export function resolveModelAlias(providerKey: string, model: string): string {
  const aliases = LEGACY_MODEL_ALIASES[providerKey as AIModelProviderKey];
  return aliases?.[model] ?? model;
}

/** Whether a model belongs to the Claude family (Anthropic Messages API). */
export function isClaudeModel(model: string): boolean {
  return model.toLowerCase().startsWith("claude-");
}

/**
 * Claude 5.x models reject `temperature`, `top_p` and `top_k` with a 400.
 * OpenAI reasoning families (gpt-5+, gpt-6, o-series) reject non-default
 * temperature too, so sampling params are only sent to older models.
 */
export function supportsSamplingParams(model: string): boolean {
  const m = model.toLowerCase();
  if (/^claude-(sonnet|opus|haiku)-([5-9]|\d{2,})/.test(m)) return false;
  if (/^gpt-([5-9]|\d{2,})/.test(m)) return false;
  if (/^o\d/.test(m)) return false;
  return true;
}

/** Step in the "model not found / not deployed" fallback chain. */
export interface FallbackStep {
  providerKey: AIModelProviderKey;
  model: string;
}

/**
 * Ordered fallback chain used when the selected model is missing or not
 * deployed. Every step is a current model. The Foundry primary step matches
 * the failing model's family (OpenAI → gpt-6.1-sol, otherwise Sonnet 5.5).
 */
export function buildModelFallbackChain(failedProviderKey: string, failedModel: string): FallbackStep[] {
  const foundryPrimary = isClaudeModel(failedModel) ? "claude-sonnet-5-5" : "gpt-6.1-sol";
  const chain: FallbackStep[] = [
    { providerKey: "azure_foundry", model: foundryPrimary },
    { providerKey: "azure_foundry", model: AI_MODEL_ROLES.azure_foundry.fast },
    { providerKey: "replit_anthropic", model: AI_MODEL_ROLES.replit_anthropic.default },
    { providerKey: "replit_anthropic", model: AI_MODEL_ROLES.replit_anthropic.fast },
  ];
  return chain.filter(s => !(s.providerKey === failedProviderKey && s.model === failedModel));
}
