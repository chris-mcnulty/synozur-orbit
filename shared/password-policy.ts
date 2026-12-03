/**
 * Orbit password rules, shared by the server (which enforces them on every
 * path that sets a password) and the client (which shows them as a live
 * checklist). Symbols are allowed but never required.
 */

export const PASSWORD_MIN_LENGTH = 8;

export type PasswordRuleId = "length" | "uppercase" | "lowercase" | "number";

export interface PasswordRule {
  id: PasswordRuleId;
  /** Checklist label, e.g. "At least 8 characters". */
  label: string;
  /** Plain phrase used when the rule is missing, e.g. "an uppercase letter". */
  missing: string;
  test: (password: string) => boolean;
}

export const PASSWORD_RULES: readonly PasswordRule[] = [
  {
    id: "length",
    label: `At least ${PASSWORD_MIN_LENGTH} characters`,
    missing: `at least ${PASSWORD_MIN_LENGTH} characters`,
    test: (p) => p.length >= PASSWORD_MIN_LENGTH,
  },
  {
    id: "uppercase",
    label: "One uppercase letter (A–Z)",
    missing: "an uppercase letter",
    test: (p) => /[A-Z]/.test(p),
  },
  {
    id: "lowercase",
    label: "One lowercase letter (a–z)",
    missing: "a lowercase letter",
    test: (p) => /[a-z]/.test(p),
  },
  {
    id: "number",
    label: "One number (0–9)",
    missing: "a number",
    test: (p) => /[0-9]/.test(p),
  },
];

export interface PasswordCheck {
  valid: boolean;
  results: { id: PasswordRuleId; label: string; met: boolean }[];
  missing: PasswordRuleId[];
  /** Plain-language explanation of what is missing, or null when valid. */
  message: string | null;
}

function joinPhrases(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export function checkPassword(password: unknown): PasswordCheck {
  const value = typeof password === "string" ? password : "";
  const results = PASSWORD_RULES.map((rule) => ({ id: rule.id, label: rule.label, met: rule.test(value) }));
  const missingRules = PASSWORD_RULES.filter((rule) => !rule.test(value));
  return {
    valid: missingRules.length === 0,
    results,
    missing: missingRules.map((r) => r.id),
    message: missingRules.length === 0
      ? null
      : `Your password needs ${joinPhrases(missingRules.map((r) => r.missing))}.`,
  };
}

/**
 * Accounts created through Microsoft or Google single sign-on hold only a
 * random placeholder hash, so Orbit has no password for them to expire.
 */
export const SSO_ONLY_AUTH_PROVIDERS = ["entra", "google"] as const;

export function hasOrbitPassword(user: { authProvider?: string | null }): boolean {
  const provider = (user.authProvider || "local").toLowerCase();
  return !(SSO_ONLY_AUTH_PROVIDERS as readonly string[]).includes(provider);
}

/** Error code the server returns while a user must set a new password. */
export const PASSWORD_CHANGE_REQUIRED_CODE = "PASSWORD_CHANGE_REQUIRED";

/** Client route of the forced "Set a new password" screen. */
export const PASSWORD_CHANGE_REQUIRED_PATH = "/auth/set-new-password";
