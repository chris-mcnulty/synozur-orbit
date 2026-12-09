// Inline concurrency limiter (CJS-compatible replacement for p-limit)
function createConcurrencyLimit(maxConcurrent: number) {
  let running = 0;
  const queue: Array<() => void> = [];
  
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    return new Promise((resolve, reject) => {
      const execute = async () => {
        running++;
        try {
          const result = await fn();
          resolve(result);
        } catch (error) {
          reject(error);
        } finally {
          running--;
          if (queue.length > 0) {
            const next = queue.shift();
            next?.();
          }
        }
      };
      
      if (running < maxConcurrent) {
        execute();
      } else {
        queue.push(execute);
      }
    });
  };
}

// Inline retry with exponential backoff (CJS-compatible replacement for p-retry)
async function withRetry<T>(
  fn: () => Promise<T>,
  options: { retries: number; minTimeout: number; maxTimeout: number; factor: number }
): Promise<T> {
  const { retries, minTimeout, maxTimeout, factor } = options;
  let lastError: unknown;
  
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error: unknown) {
      lastError = error;
      // Check if it's an abort error (non-retryable)
      if (error instanceof Error && error.name === 'AbortError') {
        throw error;
      }
      // If we've exhausted retries, throw
      if (attempt === retries) {
        throw error;
      }
      // Calculate delay with exponential backoff
      const delay = Math.min(minTimeout * Math.pow(factor, attempt), maxTimeout);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  
  throw lastError;
}

/**
 * Batch Processing Utilities for Anthropic
 *
 * Model IDs come from the central registry (shared/ai-models.ts AI_MODEL_ROLES):
 * claude-opus-5-5 (most capable), claude-sonnet-5-5 (balanced), claude-haiku-5-5 (fastest).
 * Application features should prefer completeForFeature() from services/ai-provider.
 *
 * USAGE:
 * ```typescript
 * import { batchProcess } from "./replit_integrations/batch";
 * import Anthropic from "@anthropic-ai/sdk";
 *
 * const anthropic = new Anthropic({
 *   apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY,
 *   baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL,
 * });
 *
 * const results = await batchProcess(
 *   items,
 *   async (item) => {
 *     const message = await anthropic.messages.create({
 *       model: AI_MODEL_ROLES.replit_anthropic.default,
 *       max_tokens: 8192,
 *       messages: [{ role: "user", content: `Process: ${item.name}` }],
 *     });
 *     const content = message.content[0];
 *     return content.type === "text" ? content.text : "";
 *   }
 * );
 * ```
 */

export interface BatchOptions {
  /** Max concurrent requests (default: 2) */
  concurrency?: number;
  /** Max retry attempts for rate limit errors (default: 7) */
  retries?: number;
  /** Initial retry delay in ms (default: 2000) */
  minTimeout?: number;
  /** Max retry delay in ms (default: 128000) */
  maxTimeout?: number;
  /** Callback for progress updates */
  onProgress?: (completed: number, total: number, item: unknown) => void;
}

/**
 * Check if an error is a rate limit or quota violation.
 */
export function isRateLimitError(error: unknown): boolean {
  const errorMsg = error instanceof Error ? error.message : String(error);
  return (
    errorMsg.includes("429") ||
    errorMsg.includes("RATELIMIT_EXCEEDED") ||
    errorMsg.toLowerCase().includes("quota") ||
    errorMsg.toLowerCase().includes("rate limit")
  );
}

/**
 * Process items in batches with rate limiting and automatic retries.
 *
 * @param items - Array of items to process
 * @param processor - Async function to process each item (write your LLM logic here)
 * @param options - Concurrency and retry settings
 * @returns Promise resolving to array of results in the same order as input
 */
export async function batchProcess<T, R>(
  items: T[],
  processor: (item: T, index: number) => Promise<R>,
  options: BatchOptions = {}
): Promise<R[]> {
  const {
    concurrency = 2,
    retries = 7,
    minTimeout = 2000,
    maxTimeout = 128000,
    onProgress,
  } = options;

  const limit = createConcurrencyLimit(concurrency);
  let completed = 0;

  const promises = items.map((item, index) =>
    limit(() =>
      withRetry(
        async () => {
          try {
            const result = await processor(item, index);
            completed++;
            onProgress?.(completed, items.length, item);
            return result;
          } catch (error: unknown) {
            if (isRateLimitError(error)) {
              throw error;
            }
            const abortError = new Error(error instanceof Error ? error.message : String(error));
            (abortError as any).name = 'AbortError';
            throw abortError;
          }
        },
        { retries, minTimeout, maxTimeout, factor: 2 }
      )
    )
  );

  return Promise.all(promises);
}

/**
 * Process items sequentially with SSE progress streaming.
 */
export async function batchProcessWithSSE<T, R>(
  items: T[],
  processor: (item: T, index: number) => Promise<R>,
  sendEvent: (event: { type: string; [key: string]: unknown }) => void,
  options: Omit<BatchOptions, "concurrency" | "onProgress"> = {}
): Promise<R[]> {
  const { retries = 5, minTimeout = 1000, maxTimeout = 15000 } = options;

  sendEvent({ type: "started", total: items.length });

  const results: R[] = [];
  let errors = 0;

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    sendEvent({ type: "processing", index, item });

    try {
      const result = await withRetry(
        async () => {
          try {
            return await processor(item, index);
          } catch (error: unknown) {
            if (isRateLimitError(error)) {
              throw error;
            }
            const abortError = new Error(error instanceof Error ? error.message : String(error));
            (abortError as any).name = 'AbortError';
            throw abortError;
          }
        },
        { retries, minTimeout, maxTimeout, factor: 2 }
      );
      results.push(result);
      sendEvent({ type: "progress", index, result });
    } catch (error) {
      errors++;
      results.push(undefined as R);
      sendEvent({
        type: "progress",
        index,
        error: error instanceof Error ? error.message : "Processing failed",
      });
    }
  }

  sendEvent({ type: "complete", processed: items.length, errors });
  return results;
}
