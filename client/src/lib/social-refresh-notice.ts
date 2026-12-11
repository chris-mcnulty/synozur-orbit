/**
 * Finds a LinkedIn data-service limit message in a social refresh response.
 * Competitor refreshes return `{ results: [...] }`; baseline refreshes return
 * `{ results: { linkedin: { error } } }`.
 */
export function linkedInLimitNotice(response: unknown): string | null {
  const results = (response as { results?: unknown })?.results;
  const messages: string[] = Array.isArray(results)
    ? results.filter((r) => r?.platform === "linkedin" && r?.status !== "success").map((r) => String(r?.message ?? ""))
    : [String((results as { linkedin?: { error?: string } })?.linkedin?.error ?? "")];
  return messages.find((m) => /^Monthly LinkedIn data limit|^The LinkedIn data service is busy/.test(m)) ?? null;
}
