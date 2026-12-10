import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { PDFDocument, StandardFonts } from "pdf-lib";

const m = vi.hoisted(() => ({ aiText: "", prompts: [] as string[], allowed: true }));
vi.mock("../ai-provider", () => ({
  completeForFeature: async (_f: string, prompt: string) => { m.prompts.push(prompt); return { text: m.aiText }; },
}));
vi.mock("../../context", async () => {
  const actual = await vi.importActual<any>("../../context");
  return { ...actual, getRequestContext: async () => ({ tenantDomain: "brief-test.invalid", userId: "u1" }) };
});
vi.mock("../../routes/helpers", () => ({
  guardFeature: async (_req: any, res: any) => { if (!m.allowed) { res.status(403).json({ error: "upgrade" }); return false; } return true; },
}));

import { validateExtraction, briefTextFromFile, normalizeForMatch } from "../campaign-brief-extraction";
import { registerCampaignBriefImportRoutes } from "../../routes/campaign-brief-import";
import { createJsonBodyParser } from "../../json-body-parser";

const BRIEF = `Campaign brief: New York Roadshow
Goal: book 15 meetings with CIOs in the New York area.
Audience: CIOs and CTOs at financial services firms.
Event date: March 12, 2027 at the Javits Center.
Call to action – reply to set up a 30-minute coffee.`;

describe("validateExtraction", () => {
  it("keeps values whose evidence is quoted from the brief, ignoring layout differences", () => {
    const { fields, dropped } = validateExtraction({ fields: {
      name: { value: "New York Roadshow", evidence: "Campaign brief: New York Roadshow" },
      goal: { value: "Book 15 meetings with CIOs", evidence: "goal: book 15 meetings with  CIOs in the New York area." },
      callToAction: { value: "Reply to set up a coffee", evidence: "Call to action - reply to set up a 30-minute coffee." },
      targetRoles: { value: ["CIO", "CTO", "cio", ""], evidence: "CIOs and CTOs at financial services firms" },
      eventDate: { value: "2027-03-12", evidence: "Event date: March 12, 2027" },
    } }, BRIEF);
    expect(dropped).toBe(0);
    expect(fields.name?.value).toBe("New York Roadshow");
    expect(fields.callToAction?.value).toBe("Reply to set up a coffee");
    expect(fields.targetRoles?.value).toEqual(["CIO", "CTO"]);
    expect(fields.eventDate?.value).toBe("2027-03-12");
  });

  it("drops invented values, unknown fields and bad dates", () => {
    const { fields, dropped } = validateExtraction({ fields: {
      geographies: { value: ["Boston"], evidence: "Target Boston and New Jersey" },
      budget: { value: "$50k", evidence: "Campaign brief" },
      startDate: { value: "2027-02-30", evidence: "Event date: March 12, 2027" },
      endDate: { value: "next spring", evidence: "Event date: March 12, 2027" },
      goal: { value: "Book meetings", evidence: "" },
    } }, BRIEF);
    expect(fields).toEqual({});
    expect(dropped).toBe(4);
  });

  it("normalizes smart quotes and dashes", () => {
    expect(normalizeForMatch("It\u2019s \u201Cnew\u201D \u2014 now")).toBe(`it's "new" - now`);
  });
});

describe("briefTextFromFile", () => {
  it("reads PDF text without page markers", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage().drawText("Campaign name: NYC Roadshow", { x: 50, y: 700, font, size: 12 });
    const text = await briefTextFromFile(Buffer.from(await doc.save()), "pdf");
    expect(text).toContain("Campaign name: NYC Roadshow");
    expect(text).not.toMatch(/-- 1 of 1 --/);
  });

  it("rejects unreadable PDFs with a plain message", async () => {
    await expect(briefTextFromFile(Buffer.from("not a pdf"), "pdf")).rejects.toThrow(/couldn't read that PDF/);
  });
});

describe("POST /api/campaign-brief/extract", () => {
  const app = express();
  app.use(createJsonBodyParser());
  registerCampaignBriefImportRoutes(app);

  beforeEach(() => {
    m.prompts = []; m.allowed = true;
    m.aiText = "```json\n" + JSON.stringify({ fields: {
      name: { value: "New York Roadshow", evidence: "Campaign brief: New York Roadshow" },
      industries: { value: ["Healthcare"], evidence: "Healthcare is our focus" },
    } }) + "\n```";
  });

  it("returns only supported details from an uploaded text file", async () => {
    const res = await request(app).post("/api/campaign-brief/extract").send({
      purpose: "sales", fileName: "brief.txt", fileBase64: Buffer.from(BRIEF).toString("base64"),
    });
    expect(res.status).toBe(200);
    expect(res.body.fields).toEqual({ name: { value: "New York Roadshow", evidence: "Campaign brief: New York Roadshow" } });
    expect(res.body.dropped).toBe(1);
    expect(res.body.fileName).toBe("brief.txt");
    expect(m.prompts[0]).toContain("Javits Center");
  });

  it("accepts pasted text", async () => {
    const res = await request(app).post("/api/campaign-brief/extract").send({ purpose: "marketing", text: BRIEF });
    expect(res.status).toBe(200);
    expect(res.body.fields.name.value).toBe("New York Roadshow");
  });

  it("rejects unsupported file types, empty briefs and missing input", async () => {
    const bad = await request(app).post("/api/campaign-brief/extract").send({ purpose: "sales", fileName: "brief.exe", fileBase64: "AAAA" });
    expect(bad.status).toBe(400);
    const short = await request(app).post("/api/campaign-brief/extract").send({ purpose: "sales", text: "too short" });
    expect(short.status).toBe(400);
    const none = await request(app).post("/api/campaign-brief/extract").send({ purpose: "sales" });
    expect(none.status).toBe(400);
    expect(m.prompts).toHaveLength(0);
  });

  it("respects the feature gate for the campaign type", async () => {
    m.allowed = false;
    const res = await request(app).post("/api/campaign-brief/extract").send({ purpose: "content", text: BRIEF });
    expect(res.status).toBe(403);
    expect(m.prompts).toHaveLength(0);
  });

  it("allows briefs larger than the ordinary request limit", async () => {
    const big = BRIEF + "\n" + "Background detail. ".repeat(20_000);
    const res = await request(app).post("/api/campaign-brief/extract").send({
      purpose: "sales", fileName: "big.md", fileBase64: Buffer.from(big).toString("base64"),
    });
    expect(res.status).toBe(200);
    expect(res.body.truncated).toBe(true);
  });
});
