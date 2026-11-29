/**
 * The company workspace mirrors Product Detail: one page with a tab per
 * generated artifact (profile, analysis, recommendations, summary, GTM plan,
 * messaging). These used to be six separate pages across Research and
 * Marketing; their old URLs now redirect here.
 */
export const COMPANY_WORKSPACE_PATH = "/app/company-profile";

export const COMPANY_WORKSPACE_TABS = [
  "overview",
  "analysis",
  "recommendations",
  "summary",
  "gtm-plan",
  "messaging",
] as const;

export type CompanyWorkspaceTab = (typeof COMPANY_WORKSPACE_TABS)[number];

export function isCompanyWorkspaceTab(value: string | null | undefined): value is CompanyWorkspaceTab {
  return !!value && (COMPANY_WORKSPACE_TABS as readonly string[]).includes(value);
}

/** Canonical URL for a company workspace tab ("overview" has no query string). */
export function companyWorkspaceHref(tab: CompanyWorkspaceTab = "overview"): string {
  return tab === "overview" ? COMPANY_WORKSPACE_PATH : `${COMPANY_WORKSPACE_PATH}?tab=${tab}`;
}
