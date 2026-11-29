import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * A person's shared identity fields. Marketing contacts and Sales campaign
 * contacts are the same record (prospects point at marketing_contacts), so
 * both editors render these same fields with the same names, instead of
 * Sales editing a single "Name" that the server had to re-split.
 */
export interface PersonFieldValues {
  firstName: string;
  lastName: string;
  email: string;
  company: string;
  jobTitle: string;
  linkedinUrl: string;
}

export const EMPTY_PERSON_FIELDS: PersonFieldValues = {
  firstName: "", lastName: "", email: "", company: "", jobTitle: "", linkedinUrl: "",
};

/**
 * Best-effort split for records that only carry a display name (older API
 * responses). Mirrors the server's splitName: first token, then the rest.
 */
export function splitDisplayName(name: string | null | undefined): { firstName: string; lastName: string } {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") };
}

export function joinName(values: Pick<PersonFieldValues, "firstName" | "lastName">): string {
  return [values.firstName.trim(), values.lastName.trim()].filter(Boolean).join(" ");
}

const FIELDS: {
  key: keyof PersonFieldValues; label: string; idSuffix: string; testIdSuffix: string;
  type?: string; inputMode?: "url" | "email"; maxLength: number; wide?: boolean; placeholder?: string;
}[] = [
  { key: "firstName", label: "First name", idSuffix: "first-name", testIdSuffix: "first-name", maxLength: 150 },
  { key: "lastName", label: "Last name", idSuffix: "last-name", testIdSuffix: "last-name", maxLength: 150 },
  { key: "email", label: "Email", idSuffix: "email", testIdSuffix: "email", type: "email", maxLength: 320, wide: true, placeholder: "name@company.com" },
  { key: "company", label: "Company", idSuffix: "company", testIdSuffix: "company", maxLength: 300 },
  { key: "jobTitle", label: "Job title", idSuffix: "job-title", testIdSuffix: "title", maxLength: 300 },
  { key: "linkedinUrl", label: "LinkedIn profile", idSuffix: "linkedin", testIdSuffix: "linkedin", inputMode: "url", maxLength: 2000, wide: true, placeholder: "https://www.linkedin.com/in/name" },
];

export function PersonFields({
  value,
  onChange,
  idPrefix,
  testIdPrefix,
  nameRequired = false,
}: {
  value: PersonFieldValues;
  onChange: (next: PersonFieldValues) => void;
  /** Prefix for input ids, e.g. "contact" → "contact-first-name". */
  idPrefix: string;
  /** Prefix for data-testid values; defaults to idPrefix. */
  testIdPrefix?: string;
  /** Marks the name fields as required (at least one must be filled; enforced by the caller). */
  nameRequired?: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid={`${testIdPrefix ?? idPrefix}-person-fields`}>
      {FIELDS.map((field) => {
        const id = `${idPrefix}-${field.idSuffix}`;
        const isName = field.key === "firstName" || field.key === "lastName";
        return (
          <div key={field.key} className={field.wide ? "sm:col-span-2 space-y-1" : "space-y-1"}>
            <Label htmlFor={id}>
              {field.label}
              {nameRequired && isName ? <span className="text-muted-foreground" aria-hidden="true"> *</span> : null}
            </Label>
            <Input
              id={id}
              aria-label={field.label}
              aria-required={nameRequired && isName ? true : undefined}
              type={field.type ?? "text"}
              inputMode={field.inputMode}
              maxLength={field.maxLength}
              placeholder={field.placeholder}
              value={value[field.key]}
              onChange={(event) => onChange({ ...value, [field.key]: event.target.value })}
              data-testid={`${testIdPrefix ?? idPrefix}-${field.testIdSuffix}`}
            />
          </div>
        );
      })}
    </div>
  );
}
