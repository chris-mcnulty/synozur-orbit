import { Check, Circle } from "lucide-react";
import { checkPassword } from "@shared/password-policy";
import { cn } from "@/lib/utils";

/**
 * Live checklist of Orbit's password rules. The same rules are enforced by
 * the server, so this is guidance only — never the last line of defence.
 */
export function PasswordRequirements({
  password,
  className,
  testId = "password-requirements",
}: {
  password: string;
  className?: string;
  testId?: string;
}) {
  const check = checkPassword(password);
  return (
    <ul className={cn("space-y-1 text-xs", className)} data-testid={testId} aria-live="polite">
      {check.results.map((rule) => (
        <li
          key={rule.id}
          className={cn("flex items-center gap-1.5", rule.met ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}
          data-testid={`${testId}-${rule.id}`}
          data-met={rule.met ? "true" : "false"}
        >
          {rule.met ? <Check className="h-3 w-3 shrink-0" /> : <Circle className="h-3 w-3 shrink-0" />}
          <span>{rule.label}</span>
          <span className="sr-only">{rule.met ? "(met)" : "(not met yet)"}</span>
        </li>
      ))}
      <li className="text-muted-foreground">Symbols are allowed but not required.</li>
    </ul>
  );
}

/** Plain-language reason the password is not acceptable yet, or null. */
export function passwordProblem(password: string): string | null {
  return checkPassword(password).message;
}
