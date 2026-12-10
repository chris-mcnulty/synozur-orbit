import express, { type RequestHandler } from "express";

// CSV columns become repeated JSON keys, so a small export can exceed the
// ordinary 100 KB API limit. Keep the larger allowance bounded and route-local.
export function createJsonBodyParser(): RequestHandler {
  const verify: NonNullable<Parameters<typeof express.json>[0]>["verify"] = (req, _res, body) => {
    (req as typeof req & { rawBody: Buffer }).rawBody = body;
  };
  const ordinaryParser = express.json({ verify });
  const contactImportParser = express.json({ limit: "2mb", verify });
  // Campaign briefs arrive as base64 (a 10 MB file is ~13.4 MB encoded).
  const briefUploadParser = express.json({ limit: "14mb", verify });

  return (req, res, next) => {
    // These routes authenticate their original bytes with express.raw().
    if (req.path === "/api/stripe/webhook" || req.path === "/api/webhooks/stripe") {
      next();
      return;
    }
    const isContactImport = req.method === "POST" &&
      /^\/api\/marketing-contacts\/import-csv(?:\/preview)?\/?$/i.test(req.path);
    const isBriefUpload = req.method === "POST" && /^\/api\/campaign-brief\/extract\/?$/i.test(req.path);
    const parser = isContactImport ? contactImportParser : isBriefUpload ? briefUploadParser : ordinaryParser;
    parser(req, res, (error?: { type?: string }) => {
      if (isBriefUpload && error?.type === "entity.too.large") {
        res.status(413).json({ error: "That brief is too large. Upload a file under 10 MB." });
        return;
      }
      if (isContactImport && error?.type === "entity.too.large") {
        res.status(413).json({
          error: "Contact import exceeds the 2 MB request limit. No contacts were imported. Reduce unused columns or use smaller batches, retaining all subscription and delivery-protection columns.",
        });
        return;
      }
      next(error);
    });
  };
}
