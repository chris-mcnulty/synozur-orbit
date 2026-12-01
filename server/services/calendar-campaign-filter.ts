import { eq, isNull, type Column, type SQL } from "drizzle-orm";

/** Campaign filter value for items with no campaign, shared by every Schedule view. */
export const STANDALONE_CAMPAIGN = "standalone";

/** Condition for the calendar's campaign filter: one campaign, or none for "standalone". */
export function campaignFilterCondition(column: Column, campaignId: string): SQL {
  return campaignId === STANDALONE_CAMPAIGN ? isNull(column) : eq(column, campaignId);
}
