import express, { type ErrorRequestHandler } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createJsonBodyParser } from "./json-body-parser";

const previewPath = "/api/marketing-contacts/import-csv/preview";
const importPath = "/api/marketing-contacts/import-csv";

function app() {
  const server = express();
  server.use(createJsonBodyParser());
  server.post([previewPath, importPath, "/api/other"], (req, res) => {
    res.json({
      rows: req.body.rows?.length,
      subscription: req.body.rows?.[0]?.["Email subscriber status"],
      validation: req.body.rows?.[0]?.ZB_Status,
      rawBytes: Buffer.isBuffer(req.rawBody) ? req.rawBody.length : 0,
    });
  });
  for (const path of ["/api/stripe/webhook", "/api/webhooks/stripe"]) {
    server.post(path, express.raw({ type: "application/json" }), (req, res) => {
      res.json({ raw: Buffer.isBuffer(req.body), body: req.body.toString("utf8") });
    });
  }
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.type || "unknown" });
  };
  server.use(errors);
  return server;
}

// Synthetic 346-row export: repeating the column names in JSON makes the
// request much larger than the equivalent CSV. No real contact data is used.
const rows = Array.from({ length: 346 }, (_, index) => ({
  "Email 1": `person-${index}@example.test`,
  "Email subscriber status": "Unsubscribed",
  ZB_Status: "catch-all",
  ...Object.fromEntries(Array.from({ length: 30 }, (_, column) => [
    `Additional export column ${column}`, "source evidence",
  ])),
}));
const payload = { rows, mapping: { email: "Email 1" } };

describe("production JSON request limits", () => {
  it.each([previewPath, importPath, `${previewPath}/`])(
    "accepts the full protected export at %s without truncating it",
    async path => {
      const bytes = Buffer.byteLength(JSON.stringify(payload));
      expect(bytes).toBeGreaterThan(100 * 1024);
      expect(bytes).toBeLessThan(2 * 1024 * 1024);
      const response = await request(app()).post(path).send(payload);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        rows: 346, subscription: "Unsubscribed", validation: "catch-all", rawBytes: bytes,
      });
    },
  );

  it("keeps the default 100 KB limit for unrelated APIs", async () => {
    const response = await request(app()).post("/api/other").send(payload);
    expect(response.status).toBe(413);
    expect(response.body.error).toBe("entity.too.large");
  });

  it.each([previewPath, importPath])("rejects oversized imports safely at %s", async path => {
    const response = await request(app()).post(path).send({ padding: "x".repeat(2 * 1024 * 1024) });
    expect(response.status).toBe(413);
    expect(response.body.error).toContain("No contacts were imported");
    expect(response.body.error).toContain("subscription and delivery-protection columns");
  });

  it("still rejects malformed JSON", async () => {
    const response = await request(app()).post(previewPath)
      .set("Content-Type", "application/json").send('{"rows":');
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("entity.parse.failed");
  });

  it.each(["/api/stripe/webhook", "/api/webhooks/stripe"])(
    "preserves raw webhook bytes at %s", async path => {
      const body = '{ "event": "signature-sensitive" }\n';
      const response = await request(app()).post(path).set("Content-Type", "application/json").send(body);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ raw: true, body });
    },
  );
});
