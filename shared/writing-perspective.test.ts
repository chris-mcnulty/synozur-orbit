import { describe, expect, it } from "vitest";
import {
  parseWritingPerspectiveSelection, resolveWritingPerspective, writingPerspectiveInstruction,
  writingPerspectiveSettingsRequest, WRITING_PERSPECTIVES,
} from "./writing-perspective";

describe("brand writing perspective", () => {
  const explicit = {person:"third",authorPerspective:"brand",useBrandWritingPerspective:false};
  it.each(WRITING_PERSPECTIVES)("gives explicit %s priority over account and brand", selection => {
    expect(resolveWritingPerspective({selection,brandDefault:"first_person_company",accountProfile:explicit})).toBe(selection);
  });
  it("puts a saved draft choice after an explicit generation choice and before account and brand", () => {
    expect(resolveWritingPerspective({selection:"third_person",draftOverride:"first_person_individual",accountProfile:explicit})).toBe("third_person");
    expect(resolveWritingPerspective({selection:"brand_default",draftOverride:"first_person_individual",accountProfile:explicit,brandDefault:"first_person_company"})).toBe("first_person_individual");
    expect(resolveWritingPerspective({draftOverride:null,brandDefault:"first_person_company"})).toBe("first_person_company");
  });
  it("preserves an existing explicit account choice", () => {
    expect(resolveWritingPerspective({
      selection:"brand_default",brandDefault:"first_person_individual",accountProfile:explicit,
    })).toBe("third_person");
    expect(resolveWritingPerspective({accountProfile:{person:"first",authorPerspective:"brand"}})).toBe("first_person_company");
    expect(resolveWritingPerspective({accountProfile:{person:"first",authorPerspective:"individual"}})).toBe("first_person_individual");
  });
  it("inherits the brand only when the account chooses to or has no profile", () => {
    expect(resolveWritingPerspective({
      brandDefault:"first_person_individual",accountProfile:{...explicit,useBrandWritingPerspective:true},
    })).toBe("first_person_individual");
    expect(resolveWritingPerspective({brandDefault:"third_person"})).toBe("third_person");
  });
  it("does not impose a new default on an unconfigured brand", () => {
    expect(resolveWritingPerspective({selection:"brand_default",brandDefault:null})).toBeNull();
    expect(resolveWritingPerspective({})).toBeNull();
    expect(writingPerspectiveInstruction(null)).toBe("");
  });
  it.each(WRITING_PERSPECTIVES)("supplies fact-free style and attribution protection for %s", perspective => {
    const instruction = writingPerspectiveInstruction(perspective);
    expect(instruction).toContain("not a factual source");
    expect(instruction).toContain("Preserve the original speaker in quotations");
    expect(instruction).toContain("Never turn another person's work");
    expect(instruction).toContain("Do not invent personal memories");
    expect(instruction).not.toContain("Cascadia");
    expect(instruction).not.toContain("Synozur");
  });
  it("distinguishes personal I from company we and third-person naming", () => {
    expect(writingPerspectiveInstruction("first_person_individual")).toContain("first-person singular");
    expect(writingPerspectiveInstruction("first_person_company")).toContain("first-person plural");
    expect(writingPerspectiveInstruction("third_person")).toContain("Do not narrate as I");
  });
  it.each([null,"first","third","first_person","",123,{person:"first"}])("rejects invalid override %j", value => {
    expect(() => parseWritingPerspectiveSelection(value)).toThrow("Choose a valid writing perspective");
    try {parseWritingPerspectiveSelection(value);} catch (error:any) {expect(error.statusCode).toBe(400);}
  });
  it("allows inheritance or an omitted override, and strictly validates setting writes", () => {
    expect(parseWritingPerspectiveSelection(undefined)).toBeUndefined();
    expect(parseWritingPerspectiveSelection("brand_default")).toBe("brand_default");
    expect(writingPerspectiveSettingsRequest.safeParse({writingPerspective:null}).success).toBe(true);
    expect(writingPerspectiveSettingsRequest.safeParse({writingPerspective:"brand_default"}).success).toBe(false);
    expect(writingPerspectiveSettingsRequest.safeParse({writingPerspective:"third_person",tenantDomain:"other.test"}).success).toBe(false);
  });
});
