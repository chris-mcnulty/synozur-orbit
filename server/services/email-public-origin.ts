/** Recipient-facing email links must never start with an insecure public hop. */
export function secureEmailBaseUrl(value: string): string {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Email public URL must be an HTTP(S) origin without credentials.");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!loopback || process.env.NODE_ENV === "production") url.protocol = "https:";
  return url.origin;
}
