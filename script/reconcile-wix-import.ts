/**
 * Read-only aggregate diagnostics. Never prints identities or writes contacts.
 * Run: npx tsx script/reconcile-wix-import.ts
 */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { parseCSV } from "../client/src/lib/csv-export";
import { classifyContactImport, initialContactImportMapping, summarizeContactImport } from "../shared/contact-import";

const original=parseCSV(readFileSync("attached_assets/contacts_1793477821933.csv","utf8"));
const decisions=classifyContactImport({rows:original,mapping:initialContactImportMapping(Object.keys(original[0]))});
const ready=parseCSV(readFileSync("generated-artifacts/orbit-contact-import/orbit-contacts-ready-266.csv","utf8"));
const held=parseCSV(readFileSync("generated-artifacts/orbit-contact-import/contacts-held-for-review-80-do-not-import.csv","utf8"));
const key=(r:Record<string,string>)=>(r["Email 1"] || r.email || r.Email || "").trim().toLowerCase();
const readyKeys=new Set(ready.map(key)),heldKeys=new Set(held.map(key));
assert.equal(original.length,346);assert.equal(ready.length,266);assert.equal(held.length,80);
assert.equal(readyKeys.size,266);assert.equal(heldKeys.size,80);
assert.equal(original.filter(r=>readyKeys.has(key(r)) && heldKeys.has(key(r))).length,0);
assert.equal(original.filter(r=>readyKeys.has(key(r)) || heldKeys.has(key(r))).length,346);
const subscribedRisks=decisions.filter(r=>r.subscription==="subscribed" &&
  r.holds.some(h=>["abuse","spamtrap","global_suppression","role_based","catch-all"].includes(h)));
assert.equal(subscribedRisks.length,37);
const report={
  sourceRows:original.length,savedSplit:{ready:ready.length,held:held.length},
  protections:summarizeContactImport(decisions),
  subscribedValidationRisks:subscribedRisks.length,
  riskValidationDateCounts:subscribedRisks.reduce((a,r)=>{a[r.evidence.validationDate]=(a[r.evidence.validationDate]??0)+1;return a;},{} as Record<string,number>),
  catchAllWithLastBounce:subscribedRisks.filter(r=>r.holds.includes("catch-all") && r.holds.includes("historical_bounce")).length,
  extraReadyRowsHeldForHistoricalRisk:decisions.filter(r=>readyKeys.has(r.identity.email) && r.holds.length).length,
  sourceHistoricalBounces:decisions.filter(r=>r.holds.includes("historical_bounce")).length,
  sourceHistoricalComplaints:decisions.filter(r=>r.holds.includes("historical_complaint")).length,
  destination:"Not selected. Review the workspace-bound application preview before any import.",
  writes:0,messagesSent:0,
};
console.log(JSON.stringify(report,null,2));
