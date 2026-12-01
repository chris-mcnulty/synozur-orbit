import pg from "pg";

// Development/post-merge only. Production schema changes belong to Publish.
if (process.env.NODE_ENV === "production") {
  throw new Error("Quota schema reconciliation is development-only.");
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  await client.query("BEGIN");
  // Older installations named the grant timestamp created_at. Keep that
  // column and its values; add the name the shared schema actually reads.
  await client.query(`
    ALTER TABLE manual_action_bonuses ADD COLUMN IF NOT EXISTS granted_at timestamp;
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'manual_action_bonuses'
          AND column_name = 'created_at'
      ) THEN
        UPDATE manual_action_bonuses SET granted_at = created_at WHERE granted_at IS NULL;
      END IF;
    END $$;
    UPDATE manual_action_bonuses SET granted_at = now() WHERE granted_at IS NULL;
    ALTER TABLE manual_action_bonuses ALTER COLUMN granted_at SET DEFAULT now();
    ALTER TABLE manual_action_bonuses ALTER COLUMN granted_at SET NOT NULL;
    ALTER TABLE manual_action_bonuses ALTER COLUMN delta SET DEFAULT 0;
  `);
  await client.query("COMMIT");
  console.log("Quota bonus development schema is ready.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
