import { testRecipientsSchema } from "@shared/audience-selection";

/** Separate deliveries and results: never put test recipients together in To/CC. */
export async function sendTestCopies<T extends {
  sentCount: number; failedCount: number; suppressedCount?: number; suppressed?: readonly unknown[];
}>(
  addresses: unknown, deliver: (email: string) => Promise<T>,
) {
  const emails = testRecipientsSchema.parse(addresses);
  const results: Array<({ email: string; suppressedCount: number } & T) | { email: string; error: string }> = [];
  for (const email of emails) {
    try {
      const result = await deliver(email);
      results.push({ ...result, email, suppressedCount: result.suppressedCount ?? result.suppressed?.length ?? 0 });
    } catch (err: any) {
      results.push({ email, error: err?.message || "Test delivery failed" });
    }
  }
  return {
    results,
    sentCount: results.reduce((n, r) => n + ("sentCount" in r ? r.sentCount : 0), 0),
    failedCount: results.reduce((n, r) => n + ("error" in r ? 1 : r.failedCount), 0),
    suppressedCount: results.reduce((n, r) => n + ("error" in r ? 0 : r.suppressedCount ?? r.suppressed?.length ?? 0), 0),
  };
}
