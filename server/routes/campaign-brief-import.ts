import type { Express } from "express";
import { z } from "zod";
import { getRequestContext, ContextError } from "../context";
import { guardFeature } from "./helpers";
import { BriefExtractionError, briefTextFromFile, extractCampaignBrief } from "../services/campaign-brief-extraction";
import { CAMPAIGN_BRIEF_FILE_TYPES, CAMPAIGN_BRIEF_MAX_BYTES, type CampaignBriefExtractResponse } from "@shared/campaign-brief";

// The feature each campaign start lives behind.
const PURPOSE_FEATURE = {
  marketing: "campaigns",
  content: "editorialCalendar",
  sales: "salesOutreachCampaigns",
} as const;

const bodySchema = z.object({
  purpose: z.enum(["marketing", "content", "sales"]),
  fileName: z.string().max(255).optional(),
  fileBase64: z.string().optional(),
  text: z.string().max(200_000).optional(),
}).refine(b => !!b.fileBase64 !== !!b.text, { message: "Upload a file or paste the brief text" });

function fileTypeOf(name: string): string {
  return (name.split(".").pop() ?? "").toLowerCase();
}

/**
 * Upload a campaign brief → extracted details to confirm. Read-only: nothing
 * is stored; the client fills its campaign form from the confirmed values.
 */
export function registerCampaignBriefImportRoutes(app: Express) {
  app.post("/api/campaign-brief/extract", async (req, res) => {
    try {
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request" });
      const body = parsed.data;
      if (!(await guardFeature(req, res, PURPOSE_FEATURE[body.purpose]))) return;
      const ctx = await getRequestContext(req);

      let briefText: string;
      if (body.fileBase64) {
        const fileName = body.fileName ?? "";
        const type = fileTypeOf(fileName);
        if (!(CAMPAIGN_BRIEF_FILE_TYPES as readonly string[]).includes(type)) {
          return res.status(400).json({ error: "Upload a PDF, Word (.docx), text or Markdown file." });
        }
        const buffer = Buffer.from(body.fileBase64, "base64");
        if (buffer.length === 0) return res.status(400).json({ error: "That file is empty." });
        if (buffer.length > CAMPAIGN_BRIEF_MAX_BYTES) return res.status(413).json({ error: "That brief is too large. Upload a file under 10 MB." });
        briefText = await briefTextFromFile(buffer, type);
      } else {
        briefText = body.text ?? "";
      }

      const abort = new AbortController();
      res.on("close", () => { if (!res.writableEnded) abort.abort(); });
      const result = await extractCampaignBrief(briefText, { tenantDomain: ctx.tenantDomain, signal: abort.signal });
      const response: CampaignBriefExtractResponse = { ...result, fileName: body.fileName };
      res.json(response);
    } catch (err: any) {
      if (err instanceof ContextError) return res.status(err.status).json({ error: err.message });
      if (err instanceof BriefExtractionError) return res.status(err.status).json({ error: err.message });
      if (res.headersSent) return;
      console.error("[campaign-brief extract]", err);
      res.status(502).json({ error: "Orbit couldn't read details from that brief right now. Try again in a moment." });
    }
  });
}
