import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import ModelClient, { isUnexpected, type ChatRequestMessage } from "@azure-rest/ai-inference";
import { AzureKeyCredential } from "@azure/core-auth";
import { db } from "../db";
import { aiConfiguration, aiFeatureModelAssignments, AI_PROVIDERS, type AIFeature } from "@shared/schema";
import {
  AI_MODELS,
  AI_MODEL_ROLES,
  AZURE_FOUNDRY_MODEL_ENDPOINT,
  DEFAULT_AI_MODEL,
  DEFAULT_AI_PROVIDER,
  buildModelFallbackChain,
  isClaudeModel,
  resolveModelAlias,
  supportsSamplingParams,
  type AzureFoundryEndpointType,
} from "@shared/ai-models";
import { getCachedResponse, setCachedResponse } from "./ai-cache";

export interface AICompletionOptions {
  /** Avoid retaining sensitive extraction results in the application response cache. */
  skipCache?: boolean;
  maxTokens?: number;
  /** Ignored for models that reject sampling parameters (Claude 5.x, GPT-5+). */
  temperature?: number;
  systemPrompt?: string;
  /** Abort the provider request (e.g. when the client disconnects). */
  signal?: AbortSignal;
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number;
  /**
   * Exactly one provider attempt: no SDK retries, no 429 retries and no
   * model fallback. Used where one reservation authorizes one attempt.
   */
  singleAttempt?: boolean;
}

function useMaxTokensLegacy(model: string): boolean {
  const lower = model.toLowerCase();
  return lower.includes("gpt-3.5") || lower.includes("gpt-4-") || lower === "gpt-4";
}

function buildTokenParam(model: string, maxTokens: number): { max_tokens?: number; max_completion_tokens?: number } {
  if (useMaxTokensLegacy(model)) {
    return { max_tokens: maxTokens };
  }
  return { max_completion_tokens: maxTokens };
}

function requestOptions(options?: AICompletionOptions): { signal?: AbortSignal; maxRetries?: number; timeout?: number } {
  const ro: { signal?: AbortSignal; maxRetries?: number; timeout?: number } = {};
  if (options?.signal) ro.signal = options.signal;
  if (options?.singleAttempt) ro.maxRetries = 0;
  if (options?.timeoutMs) ro.timeout = options.timeoutMs;
  return ro;
}

export interface AICompletionResult {
  text: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  /** Catalog model ID that served the request (after alias/fallback resolution). */
  model: string;
  /** Provider key that served the request. */
  provider: string;
  durationMs: number;
}

/** Usage shape accepted by logAiUsage(). */
export function aiUsageTokens(result: AICompletionResult): { input_tokens: number; output_tokens: number } {
  return { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens };
}

export interface IAIProvider {
  readonly providerKey: string;
  readonly providerName: string;
  complete(
    model: string,
    userPrompt: string,
    options?: AICompletionOptions,
  ): Promise<AICompletionResult>;
  isAvailable(): boolean;
  isModelAvailable?(model: string): boolean;
}

/** Shared Anthropic Messages call for Replit and Foundry Claude deployments. */
async function anthropicMessagesComplete(
  client: Anthropic,
  providerKey: string,
  model: string,
  userPrompt: string,
  options?: AICompletionOptions,
): Promise<AICompletionResult> {
  const startTime = Date.now();
  const params: Anthropic.MessageCreateParamsNonStreaming = {
    model,
    max_tokens: options?.maxTokens ?? 8192,
    messages: [{ role: "user", content: userPrompt }],
  };
  if (options?.systemPrompt) params.system = options.systemPrompt;
  if (options?.temperature !== undefined && supportsSamplingParams(model)) {
    params.temperature = options.temperature;
  }

  const response = await client.messages.create(params, requestOptions(options));
  const durationMs = Date.now() - startTime;

  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map(b => b.text)
    .join("");
  if (!text) {
    throw new Error("Unexpected response type from Anthropic");
  }

  return {
    text,
    usage: {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      totalTokens: response.usage.input_tokens + response.usage.output_tokens,
    },
    model,
    provider: providerKey,
    durationMs,
  };
}

/** Shared chat-completions call for Replit OpenAI and Foundry AOAI deployments. */
async function openAIChatComplete(
  client: OpenAI,
  providerKey: string,
  model: string,
  userPrompt: string,
  options?: AICompletionOptions,
): Promise<AICompletionResult> {
  const startTime = Date.now();
  const messages: OpenAI.ChatCompletionMessageParam[] = [];
  if (options?.systemPrompt) messages.push({ role: "system", content: options.systemPrompt });
  messages.push({ role: "user", content: userPrompt });

  const tokenParam = buildTokenParam(model, options?.maxTokens ?? 8192);
  const response = await client.chat.completions.create({
    model,
    ...tokenParam,
    ...(options?.temperature !== undefined && supportsSamplingParams(model) ? { temperature: options.temperature } : {}),
    messages,
  }, requestOptions(options));

  const durationMs = Date.now() - startTime;
  const choice = response.choices[0];
  if (!choice?.message?.content) {
    throw new Error(`Unexpected response from ${providerKey}`);
  }

  return {
    text: choice.message.content,
    usage: {
      inputTokens: response.usage?.prompt_tokens ?? 0,
      outputTokens: response.usage?.completion_tokens ?? 0,
      totalTokens: response.usage?.total_tokens ?? 0,
    },
    model,
    provider: providerKey,
    durationMs,
  };
}

class ReplitAnthropicProvider implements IAIProvider {
  readonly providerKey = AI_PROVIDERS.REPLIT_ANTHROPIC;
  readonly providerName = "Replit AI (Anthropic)";
  private client: Anthropic | null = null;

  private getClient(): Anthropic {
    if (!this.client) {
      this.client = new Anthropic({
        apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY,
        baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL,
      });
    }
    return this.client;
  }

  isAvailable(): boolean {
    return !!(process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY && process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL);
  }

  async complete(model: string, userPrompt: string, options?: AICompletionOptions): Promise<AICompletionResult> {
    return anthropicMessagesComplete(this.getClient(), this.providerKey, model, userPrompt, options);
  }
}

class ReplitOpenAIProvider implements IAIProvider {
  readonly providerKey = AI_PROVIDERS.REPLIT_OPENAI;
  readonly providerName = "Replit AI (OpenAI)";
  private client: OpenAI | null = null;

  private getClient(): OpenAI {
    if (!this.client) {
      this.client = new OpenAI({
        apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
        baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
      });
    }
    return this.client;
  }

  isAvailable(): boolean {
    return !!(process.env.AI_INTEGRATIONS_OPENAI_API_KEY && process.env.AI_INTEGRATIONS_OPENAI_BASE_URL);
  }

  async complete(model: string, userPrompt: string, options?: AICompletionOptions): Promise<AICompletionResult> {
    return openAIChatComplete(this.getClient(), this.providerKey, model, userPrompt, options);
  }
}

/**
 * Anthropic Messages endpoint for Foundry Claude deployments. Uses
 * AZURE_FOUNDRY_ANTHROPIC_ENDPOINT when set; otherwise derives it from the
 * Azure OpenAI endpoint of the same resource
 * (https://<res>.openai.azure.com/... → https://<res>.services.ai.azure.com/anthropic).
 */
export function resolveFoundryAnthropicEndpoint(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.AZURE_FOUNDRY_ANTHROPIC_ENDPOINT?.trim();
  if (explicit) return explicit.replace(/\/+$/, "").replace(/\/v1(\/messages)?$/, "");
  const aoai = env.AZURE_FOUNDRY_OPENAI_ENDPOINT?.trim();
  if (!aoai) return null;
  try {
    const url = new URL(aoai);
    const m = url.hostname.match(/^([^.]+)\.(openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/i);
    if (!m) return null;
    return `https://${m[1]}.services.ai.azure.com/anthropic`;
  } catch {
    return null;
  }
}

export function foundryEndpointTypeFor(model: string): AzureFoundryEndpointType {
  return AZURE_FOUNDRY_MODEL_ENDPOINT[model] ?? (isClaudeModel(model) ? "anthropic" : "aoai");
}

class AzureFoundryProvider implements IAIProvider {
  readonly providerKey = AI_PROVIDERS.AZURE_FOUNDRY;
  readonly providerName = "Azure AI Foundry";
  private aoaiClient: OpenAI | null = null;
  private anthropicClient: Anthropic | null = null;
  private inferenceClient: ReturnType<typeof ModelClient> | null = null;

  private getAoaiClient(): OpenAI {
    if (!this.aoaiClient) {
      const endpoint = process.env.AZURE_FOUNDRY_OPENAI_ENDPOINT;
      const apiKey = process.env.AZURE_FOUNDRY_API_KEY;
      if (!endpoint || !apiKey) {
        throw new Error("Azure AI Foundry not configured: missing AZURE_FOUNDRY_OPENAI_ENDPOINT or AZURE_FOUNDRY_API_KEY");
      }
      this.aoaiClient = new OpenAI({ apiKey, baseURL: endpoint });
    }
    return this.aoaiClient;
  }

  private getAnthropicClient(): Anthropic {
    if (!this.anthropicClient) {
      const endpoint = resolveFoundryAnthropicEndpoint();
      const apiKey = process.env.AZURE_FOUNDRY_API_KEY;
      if (!endpoint || !apiKey) {
        throw new Error("Azure AI Foundry Claude not configured: missing AZURE_FOUNDRY_ANTHROPIC_ENDPOINT (or a derivable AZURE_FOUNDRY_OPENAI_ENDPOINT) or AZURE_FOUNDRY_API_KEY");
      }
      this.anthropicClient = new Anthropic({
        apiKey,
        baseURL: endpoint,
        defaultHeaders: { "api-key": apiKey },
      });
    }
    return this.anthropicClient;
  }

  isAoaiAvailable(): boolean {
    return !!(process.env.AZURE_FOUNDRY_OPENAI_ENDPOINT && process.env.AZURE_FOUNDRY_API_KEY);
  }

  isAnthropicAvailable(): boolean {
    return !!(resolveFoundryAnthropicEndpoint() && process.env.AZURE_FOUNDRY_API_KEY);
  }

  isInferenceAvailable(): boolean {
    return !!(process.env.AZURE_FOUNDRY_PROJECT_ENDPOINT && process.env.AZURE_FOUNDRY_API_KEY);
  }

  isAvailable(): boolean {
    return this.isAoaiAvailable() || this.isAnthropicAvailable() || this.isInferenceAvailable();
  }

  isModelAvailable(model: string): boolean {
    const endpointType = foundryEndpointTypeFor(model);
    if (endpointType === "inference") return this.isInferenceAvailable();
    if (endpointType === "anthropic") return this.isAnthropicAvailable();
    return this.isAoaiAvailable();
  }

  private getInferenceClient(): ReturnType<typeof ModelClient> {
    if (!this.inferenceClient) {
      const projectEndpoint = process.env.AZURE_FOUNDRY_PROJECT_ENDPOINT;
      const apiKey = process.env.AZURE_FOUNDRY_API_KEY;
      if (!projectEndpoint || !apiKey) {
        throw new Error("Azure AI Foundry Inference not configured: missing AZURE_FOUNDRY_PROJECT_ENDPOINT or AZURE_FOUNDRY_API_KEY");
      }
      this.inferenceClient = ModelClient(projectEndpoint, new AzureKeyCredential(apiKey));
    }
    return this.inferenceClient;
  }

  private async completeViaInference(model: string, userPrompt: string, options?: AICompletionOptions): Promise<AICompletionResult> {
    const client = this.getInferenceClient();
    const startTime = Date.now();

    const messages: ChatRequestMessage[] = [];
    if (options?.systemPrompt) {
      messages.push({ role: "system", content: options.systemPrompt });
    }
    messages.push({ role: "user", content: userPrompt });

    const tokenParam = buildTokenParam(model, options?.maxTokens ?? 8192);
    const response = await client.path("/chat/completions").post({
      body: {
        messages,
        model,
        ...tokenParam,
        ...(options?.temperature !== undefined && supportsSamplingParams(model) ? { temperature: options.temperature } : {}),
      },
      abortSignal: options?.signal,
    });

    if (isUnexpected(response)) {
      const err: any = new Error(`Azure AI Inference error (${response.status}): ${JSON.stringify(response.body)}`);
      err.status = Number(response.status);
      throw err;
    }

    const durationMs = Date.now() - startTime;
    const result = response.body;
    const choice = result.choices[0];
    if (!choice?.message?.content) {
      throw new Error("Unexpected response from Azure AI Inference");
    }

    return {
      text: choice.message.content,
      usage: {
        inputTokens: result.usage?.prompt_tokens ?? 0,
        outputTokens: result.usage?.completion_tokens ?? 0,
        totalTokens: result.usage?.total_tokens ?? 0,
      },
      model,
      provider: this.providerKey,
      durationMs,
    };
  }

  async complete(model: string, userPrompt: string, options?: AICompletionOptions): Promise<AICompletionResult> {
    const endpointType = foundryEndpointTypeFor(model);
    if (endpointType === "inference") {
      return this.completeViaInference(model, userPrompt, options);
    }
    if (endpointType === "anthropic") {
      return anthropicMessagesComplete(this.getAnthropicClient(), this.providerKey, model, userPrompt, options);
    }
    return openAIChatComplete(this.getAoaiClient(), this.providerKey, model, userPrompt, options);
  }
}

const providers: Record<string, IAIProvider> = {
  [AI_PROVIDERS.REPLIT_ANTHROPIC]: new ReplitAnthropicProvider(),
  [AI_PROVIDERS.REPLIT_OPENAI]: new ReplitOpenAIProvider(),
  [AI_PROVIDERS.AZURE_FOUNDRY]: new AzureFoundryProvider(),
};

interface CachedConfig {
  globalConfig: { defaultProvider: string; defaultModel: string; maxTokensPerRequest: number | null } | null;
  featureAssignments: Map<string, { provider: string; model: string; maxTokens: number | null }>;
  fetchedAt: number;
}

let configCache: CachedConfig | null = null;
const CONFIG_CACHE_TTL_MS = 60_000;

async function loadConfig(): Promise<CachedConfig> {
  if (configCache && Date.now() - configCache.fetchedAt < CONFIG_CACHE_TTL_MS) {
    return configCache;
  }

  try {
    const [globalRows, featureRows] = await Promise.all([
      db.select().from(aiConfiguration).limit(1),
      db.select().from(aiFeatureModelAssignments),
    ]);

    const featureMap = new Map<string, { provider: string; model: string; maxTokens: number | null }>();
    for (const row of featureRows) {
      featureMap.set(row.feature, {
        provider: row.provider,
        // Saved assignments naming a retired model resolve to their replacement.
        model: resolveModelAlias(row.provider, row.model),
        maxTokens: row.maxTokens,
      });
    }

    configCache = {
      globalConfig: globalRows[0]
        ? {
            defaultProvider: globalRows[0].defaultProvider,
            defaultModel: resolveModelAlias(globalRows[0].defaultProvider, globalRows[0].defaultModel),
            maxTokensPerRequest: globalRows[0].maxTokensPerRequest,
          }
        : null,
      featureAssignments: featureMap,
      fetchedAt: Date.now(),
    };
  } catch (error) {
    console.error("[ai-provider] Failed to load config from DB, using defaults:", error);
    configCache = {
      globalConfig: null,
      featureAssignments: new Map(),
      fetchedAt: Date.now(),
    };
  }

  return configCache;
}

export function invalidateAIConfigCache(): void {
  configCache = null;
}

export interface ResolvedProvider {
  provider: IAIProvider;
  model: string;
  providerKey: string;
  maxTokens?: number;
}

function isModelUsable(provider: IAIProvider | undefined, model: string): boolean {
  if (!provider) return false;
  return provider.isModelAvailable ? provider.isModelAvailable(model) : provider.isAvailable();
}

function findFirstAvailableModel(provider: IAIProvider, providerKey: string): string | null {
  const roleDefault = AI_MODEL_ROLES[providerKey as keyof typeof AI_MODEL_ROLES]?.default;
  const models = [...(roleDefault ? [roleDefault] : []), ...(AI_MODELS[providerKey] ?? [])];
  for (const m of models) {
    if (provider.isModelAvailable ? provider.isModelAvailable(m) : true) {
      return m;
    }
  }
  return null;
}

function resolveDefault(config: CachedConfig, context: string): ResolvedProvider {
  const defaultProvider = config.globalConfig?.defaultProvider ?? DEFAULT_AI_PROVIDER;
  const defaultModel = resolveModelAlias(defaultProvider, config.globalConfig?.defaultModel ?? DEFAULT_AI_MODEL);
  const maxTokens = config.globalConfig?.maxTokensPerRequest ?? undefined;
  const provider = providers[defaultProvider];

  if (isModelUsable(provider, defaultModel)) {
    return { provider: provider!, model: defaultModel, providerKey: defaultProvider, maxTokens };
  }

  if (provider?.isAvailable()) {
    const availableModel = findFirstAvailableModel(provider, defaultProvider);
    if (availableModel) {
      console.warn(`[ai-provider] Default model ${defaultModel} not available for ${defaultProvider} (${context}), using ${availableModel} instead`);
      return { provider, model: availableModel, providerKey: defaultProvider, maxTokens };
    }
  }
  const fallback = providers[DEFAULT_AI_PROVIDER];
  if (fallback?.isAvailable()) {
    console.warn(`[ai-provider] Default ${defaultProvider}/${defaultModel} unavailable (${context}), using ${DEFAULT_AI_PROVIDER}/${DEFAULT_AI_MODEL}`);
    return { provider: fallback, model: DEFAULT_AI_MODEL, providerKey: DEFAULT_AI_PROVIDER };
  }
  for (const [key, p] of Object.entries(providers)) {
    if (!p.isAvailable()) continue;
    const m = findFirstAvailableModel(p, key);
    if (m) {
      console.warn(`[ai-provider] Default ${defaultProvider}/${defaultModel} unavailable (${context}), using ${key}/${m}`);
      return { provider: p, model: m, providerKey: key };
    }
  }
  throw new Error("No AI provider available");
}

export async function getProviderForFeature(feature: AIFeature): Promise<ResolvedProvider> {
  const config = await loadConfig();

  const assignment = config.featureAssignments.get(feature);
  if (assignment) {
    const provider = providers[assignment.provider];
    const model = resolveModelAlias(assignment.provider, assignment.model);
    if (isModelUsable(provider, model)) {
      return {
        provider: provider!,
        model,
        providerKey: assignment.provider,
        maxTokens: assignment.maxTokens ?? undefined,
      };
    }
    console.warn(`[ai-provider] Provider ${assignment.provider} / model ${model} assigned to ${feature} is not available, falling back to default`);
  }

  return resolveDefault(config, feature);
}

export async function getDefaultProvider(): Promise<ResolvedProvider> {
  const config = await loadConfig();
  return resolveDefault(config, "default");
}

/** Whether at least one configured provider can serve text completions. */
export function isAnyAIProviderAvailable(): boolean {
  return Object.values(providers).some(p => p.isAvailable());
}

export function getProvider(providerKey: string): IAIProvider | undefined {
  return providers[providerKey];
}

export interface ProviderStatus {
  key: string;
  name: string;
  available: boolean;
  models: readonly string[];
  /** Full catalog for the provider, including models whose endpoint is not configured. */
  catalogModels: readonly string[];
  aoaiAvailable?: boolean;
  anthropicAvailable?: boolean;
  inferenceAvailable?: boolean;
}

export function getAllProviderStatuses(): ProviderStatus[] {
  return Object.entries(providers).map(([key, provider]) => {
    const allModels = AI_MODELS[key] ?? [];
    const base: ProviderStatus = {
      key,
      name: provider.providerName,
      available: provider.isAvailable(),
      models: allModels,
      catalogModels: allModels,
    };
    if (provider instanceof AzureFoundryProvider) {
      base.aoaiAvailable = provider.isAoaiAvailable();
      base.anthropicAvailable = provider.isAnthropicAvailable();
      base.inferenceAvailable = provider.isInferenceAvailable();
      base.models = allModels.filter(m => provider.isModelAvailable(m));
    }
    return base;
  });
}

export function getAvailableModelsByProvider(): Record<string, string[]> {
  const statuses = getAllProviderStatuses();
  const result: Record<string, string[]> = {};
  for (const s of statuses) {
    result[s.key] = [...s.models];
  }
  return result;
}

export interface WebSearchCompletionResult extends AICompletionResult {
  /** How many web searches the model ran (for transparency / cost visibility). */
  searchCount: number;
}

/**
 * Whether web-grounded completion is available. The `web_search` server tool is
 * an Anthropic-hosted tool, so it requires the Anthropic provider to be
 * configured — the OpenAI/Azure providers can't serve it.
 */
export function isWebSearchAvailable(): boolean {
  return !!(
    process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY && process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL
  );
}

/**
 * Run a completion with Anthropic's `web_search` server tool so the model can
 * ground its answer in live public sources. Handles the server-side tool loop
 * (`pause_turn`) and returns the concatenated final text plus aggregate usage.
 *
 * Used by prospect discovery to find net-new leads from the public web. Throws
 * a clear error when the Anthropic provider isn't configured so callers can
 * surface "discovery unavailable" instead of failing opaquely.
 */
export async function completeWithWebSearch(
  userPrompt: string,
  options?: AICompletionOptions & { maxSearches?: number },
): Promise<WebSearchCompletionResult> {
  if (!isWebSearchAvailable()) {
    throw new Error("Web-grounded discovery requires the Anthropic AI provider, which isn't configured.");
  }

  const client = new Anthropic({
    apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY,
    baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL,
  });
  // Web search is an Anthropic-hosted tool, so it stays on Replit Anthropic,
  // but the model comes from the central registry.
  const model = AI_MODEL_ROLES.replit_anthropic.default;
  const maxUses = Math.max(1, Math.min(options?.maxSearches ?? 5, 20));

  const tools = [{ type: "web_search_20250305", name: "web_search", max_uses: maxUses }];
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: userPrompt }];

  const startTime = Date.now();
  let inputTokens = 0;
  let outputTokens = 0;
  let searchCount = 0;
  let text = "";

  // The server runs its own sampling loop; `pause_turn` means "resume me".
  // Bound the continuations so a misbehaving loop can't run forever.
  const MAX_TURNS = 6;
  let completed = false;
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const params: Anthropic.MessageCreateParams = {
      model,
      max_tokens: options?.maxTokens ?? 4096,
      messages,
      tools: tools as any,
    };
    if (options?.systemPrompt) params.system = options.systemPrompt;
    if (options?.temperature !== undefined && supportsSamplingParams(model)) params.temperature = options.temperature;

    const response = await client.messages.create(params, requestOptions(options));
    inputTokens += response.usage.input_tokens;
    outputTokens += response.usage.output_tokens;

    for (const block of response.content) {
      if (block.type === "text") text += block.text;
      else if (block.type === "server_tool_use" && (block as any).name === "web_search") searchCount++;
    }

    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: response.content });
      continue;
    }
    completed = true;
    break;
  }
  if (!completed) {
    throw new Error(`Web search completion did not finish after ${MAX_TURNS} turns — response may be truncated.`);
  }

  return {
    text: text.trim(),
    usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
    model,
    provider: AI_PROVIDERS.REPLIT_ANTHROPIC,
    durationMs: Date.now() - startTime,
    searchCount,
  };
}

/** "Model not found" / "not deployed" — the selected model cannot serve this request. */
export function isModelNotFoundError(err: any): boolean {
  if (err?.status === 404 || err?.statusCode === 404) return true;
  const msg = String(err?.message ?? "");
  const code = String(err?.code ?? err?.error?.code ?? err?.error?.error?.code ?? "");
  return /DeploymentNotFound|model_not_found|not_found_error|UNSUPPORTED_MODEL/i.test(code) ||
    /\b404\b|not supported|not found|does not exist|not deployed|DeploymentNotFound|unknown model|invalid model/i.test(msg);
}

function isRateLimitError(err: any): boolean {
  return err?.status === 429 || err?.statusCode === 429 ||
    !!(err?.message && /429|rate.?limit|too many requests|high demand/i.test(err.message));
}

/**
 * Walk the defined fallback chain of current models after the selected
 * model reported "not found"/"not deployed". Logs every hop with the feature.
 */
async function completeViaFallbackChain(
  feature: string,
  failedProviderKey: string,
  failedModel: string,
  originalError: any,
  userPrompt: string,
  opts: AICompletionOptions,
): Promise<AICompletionResult> {
  let lastError = originalError;
  for (const step of buildModelFallbackChain(failedProviderKey, failedModel)) {
    const provider = providers[step.providerKey];
    if (!provider || !isModelUsable(provider, step.model)) continue;
    console.warn(`[ai-provider] ${failedProviderKey}/${failedModel} unavailable for ${feature} (${lastError?.message ?? lastError}) — falling back to ${step.providerKey}/${step.model}`);
    try {
      return await provider.complete(step.model, userPrompt, opts);
    } catch (err: any) {
      lastError = err;
      if (opts.signal?.aborted) throw err;
      console.warn(`[ai-provider] Fallback ${step.providerKey}/${step.model} failed for ${feature}: ${err?.message ?? err}`);
    }
  }
  throw lastError;
}

export async function completeForFeature(
  feature: AIFeature,
  userPrompt: string,
  options?: AICompletionOptions & { tenantDomain?: string },
): Promise<AICompletionResult> {
  // P1: AI Response Caching — resolve provider first so model is included in cache key.
  // Skip caching entirely when no tenantDomain is provided to prevent cross-tenant pollution.
  const tenantDomain = options?.tenantDomain;
  const resolved = await getProviderForFeature(feature);
  const opts: AICompletionOptions = {
    ...options,
    maxTokens: options?.maxTokens ?? resolved.maxTokens ?? 8192,
  };

  const cacheOptions = {
    systemPrompt: options?.systemPrompt,
    temperature: options?.temperature,
    maxTokens: opts.maxTokens,
    model: resolved.model,
    providerKey: resolved.providerKey,
  };

  if (tenantDomain && !options?.skipCache) {
    const cached = getCachedResponse(tenantDomain, feature, userPrompt, cacheOptions);
    if (cached) {
      console.log(`[ai-provider] Cache HIT for ${feature} (tenant: ${tenantDomain})`);
      return cached;
    }
  }

  const cacheAndReturn = (result: AICompletionResult): AICompletionResult => {
    if (tenantDomain && !options?.skipCache) {
      setCachedResponse(tenantDomain, feature, userPrompt, result, cacheOptions);
    }
    return result;
  };

  if (options?.singleAttempt) {
    return cacheAndReturn(await resolved.provider.complete(resolved.model, userPrompt, opts));
  }

  const MAX_RETRIES = 2;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return cacheAndReturn(await resolved.provider.complete(resolved.model, userPrompt, opts));
    } catch (err: any) {
      if (opts.signal?.aborted) throw err;

      if (isModelNotFoundError(err)) {
        return cacheAndReturn(await completeViaFallbackChain(feature, resolved.providerKey, resolved.model, err, userPrompt, opts));
      }

      if (isRateLimitError(err) && attempt < MAX_RETRIES) {
        const delay = Math.min(2000 * Math.pow(2, attempt), 8000);
        console.warn(`[ai-provider] 429 rate limit on attempt ${attempt + 1} for ${feature}, retrying in ${delay}ms...`);
        await new Promise(r => setTimeout(r, delay));

        if (attempt === MAX_RETRIES - 1 && resolved.providerKey !== DEFAULT_AI_PROVIDER) {
          const fallback = providers[DEFAULT_AI_PROVIDER];
          if (fallback?.isAvailable()) {
            console.warn(`[ai-provider] Falling back to ${DEFAULT_AI_PROVIDER}/${DEFAULT_AI_MODEL} for ${feature} after rate limiting`);
            try {
              return cacheAndReturn(await fallback.complete(DEFAULT_AI_MODEL, userPrompt, opts));
            } catch { /* fall through to final retry with original provider */ }
          }
        }
        continue;
      }
      throw err;
    }
  }
  return cacheAndReturn(await resolved.provider.complete(resolved.model, userPrompt, opts));
}

/**
 * Message-shaped result for call sites migrated from direct Anthropic SDK
 * calls. `content`/`usage` mirror the Anthropic response so existing parsing
 * and logAiUsage() calls keep working; `provider`/`model` report what was
 * actually used after configuration, alias and fallback resolution.
 */
export interface FeatureMessageResult {
  text: string;
  content: Array<{ type: "text"; text: string }>;
  usage: { input_tokens: number; output_tokens: number };
  provider: string;
  model: string;
  durationMs: number;
}

/**
 * Run a feature's completion through the configurable provider layer.
 * Defaults to skipping the response cache, matching the behaviour of the
 * direct SDK calls these sites used before.
 */
export async function completeFeatureMessage(
  feature: AIFeature,
  userPrompt: string,
  options?: AICompletionOptions & { tenantDomain?: string },
): Promise<FeatureMessageResult> {
  const result = await completeForFeature(feature, userPrompt, { skipCache: true, ...options });
  return {
    text: result.text,
    content: [{ type: "text", text: result.text }],
    usage: aiUsageTokens(result),
    provider: result.provider,
    model: result.model,
    durationMs: result.durationMs,
  };
}
