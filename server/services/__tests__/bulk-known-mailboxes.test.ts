import { describe, expect, it, vi } from "vitest";
vi.mock("../../db", () => ({ db: {} }));
import { knownMailboxHoldReleases } from "../bulk-known-mailboxes";

describe("known-mailbox warning boundaries", () => {
  it("releases a role-based flag and its sole secondary review cause", () => {
    expect(knownMailboxHoldReleases(["role_based", "validation_review", "validation_date_review", "no_affirmative_permission"], {
      validationStatus: "valid", validationSubstatus: "role_based",
    })).toEqual(["role_based", "validation_date_review", "validation_review"]);
  });
  it("releases only catch-all when an unfamiliar substatus independently needs review", () => {
    expect(knownMailboxHoldReleases(["catch-all", "validation_review", "validation_date_review"], {
      validationStatus: "catch-all", validationSubstatus: "unrecognized",
    })).toEqual(["catch-all"]);
  });
  it.each(["invalid", "spamtrap", "abuse", "global_suppression", "unknown", "do_not_mail"])("never releases an independent %s flag or its reviews", hard => {
    expect(knownMailboxHoldReleases(["catch-all", hard, "validation_date_review", "validation_review"], {
      validationStatus: "catch-all", validationSubstatus: "",
    })).toEqual(["catch-all"]);
  });
  it("does not turn missing or conflicting source evidence into a general review release", () => {
    expect(knownMailboxHoldReleases(["role_based", "validation_review", "validation_date_review"], {})).toEqual(["role_based"]);
    expect(knownMailboxHoldReleases(["role_based", "conflicting_protection_columns", "validation_review", "validation_date_review"], {
      validationStatus: "valid", validationSubstatus: "role_based",
    })).toEqual(["role_based"]);
  });
  it("does not clear orphaned review/date flags without a related mailbox warning", () => {
    expect(knownMailboxHoldReleases(["validation_review", "validation_date_review", "no_affirmative_permission"], {
      validationStatus: "valid", validationSubstatus: "role_based",
    })).toEqual([]);
  });
});
