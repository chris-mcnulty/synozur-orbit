import { readFileSync } from "node:fs";
import pg from "pg";

// This file is a development/post-merge setup step only, never an application
// import, startup migration, or deployment build step.
if (process.env.NODE_ENV === "production") {
  throw new Error("Newsletter schema setup is development-only. Use Publish for production.");
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  await client.query("BEGIN");
  await client.query(readFileSync(new URL("./newsletter-schema.sql", import.meta.url), "utf8"));
  await client.query(readFileSync(new URL("../../migrations/0121_hubspot_audience_imports.sql", import.meta.url), "utf8"));
  await client.query("COMMIT");
  console.log("Newsletter development schema is ready.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
