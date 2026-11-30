/** Public job status must never expose raw database/provider errors. */
export function socialGenerationErrorMessage(error: unknown): string {
  if (typeof error === "string" && /^Generated (?:twitter|x) copy needs review:/.test(error)
    && error.includes("platform length limit (280)")) {
    return "Twitter/X copy was still over its 280-character limit after automatic shortening. No new posts were saved. Try generating fewer variants or generate the other accounts separately.";
  }
  return "Post generation could not finish. No new posts were saved. Try generating again.";
}
