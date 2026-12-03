import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { parseCSV } from "../client/src/lib/csv-export";
import { classifyContactImport, initialContactImportMapping, summarizeContactImport } from "./contact-import";

const sourceRow = (values: Record<string,string> = {}) => ({
  "First Name":"Example","Email 1":"PERSON@example.test","Email subscriber status":"Subscribed",
  ZB_Status:"valid",ZB_SubStatus:"",ZB_Validation_Timestamp:"2025-09-27","Last Activity":"",
  ...values,
});
function classify(row: Record<string,string>) {
  return classifyContactImport({ rows:[row], mapping:initialContactImportMapping(Object.keys(row)) })[0];
}
describe("protected source classification", () => {
  it.each([
    ["abuse","","abuse"],["spamtrap","","spamtrap"],["do_not_mail","global_suppression","global_suppression"],
    ["do_not_mail","role_based","role_based"],["catch-all","","catch-all"],
  ])("holds %s %s independently from subscribed status", (status, detail, hold) => {
    const result=classify(sourceRow({ZB_Status:status,ZB_SubStatus:detail}));
    expect(result.holds).toContain(hold);expect(result.unsubscribe).toBe(false);
    expect(result.eligibility).toBe("held_for_review");
  });
  it("records genuine unsubscribes and never invents never-subscribed consent", () => {
    expect(classify(sourceRow({"Email subscriber status":"Unsubscribed"})).unsubscribe).toBe(true);
    const never=classify(sourceRow({"Email subscriber status":"Never subscribed"}));
    expect(never.unsubscribe).toBe(false);expect(never.holds).toContain("no_affirmative_permission");
  });
  it.each([
    {"Email subscriber status":"maybe"},{"Email subscriber status":""},
    {ZB_Status:"new-provider-state"},{ZB_Status:"do_not_mail",ZB_SubStatus:""},
    {ZB_SubStatus:"global_suppression"},{ZB_Validation_Timestamp:"2025-02-30"},
    {ZB_Validation_Timestamp:""},{ZB_SubStatus:"new-substatus"},
    {"Last Activity":"Unsubscribed from promotional emails"},
  ])("fails closed on unknown or contradictory protection values", values => {
    expect(classify(sourceRow(values)).holds.length).toBeGreaterThan(0);
  });
  it.each(["Email campaign bounced","Marked an email campaign as spam"])("preserves historical activity: %s", activity => {
    const result=classify(sourceRow({"Last Activity":activity}));
    expect(result.holds).toContain(activity.includes("bounced")?"historical_bounce":"historical_complaint");
    expect(result.evidence.activity).toBe(activity);
  });
  it("cannot remap recognized source protection columns away", () => {
    const row=sourceRow({"Email subscriber status":"Unsubscribed",ZB_Status:"abuse"});
    const mapping=initialContactImportMapping(Object.keys(row));
    mapping.subscription="First Name";mapping.validationStatus="";
    const result=classifyContactImport({rows:[row],mapping})[0];
    expect(result.unsubscribe).toBe(true);expect(result.holds).toContain("abuse");
  });
  it("does not hide a contradictory protection alias behind an earlier column", () => {
    const row=sourceRow({subscriptionStatus:"Unsubscribed",zbstatus:"abuse"});
    const result=classify(row);
    expect(result.unsubscribe).toBe(true);
    expect(result.holds).toContain("conflicting_protection_columns");
    expect(result.evidence.subscriptionStatus).toBe("Unsubscribed");
  });
  it("keeps ordinary generic imports compatible without claiming consent", () => {
    const row={Email:"a@example.test"};
    const result=classify(row);
    expect(result.subscription).toBe("not_provided");expect(result.eligibility).toBe("normal_send_checks_required");
  });
});
describe("CSV protection parsing", () => {
  it("handles BOM, escaped quotes, CRLF and multiline source evidence", () => {
    const rows=parseCSV('\uFEFFEmail 1,Last Activity\r\n"a@example.test","A ""quote""\nsecond line"\r\n');
    expect(rows).toHaveLength(1);expect(rows[0]["Last Activity"]).toBe('A "quote"\nsecond line');
  });
  it.each(['Email 1,Email 1\na,b','Email 1,ZB_Status\na,b,c','Email 1,ZB_Status\n"a,b'])("rejects ambiguous CSV evidence", text => {
    expect(()=>parseCSV(text)).toThrow();
  });
});
// The real customer export is deliberately never stored in the project (no
// contact data in Git); this check runs only when someone supplies it locally.
const WIX_EXPORT = "attached_assets/contacts_1793477821933.csv";
describe.skipIf(!existsSync(WIX_EXPORT))("original Wix export, aggregate-only reconciliation", () => {
  it("reconciles 346 rows, the 266/80 historical split and all 37 subscribed validation risks", () => {
    const rows=parseCSV(readFileSync(WIX_EXPORT,"utf8"));
    const decisions=classifyContactImport({rows,mapping:initialContactImportMapping(Object.keys(rows[0]))});
    const buckets = { ready:0, unsubscribed:0, never:0, abuse:0, spamtrap:0, global:0, role:0, catchAll:0 };
    let datedRisk=0, subscribedRisk=0, catchAllBounces=0;
    for (const row of decisions) {
      if (row.subscription==="unsubscribed") buckets.unsubscribed++;
      else if(row.subscription==="never_subscribed") buckets.never++;
      else {
        const status=row.evidence.validationStatus, sub=row.evidence.validationSubstatus;
        const key = status==="abuse"?"abuse":status==="spamtrap"?"spamtrap":sub==="global_suppression"?"global"
          :sub==="role_based"?"role":status==="catch-all"?"catchAll":"ready";
        buckets[key]++;
        if(key!=="ready") {
          if(row.evidence.validationDate==="2025-09-27")datedRisk++;
          if(row.subscription==="subscribed")subscribedRisk++;
          if(key==="catchAll" && row.holds.includes("historical_bounce"))catchAllBounces++;
        }
      }
    }
    expect(rows.length).toBe(346);
    expect(buckets).toEqual({ready:266,unsubscribed:33,never:10,abuse:7,spamtrap:1,global:4,role:2,catchAll:23});
    expect({datedRisk,subscribedRisk,catchAllBounces}).toEqual({datedRisk:37,subscribedRisk:37,catchAllBounces:6});
    expect(summarizeContactImport(decisions).skipped).toBe(0);
  });
});
